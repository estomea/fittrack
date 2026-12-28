// FitTrack Telegram bot 2.1.0 — Worker tests (node:test + real SQLite via node:sqlite).
// Run: npm test

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { D1Sqlite } from './helpers/d1-sqlite.js';
import worker from '../worker/src/index.js';
import { reminderText } from '../worker/src/messages.js';
import { runCron, LATE_LIMIT_MS } from '../worker/src/cron.js';
import { randomToken, sha256Hex, timingSafeEqual, secretEquals, TOKEN_RE, UUID_RE } from '../worker/src/crypto.js';
import { localParts, zonedToUtc, nextOccurrence, isValidTimeZone } from '../worker/src/time.js';
import { sanitizeSnapshot, sanitizeNotify, DEFAULT_NOTIFY, MAX_SYNC_BYTES } from '../worker/src/validate.js';
import { parseCommand } from '../worker/src/bot.js';
import { parseSleepText, parseSleepCallback, sleepProblem, withTelegramSleep, sleepButtons, wakeRows, bedtimeRows } from '../worker/src/sleep.js';
import { addDaysKey } from '../worker/src/time.js';
import * as T from '../worker/src/messages.js';
import * as calc from '../public/js/calc.js';
import * as schema from '../public/js/schema.js';
import { PROGRAM_TEMPLATES, getBuiltinExercise } from '../public/js/data.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const MIGRATIONS = path.join(ROOT, 'worker', 'migrations');
const ORIGIN = 'https://estomea.github.io';
const WEBHOOK_SECRET = 'test_webhook_secret-1234567890';
const BASE = 'https://fittrack-bot.example.workers.dev';

// ---------------------------------------------------------------- harness

function makeEnv() {
  const sent = [];
  let reply = () => ({ status: 200, body: { ok: true, result: { message_id: 1 } } });
  const env = {
    DB: new D1Sqlite().migrate(MIGRATIONS),
    BOT_TOKEN: '123456:TEST-TOKEN',
    WEBHOOK_SECRET,
    BOT_USERNAME: 'FitTrackTestBot',
    APP_URL: 'https://estomea.github.io/fittrack/',
    ALLOWED_ORIGINS: ORIGIN,
    MAX_SENDS_PER_RUN: '40',
    FETCH: async (url, init) => {
      const method = String(url).split('/').pop();
      const body = JSON.parse(init.body);
      sent.push({ method, body, url: String(url) });
      const r = reply(method, body);
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
    },
  };
  return { env, sent, setReply: (fn) => { reply = fn; } };
}

async function call(env, method, p, { headers = {}, body, origin = ORIGIN, raw } = {}) {
  const h = { ...headers };
  if (origin) h.Origin = origin;
  let payload;
  if (raw !== undefined) payload = raw;
  else if (body !== undefined) { payload = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
  const res = await worker.fetch(new Request(BASE + p, { method, headers: h, body: payload }), env, { waitUntil() {} });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, headers: res.headers, json, text };
}

const auth = (acc) => ({ 'X-User-Id': acc.userId, Authorization: `Bearer ${acc.deviceSecret}` });

let ipCounter = 0;
async function register(env) {
  ipCounter += 1;
  const r = await call(env, 'POST', '/api/register', { headers: { 'CF-Connecting-IP': `198.51.${Math.floor(ipCounter / 250)}.${ipCounter % 250}` } });
  assert.equal(r.status, 201);
  return r.json;
}

async function webhook(env, update, secret = WEBHOOK_SECRET) {
  const headers = { 'Content-Type': 'application/json' };
  if (secret !== null) headers['X-Telegram-Bot-Api-Secret-Token'] = secret;
  const res = await worker.fetch(new Request(`${BASE}/api/webhook/telegram`, { method: 'POST', headers, body: JSON.stringify(update) }), env, {});
  return res.status;
}

let updateId = 1;
function startUpdate(chatId, text, firstName = 'Олена') {
  updateId += 1;
  return { update_id: updateId, message: { message_id: updateId, date: 0, text, chat: { id: chatId, type: 'private' }, from: { id: chatId, is_bot: false, first_name: firstName, username: 'olena_fit' } } };
}

async function linkToken(env, acc) {
  const r = await call(env, 'POST', '/api/telegram/link-token', { headers: auth(acc) });
  assert.equal(r.status, 200);
  const m = /^https:\/\/t\.me\/FitTrackTestBot\?start=([A-Za-z0-9_-]{43})$/.exec(r.json.url);
  assert.ok(m, r.json.url);
  return m[1];
}

async function linked(env, chatId = 555001) {
  const acc = await register(env);
  const token = await linkToken(env, acc);
  assert.equal(await webhook(env, startUpdate(chatId, `/start ${token}`)), 200);
  return acc;
}

const getEx = (id) => getBuiltinExercise(id);
const program = PROGRAM_TEMPLATES.find((p) => p.id === 'tpl-gym-lever');

function snapshotFor(today, { workouts = [], supplements, supplementLogs = [], sleep = [] } = {}) {
  const settings = schema.sanitizeSettings({ schedule: [1, 3, 5], activeProgramId: program.id });
  return calc.buildBotSnapshot({
    settings, workouts, program, getEx, today,
    supplements: supplements || [schema.cleanSupplement({ id: 'sp-crea', name: 'Креатин_<b>*', dose: '5 г', times: ['09:00'], days: [0, 1, 2, 3, 4, 5, 6] })],
    supplementLogs, sleep,
  });
}

async function sync(env, acc, snapshot, extra = {}) {
  return call(env, 'POST', '/api/sync', { headers: auth(acc), body: { snapshot, timezone: 'Europe/Kyiv', notify: DEFAULT_NOTIFY, ...extra } });
}

// ======================================================= crypto

