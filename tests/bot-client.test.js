// FitTrack 2.1.0 — PWA Telegram-bot client (public/js/bot.js) driven end-to-end
// against the real Worker (in-process) and real SQLite. Run: npm test

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { D1Sqlite } from './helpers/d1-sqlite.js';
import worker from '../worker/src/index.js';
import {
  createBotClient, normalizeApiUrl, sanitizeNotify, sanitizeMarks, sanitizeSleepMarks, DEFAULT_NOTIFY, META_ACCOUNT, META_PREFS, META_STATUS,
} from '../public/js/bot.js';
import { DEFAULT_NOTIFY as SERVER_DEFAULT_NOTIFY } from '../worker/src/validate.js';
import * as calc from '../public/js/calc.js';
import * as schema from '../public/js/schema.js';
import * as ui from '../public/js/ui.js';
import { PROGRAM_TEMPLATES, getBuiltinExercise } from '../public/js/data.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const API = 'https://fittrack-bot.example.workers.dev';
const ORIGIN = 'https://estomea.github.io';
const WEBHOOK_SECRET = 'client_test_secret';

function memoryStore() {
  const meta = new Map();
  const queue = new Map();
  return {
    meta,
    queue,
    async getMeta(k) { return meta.has(k) ? structuredClone(meta.get(k)) : null; },
    async setMeta(k, v) { meta.set(k, structuredClone(v)); },
    async deleteMeta(k) { meta.delete(k); },
    async queuePut(item) { queue.set(item.id, { ...item }); },
    async queueAll() { return [...queue.values()]; },
    async queueDelete(ids) { for (const id of ids) queue.delete(id); },
  };
}

function fakeTimers() {
  let id = 0;
  const pending = new Map();
  return {
    setTimeout(fn) { id += 1; pending.set(id, { fn, interval: false }); return id; },
    clearTimeout(i) { pending.delete(i); },
    setInterval(fn) { id += 1; pending.set(id, { fn, interval: true }); return id; },
    clearInterval(i) { pending.delete(i); },
    size: () => pending.size,
    intervals: () => [...pending.values()].filter((x) => x.interval).length,
  };
}

const program = PROGRAM_TEMPLATES.find((p) => p.id === 'tpl-gym-lever');
const snapshot = () => calc.buildBotSnapshot({
  settings: schema.sanitizeSettings({ schedule: [1, 3, 5], activeProgramId: program.id }), program, getEx: getBuiltinExercise,
  workouts: [], supplements: [], supplementLogs: [], sleep: [], today: '2026-12-14',
});

function setup({ online = true } = {}) {
  const env = {
    DB: new D1Sqlite().migrate(path.join(ROOT, 'worker', 'migrations')),
    BOT_TOKEN: '1:T', WEBHOOK_SECRET, BOT_USERNAME: 'FitTrackTestBot', ALLOWED_ORIGINS: ORIGIN,
    FETCH: async () => new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 }),
  };
  const net = { online, fail: false, calls: [] };
  let ip = 0;
  const fetchImpl = async (url, init) => {
    net.calls.push({ url, method: init.method, headers: init.headers });
    if (net.fail || !net.online) throw new TypeError('Failed to fetch');
    ip += 1;
    // A browser adds Origin itself; the client must not need anything else.
    const req = new Request(url, { method: init.method, headers: { ...init.headers, Origin: ORIGIN, 'CF-Connecting-IP': `192.0.2.${ip}` }, body: init.body });
    return worker.fetch(req, env, { waitUntil() {} });
  };
  const store = memoryStore();
  const timers = fakeTimers();
  const events = [];
  const client = createBotClient({
    apiUrl: API, fetchImpl, store, timers, getSnapshot: snapshot, isOnline: () => net.online, onChange: (e) => events.push(e),
  });
  return { env, net, store, timers, events, client };
}

