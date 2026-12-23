// FitTrack — schema.js
// Pure, DOM-free module shared by the browser, the Node server and the tests.
// Responsibilities: safe JSON parsing, whitelist-based sanitising/validation of
// backups, default settings, and the conflict-merge algorithm.

import { MUSCLE_IDS, EQUIPMENT_IDS, GROUP_IDS } from './data.js';

export const APP_ID = 'FitTrack';
export const SCHEMA_VERSION = 1;
// v2.0.0: supplements (what to take and when), supplementLogs (what was taken) and sleep (one night per date).
export const STORES = ['workouts', 'measurements', 'customExercises', 'programs', 'favorites', 'notes', 'supplements', 'supplementLogs', 'sleep'];
export const STORE_KEYS = {
  workouts: 'id',
  measurements: 'id',
  customExercises: 'id',
  programs: 'id',
  favorites: 'exerciseId',
  notes: 'exerciseId',
  supplements: 'id',
  supplementLogs: 'id',
  sleep: 'id',
};

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SET_TYPES = new Set(['W', 'N', 'D', 'F']);
const MAX_RECORDS_PER_STORE = 20000;

export const DEFAULT_SETTINGS = Object.freeze({
  units: 'kg',
  theme: 'light',
  themeChosen: false,
  dumbbellInputMode: 'single',
  dumbbellStepKg: 2.5,
  dbAdjustable: false, // plate-loaded dumbbells: the step and the plate hints come from the plates below
  dbHandleKg: 2, // one handle with its nuts
  dbPlates: Object.freeze({ '10': 0, '5': 4, '2.5': 20, '2': 0, '1.25': 0, '1': 0, '0.5': 0 }), // plates in total, not pairs
  barbellKg: 20,
  plates: Object.freeze({ '25': 4, '20': 2, '15': 2, '10': 2, '5': 2, '2.5': 2, '1.25': 2 }),
  restCompound: 120,
  restIsolation: 75,
  restSuperset: 60, // once after the whole pair
  askEffort: true, // «легко / нормально / важко» after a working set
  sound: true,
  vibration: true,
  wakeLock: true,
  schedule: Object.freeze([1, 3, 5]),
  dayPlan: Object.freeze({}),
  planOverrides: Object.freeze({}),
  pushups: null, // the push-up plan (pushups.js): { base, goal, since, log, current }
  programReview: null, // { id, since }: when the active program was started or last reviewed
  activeProgramId: 'tpl-fullbody-db',
  serverToken: '',
});

export const PLATE_SIZES = ['25', '20', '15', '10', '5', '2.5', '1.25'];
export const DB_PLATE_SIZES = ['10', '5', '2.5', '2', '1.25', '1', '0.5'];

// ---------------------------------------------------------------- helpers

export function uid() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i += 1) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function nowISO() {
  return new Date().toISOString();
}

/** JSON.parse that silently drops prototype-pollution keys at every depth. */
export function safeParse(text) {
  return JSON.parse(text, (key, value) => (FORBIDDEN_KEYS.has(key) ? undefined : value));
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function str(v, max, fallback = '') {
  if (typeof v !== 'string') return fallback;
  return v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

function num(v, min, max, fallback = 0) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function optNum(v, min, max) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return Math.round(n * 100) / 100;
}

function isISO(v) {
  return typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));
}

function iso(v, fallback) {
  return isISO(v) ? new Date(v).toISOString() : fallback;
}

function optISO(v) {
  return isISO(v) ? new Date(v).toISOString() : null;
}

function isDateKey(v) {
  if (typeof v !== 'string' || !DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function idOk(v) {
  return typeof v === 'string' && ID_RE.test(v);
}

function enumOf(v, allowed, fallback) {
  return allowed.includes(v) ? v : fallback;
}

function idList(v, max, allowed) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const x of v) {
    if (out.length >= max) break;
    if (!idOk(x)) continue;
    if (allowed && !allowed.includes(x)) continue;
    if (!out.includes(x)) out.push(x);
  }
  return out;
}

// ------------------------------------------------------------ YouTube links

