// FitTrack bot — telegram.js
// Thin Bot API client. The token never appears in logs or responses: errors
// report only the method name and the HTTP status.

/** Escape text for parse_mode HTML (Telegram needs only &, < and >; quotes for attribute safety). */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Call a Bot API method. Never throws: returns
 * { ok, status, retryAfter, description, result, blocked }.
 * `blocked` is true when the user blocked the bot or the chat no longer exists.
 */
export async function tgCall(env, method, payload) {
  const doFetch = env.FETCH || fetch;
  let res;
  let data = null;
  try {
    res = await doFetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    try { data = await res.json(); } catch { data = null; }
  } catch {
    return { ok: false, status: 0, retryAfter: null, description: 'network error', result: null, blocked: false };
  }
  const ok = Boolean(res.ok && data && data.ok);
  const description = (data && typeof data.description === 'string' && data.description) || '';
  const blocked = res.status === 403
    || (res.status === 400 && /chat not found|user is deactivated|bot was blocked|bot can't initiate/i.test(description));
  if (!ok) console.warn(`telegram ${method} failed: HTTP ${res.status}`);
  return {
    ok,
    status: res.status,
    retryAfter: data && data.parameters && Number.isFinite(data.parameters.retry_after) ? data.parameters.retry_after : null,
    description,
    result: ok ? data.result : null,
    blocked,
  };
}

/** Bottom keyboard with the main menu (button texts are matched in bot.js). */
export const MENU = Object.freeze({
  today: '📅 Сьогодні',
  stats: '📊 Статистика',
  supplements: '💊 Добавки',
  sleep: '😴 Сон',
  settings: '⚙️ Налаштування',
  disconnect: '🔌 Відключити бота',
});

export function menuKeyboard() {
  return {
    keyboard: [
      [{ text: MENU.today }, { text: MENU.stats }],
      [{ text: MENU.supplements }, { text: MENU.sleep }],
      [{ text: MENU.settings }, { text: MENU.disconnect }],
    ],
    resize_keyboard: true,
    is_persistent: true,
    input_field_placeholder: 'Оберіть дію в меню',
  };
}

export function sendMessage(env, chatId, html, extra = {}) {
  return tgCall(env, 'sendMessage', {
    chat_id: chatId,
    text: html,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    ...extra,
  });
}

/** Inline «Відкрити FitTrack» button, only for a valid https APP_URL. */
export function appButton(env) {
  const url = typeof env.APP_URL === 'string' && /^https:\/\/[^\s"<>]+$/.test(env.APP_URL) ? env.APP_URL : null;
  return url ? { inline_keyboard: [[{ text: '🏋️ Відкрити FitTrack', url }]] } : undefined;
}

/** The bot's slash commands as shown in Telegram's «Меню». Used by scripts/setup-webhook.ps1 via setMyCommands. */
export const COMMANDS = Object.freeze([
  { command: 'today', description: 'План на сьогодні та добавки' },
  { command: 'stats', description: 'Статистика за тиждень і місяць' },
  { command: 'supplements', description: 'Добавки на сьогодні' },
  { command: 'sleep', description: 'Сон за 7 днів' },
  { command: 'settings', description: 'Нагадування та часовий пояс' },
  { command: 'disconnect', description: 'Відключити бота від FitTrack' },
  { command: 'start', description: 'Статус підключення та довідка' },
]);
