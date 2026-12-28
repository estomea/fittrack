// FitTrack bot — bot.js
// POST /api/webhook/telegram: verifies Telegram's secret header, then answers
// commands, menu buttons and the inline «disconnect» confirmation.

import { secretEquals } from './crypto.js';
import { localParts, addDaysKey } from './time.js';
import { notifyFromJSON, snapshotFromJSON, safeParse } from './validate.js';
import { sendMessage, tgCall, menuKeyboard, appButton, MENU } from './telegram.js';
import {
  userByChat, linkTelegram, reactivate, unlinkStatements, telegramName, userTimeZone,
} from './accounts.js';
import * as T from './messages.js';
import { marksSince, addMarkStatements, parseMarkCallback, supplementButtons } from './marks.js';
import {
  parseSleepText, parseSleepCallback, sleepProblem, sleepSince, saveNight, rateNight, withTelegramSleep,
  sleepButtons, bedtimeRows, wakeRows, qualityRows,
} from './sleep.js';

const MAX_UPDATE_BYTES = 64 * 1024;

const BUTTON_TO_COMMAND = {
  [MENU.today]: 'today',
  [MENU.stats]: 'stats',
  [MENU.supplements]: 'supplements',
  [MENU.sleep]: 'sleep',
  [MENU.settings]: 'settings',
  [MENU.disconnect]: 'disconnect',
};

/** '/start abc', '/today@FitTrackBot' or a menu button → { command, arg }. */
export function parseCommand(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  if (BUTTON_TO_COMMAND[t]) return { command: BUTTON_TO_COMMAND[t], arg: '' };
  const m = /^\/([a-z_]{1,32})(?:@[A-Za-z0-9_]{3,64})?(?:\s+(\S{1,128}))?\s*$/i.exec(t);
  return m ? { command: m[1].toLowerCase(), arg: m[2] || '' } : null;
}

export async function handleTelegramWebhook(request, env) {
  const got = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
  if (!(await secretEquals(got, env.WEBHOOK_SECRET))) {
    return new Response('Forbidden', { status: 403 });
  }
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > MAX_UPDATE_BYTES) return new Response('Too large', { status: 413 });
  let update;
  try {
    const text = await request.text();
    if (text.length > MAX_UPDATE_BYTES) return new Response('Too large', { status: 413 });
    update = safeParse(text);
  } catch {
    return new Response('Bad request', { status: 400 });
  }
  try {
    if (update && update.message) await onMessage(env, update.message);
    else if (update && update.callback_query) await onCallback(env, update.callback_query);
  } catch (err) {
    // Answer 200 anyway: Telegram would otherwise resend the same update again and again.
    console.error('webhook error:', err && err.message);
  }
  return new Response('ok', { status: 200 });
}