describe('Bot crypto', () => {
  test('device secret and link tokens are 32 random bytes in base64url', () => {
    const a = randomToken(32);
    const b = randomToken(32);
    assert.match(a, TOKEN_RE);
    assert.notEqual(a, b);
    assert.match(crypto.randomUUID(), UUID_RE);
  });

  test('SHA-256 matches the standard test vector', async () => {
    assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  test('constant-time comparison: equal, different and different-length inputs', async () => {
    const h = await sha256Hex('secret');
    assert.equal(timingSafeEqual(h, await sha256Hex('secret')), true);
    assert.equal(timingSafeEqual(h, await sha256Hex('secreT')), false);
    assert.equal(timingSafeEqual(h, h.slice(1)), false);
    assert.equal(await secretEquals('x', 'x'), true);
    assert.equal(await secretEquals('x', 'y'), false);
    assert.equal(await secretEquals('x', ''), false, 'an unset secret never matches');
  });
});

// ======================================================= registration & auth

describe('Registration and device authentication', () => {
  let ctx;
  beforeEach(() => { ctx = makeEnv(); });

  test('register returns userId + deviceSecret once; only the SHA-256 hash is stored', async () => {
    const acc = await register(ctx.env);
    assert.match(acc.userId, UUID_RE);
    assert.match(acc.deviceSecret, TOKEN_RE);
    const [row] = ctx.env.DB.rows('SELECT * FROM users');
    assert.equal(row.secret_hash, await sha256Hex(acc.deviceSecret));
    assert.ok(!JSON.stringify(ctx.env.DB.rows('SELECT * FROM users')).includes(acc.deviceSecret));
  });

  test('registrations from one IP are limited (10 per hour per isolate)', async () => {
    const headers = { 'CF-Connecting-IP': '203.0.113.77' };
    const codes = [];
    for (let i = 0; i < 11; i += 1) codes.push((await call(ctx.env, 'POST', '/api/register', { headers })).status);
    assert.deepEqual(codes.slice(0, 10), Array(10).fill(201));
    assert.equal(codes[10], 429);
  });

  test('register needs an allowed Origin', async () => {
    assert.equal((await call(ctx.env, 'POST', '/api/register', { origin: null })).status, 403);
    assert.equal((await call(ctx.env, 'POST', '/api/register', { origin: 'https://evil.example' })).status, 403);
  });

  test('protected endpoints answer 401 for missing, malformed or wrong credentials', async () => {
    const acc = await register(ctx.env);
    const wrong = randomToken(32);
    for (const headers of [{}, { 'X-User-Id': acc.userId }, { 'X-User-Id': 'not-a-uuid', Authorization: `Bearer ${acc.deviceSecret}` },
      { 'X-User-Id': acc.userId, Authorization: `Bearer ${wrong}` }, { 'X-User-Id': crypto.randomUUID(), Authorization: `Bearer ${acc.deviceSecret}` }]) {
      assert.equal((await call(ctx.env, 'GET', '/api/status', { headers })).status, 401);
    }
    const ok = await call(ctx.env, 'GET', '/api/status', { headers: auth(acc) });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.linked, false);
    assert.ok(!ok.text.includes(acc.deviceSecret), 'the secret is never returned again');
  });

  test('CORS: allowed origins and any localhost port get headers; others are refused', async () => {
    const pre = await call(ctx.env, 'OPTIONS', '/api/sync');
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), ORIGIN);
    assert.match(pre.headers.get('access-control-allow-headers'), /X-User-Id/);
    for (const o of ['http://localhost:3000', 'http://127.0.0.1:5173']) {
      const r = await call(ctx.env, 'OPTIONS', '/api/status', { origin: o });
      assert.equal(r.headers.get('access-control-allow-origin'), o);
    }
    assert.equal((await call(ctx.env, 'OPTIONS', '/api/status', { origin: 'https://estomea.github.io.evil.com' })).status, 403);
    assert.equal((await call(ctx.env, 'GET', '/api/health', { origin: 'http://localhost.evil.com' })).status, 403);
  });

  test('health reports D1 availability', async () => {
    const r = await call(ctx.env, 'GET', '/api/health');
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.version, '2.4.0');
  });
});

// ======================================================= linking

