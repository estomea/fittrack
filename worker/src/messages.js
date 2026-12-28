// FitTrack bot — messages.js
// Every text the bot sends (Ukrainian, parse_mode HTML). All user data is
// escaped with escapeHtml, so names like «Жим_гантелей *v2* <b>» are safe.

import { escapeHtml as e } from './telegram.js';
import { addDaysKey, dowOfKey } from './time.js';
import { NOTIF_TYPES } from './validate.js';
import { QUALITY, nightMinutes } from './sleep.js';

const DOW = ['неділя', 'понеділок', 'вівторок', 'середа', 'четвер', 'пʼятниця', 'субота'];
const DOW_SHORT = ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const MONTHS = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
const KG_PER_LB = 0.45359237;

// ---------------------------------------------------------------- format

export function plural(n, one, few, many) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}

export function fmtNum(x, digits = 1) {
  const f = 10 ** digits;
  return String(Math.round((Number(x) || 0) * f) / f).replace('.', ',');
}

function group(n) {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

export function fmtWeight(kg, units) {
  return units === 'lbs' ? `${fmtNum(kg / KG_PER_LB)} lb` : `${fmtNum(kg)} кг`;
}

export function fmtTonnage(kg, units) {
  if (units === 'lbs') return `${group(kg / KG_PER_LB)} lb`;
  return kg >= 10000 ? `${fmtNum(kg / 1000)} т` : `${group(kg)} кг`;
}

export function fmtDuration(minutes) {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r} хв`;
  return r ? `${h} год ${r} хв` : `${h} год`;
}

export function fmtDateLong(key) {
  const [, m, d] = key.split('-').map(Number);
  return `${DOW[dowOfKey(key)]}, ${d} ${MONTHS[m - 1]}`;
}

function fmtDateShort(key) {
  const [, m, d] = key.split('-');
  return `${DOW_SHORT[dowOfKey(key)]} ${d}.${m}`;
}

// --------------------------------------------------- snapshot by local date

/** Plan for a date from the snapshot, or null when the snapshot does not cover it. */
export function planFor(snap, date) {
  if (!snap) return null;
  if (snap.today === date) return snap.plan.today;
  return snap.plan.upcoming.find((d) => d.date === date) || snap.plan.week.find((d) => d.date === date) || null;
}

/**
 * Supplement checklist for a date: exact (with ticks) for the snapshot's day, derived from the plan otherwise.
 * `marks` — «✅ Прийняв» pressed in Telegram ([{ date, supplementId, slot }]) — count as taken too.
 */
export function supplementsFor(snap, date, marks = []) {
  if (!snap) return null;
  let items;
  if (snap.today === date) {
    items = snap.supplements.today.map((i) => ({ ...i }));
  } else if (date < snap.today) {
    return null;
  } else {
    const dow = dowOfKey(date);
    items = [];
    for (const s of snap.supplements.plan) {
      if (!s.days.includes(dow) || (s.since && date < s.since)) continue;
      s.times.forEach((time, slot) => items.push({ id: s.id, slot, name: s.name, dose: s.dose, time, taken: false }));
    }
    items.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  }
  const marked = new Set((marks || []).filter((m) => m.date === date).map((m) => `${m.supplementId}|${m.slot}`));
  for (const i of items) if (i.id && marked.has(`${i.id}|${i.slot}`)) i.taken = true;
  return items;
}

/** true / false when known, null when the snapshot cannot tell. */
export function sleepLoggedFor(snap, date) {
  if (!snap) return null;
  const night = snap.sleep.last7.find((n) => n.date === date);
  if (night) return night.minutes !== null;
  if (snap.sleep.lastDate && snap.sleep.lastDate >= date) return snap.sleep.lastDate === date;
  return date > snap.today ? false : null;
}

function staleNote(snap, date) {
  if (!snap || snap.today === date) return '';
  return `\n\n<i>Дані станом на ${e(fmtDateLong(snap.today))}. Відкрийте FitTrack, щоб оновити їх.</i>`;
}

const NO_DATA = '📭 Поки немає даних із FitTrack. Відкрийте застосунок — він сам надішле актуальну інформацію боту.';

function exerciseLines(day) {
  return day.exercises.map((x) => `• ${e(x.name)}${x.sets ? ` — ${x.sets}×${e(x.reps)}` : ''}`).join('\n');
}

function suppLines(items) {
  return items.map((i) => `${i.taken ? '✅' : '⬜'} ${e(i.time)} ${e(i.name)}${i.dose ? ` — ${e(i.dose)}` : ''}`).join('\n');
}

// --------------------------------------------------------------- commands

export function welcomeText(name) {
  return [
    `🎉 <b>Готово${name ? `, ${e(name)}` : ''}! Telegram підключено до FitTrack.</b>`,
    '',
    'Тепер я нагадуватиму про тренування, добавки й сон, а щонеділі й 1-го числа надсилатиму звіт про прогрес.',
    '',
    'Що я вмію:',
    '📅 /today — план на сьогодні',
    '📊 /stats — статистика та рекорди',
    '💊 /supplements — добавки',
    '😴 /sleep — записати сон і подивитися тиждень',
    '⚙️ /settings — нагадування',
    '🔌 /disconnect — відключити бота',
    '',
    'Час нагадувань змінюється у FitTrack → «Налаштування» (шестерня вгорі) → «Telegram-бот та нагадування».',
  ].join('\n');
}

export function notLinkedText() {
  return [
    '👋 <b>Привіт! Я бот FitTrack.</b>',
    '',
    'Щоб отримувати нагадування та статистику, підключіть мене до застосунку:',
    '1. Відкрийте FitTrack.',
    '2. Торкніться шестерні вгорі й знайдіть «Telegram-бот та нагадування».',
    '3. Натисніть «Підключити Telegram», а потім Start у цьому чаті.',
    '',
    'Без паролів і токенів — усе автоматично.',
  ].join('\n');
}

export function linkInvalidText(expired) {
  return expired
    ? '⌛ Посилання застаріло (воно діє 15 хвилин). Натисніть «Підключити Telegram» у FitTrack ще раз.'
    : '⚠️ Посилання недійсне або вже використане. Натисніть «Підключити Telegram» у FitTrack ще раз, щоб отримати нове.';
}

export function statusText(name, reactivated) {
  return reactivated
    ? '✅ <b>З поверненням!</b> Нагадування знову увімкнено. Меню — внизу екрана.'
    : `✅ <b>Бот підключено до FitTrack</b>${name ? ` (${e(name)})` : ''}.\n\nОберіть дію в меню внизу або надішліть /today.`;
}

export function todayText(snap, date, marks = []) {
  if (!snap) return NO_DATA;
  const lines = [`📅 <b>Сьогодні, ${e(fmtDateLong(date))}</b>`, ''];
  const plan = planFor(snap, date);
  if (!plan) {
    lines.push('🏋️ Плану на цей день у даних бота ще немає.');
  } else if (plan.done) {
    lines.push(`✅ <b>Тренування виконано!</b>${plan.dayName ? ` (${e(plan.dayName)})` : ''} Чудова робота 💪`);
  } else if (plan.train) {
    lines.push(`🏋️ <b>Тренування${plan.dayName ? `: ${e(plan.dayName)}` : ''}</b>`);
    if (plan.exercises.length) lines.push(exerciseLines(plan));
  } else {
    lines.push('🛋 Сьогодні день відпочинку. Відновлення — теж частина прогресу.');
  }
  const supp = supplementsFor(snap, date, marks);
  if (supp && supp.length) {
    const taken = supp.filter((i) => i.taken).length;
    lines.push('', `💊 <b>Добавки</b> (${taken}/${supp.length})`, suppLines(supp));
  }
  const slept = sleepLoggedFor(snap, date);
  const night = snap.sleep.last7.find((n) => n.date === date);
  if (night && night.minutes !== null) lines.push('', `😴 Сон минулої ночі: <b>${e(fmtDuration(night.minutes))}</b>`);
  else if (slept === false) lines.push('', '😴 Сон минулої ночі ще не записано.');
  return lines.join('\n') + staleNote(snap, date);
}

export function statsText(snap, date) {
  if (!snap) return NO_DATA;
  const u = snap.units;
  const w = snap.workouts;
  const per = (label, p) => `${label}: <b>${p.workouts}</b> ${plural(p.workouts, 'тренування', 'тренування', 'тренувань')} · ${e(fmtTonnage(p.tonnageKg, u))} · ${e(fmtDuration(p.minutes))}`;
  const lines = [
    '📊 <b>Статистика</b>',
    '',
    per('🗓 7 днів', w.week),
    per('📆 30 днів', w.month),
  ];
  if (w.last) lines.push('', `Останнє тренування: ${e(fmtDateShort(w.last.date))} — ${e(w.last.name)} (${e(fmtTonnage(w.last.tonnageKg, u))})`);
  if (snap.prs.length) {
    lines.push('', '🏆 <b>Останні рекорди</b>');
    for (const r of snap.prs) lines.push(`• ${e(r.exercise)} — ${e(fmtWeight(r.weightKg, u))} × ${r.reps}${r.date ? ` (${e(fmtDateShort(r.date))})` : ''}`);
  }
  lines.push('', snap.sleep.avgMinutes !== null
    ? `😴 Середній сон за 7 днів: <b>${e(fmtDuration(snap.sleep.avgMinutes))}</b>${snap.sleep.avgQuality ? ` · якість ${e(fmtNum(snap.sleep.avgQuality))}/5` : ''}`
    : '😴 Сон за останні 7 днів не записувався.');
  return lines.join('\n') + staleNote(snap, date);
}

export function supplementsText(snap, date, marks = []) {
  if (!snap) return NO_DATA;
  const items = supplementsFor(snap, date, marks);
  if (!items || !items.length) {
    return (snap.supplements.plan.length
      ? '💊 На сьогодні добавок за планом немає.'
      : '💊 Список добавок порожній. Додайте їх у FitTrack → «Заміри» → «Добавки».') + staleNote(snap, date);
  }
  const taken = items.filter((i) => i.taken).length;
  const head = taken === items.length ? '🎯 Усе прийнято — так тримати!' : `Залишилось: <b>${items.length - taken}</b>. Відмітьте кнопкою нижче або у FitTrack.`;
  return [`💊 <b>Добавки на сьогодні</b> (${taken}/${items.length})`, '', suppLines(items), '', head].join('\n') + staleNote(snap, date);
}

export function sleepText(snap, date) {
  if (!snap) return NO_DATA;
  const lines = ['😴 <b>Сон за 7 днів</b>', ''];
  for (const n of snap.sleep.last7) {
    if (n.minutes === null) { lines.push(`${e(fmtDateShort(n.date))} — не записано`); continue; }
    const blocks = Math.max(1, Math.min(10, Math.round(n.minutes / 60)));
    lines.push(`${e(fmtDateShort(n.date))} ${'▇'.repeat(blocks)} ${e(fmtDuration(n.minutes))}${n.quality ? ` · ${'⭐'.repeat(n.quality)}` : ''}`);
  }
  lines.push('');
  lines.push(snap.sleep.avgMinutes !== null ? `Середнє: <b>${e(fmtDuration(snap.sleep.avgMinutes))}</b> (ціль — 7–9 год)` : 'Записів сну ще немає.');
  return lines.join('\n') + staleNote(snap, date);
}

export const SLEEP_HINT = 'Щоб записати точний час, просто надішліть, коли лягли і прокинулися: <code>23:40 7:10</code>';

export function sleepAskBedtime(date) {
  return `😴 <b>Ніч на ${e(fmtDateLong(date))}</b>\n\nКоли лягли спати?`;
}

export function sleepAskWake(date, bedtime) {
  return `😴 <b>Ніч на ${e(fmtDateLong(date))}</b>\nЛягли: <b>${e(bedtime)}</b>\n\nКоли прокинулися?`;
}

export function sleepSavedText(n) {
  return [
    `✅ <b>Сон записано: ${e(fmtDuration(nightMinutes(n.bedtime, n.wakeTime)))}</b>`,
    `Ніч на ${e(fmtDateLong(n.date))}: ${e(n.bedtime)} → ${e(n.wakeTime)}`,
    n.quality ? `Якість: ${QUALITY[n.quality]}` : '',
    '',
    `${n.quality ? '' : 'Як спалося? '}Запис зʼявиться у FitTrack, коли відкриєте застосунок.`,
  ].filter((line, i) => line || i === 3).join('\n');
}

export function sleepProblemText(problem, night = {}) {
  if (problem === 'long') return `🤔 З ${e(night.bedtime)} до ${e(night.wakeTime)} виходить ${e(fmtDuration(nightMinutes(night.bedtime, night.wakeTime)))} сну. Спершу напишіть, коли лягли, потім — коли прокинулися: <code>23:40 7:10</code>`;
  if (problem === 'future') return `⏰ ${e(night.wakeTime)} сьогодні ще не настало. Якщо це попередня ніч, напишіть: <code>вчора ${e(night.bedtime)} ${e(night.wakeTime)}</code>`;
  return '⌛ Тут можна записати лише сьогоднішню або вчорашню ніч. Давніші — у FitTrack → «Заміри» → «Сон».';
}

const NOTIF_LABEL = {
  workout: '🏋️ Тренування',
  supplements: '💊 Добавки',
  sleep: '😴 Трекер сну',
  weekly: '📊 Тижневий звіт',
  monthly: '🗓 Підсумки місяця',
};

export function settingsText(notify, tz) {
  const lines = ['⚙️ <b>Налаштування нагадувань</b>', ''];
  for (const type of NOTIF_TYPES) {
    const n = notify[type];
    const when = type === 'weekly' ? `${DOW[n.day]} о ${n.time}` : type === 'monthly' ? `1-го числа о ${n.time}` : `щодня о ${n.time}`;
    lines.push(`${NOTIF_LABEL[type]}: ${n.on ? `<b>${e(when)}</b>` : 'вимкнено'}`);
  }
  lines.push('', `🌍 Часовий пояс: <b>${e(tz)}</b>`, '', 'Змінити час або вимкнути нагадування можна у FitTrack → «Налаштування» (шестерня вгорі) → «Telegram-бот та нагадування».');
  return lines.join('\n');
}

export const RELINK_ASK = '⚠️ <b>Цей Telegram уже підключено до іншого FitTrack.</b>\n\nПерепідключити чат до нового пристрою? Він зможе відновити резервну копію ваших тренувань. Натискайте «Так», лише якщо посилання створили ви самі у своєму FitTrack. Якщо посилання вам хтось надіслав — натисніть «Ні».';
export const RELINK_CANCELLED = '👍 Нічого не змінено: чат залишається підключеним до попереднього FitTrack.';
export const DISCONNECT_ASK = '🔌 <b>Відключити бота від FitTrack?</b>\n\nНагадування більше не надходитимуть, а копію тренувань на сервері буде видалено за 7 днів. Ваші тренування у застосунку залишаться.';
export const DISCONNECT_DONE = '👋 Бота відключено. Нагадування більше не надходитимуть.\n\nЩоб підключити знову — натисніть «Підключити Telegram» у FitTrack.';
export const DISCONNECT_CANCELLED = '👍 Гаразд, бот залишається підключеним.';
export const ACCOUNT_DELETED = '👋 Дані FitTrack видалено із сервера бота, Telegram відключено. Дякуємо, що тренувалися з нами!';
export const UNKNOWN_TEXT = '🤔 Не зрозумів. Оберіть дію в меню внизу або надішліть /today.';

// -------------------------------------------------------------- reminders

/** Text of a reminder, or null when there is nothing to remind about for that local date. */
export function reminderText(type, snap, date, marks = []) {
  if (!snap) return null;
  if (type === 'workout') {
    const plan = planFor(snap, date);
    if (!plan || !plan.train || plan.done) return null;
    const lines = [`🏋️ <b>Час тренування!</b>${plan.dayName ? ` Сьогодні за планом: <b>${e(plan.dayName)}</b>` : ''}`];
    if (plan.exercises.length) lines.push('', exerciseLines(plan));
    lines.push('', 'Відкрийте FitTrack і почніть тренування 💪');
    return lines.join('\n');
  }
  if (type === 'supplements') {
    const items = supplementsFor(snap, date, marks);
    const open = (items || []).filter((i) => !i.taken);
    if (!open.length) return null;
    return ['💊 <b>Нагадування про добавки</b>', '', 'Ще не відмічено сьогодні:', suppLines(open), '', 'Прийняли? Натисніть ✅ нижче — відмітка зʼявиться і у FitTrack.'].join('\n');
  }
  if (type === 'sleep') {
    if (sleepLoggedFor(snap, date) !== false) return null; // logged, or the snapshot cannot tell
    return '😴 <b>Не забудьте записати сон</b>\n\nМинулу ніч ще не записано. Натисніть кнопку нижче або надішліть, коли лягли і прокинулися: <code>23:40 7:10</code>';
  }
  if (type === 'weekly') {
    const fresh = snap.today >= addDaysKey(date, -6);
    if (!fresh) return '📊 <b>Тижневий звіт</b>\n\nЦього тижня FitTrack не надсилав даних. Відкрийте застосунок, щоб бот бачив ваш прогрес — і нових рекордів! 💪';
    const w = snap.workouts.week;
    const planned = snap.plan.week.filter((d) => d.train).length;
    const done = snap.plan.week.filter((d) => d.done).length;
    const lines = [
      '📊 <b>Тижневий звіт FitTrack</b>',
      '',
      `🏋️ Тренувань: <b>${w.workouts}</b>${planned ? ` (за планом ${planned}, виконано ${done})` : ''}`,
      `⚖️ Тоннаж: <b>${e(fmtTonnage(w.tonnageKg, snap.units))}</b>`,
      `⏱ Час у залі: <b>${e(fmtDuration(w.minutes))}</b>`,
      snap.sleep.avgMinutes !== null ? `😴 Середній сон: <b>${e(fmtDuration(snap.sleep.avgMinutes))}</b>` : '😴 Сон не записувався',
    ];
    const weekStart = addDaysKey(date, -6);
    const freshPrs = snap.prs.filter((r) => r.date && r.date >= weekStart);
    if (freshPrs.length) {
      lines.push('', '🏆 <b>Рекорди тижня</b>');
      for (const r of freshPrs) lines.push(`• ${e(r.exercise)} — ${e(fmtWeight(r.weightKg, snap.units))} × ${r.reps}`);
    }
    lines.push('', w.workouts ? 'Так тримати — новий тиждень, нові рекорди! 🔥' : 'Новий тиждень — чудовий момент повернутися до тренувань 💪');
    return lines.join('\n') + staleNote(snap, date);
  }
  if (type === 'monthly') {
    const lastDay = addDaysKey(`${date.slice(0, 7)}-01`, -1); // the month that has just ended
    const m = (snap.months || []).find((x) => x.month === lastDay.slice(0, 7));
    if (!m || !m.workouts) return null;
    const [year, no] = m.month.split('-').map(Number);
    const diff = m.workouts - m.prevWorkouts;
    const lines = [
      `🗓 <b>Підсумки: ${MONTHS_NOM[no - 1]} ${year}</b>`,
      '',
      `🏋️ Тренувань: <b>${m.workouts}</b>${m.prevWorkouts ? ` (${diff > 0 ? `на ${diff} більше, ніж` : diff < 0 ? `на ${-diff} менше, ніж` : 'стільки ж, як'} попереднього місяця)` : ''}`,
      `⚖️ Тоннаж: <b>${e(fmtTonnage(m.tonnageKg, snap.units))}</b>`,
      `⏱ Час: <b>${e(fmtDuration(m.minutes))}</b>`,
      `🏆 Вправ із рекордом: <b>${m.records}</b>`,
    ];
    if (m.up.length) lines.push('', '📈 <b>Найбільше виросло</b>', ...m.up.map((u) => `• ${e(u.exercise)}: +${u.pct}%`));
    if (m.flat.length) lines.push('', '⏸ <b>Без зростання</b>', ...m.flat.map((x) => `• ${e(x)}`));
    lines.push('', 'Докладніше: FitTrack → «Аналітика».');
    return lines.join('\n') + (snap.today >= lastDay ? '' : staleNote(snap, date));
  }
  return null;
}

const MONTHS_NOM = ['січень', 'лютий', 'березень', 'квітень', 'травень', 'червень', 'липень', 'серпень', 'вересень', 'жовтень', 'листопад', 'грудень'];
