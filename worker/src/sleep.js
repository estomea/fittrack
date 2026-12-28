// FitTrack bot — sleep.js
// Sleep logged in Telegram: «23:40 7:10» or the time buttons. Nights are stored in
// sleep_marks, shown by the bot at once and handed to the PWA, which saves them as
// normal sleep records.

import { addDaysKey, localParts, TIME_RE } from './time.js';
import { nowISO } from './accounts.js';

export const SLEEP_KEEP_DAYS = 30; // longer than supplement marks: the app may stay closed for weeks
const MAX_MINUTES = 16 * 60; // longer than this means the two times were swapped or mistyped
const MORNING_HOUR = 5; // before 05:00 «last night» still belongs to yesterday's date
export const QUALITY = Object.freeze(['', '😫 Погано', '😕 Так собі', '😐 Нормально', '🙂 Добре', '😴 Чудово']);

const toMinutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const toTime = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Length of a night in minutes, across midnight when needed (same rule as the PWA). */
export function nightMinutes(bedtime, wakeTime) {
  const m = toMinutes(wakeTime) - toMinutes(bedtime);
  return m <= 0 ? m + 24 * 60 : m;
}

/**
 * '23:40 7:10', 'сон 23.40-7.10 4', 'вчора 00:15 8:00', '/sleep 23:40 7:10' →
 * { bedtime, wakeTime, quality, yesterday } | null when the text is not about sleep times.
 */
export function parseSleepText(text) {
  if (typeof text !== 'string' || text.length > 80) return null;
  const m = /^(?:\/sleep(?:@[a-z0-9_]{3,64})?\s+)?(?:сон[\s:,]+)?(?:(вчора|вчера)[\s:,]+)?(\d{1,2})[:.](\d{2})(?:\s*[-–—→]\s*|\s+(?:(?:до|по)\s+)?)(\d{1,2})[:.](\d{2})(?:[\s,]+([1-5]))?$/i.exec(text.trim());
  if (!m) return null;
  const bedtime = `${m[2].padStart(2, '0')}:${m[3]}`;
  const wakeTime = `${m[4].padStart(2, '0')}:${m[5]}`;
  if (!TIME_RE.test(bedtime) || !TIME_RE.test(wakeTime)) return null;
  return { bedtime, wakeTime, quality: m[6] ? Number(m[6]) : null, yesterday: Boolean(m[1]) };
}

/** null when the night can be saved, else 'old' | 'future' | 'long'. Only today and yesterday are accepted. */
export function sleepProblem(date, bedtime, wakeTime, now, tz) {
  const local = localParts(now, tz);
  if (date !== local.date && date !== addDaysKey(local.date, -1)) return 'old';
  if (nightMinutes(bedtime, wakeTime) > MAX_MINUTES) return 'long';
  if (date === local.date && wakeTime > local.time) return 'future';
  return null;
}

// -------------------------------------------------------------- database

const fromRow = (r) => ({
  date: r.date, bedtime: r.bedtime, wakeTime: r.wake_time, quality: r.quality === null ? null : Number(r.quality), updatedAt: r.updated_at,
});

/** Nights logged in Telegram from `fromDate` on. */
export async function sleepSince(env, userId, fromDate) {
  const { results = [] } = await env.DB.prepare(
    'SELECT date, bedtime, wake_time, quality, updated_at FROM sleep_marks WHERE user_id = ? AND date >= ? ORDER BY date',
  ).bind(userId, fromDate).all();
  return results.map(fromRow);
}

/** Nights for the PWA. */
export function recentSleep(env, userId, localDate) {
  return sleepSince(env, userId, addDaysKey(localDate, -(SLEEP_KEEP_DAYS - 1)));
}

/** Nights of many users (cron), grouped by user id. */
export async function sleepForUsers(env, userIds, fromDate) {
  const out = new Map();
  const ids = [...new Set(userIds)].slice(0, 90); // ≤ 100 bound parameters per query
  if (!ids.length) return out;
  const { results = [] } = await env.DB.prepare(
    `SELECT user_id, date, bedtime, wake_time, quality, updated_at FROM sleep_marks WHERE date >= ? AND user_id IN (${ids.map(() => '?').join(',')})`,
  ).bind(fromDate, ...ids).all();
  for (const r of results) {
    if (!out.has(r.user_id)) out.set(r.user_id, []);
    out.get(r.user_id).push(fromRow(r));
  }
  return out;
}

/** Save a night; writing the same date again corrects the times and keeps the quality unless a new one is given. */
export async function saveNight(env, userId, date, { bedtime, wakeTime, quality = null }, now = Date.now()) {
  const row = await env.DB.prepare(
    `INSERT INTO sleep_marks (user_id, date, bedtime, wake_time, quality, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, date) DO UPDATE SET bedtime = excluded.bedtime, wake_time = excluded.wake_time,
       quality = COALESCE(excluded.quality, sleep_marks.quality), updated_at = excluded.updated_at
     RETURNING date, bedtime, wake_time, quality, updated_at`,
  ).bind(userId, date, bedtime, wakeTime, quality, nowISO(now)).first();
  return fromRow(row);
}