export const YOUTUBE_HOSTS = Object.freeze(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be']);
const YOUTUBE_SEARCH = 'https://www.youtube.com/results?search_query=';

/**
 * Strict validation of a user-supplied YouTube link. Only https: URLs on the
 * official YouTube hosts are accepted (no credentials, no custom port).
 * Returns the normalised href, or '' when the value is empty or invalid.
 */
export function sanitizeYoutubeUrl(value) {
  if (typeof value !== 'string') return '';
  const raw = value.trim();
  if (!raw || raw.length > 500 || /[\s\u0000-\u001f\u007f]/.test(raw)) return '';
  let url;
  try { url = new URL(raw); } catch { return ''; }
  if (url.protocol !== 'https:') return '';
  if (!YOUTUBE_HOSTS.includes(url.hostname.toLowerCase())) return '';
  if (url.username || url.password || url.port) return '';
  return url.href;
}

/** True when the value is empty (field left blank) or a valid YouTube link. */
export function isValidYoutubeInput(value) {
  return typeof value === 'string' && (value.trim() === '' || sanitizeYoutubeUrl(value) !== '');
}

/** Link for the «Дивитись техніку на YouTube» button: saved link or a search. */
export function youtubeLink(ex) {
  const saved = ex ? sanitizeYoutubeUrl(ex.youtubeUrl) : '';
  if (saved) return saved;
  return YOUTUBE_SEARCH + encodeURIComponent(`техніка виконання ${ex && ex.name ? ex.name : ''}`.trim());
}

// --------------------------------------------------------- record sanitisers

function cleanSet(s) {
  if (!isPlainObject(s)) return null;
  return {
    id: idOk(s.id) ? s.id : uid(),
    type: SET_TYPES.has(s.type) ? s.type : 'N',
    weight: Math.round(num(s.weight, 0, 1000, 0) * 10000) / 10000,
    reps: Math.round(num(s.reps, 0, 3600, 0)),
    // Cardio sets: `reps` holds minutes, `dist` kilometres (omitted when 0).
    ...(num(s.dist, 0, 500, 0) > 0 ? { dist: Math.round(num(s.dist, 0, 500, 0) * 100) / 100 } : {}),
    // Cardio extras (omitted when 0): exact seconds from the stopwatch (reps keeps whole
    // minutes for older versions) and treadmill incline % / machine resistance level.
    ...(num(s.sec, 0, 86400, 0) > 0 ? { sec: Math.round(num(s.sec, 0, 86400, 0)) } : {}),
    ...(num(s.level, 0, 40, 0) > 0 ? { level: Math.round(num(s.level, 0, 40, 0) * 10) / 10 } : {}),
    completed: s.completed === true,
    // How the set felt: 1 easy (3+ reps left), 2 normal (1–2 left), 3 hard (nothing left). Omitted when not rated.
    ...([1, 2, 3].includes(s.effort) ? { effort: s.effort } : {}),
    inputMode: enumOf(s.inputMode, ['single', 'total'], 'single'),
    dumbbellMode: enumOf(s.dumbbellMode, ['pair', 'single'], null),
  };
}

function cleanWorkoutExercise(e) {
  if (!isPlainObject(e) || !idOk(e.exerciseId)) return null;
  const sets = Array.isArray(e.sets) ? e.sets.slice(0, 50).map(cleanSet).filter(Boolean) : [];
  const target = cleanTarget(e.target);
  return { uid: idOk(e.uid) ? e.uid : uid(), exerciseId: e.exerciseId, ss: idOk(e.ss) ? e.ss : null, ...(target ? { target } : {}), sets };
}

/** Goal copied from the program day: { sets, min, max } working sets and reps, or null. */
function cleanTarget(t) {
  if (!isPlainObject(t)) return null;
  const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);
  const sets = int(t.sets, 1, 20);
  const min = int(t.min, 1, 600);
  const max = int(t.max, 1, 600);
  return sets && min && max && min <= max ? { sets, min, max } : null;
}

/** Push-up plan: up to 300 results; `current` is the workout in progress. */
function cleanPushups(p) {
  if (!isPlainObject(p) || !isDateKey(p.since) || !(Number(p.base) >= 1) || !(Number(p.goal) >= 1)) return null;
  const reps = (list) => (Array.isArray(list) ? list.slice(0, 12).map((v) => Math.round(num(v, 0, 1000, 0))) : []);
  const entry = (e) => {
    if (!isPlainObject(e) || !isDateKey(e.date)) return null;
    const plan = reps(e.plan);
    return plan.length ? { date: e.date, kind: e.kind === 'test' ? 'test' : 'work', plan, sets: reps(e.sets), plus: e.plus === true } : null;
  };
  const log = (Array.isArray(p.log) ? p.log : []).slice(-300).map(entry).filter((e) => e && e.sets.length);
  return { base: Math.round(num(p.base, 1, 500, 1)), goal: Math.round(num(p.goal, 1, 1000, 1)), since: p.since, log, current: entry(p.current) };
}

