// FitTrack bot — api.js
// HTTP API for the FitTrack PWA: CORS, device registration, Telegram link
// tokens, status, sync and account deletion.

import { randomToken, sha256Hex } from './crypto.js';
import { isValidTimeZone, localParts } from './time.js';
import { sanitizeSnapshot, sanitizeNotify, notifyFromJSON, safeParse, MAX_SYNC_BYTES } from './validate.js';
import { sendMessage } from './telegram.js';
import {
  authenticate, scheduleStatements, deleteAccountStatements, nowISO, userTimeZone, LINK_TOKEN_TTL_MS,
} from './accounts.js';
import { ACCOUNT_DELETED } from './messages.js';
import { recentMarks } from './marks.js';
import { recentSleep } from './sleep.js';
import { latestBackup, listBackups, readBackup, saveBackup, MAX_BACKUP_BODY } from './backups.js';

export const API_VERSION = '2.4.0';
const LOCAL_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

// ------------------------------------------------------------------ CORS

export function allowedOrigins(env) {
  const list = typeof env.ALLOWED_ORIGINS === 'string' && env.ALLOWED_ORIGINS.trim()
    ? env.ALLOWED_ORIGINS : 'https://estomea.github.io';
  return list.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
}

export function isAllowedOrigin(origin, env) {
  if (!origin) return false;
  return allowedOrigins(env).includes(origin) || LOCAL_ORIGIN_RE.test(origin);
}

function corsHeaders(origin, env) {
  if (!isAllowedOrigin(origin, env)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-User-Id',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(status, body, cors = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...cors,
    },
  });
}

/** Read a JSON body of at most `max` bytes (streamed, so a lying Content-Length cannot get past). */
export async function readJsonBody(request, max) {
  const type = request.headers.get('Content-Type') || '';
  if (!/^application\/json\b/i.test(type)) return { error: 415 };
  const declared = Number(request.headers.get('Content-Length') || 0);
  if (declared > max) return { error: 413 };
  if (!request.body) return { error: 400 };
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { try { await reader.cancel(); } catch { /* ignore */ } return { error: 413 }; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) { bytes.set(c, offset); offset += c.byteLength; }
  try {
    return { value: safeParse(new TextDecoder().decode(bytes)) };
  } catch {
    return { error: 400 };
  }
}

// ------------------------------------------------------- registration limit

// Best-effort brake on mass registrations: per Worker isolate, per IP. Not a
// security boundary (see README_TELEGRAM_BOT.md), but it keeps casual abuse
// from eating the free D1 write quota.
const REG_WINDOW_MS = 60 * 60 * 1000;
const REG_MAX = 10;
const regHits = new Map();

export function registrationAllowed(ip, now = Date.now()) {
  const key = ip || 'unknown';
  const hit = regHits.get(key);
  if (!hit || now - hit.start > REG_WINDOW_MS) {
    if (regHits.size > 5000) regHits.clear();
    regHits.set(key, { start: now, count: 1 });
    return true;
  }
  hit.count += 1;
  return hit.count <= REG_MAX;
}

// ---------------------------------------------------------------- routes

/** status + «✅ Прийняв» marks and nights from Telegram that the PWA should save. */
async function statusWithMarks(user, env) {
  const date = localParts(Date.now(), userTimeZone(user)).date;
  const linked = Boolean(user.telegram_chat_id);
  const body = {
    ...statusBody(user, env),
    supplementMarks: linked ? await recentMarks(env, user.id, date) : [],
    sleepMarks: linked ? await recentSleep(env, user.id, date) : [],
  };
  // No "backup" key at all = this server has no backup table yet; null = no backup saved yet.
  try { body.backup = await latestBackup(env, user.id); } catch (err) { console.error('backup status:', err && err.message); }
  return body;
}

function statusBody(user, env) {
  return {
    linked: Boolean(user.telegram_chat_id),
    active: Boolean(user.telegram_chat_id) && user.telegram_active === 1,
    telegramName: user.telegram_chat_id ? user.telegram_name || null : null,
    timezone: userTimeZone(user),
    notify: notifyFromJSON(user.settings_json),
    lastSyncAt: user.last_sync_at || null,
    botUsername: env.BOT_USERNAME || null,
  };
}

