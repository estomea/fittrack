// FitTrack — photos.js (2.8.0)
// Progress photos. They live in their own IndexedDB database on this device only:
// never in exports, server backups or bot syncs, and a bug here cannot touch the workouts.

import { uid, nowISO } from './schema.js';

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
  return sortPhotos(rows.map((r) => ({ id: r.id, date: r.date, pose: r.pose, w: r.w, h: r.h, url: URL.createObjectURL(new Blob([r.bytes], { type: 'image/jpeg' })) })));
}

export async function deletePhoto(id) {
  await run('readwrite', (s) => s.delete(id));
}