async function pressStart(env, linkUrl, chatId = 5150) {
  const token = new URL(linkUrl).searchParams.get('start');
  const update = { update_id: 1, message: { message_id: 1, text: `/start ${token}`, chat: { id: chatId, type: 'private' }, from: { id: chatId, first_name: 'Марко' } } };
  const res = await worker.fetch(new Request(`${API}/api/webhook/telegram`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET }, body: JSON.stringify(update),
  }), env, {});
  assert.equal(res.status, 200);
}

describe('Telegram-bot client (PWA)', () => {
  let t;
  beforeEach(() => { t = setup(); });

  test('zero-config: «Підключити Telegram» registers, links via one-time URL and polls until connected', async () => {
    await t.client.init();
    assert.equal(t.client.view().phase, 'idle');
    const url = await t.client.connect();
    assert.match(url, /^https:\/\/t\.me\/FitTrackTestBot\?start=[A-Za-z0-9_-]{43}$/);
    let v = t.client.view();
    assert.equal(v.phase, 'waiting');
    assert.equal(v.linkUrl, url);
    assert.equal(t.timers.intervals(), 1, 'status polling started');
    assert.equal(t.env.DB.rows('SELECT * FROM user_snapshots').length, 1, 'snapshot sent right away for /today');

    await pressStart(t.env, url);
    await t.client.checkStatus();
    v = t.client.view();
    assert.equal(v.phase, 'linked');
    assert.equal(v.telegramName, 'Марко');
    assert.ok(t.events.includes('linked'));
    assert.equal(t.timers.intervals(), 0, 'polling stopped');
  });

  test('deviceSecret stays private: only in IndexedDB meta, never in view(), never in non-register traffic bodies', async () => {
    await t.client.connect();
    const acc = t.store.meta.get(META_ACCOUNT);
    assert.match(acc.deviceSecret, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(!JSON.stringify(t.client.view()).includes(acc.deviceSecret));
    assert.ok(!JSON.stringify(ui.renderTelegram(t.client.view())).includes(acc.deviceSecret));
    for (const c of t.net.calls.filter((x) => !x.url.endsWith('/api/register'))) {
      assert.equal(c.headers.Authorization, `Bearer ${acc.deviceSecret}`);
      assert.equal(c.headers['X-User-Id'], acc.userId);
    }
    // Backups are built from schema.STORES only: "meta" (and so the secret) is never exported.
    const backup = schema.buildBackup({ meta: [{ key: META_ACCOUNT, value: acc }] }, schema.DEFAULT_SETTINGS);
    assert.ok(!JSON.stringify(backup).includes(acc.deviceSecret));
    assert.ok(!JSON.stringify(schema.sanitizeSettings({ deviceSecret: acc.deviceSecret, userId: acc.userId })).includes(acc.deviceSecret));
  });

  test('pressing «Підключити» again reuses the same account (no duplicates)', async () => {
    await t.client.connect();
    t.client.cancel();
    await t.client.connect();
    assert.equal(t.env.DB.rows('SELECT * FROM users').length, 1);
    assert.equal(t.env.DB.rows('SELECT * FROM telegram_link_tokens').length, 1, 'old token replaced');
  });

  test('after a restart the stored account and status are reused', async () => {
    const url = await t.client.connect();
    await pressStart(t.env, url);
    await t.client.checkStatus();
    const again = createBotClient({ apiUrl: API, fetchImpl: async (u, i) => worker.fetch(new Request(u, { method: i.method, headers: { ...i.headers, Origin: ORIGIN }, body: i.body }), t.env, {}), store: t.store, timers: fakeTimers(), getSnapshot: snapshot, isOnline: () => true });
    await again.init();
    assert.equal(again.view().phase, 'linked');
    assert.equal(t.env.DB.rows('SELECT * FROM users').length, 1);
  });

  test('offline: changes go to sync_queue and are sent when the connection returns', async () => {
    const url = await t.client.connect();
    await pressStart(t.env, url);
    await t.client.checkStatus();
    const before = t.env.DB.rows('SELECT updated_at FROM user_snapshots')[0].updated_at;
    t.net.online = false;
    assert.equal(await t.client.schedule('data'), true);
    await t.client.setNotify('workout', { time: '06:45' });
    assert.deepEqual([...t.store.queue.keys()].sort(), ['data', 'settings'], 'coalesced by reason');
    assert.equal(await t.client.flush(), false, 'nothing sent while offline');
    assert.equal(t.client.view().pending, 2);
    t.net.online = true;
    assert.equal(await t.client.flush(), true);
    assert.equal(t.store.queue.size, 0);
    const [user] = t.env.DB.rows('SELECT settings_json FROM users');
    assert.equal(JSON.parse(user.settings_json).notify.workout.time, '06:45');
    assert.ok(t.env.DB.rows('SELECT updated_at FROM user_snapshots')[0].updated_at >= before);
  });

  test('a network error keeps the queue and schedules a retry', async () => {
    const url = await t.client.connect();
    await pressStart(t.env, url);
    await t.client.checkStatus();
    await t.client.schedule('data');
    t.net.fail = true;
    await assert.rejects(t.client.flush(), /Немає зʼєднання/);
    assert.equal(t.store.queue.size, 1);
    assert.ok(t.timers.size() > 0, 'retry timer set');
  });

  test('time zone: auto-detected by default, a chosen zone is sent to the server', async () => {
    const url = await t.client.connect();
    await pressStart(t.env, url);
    await t.client.checkStatus();
    assert.equal(t.client.view().tzAuto, true);
    await t.client.setTimeZone('America/New_York');
    await t.client.flush();
    assert.equal(t.env.DB.rows('SELECT timezone FROM users')[0].timezone, 'America/New_York');
    assert.equal(t.store.meta.get(META_PREFS).tzAuto, false);
    await t.client.setTimeZone('<script>');
    assert.equal(t.client.view().timezone, 'America/New_York', 'invalid zone ignored');
  });

  test('«Відключити Telegram» deletes server data and the local binding; needs the internet', async () => {
    const url = await t.client.connect();
    await pressStart(t.env, url);
    await t.client.checkStatus();
    t.net.online = false;
    await assert.rejects(t.client.disconnect(), /Потрібен інтернет/);
    t.net.online = true;
    await t.client.disconnect();
    for (const table of ['users', 'user_snapshots', 'reminder_schedule', 'telegram_link_tokens']) {
      assert.equal(t.env.DB.rows(`SELECT * FROM ${table}`).length, 0, table);
    }
    assert.equal(t.store.meta.has(META_ACCOUNT), false);
    assert.equal(t.store.meta.has(META_STATUS), false);
    assert.equal(t.client.view().phase, 'idle');
  });

  test('an account removed on the server (401) is forgotten locally and recreated on the next connect', async () => {
    await t.client.connect();
    t.env.DB.db.exec('DELETE FROM telegram_link_tokens; DELETE FROM user_snapshots; DELETE FROM users;');
    await t.client.checkStatus();
    assert.equal(t.store.meta.has(META_ACCOUNT), false);
    await t.client.connect();
    assert.equal(t.env.DB.rows('SELECT * FROM users').length, 1);
  });

  test('«✅ Прийняв» marks and sleep from Telegram are handed to the app (onMarks, onSleep), validated', async () => {
    const got = [];
    const url = await t.client.connect();
    await pressStart(t.env, url);
    const userId = t.store.meta.get(META_ACCOUNT).userId;
    t.env.DB.db.prepare('INSERT INTO supplement_marks (user_id, date, supplement_id, slot, taken_at) VALUES (?, ?, ?, ?, ?)')
      .run(userId, new Date().toISOString().slice(0, 10), 'sp-crea', 0, new Date().toISOString());
    const day = new Date().toISOString().slice(0, 10);
    t.env.DB.db.prepare('INSERT INTO sleep_marks (user_id, date, bedtime, wake_time, quality, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(userId, day, '23:40', '07:10', 4, new Date().toISOString());
    const nights = [];
    const c2 = createBotClient({
      apiUrl: API, store: t.store, timers: fakeTimers(), getSnapshot: snapshot, isOnline: () => true,
      fetchImpl: async (u, i) => worker.fetch(new Request(u, { method: i.method, headers: { ...i.headers, Origin: ORIGIN }, body: i.body }), t.env, {}),
      onMarks: async (marks) => { got.push(...marks); },
      onSleep: async (list) => { nights.push(...list); },
    });
    await c2.init();
    assert.equal(got.length >= 1, true);
    assert.equal(got[0].supplementId, 'sp-crea');
    assert.equal(got[0].slot, 0);
    assert.deepEqual([nights[0].date, nights[0].bedtime, nights[0].wakeTime, nights[0].quality], [day, '23:40', '07:10', 4]);
    assert.deepEqual(sanitizeMarks([{ date: 'x', supplementId: 'a', slot: 0, takenAt: 'now' }, { date: '2026-12-14', supplementId: '<b>', slot: 0, takenAt: '2026-12-14T00:00:00Z' }, { date: '2026-12-14', supplementId: 'ok', slot: 9, takenAt: '2026-12-14T00:00:00Z' }]), []);
  });

  test('nights from the server are validated', () => {
    const ok = { date: '2026-12-14', bedtime: '23:00', wakeTime: '07:00', quality: 9, updatedAt: '2026-12-14T06:00:00Z' };
    assert.equal(sanitizeSleepMarks([ok])[0].quality, null);
    assert.deepEqual(sanitizeSleepMarks([{ ...ok, bedtime: '25:00' }, { ...ok, date: 'x' }, { ...ok, updatedAt: 'now' }, null]), []);
    assert.deepEqual(sanitizeSleepMarks(undefined), [], 'an older server');
  });

  test('sleepFromTelegram: the newest version of a night wins, the note stays', () => {
    const mark = { date: '2026-12-14', bedtime: '23:40', wakeTime: '07:10', quality: null, updatedAt: '2026-12-14T08:00:00.000Z' };
    const rec = (over) => ({ ...schema.cleanSleep({ date: '2026-12-14', bedtime: '22:00', wakeTime: '06:00', quality: 3, notes: 'кава' }), ...over });
    assert.equal(schema.cleanSleep(calc.sleepFromTelegram(undefined, mark)).minutes, 450);
    const merged = calc.sleepFromTelegram(rec({ updatedAt: '2026-12-14T07:00:00.000Z' }), mark);
    assert.deepEqual([merged.bedtime, merged.quality, merged.notes], ['23:40', 3, 'кава']);
    assert.equal(calc.sleepFromTelegram(rec({ updatedAt: '2026-12-14T09:00:00.000Z' }), mark), null, 'edited later in the app');
    assert.equal(calc.sleepFromTelegram(rec({ updatedAt: '2026-12-14T09:00:00.000Z', deletedAt: '2026-12-14T09:00:00.000Z' }), mark), null, 'deleted later in the app');
  });

  test('client and server share the same reminder defaults; API URLs are validated', () => {
    assert.deepEqual(JSON.parse(JSON.stringify(DEFAULT_NOTIFY)), JSON.parse(JSON.stringify(SERVER_DEFAULT_NOTIFY)));
    assert.deepEqual(sanitizeNotify({ workout: { on: false, time: '25:00' } }).workout, { on: false, time: '17:00' });
    assert.equal(normalizeApiUrl('https://x.workers.dev/'), 'https://x.workers.dev');
    assert.equal(normalizeApiUrl('http://127.0.0.1:8787'), 'http://127.0.0.1:8787');
    assert.equal(normalizeApiUrl('http://evil.example'), '');
    assert.equal(normalizeApiUrl('https://u:p@x.dev'), '');
    assert.equal(normalizeApiUrl(''), '');
    const off = createBotClient({ apiUrl: '', store: memoryStore(), getSnapshot: snapshot });
    assert.equal(off.view().phase, 'off');
  });
});

describe('Telegram card (UI)', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const base = {
    configured: true, busy: false, error: '', linkUrl: '', polling: false, linked: false, active: false, telegramName: null,
    lastSyncAt: null, pending: 0, notify: sanitizeNotify({}), timezone: 'Europe/Kyiv', tzAuto: true, detectedTz: 'Europe/Kyiv',
  };
  const noInline = (html) => assert.doesNotMatch(html.replace(/"[^"]*"/g, '""'), /<[^>]*\s(style|on[a-z]+)=/);

  test('four states with the right controls, everything escaped', () => {
    const off = ui.renderTelegram({ ...base, phase: 'off' });
    assert.match(off, /ще не налаштований/);
    const idle = ui.renderTelegram({ ...base, phase: 'idle', error: evil });
    assert.match(idle, /data-action="tg-connect"/);
    assert.match(idle, /Підключити Telegram/);
    const waiting = ui.renderTelegram({ ...base, phase: 'waiting', polling: true, linkUrl: 'https://t.me/FitTrackTestBot?start=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG' });
    assert.match(waiting, /Відкрити Telegram/);
    assert.match(waiting, /rel="noopener noreferrer"/);
    assert.match(waiting, /class="spinner"/);
    assert.match(waiting, /data-action="tg-cancel"/);
    const linked = ui.renderTelegram({ ...base, phase: 'linked', linked: true, active: true, telegramName: evil, lastSyncAt: '2026-12-14T10:00:00Z', notify: sanitizeNotify({ sleep: { on: false } }) });
    assert.match(linked, /Підключено/);
    for (const type of ['workout', 'supplements', 'sleep', 'weekly']) {
      assert.match(linked, new RegExp(`data-change="tg-on" data-key="${type}"`));
      assert.match(linked, new RegExp(`data-change="tg-time" data-key="${type}"`));
    }
    assert.match(linked, /value="17:00"/);
    assert.match(linked, /value="10:00"/);
    assert.match(linked, /value="22:00" aria-label="[^"]*" disabled/);
    assert.match(linked, /value="19:00"/);
    assert.match(linked, /data-change="tg-tz"/);
    assert.match(linked, /<option value="auto" selected>/);
    assert.match(linked, /data-action="tg-sync"/);
    assert.match(linked, /data-action="tg-disconnect"/);
    const blocked = ui.renderTelegram({ ...base, phase: 'linked', linked: true, active: false });
    assert.match(blocked, /заблоковано/);
    for (const html of [off, idle, waiting, linked, blocked]) {
      assert.ok(!html.includes(evil), 'raw input leaked');
      noInline(html);
    }
  });

  test('settings screen shows the card', () => {
    const exMap = new Map();
    const html = ui.renderSettings({
      settings: schema.sanitizeSettings({}), getEx: () => null, allExercises: [], workouts: [], measurements: [], programs: PROGRAM_TEMPLATES,
      favorites: new Set(), notes: new Map(exMap), folds: new Set(), today: '2026-12-14', tg: { ...base, phase: 'idle' },
    });
    assert.ok(html.indexOf('id="telegram"') > html.indexOf('<h1>Налаштування</h1>'));
    assert.match(html, new RegExp(`FitTrack ${ui.APP_VERSION.replaceAll('.', '\\.')}`));
  });
});

describe('Automatic backups on the server (2.7.0)', () => {
  const CHAT = 5150;
  const makeData = (n) => {
    const workouts = Array.from({ length: n }, (_, i) => schema.cleanWorkout({
      id: `w${i}`, date: `2026-12-${String(i + 1).padStart(2, '0')}`, name: 'День А', startedAt: '2026-12-01T10:00:00.000Z', finishedAt: '2026-12-01T11:00:00.000Z', updatedAt: '2026-12-01T11:00:00.000Z',
      exercises: [{ uid: 'a', exerciseId: 'db-goblet', sets: [{ id: `s${i}`, weight: 20, reps: 10, done: true }] }],
    }));
    return { backup: schema.buildBackup({ workouts }, schema.DEFAULT_SETTINGS), workouts: n, records: n };
  };
  function device(env, count) {
    const d = { data: makeData(count), clock: Date.now(), store: memoryStore(), timers: fakeTimers(), events: [], posts: 0, env };
    let ip = 0;
    d.client = createBotClient({
      apiUrl: API, store: d.store, timers: d.timers, getSnapshot: snapshot, isOnline: () => true, now: () => d.clock,
      getBackup: async () => d.data, onChange: (e) => d.events.push(e),
      fetchImpl: async (url, init) => {
        if (url.endsWith('/api/backup') && init.method === 'POST') d.posts += 1;
        ip += 1;
        return worker.fetch(new Request(url, { method: init.method, headers: { ...init.headers, Origin: ORIGIN, 'CF-Connecting-IP': `203.0.113.${ip}` }, body: init.body }), env, { waitUntil() {} });
      },
    });
    return d;
  }
  async function link(d) {
    const url = await d.client.connect();
    await pressStart(d.env, url, CHAT);
    // The chat already belongs to another device: the bot asks, the user confirms.
    const token = new URL(url).searchParams.get('start');
    await worker.fetch(new Request(`${API}/api/webhook/telegram`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET },
      body: JSON.stringify({ update_id: 2, callback_query: { id: '1', data: `relink:${token}`, from: { id: CHAT, first_name: 'Марко' }, message: { message_id: 1, chat: { id: CHAT, type: 'private' } } } }),
    }), d.env, {});
    await d.client.checkStatus();
    assert.equal(d.client.view().phase, 'linked');
  }
  const newEnv = () => setup().env;

  test('pack / unpack round-trip, also without CompressionStream', async () => {
    const { packText, unpackText } = await import('../public/js/bot.js');
    const text = JSON.stringify(makeData(30).backup);
    const packed = await packText(text);
    assert.match(packed, /^gz1\./);
    assert.ok(packed.length < text.length / 2);
    assert.equal(await unpackText(packed), text);
    const CS = globalThis.CompressionStream;
    try { globalThis.CompressionStream = undefined; const p = await packText('Привіт'); assert.match(p, /^js1\./); assert.equal(await unpackText(p), 'Привіт'); } finally { globalThis.CompressionStream = CS; }
    await assert.rejects(unpackText('<b>'), /пошкоджена/);
  });

  test('saves after linking, skips unchanged data, throttles small edits but not a new workout', async () => {
    const d = device(newEnv(), 3);
    assert.equal(await d.client.saveCloud({ force: true }), false, 'nothing without Telegram');
    await link(d);
    assert.equal(d.client.view().cloud.on, true);
    await new Promise((r) => setTimeout(r, 5));
    assert.ok(d.store.queue.has('cloud'), 'the first backup is queued by linking itself');
    assert.equal(await d.client.saveCloud(), true);
    assert.equal(await d.client.saveCloud({ force: true }), false, 'unchanged');
    d.data = { ...d.data, backup: { ...d.data.backup, settings: { ...d.data.backup.settings, restSuperset: 45 } } };
    assert.equal(await d.client.saveCloud(), false, 'small edit waits');
    d.clock += 4 * 60 * 1000;
    assert.equal(await d.client.saveCloud(), true);
    d.data = makeData(4);
    assert.equal(await d.client.saveCloud(), true, 'a new workout is saved at once');
    assert.equal(d.posts, 3);
    assert.equal(d.client.view().cloud.workouts, 4);
    const list = await d.client.listCloud();
    assert.equal(list.length, 1, 'one backup per day');
    assert.deepEqual(JSON.parse(await d.client.readCloud(list[0].date)).data.workouts, d.data.backup.data.workouts);
  });

  test('lost phone: the same Telegram on a new device offers the backup and nothing is overwritten before the decision', async () => {
    const env = newEnv();
    const old = device(env, 9);
    await link(old);
    await old.client.saveCloud();
    const fresh = device(env, 1);
    await link(fresh);
    const v = fresh.client.view().cloud;
    assert.equal(v.offer.workouts, 9);
    assert.equal(v.on, false);
    assert.ok(fresh.events.includes('cloud'));
    assert.equal(await fresh.client.saveCloud({ force: true }), false);
    const back = schema.sanitizeBackup(JSON.parse(await fresh.client.readCloud(v.offer.date)));
    assert.equal(back.value.data.workouts.length, 9);
    fresh.data = makeData(10);
    await fresh.client.acceptCloud();
    assert.equal(fresh.client.view().cloud.offer, null);
    assert.equal(await fresh.client.saveCloud(), true);
    await old.client.checkStatus();
    assert.equal(old.client.view().cloud.on, false, 'the old phone no longer writes');
    await assert.rejects(old.client.listCloud(), /підключіть Telegram/);
  });

  test('disconnect removes the backups; an older server without backups is not a problem', async () => {
    const env = newEnv();
    const d = device(env, 2);
    await link(d);
    await d.client.saveCloud();
    await d.client.disconnect();
    assert.equal(env.DB.rows('SELECT * FROM cloud_backups').length, 0);
    assert.equal(d.client.view().cloud.savedAt, null);
    const env2 = newEnv();
    env2.DB.db.exec('DROP TABLE cloud_backups');
    const u = await register2(env2);
    const res = await worker.fetch(new Request(`${API}/api/status`, { headers: { 'X-User-Id': u.userId, Authorization: `Bearer ${u.deviceSecret}` } }), env2, {});
    assert.equal(res.status, 200);
    assert.equal('backup' in (await res.json()), false);
  });

  async function register2(env) {
    const r = await worker.fetch(new Request(`${API}/api/register`, { method: 'POST', headers: { Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.250' } }), env, {});
    return r.json();
  }

  test('server: validation, isolation, 7 days kept, size limits, orphan cleanup', async () => {
    const b = await import('../worker/src/backups.js');
    const { runCron } = await import('../worker/src/cron.js');
    const env = newEnv();
    const a = device(env, 2);
    await link(a);
    const acc = a.store.meta.get(META_ACCOUNT);
    const other = await register2(env);
    const h = (u) => ({ 'X-User-Id': u.userId, Authorization: `Bearer ${u.deviceSecret}`, 'Content-Type': 'application/json' });
    const post = (u, body) => worker.fetch(new Request(`${API}/api/backup`, { method: 'POST', headers: h(u), body: JSON.stringify(body) }), env, {});
    assert.equal((await post(acc, { data: '<script>' })).status, 400);
    assert.equal((await post(acc, { data: `gz1.${'A'.repeat(1_100_000)}` })).status, 413);
    assert.equal((await post(other, { data: 'gz1.AAAA' })).status, 409, 'no Telegram');
    assert.equal((await post({ ...acc, deviceSecret: other.deviceSecret }, { data: 'gz1.AAAA' })).status, 401);
    for (let i = 1; i <= 10; i += 1) assert.ok((await b.saveBackup(env, acc.userId, { data: 'gz1.AAAA', workouts: i }, `2026-11-${String(i).padStart(2, '0')}`)).backup);
    const list = await b.listBackups(env, acc.userId);
    assert.deepEqual(list.map((x) => x.date.slice(8)), ['10', '09', '08', '07', '06', '05', '04']);
    assert.equal(await b.readBackup(env, other.userId, '2026-11-10'), null);
    env.DB.db.exec(`UPDATE cloud_backups SET bytes = ${b.MAX_TOTAL_CHARS}`);
    assert.equal((await b.saveBackup(env, acc.userId, { data: 'gz1.AAAA' }, '2026-11-11')).status, 507);
    env.DB.db.exec("UPDATE users SET telegram_chat_id = NULL, updated_at = '2026-01-01T00:00:00.000Z'");
    await runCron(env, Date.parse('2026-12-22T03:01:00Z'));
    assert.equal(env.DB.rows('SELECT * FROM cloud_backups').length, 0);
  });

  test('screens: offer, automatic, not linked', async () => {
    const env = newEnv();
    const d = device(env, 2);
    assert.match(ui.renderCloud(d.client.view()), /Підключіть Telegram/);
    await link(d);
    await d.client.saveCloud();
    assert.match(ui.renderCloud(d.client.view()), /Зберігається автоматично/);
    const fresh = device(env, 0);
    await link(fresh);
    const html = ui.renderCloud(fresh.client.view());
    assert.match(html, /Знайдено копію: 2 тренування/);
    assert.match(html, /data-action="cloud-restore" data-date="\d{4}-\d{2}-\d{2}"/);
  });
});
