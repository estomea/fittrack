// FitTrack bot — cron.js
// Runs on every Cron Trigger (wrangler.toml). Reads only the reminders whose
// time has come (index on reminder_schedule.due_at), so the work per run does
// not grow with the number of users. Limits respected per run on the free plan:
// ≤ 50 subrequests (Telegram calls) and ≤ 50 D1 queries (a batch counts as one).

import { localParts, nextDue, isValidTimeZone, DEFAULT_TZ, addDaysKey } from './time.js';
import { notifyFromJSON, snapshotFromJSON } from './validate.js';
import { sendMessage, appButton } from './telegram.js';
import { deactivateStatements, nowISO } from './accounts.js';
import { reminderText, supplementsFor } from './messages.js';
import { marksForUsers, supplementButtons, MARKS_KEEP_DAYS } from './marks.js';
import { sleepForUsers, withTelegramSleep, SLEEP_KEEP_DAYS } from './sleep.js';

export const LATE_LIMIT_MS = 3 * 3600 * 1000; // a reminder more than 3 h late is skipped, not sent
const LOG_KEEP_MS = 35 * 24 * 3600 * 1000;
const ORPHAN_MS = 7 * 24 * 3600 * 1000;
const SEND_CONCURRENCY = 5;

function sendLimit(env) {
  const n = Number.parseInt(env.MAX_SENDS_PER_RUN, 10);
  return Number.isFinite(n) && n >= 1 && n <= 1000 ? n : 40;
}

/** Once a day (03:00–03:04 UTC): remove accounts that never linked Telegram or unlinked it a week ago. */
export function isMaintenanceRun(now) {
  const d = new Date(now);
  return d.getUTCHours() === 3 && d.getUTCMinutes() < 5;
}

/** Reminder buttons (e.g. «✅ Прийняв») followed by «Відкрити FitTrack». */
function withAppButton(env, rows) {
  const app = appButton(env);
  const all = [...(rows || []), ...(app ? app.inline_keyboard : [])];
  return all.length ? { inline_keyboard: all } : undefined;
}