export function cleanWorkout(w) {
  if (!isPlainObject(w) || !idOk(w.id) || !isDateKey(w.date)) return null;
  return {
    id: w.id,
    date: w.date,
    name: str(w.name, 100, 'Тренування'),
    startedAt: optISO(w.startedAt),
    finishedAt: optISO(w.finishedAt),
    programId: idOk(w.programId) ? w.programId : null,
    dayId: idOk(w.dayId) ? w.dayId : null,
    notes: str(w.notes, 500),
    exercises: Array.isArray(w.exercises)
      ? w.exercises.slice(0, 60).map(cleanWorkoutExercise).filter(Boolean)
      : [],
    updatedAt: iso(w.updatedAt, new Date(0).toISOString()),
    deletedAt: optISO(w.deletedAt),
  };
}

export function cleanMeasurement(m) {
  if (!isPlainObject(m) || !idOk(m.id) || !isDateKey(m.date)) return null;
  return {
    id: m.id,
    date: m.date,
    height: optNum(m.height, 0, 260),
    bodyweight: optNum(m.bodyweight, 0, 500),
    waist: optNum(m.waist, 0, 300),
    chest: optNum(m.chest, 0, 300),
    arm: optNum(m.arm, 0, 150),
    thigh: optNum(m.thigh, 0, 200),
    hips: optNum(m.hips, 0, 300),
    bodyFat: optNum(m.bodyFat, 0, 100),
    updatedAt: iso(m.updatedAt, new Date(0).toISOString()),
    deletedAt: optISO(m.deletedAt),
  };
}

export function cleanCustomExercise(x) {
  if (!isPlainObject(x) || !idOk(x.id)) return null;
  const name = str(x.name, 100);
  if (!name) return null;
  const equipment = enumOf(x.equipment, EQUIPMENT_IDS, 'dumbbells');
  return {
    id: x.id,
    name,
    equipment,
    group: enumOf(x.group, GROUP_IDS, 'chest'),
    primary: idList(x.primary, 4, MUSCLE_IDS),
    secondary: idList(x.secondary, 6, MUSCLE_IDS),
    dumbbellMode: equipment === 'dumbbells' ? enumOf(x.dumbbellMode, ['pair', 'single'], 'pair') : null,
    perSide: x.perSide === true,
    compound: x.compound === true,
    measure: equipment === 'cardio' ? 'cardio' : enumOf(x.measure, ['reps', 'time'], 'reps'),
    anim: typeof x.anim === 'string' && /^[a-z-]{1,30}$/.test(x.anim) ? x.anim : 'generic',
    steps: Array.isArray(x.steps) ? x.steps.slice(0, 8).map((s) => str(s, 300)).filter(Boolean) : [],
    alternatives: idList(x.alternatives, 8),
    youtubeUrl: sanitizeYoutubeUrl(x.youtubeUrl),
    custom: true,
    updatedAt: iso(x.updatedAt, new Date(0).toISOString()),
    deletedAt: optISO(x.deletedAt),
  };
}

function cleanProgramDay(d) {
  if (!isPlainObject(d)) return null;
  const exercises = Array.isArray(d.exercises)
    ? d.exercises.slice(0, 30).map((e) => {
        if (!isPlainObject(e) || !idOk(e.exerciseId)) return null;
        const repsMin = Math.round(num(e.repsMin, 1, 100, 8));
        const repsMax = Math.round(num(e.repsMax, repsMin, 100, Math.max(repsMin, 12)));
        const out = { exerciseId: e.exerciseId, sets: Math.round(num(e.sets, 1, 20, 3)), repsMin, repsMax };
        if (typeof e.ss === 'string' && /^[\w-]{1,40}$/.test(e.ss)) out.ss = e.ss;
        if (e.warmup === 1) out.warmup = 1;
        return out;
      }).filter(Boolean)
    : [];
  return { id: idOk(d.id) ? d.id : uid(), name: str(d.name, 60, 'День'), exercises };
}

export function cleanProgram(p) {
  if (!isPlainObject(p) || !idOk(p.id)) return null;
  const name = str(p.name, 80);
  if (!name) return null;
  return {
    id: p.id,
    name,
    description: str(p.description, 300),
    days: Array.isArray(p.days) ? p.days.slice(0, 14).map(cleanProgramDay).filter(Boolean) : [],
    updatedAt: iso(p.updatedAt, new Date(0).toISOString()),
    deletedAt: optISO(p.deletedAt),
  };
}

