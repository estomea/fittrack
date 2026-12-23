// FitTrack — storage.js
// Multi-tier persistence:
//   1. IndexedDB "FitTrackDB" — workouts, measurements, custom exercises,
//      programs, favourites (all with updatedAt + deletedAt tombstones).
//      Since 2.1.0 also "sync_queue" (pending Telegram-bot syncs) and the bot
//      account in "meta" — neither is part of exports or backups.
//   2. localStorage — settings and the crash-recovery workout draft.
//   3. JSON backups — export/import, server sync and conflict resolution.
// No DOM access at import time, so the module can be imported by Node tests.

import {
  STORES, STORE_KEYS, sanitizeSettings, sanitizeBackup, safeParse, buildBackup, mergeData, nowISO,
  cleanWorkout, cleanMeasurement, cleanCustomExercise, cleanProgram, cleanFavorite, cleanNote,
  cleanSupplement, cleanSupplementLog, cleanSleep,
} from './schema.js';

export const DB_NAME = 'FitTrackDB';
export const DB_VERSION = 4; // v2: "notes" store · v3 (app 2.0.0): supplements, supplementLogs, sleep · v4 (2.1.0): sync_queue
const LS_SETTINGS = 'fittrack.settings.v1';
const LS_DRAFT = 'fittrack.draft.v1';
const LS_BUILDER = 'fittrack.builder.v1';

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

// ------------------------------------------------------------ IndexedDB

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('IndexedDB недоступна в цьому браузері'));
      return;
    }
    const req = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const make = (name, keyPath, indexes) => {
        if (db.objectStoreNames.contains(name)) return;
        const store = db.createObjectStore(name, { keyPath });
        for (const [indexName, path] of indexes) store.createIndex(indexName, path, { unique: false });
      };
      make('workouts', 'id', [['date', 'date'], ['updatedAt', 'updatedAt']]);
      make('measurements', 'id', [['date', 'date'], ['updatedAt', 'updatedAt']]);
      make('customExercises', 'id', [['name', 'name'], ['updatedAt', 'updatedAt']]);
      make('programs', 'id', [['updatedAt', 'updatedAt']]);
      make('favorites', 'exerciseId', [['updatedAt', 'updatedAt']]);
      make('notes', 'exerciseId', [['updatedAt', 'updatedAt']]);
      make('meta', 'key', []);
      // v3: new stores are only added — existing workouts and measurements are untouched.
      make('supplements', 'id', [['updatedAt', 'updatedAt']]);
      make('supplementLogs', 'id', [['date', 'date'], ['updatedAt', 'updatedAt']]);
      make('sleep', 'id', [['date', 'date'], ['updatedAt', 'updatedAt']]);
      // v4 (2.1.0): offline queue of Telegram-bot syncs. Only added — nothing else changes.
      make('sync_queue', 'id', []);
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
    req.onblocked = () => { dbPromise = null; reject(new Error('База даних заблокована іншою вкладкою FitTrack')); };
  });
  return dbPromise;
}

function promisify(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Транзакцію скасовано'));
  });
}

export async function getAll(store) {
  const db = await openDB();
  return promisify(db.transaction(store, 'readonly').objectStore(store).getAll());
}

async function getOne(store, key) {
  const db = await openDB();
  return promisify(db.transaction(store, 'readonly').objectStore(store).get(key));
}

/** Validate a record, stamp updatedAt and persist it. Returns the stored record. */
export async function saveRecord(store, record) {
  const clean = CLEANERS[store]({ ...record, updatedAt: nowISO() });
  if (!clean) throw new Error('Некоректні дані — запис не збережено');
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(clean);
  await txDone(tx);
  return clean;
}

/** Soft delete (tombstone) so deletions survive backup merges. */
export async function softDelete(store, key) {
  const rec = await getOne(store, key);
  if (!rec) return null;
  const ts = nowISO();
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  const next = { ...rec, deletedAt: ts, updatedAt: ts };
  tx.objectStore(store).put(next);
  await txDone(tx);
  return next;
}

export async function setFavorite(exerciseId, on) {
  const ts = nowISO();
  return saveRecord('favorites', { exerciseId, updatedAt: ts, deletedAt: on ? null : ts });
}

/** Save (or clear) the persistent note of an exercise. */
export async function saveNote(exerciseId, text) {
  const clean = String(text || '').trim();
  return saveRecord('notes', { exerciseId, text: clean, deletedAt: clean ? null : nowISO() });
}

/** Every record of every store, tombstones included. */
export async function loadAll() {
  const out = {};
  for (const store of STORES) out[store] = await getAll(store);
  return out;
}

/** Replace all stores atomically (single readwrite transaction). */
async function replaceAll(data) {
  const db = await openDB();
  const tx = db.transaction(STORES, 'readwrite');
  for (const store of STORES) {
    const os = tx.objectStore(store);
    os.clear();
    for (const rec of data[store] || []) os.put(rec);
  }
  await txDone(tx);
}

export async function setMeta(key, value) {
  const db = await openDB();
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').put({ key, value });
  await txDone(tx);
}

export async function getMeta(key) {
  const rec = await getOne('meta', key);
  return rec ? rec.value : null;
}

export async function deleteMeta(key) {
  const db = await openDB();
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').delete(key);
  await txDone(tx);
}