describe('One-time Telegram link token', () => {
  let ctx;
  beforeEach(() => { ctx = makeEnv(); });

  test('valid token links the chat, sends the welcome menu and is stored only as a hash', async () => {
    const acc = await register(ctx.env);
    const token = await linkToken(ctx.env, acc);
    const [tok] = ctx.env.DB.rows('SELECT * FROM telegram_link_tokens');
    assert.equal(tok.token_hash, await sha256Hex(token));
    assert.ok(tok.expires_at - Date.now() <= 15 * 60 * 1000 && tok.expires_at - Date.now() > 14 * 60 * 1000);
    assert.equal(await webhook(ctx.env, startUpdate(777, `/start ${token}`)), 200);
    const st = await call(ctx.env, 'GET', '/api/status', { headers: auth(acc) });
    assert.equal(st.json.linked, true);
    assert.equal(st.json.active, true);
    assert.equal(st.json.telegramName, 'Олена (@olena_fit)');
    const welcome = ctx.sent.find((m) => m.method === 'sendMessage');
    assert.equal(welcome.body.chat_id, 777);
    assert.equal(welcome.body.parse_mode, 'HTML');
    assert.ok(welcome.body.reply_markup.keyboard.flat().some((b) => b.text === '📅 Сьогодні'));
    assert.equal(ctx.env.DB.rows('SELECT * FROM telegram_link_tokens').length, 0, 'token consumed');
    assert.equal(ctx.env.DB.rows('SELECT * FROM reminder_schedule').length, 5, 'all default reminders scheduled');
  });

  test('a used token cannot be used again (by anyone)', async () => {
    const acc = await register(ctx.env);
    const token = await linkToken(ctx.env, acc);
    await webhook(ctx.env, startUpdate(777, `/start ${token}`));
    ctx.sent.length = 0;
    await webhook(ctx.env, startUpdate(888, `/start ${token}`, 'Зловмисник'));
    assert.match(ctx.sent[0].body.text, /недійсне або вже використане/);
    const [row] = ctx.env.DB.rows('SELECT telegram_chat_id FROM users WHERE id = ?', acc.userId);
    assert.equal(row.telegram_chat_id, '777', 'the chat was not hijacked');
  });

  test('an expired token is rejected and nothing is linked', async () => {
    const acc = await register(ctx.env);
    const token = await linkToken(ctx.env, acc);
    ctx.env.DB.db.prepare('UPDATE telegram_link_tokens SET expires_at = ?').run(Date.now() - 1000);
    await webhook(ctx.env, startUpdate(777, `/start ${token}`));
    assert.match(ctx.sent[0].body.text, /застаріло/);
    assert.equal((await call(ctx.env, 'GET', '/api/status', { headers: auth(acc) })).json.linked, false);
  });

  test('a new link token replaces the previous unused one', async () => {
    const acc = await register(ctx.env);
    const first = await linkToken(ctx.env, acc);
    await linkToken(ctx.env, acc);
    assert.equal(ctx.env.DB.rows('SELECT * FROM telegram_link_tokens').length, 1);
    await webhook(ctx.env, startUpdate(777, `/start ${first}`));
    assert.match(ctx.sent[0].body.text, /недійсне/);
  });

  test('webhook without or with a wrong secret header is refused with 403', async () => {
    const acc = await register(ctx.env);
    const token = await linkToken(ctx.env, acc);
    assert.equal(await webhook(ctx.env, startUpdate(777, `/start ${token}`), null), 403);
    assert.equal(await webhook(ctx.env, startUpdate(777, `/start ${token}`), 'wrong'), 403);
    assert.equal(ctx.sent.length, 0);
    assert.equal(ctx.env.DB.rows('SELECT * FROM telegram_link_tokens').length, 1, 'token untouched');
  });

  test('a chat linked to another account moves only after confirmation (no silent hijack)', async () => {
    const old = await linked(ctx.env, 4242);
    const fresh = await register(ctx.env);
    const token = await linkToken(ctx.env, fresh);
    ctx.sent.length = 0;
    await webhook(ctx.env, startUpdate(4242, `/start ${token}`));
    assert.match(ctx.sent[0].body.text, /уже підключено до іншого FitTrack/);
    assert.equal(ctx.sent[0].body.reply_markup.inline_keyboard[0][0].callback_data, `relink:${token}`);
    assert.equal((await call(ctx.env, 'GET', '/api/status', { headers: auth(old) })).json.linked, true, 'nothing moved yet');
    assert.equal((await call(ctx.env, 'GET', '/api/status', { headers: auth(fresh) })).json.linked, false);
    assert.equal(ctx.env.DB.rows('SELECT * FROM telegram_link_tokens').length, 1, 'token not consumed');
    // «Ні» keeps everything as it was.
    await webhook(ctx.env, { update_id: 70, callback_query: { id: 'c0', from: { id: 4242 }, data: 'relink:no', message: { message_id: 3, chat: { id: 4242, type: 'private' } } } });
    assert.equal((await call(ctx.env, 'GET', '/api/status', { headers: auth(old) })).json.linked, true);
    // A different person cannot press the button for this chat.
    await webhook(ctx.env, { update_id: 71, callback_query: { id: 'c1', from: { id: 999 }, data: `relink:${token}`, message: { message_id: 3, chat: { id: 4242, type: 'private' } } } });
    assert.equal((await call(ctx.env, 'GET', '/api/status', { headers: auth(fresh) })).json.linked, false);
    // «Так» from the chat owner moves the chat.
    await webhook(ctx.env, { update_id: 72, callback_query: { id: 'c2', from: { id: 4242, first_name: 'Олена' }, data: `relink:${token}`, message: { message_id: 3, chat: { id: 4242, type: 'private' } } } });
    assert.equal((await call(ctx.env, 'GET', '/api/status', { headers: auth(old) })).json.linked, false);
    assert.equal((await call(ctx.env, 'GET', '/api/status', { headers: auth(fresh) })).json.linked, true);
    assert.equal(ctx.env.DB.rows('SELECT * FROM reminder_schedule WHERE user_id = ?', old.userId).length, 0);
  });

  test('bot /disconnect asks first, then unlinks on «Так»', async () => {
    const acc = await linked(ctx.env, 9001);
    ctx.sent.length = 0;
    await webhook(ctx.env, startUpdate(9001, '🔌 Відключити бота'));
    assert.equal(ctx.sent[0].body.reply_markup.inline_keyboard[0][0].callback_data, 'disc:yes');
    assert.equal((await call(ctx.env, 'GET', '/api/status', { headers: auth(acc) })).json.linked, true, 'nothing happens before confirmation');
    await webhook(ctx.env, { update_id: 99, callback_query: { id: 'cq1', from: { id: 9001 }, data: 'disc:yes', message: { message_id: 5, chat: { id: 9001, type: 'private' } } } });
    assert.equal((await call(ctx.env, 'GET', '/api/status', { headers: auth(acc) })).json.linked, false);
    assert.equal(ctx.env.DB.rows('SELECT * FROM reminder_schedule').length, 0);
  });

  test('parseCommand understands commands, @botname suffixes and menu buttons', () => {
    assert.deepEqual(parseCommand('/start abc_DEF-1'), { command: 'start', arg: 'abc_DEF-1' });
    assert.deepEqual(parseCommand('/today@FitTrackTestBot'), { command: 'today', arg: '' });
    assert.deepEqual(parseCommand('📊 Статистика'), { command: 'stats', arg: '' });
    assert.equal(parseCommand('привіт'), null);
  });
});

// ======================================================= isolation

describe('Strict user isolation', () => {
  test('user A cannot read, change or delete user B', async () => {
    const { env } = makeEnv();
    const a = await linked(env, 1001);
    const b = await linked(env, 1002);
    const snapB = snapshotFor('2026-12-14');
    assert.equal((await sync(env, b, snapB)).status, 200);
    const bBefore = env.DB.rows('SELECT * FROM user_snapshots WHERE user_id = ?', b.userId)[0];

    // A's secret with B's id → 401 everywhere.
    const forged = { 'X-User-Id': b.userId, Authorization: `Bearer ${a.deviceSecret}` };
    assert.equal((await call(env, 'GET', '/api/status', { headers: forged })).status, 401);
    assert.equal((await call(env, 'POST', '/api/sync', { headers: forged, body: { snapshot: snapshotFor('2026-12-15') } })).status, 401);
    assert.equal((await call(env, 'DELETE', '/api/account', { headers: forged })).status, 401);
    assert.equal((await call(env, 'POST', '/api/telegram/link-token', { headers: forged })).status, 401);

    // A's own sync touches only A's rows; extra fields such as userId in the body are ignored.
    assert.equal((await sync(env, a, snapshotFor('2026-12-15'), { userId: b.userId })).status, 200);
    assert.deepEqual(env.DB.rows('SELECT * FROM user_snapshots WHERE user_id = ?', b.userId)[0], bBefore);

    // A deletes their account: B keeps everything.
    assert.equal((await call(env, 'DELETE', '/api/account', { headers: auth(a) })).status, 200);
    assert.equal(env.DB.rows('SELECT * FROM users WHERE id = ?', a.userId).length, 0);
    for (const t of ['user_snapshots', 'reminder_schedule', 'notification_logs', 'telegram_link_tokens']) {
      assert.equal(env.DB.rows(`SELECT * FROM ${t} WHERE user_id = ?`, a.userId).length, 0, t);
    }
    const st = await call(env, 'GET', '/api/status', { headers: auth(b) });
    assert.equal(st.json.linked, true);
    assert.equal(env.DB.rows('SELECT * FROM reminder_schedule WHERE user_id = ?', b.userId).length, 5);
    assert.equal((await call(env, 'GET', '/api/status', { headers: auth(a) })).status, 401, 'deleted account is gone');
  });

  test('account deletion sends a farewell message before forgetting the chat', async () => {
    const { env, sent } = makeEnv();
    const a = await linked(env, 3003);
    sent.length = 0;
    await call(env, 'DELETE', '/api/account', { headers: auth(a) });
    assert.equal(sent[0].body.chat_id, '3003');
    assert.match(sent[0].body.text, /видалено/);
  });
});

