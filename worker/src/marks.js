// FitTrack bot — marks.js
// «✅ Прийняв» from Telegram: marks are stored in supplement_marks, shown by the
// bot at once and handed to the PWA, which saves them as normal intakes.

import { addDaysKey } from './time.js';
import { idOk } from './validate.js';
import { nowISO } from './accounts.js';

export const MARKS_KEEP_DAYS = 3;
const CALLBACK_MAX = 64; // Telegram's callback_data limit, in bytes

/** Marks of one user from `fromDate` on: [{ date, supplementId, slot, takenAt }]. */
export async function marksSince(env, userId, fromDate) {
  const { results = [] } = await env.DB.prepare(
    'SELECT date, supplement_id, slot, taken_at FROM supplement_marks WHERE user_id = ? AND date >= ? ORDER BY date, supplement_id, slot',
  ).bind(userId, fromDate).all();
  return results.map((r) => ({ date: r.date, supplementId: r.supplement_id, slot: Number(r.slot), takenAt: r.taken_at }));
}

/** Marks for the PWA: the last few days relative to the user's local date. */
export function recentMarks(env, userId, localDate) {
  return marksSince(env, userId, addDaysKey(localDate, -(MARKS_KEEP_DAYS - 1)));
}

/** Marks of many users (cron), grouped by user id. */
export async function marksForUsers(env, userIds, fromDate) {
  const out = new Map();
  const ids = [...new Set(userIds)].slice(0, 90); // ≤ 100 bound parameters per query
  if (!ids.length) return out;
  const { results = [] } = await env.DB.prepare(
    `SELECT user_id, date, supplement_id, slot, taken_at FROM supplement_marks WHERE date >= ? AND user_id IN (${ids.map(() => '?').join(',')})`,
  ).bind(fromDate, ...ids).all();
  for (const r of results) {
    if (!out.has(r.user_id)) out.set(r.user_id, []);
    out.get(r.user_id).push({ date: r.date, supplementId: r.supplement_id, slot: Number(r.slot), takenAt: r.taken_at });
  }
  return out;
}

export function addMarkStatements(db, userId, date, items, now = Date.now()) {
  return items.map((i) => db.prepare(
    `INSERT INTO supplement_marks (user_id, date, supplement_id, slot, taken_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, date, supplement_id, slot) DO NOTHING`,
  ).bind(userId, date, i.id, i.slot, nowISO(now)));
}

export function markCallback(date, item) {
  const data = `st:${date}:${item.slot}:${item.id}`;
  return new TextEncoder().encode(data).length <= CALLBACK_MAX ? data : null;
}

/** 'st:2026-12-14:0:<id>' → { date, slot, id } | 'sa:2026-12-14' → { date, all: true } | null. */
export function parseMarkCallback(data) {
  let m = /^st:(\d{4}-\d{2}-\d{2}):([0-3]):([A-Za-z0-9_-]{1,64})$/.exec(data);
  if (m && idOk(m[3])) return { date: m[1], slot: Number(m[2]), id: m[3] };
  m = /^sa:(\d{4}-\d{2}-\d{2})$/.exec(data);
  return m ? { date: m[1], all: true } : null;
}

/** Inline buttons for the untaken intakes of a day (max 8) plus «усі» when there are several. */
export function supplementButtons(items, date) {
  const open = (items || []).filter((i) => !i.taken && i.id);
  const rows = [];
  for (const i of open.slice(0, 8)) {
    const data = markCallback(date, i);
    if (data) rows.push([{ text: `✅ ${i.time} ${i.name}`.slice(0, 60), callback_data: data }]);
  }
  if (rows.length > 1) rows.push([{ text: '✅ Прийняв усі', callback_data: `sa:${date}` }]);
  return rows;
}