export async function runCron(env, now = Date.now()) {
  const db = env.DB;
  const stats = { due: 0, sent: 0, skipped: 0, duplicate: 0, retry: 0, deactivated: 0 };

  // 1. Housekeeping: expired link tokens, old notification logs (bounded scan of the oldest rows).
  const housekeeping = [
    db.prepare('DELETE FROM telegram_link_tokens WHERE expires_at < ?').bind(now),
    db.prepare('DELETE FROM notification_logs WHERE id IN (SELECT id FROM notification_logs ORDER BY id LIMIT 200) AND sent_at < ?').bind(nowISO(now - LOG_KEEP_MS)),
  ];
  if (isMaintenanceRun(now)) {
    const cutoff = nowISO(now - ORPHAN_MS);
    housekeeping.push(
      db.prepare('DELETE FROM user_snapshots WHERE user_id IN (SELECT id FROM users WHERE telegram_chat_id IS NULL AND updated_at < ?)').bind(cutoff),
      db.prepare('DELETE FROM telegram_link_tokens WHERE user_id IN (SELECT id FROM users WHERE telegram_chat_id IS NULL AND updated_at < ?)').bind(cutoff),
      db.prepare('DELETE FROM supplement_marks WHERE user_id IN (SELECT id FROM users WHERE telegram_chat_id IS NULL AND updated_at < ?)').bind(cutoff),
      db.prepare('DELETE FROM sleep_marks WHERE user_id IN (SELECT id FROM users WHERE telegram_chat_id IS NULL AND updated_at < ?)').bind(cutoff),
      db.prepare('DELETE FROM cloud_backups WHERE user_id IN (SELECT id FROM users WHERE telegram_chat_id IS NULL AND updated_at < ?)').bind(cutoff),
      db.prepare('DELETE FROM users WHERE telegram_chat_id IS NULL AND updated_at < ?').bind(cutoff),
      db.prepare('DELETE FROM supplement_marks WHERE date < ?').bind(addDaysKey(new Date(now).toISOString().slice(0, 10), -(MARKS_KEEP_DAYS + 1))),
      db.prepare('DELETE FROM sleep_marks WHERE date < ?').bind(addDaysKey(new Date(now).toISOString().slice(0, 10), -(SLEEP_KEEP_DAYS + 1))),
    );
  }
  await db.batch(housekeeping);

  // 2. Reminders whose time has come.
  const { results: due = [] } = await db.prepare(
    `SELECT r.user_id, r.notif_type, r.due_at,
            u.telegram_chat_id AS chat_id, u.telegram_active AS active, u.timezone, u.settings_json,
            s.snapshot_json, s.updated_at AS snapshot_at
       FROM reminder_schedule r
       JOIN users u ON u.id = r.user_id
       LEFT JOIN user_snapshots s ON s.user_id = r.user_id
      WHERE r.due_at <= ?
      ORDER BY r.due_at
      LIMIT ?`,
  ).bind(now, sendLimit(env)).all();
  stats.due = due.length;
  if (!due.length) return stats;

  // «✅ Прийняв» pressed in Telegram counts as taken, so no reminder for what is already marked.
  const suppUsers = due.filter((r) => r.notif_type === 'supplements').map((r) => r.user_id);
  const marksByUser = suppUsers.length ? await marksForUsers(env, suppUsers, new Date(now - 2 * 86400000).toISOString().slice(0, 10)) : new Map();

  const sleepUsers = due.filter((r) => r.notif_type === 'sleep' || r.notif_type === 'weekly').map((r) => r.user_id);
  const sleepByUser = sleepUsers.length ? await sleepForUsers(env, sleepUsers, new Date(now - 8 * 86400000).toISOString().slice(0, 10)) : new Map();

  const final = [];      // statements of the last batch
  const candidates = []; // reminders to send now
  const snapCache = new Map();
  for (const row of due) {
    const notify = notifyFromJSON(row.settings_json);
    const n = notify[row.notif_type];
    if (!row.chat_id || row.active !== 1 || !n || !n.on) {
      final.push(db.prepare('DELETE FROM reminder_schedule WHERE user_id = ? AND notif_type = ?').bind(row.user_id, row.notif_type));
      stats.skipped += 1;
      continue;
    }
    const tz = isValidTimeZone(row.timezone) ? row.timezone : DEFAULT_TZ;
    const dueAt = Number(row.due_at);
    const next = nextDue(row.notif_type, n, tz, Math.max(now, dueAt));
    const reschedule = db.prepare('UPDATE reminder_schedule SET due_at = ? WHERE user_id = ? AND notif_type = ?').bind(next, row.user_id, row.notif_type);
    const localDate = localParts(dueAt, tz).date;
    if (!snapCache.has(row.user_id)) snapCache.set(row.user_id, snapshotFromJSON(row.snapshot_json));
    const snap = withTelegramSleep(snapCache.get(row.user_id), sleepByUser.get(row.user_id), row.snapshot_at, localDate);
    const marks = marksByUser.get(row.user_id) || [];
    const text = now - dueAt > LATE_LIMIT_MS ? null : reminderText(row.notif_type, snap, localDate, marks);
    if (!text) { final.push(reschedule); stats.skipped += 1; continue; }
    const buttons = row.notif_type === 'supplements' ? supplementButtons(supplementsFor(snap, localDate, marks), localDate)
      : row.notif_type === 'sleep' ? [[{ text: '✍️ Записати сон', callback_data: `sl:${localDate}` }]] : [];
    candidates.push({ row, localDate, text, reschedule, buttons });
  }

  // 3. Reserve today's slot in notification_logs BEFORE sending: the unique index
  //    (user_id, notif_type, local_date) makes a second send on the same day impossible.
  let reserved = [];
  if (candidates.length) {
    const sentAt = nowISO(now);
    const results = await db.batch(candidates.map((c) => db.prepare(
      `INSERT INTO notification_logs (user_id, notif_type, local_date, sent_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, notif_type, local_date) DO NOTHING RETURNING id`,
    ).bind(c.row.user_id, c.row.notif_type, c.localDate, sentAt)));
    candidates.forEach((c, i) => {
      const r = results[i] && results[i].results && results[i].results[0];
      if (r) reserved.push({ ...c, logId: r.id });
      else { final.push(c.reschedule); stats.duplicate += 1; }
    });
  }

  // 4. Send, a few at a time (Telegram allows ~30 messages per second in total).
  const blockedUsers = new Set();
  let throttled = false;
  for (let i = 0; i < reserved.length; i += SEND_CONCURRENCY) {
    const chunk = reserved.slice(i, i + SEND_CONCURRENCY);
    const outcomes = await Promise.all(chunk.map((c) => (throttled || blockedUsers.has(c.row.user_id)
      ? Promise.resolve({ ok: false, skippedLocally: true })
      : sendMessage(env, c.row.chat_id, c.text, { reply_markup: withAppButton(env, c.buttons) }))));
    chunk.forEach((c, k) => {
      const res = outcomes[k];
      if (res.ok) { final.push(c.reschedule); stats.sent += 1; return; }
      if (res.blocked) {
        // 403: the user blocked the bot or deleted the chat — pause reminders, never crash.
        if (!blockedUsers.has(c.row.user_id)) { blockedUsers.add(c.row.user_id); final.push(...deactivateStatements(db, c.row.user_id, now)); stats.deactivated += 1; }
        final.push(db.prepare('DELETE FROM notification_logs WHERE id = ?').bind(c.logId));
        return;
      }
      if (blockedUsers.has(c.row.user_id)) {
        final.push(db.prepare('DELETE FROM notification_logs WHERE id = ?').bind(c.logId));
        return;
      }
      // 429 / 5xx / network: free the slot and leave due_at unchanged, so the next run retries.
      if (res.status === 429) throttled = true;
      final.push(db.prepare('DELETE FROM notification_logs WHERE id = ?').bind(c.logId));
      stats.retry += 1;
    });
  }

  if (final.length) await db.batch(final);
  console.log(`cron: due=${stats.due} sent=${stats.sent} skipped=${stats.skipped} duplicate=${stats.duplicate} retry=${stats.retry} deactivated=${stats.deactivated}`);
  return stats;
}
