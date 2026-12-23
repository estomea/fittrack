// FitTrack bot — validate.js
// Whitelist validation of everything the PWA sends. The bot only ever reads the
// cleaned copy, so junk, oversized strings or extra keys never reach D1 or Telegram.

import { TIME_RE, DATE_RE } from './time.js';

export const MAX_SYNC_BYTES = 128 * 1024;
export const NOTIF_TYPES = Object.freeze(['workout', 'supplements', 'sleep', 'weekly', 'monthly']);
export const DEFAULT_NOTIFY = Object.freeze({
  workout: Object.freeze({ on: true, time: '17:00' }),
  supplements: Object.freeze({ on: true, time: '10:00' }),
  sleep: Object.freeze({ on: true, time: '22:00' }),
  weekly: Object.freeze({ on: true, time: '19:00', day: 0 }), // 0 = неділя
  monthly: Object.freeze({ on: true, time: '12:00' }), // 1-го числа
});

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

/** JSON.parse that drops prototype-pollution keys at every depth. */
export function safeParse(text) {
  return JSON.parse(text, (key, value) => (FORBIDDEN.has(key) ? undefined : value));
}

function str(v, max) {
  return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
}

function num(v, min, max) {
  const n = Number(v);
  if (typeof v !== 'number' || !Number.isFinite(n)) return 0;
  return Math.min(max, Math.max(min, n));
}

function int(v, min, max) {
  return Math.round(num(v, min, max));
}

function arr(v, max) {
  return Array.isArray(v) ? v.slice(0, max) : [];
}

