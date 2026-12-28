// FitTrack bot — accounts.js
// D1 access for users: authentication of device requests, reminder scheduling,
// Telegram linking/unlinking and account deletion. Every query is scoped by the
// authenticated user's id — there is no code path that takes another user's id
// from the request.

import { sha256Hex, timingSafeEqual, UUID_RE, TOKEN_RE } from './crypto.js';
import { nextDue, isValidTimeZone, DEFAULT_TZ } from './time.js';
import { NOTIF_TYPES, notifyFromJSON } from './validate.js';

export const LINK_TOKEN_TTL_MS = 15 * 60 * 1000;
// Hash of a value nobody holds: unknown user ids are still hashed and compared, so they take as long as known ones.
const DUMMY_HASH = '0'.repeat(64);

export const nowISO = (ms = Date.now()) => new Date(ms).toISOString();

/**
 * Authenticate a device request by X-User-Id + Authorization: Bearer <deviceSecret>.
 * Returns the user row or null (→ 401). The secret itself is never stored or logged.
 */
export async function authenticate(request, env) {
  const userId = (request.headers.get('X-User-Id') || '').trim().toLowerCase();
  const auth = request.headers.get('Authorization') || '';
  const m = /^Bearer ([A-Za-z0-9_-]+)$/.exec(auth.trim());
  if (!UUID_RE.test(userId) || !m || !TOKEN_RE.test(m[1])) return null;
  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();
  const hash = await sha256Hex(m[1]);
  const ok = timingSafeEqual(hash, user ? user.secret_hash : DUMMY_HASH);
  return ok && user ? user : null;
}

export function userTimeZone(user) {
  return user && isValidTimeZone(user.timezone) ? user.timezone : DEFAULT_TZ;
}

/** Statements that replace a user's reminder schedule with the enabled reminders' next due times. */
export function scheduleStatements(db, userId, notify, tz, now = Date.now()) {
  const stmts = [db.prepare('DELETE FROM reminder_schedule WHERE user_id = ?').bind(userId)];
  for (const type of NOTIF_TYPES) {
    const n = notify[type];
    if (!n || !n.on) continue;
    const due = nextDue(type, n, tz, now);
    stmts.push(db.prepare('INSERT INTO reminder_schedule (user_id, notif_type, due_at) VALUES (?, ?, ?)').bind(userId, type, due));
  }
  return stmts;
}

/** Statements that stop all reminders of a user and forget their Telegram chat (keeps the account). */
export function unlinkStatements(db, userId, now = Date.now()) {
  return [
    db.prepare('DELETE FROM reminder_schedule WHERE user_id = ?').bind(userId),
    db.prepare('UPDATE users SET telegram_chat_id = NULL, telegram_name = NULL, telegram_active = 0, updated_at = ? WHERE id = ?').bind(nowISO(now), userId),
  ];
}

/** Statements that keep the chat linked but pause reminders (the user blocked the bot). */
export function deactivateStatements(db, userId, now = Date.now()) {
  return [
    db.prepare('DELETE FROM reminder_schedule WHERE user_id = ?').bind(userId),
    db.prepare('UPDATE users SET telegram_active = 0, updated_at = ? WHERE id = ?').bind(nowISO(now), userId),
  ];
}

/** Delete a user and every row that belongs to them (explicitly, in addition to ON DELETE CASCADE). */
export function deleteAccountStatements(db, userId) {
  return [
    db.prepare('DELETE FROM reminder_schedule WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM notification_logs WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM telegram_link_tokens WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM user_snapshots WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM supplement_marks WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM sleep_marks WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM cloud_backups WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM users WHERE id = ?').bind(userId),
  ];
}

/** Find the user linked to a Telegram chat, with their snapshot. */
export function userByChat(env, chatId) {
  return env.DB.prepare(
    `SELECT u.*, s.snapshot_json AS snapshot_json, s.updated_at AS snapshot_at
       FROM users u LEFT JOIN user_snapshots s ON s.user_id = u.id
      WHERE u.telegram_chat_id = ?`,
  ).bind(String(chatId)).first();
}