async function onMessage(env, msg) {
  const chat = msg.chat;
  if (!chat || chat.type !== 'private' || !Number.isSafeInteger(chat.id)) return;
  const chatId = chat.id;
  const cmd = parseCommand(msg.text);
  const user = await userByChat(env, chatId);
  const now = Date.now();

  if (cmd && cmd.command === 'start') {
    if (cmd.arg) {
      const res = await linkTelegram(env, cmd.arg, chatId, telegramName(msg.from), now);
      if (res.needsConfirm) {
        await sendMessage(env, chatId, T.RELINK_ASK, {
          reply_markup: { inline_keyboard: [[{ text: '✅ Так, перепідключити', callback_data: `relink:${cmd.arg}` }, { text: '↩️ Ні', callback_data: 'relink:no' }]] },
        });
        return;
      }
      if (!res.ok) {
        await sendMessage(env, chatId, T.linkInvalidText(res.expired), user ? { reply_markup: menuKeyboard() } : {});
        return;
      }
      await sendMessage(env, chatId, T.welcomeText(msg.from && msg.from.first_name), { reply_markup: menuKeyboard() });
      return;
    }
    if (!user) { await sendMessage(env, chatId, T.notLinkedText(), { reply_markup: appButton(env) }); return; }
    const reactivated = !user.telegram_active;
    if (reactivated) await reactivate(env, user, now);
    await sendMessage(env, chatId, T.statusText(user.telegram_name, reactivated), { reply_markup: menuKeyboard() });
    return;
  }

  if (!user) {
    await sendMessage(env, chatId, T.notLinkedText(), { reply_markup: appButton(env) });
    return;
  }
  // Any message from a user who had blocked the bot means they are back.
  if (!user.telegram_active) await reactivate(env, user, now);

  const tz = userTimeZone(user);
  const date = localParts(now, tz).date;
  const night = parseSleepText(msg.text);
  if (night) { await onSleepText(env, chatId, user, night, now); return; }

  let snap = snapshotFromJSON(user.snapshot_json);
  if (cmd && ['today', 'stats', 'sleep'].includes(cmd.command)) {
    snap = withTelegramSleep(snap, await sleepSince(env, user.id, addDaysKey(date, -6)), user.snapshot_at, date);
  }
  const reply = (html, extra = {}) => sendMessage(env, chatId, html, { reply_markup: menuKeyboard(), ...extra });
  const needsMarks = cmd && (cmd.command === 'today' || cmd.command === 'supplements');
  const marks = needsMarks ? await marksSince(env, user.id, date) : [];

  switch (cmd && cmd.command) {
    case 'today': await reply(T.todayText(snap, date, marks)); break;
    case 'stats': await reply(T.statsText(snap, date)); break;
    case 'supplements': {
      const buttons = supplementButtons(T.supplementsFor(snap, date, marks), date);
      // Inline «✅» buttons replace the bottom menu for this one message (Telegram allows one keyboard per message).
      await reply(T.supplementsText(snap, date, marks), buttons.length ? { reply_markup: { inline_keyboard: buttons } } : {});
      break;
    }
    case 'sleep': {
      const rows = sleepButtons(now, tz, (d) => T.sleepLoggedFor(snap, d) === true);
      await reply(`${T.sleepText(snap, date)}\n\n${T.SLEEP_HINT}`, rows.length ? { reply_markup: { inline_keyboard: rows } } : {});
      break;
    }
    case 'settings': await reply(T.settingsText(notifyFromJSON(user.settings_json), tz)); break;
    case 'disconnect':
      await sendMessage(env, chatId, T.DISCONNECT_ASK, {
        reply_markup: { inline_keyboard: [[{ text: '✅ Так, відключити', callback_data: 'disc:yes' }, { text: '↩️ Ні', callback_data: 'disc:no' }]] },
      });
      break;
    case 'help': await reply(T.statusText(user.telegram_name, false)); break;
    default: await reply(T.UNKNOWN_TEXT); break;
  }
}

async function onCallback(env, cq) {
  const msg = cq.message;
  const chatId = msg && msg.chat && msg.chat.id;
  await tgCall(env, 'answerCallbackQuery', { callback_query_id: String(cq.id) });
  if (!Number.isSafeInteger(chatId) || (msg.chat.type && msg.chat.type !== 'private')) return;
  // Only the chat owner can press the buttons of a private chat; still make sure the presser is that chat.
  if (cq.from && cq.from.id !== chatId) return;
  const data = typeof cq.data === 'string' ? cq.data : '';
  const edit = (text, markup) => tgCall(env, 'editMessageText', {
    chat_id: chatId, message_id: msg.message_id, text, parse_mode: 'HTML', ...(markup ? { reply_markup: markup } : {}),
  });
  const mark = parseMarkCallback(data);
  if (mark) { await onMarkPressed(env, chatId, mark, edit); return; }
  const sleep = parseSleepCallback(data);
  if (sleep) { await onSleepPressed(env, chatId, sleep, edit); return; }
  if (data === 'disc:no') { await edit(T.DISCONNECT_CANCELLED); return; }
  if (data === 'relink:no') { await edit(T.RELINK_CANCELLED); return; }
  if (data.startsWith('relink:')) {
    const res = await linkTelegram(env, data.slice(7), chatId, telegramName(cq.from), Date.now(), { confirmed: true });
    if (!res.ok) { await edit(T.linkInvalidText(res.expired)); return; }
    await edit('✅ Чат перепідключено.');
    await sendMessage(env, chatId, T.welcomeText(cq.from && cq.from.first_name), { reply_markup: menuKeyboard() });
    return;
  }
  if (data !== 'disc:yes') return;
  const user = await userByChat(env, chatId);
  if (user) await env.DB.batch(unlinkStatements(env.DB, user.id));
  await edit(T.DISCONNECT_DONE);
  await sendMessage(env, chatId, 'Меню прибрано. Гарних тренувань! 💪', { reply_markup: { remove_keyboard: true } });
}