export function isDateKey(v) {
  if (typeof v !== 'string' || !DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export function idOk(v) {
  return typeof v === 'string' && ID_RE.test(v);
}

function time(v) {
  return typeof v === 'string' && TIME_RE.test(v) ? v : null;
}

function planDay(p, forcedDate) {
  const src = isObj(p) ? p : {};
  const date = forcedDate || (isDateKey(src.date) ? src.date : null);
  return {
    date,
    train: src.train === true,
    dayName: str(src.dayName, 60) || null,
    done: src.done === true,
    exercises: arr(src.exercises, 30).filter(isObj)
      .map((e) => ({ name: str(e.name, 100), sets: int(e.sets, 0, 50), reps: str(e.reps, 20) }))
      .filter((e) => e.name),
  };
}

function period(p) {
  const src = isObj(p) ? p : {};
  return { workouts: int(src.workouts, 0, 10000), tonnageKg: Math.round(num(src.tonnageKg, 0, 1e9) * 10) / 10, minutes: int(src.minutes, 0, 1e7) };
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function monthReport(m) {
  return {
    month: m.month,
    workouts: int(m.workouts, 0, 1000), sets: int(m.sets, 0, 100000), tonnageKg: Math.round(num(m.tonnageKg, 0, 1e9) * 10) / 10,
    minutes: int(m.minutes, 0, 1e6), records: int(m.records, 0, 1000),
    prevWorkouts: int(m.prevWorkouts, 0, 1000), prevTonnageKg: Math.round(num(m.prevTonnageKg, 0, 1e9) * 10) / 10,
    up: arr(m.up, 3).filter(isObj).map((u) => ({ exercise: str(u.exercise, 100), pct: int(u.pct, 0, 10000) })).filter((u) => u.exercise && u.pct),
    flat: arr(m.flat, 2).map((x) => str(x, 100)).filter(Boolean),
  };
}

/**
 * Validate a snapshot built by buildBotSnapshot() (schema 1 or 2) and rebuild it
 * from whitelists. Returns the clean object, or null when the shape is wrong.
 * `generatedAt` is dropped on purpose: unchanged data then produces identical
 * JSON and the server can skip the write.
 */
export function sanitizeSnapshot(raw) {
  if (!isObj(raw) || (raw.schema !== 1 && raw.schema !== 2) || !isDateKey(raw.today)) return null;
  if (!isObj(raw.plan) || !isObj(raw.workouts) || !isObj(raw.supplements) || !isObj(raw.sleep)) return null;
  const plan = raw.plan;
  const w = raw.workouts;
  const last = isObj(w.last) && isDateKey(w.last.date)
    ? { date: w.last.date, name: str(w.last.name, 100), tonnageKg: Math.round(num(w.last.tonnageKg, 0, 1e9) * 10) / 10 }
    : null;
  const supp = raw.supplements;
  const sl = raw.sleep;
  return {
    schema: 2,
    today: raw.today,
    units: raw.units === 'lbs' ? 'lbs' : 'kg',
    plan: {
      today: planDay(plan.today, raw.today),
      week: arr(plan.week, 7).map((d) => planDay(d)).filter((d) => d.date),
      upcoming: arr(plan.upcoming, 14).map((d) => planDay(d)).filter((d) => d.date),
      programName: str(plan.programName, 80) || null,
    },
    workouts: { week: period(w.week), month: period(w.month), last },
    months: arr(raw.months, 2).filter((m) => isObj(m) && typeof m.month === 'string' && MONTH_RE.test(m.month)).map(monthReport),
    prs: arr(raw.prs, 5).filter(isObj).map((r) => ({
      exercise: str(r.exercise, 100),
      weightKg: Math.round(num(r.weightKg, 0, 10000) * 10) / 10,
      reps: int(r.reps, 0, 3600),
      e1rmKg: Math.round(num(r.e1rmKg, 0, 10000) * 10) / 10,
      date: isDateKey(r.date) ? r.date : null,
    })).filter((r) => r.exercise),
    supplements: {
      today: arr(supp.today, 60).filter(isObj).map((i) => ({
        id: idOk(i.id) ? i.id : null,
        slot: Number.isInteger(i.slot) && i.slot >= 0 && i.slot < 4 ? i.slot : 0,
        name: str(i.name, 60), dose: str(i.dose, 40), time: time(i.time) || '', taken: i.taken === true,
      })).filter((i) => i.name),
      taken: int(supp.taken, 0, 1000),
      total: int(supp.total, 0, 1000),
      plan: arr(supp.plan, 50).filter(isObj).map((s) => ({
        id: idOk(s.id) ? s.id : null,
        name: str(s.name, 60),
        dose: str(s.dose, 40),
        times: arr(s.times, 4).map(time).filter(Boolean),
        days: [...new Set(arr(s.days, 7).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))],
        since: isDateKey(s.since) ? s.since : null,
      })).filter((s) => s.name && s.times.length),
    },
    sleep: {
      last7: arr(sl.last7, 7).filter(isObj).filter((n) => isDateKey(n.date)).map((n) => ({
        date: n.date,
        minutes: n.minutes === null || n.minutes === undefined ? null : int(n.minutes, 0, 24 * 60),
        quality: Number.isInteger(n.quality) && n.quality >= 1 && n.quality <= 5 ? n.quality : null,
      })),
      avgMinutes: sl.avgMinutes === null || sl.avgMinutes === undefined ? null : int(sl.avgMinutes, 0, 24 * 60),
      avgQuality: sl.avgQuality === null || sl.avgQuality === undefined ? null : Math.round(num(sl.avgQuality, 0, 5) * 10) / 10,
      loggedToday: sl.loggedToday === true,
      lastDate: isDateKey(sl.lastDate) ? sl.lastDate : null,
    },
  };
}

/** Reminder settings: { workout: { on, time }, …, weekly: { on, time, day } } with defaults for anything invalid. */
export function sanitizeNotify(raw) {
  const src = isObj(raw) ? raw : {};
  const out = {};
  for (const type of NOTIF_TYPES) {
    const r = isObj(src[type]) ? src[type] : {};
    const def = DEFAULT_NOTIFY[type];
    out[type] = { on: typeof r.on === 'boolean' ? r.on : def.on, time: time(r.time) || def.time };
    if (type === 'weekly') out[type].day = Number.isInteger(r.day) && r.day >= 0 && r.day <= 6 ? r.day : def.day;
  }
  return out;
}

/** Parse stored settings_json defensively. */
export function notifyFromJSON(text) {
  if (!text) return sanitizeNotify({});
  try {
    const parsed = safeParse(text);
    return sanitizeNotify(isObj(parsed) ? parsed.notify : null);
  } catch {
    return sanitizeNotify({});
  }
}

export function snapshotFromJSON(text) {
  if (!text) return null;
  try { return sanitizeSnapshot(safeParse(text)); } catch { return null; }
}