/**
 * Consume a one-time link token and bind the Telegram chat to its account.
 * Returns { ok: true, user } or { ok: false, expired }.
 * The token row is deleted in the same statement that reads it, so it can be used once only.
 */
export async function linkTelegram(env, token, chatId, name, now = Date.now(), { confirmed = false } = {}) {
  const db = env.DB;
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return { ok: false, expired: false };
  const hash = await sha256Hex(token);
  const chat = String(chatId);
  if (!confirmed) {
    // A chat that already belongs to another FitTrack account is never moved silently: someone may have
    // sent this user a link created on THEIR device. The token stays unused until the user confirms.
    const pending = await db.prepare('SELECT user_id, expires_at FROM telegram_link_tokens WHERE token_hash = ?').bind(hash).first();
    if (!pending) return { ok: false, expired: false };
    if (Number(pending.expires_at) < now) {
      await db.prepare('DELETE FROM telegram_link_tokens WHERE token_hash = ?').bind(hash).run();
      return { ok: false, expired: true };
    }
    const other = await db.prepare('SELECT id FROM users WHERE telegram_chat_id = ? AND id != ?').bind(chat, pending.user_id).first();
    if (other) return { ok: false, expired: false, needsConfirm: true };
  }
  const { results } = await db.prepare('DELETE FROM telegram_link_tokens WHERE token_hash = ? RETURNING user_id, expires_at').bind(hash).all();
  const row = results && results[0];
  if (!row) return { ok: false, expired: false };
  if (Number(row.expires_at) < now) return { ok: false, expired: true };
  const user = await db.prepare('SELECT * FROM users WHERE id = ?').bind(row.user_id).first();
  if (!user) return { ok: false, expired: false };
  const previous = await db.prepare('SELECT id FROM users WHERE telegram_chat_id = ? AND id != ?').bind(chat, user.id).first();
  const stmts = [];
  // The chat was linked to an older FitTrack account (e.g. a reinstalled app): move it to the new one.
  // Its backups move too — this is how a lost phone's workouts are restored: the Telegram chat is the key.
  if (previous) {
    stmts.push(
      ...unlinkStatements(db, previous.id, now),
      db.prepare('UPDATE OR REPLACE cloud_backups SET user_id = ? WHERE user_id = ?').bind(user.id, previous.id),
      db.prepare('UPDATE OR REPLACE sleep_marks SET user_id = ? WHERE user_id = ?').bind(user.id, previous.id),
    );
  }
  stmts.push(
    db.prepare('UPDATE users SET telegram_chat_id = ?, telegram_name = ?, telegram_active = 1, updated_at = ? WHERE id = ?')
      .bind(chat, name || null, nowISO(now), user.id),
    db.prepare('DELETE FROM telegram_link_tokens WHERE user_id = ?').bind(user.id),
    ...scheduleStatements(db, user.id, notifyFromJSON(user.settings_json), userTimeZone(user), now),
  );
  await db.batch(stmts);
  return { ok: true, user: { ...user, telegram_chat_id: chat, telegram_name: name || null, telegram_active: 1 } };
}

/** Turn reminders back on for a linked chat (the user pressed Start again after blocking the bot). */
export async function reactivate(env, user, now = Date.now()) {
  const db = env.DB;
  await db.batch([
    db.prepare('UPDATE users SET telegram_active = 1, updated_at = ? WHERE id = ?').bind(nowISO(now), user.id),
    ...scheduleStatements(db, user.id, notifyFromJSON(user.settings_json), userTimeZone(user), now),
  ]);
}

/** Telegram display name: «Ім'я (@username)», trimmed. */
export function telegramName(from) {
  if (!from) return null;
  const first = typeof from.first_name === 'string' ? from.first_name : '';
  const user = typeof from.username === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(from.username) ? ` (@${from.username})` : '';
  const out = `${first}${user}`.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80);
  return out || null;
}