/** «23:40 7:10» typed in the chat. */
async function onSleepText(env, chatId, user, input, now) {
  const tz = userTimeZone(user);
  const today = localParts(now, tz).date;
  const date = input.yesterday ? addDaysKey(today, -1) : today;
  const problem = sleepProblem(date, input.bedtime, input.wakeTime, now, tz);
  if (problem) {
    await sendMessage(env, chatId, T.sleepProblemText(problem, input), { reply_markup: menuKeyboard() });
    return;
  }
  const saved = await saveNight(env, user.id, date, input, now);
  await sendMessage(env, chatId, T.sleepSavedText(saved), { reply_markup: { inline_keyboard: qualityRows(saved) } });
}

/** Sleep buttons: bedtime → wake-up time → saved → quality. */
async function onSleepPressed(env, chatId, press, edit) {
  const user = await userByChat(env, chatId);
  if (!user) { await edit(T.notLinkedText()); return; }
  const now = Date.now();
  const tz = userTimeZone(user);
  const { date } = press;
  const today = localParts(now, tz).date;
  if (date !== today && date !== addDaysKey(today, -1)) { await edit(T.sleepProblemText('old')); return; }
  if (press.step === 'bedtime') { await edit(T.sleepAskBedtime(date), { inline_keyboard: bedtimeRows(date) }); return; }
  if (press.step === 'wake') {
    await edit(T.sleepAskWake(date, press.bedtime), { inline_keyboard: wakeRows(date, press.bedtime, now, tz) });
    return;
  }
  let saved;
  if (press.step === 'save') {
    const problem = sleepProblem(date, press.bedtime, press.wakeTime, now, tz);
    if (problem) { await edit(T.sleepProblemText(problem, press)); return; }
    saved = await saveNight(env, user.id, date, press, now);
  } else {
    saved = await rateNight(env, user.id, date, press.quality, now);
    if (!saved) { await edit(T.sleepProblemText('old')); return; }
  }
  await edit(T.sleepSavedText(saved), { inline_keyboard: qualityRows(saved) });
}

/** «✅ Прийняв» under a supplement reminder or /supplements. */
async function onMarkPressed(env, chatId, mark, edit) {
  const user = await userByChat(env, chatId);
  if (!user) { await edit(T.notLinkedText()); return; }
  const today = localParts(Date.now(), userTimeZone(user)).date;
  // Only today and yesterday (a late tap on last night's reminder) can be marked.
  if (mark.date !== today && mark.date !== addDaysKey(today, -1)) {
    await edit('⌛ Це нагадування вже застаріло. Відмітьте прийом у FitTrack.');
    return;
  }
  const snap = snapshotFromJSON(user.snapshot_json);
  const marks = await marksSince(env, user.id, mark.date);
  const items = T.supplementsFor(snap, mark.date, marks) || [];
  // The button must point at an intake that really is in this user's plan for that day.
  const chosen = mark.all
    ? items.filter((i) => !i.taken && i.id)
    : items.filter((i) => !i.taken && i.id === mark.id && i.slot === mark.slot);
  if (chosen.length) await env.DB.batch(addMarkStatements(env.DB, user.id, mark.date, chosen));
  const after = await marksSince(env, user.id, mark.date);
  const updated = T.supplementsFor(snap, mark.date, after) || [];
  const buttons = supplementButtons(updated, mark.date);
  const text = T.supplementsText(snap, mark.date, after) + (mark.date === today ? '' : '\n\n<i>Відмітки за вчора.</i>');
  await edit(text, buttons.length ? { inline_keyboard: buttons } : undefined);
}