export async function handleApi(request, env, url) {
  const origin = request.headers.get('Origin');
  const cors = corsHeaders(origin, env);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method;

  if (method === 'OPTIONS') {
    if (!isAllowedOrigin(origin, env)) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: cors });
  }
  // A browser page from a foreign site: refuse outright (requests without Origin, e.g. curl, still need auth).
  if (origin && !isAllowedOrigin(origin, env)) return json(403, { error: 'origin_not_allowed' });

  if (path === '/api/health') {
    if (method !== 'GET') return json(405, { error: 'method_not_allowed' }, cors);
    let db = false;
    try { db = Boolean(await env.DB.prepare('SELECT 1 AS ok').first()); } catch { db = false; }
    return json(db ? 200 : 503, { ok: db, app: 'FitTrack-bot', version: API_VERSION, db, bot: Boolean(env.BOT_USERNAME) }, cors);
  }

  if (path === '/api/register') {
    if (method !== 'POST') return json(405, { error: 'method_not_allowed' }, cors);
    if (!origin) return json(403, { error: 'origin_required' }, cors);
    if (!registrationAllowed(request.headers.get('CF-Connecting-IP'))) return json(429, { error: 'too_many_registrations' }, cors);
    const userId = crypto.randomUUID();
    const deviceSecret = randomToken(32);
    const ts = nowISO();
    await env.DB.prepare('INSERT INTO users (id, secret_hash, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .bind(userId, await sha256Hex(deviceSecret), ts, ts).run();
    // The only response that ever contains the secret.
    return json(201, { userId, deviceSecret }, cors);
  }

  const routes = {
    '/api/telegram/link-token': 'POST',
    '/api/status': 'GET',
    '/api/sync': 'POST',
    '/api/account': 'DELETE',
  };
  const isBackup = path === '/api/backup' && (method === 'GET' || method === 'POST');
  if (!routes[path] && path !== '/api/backup') return json(404, { error: 'not_found' }, cors);
  if (!isBackup && routes[path] !== method) return json(405, { error: 'method_not_allowed' }, cors);

  const user = await authenticate(request, env);
  if (!user) return json(401, { error: 'unauthorized' }, cors);

  if (path === '/api/telegram/link-token') {
    if (!env.BOT_USERNAME || !/^[A-Za-z0-9_]{5,64}$/.test(env.BOT_USERNAME)) return json(503, { error: 'bot_not_configured' }, cors);
    const token = randomToken(32);
    const now = Date.now();
    const expiresAt = now + LINK_TOKEN_TTL_MS;
    await env.DB.batch([
      env.DB.prepare('DELETE FROM telegram_link_tokens WHERE user_id = ?').bind(user.id),
      env.DB.prepare('INSERT INTO telegram_link_tokens (token_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(await sha256Hex(token), user.id, expiresAt),
      env.DB.prepare('UPDATE users SET updated_at = ? WHERE id = ?').bind(nowISO(now), user.id),
    ]);
    return json(200, { url: `https://t.me/${env.BOT_USERNAME}?start=${token}`, expiresAt: nowISO(expiresAt) }, cors);
  }

  if (path === '/api/status') return json(200, await statusWithMarks(user, env), cors);

  if (path === '/api/sync') {
    const body = await readJsonBody(request, MAX_SYNC_BYTES);
    if (body.error) return json(body.error, { error: body.error === 413 ? 'payload_too_large' : body.error === 415 ? 'json_required' : 'invalid_json' }, cors);
    const input = body.value;
    if (!input || typeof input !== 'object' || Array.isArray(input)) return json(400, { error: 'invalid_body' }, cors);
    const snapshot = sanitizeSnapshot(input.snapshot);
    if (!snapshot) return json(400, { error: 'invalid_snapshot' }, cors);
    const tz = input.timezone === undefined ? userTimeZone(user) : input.timezone;
    if (!isValidTimeZone(tz)) return json(400, { error: 'invalid_timezone' }, cors);
    const notify = input.notify === undefined ? notifyFromJSON(user.settings_json) : sanitizeNotify(input.notify);

    const now = Date.now();
    const ts = nowISO(now);
    const snapJSON = JSON.stringify(snapshot);
    const settingsJSON = JSON.stringify({ notify });
    const stored = await env.DB.prepare('SELECT snapshot_json FROM user_snapshots WHERE user_id = ?').bind(user.id).first();
    const snapChanged = !stored || stored.snapshot_json !== snapJSON;
    const settingsChanged = user.timezone !== tz || user.settings_json !== settingsJSON;
    const stmts = [];
    if (snapChanged) {
      stmts.push(env.DB.prepare(
        `INSERT INTO user_snapshots (user_id, snapshot_json, snapshot_date, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET snapshot_json = excluded.snapshot_json, snapshot_date = excluded.snapshot_date, updated_at = excluded.updated_at`,
      ).bind(user.id, snapJSON, snapshot.today, ts));
    }
    if (snapChanged || settingsChanged) {
      stmts.push(env.DB.prepare('UPDATE users SET timezone = ?, settings_json = ?, last_sync_at = ?, updated_at = ? WHERE id = ?')
        .bind(tz, settingsJSON, ts, ts, user.id));
    }
    // New reminder times or time zone: recompute when each reminder is due next.
    if (settingsChanged && user.telegram_chat_id && user.telegram_active === 1) {
      stmts.push(...scheduleStatements(env.DB, user.id, notify, tz, now));
    }
    if (stmts.length) await env.DB.batch(stmts);
    const updated = { ...user, timezone: tz, settings_json: settingsJSON, last_sync_at: stmts.length ? ts : user.last_sync_at };
    return json(200, { ok: true, changed: stmts.length > 0, ...(await statusWithMarks(updated, env)) }, cors);
  }

  if (isBackup) {
    // Accounts without Telegram are removed after a week, so a backup there would be a false promise.
    if (!user.telegram_chat_id) return json(409, { error: 'telegram_required' }, cors);
    if (method === 'GET') {
      const date = url.searchParams.get('date');
      if (date === null) return json(200, { backups: await listBackups(env, user.id) }, cors);
      const found = await readBackup(env, user.id, date);
      return found ? json(200, found, cors) : json(404, { error: 'backup_not_found' }, cors);
    }
    const body = await readJsonBody(request, MAX_BACKUP_BODY);
    if (body.error) return json(body.error, { error: body.error === 413 ? 'payload_too_large' : body.error === 415 ? 'json_required' : 'invalid_json' }, cors);
    const now = Date.now();
    const res = await saveBackup(env, user.id, body.value, localParts(now, userTimeZone(user)).date, now);
    return res.error ? json(res.status, { error: res.error }, cors) : json(200, { ok: true, backup: res.backup }, cors);
  }

  if (path === '/api/account') {
    if (user.telegram_chat_id && user.telegram_active === 1 && env.BOT_TOKEN) {
      try { await sendMessage(env, user.telegram_chat_id, ACCOUNT_DELETED, { reply_markup: { remove_keyboard: true } }); } catch { /* best effort */ }
    }
    await env.DB.batch(deleteAccountStatements(env.DB, user.id));
    return json(200, { ok: true, deleted: true }, cors);
  }

  return json(404, { error: 'not_found' }, cors);
}