export function cleanFavorite(f) {
  if (!isPlainObject(f) || !idOk(f.exerciseId)) return null;
  return {
    exerciseId: f.exerciseId,
    updatedAt: iso(f.updatedAt, new Date(0).toISOString()),
    deletedAt: optISO(f.deletedAt),
  };
}

/** Persistent per-exercise note (bench angle, cable notch, form cues). */
export function cleanNote(n) {
  if (!isPlainObject(n) || !idOk(n.exerciseId)) return null;
  return {
    exerciseId: n.exerciseId,
    text: str(n.text, 300),
    updatedAt: iso(n.updatedAt, new Date(0).toISOString()),
    deletedAt: optISO(n.deletedAt),
  };
}

// ------------------------------------------------- supplements & sleep (v2.0.0)

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const MAX_SUPPLEMENT_TIMES = 4;

/** 'HH:MM' (24 h) or null. */
export function cleanTime(v) {
  return typeof v === 'string' && TIME_RE.test(v.trim()) ? v.trim() : null;
}

/**
 * A supplement in the daily plan.
 * { id, name, dose, times: ['08:00', …] (1–4, sorted), days: [0–6] (0 = Sunday), notes, active,
 *   since: 'YYYY-MM-DD' | null (first day it is planned, so adherence ignores earlier days), updatedAt, deletedAt }
 */
