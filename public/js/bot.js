// FitTrack — bot.js (2.2.0)
// Client of the FitTrack Telegram-bot API: zero-config device registration,
// one-time Telegram link, offline sync queue and reminder preferences.
// DOM-free: storage, fetch and timers are injected, so Node tests can drive it
// against the real Worker.
//
// deviceSecret rules: kept only in IndexedDB "meta" (never localStorage /
// sessionStorage), never exported, never logged, never part of view().

import { BOT_API_URL } from './config.js';

export const NOTIF_TYPES = Object.freeze(['workout', 'supplements', 'sleep', 'weekly', 'monthly']);
export const DEFAULT_NOTIFY = Object.freeze({
  workout: Object.freeze({ on: true, time: '17:00' }),
  supplements: Object.freeze({ on: true, time: '10:00' }),
  sleep: Object.freeze({ on: true, time: '22:00' }),
  weekly: Object.freeze({ on: true, time: '19:00', day: 0 }),
  monthly: Object.freeze({ on: true, time: '12:00' }),
});
export const NOTIF_LABELS = Object.freeze({
  workout: ['Нагадування про тренування', 'Якщо за планом тренування і воно ще не виконане'],
  supplements: ['Нагадування про добавки', 'Якщо є невідмічені добавки на сьогодні'],
  sleep: ['Нагадування про трекер сну', 'Якщо минулу ніч ще не записано'],
  weekly: ['Тижневий звіт прогресу', 'Щонеділі: тренування, тоннаж, сон'],
  monthly: ['Підсумки місяця', '1-го числа: рекорди, що виросло і що відстає'],
});

export const META_ACCOUNT = 'tg.account';
export const META_PREFS = 'tg.prefs';
export const META_STATUS = 'tg.status';
export const META_CLOUD = 'tg.cloud';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const LINK_RE = /^https:\/\/t\.me\/[A-Za-z0-9_]{5,64}\?start=[A-Za-z0-9_-]{20,64}$/;
export const POLL_EVERY_MS = 3000;
export const POLL_FOR_MS = 2 * 60 * 1000;
export const CLOUD_EVERY_MS = 3 * 60 * 1000; // small edits are saved at most this often; a new workout at once
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function sanitizeNotify(raw) {
  const src = isObj(raw) ? raw : {};
  const out = {};
  for (const type of NOTIF_TYPES) {
    const r = isObj(src[type]) ? src[type] : {};
    const def = DEFAULT_NOTIFY[type];
    out[type] = { on: typeof r.on === 'boolean' ? r.on : def.on, time: typeof r.time === 'string' && TIME_RE.test(r.time) ? r.time : def.time };
    if (type === 'weekly') out[type].day = Number.isInteger(r.day) && r.day >= 0 && r.day <= 6 ? r.day : def.day;
  }
  return out;
}

const MARK_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** «✅ Прийняв» marks from the server, validated: [{ date, supplementId, slot, takenAt }]. */
export function sanitizeMarks(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 200).filter((m) => isObj(m) && DATE_RE.test(m.date) && MARK_ID_RE.test(m.supplementId)
    && Number.isInteger(m.slot) && m.slot >= 0 && m.slot < 4 && typeof m.takenAt === 'string' && !Number.isNaN(Date.parse(m.takenAt)))
    .map((m) => ({ date: m.date, supplementId: m.supplementId, slot: m.slot, takenAt: new Date(m.takenAt).toISOString() }));
}

/** Nights logged in Telegram, validated: [{ date, bedtime, wakeTime, quality, updatedAt }]. */
export function sanitizeSleepMarks(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 60).filter((m) => isObj(m) && DATE_RE.test(m.date) && TIME_RE.test(m.bedtime) && TIME_RE.test(m.wakeTime)
    && typeof m.updatedAt === 'string' && !Number.isNaN(Date.parse(m.updatedAt)))
    .map((m) => ({
      date: m.date, bedtime: m.bedtime, wakeTime: m.wakeTime,
      quality: Number.isInteger(m.quality) && m.quality >= 1 && m.quality <= 5 ? m.quality : null,
      updatedAt: new Date(m.updatedAt).toISOString(),
    }));
}

