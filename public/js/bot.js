// FitTrack — bot.js (2.1.0)
// Client of the FitTrack Telegram-bot API: zero-config device registration,
// one-time Telegram link, offline sync queue and reminder preferences.
// DOM-free: storage, fetch and timers are injected, so Node tests can drive it
// against the real Worker.
//
// deviceSecret rules: kept only in IndexedDB "meta" (never localStorage /
// sessionStorage), never exported, never logged, never part of view().

import { BOT_API_URL } from './config.js';

export const NOTIF_TYPES = Object.freeze(['workout', 'supplements', 'sleep', 'weekly']);
export const DEFAULT_NOTIFY = Object.freeze({
  workout: Object.freeze({ on: true, time: '17:00' }),
  supplements: Object.freeze({ on: true, time: '10:00' }),
  sleep: Object.freeze({ on: true, time: '22:00' }),
  weekly: Object.freeze({ on: true, time: '19:00', day: 0 }),
});
export const NOTIF_LABELS = Object.freeze({
  workout: ['Нагадування про тренування', 'Якщо за планом тренування і воно ще не виконане'],
  supplements: ['Нагадування про добавки', 'Якщо є невідмічені добавки на сьогодні'],
  sleep: ['Нагадування про трекер сну', 'Якщо минулу ніч ще не записано'],
  weekly: ['Тижневий звіт прогресу', 'Щонеділі: тренування, тоннаж, сон'],
});

export const META_ACCOUNT = 'tg.account';
export const META_PREFS = 'tg.prefs';
export const META_STATUS = 'tg.status';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const LINK_RE = /^https:\/\/t\.me\/[A-Za-z0-9_]{5,64}\?start=[A-Za-z0-9_-]{20,64}$/;
export const POLL_EVERY_MS = 3000;
export const POLL_FOR_MS = 2 * 60 * 1000;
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
  if (status === 413) return 'Забагато даних для синхронізації.';
  if (status === 429) return 'Забагато спроб. Спробуйте трохи пізніше.';
  if (status === 503 && code === 'bot_not_configured') return 'Бот ще не налаштований адміністратором.';
  return `Помилка сервера бота (${status}).`;
}

/**
 * store: { getMeta, setMeta, deleteMeta, queuePut, queueAll, queueDelete } (storage.js in the browser).
 * getSnapshot: () => buildBotSnapshot(...) of the current data.
 * onChange(event): called after every state change ('linked' when Telegram was just connected).
 * onMarks(marks): «✅ Прийняв» pressed in Telegram — the app saves them as supplement intakes.
 */
export function createBotClient({
  apiUrl = BOT_API_URL,
  fetchImpl = (...args) => globalThis.fetch(...args),
  store,
  getSnapshot,
  onChange = () => {},
  onMarks = async () => {},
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
  let again = false;

  const emit = (event) => { try { onChange(event || 'change'); } catch { /* UI errors must not break sync */ } };
  const effectiveTz = () => (prefs.tzAuto ? detectTimeZone() : prefs.timezone);

  async function request(path, { method = 'GET', body, auth = true } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth) {
      if (!account) { const e = new Error(apiErrorText(401)); e.status = 401; throw e; }
      headers['X-User-Id'] = account.userId;
      headers.Authorization = `Bearer ${account.deviceSecret}`;
    }
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? timers.setTimeout(() => ctrl.abort(), 10000) : 0;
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
    if (!marks.length) return;
    try { await onMarks(marks); } catch { /* a failed save is retried on the next status check */ }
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
  }

  async function resetAccount() {
    account = null;
    waiting = false;
    linkUrl = '';
    stopPolling();
    status = { linked: false, active: false, telegramName: null, lastSyncAt: null };
    pending = 0;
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
      };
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