// ======================================================= sync validation

describe('Snapshot validation and payload limits', () => {
  let ctx;
  let acc;
  beforeEach(async () => { ctx = makeEnv(); acc = await linked(ctx.env, 2002); });

  test('a valid snapshot is stored whitelisted; an identical one writes nothing', async () => {
    const snap = snapshotFor('2026-12-14');
    const r1 = await sync(ctx.env, acc, { ...snap, evil: '<script>', plan: { ...snap.plan, __proto__: { x: 1 } } });
    assert.equal(r1.status, 200);
    assert.equal(r1.json.changed, true);
    const stored = JSON.parse(ctx.env.DB.rows('SELECT snapshot_json FROM user_snapshots')[0].snapshot_json);
    assert.equal(stored.evil, undefined);
    assert.equal(stored.generatedAt, undefined);
    const r2 = await sync(ctx.env, acc, { ...snap, generatedAt: new Date().toISOString() });
    assert.equal(r2.json.changed, false, 'no D1 write for unchanged data');
  });

  test('rejects oversize, non-JSON, wrong content type, bad snapshots and bad time zones', async () => {
    const big = JSON.stringify({ snapshot: snapshotFor('2026-12-14'), pad: 'x'.repeat(MAX_SYNC_BYTES) });
    assert.equal((await call(ctx.env, 'POST', '/api/sync', { headers: { ...auth(acc), 'Content-Type': 'application/json' }, raw: big })).status, 413);
    assert.equal((await call(ctx.env, 'POST', '/api/sync', { headers: { ...auth(acc), 'Content-Type': 'application/json' }, raw: '{oops' })).status, 400);
    assert.equal((await call(ctx.env, 'POST', '/api/sync', { headers: { ...auth(acc), 'Content-Type': 'text/plain' }, raw: '{}' })).status, 415);
    assert.equal((await sync(ctx.env, acc, { schema: 2, today: '2026-13-45' })).status, 400);
    assert.equal((await sync(ctx.env, acc, [])).status, 400);
    assert.equal((await sync(ctx.env, acc, snapshotFor('2026-12-14'), { timezone: 'Mars/Olympus' })).status, 400);
  });

  test('sanitizeSnapshot truncates strings and clamps numbers', () => {
    const snap = snapshotFor('2026-12-14');
    snap.prs = [{ exercise: 'x'.repeat(500), weightKg: 1e12, reps: -5, e1rmKg: 'NaN', date: 'bad' }];
    const clean = sanitizeSnapshot(snap);
    assert.equal(clean.prs[0].exercise.length, 100);
    assert.equal(clean.prs[0].weightKg, 10000);
    assert.equal(clean.prs[0].reps, 0);
    assert.equal(clean.prs[0].date, null);
    assert.equal(sanitizeSnapshot({ ...snap, schema: 99 }), null);
  });

  test('changing reminder times or the time zone reschedules reminders', async () => {
    const before = ctx.env.DB.rows("SELECT due_at FROM reminder_schedule WHERE notif_type = 'workout'")[0].due_at;
    const notify = sanitizeNotify({ ...DEFAULT_NOTIFY, workout: { on: true, time: '06:30' }, sleep: { on: false, time: '22:00' } });
    const r = await sync(ctx.env, acc, snapshotFor('2026-12-14'), { notify, timezone: 'America/New_York' });
    assert.equal(r.json.timezone, 'America/New_York');
    assert.equal(r.json.notify.workout.time, '06:30');
    const rows = ctx.env.DB.rows('SELECT * FROM reminder_schedule ORDER BY notif_type');
    assert.deepEqual(rows.map((x) => x.notif_type), ['monthly', 'supplements', 'weekly', 'workout']);
    const due = rows.find((x) => x.notif_type === 'workout').due_at;
    assert.notEqual(due, before);
    assert.equal(localParts(due, 'America/New_York').time, '06:30');
  });
});

// ======================================================= time zones & cron