export function cleanSupplement(x) {
  if (!isPlainObject(x) || !idOk(x.id)) return null;
  const name = str(x.name, 60);
  if (!name) return null;
  const times = Array.isArray(x.times)
    ? [...new Set(x.times.map(cleanTime).filter(Boolean))].sort().slice(0, MAX_SUPPLEMENT_TIMES)
    : [];
  const days = Array.isArray(x.days)
    ? [...new Set(x.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
    : [0, 1, 2, 3, 4, 5, 6];
  return {
    id: x.id,
    name,
    dose: str(x.dose, 40),
    times: times.length ? times : ['09:00'],
    days: days.length ? days : [0, 1, 2, 3, 4, 5, 6],
    notes: str(x.notes, 200),
    active: x.active !== false,
    since: isDateKey(x.since) ? x.since : null,
    updatedAt: iso(x.updatedAt, new Date(0).toISOString()),
    deletedAt: optISO(x.deletedAt),
  };
}

/** Log id of one intake: date + supplement + time slot (so ticking twice never duplicates). */
export function supplementLogId(date, supplementId, slot) {
  return `${date}_${supplementId}_${slot}`;
}

/** One intake: { id, date, supplementId, slot (index in times), takenAt, updatedAt, deletedAt }. Untick = tombstone. */
export function cleanSupplementLog(l) {
  if (!isPlainObject(l) || !isDateKey(l.date) || !idOk(l.supplementId)) return null;
  const slot = Number.isInteger(l.slot) && l.slot >= 0 && l.slot < MAX_SUPPLEMENT_TIMES ? l.slot : 0;
  const id = supplementLogId(l.date, l.supplementId, slot);
  if (!idOk(id) || (l.id !== undefined && l.id !== id)) return null;
  return {
    id,
    date: l.date,
    supplementId: l.supplementId,
    slot,
    takenAt: iso(l.takenAt, `${l.date}T12:00:00.000Z`),
    updatedAt: iso(l.updatedAt, new Date(0).toISOString()),
    deletedAt: optISO(l.deletedAt),
  };
}

/**
 * One night of sleep, keyed by the date of waking up (id = date, so a night is never duplicated).
 * { id, date, bedtime 'HH:MM', wakeTime 'HH:MM', minutes, quality 1–5 | null, notes, updatedAt, deletedAt }
 */
export function cleanSleep(n) {
  if (!isPlainObject(n) || !isDateKey(n.date)) return null;
  if (n.id !== undefined && n.id !== n.date) return null;
  const bedtime = cleanTime(n.bedtime);
  const wakeTime = cleanTime(n.wakeTime);
  if (!bedtime || !wakeTime) return null;
  const [bh, bm] = bedtime.split(':').map(Number);
  const [wh, wm] = wakeTime.split(':').map(Number);
  let minutes = (wh * 60 + wm) - (bh * 60 + bm);
  if (minutes <= 0) minutes += 24 * 60; // fell asleep before midnight
  const q = Number(n.quality);
  return {
    id: n.date,
    date: n.date,
    bedtime,
    wakeTime,
    minutes,
    quality: Number.isInteger(q) && q >= 1 && q <= 5 ? q : null,
    notes: str(n.notes, 200),
    updatedAt: iso(n.updatedAt, new Date(0).toISOString()),
    deletedAt: optISO(n.deletedAt),
  };
}

const CLEANERS = {
  workouts: cleanWorkout,
  measurements: cleanMeasurement,
  customExercises: cleanCustomExercise,
  programs: cleanProgram,
  favorites: cleanFavorite,
  notes: cleanNote,
  supplements: cleanSupplement,
  supplementLogs: cleanSupplementLog,
  sleep: cleanSleep,
};

export function sanitizeSettings(s) {
  const src = isPlainObject(s) ? s : {};
  const plates = {};
  const srcPlates = isPlainObject(src.plates) ? src.plates : {};
  for (const p of PLATE_SIZES) {
    plates[p] = Math.round(num(srcPlates[p], 0, 20, DEFAULT_SETTINGS.plates[p]));
  }
  const dbPlates = {};
  const srcDb = isPlainObject(src.dbPlates) ? src.dbPlates : {};
  for (const p of DB_PLATE_SIZES) dbPlates[p] = Math.round(num(srcDb[p], 0, 40, DEFAULT_SETTINGS.dbPlates[p]));
  const schedule = Array.isArray(src.schedule)
    ? [...new Set(src.schedule.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
    : [...DEFAULT_SETTINGS.schedule];
  // Weekday → program day id (permanent plan for that weekday).
  const dayPlan = {};
  if (isPlainObject(src.dayPlan)) {
    for (const [k, v] of Object.entries(src.dayPlan)) {
      if (/^[0-6]$/.test(k) && idOk(v)) dayPlan[k] = v;
    }
  }
  // One-off changes: 'YYYY-MM-DD' → 'rest' | program day id. Only the 120 latest are kept.
  const planOverrides = {};
  if (isPlainObject(src.planOverrides)) {
    const entries = Object.entries(src.planOverrides)
      .filter(([k, v]) => isDateKey(k) && (v === 'rest' || idOk(v)))
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .slice(0, 120);
    for (const [k, v] of entries) planOverrides[k] = v;
  }
  // Light «Фарфор» theme is the default; a dark theme is kept only if the user picked it.
  const themeChosen = src.themeChosen === true;
  return {
    units: enumOf(src.units, ['kg', 'lbs'], DEFAULT_SETTINGS.units),
    theme: themeChosen ? enumOf(src.theme, ['dark', 'light'], DEFAULT_SETTINGS.theme) : DEFAULT_SETTINGS.theme,
    themeChosen,
    dumbbellInputMode: enumOf(src.dumbbellInputMode, ['single', 'total'], DEFAULT_SETTINGS.dumbbellInputMode),
    dumbbellStepKg: [1, 2, 2.5, 5].includes(src.dumbbellStepKg) ? src.dumbbellStepKg : DEFAULT_SETTINGS.dumbbellStepKg,
    dbAdjustable: src.dbAdjustable === true,
    dbHandleKg: num(src.dbHandleKg, 0, 10, DEFAULT_SETTINGS.dbHandleKg),
    dbPlates,
    barbellKg: num(src.barbellKg, 0, 50, DEFAULT_SETTINGS.barbellKg),
    plates,
    restCompound: Math.round(num(src.restCompound, 15, 900, DEFAULT_SETTINGS.restCompound)),
    restIsolation: Math.round(num(src.restIsolation, 15, 900, DEFAULT_SETTINGS.restIsolation)),
    restSuperset: Math.round(num(src.restSuperset, 15, 900, DEFAULT_SETTINGS.restSuperset)),
    askEffort: typeof src.askEffort === 'boolean' ? src.askEffort : DEFAULT_SETTINGS.askEffort,
    sound: typeof src.sound === 'boolean' ? src.sound : DEFAULT_SETTINGS.sound,
    vibration: typeof src.vibration === 'boolean' ? src.vibration : DEFAULT_SETTINGS.vibration,
    wakeLock: typeof src.wakeLock === 'boolean' ? src.wakeLock : DEFAULT_SETTINGS.wakeLock,
    schedule,
    dayPlan,
    planOverrides,
    pushups: cleanPushups(src.pushups),
    programReview: isPlainObject(src.programReview) && idOk(src.programReview.id) && isDateKey(src.programReview.since)
      ? { id: src.programReview.id, since: src.programReview.since } : null,
    activeProgramId: idOk(src.activeProgramId) ? src.activeProgramId : DEFAULT_SETTINGS.activeProgramId,
    serverToken: str(src.serverToken, 200),
  };
}

/**
 * Validate & rebuild a backup object from whitelists.
 * Returns { ok, errors, value, skipped } — `value` contains only clean data.
 */
export function sanitizeBackup(input) {
  const errors = [];
  if (!isPlainObject(input)) return { ok: false, errors: ['Файл не є JSON-об’єктом'], value: null, skipped: 0 };
  if (input.app !== APP_ID) errors.push('Це не резервна копія FitTrack');
  if (!Number.isInteger(input.schemaVersion) || input.schemaVersion < 1) errors.push('Невідома версія схеми');
  else if (input.schemaVersion > SCHEMA_VERSION) errors.push('Копія створена новішою версією застосунку');
  if (!isPlainObject(input.data)) errors.push('Відсутній розділ data');
  if (errors.length) return { ok: false, errors, value: null, skipped: 0 };

  let skipped = 0;
  const data = {};
  for (const store of STORES) {
    const arr = input.data[store];
    if (arr === undefined) { data[store] = []; continue; }
    if (!Array.isArray(arr)) { errors.push(`Розділ ${store} має бути масивом`); continue; }
    if (arr.length > MAX_RECORDS_PER_STORE) { errors.push(`Забагато записів у ${store}`); continue; }
    const seen = new Set();
    data[store] = [];
    for (const raw of arr) {
      const rec = CLEANERS[store](raw);
      const key = rec && rec[STORE_KEYS[store]];
      if (!rec || seen.has(key)) { skipped += 1; continue; }
      seen.add(key);
      data[store].push(rec);
    }
  }
  if (errors.length) return { ok: false, errors, value: null, skipped };
  return {
    ok: true,
    errors: [],
    skipped,
    value: {
      app: APP_ID,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: iso(input.exportedAt, nowISO()),
      settings: input.settings === undefined ? null : sanitizeSettings(input.settings),
      data,
    },
  };
}

export function buildBackup(data, settings, exportedAt = nowISO()) {
  const out = { app: APP_ID, schemaVersion: SCHEMA_VERSION, exportedAt, settings: sanitizeSettings(settings), data: {} };
  for (const store of STORES) out.data[store] = Array.isArray(data[store]) ? data[store] : [];
  return out;
}

// ------------------------------------------------------------------- merge

/**
 * Merge two record arrays by unique key, keeping the version with the newest
 * `updatedAt`. Ties keep the local version (deterministic). Tombstones
 * (`deletedAt`) participate like any other version so deletions propagate.
 */
export function mergeRecords(local, incoming, key = 'id') {
  const map = new Map();
  for (const r of local) map.set(r[key], r);
  const stats = { added: 0, updated: 0, unchanged: 0, deleted: 0 };
  for (const inc of incoming) {
    const k = inc[key];
    const cur = map.get(k);
    if (!cur) {
      map.set(k, inc);
      if (inc.deletedAt) stats.deleted += 1;
      else stats.added += 1;
      continue;
    }
    const tCur = Date.parse(cur.updatedAt) || 0;
    const tInc = Date.parse(inc.updatedAt) || 0;
    if (tInc > tCur) {
      map.set(k, inc);
      if (inc.deletedAt && !cur.deletedAt) stats.deleted += 1;
      else stats.updated += 1;
    } else {
      stats.unchanged += 1;
    }
  }
  return { records: [...map.values()], stats };
}

/** Merge whole datasets (objects keyed by store name). */
export function mergeData(localData, incomingData) {
  const data = {};
  const stats = { added: 0, updated: 0, unchanged: 0, deleted: 0, byStore: {} };
  for (const store of STORES) {
    const res = mergeRecords(localData[store] || [], incomingData[store] || [], STORE_KEYS[store]);
    data[store] = res.records;
    stats.byStore[store] = res.stats;
    for (const k of ['added', 'updated', 'unchanged', 'deleted']) stats[k] += res.stats[k];
  }
  return { data, stats };
}

/** Summary for the "overwrite" option shown in the conflict modal. */
export function countLive(data) {
  const out = {};
  for (const store of STORES) out[store] = (data[store] || []).filter((r) => !r.deletedAt).length;
  return out;
}
