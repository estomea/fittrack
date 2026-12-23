// FitTrack bot — time.js
// Local date/time of a user from an IANA time zone via Intl.DateTimeFormat,
// and the next UTC moment a daily/weekly/monthly reminder is due (DST-safe).

const WEEKDAY = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const formatters = new Map(); // building Intl formatters is slow: one per zone per isolate

function formatter(tz) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', weekday: 'short',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

export const DEFAULT_TZ = 'Europe/Kyiv';
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidTimeZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(tz)) return false;
  try { formatter(tz); return true; } catch { return false; }
}

/** { date: 'YYYY-MM-DD', time: 'HH:MM', dow: 0–6 (0 = неділя), y, m, d, hour, minute, second } in `tz`. */
export function localParts(ms, tz) {
  const p = {};
  for (const part of formatter(tz).formatToParts(new Date(ms))) p[part.type] = part.value;
  const hour = Number(p.hour) % 24;
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    time: `${String(hour).padStart(2, '0')}:${p.minute}`,
    dow: WEEKDAY[p.weekday],
    y: Number(p.year), m: Number(p.month), d: Number(p.day), hour, minute: Number(p.minute), second: Number(p.second),
  };
}

/** Offset of `tz` from UTC at the instant `ms`, in milliseconds (Kyiv in winter: +2 h). */
function offsetMs(ms, tz) {
  const p = localParts(ms, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/** UTC timestamp of a local wall-clock time ('YYYY-MM-DD', 'HH:MM') in `tz`. */
export function zonedToUtc(dateKey, time, tz) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, h, mi);
  let ts = wall - offsetMs(wall, tz);
  const second = wall - offsetMs(ts, tz); // correct once around DST switches
  if (second !== ts) ts = second;
  return ts;
}

export function addDaysKey(key, n) {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function dowOfKey(key) {
  return new Date(`${key}T12:00:00Z`).getUTCDay();
}

/**
 * First moment strictly after `afterMs` when the local clock in `tz` shows `time`
 * (on weekday `weekday` when it is given, 0 = Sunday; on day `monthDay` of a month when that is given).
 * Returns UTC milliseconds.
 */
export function nextOccurrence(tz, time, afterMs, weekday = null, monthDay = null) {
  const start = localParts(afterMs, tz).date;
  for (let i = 0; i <= (monthDay === null ? 8 : 62); i += 1) {
    const key = addDaysKey(start, i);
    if (weekday !== null && dowOfKey(key) !== weekday) continue;
    if (monthDay !== null && Number(key.slice(8)) !== monthDay) continue;
    const ts = zonedToUtc(key, time, tz);
    if (ts > afterMs) return ts;
  }
  return afterMs + 24 * 3600 * 1000;
}

/** Next due moment of a reminder type with its settings { time, day? }: weekly on `day`, monthly on the 1st, others daily. */
export function nextDue(type, n, tz, afterMs) {
  return nextOccurrence(tz, n.time, afterMs, type === 'weekly' ? n.day : null, type === 'monthly' ? 1 : null);
}