export function detectTimeZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Kyiv'; } catch { return 'Europe/Kyiv'; }
}

/** http(s) API base without trailing slash, or '' when not configured / invalid. */
export function normalizeApiUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return '';
  let u;
  try { u = new URL(url.trim()); } catch { return ''; }
  const local = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  if (u.protocol !== 'https:' && !local) return '';
  if (u.username || u.password || u.search || u.hash) return '';
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

function apiErrorText(status, data) {
  const code = data && typeof data.error === 'string' ? data.error : '';
  if (status === 0) return 'Немає зʼєднання із сервером бота. Перевірте інтернет і спробуйте ще раз.';
  if (status === 401) return 'Сервер бота не впізнав цей пристрій.';
  if (status === 403) return 'Сервер бота не приймає запити з цієї адреси застосунку.';
  if (status === 409 && code === 'telegram_required') return 'Спочатку підключіть Telegram.';
  if (status === 413) return 'Забагато даних для синхронізації.';
  if (status === 507) return 'На сервері закінчилося місце для копій. Збережіть копію у файл.';
  if (status === 429) return 'Забагато спроб. Спробуйте трохи пізніше.';
  if (status === 503 && code === 'bot_not_configured') return 'Бот ще не налаштований адміністратором.';
  return `Помилка сервера бота (${status}).`;
}

const BACKUP_DATE = (v) => typeof v === 'string' && DATE_RE.test(v);

/** Backup description from the server: { date, savedAt, workouts } or null. */
export function sanitizeCloudMeta(raw) {
  if (!isObj(raw) || !BACKUP_DATE(raw.date) || typeof raw.savedAt !== 'string' || Number.isNaN(Date.parse(raw.savedAt))) return null;
  return { date: raw.date, savedAt: new Date(raw.savedAt).toISOString(), workouts: Number.isInteger(raw.workouts) && raw.workouts >= 0 ? raw.workouts : 0 };
}

function toBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(bin);
}

async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

/** Text → 'gz1.<base64>' (or 'js1.<base64>' where the browser cannot compress). */
export async function packText(text) {
  const bytes = new TextEncoder().encode(text);
  if (typeof CompressionStream !== 'function') return `js1.${toBase64(bytes)}`;
  return `gz1.${toBase64(await pipe(bytes, new CompressionStream('gzip')))}`;
}

export async function unpackText(packed) {
  const m = typeof packed === 'string' ? /^(gz1|js1)\.([A-Za-z0-9+/]+={0,2})$/.exec(packed) : null;
  if (!m) throw new Error('Копія на сервері пошкоджена.');
  const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
  if (m[1] === 'js1') return new TextDecoder().decode(bytes);
  if (typeof DecompressionStream !== 'function') throw new Error('Оновіть браузер, щоб відновити цю копію.');
  return new TextDecoder().decode(await pipe(bytes, new DecompressionStream('gzip')));
}