describe('Local time and reminders (Cron)', () => {
  test('local date/time from an IANA zone, including DST', () => {
    const winter = Date.UTC(2026, 11, 14, 22, 30); // 14 Dec 22:30 UTC
    assert.deepEqual([localParts(winter, 'Europe/Kyiv').date, localParts(winter, 'Europe/Kyiv').time], ['2026-12-15', '00:30']);
    assert.equal(localParts(winter, 'America/New_York').time, '17:30');
    assert.equal(zonedToUtc('2026-12-14', '17:00', 'Europe/Kyiv'), Date.UTC(2026, 11, 14, 15, 0));
    assert.equal(zonedToUtc('2026-07-14', '17:00', 'Europe/Kyiv'), Date.UTC(2026, 6, 14, 14, 0), 'summer time is UTC+3');
    assert.equal(isValidTimeZone('Europe/Kyiv'), true);
    assert.equal(isValidTimeZone('Nope/Zone'), false);
  });

  test('nextOccurrence: later today, tomorrow, weekly and across the DST change', () => {
    const tz = 'Europe/Kyiv';
    const morning = Date.UTC(2026, 11, 14, 8, 0); // 10:00 Kyiv, Monday
    assert.equal(nextOccurrence(tz, '17:00', morning), Date.UTC(2026, 11, 14, 15, 0));
    assert.equal(nextOccurrence(tz, '09:00', morning), Date.UTC(2026, 11, 15, 7, 0));
    assert.equal(nextOccurrence(tz, '19:00', morning, 0), Date.UTC(2026, 11, 20, 17, 0), 'next Sunday 19:00');
    // Last Sunday of March 2027 Kyiv moves to UTC+3: 17:00 on the 28th is 14:00 UTC.
    assert.equal(nextOccurrence(tz, '17:00', Date.UTC(2027, 2, 27, 16, 0)), Date.UTC(2027, 2, 28, 14, 0));
  });

  async function setupDue(env, acc, type, dueAt) {
    env.DB.db.prepare('UPDATE reminder_schedule SET due_at = ? WHERE user_id = ? AND notif_type = ?').run(dueAt, acc.userId, type);
  }

  test('sends a due workout reminder once per local day, then reschedules for tomorrow', async () => {
    const { env, sent } = makeEnv();
    const acc = await linked(env, 6006);
    await sync(env, acc, snapshotFor('2026-12-14')); // Monday: training day, not done
    const now = Date.UTC(2026, 11, 14, 15, 2); // 17:02 Kyiv
    await setupDue(env, acc, 'workout', Date.UTC(2026, 11, 14, 15, 0));
    sent.length = 0;
    const s1 = await runCron(env, now);
    assert.equal(s1.sent, 1);
    assert.match(sent[0].body.text, /Час тренування/);
    assert.equal(sent[0].body.chat_id, '6006');
    const row = env.DB.rows("SELECT due_at FROM reminder_schedule WHERE notif_type = 'workout'")[0];
    assert.equal(row.due_at, Date.UTC(2026, 11, 15, 15, 0), 'next one tomorrow 17:00 Kyiv');
    // Force it due again on the same local day: the log blocks a second message.
    await setupDue(env, acc, 'workout', Date.UTC(2026, 11, 14, 15, 5));
    sent.length = 0;
    const s2 = await runCron(env, Date.UTC(2026, 11, 14, 15, 6));
    assert.equal(s2.sent, 0);
    assert.equal(s2.duplicate, 1);
    assert.equal(sent.length, 0);
    assert.equal(env.DB.rows('SELECT * FROM notification_logs').length, 1);
  });

  test('no workout reminder on a rest day or when the workout is already done', async () => {
    const { env, sent } = makeEnv();
    const acc = await linked(env, 6007);
    await sync(env, acc, snapshotFor('2026-12-15')); // Tuesday: rest
    await setupDue(env, acc, 'workout', Date.UTC(2026, 11, 15, 15, 0));
    sent.length = 0;
    assert.equal((await runCron(env, Date.UTC(2026, 11, 15, 15, 1))).sent, 0);
    const done = calc.buildBotSnapshot({ ...{ settings: schema.sanitizeSettings({ schedule: [1, 3, 5], activeProgramId: program.id }) }, program, getEx, today: '2026-12-16', supplements: [], supplementLogs: [], sleep: [],
      workouts: [{ id: 'w1', date: '2026-12-16', name: 'A', startedAt: '2026-12-16T08:00:00Z', finishedAt: '2026-12-16T09:00:00Z', exercises: [], deletedAt: null }] });
    await sync(env, acc, done);
    await setupDue(env, acc, 'workout', Date.UTC(2026, 11, 16, 15, 0));
    assert.equal((await runCron(env, Date.UTC(2026, 11, 16, 15, 1))).sent, 0);
    assert.equal(sent.length, 0);
  });

  test('uses the upcoming plan when the phone has not synced today', async () => {
    const { env, sent } = makeEnv();
    const acc = await linked(env, 6008);
    await sync(env, acc, snapshotFor('2026-12-14')); // synced Monday
    await setupDue(env, acc, 'workout', Date.UTC(2026, 11, 16, 15, 0)); // Wednesday
    sent.length = 0;
    assert.equal((await runCron(env, Date.UTC(2026, 11, 16, 15, 1))).sent, 1);
    assert.match(sent[0].body.text, /Час тренування/);
  });

  test('supplement and sleep reminders follow the data; HTML in names is escaped', async () => {
    const { env, sent } = makeEnv();
    const acc = await linked(env, 6009);
    await sync(env, acc, snapshotFor('2026-12-14'));
    await setupDue(env, acc, 'supplements', Date.UTC(2026, 11, 14, 8, 0));
    await setupDue(env, acc, 'sleep', Date.UTC(2026, 11, 14, 8, 0));
    sent.length = 0;
    const s = await runCron(env, Date.UTC(2026, 11, 14, 8, 1));
    assert.equal(s.sent, 2);
    const supp = sent.find((m) => /добавки/.test(m.body.text)).body.text;
    assert.match(supp, /Креатин_&lt;b&gt;\*/);
    assert.ok(!supp.includes('<b>*'));
    assert.ok(sent.some((m) => /записати сон/.test(m.body.text)));
  });

  test('weekly report on Sunday', async () => {
    const { env, sent } = makeEnv();
    const acc = await linked(env, 6010);
    await sync(env, acc, snapshotFor('2026-12-20'));
    await setupDue(env, acc, 'weekly', Date.UTC(2026, 11, 20, 17, 0));
    sent.length = 0;
    assert.equal((await runCron(env, Date.UTC(2026, 11, 20, 17, 1))).sent, 1);
    assert.match(sent[0].body.text, /Тижневий звіт/);
    const next = env.DB.rows("SELECT due_at FROM reminder_schedule WHERE notif_type = 'weekly'")[0].due_at;
    assert.equal(next, Date.UTC(2026, 11, 27, 17, 0));
  });

  test('monthly report on the 1st: the month that has just ended, once, then the next 1st', async () => {
    const { env, sent } = makeEnv();
    const acc = await linked(env, 6110);
    const w = (date, weight, reps = 10) => ({
      id: `w${date}`, date, name: 'А', startedAt: `${date}T10:00:00.000Z`, finishedAt: `${date}T11:00:00.000Z`, deletedAt: null, updatedAt: `${date}T11:00:00.000Z`,
      exercises: [{ uid: 'a', exerciseId: 'db-goblet', sets: [{ id: `s${date}`, type: 'N', weight, reps, completed: true, inputMode: 'single', dumbbellMode: null }] }],
    });
    const list = [w('2026-11-20', 20), w('2026-12-02', 20), w('2026-12-09', 22), w('2026-12-28', 25)];
    // The app was last opened on 29 December: the report is still about the whole known December.
    await sync(env, acc, snapshotFor('2026-12-29', { workouts: list }));
    const due = env.DB.rows("SELECT due_at FROM reminder_schedule WHERE notif_type = 'monthly'")[0].due_at;
    assert.equal(localParts(due, 'Europe/Kyiv').time, '12:00');
    assert.equal(localParts(due, 'Europe/Kyiv').d, 1);
    await setupDue(env, acc, 'monthly', Date.UTC(2027, 0, 1, 10, 0));
    env.DB.db.exec("DELETE FROM reminder_schedule WHERE notif_type <> 'monthly'");
    sent.length = 0;
    assert.equal((await runCron(env, Date.UTC(2027, 0, 1, 10, 1))).sent, 1);
    const { text } = sent[0].body;
    assert.match(text, /Підсумки: грудень 2026/);
    assert.match(text, /Тренувань: <b>3<\/b> \(на 2 більше, ніж попереднього місяця\)/);
    assert.match(text, /\+25%/);
    assert.match(text, /Дані станом на/);
    assert.equal(env.DB.rows("SELECT due_at FROM reminder_schedule WHERE notif_type = 'monthly'")[0].due_at, Date.UTC(2027, 1, 1, 10, 0));
    // Opened on 1 January: December is still in the snapshot, without the «as of» note.
    const fresh = reminderText('monthly', sanitizeSnapshot(snapshotFor('2027-01-01', { workouts: list })), '2027-01-01');
    assert.match(fresh, /грудень 2026/);
    assert.doesNotMatch(fresh, /станом на/);
    assert.equal(reminderText('monthly', sanitizeSnapshot(snapshotFor('2027-01-01')), '2027-01-01'), null, 'no workouts — no message');
    const old = snapshotFor('2027-01-01', { workouts: list });
    delete old.months;
    assert.equal(reminderText('monthly', sanitizeSnapshot(old), '2027-01-01'), null, 'an older app version sends no months');
  });

  test('403 from Telegram deactivates the user instead of crashing; /start brings them back', async () => {
    const { env, sent, setReply } = makeEnv();
    const acc = await linked(env, 6011);
    await sync(env, acc, snapshotFor('2026-12-14'));
    await setupDue(env, acc, 'workout', Date.UTC(2026, 11, 14, 15, 0));
    setReply(() => ({ status: 403, body: { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' } }));
    const s = await runCron(env, Date.UTC(2026, 11, 14, 15, 1));
    assert.equal(s.deactivated, 1);
    const st = await call(env, 'GET', '/api/status', { headers: auth(acc) });
    assert.equal(st.json.linked, true);
    assert.equal(st.json.active, false);
    assert.equal(env.DB.rows('SELECT * FROM reminder_schedule').length, 0);
    assert.equal(env.DB.rows('SELECT * FROM notification_logs').length, 0, 'the unsent reminder is not logged');
    setReply(() => ({ status: 200, body: { ok: true, result: {} } }));
    sent.length = 0;
    await webhook(env, startUpdate(6011, '/start'));
    assert.match(sent[0].body.text, /З поверненням/);
    assert.equal((await call(env, 'GET', '/api/status', { headers: auth(acc) })).json.active, true);
    assert.equal(env.DB.rows('SELECT * FROM reminder_schedule').length, 5);
  });

  test('429 leaves the reminder due for the next run; very late reminders are skipped', async () => {
    const { env, setReply } = makeEnv();
    const acc = await linked(env, 6012);
    await sync(env, acc, snapshotFor('2026-12-14'));
    const due = Date.UTC(2026, 11, 14, 15, 0);
    await setupDue(env, acc, 'workout', due);
    setReply(() => ({ status: 429, body: { ok: false, error_code: 429, parameters: { retry_after: 3 } } }));
    const s = await runCron(env, due + 60000);
    assert.equal(s.retry, 1);
    assert.equal(env.DB.rows("SELECT due_at FROM reminder_schedule WHERE notif_type = 'workout'")[0].due_at, due);
    assert.equal(env.DB.rows('SELECT * FROM notification_logs').length, 0);
    setReply(() => ({ status: 200, body: { ok: true, result: {} } }));
    const late = await runCron(env, due + LATE_LIMIT_MS + 60000);
    assert.equal(late.sent, 0);
    assert.ok(env.DB.rows("SELECT due_at FROM reminder_schedule WHERE notif_type = 'workout'")[0].due_at > due);
  });

  test('cron removes expired link tokens and respects the per-run send limit', async () => {
    const { env } = makeEnv();
    env.MAX_SENDS_PER_RUN = '2';
    const acc = await register(env);
    await linkToken(env, acc);
    env.DB.db.prepare('UPDATE telegram_link_tokens SET expires_at = 1').run();
    const users = [];
    for (let i = 0; i < 3; i += 1) users.push(await linked(env, 7000 + i));
    for (const u of users) {
      await sync(env, u, snapshotFor('2026-12-14'));
      await setupDue(env, u, 'workout', Date.UTC(2026, 11, 14, 15, 0));
    }
    const s = await runCron(env, Date.UTC(2026, 11, 14, 15, 1));
    assert.equal(s.due, 2);
    assert.equal(env.DB.rows('SELECT * FROM telegram_link_tokens WHERE user_id = ?', acc.userId).length, 0);
    assert.equal((await runCron(env, Date.UTC(2026, 11, 14, 15, 2))).sent, 1, 'the rest go out on the next run');
  });
});

// ======================================================= bot commands

describe('Bot commands', () => {
  test('/today, /stats, /supplements, /sleep and /settings answer in Ukrainian with the menu', async () => {
    const { env, sent } = makeEnv();
    const acc = await linked(env, 8080);
    await sync(env, acc, snapshotFor(localParts(Date.now(), 'Europe/Kyiv').date));
    for (const [cmd, re] of [['/today', /Сьогодні/], ['📊 Статистика', /Статистика/], ['/supplements', /Добавки|добавок/], ['/sleep', /Сон за 7 днів/], ['/settings', /Europe\/Kyiv/]]) {
      sent.length = 0;
      await webhook(env, startUpdate(8080, cmd));
      assert.match(sent[0].body.text, re, cmd);
      const rm = sent[0].body.reply_markup;
      assert.ok(rm.keyboard || rm.inline_keyboard, `${cmd}: menu keyboard (or ✅ buttons for /supplements)`);
    }
  });

  test('an unlinked chat gets instructions instead of data', async () => {
    const { env, sent } = makeEnv();
    await webhook(env, startUpdate(1234, '/today'));
    assert.match(sent[0].body.text, /Підключити Telegram/);
  });

  test('messages: Ukrainian plurals, tonnage and stale-data note', () => {
    assert.equal(T.plural(1, 'тренування', 'тренування', 'тренувань'), 'тренування');
    assert.equal(T.plural(5, 'тренування', 'тренування', 'тренувань'), 'тренувань');
    assert.equal(T.fmtTonnage(12450, 'kg'), '12,5 т');
    assert.equal(T.fmtDuration(445), '7 год 25 хв');
    const snap = sanitizeSnapshot(snapshotFor('2026-12-14'));
    assert.match(T.todayText(snap, '2026-12-16'), /Дані станом на понеділок, 14 грудня/);
  });
});

// ======================================================= «✅ Прийняв» from Telegram

describe('Supplement marks from Telegram', () => {
  const today = () => localParts(Date.now(), 'Europe/Kyiv').date;
  const twoSupps = () => [
    schema.cleanSupplement({ id: 'sp-crea', name: 'Креатин', dose: '5 г', times: ['09:00'], days: [0, 1, 2, 3, 4, 5, 6] }),
    schema.cleanSupplement({ id: 'sp-omega', name: 'Омега-3', dose: '', times: ['09:00', '21:00'], days: [0, 1, 2, 3, 4, 5, 6] }),
  ];
  const press = (env, chatId, data, from = chatId) => webhook(env, { update_id: Math.floor(Math.random() * 1e6), callback_query: { id: 'cb', from: { id: from }, data, message: { message_id: 77, chat: { id: chatId, type: 'private' } } } });

  test('/supplements shows ✅ buttons; a tap marks the intake, edits the message and reaches the PWA via /api/status', async () => {
    const { env, sent } = makeEnv();
    const acc = await linked(env, 1111);
    await sync(env, acc, snapshotFor(today(), { supplements: twoSupps() }));
    sent.length = 0;
    await webhook(env, startUpdate(1111, '💊 Добавки'));
    const rows = sent[0].body.reply_markup.inline_keyboard;
    assert.equal(rows.length, 4, 'three intakes + «усі»');
    assert.equal(rows[0][0].callback_data, `st:${today()}:0:sp-crea`);
    assert.equal(rows[3][0].callback_data, `sa:${today()}`);

    sent.length = 0;
    await press(env, 1111, `st:${today()}:0:sp-crea`);
    const editMsg = sent.find((m) => m.method === 'editMessageText');
    assert.match(editMsg.body.text, /\(1\/3\)/);
    assert.equal(editMsg.body.reply_markup.inline_keyboard.length, 3, 'two left + «усі»');
    await press(env, 1111, `st:${today()}:0:sp-crea`); // double tap: still one mark
    assert.equal(env.DB.rows('SELECT * FROM supplement_marks').length, 1);

    const st = await call(env, 'GET', '/api/status', { headers: auth(acc) });
    assert.deepEqual(st.json.supplementMarks.map((m) => [m.date, m.supplementId, m.slot]), [[today(), 'sp-crea', 0]]);

    await press(env, 1111, `sa:${today()}`);
    assert.equal(env.DB.rows('SELECT * FROM supplement_marks').length, 3);
    sent.length = 0;
    await webhook(env, startUpdate(1111, '/supplements'));
    assert.match(sent[0].body.text, /Усе прийнято/);
  });

  test('marks are refused for intakes not in the plan, for other chats and for old dates', async () => {
    const { env } = makeEnv();
    const a = await linked(env, 2221);
    const b = await linked(env, 2222);
    await sync(env, a, snapshotFor(today(), { supplements: twoSupps() }));
    await sync(env, b, snapshotFor(today(), { supplements: twoSupps() }));
    await press(env, 2221, `st:${today()}:3:sp-crea`); // no 4th time slot
    await press(env, 2221, `st:${today()}:0:sp-unknown`);
    await press(env, 2221, `st:${today()}:0:sp-crea`, 2222); // someone else pressing in A's chat
    await press(env, 2221, `st:2020-01-01:0:sp-crea`);
    assert.equal(env.DB.rows('SELECT * FROM supplement_marks').length, 0);
    await press(env, 2221, `st:${today()}:0:sp-crea`);
    assert.deepEqual(env.DB.rows('SELECT user_id FROM supplement_marks').map((r) => r.user_id), [a.userId], 'only A');
    assert.deepEqual((await call(env, 'GET', '/api/status', { headers: auth(b) })).json.supplementMarks, []);
  });

  test('the supplement reminder carries ✅ buttons and is skipped once everything is marked', async () => {
    const { env, sent } = makeEnv();
    const acc = await linked(env, 3331);
    const day = '2026-12-14';
    await sync(env, acc, snapshotFor(day, { supplements: [twoSupps()[0]] }));
    const due = Date.UTC(2026, 11, 14, 8, 0);
    env.DB.db.prepare("UPDATE reminder_schedule SET due_at = ? WHERE notif_type = 'supplements'").run(due);
    sent.length = 0;
    await runCron(env, due + 60000);
    const msg = sent.find((m) => m.method === 'sendMessage');
    assert.equal(msg.body.reply_markup.inline_keyboard[0][0].callback_data, `st:${day}:0:sp-crea`);
    assert.match(msg.body.reply_markup.inline_keyboard.at(-1)[0].text, /Відкрити FitTrack/);

    env.DB.db.prepare('INSERT INTO supplement_marks (user_id, date, supplement_id, slot, taken_at) VALUES (?, ?, ?, ?, ?)').run(acc.userId, '2026-12-15', 'sp-crea', 0, '2026-12-15T07:00:00.000Z');
    env.DB.db.prepare("UPDATE reminder_schedule SET due_at = ? WHERE notif_type = 'supplements'").run(Date.UTC(2026, 11, 15, 8, 0));
    sent.length = 0;
    const s = await runCron(env, Date.UTC(2026, 11, 15, 8, 1));
    assert.equal(s.sent, 0, 'already marked in Telegram');
  });

  test('deleting the account removes its marks', async () => {
    const { env } = makeEnv();
    const acc = await linked(env, 4441);
    await sync(env, acc, snapshotFor(today(), { supplements: twoSupps() }));
    await press(env, 4441, `sa:${today()}`);
    await call(env, 'DELETE', '/api/account', { headers: auth(acc) });
    assert.equal(env.DB.rows('SELECT * FROM supplement_marks').length, 0);
  });
});


describe('Sleep from Telegram', () => {
  const TZ = 'Europe/Kyiv';
  const day = '2026-12-14';
  const noon = Date.UTC(2026, 11, 14, 10, 0); // 12:00 in Kyiv
  const press = (env, chatId, data, from = chatId) => webhook(env, { update_id: 1, callback_query: { id: 'cb', from: { id: from }, data, message: { message_id: 77, chat: { id: chatId, type: 'private' } } } });
  const rows = (env) => env.DB.rows('SELECT * FROM sleep_marks ORDER BY user_id, date');
  const yesterday = () => addDaysKey(localParts(Date.now(), TZ).date, -1);

  test('text formats', () => {
    const p = (s) => { const r = parseSleepText(s); return r && [r.bedtime, r.wakeTime, r.quality, r.yesterday]; };
    for (const s of ['23:40 7:10', '23.40-07.10', '23:40 – 7:10', 'Сон 23:40 7:10', 'сон: 23:40 до 7:10', '/sleep 23:40 7:10', '/sleep@FitBot 23:40 7:10']) assert.deepEqual(p(s), ['23:40', '07:10', null, false], s);
    assert.deepEqual(p('вчора 00:15 8:00 4'), ['00:15', '08:00', 4, true]);
    for (const s of ['25:00 7:10', '23:40', '/sleep', '80 10', '23:40 7:10 9', 'привіт', '23:407:10', undefined]) assert.equal(p(s), null, String(s));
  });

  test('refuses old dates, times still ahead and swapped times', () => {
    assert.equal(sleepProblem(day, '23:40', '07:10', noon, TZ), null);
    assert.equal(sleepProblem('2026-12-13', '23:40', '13:10', noon, TZ), null, 'yesterday may end later than now');
    assert.equal(sleepProblem(day, '23:40', '12:30', noon, TZ), 'future');
    assert.equal(sleepProblem(day, '07:10', '23:40', noon, TZ), 'long');
    assert.equal(sleepProblem('2026-12-12', '23:40', '07:10', noon, TZ), 'old');
    assert.equal(sleepProblem('2026-12-15', '23:40', '07:10', noon, TZ), 'old');
  });

  test('buttons: valid callback data, future wake times hidden, nothing for today before 05:00', () => {
    const all = [...bedtimeRows(day), ...wakeRows(day, '23:30', noon, TZ)].flat();
    for (const b of all) assert.ok(parseSleepCallback(b.callback_data), b.callback_data);
    assert.equal(bedtimeRows(day).flat().at(-1).text, '04:00');
    assert.ok(!all.some((b) => b.text === '12:30'));
    assert.ok(all.some((b) => b.text === '12:00'));
    const night = Date.UTC(2026, 11, 14, 0, 0); // 02:00 in Kyiv
    assert.deepEqual(sleepButtons(night, TZ, () => false).flat().map((b) => b.callback_data), ['sl:2026-12-13']);
    assert.deepEqual(sleepButtons(night, TZ, () => true), []);
    for (const bad of ['sw:2026-12-14:2330', 'sb:2026-12-14:2560', 'sq:2026-12-14:6', 'sq:2026-12-14', 'sl:x', 'sl:2026-12-14:2330']) assert.equal(parseSleepCallback(bad), null, bad);
  });

  test('typed times are saved, rated, corrected and reach the PWA', async () => {
    const { env, sent } = makeEnv();
    const acc = await linked(env, 6001);
    sent.length = 0;
    await webhook(env, startUpdate(6001, 'вчора 23:40 7:10'));
    assert.match(sent[0].body.text, /Сон записано: 7 год 30 хв/);
    assert.equal(sent[0].body.reply_markup.inline_keyboard.flat().filter((b) => b.callback_data.startsWith('sq:')).length, 5);
    await press(env, 6001, `sq:${yesterday()}:4`);
    await webhook(env, startUpdate(6001, 'вчора 23:40 7:40'));
    const st = await call(env, 'GET', '/api/status', { headers: auth(acc) });
    assert.deepEqual(st.json.sleepMarks.map((n) => [n.date, n.bedtime, n.wakeTime, n.quality]), [[yesterday(), '23:40', '07:40', 4]], 'one night, quality kept');
  });

  test('buttons walk from bedtime to a saved night', async () => {
    const { env, sent } = makeEnv();
    await linked(env, 6002);
    sent.length = 0;
    const last = () => sent.filter((m) => m.method === 'editMessageText').at(-1).body;
    await press(env, 6002, `sl:${yesterday()}`);
    assert.match(last().text, /Коли лягли/);
    await press(env, 6002, last().reply_markup.inline_keyboard.flat().find((b) => b.text === '23:30').callback_data);
    assert.match(last().text, /Коли прокинулися/);
    await press(env, 6002, last().reply_markup.inline_keyboard.flat().find((b) => b.text === '07:00').callback_data);
    assert.match(last().text, /7 год 30 хв/);
    assert.equal(rows(env).length, 1);
  });

  test('bad input and other chats save nothing', async () => {
    const { env, sent } = makeEnv();
    await linked(env, 6003);
    await linked(env, 6004);
    await webhook(env, startUpdate(6003, 'вчора 7:10 23:40'));
    assert.match(sent.at(-1).body.text, /16 год 30 хв/);
    await press(env, 6003, 'sw:2020-01-01:2330:0700');
    await press(env, 6003, `sw:${yesterday()}:2330:0700`, 6004);
    await press(env, 6003, `sq:${yesterday()}:4`); // nothing to rate
    await webhook(env, startUpdate(9999, 'вчора 23:40 7:10')); // not linked
    assert.equal(rows(env).length, 0);
  });

  test('a night counts until the app syncs a newer snapshot', () => {
    const snap = snapshotFor(day, { sleep: [schema.cleanSleep({ date: '2026-12-13', bedtime: '23:00', wakeTime: '07:00', quality: 5 })] });
    const n = { date: day, bedtime: '23:40', wakeTime: '05:40', quality: 3, updatedAt: '2026-12-14T08:00:00.000Z' };
    const out = withTelegramSleep(snap, [n], '2026-12-14T07:00:00.000Z', day);
    assert.equal(out.sleep.last7.at(-1).minutes, 360);
    assert.deepEqual([out.sleep.avgMinutes, out.sleep.avgQuality, out.sleep.lastDate], [420, 4, day]);
    assert.equal(T.sleepLoggedFor(out, day), true);
    assert.equal(withTelegramSleep(snap, [n], '2026-12-14T09:00:00.000Z', day), snap);
    const next = withTelegramSleep(snap, [{ ...n, date: '2026-12-16' }], '2026-12-14T07:00:00.000Z', '2026-12-16');
    assert.deepEqual(next.sleep.last7.map((x) => x.date).slice(-2), ['2026-12-15', '2026-12-16'], 'the app was closed for two days');
  });

  test('the reminder has a button and is skipped once the night is logged in Telegram', async () => {
    const { env, sent } = makeEnv();
    const acc = await linked(env, 6005);
    await sync(env, acc, snapshotFor(day));
    env.DB.db.prepare("UPDATE user_snapshots SET updated_at = '2026-12-14T05:00:00.000Z'").run();
    const due = Date.UTC(2026, 11, 14, 20, 0);
    const setDue = () => env.DB.db.prepare("UPDATE reminder_schedule SET due_at = CASE notif_type WHEN 'sleep' THEN ? ELSE ? END").run(due, due + 9e9);
    setDue();
    sent.length = 0;
    assert.equal((await runCron(env, due + 60000)).sent, 1);
    assert.equal(sent[0].body.reply_markup.inline_keyboard[0][0].callback_data, `sl:${day}`);
    env.DB.db.prepare('DELETE FROM notification_logs').run();
    env.DB.db.prepare('INSERT INTO sleep_marks VALUES (?, ?, ?, ?, ?, ?)').run(acc.userId, day, '23:40', '07:10', null, '2026-12-14T06:00:00.000Z');
    setDue();
    assert.equal((await runCron(env, due + 60000)).sent, 0);
  });

  test('nights are removed with the account', async () => {
    const { env } = makeEnv();
    const acc = await linked(env, 6006);
    await webhook(env, startUpdate(6006, 'вчора 23:40 7:10'));
    assert.equal(rows(env).length, 1);
    await call(env, 'DELETE', '/api/account', { headers: auth(acc) });
    assert.equal(rows(env).length, 0);
  });
});
