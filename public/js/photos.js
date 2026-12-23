// FitTrack — photos.js (2.8.0)
// Progress photos. They live in their own IndexedDB database on this device only:
// never in exports, server backups or bot syncs, and a bug here cannot touch the workouts.
// The user can save them to a .zip of ordinary pictures and load that file on another phone.

import { uid, nowISO } from './schema.js';
import { zip, unzip } from './table.js';

const DB = 'FitTrackPhotos';
const STORE = 'photos';
export const POSES = Object.freeze([['front', 'Спереду'], ['side', 'Збоку'], ['back', 'Ззаду']]);
export const PHOTO_EVERY_DAYS = 21;
const MAX_SIDE = 1400;
const POSE_IDS = new Set(POSES.map((p) => p[0]));
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('Цей браузер не може зберігати фото')); return; }
    const req = globalThis.indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('date', 'date'); };
    req.onsuccess = () => { req.result.onversionchange = () => req.result.close(); resolve(req.result); };
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

async function run(mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Не вдалося зберегти фото: бракує місця на пристрої'));
  });
}

/** Size that fits MAX_SIDE without enlarging. */
export function fitSize(w, h, max = MAX_SIDE) {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** Newest first; photos of one day keep the order front, side, back. */
export function sortPhotos(list) {
  const order = POSES.map((p) => p[0]);
  return [...list].sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : order.indexOf(a.pose) - order.indexOf(b.pose)));
}

/** «Before / after» of one pose: the chosen photos, otherwise the first and the latest one. */
export function comparePair(list, pose, beforeId = null, afterId = null) {
  const same = sortPhotos(list.filter((p) => p.pose === pose));
  if (!same.length) return { list: same, before: null, after: null };
  const byId = (id) => same.find((p) => p.id === id);
  const after = byId(afterId) || same[0];
  const before = byId(beforeId) || same[same.length - 1];
  return { list: same, before, after: before === after && same.length < 2 ? null : after };
}

/** Decode, turn upright, shrink and re-encode (this also drops GPS and other hidden photo data). */
export async function preparePhoto(file) {
  if (!file || !/^image\//.test(file.type || 'image/')) throw new Error('Оберіть фото');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch { throw new Error('Не вдалося відкрити це фото. Спробуйте інше або зробіть знімок екрана.'); }
    const { w, h } = fitSize(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.84));
    if (!blob) throw new Error('Не вдалося обробити фото');
    return { blob, w, h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function savePhoto({ blob, w, h, date, pose }) {
  if (!DATE_RE.test(date) || !POSE_IDS.has(pose)) throw new Error('Вкажіть дату і ракурс');
  // Bytes instead of a Blob: older Safari versions lose Blobs stored in IndexedDB.
  const rec = { id: uid(), date, pose, w, h, bytes: await blob.arrayBuffer(), createdAt: nowISO() };
  await run('readwrite', (s) => s.put(rec));
  return rec;
}

/** All photos with object URLs ready for <img>. */
export async function loadPhotos() {
  const rows = await run('readonly', (s) => s.getAll());
  return sortPhotos(rows.map((r) => ({ id: r.id, date: r.date, pose: r.pose, w: r.w, h: r.h, createdAt: r.createdAt, url: URL.createObjectURL(new Blob([r.bytes], { type: 'image/jpeg' })) })));
}

export async function deletePhoto(id) {
  await run('readwrite', (s) => s.delete(id));
}

// ------------------------------------------------------- copy in a file

const NAME_RE = /^(\d{4}-\d{2}-\d{2})_(front|side|back)(?:_\d+)?\.jpe?g$/i;

/** «2026-12-23_front.jpg» for every photo; a second photo of the same day and pose gets «_2». */
export function photoFileNames(list) {
  const seen = new Map();
  return list.map((p) => {
    const base = `${p.date}_${p.pose}`;
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    return `${base}${n > 1 ? `_${n}` : ''}.jpg`;
  });
}

/** Date and pose from a file name of such an archive; null for anything else. */
export function parsePhotoName(path) {
  const m = NAME_RE.exec(path.split('/').pop());
  if (!m) return null;
  const d = new Date(`${m[1]}T12:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== m[1] ? null : { date: m[1], pose: m[2].toLowerCase() };
}

const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

export async function photosArchive(name) {
  const rows = sortPhotos(await run('readonly', (s) => s.getAll())).reverse();
  const names = photoFileNames(rows);
  return { count: rows.length, file: new File(await zip(rows.map((r, i) => [names[i], new Uint8Array(r.bytes)])), name, { type: 'application/zip' }) };
}

/** Add the photos of an archive; the ones that are already here are not doubled. → { added, same, found } */
export async function restorePhotos(file) {
  const files = (await unzip(new Uint8Array(await file.arrayBuffer()))).map(([path, bytes]) => ({ ...parsePhotoName(path), bytes })).filter((f) => f.date);
  const rows = await run('readonly', (s) => s.getAll());
  let added = 0;
  let same = 0;
  for (const f of files) {
    if (rows.some((r) => r.date === f.date && r.pose === f.pose && sameBytes(new Uint8Array(r.bytes), f.bytes))) { same += 1; continue; }
    let size;
    try { size = await pictureSize(new Blob([f.bytes], { type: 'image/jpeg' })); } catch { continue; } // not a picture
    const big = Math.max(size.w, size.h) > MAX_SIDE;
    const ready = big ? await preparePhoto(new Blob([f.bytes], { type: 'image/jpeg' })) : { blob: new Blob([f.bytes]), ...size };
    rows.push(await savePhoto({ ...ready, date: f.date, pose: f.pose }));
    added += 1;
  }
  return { added, same, found: files.length };
}

async function pictureSize(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { w: img.naturalWidth, h: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}