// ------------------------------------------------- Telegram-bot sync queue (2.1.0)
// Entries are { id: reason, queuedAt } — one per reason, so repeated changes coalesce.

export async function queuePut(item) {
  const db = await openDB();
  const tx = db.transaction('sync_queue', 'readwrite');
  tx.objectStore('sync_queue').put(item);
  await txDone(tx);
}

export async function queueAll() {
  return getAll('sync_queue');
}

export async function queueDelete(ids) {
  if (!ids || !ids.length) return;
  const db = await openDB();
  const tx = db.transaction('sync_queue', 'readwrite');
  const os = tx.objectStore('sync_queue');
  for (const id of ids) os.delete(id);
  await txDone(tx);
}

/** Ask the browser not to evict our data under storage pressure. */
export async function requestPersistence() {
  try {
    if (globalThis.navigator && navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch { /* ignore */ }
  return false;
}

// --------------------------------------------------------- localStorage

function lsGet(key) {
  try { return globalThis.localStorage ? localStorage.getItem(key) : null; } catch { return null; }
}

function lsSet(key, value) {
  try {
    if (!globalThis.localStorage) return false;
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return true;
  } catch { return false; }
}

export function loadSettings() {
  const raw = lsGet(LS_SETTINGS);
  if (!raw) return sanitizeSettings({});
  try { return sanitizeSettings(safeParse(raw)); } catch { return sanitizeSettings({}); }
}

export function saveSettings(settings) {
  const clean = sanitizeSettings(settings);
  lsSet(LS_SETTINGS, JSON.stringify(clean));
  return clean;
}

/** Crash-recovery draft of the active workout (written on every input). */
export function saveDraft(draft) {
  return lsSet(LS_DRAFT, JSON.stringify(draft));
}

export function loadDraft() {
  const raw = lsGet(LS_DRAFT);
  if (!raw) return null;
  try {
    const parsed = safeParse(raw);
    const clean = cleanWorkout(parsed);
    if (!clean || clean.finishedAt) return null;
    if (parsed.edit) { // a past workout that is being corrected
      const m = Number(parsed.edit.minutes);
      clean.edit = { minutes: Number.isInteger(m) && m >= 0 && m <= 1440 ? m : 0 };
    }
    return clean;
  } catch { return null; }
}

export function clearDraft() {
  lsSet(LS_DRAFT, null);
}

/** Unsaved program from the constructor, so closing the app does not lose it. */
export function saveBuilderDraft(builder) {
  return lsSet(LS_BUILDER, builder ? JSON.stringify(builder) : null);
}

export function loadBuilderDraft() {
  const raw = lsGet(LS_BUILDER);
  if (!raw) return null;
  try {
    const clean = cleanProgram(safeParse(raw));
    if (!clean) return null;
    const { updatedAt, deletedAt, ...builder } = clean; // eslint-disable-line no-unused-vars
    return builder;
  } catch { return null; }
}

// -------------------------------------------------------------- backups

export async function exportBackup(settings) {
  return buildBackup(await loadAll(), settings);
}

export function parseBackupText(text) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, errors: ['Файл порожній'], value: null };
  let parsed;
  try { parsed = safeParse(text); } catch { return { ok: false, errors: ['Файл не є коректним JSON'], value: null }; }
  return sanitizeBackup(parsed);
}

/** Statistics shown in the conflict modal before applying an import. */
export async function previewMerge(incoming) {
  const local = await loadAll();
  return mergeData(local, incoming.data).stats;
}

/**
 * Apply a validated backup.
 * mode 'merge'     — keep the newest version of every record, no duplicates.
 * mode 'overwrite' — replace everything with the backup.
 */
export async function applyBackup(incoming, mode) {
  if (mode === 'overwrite') {
    await replaceAll(incoming.data);
    return { mode, settings: incoming.settings };
  }
  const local = await loadAll();
  const { data, stats } = mergeData(local, incoming.data);
  await replaceAll(data);
  return { mode: 'merge', stats, settings: null };
}

// ---------------------------------------------------------- server sync

async function fetchWithTimeout(url, options = {}, ms = 6000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal, cache: 'no-store', credentials: 'same-origin' });
  } finally {
    clearTimeout(timer);
  }
}

function authHeaders(token) {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** True when the FitTrack Node server is reachable (false on static hosting). */
export async function serverAvailable() {
  try {
    const res = await fetchWithTimeout('api/health', {}, 3000);
    if (!res.ok) return false;
    const type = res.headers.get('content-type') || '';
    if (!type.includes('application/json')) return false;
    const body = await res.json();
    return body && body.app === 'FitTrack' && body.ok === true;
  } catch {
    return false;
  }
}

export async function serverPush(backup, token) {
  const res = await fetchWithTimeout('api/backup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(backup),
  });
  if (res.status === 401) throw new Error('Сервер відхилив токен');
  if (!res.ok) throw new Error(`Помилка сервера (${res.status})`);
  return res.json();
}

export async function serverPull(token) {
  const res = await fetchWithTimeout('api/backup', { headers: authHeaders(token) });
  if (res.status === 404) throw new Error('На сервері ще немає резервної копії');
  if (res.status === 401) throw new Error('Сервер відхилив токен');
  if (!res.ok) throw new Error(`Помилка сервера (${res.status})`);
  return parseBackupText(await res.text());
}

export { STORE_KEYS };