async function sha256(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * store: { getMeta, setMeta, deleteMeta, queuePut, queueAll, queueDelete } (storage.js in the browser).
 * getSnapshot: () => buildBotSnapshot(...) of the current data.
 * getBackup: async () => ({ backup, workouts, records }) — the same object as the .json export.
 * onChange(event): called after every state change ('linked' when Telegram was just connected).
 * onMarks(marks): «✅ Прийняв» pressed in Telegram — the app saves them as supplement intakes.
 * onSleep(nights): sleep logged in Telegram — the app saves it as sleep records.
 */
export function createBotClient({
  apiUrl = BOT_API_URL,
  fetchImpl = (...args) => globalThis.fetch(...args),
  store,
  getSnapshot,
  getBackup = null,
  onChange = () => {},
  onMarks = async () => {},
  onSleep = async () => {},
  isOnline = () => !globalThis.navigator || globalThis.navigator.onLine !== false,
  timers = globalThis,
  debounceMs = 4000,
  now = () => Date.now(),
} = {}) {
  const api = normalizeApiUrl(apiUrl);
  let account = null; // { userId, deviceSecret } — private to this closure
  let prefs = { notify: sanitizeNotify({}), timezone: detectTimeZone(), tzAuto: true };
  let status = { linked: false, active: false, telegramName: null, lastSyncAt: null };
  let waiting = false;
  let linkUrl = '';
  let busy = false;
  let error = '';
  let pending = 0;
  let pollTimer = 0;
  let pollUntil = 0;
  let debounceTimer = 0;
  let retryTimer = 0;
  let retryDelay = 0;
  let flushing = null;
  // Backups on the server. ready: this device may write there (nothing foreign is waiting for the user's decision).
  const NO_CLOUD = Object.freeze({ ready: false, hash: '', savedAt: null, workouts: 0 });
  let cloud = { ...NO_CLOUD };
  let cloudLatest = null;
  let cloudSupported = false;
  let cloudBusy = null;
  let cloudError = '';
  let cloudTimer = 0;
  let again = false;

  const emit = (event) => { try { onChange(event || 'change'); } catch { /* UI errors must not break sync */ } };
  const effectiveTz = () => (prefs.tzAuto ? detectTimeZone() : prefs.timezone);

  async function request(path, { method = 'GET', body, auth = true, timeout = 10000 } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth) {
      if (!account) { const e = new Error(apiErrorText(401)); e.status = 401; throw e; }
      headers['X-User-Id'] = account.userId;
      headers.Authorization = `Bearer ${account.deviceSecret}`;
    }
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? timers.setTimeout(() => ctrl.abort(), timeout) : 0;
    let res;
    try {
      res = await fetchImpl(api + path, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
        mode: 'cors', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: ctrl ? ctrl.signal : undefined,
      });
    } catch {
      const e = new Error(apiErrorText(0)); e.status = 0; throw e;
    } finally {
      if (timer) timers.clearTimeout(timer);
    }
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (!res.ok) { const e = new Error(apiErrorText(res.status, data)); e.status = res.status; throw e; }
    return data || {};
  }

  async function handleMarks(data) {
    const marks = sanitizeMarks(data && data.supplementMarks);
    const nights = sanitizeSleepMarks(data && data.sleepMarks);
    // A failed save is retried on the next status check.
    if (marks.length) try { await onMarks(marks); } catch { /* retried */ }
    if (nights.length) try { await onSleep(nights); } catch { /* retried */ }
  }

  async function saveStatus() {
    await store.setMeta(META_STATUS, { ...status });
  }

  function applyStatus(data) {
    if (!isObj(data)) return;
    const wasLinked = status.linked;
    status = {
      ...status,
      linked: data.linked === true,
      active: data.active === true,
      telegramName: typeof data.telegramName === 'string' ? data.telegramName.slice(0, 80) : null,
    };
    if (status.linked && waiting) { waiting = false; linkUrl = ''; stopPolling(); }
    if (status.linked && !wasLinked) emit('linked');
    applyCloud(data);
  }

  // ------------------------------------------------- backups on the server

  function applyCloud(data) {
    if (!('backup' in data)) return; // an older server without backups
    const had = Boolean(cloudOffer());
    cloudSupported = true;
    cloudLatest = sanitizeCloudMeta(data.backup);
    // Nothing on the server yet: this device may start saving. Otherwise the user decides first
    // (restore or not), so that an empty new phone never replaces the backup of the old one.
    if (status.linked && !cloud.ready && !cloudLatest) {
      setCloud({ ready: true }).then(() => (getBackup ? schedule('cloud') : null)).catch(() => {}); // the first backup, right after linking
    }
    if (Boolean(cloudOffer()) !== had) emit('cloud');
  }

  function cloudOffer() {
    return cloudSupported && status.linked && !cloud.ready ? cloudLatest : null;
  }

  async function setCloud(patch) {
    cloud = { ...cloud, ...patch };
    await store.setMeta(META_CLOUD, cloud);
  }

  const cloudOn = () => Boolean(getBackup && account && api && cloudSupported && status.linked && cloud.ready);

  /** Save a full backup when something changed. Returns true when it was sent. */
  async function saveCloud({ force = false } = {}) {
    if (!cloudOn() || !isOnline()) return false;
    if (cloudBusy) return cloudBusy;
    cloudBusy = (async () => {
      const { backup, workouts, records } = await getBackup();
      if (!records) return false;
      const hash = await sha256(JSON.stringify({ ...backup, exportedAt: null }));
      if (hash === cloud.hash) return false;
      const wait = Date.parse(cloud.savedAt || 0) + CLOUD_EVERY_MS - now();
      if (!force && workouts === cloud.workouts && wait > 0) {
        if (!cloudTimer) cloudTimer = timers.setTimeout(() => { cloudTimer = 0; saveCloud().catch(() => {}); }, wait);
        return false;
      }
      const res = await request('/api/backup', { method: 'POST', body: { workouts, data: await packText(JSON.stringify(backup)) }, timeout: 45000 });
      const meta = sanitizeCloudMeta(res.backup);
      if (!meta) throw new Error('Некоректна відповідь сервера бота.');
      cloudLatest = meta;
      await setCloud({ hash, savedAt: meta.savedAt, workouts });
      cloudError = '';
      return true;
    })();
    try {
      return await cloudBusy;
    } catch (e) {
      cloudError = e.message;
      throw e;
    } finally {
      cloudBusy = null;
      emit('cloud');
    }
  }

  async function resetAccount() {
    account = null;
    waiting = false;
    linkUrl = '';
    stopPolling();
    status = { linked: false, active: false, telegramName: null, lastSyncAt: null };
    pending = 0;
    cloud = { ...NO_CLOUD };
    cloudLatest = null;
    cloudError = '';
    if (cloudTimer) { timers.clearTimeout(cloudTimer); cloudTimer = 0; }
    await store.deleteMeta(META_CLOUD);
    await store.deleteMeta(META_ACCOUNT);
    await store.deleteMeta(META_STATUS);
    const items = await store.queueAll();
    await store.queueDelete(items.map((i) => i.id));
  }

  async function ensureAccount() {
    if (account) return account;
    const res = await request('/api/register', { method: 'POST', auth: false });
    if (!res || !UUID_RE.test(res.userId) || !TOKEN_RE.test(res.deviceSecret)) throw new Error('Некоректна відповідь сервера бота.');
    account = { userId: res.userId, deviceSecret: res.deviceSecret };
    await store.setMeta(META_ACCOUNT, account);
    return account;
  }

  async function pushSync() {
    const res = await request('/api/sync', { method: 'POST', body: { snapshot: getSnapshot(), timezone: effectiveTz(), notify: prefs.notify } });
    applyStatus(res);
    await handleMarks(res);
    status.lastSyncAt = new Date(now()).toISOString();
    await saveStatus();
    return res;
  }

  // ----------------------------------------------------------- polling

  function stopPolling() {
    if (pollTimer) timers.clearInterval(pollTimer);
    pollTimer = 0;
  }

  function startPolling() {
    stopPolling();
    pollUntil = now() + POLL_FOR_MS;
    pollTimer = timers.setInterval(() => {
      if (now() > pollUntil) { stopPolling(); emit(); return; }
      checkStatus().catch(() => {});
    }, POLL_EVERY_MS);
  }

  async function checkStatus() {
    if (!account || !api) return status;
    try {
      const data = await request('/api/status');
      applyStatus(data);
      await saveStatus();
      await handleMarks(data);
    } catch (e) {
      if (e.status === 401) await resetAccount();
      else throw e;
    } finally {
      emit();
    }
    return status;
  }

  // ------------------------------------------------------------- queue

  async function flush() {
    if (flushing) { again = true; return flushing; }
    flushing = (async () => {
      if (!account || !api || !isOnline()) return false;
      const items = await store.queueAll();
      pending = items.length;
      if (!items.length) return false;
      const started = now();
      try {
        await pushSync();
        await store.queueDelete(items.filter((i) => i.queuedAt <= started).map((i) => i.id));
        pending = (await store.queueAll()).length;
        retryDelay = 0;
        error = '';
        saveCloud().catch(() => {}); // its error is shown next to the backup
        return true;
      } catch (e) {
        if (e.status === 401) { await resetAccount(); return false; }
        if (e.status === 400 || e.status === 413) {
          // The server will never accept this payload: drop it instead of retrying forever.
          await store.queueDelete(items.map((i) => i.id));
          pending = 0;
          error = e.message;
          return false;
        }
        retryDelay = Math.min(10 * 60 * 1000, retryDelay ? retryDelay * 2 : 15000);
        if (retryTimer) timers.clearTimeout(retryTimer);
        retryTimer = timers.setTimeout(() => { retryTimer = 0; flush(); }, retryDelay);
        throw e;
      }
    })();
    try {
      return await flushing;
    } finally {
      flushing = null;
      emit();
      if (again) { again = false; flush().catch(() => {}); }
    }
  }

  /** Queue a sync (debounced). Does nothing until the device has a bot account. */
  async function schedule(reason = 'data') {
    if (!account || !api || !(status.linked || waiting)) return false;
    await store.queuePut({ id: String(reason).slice(0, 20), queuedAt: now() });
    pending = (await store.queueAll()).length;
    if (debounceTimer) timers.clearTimeout(debounceTimer);
    debounceTimer = timers.setTimeout(() => { debounceTimer = 0; flush().catch(() => {}); }, debounceMs);
    return true;
  }

  return {
    async init() {
      if (!api) return;
      const acc = await store.getMeta(META_ACCOUNT);
      if (isObj(acc) && UUID_RE.test(acc.userId) && TOKEN_RE.test(acc.deviceSecret)) account = { userId: acc.userId, deviceSecret: acc.deviceSecret };
      const p = await store.getMeta(META_PREFS);
      if (isObj(p)) {
        prefs = {
          notify: sanitizeNotify(p.notify),
          timezone: typeof p.timezone === 'string' && p.timezone.length <= 64 ? p.timezone : detectTimeZone(),
          tzAuto: p.tzAuto !== false,
        };
      }
      const st = await store.getMeta(META_STATUS);
      if (isObj(st) && account) status = { linked: st.linked === true, active: st.active === true, telegramName: typeof st.telegramName === 'string' ? st.telegramName : null, lastSyncAt: typeof st.lastSyncAt === 'string' ? st.lastSyncAt : null };
      const c = await store.getMeta(META_CLOUD);
      if (isObj(c) && account) {
        cloud = {
          ready: c.ready === true,
          hash: typeof c.hash === 'string' ? c.hash : '',
          savedAt: typeof c.savedAt === 'string' && !Number.isNaN(Date.parse(c.savedAt)) ? c.savedAt : null,
          workouts: Number.isInteger(c.workouts) ? c.workouts : 0,
        };
      }
      pending = (await store.queueAll()).length;
      emit();
      if (!account) return;
      // Fresh status, then today's snapshot (the plan for "today" changes every day).
      if (isOnline()) await checkStatus().catch(() => {});
      if (status.linked) await schedule('open');
      if (pending) flush().catch(() => {});
    },

    view() {
      return {
        configured: Boolean(api),
        phase: !api ? 'off' : status.linked ? 'linked' : waiting ? 'waiting' : 'idle',
        busy,
        error,
        linkUrl: LINK_RE.test(linkUrl) ? linkUrl : '',
        polling: Boolean(pollTimer),
        linked: status.linked,
        active: status.active,
        telegramName: status.telegramName,
        lastSyncAt: status.lastSyncAt,
        pending,
        notify: sanitizeNotify(prefs.notify),
        timezone: effectiveTz(),
        tzAuto: prefs.tzAuto,
        detectedTz: detectTimeZone(),
        cloud: {
          supported: cloudSupported,
          on: cloudOn(),
          offer: cloudOffer(),
          savedAt: cloud.savedAt,
          workouts: cloud.workouts,
          busy: Boolean(cloudBusy),
          error: cloudError,
        },
      };
    },

    saveCloud,

    /** Backups kept on the server, newest first. */
    async listCloud() {
      const res = await request('/api/backup');
      return (Array.isArray(res.backups) ? res.backups : []).map(sanitizeCloudMeta).filter(Boolean);
    },

    /** The .json text of one backup. */
    async readCloud(date) {
      if (!BACKUP_DATE(date)) throw new Error('Копію не знайдено.');
      const res = await request(`/api/backup?date=${date}`, { timeout: 45000 });
      return unpackText(res.data);
    },

    /** The user restored the found backup or does not need it: from now on this device saves its own. */
    async acceptCloud() {
      if (cloud.ready) return;
      await setCloud({ ready: true });
      emit('cloud');
      await schedule('data');
    },

    /** «Підключити Telegram»: register if needed (reusing an existing account), get a one-time link, start polling. */
    async connect() {
      if (!api) throw new Error('Бот ще не налаштований адміністратором.');
      busy = true; error = ''; emit();
      try {
        await ensureAccount();
        let res;
        try {
          res = await request('/api/telegram/link-token', { method: 'POST' });
        } catch (e) {
          if (e.status !== 401) throw e;
          await resetAccount(); // the server forgot this device (e.g. old unlinked account was cleaned up)
          await ensureAccount();
          res = await request('/api/telegram/link-token', { method: 'POST' });
        }
        if (!res || !LINK_RE.test(res.url)) throw new Error('Некоректна відповідь сервера бота.');
        linkUrl = res.url;
        waiting = true;
        await pushSync().catch(() => {}); // the bot can answer /today right after Start
        startPolling();
        return linkUrl;
      } catch (e) {
        error = e.message;
        throw e;
      } finally {
        busy = false;
        emit();
      }
    },

    cancel() {
      waiting = false;
      linkUrl = '';
      stopPolling();
      emit();
    },

    /** Re-check after returning from Telegram (visibilitychange). */
    onVisible() {
      if (waiting || status.linked) {
        if (waiting && !pollTimer) startPolling();
        checkStatus().catch(() => {});
      }
      if (pending) flush().catch(() => {});
    },

    checkStatus,
    schedule,
    flush,

    async syncNow() {
      if (!account) throw new Error('Спочатку підключіть Telegram.');
      if (!isOnline()) {
        await store.queuePut({ id: 'manual', queuedAt: now() });
        pending = (await store.queueAll()).length;
        emit();
        throw new Error('Немає інтернету — дані надішлються автоматично, щойно зʼявиться мережа.');
      }
      await store.queuePut({ id: 'manual', queuedAt: now() });
      if (debounceTimer) { timers.clearTimeout(debounceTimer); debounceTimer = 0; }
      return flush();
    },

    async setNotify(type, patch) {
      if (!NOTIF_TYPES.includes(type) || !isObj(patch)) return;
      prefs = { ...prefs, notify: sanitizeNotify({ ...prefs.notify, [type]: { ...prefs.notify[type], ...patch } }) };
      await store.setMeta(META_PREFS, prefs);
      emit();
      await schedule('settings');
    },

    async setTimeZone(value) {
      if (value === 'auto') prefs = { ...prefs, tzAuto: true, timezone: detectTimeZone() };
      else if (typeof value === 'string' && value.length <= 64 && /^[A-Za-z0-9_+\-/]+$/.test(value)) prefs = { ...prefs, tzAuto: false, timezone: value };
      else return;
      await store.setMeta(META_PREFS, prefs);
      emit();
      await schedule('settings');
    },

    /** «Відключити Telegram»: delete everything on the server, then forget the local binding. */
    async disconnect() {
      if (!account) { await resetAccount(); emit(); return; }
      if (!isOnline()) throw new Error('Потрібен інтернет, щоб видалити дані із сервера бота.');
      busy = true; emit();
      try {
        await request('/api/account', { method: 'DELETE' });
      } catch (e) {
        if (e.status !== 401) throw e; // 401: the server has nothing for this device any more
      } finally {
        busy = false;
        emit();
      }
      await resetAccount();
      emit();
    },
  };
}
