// FitTrack bot — backups.js (2.2.0)
// Full backups of the PWA's data: one per local day, the last KEEP_DAYS of them.
// The server never looks inside: it stores the packed text and gives it back to its owner.

import { nowISO } from './accounts.js';
import { isDateKey } from './validate.js';

export const KEEP_DAYS = 7;
export const MAX_BACKUP_CHARS = 1_000_000;      // one packed backup (D1 allows 2 MB per value)
export const MAX_BACKUP_BODY = MAX_BACKUP_CHARS + 1000;
export const MAX_TOTAL_CHARS = 350_000_000;     // all backups together: the free D1 database is 500 MB
const PACKED_RE = /^(gz1|js1)\.[A-Za-z0-9+/]+={0,2}$/;

const META = 'date, saved_at, workouts, bytes';
const toMeta = (r) => ({ date: r.date, savedAt: r.saved_at, workouts: Number(r.workouts), bytes: Number(r.bytes) });

/** Newest first, without the data itself. */
export async function listBackups(env, userId) {
  const { results = [] } = await env.DB.prepare(`SELECT ${META} FROM cloud_backups WHERE user_id = ? ORDER BY date DESC LIMIT ${KEEP_DAYS}`).bind(userId).all();
  return results.map(toMeta);
}

export async function latestBackup(env, userId) {
  const r = await env.DB.prepare(`SELECT ${META} FROM cloud_backups WHERE user_id = ? ORDER BY date DESC LIMIT 1`).bind(userId).first();
  return r ? toMeta(r) : null;
}

export async function readBackup(env, userId, date) {
  if (!isDateKey(date)) return null;
  const r = await env.DB.prepare(`SELECT ${META}, data FROM cloud_backups WHERE user_id = ? AND date = ?`).bind(userId, date).first();
  return r ? { ...toMeta(r), data: r.data } : null;
}

/** Save today's backup. Returns { backup } or { error, status }. */
export async function saveBackup(env, userId, input, date, now = Date.now()) {
  const data = input && input.data;
  if (typeof data !== 'string' || !PACKED_RE.test(data)) return { status: 400, error: 'invalid_backup' };
  if (data.length > MAX_BACKUP_CHARS) return { status: 413, error: 'payload_too_large' };
  const workouts = Number.isInteger(input.workouts) && input.workouts >= 0 && input.workouts <= 100000 ? input.workouts : 0;
  const used = await env.DB.prepare('SELECT COALESCE(SUM(bytes), 0) AS n FROM cloud_backups').first('n');
  if (Number(used) + data.length > MAX_TOTAL_CHARS) return { status: 507, error: 'storage_full' };
  const savedAt = nowISO(now);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO cloud_backups (user_id, date, saved_at, workouts, bytes, data) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, date) DO UPDATE SET saved_at = excluded.saved_at, workouts = excluded.workouts, bytes = excluded.bytes, data = excluded.data`,
    ).bind(userId, date, savedAt, workouts, data.length, data),
    env.DB.prepare(
      `DELETE FROM cloud_backups WHERE user_id = ? AND date NOT IN (SELECT date FROM cloud_backups WHERE user_id = ? ORDER BY date DESC LIMIT ${KEEP_DAYS})`,
    ).bind(userId, userId),
  ]);
  return { backup: { date, savedAt, workouts, bytes: data.length } };
}