/** Rate a night already logged in Telegram; null when there is none. */
export async function rateNight(env, userId, date, quality, now = Date.now()) {
  const row = await env.DB.prepare(
    `UPDATE sleep_marks SET quality = ?, updated_at = ? WHERE user_id = ? AND date = ?
     RETURNING date, bedtime, wake_time, quality, updated_at`,
  ).bind(quality, nowISO(now), userId, date).first();
  return row ? fromRow(row) : null;
}

/**
 * The snapshot with nights logged in Telegram added for the week ending on `date`.
 * Only nights newer than the snapshot count: once the app has synced, it already
 * contains them, together with any later edit or deletion made in the app.
 */
export function withTelegramSleep(snap, nights, snapshotAt, date) {
  if (!snap) return snap;
  const from = addDaysKey(date, -6);
  const fresh = (nights || []).filter((n) => n.date >= from && n.date <= date && (!snapshotAt || n.updatedAt > snapshotAt));
  if (!fresh.length) return snap;
  const known = new Map(snap.sleep.last7.map((n) => [n.date, n]));
  for (const n of fresh) {
    const before = known.get(n.date);
    known.set(n.date, { date: n.date, minutes: nightMinutes(n.bedtime, n.wakeTime), quality: n.quality || (before ? before.quality : null) });
  }
  const last7 = [];
  for (let i = 0; i < 7; i += 1) {
    const key = addDaysKey(from, i);
    last7.push(known.get(key) || { date: key, minutes: null, quality: null });
  }
  const slept = last7.filter((n) => n.minutes !== null);
  const rated = slept.filter((n) => n.quality);
  const avg = (list, f) => list.reduce((s, n) => s + f(n), 0) / list.length;
  return {
    ...snap,
    sleep: {
      ...snap.sleep,
      last7,
      avgMinutes: Math.round(avg(slept, (n) => n.minutes)),
      avgQuality: rated.length ? Math.round(avg(rated, (n) => n.quality) * 10) / 10 : null,
      lastDate: slept.at(-1).date,
    },
  };
}

// --------------------------------------------------------------- buttons
// Everything the next step needs travels in callback_data, so nothing is stored between taps.

/** 'sl:<date>' | 'sb:<date>:2330' | 'sw:<date>:2330:0700' | 'sq:<date>:4' → step object | null. */
export function parseSleepCallback(data) {
  const m = /^(sl|sb|sw|sq):(\d{4}-\d{2}-\d{2})((?::\d{1,4})*)$/.exec(data);
  if (!m) return null;
  const args = m[3].split(':').slice(1);
  const times = args.map((a) => (a.length === 4 ? `${a.slice(0, 2)}:${a.slice(2)}` : ''));
  const ok = (n) => args.length === n && times.every((t) => TIME_RE.test(t));
  if (m[1] === 'sl' && !args.length) return { step: 'bedtime', date: m[2] };
  if (m[1] === 'sb' && ok(1)) return { step: 'wake', date: m[2], bedtime: times[0] };
  if (m[1] === 'sw' && ok(2)) return { step: 'save', date: m[2], bedtime: times[0], wakeTime: times[1] };
  if (m[1] === 'sq' && args.length === 1 && /^[1-5]$/.test(args[0])) return { step: 'quality', date: m[2], quality: Number(args[0]) };
  return null;
}

/** «Записати сон» buttons: last night, plus yesterday's when it is missing. */
export function sleepButtons(now, tz, isLogged) {
  const local = localParts(now, tz);
  const yesterday = addDaysKey(local.date, -1);
  const rows = [];
  if (local.hour >= MORNING_HOUR) rows.push([{ text: isLogged(local.date) ? '✏️ Змінити сьогоднішній запис' : '✍️ Записати сон', callback_data: `sl:${local.date}` }]);
  if (!isLogged(yesterday)) rows.push([{ text: '✍️ Записати за вчора', callback_data: `sl:${yesterday}` }]);
  return rows;
}

function timeRows(startMinutes, count, data, allowed = () => true) {
  const buttons = [];
  for (let i = 0; i < count; i += 1) {
    const t = toTime(startMinutes + i * 30);
    if (allowed(t)) buttons.push({ text: t, callback_data: data(t.replace(':', '')) });
  }
  const rows = [];
  for (let i = 0; i < buttons.length; i += 4) rows.push(buttons.slice(i, i + 4));
  return rows;
}

/** 20:30 … 04:00 */
export function bedtimeRows(date) {
  return timeRows(20 * 60 + 30, 16, (t) => `sb:${date}:${t}`);
}

/** 05:00 … 12:30, without times that have not come yet; the last row goes back. */
export function wakeRows(date, bedtime, now, tz) {
  const rows = timeRows(5 * 60, 16, (t) => `sw:${date}:${bedtime.replace(':', '')}:${t}`, (t) => !sleepProblem(date, bedtime, t, now, tz));
  return [...rows, [{ text: '↩️ Назад', callback_data: `sl:${date}` }]];
}

export function qualityRows(night) {
  const button = (q) => ({ text: `${night.quality === q ? '✅ ' : ''}${QUALITY[q]}`, callback_data: `sq:${night.date}:${q}` });
  return [[button(1), button(2)], [button(3), button(4)], [button(5)], [{ text: '✏️ Змінити час', callback_data: `sl:${night.date}` }]];
}
