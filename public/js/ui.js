// FitTrack — ui.js
// Rendering engine. Every function is a pure "state → HTML string" template;
// all dynamic text goes through esc(). Interaction is wired in app.js through
// event delegation on data-action / data-input / data-change attributes, so
// no inline handlers are needed (strict CSP).

import {
  fmtNum, fmtWeight, fmtTonnage, toDisplay, unitLabel, dumbbellHint, weightInMode,
  weightSteps, addMonths, monthSummary, moveTargets, missedWorkout, programReview, replacementsFor, REVIEW_WEEKS, addDays, workoutSortKey, shortenDay, dayMinutes, exerciseShares, backupReminder, exerciseDone, lastPerformance, matchPrevSet, progressionAdvice, workoutStats, weeklyStreak, dayStatus, monthGrid, regionLoad, heatColor, heatLevel,
  usesDbPlates, dumbbellPlates, plateChange, nextGymWeight, openExercises,
  personalRecords, exerciseSeries, calcPlates, parseDateKey, dateKey, round, supersetInfo, fmtClock, gymStepKg,
  weekStrip, monthConsistency, nextPlannedDay, planForDate, fmtPace, fmtCardio, fmtPaceSpeed, cardioSeconds,
  cardioSummary, cardioSessions, fmtDuration, sleepMinutes, sleepSummary, supplementDay, supplementAdherence,
} from './calc.js';
import { POSES, PHOTO_EVERY_DAYS, comparePair } from './photos.js';
import { CARD_STYLES, YEAR_MIN_WORKOUTS } from './share.js';
import { pushState, defaultGoal, factor as pushFactor, liftedLadder, PUSH_GOALS } from './pushups.js';
import { EQUIPMENT, GROUPS, MUSCLES, PARTS, REGIONS, SET_TYPES } from './data.js';
import { renderBody, muscleView, exerciseThumb, exerciseBodies, groupIcon, phaseSVG, plateSVG, dumbbellSVG, exerciseLoad } from './svg-anatomy.js';
import { PLATE_SIZES, DB_PLATE_SIZES, youtubeLink, isValidYoutubeInput } from './schema.js';
import { exerciseMedia, MEDIA_ATTRIBUTION, MEDIA_ATTRIBUTION_URL } from './media.js';
import { NOTIF_TYPES, NOTIF_LABELS } from './bot.js';

// ------------------------------------------------------------- helpers

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };

export function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"'`]/g, (c) => ESC[c]);
}
const esc = escapeHTML;

const MONTHS = ['Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень', 'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень'];
const MONTHS_GEN = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
const MONTHS_SHORT = ['січ.', 'лют.', 'бер.', 'квіт.', 'трав.', 'черв.', 'лип.', 'серп.', 'вер.', 'жовт.', 'лист.', 'груд.'];
const DOW_SHORT = ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const DOW_MON_FIRST = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'];
const DOW_LONG = ['неділя', 'понеділок', 'вівторок', 'середа', 'четвер', 'пʼятниця', 'субота'];

export function fmtDateLong(key) {
  const d = parseDateKey(key);
  return `${d.getDate()} ${MONTHS_GEN[d.getMonth()]} ${d.getFullYear()}`;
}

/** «23 грудня». */
export function fmtDayMonth(key) {
  const d = parseDateKey(key);
  return `${d.getDate()} ${MONTHS_GEN[d.getMonth()]}`;
}

export function fmtDateShort(key) {
  const d = parseDateKey(key);
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
}

export function plural(n, one, few, many) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}

function icon(name) {
  const paths = {
    plus: 'M12 5v14M5 12h14',
    close: 'M6 6l12 12M18 6L6 18',
    up: 'M12 19V5M6 11l6-6 6 6',
    down: 'M12 5v14M6 13l6 6 6-6',
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
    swap: 'M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7',
    copy: 'M9 9h10v10H9zM5 15V5h10',
    help: 'M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 1-1 1.7M12 17h.01',
    plates: 'M3 12h18M6 7v10M9 5v14M15 5v14M18 7v10',
    timer: 'M12 9v4l2.500 1.500M9.500 3h5M12 5.500a7.500 7.500 0 1 0 0 15 7.500 7.500 0 0 0 0-15z',
    flame: 'M12 3.500c.8 3.400 5 5 5 10a5 5 0 0 1-10 0c0-1.900.9-3 1.900-4 .3 1.400.9 2 1.700 2 1.100-1.600.4-5 1.400-8z',
    pencil: 'M4.500 19.500h3.500L19 8.500 15.500 5 4.500 16zM13 7.500l3.500 3.500',
    link: 'M10.500 13.500a3.800 3.800 0 0 0 5.600.3l2.600-2.600a3.800 3.800 0 0 0-5.400-5.400l-1.300 1.300M13.500 10.500a3.800 3.800 0 0 0-5.600-.3l-2.600 2.600a3.800 3.800 0 0 0 5.400 5.400l1.300-1.300',
    star: 'M12 4l2.450 5 5.500.8-4 3.900.95 5.500L12 16.600l-4.900 2.600.95-5.500-4-3.900 5.500-.8z',
    share: 'M12 15V4M8 7.5L12 3.500l4 4M6 11.500H5.500a1.500 1.500 0 0 0-1.500 1.500v6A1.500 1.500 0 0 0 5.500 20.500h13a1.500 1.500 0 0 0 1.500-1.500v-6a1.500 1.500 0 0 0-1.500-1.500H18',
    chevL: 'M15 6l-6 6 6 6',
    chevR: 'M9 6l6 6-6 6',
    gear: 'M10.87 2.47 L13.13 2.47 L13.67 4.79 L15.92 5.72 L17.94 4.46 L19.54 6.06 L18.28 8.08 L19.21 10.33 L21.53 10.87 L21.53 13.13 L19.21 13.67 L18.28 15.92 L19.54 17.94 L17.94 19.54 L15.92 18.28 L13.67 19.21 L13.13 21.53 L10.87 21.53 L10.33 19.21 L8.08 18.28 L6.06 19.54 L4.46 17.94 L5.72 15.92 L4.79 13.67 L2.47 13.13 L2.47 10.87 L4.79 10.33 L5.72 8.08 L4.46 6.06 L6.06 4.46 L8.08 5.72 L10.33 4.79Z M15.2 12a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 0 1 6.4 0z',
  };
  return `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}

function seg(options, current, action, key = '') {
  const keyAttr = key ? ` data-key="${esc(key)}"` : '';
  return `<div class="seg" role="group">${options.map(([value, label]) => `<button type="button" class="${String(value) === String(current) ? 'active' : ''}" data-action="${action}"${keyAttr} data-value="${esc(value)}" aria-pressed="${String(value) === String(current)}">${esc(label)}</button>`).join('')}</div>`;
}

function setTypeLabel(set, workingIndex) {
  return set.type === 'N' ? String(workingIndex) : set.type;
}

function fmtSetValue(set, ex, units) {
  if (ex && ex.measure === 'cardio') {
    const pace = fmtPace(cardioSeconds(set) / 60, set.dist);
    const extra = Number(set.level) > 0 ? `<span class="unit"> · ${ex.cardioExtra === 'incline' ? `нахил ${esc(fmtNum(set.level, 1))}%` : `рівень ${esc(fmtNum(set.level, 1))}`}</span>` : '';
    return `${Math.round(cardioSeconds(set) / 60)}<span class="unit"> хв</span>${Number(set.dist) > 0 ? ` · ${fmtNum(set.dist, 2)}<span class="unit"> км</span>` : ''}${pace ? `<span class="unit"> · ${pace}</span>` : ''}${extra}`;
  }
  if (ex && ex.measure === 'time') {
    const w = Number(set.weight) > 0 ? `${fmtNum(toDisplay(set.weight, units), 1)}<span class="unit"> ${unitLabel(units)}</span> · ` : '';
    return `${w}${set.reps || 0}<span class="unit"> с</span>`;
  }
  if (ex && ex.equipment === 'bodyweight') {
    const w = Number(set.weight) > 0 ? `+${fmtNum(toDisplay(set.weight, units), 1)}<span class="unit"> ${unitLabel(units)}</span>` : '<span class="unit">вага тіла</span>';
    return `${w} × ${set.reps || 0}`;
  }
  return `${fmtNum(toDisplay(set.weight || 0, units), 1)}<span class="unit"> ${unitLabel(units)}</span> × ${set.reps || 0}`;
}

function prevText(prevSet, ex, ctx) {
  if (!prevSet) return '';
  const units = ctx.settings.units;
  const mode = ctx.settings.dumbbellInputMode;
  const w = weightInMode(prevSet, ex && ex.dumbbellMode === 'pair' ? mode : prevSet.inputMode);
  if (ex && ex.measure === 'cardio') return fmtCardio(prevSet);
  if (ex && ex.measure === 'time') return `${w > 0 ? `${fmtWeight(w, units)} · ` : ''}${prevSet.reps} с`;
  if (ex && ex.equipment === 'bodyweight' && !(w > 0)) return `${prevSet.reps} повт.`;
  return `${fmtWeight(w, units)} × ${prevSet.reps}`;
}

/** Compact previous result for the set row, e.g. «16×10», «45 с», «12 повт.». */
function prevCompact(prevSet, ex, ctx) {
  const units = ctx.settings.units;
  const mode = ctx.settings.dumbbellInputMode;
  const w = weightInMode(prevSet, ex && ex.dumbbellMode === 'pair' ? mode : prevSet.inputMode);
  const wTxt = w > 0 ? fmtNum(toDisplay(w, units), 2) : '';
  if (ex && ex.measure === 'cardio') return fmtCardio(prevSet);
  if (ex && ex.measure === 'time') return `${wTxt ? `${wTxt}×` : ''}${prevSet.reps} с`;
  if (!wTxt) return `${prevSet.reps} повт.`;
  return `${wTxt}×${prevSet.reps}`;
}

/** Library / picker thumbnail: illustrated still from the exercise library, our body map as fallback. */
function thumbVisual(ex) {
  const media = exerciseMedia(ex.id);
  if (!media) return exerciseThumb(ex);
  return `<span class="media-thumb"><img class="thumb-img" src="${esc(media.jpg)}" alt="" width="180" height="180" loading="lazy" decoding="async" data-media-fallback><span class="media-fallback" data-thumb="${esc(ex.id)}" hidden></span></span>`;
}

/** The drawn figure for a picture that did not load; put in only then, it is ten times heavier than the tile. */
export const fallbackThumb = (ex) => (ex ? exerciseThumb(ex) : '');

function equipmentNote(ex) {
  const parts = [EQUIPMENT[ex.equipment] || ''];
  if (ex.equipment === 'dumbbells') parts.push(ex.dumbbellMode === 'pair' ? 'дві гантелі' : 'одна гантель');
  if (ex.perSide) parts.push('на кожну сторону');
  if (ex.measure === 'time') parts.push('на час');
  if (ex.measure === 'cardio') parts.push('час і дистанція');
  return parts.filter(Boolean).join(' · ');
}

// ============================================================ WORKOUT

export function nextProgramDay(program, workouts) {
  if (!program || !program.days.length) return null;
  const last = workouts.find((w) => w.programId === program.id && w.dayId);
  if (!last) return program.days[0];
  const idx = program.days.findIndex((d) => d.id === last.dayId);
  return program.days[(idx + 1) % program.days.length] || program.days[0];
}

export function renderWorkout(ctx) {
  return ctx.draft && ctx.workoutScreen !== 'home' ? renderActiveWorkout(ctx) : renderHome(ctx);
}

function activeProgram(ctx) {
  return ctx.programs.find((p) => p.id === ctx.settings.activeProgramId) || ctx.programs[0] || null;
}

function capitalize(text) {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

/** «Вівторок, 1 грудня» */
export function fmtDayTitle(key) {
  const d = parseDateKey(key);
  return `${capitalize(DOW_LONG[d.getDay()])}, ${d.getDate()} ${MONTHS_GEN[d.getMonth()]}`;
}

/** «суботу, 26 грудня» — after «на». */
export function fmtDayTo(key) {
  return `${['неділю', 'понеділок', 'вівторок', 'середу', 'четвер', 'пʼятницю', 'суботу'][parseDateKey(key).getDay()]}, ${fmtDayMonth(key)}`;
}

/** «Програма: День A: груди» → day name as the title, program name as the subtitle. */
export function workoutTitle(w, programs) {
  const p = w.programId ? (programs || []).find((x) => x.id === w.programId) : null;
  const prefix = p ? `${p.name}: ` : '';
  if (p && w.name.startsWith(prefix) && w.name.length > prefix.length) return { title: w.name.slice(prefix.length), program: p.name };
  return { title: w.name, program: '' };
}

function relativeDay(key, today) {
  if (key === today) return 'сьогодні';
  const diff = Math.round((parseDateKey(key) - parseDateKey(today)) / 86400000);
  if (diff === 1) return 'завтра';
  const d = parseDateKey(key);
  return `${DOW_SHORT[d.getDay()]}, ${d.getDate()} ${MONTHS_GEN[d.getMonth()]}`;
}

function daySets(day) {
  return day ? day.exercises.reduce((n, x) => n + (Number(x.sets) || 0), 0) : 0;
}

/** Home screen: «time to make a backup» (not shown when everything is already saved). */
function renderBackupCard(ctx) {
  const cloud = ctx.tg && ctx.tg.cloud;
  if (cloud && cloud.offer) {
    return `<section class="card stack backup-card" aria-label="Копія на сервері">
      <h2>Знайдено вашу копію</h2>
      <p class="muted small">На сервері є ${cloud.offer.workouts} ${plural(cloud.offer.workouts, 'тренування', 'тренування', 'тренувань')}, збережено ${esc(fmtSyncTime(cloud.offer.savedAt))}. Відновити на цьому пристрої?</p>
      <div class="row"><button type="button" class="btn btn-primary grow" data-action="cloud-restore" data-date="${esc(cloud.offer.date)}">Відновити</button><button type="button" class="btn grow" data-action="cloud-skip">Не потрібно</button></div>
    </section>`;
  }
  // A backup on the server counts as well as an exported file.
  const saved = [ctx.lastExport, cloud && cloud.savedAt].filter(Boolean).sort().pop() || null;
  const r = backupReminder(saved, ctx.workouts, ctx.today, ctx.backupSnooze);
  if (!r) return '';
  const when = r.never ? 'Резервної копії ще не було.' : `Остання копія — ${r.days} ${plural(r.days, 'день', 'дні', 'днів')} тому.`;
  return `<section class="card stack backup-card" aria-label="Резервна копія">
      <h2>Збережіть резервну копію</h2>
      <p class="muted small">${when} Не збережено: ${r.workouts} ${plural(r.workouts, 'тренування', 'тренування', 'тренувань')}. Дані є лише на цьому пристрої, тож збережіть файл у «Файли», хмару або надішліть собі.</p>
      <div class="row"><button type="button" class="btn btn-primary grow" data-action="export">Зберегти копію</button><button type="button" class="btn grow" data-action="backup-later">Пізніше</button></div>
    </section>`;
}

/** Effective sets per muscle region for a list of { exerciseId, sets }. */
function plannedLoad(list, getEx) {
  const out = {};
  for (const x of list) {
    const ex = getEx(x.exerciseId);
    if (!ex || ex.measure === 'cardio') continue;
    for (const [region, share] of Object.entries(exerciseShares(ex))) out[region] = (out[region] || 0) + share * x.sets;
  }
  return out;
}

/** Muscle group a day is named after («Спина й руки» → back), or null. */
function namedGroup(title) {
  return Object.values(GROUPS).find((g) => title.toLowerCase().startsWith(g.name.toLowerCase())) || null;
}

/** The body with the muscles of a workout: front and back; the less telling view is marked «side». */
function heroFigure(load, title) {
  const entries = Object.entries(load);
  const max = Math.max(0, ...entries.map(([, v]) => v));
  const fills = {};
  const views = { front: 0, back: 0 };
  for (const [m, v] of entries) {
    if (!(v > 0)) continue;
    fills[m] = v >= max * 0.6 ? 'var(--m3)' : v >= max * 0.3 ? 'var(--m2)' : 'var(--m1)';
    views[muscleView(m)] += v;
  }
  const named = namedGroup(title);
  const back = named ? muscleView(named.muscles[0]) === 'back' : views.back > views.front;
  return `<div class="hm-fig" aria-hidden="true">${renderBody({ view: 'front', fills, cls: back ? 'side' : '' })}${renderBody({ view: 'back', fills, cls: back ? '' : 'side' })}</div>`;
}

/** «Плечі 9, Ноги 3 …»: working sets per muscle group, the one in the title and the biggest first. */
function groupSets(list, getEx, title) {
  const out = new Map();
  for (const x of list) {
    const ex = getEx(x.exerciseId);
    const g = ex && GROUPS[ex.group];
    if (g) out.set(g.name, (out.get(g.name) || 0) + x.sets);
  }
  const named = namedGroup(title);
  const rank = ([name, n]) => (named && named.name === name ? 1000 : 0) + n;
  return [...out].sort((p, q) => rank(q) - rank(p)).slice(0, 6);
}

/** «День B: акцент плечі» → { lead: 'день B', title: 'Плечі' }. */
export function heroTitle(name) {
  const [lead, ...rest] = String(name).split(': ');
  const focus = rest.join(': ').replace(/^акцент (на )?/i, '');
  if (!focus) return { lead: '', title: lead };
  return { lead: lead.replace(/^День/, 'день'), title: focus[0].toUpperCase() + focus.slice(1) };
}

function renderHome(ctx) {
  const { settings, workouts, today, getEx } = ctx;
  const program = activeProgram(ctx);
  const streak = weeklyStreak(workouts, settings.schedule, today);
  const strip = weekStrip(workouts, settings, program, today);
  const consistency = monthConsistency(workouts, settings, program, today);

  const days = strip.map((d) => {
    const label = d.status === 'done'
      ? (d.plan.day ? d.plan.day.name : 'Тренування')
      : d.plan.train ? (d.plan.day ? d.plan.day.name : 'Тренування') : 'Відпочинок';
    const stateText = { done: 'виконано', rest: 'відпочинок', planned: 'заплановано', missed: 'пропущено' }[d.status];
    return `<button type="button" class="hm-day ${d.status}${d.isToday ? ' today' : ''}" data-action="day-plan" data-date="${d.key}" aria-label="${esc(fmtDayTitle(d.key))}: ${esc(label)}, ${stateText}"><span>${esc(DOW_SHORT[parseDateKey(d.key).getDay()])}</span><b>${d.status === 'done' ? '✓' : Number(d.key.slice(8))}</b></button>`;
  }).join('');

  // The hero: the running workout, the next planned day, or a free workout.
  const meta = (rows) => `<dl class="hm-meta">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  const of = (n, all) => `${n}<i>/${all}</i>`;
  const groups = (list, title) => `<ul class="hm-groups">${groupSets(list, getEx, title).map(([name, n], i) => `<li${i ? '' : ' class="on"'}><span>${esc(name)}</span><b>${n}</b></li>`).join('')}</ul>`;
  const next = ctx.draft ? null : nextPlannedDay(workouts, settings, program, today);
  let hero;
  if (ctx.draft) {
    const list = ctx.draft.exercises.map((e) => ({ exerciseId: e.exerciseId, sets: e.sets.filter((x) => x.type !== 'W').length }));
    const total = ctx.draft.exercises.reduce((n, e) => n + e.sets.length, 0);
    const done = ctx.draft.exercises.reduce((n, e) => n + e.sets.filter((x) => x.completed).length, 0);
    const t = heroTitle(workoutTitle(ctx.draft, ctx.programs).title);
    hero = {
      when: `${ctx.draft.edit ? 'Незбережене виправлення' : 'Йде тренування'}${t.lead ? `, ${t.lead}` : ''}`, title: t.title, body: groups(list, t.title), load: plannedLoad(list, getEx),
      meta: meta([['Вправи', of(ctx.draft.exercises.filter(exerciseDone).length, ctx.draft.exercises.length)], ['Підходи', of(done, total)]]),
      pct: total ? done / total : 0,
      buttons: '<button type="button" class="hm-start" data-action="open-active">Продовжити</button>',
    };
  } else if (next && next.day && program && next.day.exercises.length) {
    const { day } = next;
    const when = relativeDay(next.key, today);
    const t = heroTitle(day.name);
    const ids = `data-program="${esc(program.id)}" data-day="${esc(day.id)}"`;
    hero = {
      when: `${when[0].toUpperCase()}${when.slice(1)}${t.lead ? `, ${t.lead}` : ''}`, title: t.title, body: groups(day.exercises, t.title), load: plannedLoad(day.exercises, getEx),
      meta: meta([['Вправи', day.exercises.length], ['Підходи', daySets(day)], ['Хвилини', dayMinutes(day.exercises, getEx, settings)]]),
      buttons: `<button type="button" class="hm-start" data-action="start-day" ${ids}>Почати</button><button type="button" class="hm-alt" data-action="short-open" ${ids}>Мало часу</button>`,
      link: `<button type="button" class="hm-link" data-action="move-open" data-date="${next.key}">Перенести на інший день</button>`,
    };
  } else {
    const week = regionLoad(workouts, getEx, today, 7);
    hero = {
      when: 'Наступне тренування', title: 'Вільне тренування', free: true, meta: '',
      body: '<p class="hm-note">Додавайте вправи під час тренування. На тілі видно, що ви тренували за останні 7 днів.</p>',
      load: Object.fromEntries(Object.entries(week).map(([m, l]) => [m, l.sets])),
      buttons: '<button type="button" class="hm-start" data-action="start-empty">Почати</button>',
    };
  }
  const word = Math.max(...hero.title.split(/\s+/).map((x) => x.length)); // the longest word must fit beside the figure
  const size = hero.title.length > 18 || word > 9 ? ' long' : hero.title.length > 9 || word > 7 ? ' mid' : '';
  const pctWidth = Math.round((hero.pct || 0) * 20) * 5; // 0, 5 … 100 → CSS class, no inline styles (CSP)

  const body = ctx.measurements.find((m) => m.bodyweight != null);
  const last = workouts[0];
  const programDays = program ? program.days.map((day) => `
      <button type="button" class="day-btn" data-action="start-day" data-program="${esc(program.id)}" data-day="${esc(day.id)}">
        <span><strong>${esc(day.name)}</strong>
        <span class="muted small">${day.exercises.length} ${plural(day.exercises.length, 'вправа', 'вправи', 'вправ')}, ${daySets(day)} ${plural(daySets(day), 'підхід', 'підходи', 'підходів')}</span></span>
        <span class="accent">${icon('chevR')}</span>
      </button>`).join('') : '';

  return `
    <div class="hm-bar"><p>${esc(fmtDayTitle(today))}</p>
      <button type="button" class="hm-gear" data-action="settings-open" aria-label="Налаштування">${icon('gear')}</button></div>
    <section class="hm-hero${hero.free ? ' free' : ''}" aria-label="${esc(hero.when)}">
      <div class="hm-copy"><p class="hm-when">${esc(hero.when)}</p><h1 class="hm-title${size}">${esc(hero.title)}</h1>${hero.body}</div>
      ${heroFigure(hero.load, hero.title)}
      ${hero.meta}
      ${hero.pct === undefined ? '' : `<div class="hm-bar2"><i class="hero-fill w${pctWidth}"></i></div>`}
      <div class="hm-go">${hero.buttons}</div>${hero.link || ''}
    </section>
    ${renderMissedCard(ctx, program)}
    ${renderPushCard(ctx)}
    <section class="hm-week" aria-label="Тиждень">${days}</section>
    <section class="hm-stats" aria-label="Стабільність">
      <div><b>${streak.streak}<i>тиж.</i></b><span>без пропусків</span></div>
      <div><b>${consistency.pct === null ? '—' : `${consistency.pct}<i>%</i>`}</b><span>${consistency.pct === null || !consistency.planned ? 'за місяць' : `за місяць, ${consistency.done} з ${consistency.planned}`}</span></div>
      ${body ? `<div><b>${esc(fmtNum(body.bodyweight, 1))}<i>кг</i></b><span>вага тіла</span></div>` : `<div><b>${workouts.length}</b><span>${plural(workouts.length, 'тренування', 'тренування', 'тренувань')} усього</span></div>`}
    </section>
    ${renderBackupCard(ctx)}
    ${renderReviewCard(ctx, program)}
    ${renderYearCard(ctx)}
    ${renderMonthCard(ctx)}
    ${renderTodayCard(ctx)}
    <details class="card fold" data-fold="start-other"${ctx.folds && ctx.folds.has('start-other') ? ' open' : ''}>
      <summary><span class="fold-name">Інше тренування</span><span class="fold-sum">${program ? esc(program.name) : ''}</span></summary>
      <div class="fold-body stack">
        ${programDays}
        <button type="button" class="btn btn-block" data-action="start-empty">${icon('plus')} Порожнє тренування</button>
        ${last ? `<button type="button" class="btn btn-block" data-action="repeat-workout" data-id="${esc(last.id)}">Повторити: ${esc(workoutTitle(last, ctx.programs).title)} (${esc(fmtDateShort(last.date))})</button>` : ''}
        <button type="button" class="btn btn-block btn-ghost" data-action="tab" data-tab="library" data-sub="programs">Змінити програму</button>
      </div>
    </details>`;
}

/** Home: the workout planned for one of the last days that was not done. */
function renderMissedCard(ctx, program) {
  if (ctx.draft) return '';
  const missed = missedWorkout(ctx.workouts, ctx.settings, program, ctx.today);
  if (!missed || missed.key === ctx.missedSkip) return '';
  const t = heroTitle(missed.day.name);
  return `<section class="card stack" aria-label="Пропущене тренування"><h2>Пропущено: ${esc(t.title)}</h2>
      <p class="muted small">${esc(fmtDayTitle(missed.key))}${t.lead ? `, ${esc(t.lead)}` : ''}. Його можна зробити іншого дня.</p>
      <div class="row"><button type="button" class="btn btn-primary grow" data-action="move-open" data-date="${missed.key}">Перенести</button><button type="button" class="btn grow" data-action="missed-skip" data-date="${missed.key}">Пропустити</button></div></section>`;
}

/** Bottom sheet: which day the workout goes to and what else moves because of it. */
export function modalMove(ctx, move) {
  const program = activeProgram(ctx);
  const { day } = planForDate(move.from, ctx.settings, program);
  const list = moveTargets(move.from, ctx.settings, program, ctx.workouts, ctx.today);
  if (!day || !list.length) return modalShell('Перенести тренування', '<p class="muted">Немає дня, на який можна перенести.</p>');
  const short = (d) => { const t = heroTitle(d.name); return t.lead ? capitalize(t.lead) : t.title; };
  const options = list.map((o) => {
    const on = move.to === o.key;
    const hint = o.free ? 'Вільний день' : `${o.moved.map((m) => `${short(m.day)} перейде на ${fmtDayTo(m.key)}`).join(', ')}`;
    const name = o.key === ctx.today ? 'Сьогодні' : fmtDayTitle(o.key);
    return `<button type="button" class="menu-item plan-opt${on ? ' selected' : ''}" data-action="move-choice" data-value="${o.key}" aria-pressed="${on}">
      <span class="menu-ic" aria-hidden="true">${on ? '●' : '○'}</span><span>${esc(name)}<small>${esc(hint)}</small></span></button>`;
  }).join('');
  return modalShell('Перенести тренування', `
    <p class="small"><b>${esc(day.name)}</b><br><span class="muted">${esc(fmtDayTitle(move.from))}</span></p>
    <div class="menu-list">${options}</div>
    <p class="muted small">Зміна разова: розклад на інші тижні не зміниться.</p>`,
  `<button type="button" class="btn" data-action="modal-close">Скасувати</button><button type="button" class="btn btn-primary" data-action="move-save"${move.to ? '' : ' disabled'}>Перенести</button>`);
}

// ------------------------------------------------------- program review

/** Home: eight weeks of the program have passed. */
function renderReviewCard(ctx, program) {
  if (ctx.draft || (ctx.reviewSnooze && ctx.today < ctx.reviewSnooze)) return '';
  const r = programReview(ctx.workouts, program, ctx.settings, ctx.getEx, ctx.today);
  if (!r || !r.due) return '';
  const up = r.items.filter((i) => i.state === 'up').length;
  const flat = r.items.filter((i) => i.state === 'flat').length;
  return `<section class="card stack" aria-label="Огляд програми"><h2>Програмі ${r.weeks} ${plural(r.weeks, 'тиждень', 'тижні', 'тижнів')}</h2>
      <p class="muted small">Зростає ${up} ${plural(up, 'вправа', 'вправи', 'вправ')}${flat ? `, стоїть ${flat}. Можна замінити лише ті, що стоять.` : '. Міняти нічого не треба.'}</p>
      <div class="row"><button type="button" class="btn btn-primary grow" data-action="review-open">Подивитися</button><button type="button" class="btn grow" data-action="review-later">Пізніше</button></div></section>`;
}

/** What to offer for every exercise that stands still: { exerciseId: [replacement, …] }, first choices never repeat. */
export function reviewOffers(ctx) {
  const program = activeProgram(ctx);
  const r = programReview(ctx.workouts, program, ctx.settings, ctx.getEx, ctx.today);
  const offers = {};
  const taken = new Set();
  for (const i of r ? r.items.filter((x) => x.state === 'flat') : []) {
    const list = replacementsFor(i.exerciseId, program, ctx.getEx, ctx.allExercises, 6).filter((e) => !taken.has(e.id)).slice(0, 3);
    if (list.length) taken.add(list[0].id);
    offers[i.exerciseId] = list;
  }
  return offers;
}

/** «Огляд програми»: what grew, what stands still; after eight weeks — replacements for the latter. */
export function modalReview(ctx, review) {
  const program = activeProgram(ctx);
  const r = programReview(ctx.workouts, program, ctx.settings, ctx.getEx, ctx.today);
  if (!r) return modalShell('Огляд програми', '<p class="muted">Огляд з’явиться після першого тренування за цією програмою.</p>');
  const units = ctx.settings.units;
  const name = (id) => (ctx.getEx(id) || { name: id }).name;
  const by = (state) => r.items.filter((i) => i.state === state);
  const change = (i) => `${fmtSetValue(i.from, ctx.getEx(i.exerciseId), units)} → ${fmtSetValue(i.to, ctx.getEx(i.exerciseId), units)}`;
  const row = (i) => `<li><span>${esc(name(i.exerciseId))}<small>${change(i)}</small></span><b${i.state === 'up' ? '' : ' class="muted"'}>${i.pct > 0 ? '+' : i.pct < 0 ? '−' : ''}${Math.abs(i.pct)}%</b></li>`;
  const [up, flat, few] = [by('up'), by('flat'), by('few')];
  const flatRows = flat.map((i) => {
    const offers = r.due ? review.offers[i.exerciseId] || [] : [];
    const pick = offers.length ? `<select class="input" data-change="review-swap" data-ex="${esc(i.exerciseId)}" aria-label="Заміна: ${esc(name(i.exerciseId))}"><option value="">Залишити</option>${offers.map((e) => `<option value="${esc(e.id)}"${review.swaps[i.exerciseId] === e.id ? ' selected' : ''}>${esc(e.name)}</option>`).join('')}</select>` : '';
    return pick ? `<div class="review-item"><ul class="mo-list">${row(i)}</ul>${pick}</div>` : `<ul class="mo-list">${row(i)}</ul>`;
  }).join('');
  const judged = up.length + flat.length;
  const many = flat.length > 2 && flat.length > judged / 2;
  const swaps = Object.values(review.swaps).filter(Boolean).length;
  const body = `
    <p class="muted small">${esc(program.name)}. З ${esc(fmtDateLong(r.since))}, ${r.weeks ? `${r.weeks} ${plural(r.weeks, 'повний тиждень', 'повні тижні', 'повних тижнів')}` : 'перший тиждень'}.</p>
    ${r.due ? '' : `<p class="small">${r.left ? `Міняти вправи ще рано: дайте програмі ${REVIEW_WEEKS} тижнів, залишилося ${r.left}.` : 'Замало тренувань, щоб судити. Потрібно хоча б 4 на вправу.'}</p>`}
    ${many ? '<p class="small">Стоїть більшість вправ. Тоді причина частіше не у вправах, а у відпочинку, сні чи їжі, тож почніть із них.</p>' : ''}
    ${up.length ? `<div><h3>Зростає</h3><ul class="mo-list">${up.map(row).join('')}</ul></div>` : ''}
    ${flat.length ? `<div><h3>Стоїть</h3>${flatRows}</div>` : ''}
    ${few.length ? `<div><h3>Ще рано судити</h3><p class="muted small">${esc(few.map((i) => name(i.exerciseId)).join(', '))}</p></div>` : ''}
    ${r.due && flat.length ? '<p class="muted small">Підходи й повтори залишаться тими самими. Історія старих вправ збережеться.</p>' : ''}`;
  const foot = r.due
    ? `<button type="button" class="btn" data-action="review-keep">Нічого не міняти</button><button type="button" class="btn btn-primary" data-action="review-apply"${swaps ? '' : ' disabled'}>${swaps ? `Замінити ${swaps}` : 'Замінити'}</button>`
    : '<button type="button" class="btn btn-primary" data-action="modal-close">Зрозуміло</button>';
  return modalShell('Огляд програми', body, foot);
}

export const SHORT_MINUTES = Object.freeze([30, 40]);

/** «Мало часу»: the day fitted into 30 or 40 minutes, shown before the start. */
export function modalShort(ctx, { programId, dayId, minutes }) {
  const program = ctx.programs.find((p) => p.id === programId);
  const day = program && program.days.find((d) => d.id === dayId);
  if (!day) return modalShell('Мало часу', '<p class="muted">День не знайдено.</p>');
  const plan = shortenDay(day.exercises, minutes, ctx.getEx, ctx.settings);
  const name = (id) => (ctx.getEx(id) || { name: id }).name;
  const fits = plan.full <= minutes;
  const rows = plan.list.map((x) => {
    const range = x.repsMin === x.repsMax ? x.repsMax : `${x.repsMin}–${x.repsMax}`;
    return `<li><span>${esc(name(x.exerciseId))}</span><b>${x.sets} × ${range}</b></li>`;
  }).join('');
  const body = `
    ${seg(SHORT_MINUTES.map((m) => [m, `${m} хвилин`]), minutes, 'short-min')}
    <p class="small"><b>${esc(day.name)}</b><br><span class="muted">${fits ? `Увесь день і так займає близько ${plan.full} хв.` : `Близько ${plan.minutes} хв замість ${plan.full}. Головні вправи залишаються.`}</span></p>
    <ul class="short-list">${rows}</ul>
    ${plan.removed.length ? `<p class="muted small">Цього разу без: ${esc(plan.removed.map(name).join(', '))}.</p>` : ''}`;
  return modalShell('Мало часу', body, `<button type="button" class="btn btn-primary btn-block btn-lg" data-action="short-start" data-program="${esc(programId)}" data-day="${esc(dayId)}" data-minutes="${minutes}">Почати на ${minutes} хв</button>`);
}

// ------------------------------------------------------- progress photos

const poseName = (id) => (POSES.find((p) => p[0] === id) || [])[1] || '';

/** Body weight closest to the photo's date (within 10 days), «72,5 кг» or ''. */
function weightNear(ctx, date) {
  const at = parseDateKey(date);
  let best = null;
  for (const m of ctx.measurements) {
    if (m.bodyweight == null) continue;
    const gap = Math.abs(parseDateKey(m.date) - at) / 86400000;
    if (gap <= 10 && (!best || gap < best.gap)) best = { gap, w: m.bodyweight };
  }
  return best ? `${fmtNum(best.w, 1)} кг` : '';
}

export function renderPhotos(ctx) {
  const ph = ctx.photos || {};
  const list = ph.list;
  const add = `<button type="button" class="btn ${list && list.length ? '' : 'btn-primary '}btn-block" data-action="photo-add">${icon('plus')} Додати фото</button>`;
  if (ph.error) return `<div class="card stack" id="photos"><h2>Фото прогресу</h2><p class="muted small">${esc(ph.error)}</p></div>`;
  if (!list) return '<div class="card stack" id="photos"><h2>Фото прогресу</h2><p class="muted small">Завантажуємо…</p></div>';
  if (!list.length) {
    return `<div class="card stack" id="photos"><h2>Фото прогресу</h2>
      <p class="muted small">Робіть фото раз на 3 тижні при тому самому світлі й у тій самій позі, і тут буде видно «було — стало».</p>
      ${add}<button type="button" class="btn btn-block" data-action="photos-import">Відновити фото з файлу</button>
      <p class="muted tiny">Фото зберігаються лише на цьому пристрої: їх немає ні на сервері, ні в копіях тренувань.</p></div>`;
  }
  const pose = list.some((p) => p.pose === ph.pose) ? ph.pose : list[0].pose;
  const pair = comparePair(list, pose, ph.before, ph.after);
  const side = (p, label, which) => {
    if (!p) return `<div class="ph-empty"><span>Наступне фото з’явиться тут</span></div>`;
    const options = pair.list.map((x) => `<option value="${esc(x.id)}"${x.id === p.id ? ' selected' : ''}>${esc(fmtDateShort(x.date))} ${x.date.slice(0, 4)}</option>`).join('');
    const kg = weightNear(ctx, p.date);
    return `<div class="ph-side"><button type="button" class="ph-shot" data-action="photo-open" data-id="${esc(p.id)}" aria-label="${label}, ${esc(fmtDateLong(p.date))}. Відкрити"><img src="${esc(p.url)}" alt="" width="${p.w}" height="${p.h}"></button>
      <div class="ph-cap"><b>${label}</b>${kg ? `<span>${esc(kg)}</span>` : ''}</div>
      <select class="input" data-change="photo-${which}" aria-label="${label}: дата">${options}</select></div>`;
  };
  const gap = pair.after ? Math.round((parseDateKey(pair.after.date) - parseDateKey(pair.before.date)) / 86400000) : 0;
  const since = Math.round((parseDateKey(ctx.today) - parseDateKey(list[0].date)) / 86400000);
  const left = PHOTO_EVERY_DAYS - since;
  const unsaved = list.filter((p) => !ctx.photosExport || !(p.createdAt <= ctx.photosExport)).length;
  const poses = POSES.filter(([id]) => list.some((p) => p.pose === id));
  const strip = list.map((p) => `<button type="button" class="ph-thumb" data-action="photo-open" data-id="${esc(p.id)}" aria-label="${esc(poseName(p.pose))}, ${esc(fmtDateLong(p.date))}"><img src="${esc(p.url)}" alt="" loading="lazy"><span>${esc(fmtDateShort(p.date))}</span></button>`).join('');
  return `<div class="card stack" id="photos">
      <div class="row-between"><h2>Фото прогресу</h2><span class="muted small">${gap > 0 ? `${gap} ${plural(gap, 'день', 'дні', 'днів')} різниці` : ''}</span></div>
      ${poses.length > 1 ? seg(poses, pose, 'photo-pose') : ''}
      <div class="ph-pair">${side(pair.before, 'Було', 'before')}${side(pair.after, 'Стало', 'after')}</div>
      ${list.length > 2 ? `<div class="ph-strip">${strip}</div>` : ''}
      ${add}
      <p class="muted tiny">${left > 0 ? `Наступне фото — через ${left} ${plural(left, 'день', 'дні', 'днів')}.` : 'Час зробити нове фото.'}</p>
      <div class="ph-copy">
        <p class="small">${unsaved ? `<b>${unsaved === list.length ? 'Копії фото ще немає' : `${unsaved} фото ще не в копії`}.</b> ` : `Остання копія фото: ${esc(fmtDayMonth(dateKey(new Date(ctx.photosExport))))}. `}<span class="muted">Фото є лише на цьому пристрої, на сервер вони не потрапляють.</span></p>
        <div class="row"><button type="button" class="btn grow" data-action="photos-file">Зберегти копію</button><button type="button" class="btn grow" data-action="photos-import">Відновити</button></div>
      </div>
    </div>`;
}

export function modalPhotoAdd(ctx, form) {
  return modalShell('Нове фото', `
    <img class="ph-preview" src="${esc(form.url)}" alt="Обране фото">
    <div class="field"><span>Ракурс</span>${seg(POSES, form.pose, 'photo-form-pose')}</div>
    <label class="field"><span>Дата</span><input class="input" type="date" data-change="photo-date" value="${esc(form.date)}" max="${esc(ctx.today)}"></label>`,
  '<button type="button" class="btn" data-action="modal-close">Скасувати</button><button type="button" class="btn btn-primary" data-action="photo-save">Зберегти</button>');
}

export function modalPhoto(ctx, p) {
  const kg = weightNear(ctx, p.date);
  return modalShell(`${poseName(p.pose)} · ${fmtDateLong(p.date)}`, `<img class="ph-full" src="${esc(p.url)}" alt="Фото прогресу">${kg ? `<p class="muted small">Вага тіла: ${esc(kg)}</p>` : ''}`,
    `<a class="btn" href="${esc(p.url)}" download="fittrack-${esc(p.date)}-${esc(p.pose)}.jpg">Зберегти у файл</a><button type="button" class="btn btn-danger" data-action="photo-del" data-id="${esc(p.id)}">Видалити</button>`);
}

/** A planned workout can be moved when it is not done and not older than a week. */
function canMove(ctx, key, plan) {
  return Boolean(plan.train && plan.day && key >= addDays(ctx.today, -6) && !ctx.workouts.some((w) => w.date === key));
}

/** Bottom sheet: change what is planned for a day — once or for that weekday. */
export function modalDayPlan(ctx, edit) {
  const program = activeProgram(ctx);
  const key = edit.date;
  const plan = planForDate(key, ctx.settings, program);
  const workout = ctx.workouts.find((w) => w.date === key);
  const dowName = DOW_LONG[parseDateKey(key).getDay()];
  const everyLabel = { 'понеділок': 'Кожен понеділок', 'вівторок': 'Кожен вівторок', 'середа': 'Кожну середу', 'четвер': 'Кожен четвер', 'пʼятниця': 'Кожну пʼятницю', 'субота': 'Кожну суботу', 'неділя': 'Кожну неділю' }[dowName] || 'Щотижня';
  const option = (value, title, hint) => `<button type="button" class="menu-item plan-opt${edit.choice === value ? ' selected' : ''}" data-action="plan-choice" data-value="${esc(value)}" aria-pressed="${edit.choice === value}">
      <span class="menu-ic" aria-hidden="true">${edit.choice === value ? '●' : '○'}</span><span>${esc(title)}${hint ? `<small>${esc(hint)}</small>` : ''}</span></button>`;
  const options = (program ? program.days.map((d) => option(d.id, d.name, `${program.name} · ${daySets(d)} ${plural(daySets(d), 'підхід', 'підходи', 'підходів')}`)) : []).join('')
    + option('rest', 'Відпочинок', 'Без тренування');
  const body = `
    <p class="muted small">Зараз: <b>${plan.train ? esc(plan.day ? plan.day.name : 'Тренування') : 'Відпочинок'}</b>${plan.source === 'override' ? ' (разова зміна)' : ''}</p>
    ${workout ? `<p class="small ok">✓ Виконано: ${esc(workout.name)}</p>` : ''}
    ${canMove(ctx, key, plan) ? `<button type="button" class="btn btn-block" data-action="move-open" data-date="${key}">Перенести на інший день</button>` : ''}
    <div class="menu-list">${options}</div>
    <div class="field"><span>Застосувати</span>${seg([['once', 'Лише цей день'], ['always', everyLabel]], edit.scope, 'plan-scope')}</div>`;
  const foot = `
    ${plan.source === 'override' ? '<button type="button" class="btn" data-action="plan-reset">Скинути зміну</button>' : ''}
    <button type="button" class="btn btn-primary" data-action="plan-save">Зберегти</button>`;
  return modalShell(fmtDayTitle(key), body, foot);
}

/** A past workout being corrected: no clock, no rest timer, no advice — only the record itself. */
function renderEditWorkout(ctx, stats, letters) {
  const { draft, today } = ctx;
  const key = workoutSortKey(draft);
  // «Last time» must mean the workout before this one, not the newest one.
  const past = { ...ctx, workouts: ctx.workouts.filter((w) => workoutSortKey(w) < key) };
  const cards = draft.exercises.map((we) => renderExerciseCard(past, we, letters)).join('');
  return `
    <div class="wk-topbar"><button type="button" class="back-btn" data-action="edit-cancel">${icon('chevL')} Скасувати зміни</button></div>
    <div class="card wk-header">
      <div class="row-between"><div class="grow"><div class="muted small">Виправлення</div><div class="ex-title">${esc(workoutTitle(draft, ctx.programs).title)}</div></div>
      <button type="button" class="btn btn-primary" data-action="edit-save">Зберегти</button></div>
    </div>
    <div class="card stack">
      <div class="ed-grid">
        <label class="field"><span>Дата</span><input class="input" type="date" data-change="edit-date" value="${esc(draft.date)}" max="${esc(today)}"></label>
        <label class="field"><span>Тривалість, хв</span><input class="input" type="text" inputmode="numeric" maxlength="4" data-change="edit-minutes" value="${esc(draft.edit.minutes || '')}" placeholder="0"></label>
      </div>
      <p class="muted small">Торкніться вправи, щоб змінити вагу чи повтори. ${stats.sets} ${plural(stats.sets, 'підхід', 'підходи', 'підходів')}, ${esc(fmtTonnage(stats.tonnage, ctx.settings.units))}.</p>
    </div>
    <div class="wk-edit">${cards}</div>
    <button type="button" class="btn btn-block btn-lg" data-action="add-exercise">${icon('plus')} Додати вправу</button>
    <button type="button" class="btn btn-primary btn-lg btn-block" data-action="edit-save">Зберегти зміни</button>`;
}

function renderActiveWorkout(ctx) {
  const { draft, settings, getEx } = ctx;
  const units = settings.units;
  const stats = workoutStats(draft, getEx);
  const letters = supersetLetters(draft.exercises);
  if (draft.edit) return renderEditWorkout(ctx, stats, letters);
  const open = openExercises(draft.exercises, new Set([...(ctx.openDone || []), ctx.noteEdit, ctx.editing && ctx.editing.uid, ctx.cardioRun && ctx.cardioRun.uid].filter(Boolean)));
  const cards = draft.exercises.map((we) => renderExerciseCard(ctx, we, letters, open)).join('');
  const head = workoutTitle(draft, ctx.programs);
  return `
    <div class="wk-topbar"><button type="button" class="back-btn" data-action="workout-home">${icon('chevL')} Тренування</button></div>
    <div class="card wk-header">
      <div class="row-between"><div class="grow"><div class="ex-title">${esc(head.title)}</div>${head.program ? `<div class="muted small">${esc(head.program)}</div>` : ''}<div class="muted small">${draft.exercises.length ? `Виконано ${draft.exercises.filter(exerciseDone).length} з ${draft.exercises.length} вправ` : esc(fmtDateLong(draft.date))}</div></div>
      <span class="rt-time" data-role="elapsed">0:00</span></div>
      <div class="divider"></div>
      <div class="wk-stats">
        <div class="wk-stat"><b>${esc(fmtTonnage(stats.tonnage, units))}</b><span>Тоннаж</span></div>
        <div class="wk-stat"><b>${stats.sets}</b><span>Підходи</span></div>
        <div class="wk-stat"><b class="${ctx.prSet.size ? 'accent' : ''}">${ctx.prSet.size}</b><span>Рекорди</span></div>
        ${stats.cardioMin ? `<div class="wk-stat"><b>${stats.cardioMin} хв</b><span>Кардіо</span></div>` : ''}
      </div>
    </div>
    ${cards || '<div class="card empty"><p>Додайте першу вправу, щоб почати.</p></div>'}
    <button type="button" class="btn btn-block btn-lg" data-action="add-exercise">${icon('plus')} Додати вправу</button>
    <div class="card stack">
      <button type="button" class="btn btn-primary btn-lg btn-block" data-action="finish-workout">Завершити тренування</button>
      <button type="button" class="btn btn-danger btn-block" data-action="discard-workout">Скасувати тренування</button>
    </div>`;
}

function supersetLetters(exercises) {
  const letters = new Map();
  let n = 0;
  exercises.forEach((e) => {
    const info = supersetInfo(exercises, e.uid);
    if (info && info.inSuperset && info.position === 0) {
      letters.set(e.ss, String.fromCharCode(65 + (n % 26)));
      n += 1;
    }
  });
  return letters;
}

/** Value shown in an inline weight field (display units, empty when 0). */
function weightField(set, units) {
  const w = Number(set.weight) || 0;
  return w > 0 ? String(round(toDisplay(w, units), 2)).replace('.', ',') : ''; // a comma, as everywhere in the app; both are accepted
}

/** Step of the inline −/+ buttons, in display units. */
function rowStep(ex, set, ctx) {
  const units = ctx.settings.units;
  if (ex.equipment === 'bodyweight' && ex.measure !== 'time') return 1; // −/+ steps reps
  if (units === 'lbs') return weightSteps(ex, units)[0];
  return gymStepKg(ex, set, ctx.settings);
}

/** What −/+ adds to the weight: with plate-loaded dumbbells it goes to the next weight that can be put together. */
function weightDelta(set, ex, sign, step, ctx) {
  if (ctx.settings.units !== 'kg' || !usesDbPlates(ex, ctx.settings)) return sign * step;
  const w = Number(set.weight) || 0;
  return round((nextGymWeight(w, sign, ex, set, ctx.settings) || 0) - w, 2);
}

function renderSetRow(ctx, we, ex, s, working, prevSet) {
  const units = ctx.settings.units;
  const ids = `data-uid="${esc(we.uid)}" data-set="${esc(s.id)}"`;
  const isPr = ctx.prSet.has(s.id);
  const pr = isPr ? '<span class="pr-badge">Рекорд</span>' : '';
  const isTime = ex.measure === 'time';
  const bw = ex.equipment === 'bodyweight';
  const step = rowStep(ex, s, ctx);
  const stepBtn = (field, sign) => `<button type="button" class="sf-btn" data-action="row-step" data-field="${field}" data-delta="${field === 'weight' ? weightDelta(s, ex, sign, step, ctx) : sign * step}" ${ids} aria-label="${sign < 0 ? 'Менше' : 'Більше'}">${sign < 0 ? '−' : '+'}</button>`;
  const weightInput = `<input class="sf-input" type="text" inputmode="decimal" autocomplete="off" maxlength="7" data-input="row-weight" ${ids} value="${esc(weightField(s, units))}" placeholder="0" aria-label="Вага, ${unitLabel(units)}">`;
  const repsInput = `<input class="sf-input" type="text" inputmode="numeric" autocomplete="off" maxlength="4" data-input="row-reps" ${ids} value="${esc(s.reps || '')}" placeholder="0" aria-label="${isTime ? 'Секунди' : 'Повтори'}">`;

  let fields;
  let pace = '';
  if (ex.measure === 'cardio') {
    // Stopwatch ▶ · minutes · km · (incline % / level). Pace and speed are calculated.
    const run = ctx.cardioRun && ctx.cardioRun.setId === s.id ? ctx.cardioRun : null;
    const elapsed = run ? run.base + Math.floor((Date.now() - run.startedAt) / 1000) : 0;
    const minutes = run ? Math.floor(elapsed / 60) : s.reps;
    const timer = `<button type="button" class="sf-timer cardio-timer${run ? ' running' : ''}" data-action="cardio-timer" ${ids} aria-label="${run ? 'Зупинити секундомір і записати час' : 'Запустити секундомір'}"><span data-role="cardio-clock">${run ? esc(fmtClock(elapsed)) : '▶'}</span></button>`;
    const minInput = `<input class="sf-input" type="text" inputmode="numeric" autocomplete="off" maxlength="3" data-input="row-reps" ${ids} value="${esc(minutes || '')}" placeholder="хв" aria-label="Час, хвилин"${run ? ' readonly' : ''}>`;
    const kmInput = `<input class="sf-input" type="text" inputmode="decimal" autocomplete="off" maxlength="6" data-input="row-dist" ${ids} value="${esc(Number(s.dist) > 0 ? String(s.dist).replace('.', ',') : '')}" placeholder="км" aria-label="Дистанція, км">`;
    const extra = ex.cardioExtra
      ? `<input class="sf-input" type="text" inputmode="decimal" autocomplete="off" maxlength="4" data-input="row-level" ${ids} value="${esc(Number(s.level) > 0 ? String(s.level) : '')}" placeholder="${ex.cardioExtra === 'incline' ? '%' : 'рів.'}" aria-label="${ex.cardioExtra === 'incline' ? 'Нахил, %' : 'Рівень опору'}">`
      : '';
    fields = `${timer}${minInput}${kmInput}${extra}`;
    pace = `<span class="set-pace" data-role="pace" data-set="${esc(s.id)}">${esc(fmtPaceSpeed(s))}</span>`;
  } else if (isTime && bw) {
    fields = `<div class="sf-group grow">${repsInput}<span class="sf-unit">с</span></div>
      <button type="button" class="sf-timer" data-action="set-edit" ${ids} aria-label="Відкрити таймер">${icon('timer')}</button>`;
  } else if (bw) {
    fields = `<span class="sf-bw">вага тіла${Number(s.weight) > 0 ? ` +${esc(fmtNum(toDisplay(s.weight, units), 1))}` : ''}</span>
      <div class="sf-group">${stepBtn('reps', -1)}${repsInput}${stepBtn('reps', 1)}</div>`;
  } else {
    fields = `<div class="sf-group grow">${stepBtn('weight', -1)}${weightInput}${stepBtn('weight', 1)}</div>
      <span class="sf-x" aria-hidden="true">×</span>
      <div class="sf-group reps">${repsInput}${isTime ? '<span class="sf-unit">с</span>' : ''}</div>`;
  }
  const prevLine = prevSet
    ? `<button type="button" class="set-prev" data-action="set-copy" ${ids} aria-label="Минулого разу ${esc(prevText(prevSet, ex, ctx))}. Скопіювати" title="Минулого разу — натисніть, щоб скопіювати"><span aria-hidden="true">↺</span> ${esc(prevCompact(prevSet, ex, ctx))}</button>`
    : '';
  const felt = s.completed && s.effort ? `<span class="set-effort e${s.effort}">${esc(effortLabel(s.effort).toLowerCase())}</span>` : '';
  return `
    <div class="set-row${ex.measure === 'cardio' ? ' cardio' : ''}${s.completed ? ' done' : ''}${isPr && s.completed ? ' pr' : ''}">
      <button type="button" class="set-type t-${s.type}" data-action="set-edit" ${ids} aria-label="Підхід ${esc(setTypeLabel(s, working))}: ${esc(SET_TYPES[s.type])}. Деталі">${esc(setTypeLabel(s, working))}</button>
      <div class="set-fields">${fields}</div>
      <button type="button" class="check-btn" data-action="set-done" ${ids} aria-pressed="${s.completed ? 'true' : 'false'}" aria-label="${s.completed ? 'Скасувати виконання' : 'Позначити виконаним'}">✓</button>
      ${prevLine || pr || pace || felt ? `<div class="set-sub">${prevLine}${pr}${felt}${pace}</div>` : ''}
    </div>`;
}

export const EFFORT = Object.freeze([[1, 'Легко', '3+ у запасі'], [2, 'Нормально', '1–2 у запасі'], [3, 'Важко', 'на межі']]);
const effortLabel = (v) => (EFFORT.find((e) => e[0] === v) || [])[1] || '';

/** One question above the rest timer: how did the set that was just finished feel? */
export function renderEffortBar(ctx, ref) {
  const we = ref && ctx.draft && ctx.draft.exercises.find((e) => e.uid === ref.uid);
  const set = we && we.sets.find((s) => s.id === ref.setId);
  const ex = we && ctx.getEx(we.exerciseId);
  if (!set || !ex) return '';
  const n = we.sets.filter((s) => s.type !== 'W').indexOf(set) + 1;
  return `<div class="ef-head"><span class="ef-title">${esc(ex.name)}</span><span class="ef-sub">підхід ${n}: як пішло?</span></div>
    <div class="ef-row">${EFFORT.map(([v, label, hint]) => `<button type="button" class="ef-btn e${v}" data-action="set-effort" data-uid="${esc(we.uid)}" data-set="${esc(set.id)}" data-value="${v}" aria-pressed="${set.effort === v}"><b>${esc(label)}</b><small>${esc(hint)}</small></button>`).join('')}</div>`;
}

/** Text of the progression hint; weights are in kg and in the user's dumbbell input mode. */
function adviceText(tip, target, ex, units) {
  const w = (kg) => esc(fmtWeight(kg, units));
  const time = ex.measure === 'time';
  const felt = tip.feel === 'easy' ? 'Минулого разу було легко. ' : tip.feel === 'hard' ? 'Минулого разу було важко. ' : '';
  switch (tip.kind) {
    case 'first': return 'Перший раз: оберіть вагу, з якою лишається 1–2 повтори в запасі.';
    case 'hold': return `Усі повтори є, але на межі. Повторіть <b>${w(tip.weight)}</b>: стане легше або вийде ${tip.reps} ${plural(tip.reps, 'повтор', 'повтори', 'повторів')} — додамо вагу.`;
    case 'up': return `${felt}Час додати вагу: <b>${w(tip.next)}</b>. Почніть приблизно з ${tip.reps} ${plural(tip.reps, 'повтору', 'повторів', 'повторів')}.`;
    case 'more': return `${felt}Вага ${w(tip.weight)}: доведіть усі підходи до <b>${tip.reps}</b> ${plural(tip.reps, 'повтору', 'повторів', 'повторів')}, тоді переходьте на ${w(tip.next)}.`;
    case 'down': return `Минулого разу було заважко: візьміть <b>${w(tip.next)}</b>.`;
    case 'harder': return 'Верхня межа досягнута: ускладніть вправу або додайте вагу.';
    default:
      if (!time && tip.feel === 'hard') return `${felt}Та сама вага${tip.weight > 0 ? ` ${w(tip.weight)}` : ''} і ті самі повтори, але впевненіше.`;
      if (!time && tip.feel === 'easy') return `${felt}${tip.weight > 0 ? `Та сама вага ${w(tip.weight)}` : 'Та сама вправа'}: додайте 1–2 повтори в кожному підході.`;
      return time ? 'Додайте 5 секунд хоча б в одному підході.' : `${tip.weight > 0 ? `Та сама вага ${w(tip.weight)}` : 'Як минулого разу'}: додайте 1 повтор хоча б в одному підході.`;
  }
}

/** Goal of the program and what to do today to progress. */
function renderGoal(ctx, we, ex, prev) {
  const t = we.target;
  if (!t || ex.measure === 'cardio' || ctx.draft.edit) return '';
  const tip = progressionAdvice(ex, t, prev && prev.sets, ctx.settings);
  const range = t.min === t.max ? t.min : `${t.min}–${t.max}`;
  return `<div class="ex-goal${tip && tip.kind === 'up' ? ' up' : ''}"><b>Ціль: ${t.sets} × ${range}${ex.measure === 'time' ? ' с' : ''}</b>${ex.perSide ? ' на кожну сторону' : ''}${tip ? `<span>${adviceText(tip, t, ex, ctx.settings.units)}</span>` : ''}</div>`;
}

/** «22,5 кг × 10, 9, 8» — working sets of a finished exercise in one line. */
function setsSummary(we, ex, ctx) {
  const work = we.sets.filter((s) => s.type !== 'W');
  const list = work.length ? work : we.sets;
  const mode = ctx.settings.dumbbellInputMode;
  const weights = list.map((s) => weightInMode(s, ex.dumbbellMode === 'pair' ? mode : s.inputMode));
  if (ex.measure === 'reps' && weights.every((w) => w === weights[0])) {
    const reps = list.map((s) => s.reps || 0).join(', ');
    return weights[0] > 0 ? `${fmtWeight(weights[0], ctx.settings.units)} × ${reps}` : `${reps} повт.`;
  }
  return list.map((s) => prevCompact(s, ex, ctx)).join(' · ');
}

/** Finished exercise: one compact line, a tap opens it again. */
function renderDoneCard(ctx, we, ex, info, letters) {
  const ss = info && info.inSuperset;
  const ssClass = ss ? ` ss ${info.position === 0 ? 'ss-first' : info.isLast ? 'ss-last' : 'ss-mid'}` : '';
  const tag = ss ? `<span class="done-ss">${letters.get(we.ss) || 'A'}${info.position + 1}</span>` : '';
  const pr = we.sets.some((s) => ctx.prSet.has(s.id)) ? '<span class="pr-badge">Рекорд</span>' : '';
  return `
    <div class="card ex-card ex-done${ssClass}">
      <button type="button" class="done-row" data-action="ex-toggle" data-uid="${esc(we.uid)}" aria-expanded="false" aria-label="${esc(ex.name)}: виконано. Розгорнути">
        <span class="done-mark" aria-hidden="true">✓</span>
        <span class="done-text"><b>${tag}${esc(ex.name)}</b><span>${esc(setsSummary(we, ex, ctx))}${pr}</span></span>
        ${icon('chevR')}
      </button>
    </div>`;
}

/** «3 × 8–12» from the program, otherwise the number of sets left. */
function planText(we, ex) {
  const n = we.sets.filter((s) => s.type !== 'W').length || we.sets.length;
  if (ex.measure === 'cardio') { const min = we.sets.reduce((a, s) => a + (Number(s.reps) || 0), 0); return min ? `${min} хв` : 'Кардіо'; }
  const t = we.target;
  if (!t) return `${n} ${plural(n, 'підхід', 'підходи', 'підходів')}`;
  return `${n} × ${t.min === t.max ? t.min : `${t.min}–${t.max}`}${ex.measure === 'time' ? ' с' : ''}`;
}

/** An exercise that is still ahead: one line, a tap opens it. */
function renderNextCard(ctx, we, ex, info, letters) {
  const ss = info && info.inSuperset;
  const ssClass = ss ? ` ss ${info.position === 0 ? 'ss-first' : info.isLast ? 'ss-last' : 'ss-mid'}` : '';
  const tag = ss ? `<span class="done-ss">${letters.get(we.ss) || 'A'}${info.position + 1}</span>` : '';
  const top = Math.max(0, ...we.sets.map((s) => weightInMode(s, ex.dumbbellMode === 'pair' ? ctx.settings.dumbbellInputMode : s.inputMode)));
  return `
    <div class="card ex-card ex-done ex-next${ssClass}">
      <button type="button" class="done-row" data-action="ex-toggle" data-uid="${esc(we.uid)}" aria-expanded="false" aria-label="${esc(ex.name)}. Розгорнути">
        <span class="done-mark" aria-hidden="true">${ctx.draft.exercises.indexOf(we) + 1}</span>
        <span class="done-text"><b>${tag}${esc(ex.name)}</b><span>${esc(planText(we, ex))}${top > 0 && ex.measure !== 'cardio' ? ` · ${esc(fmtWeight(top, ctx.settings.units))}` : ''}</span></span>
        ${icon('chevR')}
      </button>
    </div>`;
}

const sideText = (perSide) => perSide.map((p) => fmtNum(p, 2)).join(' + ');

/** Plates for the next set of plate-loaded dumbbells and what to change from the ones that are on now. */
function renderPlateLine(ctx, we, ex) {
  if (ctx.draft.edit || !usesDbPlates(ex, ctx.settings)) return '';
  const set = we.sets.find((s) => !s.completed);
  const kg = set ? weightInMode(set, 'single') : 0;
  if (!(kg > 0)) return '';
  const r = dumbbellPlates(kg, ex, ctx.settings, ctx.loaded || []);
  const units = ctx.settings.units;
  let text;
  let cls = '';
  if (!r.exact) {
    const near = [r.below, r.above].filter(Boolean).map((w) => esc(fmtWeight(w, units)));
    text = `<b>${esc(fmtWeight(kg, units))} не зібрати з ваших блинів</b><span>${near.length ? `Найближче: ${near.join(' або ')}` : 'Перевірте вагу грифа та блини'}</span>`;
  } else {
    const total = r.perSide.length ? `З кожного боку: ${sideText(r.perSide)}` : 'Лише гриф, без блинів';
    const ch = ctx.loaded ? plateChange(ctx.loaded, r.perSide) : null;
    if (ch && (ch.add.length || ch.remove.length)) {
      cls = ' change';
      const parts = [ch.remove.length ? `зняти ${sideText(ch.remove)}` : '', ch.add.length ? `додати ${sideText(ch.add)}` : ''].filter(Boolean).join(', ');
      text = `<b>${parts.charAt(0).toUpperCase()}${parts.slice(1)} з кожного боку</b><span>${r.perSide.length ? `Разом на боці: ${sideText(r.perSide)}` : 'Залишиться лише гриф'}</span>`;
    } else if (ch && !we.sets.some((s) => s.completed)) text = `<b>Блини не міняйте</b><span>${total}</span>`;
    else text = `<span>${total}</span>`;
  }
  return `<button type="button" class="plate-line${cls}" data-action="plates" data-uid="${esc(we.uid)}">${icon('plates')}<span class="pl-text">${text}</span></button>`;
}

function renderExerciseCard(ctx, we, letters, open = null) {
  const ex = ctx.getEx(we.exerciseId);
  if (!ex) {
    return `<div class="card ex-card"><div class="row-between"><span class="muted">Вправу видалено</span><button type="button" class="icon-btn" data-action="ex-remove" data-uid="${esc(we.uid)}" aria-label="Прибрати">${icon('close')}</button></div></div>`;
  }
  const units = ctx.settings.units;
  const prev = lastPerformance(ctx.workouts, ex.id, ctx.draft.id);
  const info = supersetInfo(ctx.draft.exercises, we.uid);
  const done = exerciseDone(we);
  if (done && !(ctx.openDone && ctx.openDone.has(we.uid))) return renderDoneCard(ctx, we, ex, info, letters);
  if (open && !open.has(we.uid)) return renderNextCard(ctx, we, ex, info, letters);
  let working = 0;
  const rows = we.sets.map((s, i) => {
    if (s.type === 'N') working += 1;
    return renderSetRow(ctx, we, ex, s, working, prev ? matchPrevSet(we.sets, i, prev.sets) : null);
  }).join('');
  const isTime = ex.measure === 'time';
  const bw = ex.equipment === 'bodyweight';
  const cardio = ex.measure === 'cardio';
  const head = cardio
    ? `<span class="cardio-head"><span>${icon('timer')}</span><span>Хв</span><span>Км</span>${ex.cardioExtra ? `<span>${ex.cardioExtra === 'incline' ? 'Нахил' : 'Рів.'}</span>` : ''}</span>`
    : isTime && bw
    ? '<span>Час</span>'
    : bw ? '<span>Повтори</span>' : `<span>Вага, ${esc(unitLabel(units))}</span><span>${isTime ? 'Сек.' : 'Повт.'}</span>`;

  const note = ctx.notes.get(ex.id) || '';
  let noteHtml = '';
  if (ctx.noteEdit === we.uid) {
    noteHtml = `
      <div class="note-edit">
        <textarea class="input" maxlength="300" rows="2" data-input="note-text" placeholder="Кут лави, отвір блоку, підказки щодо техніки…" aria-label="Нотатка до вправи">${esc(ctx.noteDraft)}</textarea>
        <div class="row"><button type="button" class="btn btn-sm grow" data-action="note-cancel">Скасувати</button><button type="button" class="btn btn-sm btn-primary grow" data-action="note-save" data-ex="${esc(ex.id)}">Зберегти нотатку</button></div>
      </div>`;
  } else if (note) {
    noteHtml = `<button type="button" class="ex-note" data-action="note-edit" data-uid="${esc(we.uid)}" data-ex="${esc(ex.id)}" aria-label="Редагувати нотатку">${icon('pencil')} <span>${esc(note)}</span></button>`;
  }

  let ssClass = '';
  let ssLabel = '';
  if (info && info.inSuperset) {
    ssClass = ` ss ${info.position === 0 ? 'ss-first' : info.isLast ? 'ss-last' : 'ss-mid'}`;
    const letter = letters.get(we.ss) || 'A';
    ssLabel = `<div class="ss-label">${info.position === 0 ? 'Суперсет ' : ''}${letter}${info.position + 1}</div>`;
  }
  return `
    <div class="card ex-card${ssClass}">
      ${ssLabel}
      <div class="ex-head">
        <div class="ex-title grow">${esc(ex.name)}</div>
        <button type="button" class="icon-btn plain help-btn" data-action="tech" data-ex="${esc(ex.id)}" aria-label="Техніка виконання та відео">?</button>
        <button type="button" class="icon-btn plain" data-action="ex-menu" data-uid="${esc(we.uid)}" aria-label="Дії з вправою">•••</button>
      </div>
      ${renderGoal(ctx, we, ex, prev)}
      ${renderPlateLine(ctx, we, ex)}
      ${noteHtml}
      <div class="set-head${bw || cardio ? ' bw' : ''}"><span>#</span>${head}<span>✓</span></div>
      <div class="set-list">${rows}</div>
      <button type="button" class="add-set-row" data-action="set-add" data-uid="${esc(we.uid)}">${cardio ? '+ Відрізок' : '+ Підхід'}</button>
      ${done ? `<button type="button" class="btn btn-block done-fold" data-action="ex-toggle" data-uid="${esc(we.uid)}">Згорнути</button>` : ''}
    </div>`;
}

/** Overflow menu (•••) of a workout exercise: keeps the card itself uncluttered. */
export function modalExerciseMenu(ctx, uidValue) {
  const exercises = ctx.draft.exercises;
  const idx = exercises.findIndex((e) => e.uid === uidValue);
  const we = exercises[idx];
  const ex = we && ctx.getEx(we.exerciseId);
  if (!ex) return modalShell('Дії', '<p class="muted">Вправу не знайдено.</p>');
  const info = supersetInfo(exercises, uidValue);
  const item = (action, ic, label, hint = '', extra = '') => `<button type="button" class="menu-item${action === 'ex-remove' ? ' danger' : ''}" data-action="${action}" data-uid="${esc(uidValue)}"${extra}><span class="menu-ic" aria-hidden="true">${icon(ic)}</span><span>${esc(label)}${hint ? `<small>${esc(hint)}</small>` : ''}</span></button>`;
  const weighted = ex.measure === 'reps' && ex.equipment !== 'bodyweight';
  const barbell = ex.equipment === 'barbell' || ex.id === 'm-smith-press' || ex.id === 'm-smith-squat';
  const next = exercises[idx + 1];
  const items = [
    weighted ? item('warmup', 'flame', 'Додати розминку', '50, 70 і 85% робочої ваги') : '',
    item('ex-replace', 'swap', 'Замінити вправу', 'Аналоги на той самий мʼяз'),
    item('note-edit', 'pencil', ctx.notes.get(ex.id) ? 'Редагувати нотатку' : 'Нотатка', 'Зберігається для наступних тренувань', ` data-ex="${esc(ex.id)}"`),
    info && info.inSuperset
      ? item('ss-unlink', 'link', 'Розʼєднати суперсет')
      : next ? item('ss-link', 'link', 'Суперсет', `з наступною: ${ctx.getEx(next.exerciseId) ? ctx.getEx(next.exerciseId).name : ''}`) : '',
    barbell ? item('plates', 'plates', 'Калькулятор блинів') : '',
    ex.equipment === 'dumbbells' && ex.measure !== 'cardio' ? item('plates', 'plates', 'Блини на гантель', 'Для розбірних гантелей') : '',
    idx > 0 ? item('ex-up', 'up', 'Перемістити вище') : '',
    idx < exercises.length - 1 ? item('ex-down', 'down', 'Перемістити нижче') : '',
    item('ex-remove', 'trash', 'Видалити', 'Прибрати вправу з тренування'),
  ].filter(Boolean).join('');
  return modalShell(ex.name, `<div class="menu-list">${items}</div>`);
}

/** Bottom-sheet editor for the selected set (one-handed input). */
export const HOLD_PRESETS = [30, 45, 60, 90];

export function renderSetEditor(ctx) {
  if (!ctx.draft || !ctx.editing) return '';
  const we = ctx.draft.exercises.find((e) => e.uid === ctx.editing.uid);
  const set = we && we.sets.find((s) => s.id === ctx.editing.setId);
  if (!we || !set) return '';
  const ex = ctx.getEx(we.exerciseId) || { name: '', equipment: 'dumbbells', measure: 'reps' };
  const units = ctx.settings.units;
  const own = units === 'kg' && usesDbPlates(ex, ctx.settings);
  const steps = weightSteps(ex, units);
  const weightBtn = (sign, i) => {
    let d = sign * steps[i];
    if (own) {
      const one = weightDelta(set, ex, sign, 0, ctx);
      d = i ? round(one + weightDelta({ ...set, weight: (Number(set.weight) || 0) + one }, ex, sign, 0, ctx), 2) : one;
    }
    return `<button type="button" class="st-btn" data-action="step" data-field="weight" data-delta="${d}">${sign < 0 ? '−' : '+'}${fmtNum(Math.abs(d))}</button>`;
  };
  const idx = we.sets.indexOf(set);
  const prev = lastPerformance(ctx.workouts, we.exerciseId, ctx.draft.id);
  const prevSet = prev ? matchPrevSet(we.sets, idx, prev.sets) : null;
  const isTime = ex.measure === 'time';
  const isCardio = ex.measure === 'cardio';
  const showWeight = !isCardio && !(isTime && ex.equipment === 'bodyweight');
  const weightLabel = ex.equipment === 'bodyweight' ? 'Дод. вага' : 'Вага';
  const pairToggle = set.dumbbellMode === 'pair'
    ? seg([['single', 'За 1 гантелю'], ['total', 'Сума двох']], set.inputMode, 'input-mode') : '';
  const weightVal = fmtNum(toDisplay(set.weight || 0, units), 2).replace(',', '.');
  const info = supersetInfo(ctx.draft.exercises, we.uid);
  const restLabel = info && info.inSuperset && !info.isLast ? ' → далі по суперсету' : ' + відпочинок';

  const weightRow = showWeight ? `
    <div class="se-row">
      <span class="se-label">${weightLabel}<br><span class="tiny">${unitLabel(units)}</span></span>
      <div class="stepper">
        ${weightBtn(-1, 1)}${weightBtn(-1, 0)}
        <input class="st-val" type="number" inputmode="decimal" step="any" min="0" max="2000" data-input="weight" value="${esc(weightVal)}" aria-label="Вага">
        ${weightBtn(1, 0)}${weightBtn(1, 1)}
      </div>
      <span class="se-hint" data-role="se-hint">${esc(dumbbellHint(set, ex, units))}</span>
    </div>` : '';

  let amountRow;
  if (isCardio) {
    const km = Number(set.dist) > 0 ? String(set.dist) : '';
    amountRow = `
    <div class="se-row">
      <span class="se-label">Хв</span>
      <div class="stepper reps">
        <button type="button" class="st-btn" data-action="step" data-field="reps" data-delta="-5">−5</button>
        <input class="st-val" type="number" inputmode="numeric" step="1" min="0" max="600" data-input="reps" value="${esc(set.reps || 0)}" aria-label="Хвилини">
        <button type="button" class="st-btn" data-action="step" data-field="reps" data-delta="5">+5</button>
      </div>
    </div>
    <div class="se-row">
      <span class="se-label">Км</span>
      <div class="stepper km">
        <input class="st-val" type="number" inputmode="decimal" step="0.01" min="0" max="500" data-input="dist" value="${esc(km)}" placeholder="0" aria-label="Кілометри">
      </div>
    </div>
    ${ex.cardioExtra ? `<div class="se-row">
      <span class="se-label">${ex.cardioExtra === 'incline' ? 'Нахил<br><span class="tiny">%</span>' : 'Рівень'}</span>
      <div class="stepper km">
        <input class="st-val" type="number" inputmode="decimal" step="0.5" min="0" max="40" data-input="level" value="${esc(Number(set.level) > 0 ? String(set.level) : '')}" placeholder="0" aria-label="${ex.cardioExtra === 'incline' ? 'Нахил, %' : 'Рівень опору'}">
      </div>
    </div>` : ''}
    <p class="muted small">${esc(fmtPaceSpeed(set) || 'Введіть час і дистанцію — темп і швидкість порахуються самі.')}</p>`;
  } else if (isTime) {
    const hold = ctx.hold && ctx.hold.setId === set.id && ctx.hold.running ? ctx.hold : null;
    const target = Number(set.reps) || 45;
    const presets = HOLD_PRESETS.map((sec) => `<button type="button" class="chip${target === sec ? ' active' : ''}" data-action="hold-preset" data-value="${sec}">${sec} с</button>`).join('');
    amountRow = hold
      ? `<div class="hold-box running">
          <div class="hold-time" data-role="hold-time">${fmtClock(Math.max(0, Math.ceil((hold.endsAt - Date.now()) / 1000)))}</div>
          <div class="rt-bar"><div class="rt-fill" data-role="hold-fill"></div></div>
          <button type="button" class="btn btn-danger btn-block btn-lg" data-action="hold-stop">■ Стоп (зарахувати час)</button>
        </div>`
      : `<div class="hold-box">
          <div class="hold-presets">${presets}<input class="input hold-custom" type="number" inputmode="numeric" min="5" max="3600" data-input="reps" value="${esc(target)}" aria-label="Власний час у секундах"></div>
          <button type="button" class="btn btn-primary btn-block btn-lg" data-action="hold-start">▶ Старт · ${fmtClock(target)}</button>
        </div>`;
  } else {
    amountRow = `
    <div class="se-row">
      <span class="se-label">Повт.</span>
      <div class="stepper reps">
        <button type="button" class="st-btn" data-action="step" data-field="reps" data-delta="-1">−1</button>
        <input class="st-val" type="number" inputmode="numeric" step="1" min="0" max="3600" data-input="reps" value="${esc(set.reps || 0)}" aria-label="Повторення">
        <button type="button" class="st-btn" data-action="step" data-field="reps" data-delta="1">+1</button>
      </div>
    </div>`;
  }

  return `
    <div class="row-between">
      <div class="grow"><div class="se-title">${esc(ex.name)}</div><div class="muted tiny">${esc(SET_TYPES[set.type])} · ${isCardio ? 'відрізок' : 'підхід'} ${idx + 1} з ${we.sets.length}${isTime ? ' · на час' : ''}${isCardio ? ' · кардіо' : ''}</div></div>
      <button type="button" class="icon-btn plain" data-action="editor-close" aria-label="Закрити">${icon('close')}</button>
    </div>
    ${weightRow}
    ${amountRow}
    ${set.completed && set.type !== 'W' && !isCardio ? `<div class="field"><span>Як пішло?</span>${seg(EFFORT.map(([v, l]) => [v, l]), set.effort || 0, 'effort-edit')}</div>` : ''}
    <div class="se-meta">
      ${pairToggle ? `<div class="grow">${pairToggle}</div>` : ''}
      ${prevSet ? `<button type="button" class="btn btn-sm" data-action="set-copy" data-uid="${esc(we.uid)}" data-set="${esc(set.id)}">Минулий раз: ${esc(prevText(prevSet, ex, ctx))} ⧉</button>` : '<span class="muted small">Минулих результатів ще немає</span>'}
    </div>
    <div class="se-actions">
      <button type="button" class="set-type t-${set.type}" data-action="set-type" data-uid="${esc(we.uid)}" data-set="${esc(set.id)}" aria-label="Змінити тип підходу">${esc(set.type === 'N' ? '#' : set.type)}</button>
      <button type="button" class="icon-btn" data-action="set-delete" data-uid="${esc(we.uid)}" data-set="${esc(set.id)}" aria-label="Видалити підхід">${icon('trash')}</button>
      <button type="button" class="btn btn-primary btn-lg" data-action="set-commit">✓ Готово${set.completed ? '' : restLabel}</button>
    </div>`;
}

// =========================================================== CALENDAR

export function renderCalendar(ctx) {
  const { workouts, settings, today, calendar } = ctx;
  const streak = weeklyStreak(workouts, settings.schedule, today);
  const dates = new Set(workouts.map((w) => w.date));
  const firstKey = workouts.length ? workouts[workouts.length - 1].date : null;
  const cells = monthGrid(calendar.year, calendar.month).map((key) => {
    if (!key) return '<span class="cal-day pad"></span>';
    const status = dayStatus(key, dates, settings.schedule, today, firstKey, settings.planOverrides);
    const cls = ['cal-day', status, key === today ? 'today' : '', key === calendar.selected ? 'selected' : ''].filter(Boolean).join(' ');
    return `<button type="button" class="${cls}" data-action="cal-day" data-date="${key}" aria-label="${esc(fmtDateLong(key))}">${Number(key.slice(8))}</button>`;
  }).join('');
  const dots = Array.from({ length: streak.target }, (_, i) => `<i class="${i < streak.thisWeek ? 'on' : ''}"></i>`).join('');
  const scheduleText = settings.schedule.length
    ? settings.schedule.map((d) => DOW_SHORT[d]).sort((a, b) => DOW_MON_FIRST.indexOf(a) - DOW_MON_FIRST.indexOf(b)).join(', ')
    : 'не задано';
  return `
    <div class="card streak-card">
      <div class="streak-flame" aria-hidden="true">${icon('flame')}</div>
      <div><div class="streak-num">${streak.streak} <span class="small muted">${plural(streak.streak, 'тиждень', 'тижні', 'тижнів')} поспіль</span></div>
        <div class="week-dots" aria-label="Цього тижня ${streak.thisWeek} з ${streak.target}">${dots}</div>
        <p class="muted tiny">Ціль: ${streak.target} ${plural(streak.target, 'тренування', 'тренування', 'тренувань')} на тиждень (${esc(scheduleText)})</p></div>
    </div>
    <div class="card">
      <div class="cal-head">
        <button type="button" class="icon-btn plain" data-action="cal-prev" aria-label="Попередній місяць">${icon('chevL')}</button>
        <span>${MONTHS[calendar.month]} ${calendar.year}</span>
        <button type="button" class="icon-btn plain" data-action="cal-next" aria-label="Наступний місяць">${icon('chevR')}</button>
      </div>
      <div class="cal-grid">${DOW_MON_FIRST.map((d) => `<span class="cal-dow">${d}</span>`).join('')}${cells}</div>
      <div class="cal-legend"><span><i class="lg-done"></i>Тренування</span><span><i class="lg-missed"></i>Пропуск</span><span><i class="lg-planned"></i>Заплановано</span></div>
    </div>
    ${calendar.selected ? renderDayDetails(ctx, calendar.selected, dates, firstKey) : ''}`;
}

function renderDayDetails(ctx, key, dates, firstKey) {
  const list = ctx.workouts.filter((w) => w.date === key);
  const status = dayStatus(key, dates, ctx.settings.schedule, ctx.today, firstKey, ctx.settings.planOverrides);
  if (!list.length) {
    const plan = planForDate(key, ctx.settings, activeProgram(ctx));
    const what = plan.train && plan.day ? `: ${plan.day.name}` : '';
    const note = status === 'missed' ? 'Заплановане тренування пропущено.' : status === 'planned' ? `Заплановано${what || ' тренування'}.` : 'День відпочинку.';
    return `<div class="card stack"><h2>${esc(fmtDateLong(key))}</h2><p class="muted">${esc(note)}</p>${['missed', 'planned'].includes(status) && canMove(ctx, key, plan) ? `<button type="button" class="btn btn-block" data-action="move-open" data-date="${key}">Перенести на інший день</button>` : ''}</div>`;
  }
  return list.map((w) => renderWorkoutDetail(ctx, w)).join('');
}

export function renderWorkoutDetail(ctx, w) {
  const units = ctx.settings.units;
  const stats = workoutStats(w, ctx.getEx);
  const head = workoutTitle(w, ctx.programs);
  const exHtml = w.exercises.map((we) => {
    const ex = ctx.getEx(we.exerciseId);
    const sets = we.sets.filter((s) => s.completed).map((s) => `<span class="detail-set${s.type === 'W' ? ' w' : ''}">${s.type !== 'N' ? `${esc(s.type)} ` : ''}${fmtSetValue(s, ex, units)}${s.effort ? `<span class="unit"> · ${esc(effortLabel(s.effort).toLowerCase())}</span>` : ''}</span>`).join('');
    return `<div class="detail-ex"><b>${esc(ex ? ex.name : 'Видалена вправа')}</b><div class="detail-sets">${sets || '<span class="muted small">без виконаних підходів</span>'}</div></div>`;
  }).join('');
  return `
    <div class="card stack">
      <div class="row-between"><div><h2>${esc(head.title)}</h2>${head.program ? `<p class="muted small">${esc(head.program)}</p>` : ''}<p class="muted small">${esc(fmtDateLong(w.date))}${stats.minutes ? ` · ${stats.minutes} хв` : ''}</p></div></div>
      <div class="wk-stats"><div class="wk-stat"><b>${esc(fmtTonnage(stats.tonnage, units))}</b><span>Тоннаж</span></div><div class="wk-stat"><b>${stats.sets}</b><span>Підходи</span></div><div class="wk-stat"><b>${stats.reps}</b><span>Повторення</span></div>${stats.km > 0 ? `<div class="wk-stat"><b>${esc(fmtNum(stats.km, 2))}</b><span>Км</span></div>` : ''}</div>
      <div>${exHtml}</div>
      <div class="row wrap">
        <button type="button" class="btn btn-primary grow" data-action="repeat-workout" data-id="${esc(w.id)}">Повторити</button>
        <button type="button" class="btn grow" data-action="edit-workout" data-id="${esc(w.id)}">${icon('pencil')} Змінити</button>
        <button type="button" class="btn" data-action="share-open" data-id="${esc(w.id)}" aria-label="Картка тренування">${icon('share')}</button>
        <button type="button" class="btn btn-danger" data-action="delete-workout" data-id="${esc(w.id)}">${icon('trash')}</button>
      </div>
    </div>`;
}

// ============================================================ LIBRARY

export function filterExercises(ctx) {
  const { library, favorites } = ctx;
  const q = library.query.trim().toLowerCase();
  return ctx.allExercises.filter((ex) => {
    if (library.equip !== 'all' && ex.equipment !== library.equip) return false;
    if (library.group === 'fav' && !favorites.has(ex.id)) return false;
    if (library.group !== 'all' && library.group !== 'fav' && ex.group !== library.group) return false;
    if (library.part && PARTS[library.part] && PARTS[library.part].group === library.group && !(ex.focus || []).includes(library.part)) return false;
    if (q && !ex.name.toLowerCase().includes(q) && ![MUSCLES[ex.primary[0]], ...(ex.focus || []).map((p) => PARTS[p].name)].some((n) => (n || '').toLowerCase().includes(q))) return false;
    return true;
  });
}

export function renderLibrary(ctx) {
  if (ctx.builder) return renderBuilder(ctx);
  const { library } = ctx;
  const sub = seg([['exercises', 'Вправи'], ['programs', 'Програми']], library.sub, 'lib-sub');
  if (library.sub === 'programs') {
    return `<div class="screen-head"><div><h1>Вправи</h1><p class="screen-date">Програми та конструктор</p></div></div><div class="subtabs">${sub}</div>${renderPrograms(ctx)}${renderPushIntro(ctx)}`;
  }
  const counts = { all: ctx.allExercises.length };
  for (const ex of ctx.allExercises) counts[ex.equipment] = (counts[ex.equipment] || 0) + 1;
  const equipTabs = [['dumbbells', EQUIPMENT.dumbbells], ['kettlebells', EQUIPMENT.kettlebells], ['machines', EQUIPMENT.machines], ['barbell', EQUIPMENT.barbell], ['bodyweight', EQUIPMENT.bodyweight], ['cardio', EQUIPMENT.cardio], ['all', 'Усі']]
    .map(([id, label]) => `<button type="button" class="chip lib-tab${id === 'dumbbells' ? ' featured' : ''}${library.equip === id ? ' active' : ''}" data-action="lib-equip" data-value="${id}">${esc(label)} <span class="badge">${counts[id] || 0}</span></button>`).join('');
  const groups = [`<button type="button" class="group-btn${library.group === 'all' ? ' active' : ''}" data-action="lib-group" data-value="all">${renderBody({ detailed: false, viewBox: '0 0 200 410', cls: 'group-icon' })}Усі</button>`]
    .concat(Object.entries(GROUPS).map(([id, g]) => `<button type="button" class="group-btn${library.group === id ? ' active' : ''}" data-action="lib-group" data-value="${id}">${groupIcon(id)}${esc(g.name)}</button>`))
    .concat(`<button type="button" class="group-btn${library.group === 'fav' ? ' active' : ''}" data-action="lib-group" data-value="fav"><span class="star">${icon('star')}</span>Обране</button>`)
    .join('');
  // Chest, biceps and triceps can be narrowed down to a part of the muscle.
  const partList = Object.entries(PARTS).filter(([, p]) => p.group === library.group);
  const partChips = partList.length ? `<div class="hscroll part-row" aria-label="Частина м’яза">${[[null, { short: 'Усі частини' }], ...partList].map(([id, p]) => {
    const n = filterExercises({ ...ctx, library: { ...library, part: id, query: '' } }).length;
    return `<button type="button" class="chip${(library.part || null) === id ? ' active' : ''}" data-action="lib-part" data-value="${id || ''}" aria-pressed="${(library.part || null) === id}">${esc(p.short)} <span class="badge">${n}</span></button>`;
  }).join('')}</div>` : '';
  return `
    <div class="screen-head"><div><h1>Вправи</h1><p class="screen-date">${ctx.allExercises.length} ${plural(ctx.allExercises.length, 'вправа', 'вправи', 'вправ')} з технікою та відео</p></div></div>
    <div class="subtabs">${sub}</div>
    <div class="hscroll" role="tablist" aria-label="Інвентар">${equipTabs}</div>
    <div class="hscroll" aria-label="Групи м’язів">${groups}</div>
    ${partChips}
    <div class="search-row">
      <input class="input" type="search" placeholder="Пошук вправи або м’яза…" data-input="lib-search" value="${esc(library.query)}" aria-label="Пошук" autocomplete="off">
      <button type="button" class="icon-btn" data-action="custom-new" aria-label="Створити власну вправу">${icon('plus')}</button>
    </div>
    <div data-role="lib-results">${renderLibraryResults(ctx)}</div>`;
}

export function renderLibraryResults(ctx) {
  const list = filterExercises(ctx);
  if (!list.length) return '<div class="card empty"><p>Нічого не знайдено. Спробуйте інший фільтр або створіть власну вправу кнопкою «+».</p></div>';
  const n = shownCount(ctx.library);
  return `<p class="muted small">${list.length} ${plural(list.length, 'вправа', 'вправи', 'вправ')}</p><div class="grid-2" data-more="library">${libraryTiles(ctx, list.slice(0, n))}</div>`;
}

// Long lists are drawn in portions: the next one is added when the end comes near (app.js, growLists).
export const LIST_STEP = 36;
const listKey = (l) => [l.equip, l.group, l.part, l.query].join('|');
const shownCount = (l) => (l.more && l.more.key === listKey(l) ? l.more.n : LIST_STEP);

/** The next portion of a list: `from` items are already on the screen. '' when there is nothing more. */
export function nextPortion(ctx, name, from) {
  const l = name === 'library' ? ctx.library : ctx.picker;
  const list = name === 'library' ? filterExercises(ctx) : pickList(ctx);
  const part = list.slice(from, from + LIST_STEP);
  l.more = { key: listKey(l), n: from + part.length };
  return name === 'library' ? libraryTiles(ctx, part) : part.map(pickItem).join('');
}

function libraryTiles(ctx, list) {
  return list.map((ex) => {
    const fav = ctx.favorites.has(ex.id);
    return `
      <div class="ex-tile">
        <button type="button" class="tile-open" data-action="tech" data-ex="${esc(ex.id)}">
          <div class="tile-body">${thumbVisual(ex)}</div>
          <div class="tile-name">${esc(ex.name)}</div>
          <div class="tile-meta">${esc(EQUIPMENT[ex.equipment])} · ${esc(ex.equipment === 'cardio' ? 'час і дистанція' : GROUPS[ex.group] ? GROUPS[ex.group].name : '')}${ex.custom ? ' · власна' : ''}</div>
        </button>
        <div class="tile-actions">
          <button type="button" class="icon-btn${fav ? ' on' : ''}" data-action="fav" data-ex="${esc(ex.id)}" aria-pressed="${fav}" aria-label="${fav ? 'Прибрати з обраного' : 'Додати в обране'}">${icon('star')}</button>
          <button type="button" class="icon-btn" data-action="tech" data-ex="${esc(ex.id)}" aria-label="Техніка виконання">?</button>
        </div>
      </div>`;
  }).join('');
}

function reviewLine(ctx, program) {
  const r = programReview(ctx.workouts, program, ctx.settings, ctx.getEx, ctx.today);
  if (!r) return '';
  const text = r.left ? `Тиждень ${r.weeks + 1} з ${REVIEW_WEEKS}` : `Програмі ${r.weeks} ${plural(r.weeks, 'тиждень', 'тижні', 'тижнів')}`;
  return `<span class="tiny muted">${text}</span><button type="button" class="btn btn-sm accent-btn" data-action="review-open">Огляд програми</button>`;
}

function renderPrograms(ctx) {
  const active = ctx.settings.activeProgramId;
  const cards = ctx.programs.map((p) => `
    <div class="card prog-card">
      <div class="row-between"><h2>${esc(p.name)}</h2>${p.id === active ? '<span class="active-tag">● Активна</span>' : ''}</div>
      ${p.description ? `<p class="muted small">${esc(p.description)}</p>` : ''}
      <div class="prog-days">${p.days.map((d) => `<span class="chip">${esc(d.name)} <span class="badge">${d.exercises.length}</span></span>`).join('')}</div>
      <div class="prog-actions">
        ${p.id === active ? reviewLine(ctx, p) : ''}
        ${p.id !== active ? `<button type="button" class="btn btn-sm accent-btn" data-action="prog-activate" data-id="${esc(p.id)}">Зробити активною</button>` : ''}
        <button type="button" class="btn btn-sm" data-action="prog-dup" data-id="${esc(p.id)}">${icon('copy')} Дублювати</button>
        ${p.template ? '<span class="muted tiny">Шаблон: щоб змінити, створіть копію</span>' : `
        <button type="button" class="btn btn-sm" data-action="prog-edit" data-id="${esc(p.id)}">Редагувати</button>
        <button type="button" class="btn btn-sm btn-danger" data-action="prog-delete" data-id="${esc(p.id)}">${icon('trash')}</button>`}
      </div>
    </div>`).join('');
  return `${cards}<button type="button" class="btn btn-primary btn-lg btn-block" data-action="prog-new">${icon('plus')} Нова програма</button>`;
}

export function renderBuilder(ctx) {
  const b = ctx.builder;
  const days = b.days.map((day, di) => `
    <div class="card builder-day">
      <div class="row">
        <input class="input grow" type="text" maxlength="60" data-input="b-day-name" data-day="${di}" value="${esc(day.name)}" aria-label="Назва дня">
        <button type="button" class="icon-btn" data-action="b-day-up" data-day="${di}" aria-label="День вище"${di === 0 ? ' disabled' : ''}>${icon('up')}</button>
        <button type="button" class="icon-btn" data-action="b-day-down" data-day="${di}" aria-label="День нижче"${di === b.days.length - 1 ? ' disabled' : ''}>${icon('down')}</button>
        <button type="button" class="icon-btn" data-action="b-day-del" data-day="${di}" aria-label="Видалити день">${icon('trash')}</button>
      </div>
      ${day.exercises.map((x, xi) => {
        const ex = ctx.getEx(x.exerciseId);
        return `
        <div class="builder-ex">
          <div class="bx-name">${esc(ex ? ex.name : 'Видалена вправа')}<div class="muted tiny">${esc(ex ? EQUIPMENT[ex.equipment] : '')}</div></div>
          <div class="bx-controls">
            <button type="button" class="icon-btn" data-action="b-ex-up" data-day="${di}" data-idx="${xi}" aria-label="Вище"${xi === 0 ? ' disabled' : ''}>${icon('up')}</button>
            <button type="button" class="icon-btn" data-action="b-ex-down" data-day="${di}" data-idx="${xi}" aria-label="Нижче"${xi === day.exercises.length - 1 ? ' disabled' : ''}>${icon('down')}</button>
            <button type="button" class="icon-btn" data-action="b-ex-del" data-day="${di}" data-idx="${xi}" aria-label="Прибрати">${icon('close')}</button>
          </div>
          <div class="bx-nums">
            <label>${ex && ex.measure === 'cardio' ? 'Відрізки' : 'Підходи'}<input class="input" type="number" inputmode="numeric" min="1" max="20" data-input="b-ex-num" data-field="sets" data-day="${di}" data-idx="${xi}" value="${x.sets}"></label>
            <label>${ex && ex.measure === 'cardio' ? 'Хв від' : 'Повт. від'}<input class="input" type="number" inputmode="numeric" min="1" max="100" data-input="b-ex-num" data-field="repsMin" data-day="${di}" data-idx="${xi}" value="${x.repsMin}"></label>
            <label>${ex && ex.measure === 'cardio' ? 'Хв до' : 'Повт. до'}<input class="input" type="number" inputmode="numeric" min="1" max="100" data-input="b-ex-num" data-field="repsMax" data-day="${di}" data-idx="${xi}" value="${x.repsMax}"></label>
          </div>
        </div>`;
      }).join('')}
      <button type="button" class="btn btn-sm" data-action="b-ex-add" data-day="${di}">${icon('plus')} Вправа</button>
    </div>`).join('');
  return `
    <div class="view-head"><h1>Конструктор програми</h1></div>
    <p class="muted small">Чернетка зберігається автоматично, але програма зʼявиться у списку й на головному екрані лише після кнопки <b>«Зберегти програму»</b>.</p>
    <div class="card stack">
      <label class="field"><span>Назва програми</span><input class="input" type="text" maxlength="80" data-input="b-name" value="${esc(b.name)}"></label>
      <label class="field"><span>Опис</span><textarea class="input" maxlength="300" data-input="b-desc">${esc(b.description)}</textarea></label>
    </div>
    ${days}
    <button type="button" class="btn btn-block" data-action="b-day-add">${icon('plus')} Додати день</button>
    <div class="row builder-actions">
      <button type="button" class="btn grow" data-action="b-cancel">Скасувати</button>
      <button type="button" class="btn btn-primary grow" data-action="b-save">Зберегти програму</button>
    </div>`;
}

// =========================================================== PROGRESS

const monthName = (month) => MONTHS[Number(month.slice(5)) - 1];
const monthGen = (month) => MONTHS_GEN[Number(month.slice(5)) - 1];

/** «Підсумки місяця»: totals against the month before, what grew, what stands still, sets per muscle group. */
export function renderMonth(ctx) {
  const { workouts, getEx, today } = ctx;
  const units = ctx.settings.units;
  const current = today.slice(0, 7);
  const finished = workouts.filter((w) => w.finishedAt);
  if (!finished.length) return '';
  const first = finished.reduce((m, w) => (w.date < m ? w.date : m), today).slice(0, 7);
  const wanted = ctx.progress.month || current;
  const month = wanted < first ? first : wanted > current ? current : wanted;
  const s = monthSummary(finished, getEx, month, today);
  const p = s.prev;
  const name = (id) => (getEx(id) || { name: id }).name;
  const delta = (now, was, fmt) => {
    if (!p.workouts) return '';
    const d = now - was;
    if (!d || fmt(Math.abs(d)) === fmt(0)) return '<i>без змін</i>';
    return `<i class="${d > 0 ? 'plus' : 'minus'}">${d > 0 ? '+' : '−'}${esc(fmt(Math.abs(d)))}</i>`;
  };
  const count = (n) => String(n);
  const ton = (kg) => fmtTonnage(kg, units);
  const nav = (dir, off) => `<button type="button" class="icon-btn plain" data-action="month-go" data-month="${addMonths(month, dir)}" aria-label="${dir < 0 ? 'Попередній' : 'Наступний'} місяць"${off ? ' disabled' : ''}>${icon(dir < 0 ? 'chevL' : 'chevR')}</button>`;
  const head = `<h2>Підсумки місяця</h2>
      <div class="cal-head">${nav(-1, month <= first)}<span>${monthName(month)} ${month.slice(0, 4)}</span>${nav(1, month >= current)}</div>`;
  const year = yearButton(finished, month.slice(0, 4));
  if (!s.workouts) return `<div class="card stack" id="month">${head}<p class="muted small">${s.running ? 'Цього місяця тренувань ще не було.' : 'Цього місяця тренувань не було.'}</p>${year}</div>`;

  const max = Math.max(...s.groups.map((g) => g.sets), 1);
  const bars = s.groups.map((g) => `<div class="mload"><span class="mload-name">${esc((GROUPS[g.group] || { name: g.group }).name)}</span><span class="mload-bar"><i class="hero-fill w${Math.round((g.sets / max) * 20) * 5} hl-3"></i></span><b>${g.sets}</b></div>`).join('');
  const missing = Object.entries(GROUPS).filter(([id]) => !['cardio', 'forearms'].includes(id) && !s.groups.some((g) => g.group === id)).map(([, g]) => g.name.toLowerCase());
  const grew = s.up.slice(0, 5).map((c) => `<li><span>${esc(name(c.exerciseId))}<small>${fmtSetValue(c.set, getEx(c.exerciseId), units)}</small></span><b>+${c.pct}%</b></li>`).join('');
  const flat = s.flat.slice(0, 3).map((c) => `<li><span>${esc(name(c.exerciseId))}<small>${fmtSetValue(c.set, getEx(c.exerciseId), units)}</small></span><b class="muted">${c.pct < 0 ? `−${-c.pct}%` : '0%'}</b></li>`).join('');

  // Body weight: the last value of the month against the last one before it (or the first of the month).
  const kgs = ctx.measurements.filter((m) => m.bodyweight != null && m.date.slice(0, 7) <= month).sort((a, b) => (a.date < b.date ? -1 : 1));
  const here = kgs.filter((m) => m.date.slice(0, 7) === month);
  const base = kgs.filter((m) => m.date.slice(0, 7) < month).pop() || here[0];
  const lastKg = here[here.length - 1];
  const gain = lastKg && base !== lastKg ? round(lastKg.bodyweight - base.bodyweight, 1) : null;
  const body = lastKg ? `<p class="small">Вага тіла: <b>${esc(fmtNum(lastKg.bodyweight, 1))} кг</b>${gain === null ? '' : `, ${gain === 0 ? 'без змін' : `${gain > 0 ? '+' : '−'}${esc(fmtNum(Math.abs(gain), 1))} кг`} з ${esc(fmtDateShort(base.date))}`}</p>` : '';

  const vs = p.workouts ? `Порівняно з ${s.running ? `1–${Number(today.slice(8))} ${monthGen(addMonths(month, -1))}` : `місяцем раніше`}.` : '';
  return `<div class="card stack" id="month">${head}
      <div class="mo-stats">
        <div><b>${s.workouts}</b><span>${plural(s.workouts, 'тренування', 'тренування', 'тренувань')}</span>${delta(s.workouts, p.workouts, count)}</div>
        <div><b>${s.sets}</b><span>${plural(s.sets, 'підхід', 'підходи', 'підходів')}</span>${delta(s.sets, p.sets, count)}</div>
        <div><b>${esc(ton(s.tonnage))}</b><span>тоннаж</span>${delta(s.tonnage, p.tonnage, ton)}</div>
        <div><b>${s.records.length}</b><span>${plural(s.records.length, 'вправа з рекордом', 'вправи з рекордом', 'вправ із рекордом')}</span></div>
      </div>
      ${vs || s.minutes ? `<p class="muted small">${vs}${s.minutes ? `${vs ? ' ' : ''}Усього ${esc(fmtDuration(s.minutes))} тренувань.` : ''}</p>` : ''}
      ${grew ? `<h3>Виросло</h3><ul class="mo-list">${grew}</ul>` : ''}
      ${flat ? `<h3>Без зростання</h3><ul class="mo-list">${flat}</ul>` : ''}
      ${!grew && !flat ? '<p class="muted small">Щоб побачити, що росте, повторіть ті самі вправи ще раз.</p>' : ''}
      ${bars ? `<h3>Підходи за місяць</h3><div class="mo-bars">${bars}</div>` : ''}
      ${missing.length ? `<p class="muted small">Без підходів: ${esc(missing.join(', '))}.</p>` : ''}
      ${body}
      ${year}
    </div>`;
}

function yearButton(workouts, year) {
  return workouts.filter((w) => w.date.startsWith(`${year}-`)).length >= YEAR_MIN_WORKOUTS
    ? `<button type="button" class="btn btn-block" data-action="year-open" data-year="${year}">${icon('share')} Підсумки ${year} року</button>` : '';
}

/** Home screen, 25 December – 7 January: the year on cards. */
function renderYearCard(ctx) {
  const [y, m, d] = ctx.today.split('-').map(Number);
  if (ctx.draft || !((m === 12 && d >= 25) || (m === 1 && d <= 7))) return '';
  const year = m === 12 ? y : y - 1;
  const button = yearButton(ctx.workouts.filter((w) => w.finishedAt), String(year));
  if (!button) return '';
  return `<section class="card stack" aria-label="Підсумки року"><h2>Ваш ${year} рік</h2>
      <p class="muted small">Скільки піднято, що виросло і всі дні тренувань. Картками, які можна надіслати друзям.</p>${button}</section>`;
}

/** Home screen, 1st–3rd: the month that has just ended. */
function renderMonthCard(ctx) {
  if (Number(ctx.today.slice(8)) > 3) return '';
  const month = addMonths(ctx.today.slice(0, 7), -1);
  const list = ctx.workouts.filter((w) => w.finishedAt);
  if (!list.some((w) => w.date.startsWith(`${month}-`))) return '';
  const s = monthSummary(list, ctx.getEx, month, ctx.today);
  return `<section class="card stack" aria-label="Підсумки місяця"><h2>Підсумки ${monthGen(month)}</h2>
      <p class="muted small">${s.workouts} ${plural(s.workouts, 'тренування', 'тренування', 'тренувань')}, ${s.records.length} ${plural(s.records.length, 'вправа з рекордом', 'вправи з рекордом', 'вправ із рекордом')}.</p>
      <button type="button" class="btn btn-block" data-action="month-open" data-month="${month}">Подивитися</button></section>`;
}

/** «Навантаження за 7 днів»; redrawn alone when a muscle is tapped. */
export function renderLoadCard(ctx) {
  const { workouts, getEx, today, progress } = ctx;
  const load = regionLoad(workouts, getEx, today, 7);
  const fills = {};
  // Untrained muscles keep the theme's idle colour (CSS --muscle-idle), so the map suits light and dark themes.
  for (const m of Object.keys(REGIONS)) if (load[m] && load[m].sets > 0) fills[m] = heatColor(load[m].sets);
  const info = progress.muscle ? (() => {
    const l = load[progress.muscle];
    const exList = l ? Object.entries(l.exercises).sort((a, b) => b[1] - a[1]).map(([id, n]) => `<li>${esc((getEx(id) || { name: id }).name)} — ${fmtNum(n, 1)}</li>`).join('') : '';
    return `<div class="muscle-info"><b>${esc(REGIONS[progress.muscle] || '')}</b>: ${fmtNum(l ? l.sets : 0, 1)} ефективних підходів за 7 днів${exList ? `<ul class="small">${exList}</ul>` : '<p class="muted small">Цей м’яз не тренувався останні 7 днів.</p>'}</div>`;
  })() : '<p class="muted small">Торкніться м’яза, щоб побачити підходи та вправи.</p>';

  // Every muscle by name: small ones are hard to hit on the figure, the rows select them too.
  const muscleRows = Object.keys(REGIONS).map((id, i) => ({ id, i, sets: load[id] ? load[id].sets : 0 }))
    .sort((a, b) => b.sets - a.sets || a.i - b.i)
    .map(({ id, sets }) => `<button type="button" class="mload${progress.muscle === id ? ' selected' : ''}" data-action="muscle" data-muscle="${id}" aria-pressed="${progress.muscle === id}">
        <span class="mload-name">${esc(REGIONS[id])}</span><span class="mload-bar"><i class="hero-fill w${Math.min(100, Math.round((sets / 12) * 20) * 5)} hl-${heatLevel(sets)}"></i></span><b>${esc(fmtNum(sets, 1))}</b></button>`).join('');
  const cardio7 = cardioSummary(workouts, getEx, today, 7);
  return `<div class="card" id="load-card">
      <h2>Навантаження за 7 днів</h2>
      <div class="heat-wrap">
        <figure>${renderBody({ view: 'front', fills, interactive: true, selected: progress.muscle, label: 'Мʼязи спереду' })}<figcaption>Спереду</figcaption></figure>
        <figure>${renderBody({ view: 'back', fills, interactive: true, selected: progress.muscle, label: 'Мʼязи ззаду' })}<figcaption>Ззаду</figcaption></figure>
      </div>
      <div class="heat-legend"><span><i class="hl-0"></i>0</span><span><i class="hl-1"></i>1–5</span><span><i class="hl-2"></i>6–11</span><span><i class="hl-3"></i>12+</span></div>
      <div data-role="muscle-info">${info}</div>
      <details class="mload-fold" data-fold="muscles"${ctx.folds && ctx.folds.has('muscles') ? ' open' : ''}>
        <summary>Усі м’язи списком</summary>
        <div class="mload-list">${muscleRows}</div>
      </details>
      <p class="small cardio-note">Кардіо за 7 днів: <b>${cardio7.minutes} хв</b>${cardio7.km ? ` · <b>${esc(fmtNum(cardio7.km, 1))} км</b>` : ''} <span class="muted">(на карті — ноги: 1 підхід за кожні 10 хв)</span></p>
    </div>`;
}

const doneExercises = (workouts, getEx) => [...new Set(workouts.flatMap((w) => w.exercises.filter((e) => e.sets.some((s) => s.completed && s.type !== 'W')).map((e) => e.exerciseId)))]
  .map((id) => getEx(id)).filter((e) => e && e.measure !== 'cardio').sort((a, b) => a.name.localeCompare(b.name, 'uk'));

/** «Робоча вага та 1ПМ»; redrawn alone when a point or another exercise is chosen. */
export function renderChartCard(ctx) {
  const { workouts, getEx, progress } = ctx;
  const units = ctx.settings.units;
  const strengthHistory = doneExercises(workouts, getEx);
  const selected = strengthHistory.find((e) => e.id === progress.exerciseId) || strengthHistory[0];
  const series = selected ? exerciseSeries(workouts, selected.id, getEx) : [];
  return `<div class="card" id="chart-card">
      <h2>Робоча вага та 1ПМ</h2>
      ${strengthHistory.length ? `
        <select class="input" data-change="progress-ex" aria-label="Вправа">${strengthHistory.map((e) => `<option value="${esc(e.id)}"${selected && e.id === selected.id ? ' selected' : ''}>${esc(e.name)}</option>`).join('')}</select>
        ${renderChart(series, units, progress.point)}
        <div class="chart-legend"><span><i class="lg-w"></i>Макс. вага</span><span><i class="lg-e"></i>Розрахунковий 1ПМ</span></div>
        <div class="chart-info" data-role="chart-info">${series[progress.point] ? `${esc(fmtDateLong(series[progress.point].date))}: <b>${esc(fmtWeight(series[progress.point].maxWeight, units))}</b>, 1ПМ ≈ <b>${esc(fmtWeight(series[progress.point].e1rm, units))}</b>` : '<span class="muted">Торкніться точки на графіку</span>'}</div>`
        : '<p class="muted">Завершіть перше тренування, щоб побачити графік.</p>'}
    </div>`;
}

export function renderProgress(ctx) {
  const { workouts, getEx, today } = ctx;
  const units = ctx.settings.units;
  const cardio7 = cardioSummary(workouts, getEx, today, 7);
  const cardio30 = cardioSummary(workouts, getEx, today, 30);
  const cardioRows = cardioSessions(workouts, getEx, 8).map((c) => {
    const e = getEx(c.exerciseId);
    const pace = fmtPace(c.seconds / 60, c.km);
    return `<div class="list-item"><div class="grow"><b class="small">${esc(e ? e.name : c.exerciseId)}</b><div class="muted tiny">${esc(fmtDateShort(c.date))} · ${Math.round(c.seconds / 60)} хв${c.km ? ` · ${esc(fmtNum(c.km, 2))} км` : ''}${pace ? ` · ${esc(pace)}` : ''}</div></div></div>`;
  }).join('');
  const prs = personalRecords(workouts, getEx).filter((r) => { const e = getEx(r.exerciseId); return !(e && e.measure === 'cardio' && !(r.volume > 0)); }).slice(0, 20);

  return `
    ${renderLoadCard(ctx)}
    ${renderMonth(ctx)}
    ${renderLadder(ctx)}
    ${workouts.some((w) => w.finishedAt) ? '<button type="button" class="btn btn-block" data-action="table-open">Таблиця для Excel</button>' : ''}
    ${cardioRows ? `<div class="card flat">
      <div class="list-item"><h2>Кардіо</h2></div>
      <div class="list-item"><div class="mini-stats grow">
        <div class="mini-stat"><b>${cardio7.minutes} хв</b><span>За 7 днів · ${cardio7.sessions} ${plural(cardio7.sessions, 'сесія', 'сесії', 'сесій')}</span></div>
        <div class="mini-stat"><b>${esc(fmtNum(cardio30.km, 1))} км</b><span>За 30 днів · ${cardio30.minutes} хв</span></div>
      </div></div>
      ${cardioRows}
    </div>` : ''}
    ${renderChartCard(ctx)}
    <div class="card flat">
      <div class="list-item"><h2>Зала рекордів</h2></div>
      ${prs.length ? prs.map((r) => {
        const ex = getEx(r.exerciseId);
        return `<div class="list-item"><div class="grow"><b class="small">${esc(ex ? ex.name : r.exerciseId)}</b><div class="muted tiny">${r.weight > 0 ? `${esc(fmtWeight(r.weight, units))} × ${r.weightReps}` : ex && ex.measure === 'cardio' ? `${esc(fmtNum(r.volume, 2))} км` : `${r.volume} ${ex && ex.measure === 'time' ? 'с' : 'повт.'}`} · ${esc(fmtDateShort(r.weightDate || r.lastDate))}</div></div>${r.e1rm > 0 ? `<div class="accent small"><b>1ПМ ${esc(fmtWeight(r.e1rm, units))}</b></div>` : ''}</div>`;
      }).join('') : '<div class="list-item muted">Рекорди з’являться після тренувань.</div>'}
    </div>`;
}

/** «Аналітика» tab: progress & muscle map + calendar history. */
export function renderAnalytics(ctx) {
  const sub = ctx.analytics === 'calendar' ? 'calendar' : 'overview';
  return `
    <div class="screen-head"><div><h1>Аналітика</h1><p class="screen-date">${esc(fmtDayTitle(ctx.today))}</p></div></div>
    ${seg([['overview', 'Прогрес'], ['calendar', 'Календар']], sub, 'analytics-sub')}
    ${sub === 'calendar' ? renderCalendar(ctx) : renderProgress(ctx)}`;
}

export function renderChart(series, units, selectedIdx) {
  if (!series.length) return '<p class="muted">Немає даних.</p>';
  const W = 340;
  const H = 190;
  const pad = { l: 36, r: 10, t: 12, b: 24 };
  const vals = series.flatMap((p) => [toDisplay(p.maxWeight, units), toDisplay(p.e1rm, units)]).filter((v) => v > 0);
  let min = vals.length ? Math.min(...vals) : 0;
  let max = vals.length ? Math.max(...vals) : 1;
  if (max - min < 1) { min -= 1; max += 1; }
  const span = max - min;
  min = Math.max(0, min - span * 0.1);
  max += span * 0.1;
  const x = (i) => (series.length === 1 ? (pad.l + W - pad.r) / 2 : pad.l + (i * (W - pad.l - pad.r)) / (series.length - 1));
  const y = (v) => pad.t + (1 - (v - min) / (max - min)) * (H - pad.t - pad.b);
  const labelDigits = max - min < 6 ? 1 : 0;
  const grid = [0, 1, 2, 3].map((i) => {
    const v = min + ((max - min) * i) / 3;
    const yy = y(v);
    return `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${round(yy, 1)}" y2="${round(yy, 1)}"/><text class="axis-t" x="${pad.l - 4}" y="${round(yy + 3, 1)}" text-anchor="end">${esc(fmtNum(v, labelDigits))}</text>`;
  }).join('');
  const line = (key, cls) => {
    const pts = series.map((p, i) => (p[key] > 0 ? `${round(x(i), 1)},${round(y(toDisplay(p[key], units)), 1)}` : null)).filter(Boolean);
    return pts.length > 1 ? `<polyline class="${cls}" points="${pts.join(' ')}"/>` : '';
  };
  const dots = series.map((p, i) => {
    const sel = i === selectedIdx ? ' sel' : '';
    const w = p.maxWeight > 0 ? `<circle class="dot-w${sel}" cx="${round(x(i), 1)}" cy="${round(y(toDisplay(p.maxWeight, units)), 1)}" r="4"/>` : '';
    const e = p.e1rm > 0 ? `<circle class="dot-e${sel}" cx="${round(x(i), 1)}" cy="${round(y(toDisplay(p.e1rm, units)), 1)}" r="3.5"/>` : '';
    return `${w}${e}<rect class="hit" data-action="chart-point" data-idx="${i}" x="${round(x(i) - 12, 1)}" y="${pad.t}" width="24" height="${H - pad.t - pad.b}"/>`;
  }).join('');
  const labels = series.length > 1
    ? `<text class="axis-t" x="${pad.l}" y="${H - 6}">${esc(fmtDateShort(series[0].date))}</text><text class="axis-t" x="${W - pad.r}" y="${H - 6}" text-anchor="end">${esc(fmtDateShort(series[series.length - 1].date))}</text>`
    : `<text class="axis-t" x="${W / 2}" y="${H - 6}" text-anchor="middle">${esc(fmtDateShort(series[0].date))}</text>`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Графік прогресу">${grid}${line('e1rm', 'ln-e')}${line('maxWeight', 'ln-w')}${dots}${labels}</svg>`;
}

const MEAS_FIELDS = [
  ['height', 'Зріст', 'см'], ['bodyweight', 'Вага тіла', 'кг'], ['waist', 'Талія', 'см'], ['chest', 'Груди', 'см'], ['arm', 'Біцепс', 'см'],
  ['thigh', 'Стегно', 'см'], ['hips', 'Сідниці', 'см'], ['bodyFat', '% жиру', '%'],
];

/** Most recent recorded value of a field (height rarely changes, so it is not re-entered every time). */
function lastKnown(list, key) {
  const m = list.find((x) => x[key] != null);
  return m ? m[key] : null;
}

/** Body-mass index from height (cm) and weight (kg), with the WHO category. */
export function bmiInfo(heightCm, weightKg) {
  if (!(heightCm >= 100 && heightCm <= 250) || !(weightKg > 20 && weightKg < 400)) return null;
  const bmi = weightKg / ((heightCm / 100) ** 2);
  const label = bmi < 18.5 ? 'нижче норми' : bmi < 25 ? 'норма' : bmi < 30 ? 'вище норми' : 'ожиріння';
  return { bmi: Math.round(bmi * 10) / 10, label };
}

function renderMeasurements(ctx) {
  const list = ctx.measurements;
  const field = ([key, label, unit]) => {
    const last = lastKnown(list, key);
    const keep = key === 'height' && last != null; // height is kept from the last record unless changed
    return `<label class="field"><span>${esc(label)}, ${unit}</span><input class="input" type="number" inputmode="decimal" step="${key === 'height' ? '1' : '0.1'}" min="0" data-meas="${key}"${keep ? ` value="${esc(String(last))}"` : ''} placeholder="${last != null ? esc(fmtNum(last, 1)) : '—'}"></label>`;
  };
  const weight = MEAS_FIELDS.find(([k]) => k === 'bodyweight');
  const bmi = bmiInfo(lastKnown(list, 'height'), lastKnown(list, 'bodyweight'));
  const rows = list.slice(0, 30).map((m) => `
    <div class="list-item"><div class="grow"><b class="small">${esc(fmtDateLong(m.date))}</b>
      <div class="muted tiny">${MEAS_FIELDS.filter(([k]) => m[k] != null).map(([k, l, u]) => `${esc(l)}: ${esc(fmtNum(m[k], 1))} ${u}`).join(' · ')}</div></div>
      <button type="button" class="icon-btn" data-action="meas-del" data-id="${esc(m.id)}" aria-label="Видалити замір">${icon('trash')}</button></div>`).join('');
  return `
    <div class="card stack">
      <h2>Заміри тіла</h2>
      ${bmi ? `<p class="small">Індекс маси тіла: <b>${esc(fmtNum(bmi.bmi, 1))}</b> <span class="muted">— ${esc(bmi.label)} (здорова норма: 18,5–25)</span></p>` : ''}
      <div class="meas-main">${field(weight)}<button type="button" class="btn btn-primary" data-action="meas-save">Зберегти</button></div>
      <details class="mload-fold meas-more" data-fold="meas"${ctx.folds && ctx.folds.has('meas') ? ' open' : ''}>
        <summary>Інші заміри та дата</summary>
        <div class="stack">
          <label class="field"><span>Дата</span><input class="input" type="date" data-meas="date" value="${esc(ctx.today)}" max="${esc(ctx.today)}"></label>
          <div class="fields-2">${MEAS_FIELDS.filter((f) => f !== weight).map(field).join('')}</div>
          <button type="button" class="btn btn-primary btn-block" data-action="meas-save">Зберегти заміри</button>
        </div>
      </details>
    </div>
    ${renderPhotos(ctx)}
    ${rows ? `<div class="card flat">${rows}</div>` : ''}`;
}


// ================================================= SLEEP & SUPPLEMENTS (2.0.0)

export const SLEEP_QUALITY = ['', 'Погано', 'Так собі', 'Нормально', 'Добре', 'Чудово'];

/** Context with the 2.0.0 fields filled in (older callers and tests may not pass them). */
function daily(ctx) {
  return {
    ...ctx,
    supplements: ctx.supplements || [],
    supplementLogs: ctx.supplementLogs || [],
    sleep: ctx.sleep || [],
    profileSub: ctx.profileSub || 'body',
    sleepForm: ctx.sleepForm || { date: ctx.today, bedtime: '23:00', wakeTime: '07:00', quality: null, notes: '' },
  };
}

/** «щодня» · «будні» · «Пн, Ср, Пт». */
export function daysLabel(days) {
  const set = [...new Set(days || [])];
  if (set.length === 7) return 'щодня';
  if (set.length === 5 && [1, 2, 3, 4, 5].every((d) => set.includes(d))) return 'у будні';
  if (set.length === 2 && set.includes(0) && set.includes(6)) return 'у вихідні';
  return [1, 2, 3, 4, 5, 6, 0].filter((d) => set.includes(d)).map((d) => DOW_SHORT[d]).join(', ');
}

/** Small bar chart of the last nights (SVG attributes only — the CSP forbids inline styles). */
function sleepChart(series) {
  const W = 320;
  const H = 120;
  const top = 10;
  const bottom = 22;
  const maxMin = Math.max(600, ...series.map((p) => p.minutes || 0));
  const bw = W / series.length;
  const y8 = top + (1 - 480 / maxMin) * (H - top - bottom);
  const bars = series.map((p, i) => {
    const x = round(i * bw + bw * 0.2, 1);
    const w = round(bw * 0.6, 1);
    const day = DOW_SHORT[parseDateKey(p.date).getDay()];
    const label = `<text class="axis-t" x="${round(i * bw + bw / 2, 1)}" y="${H - 6}" text-anchor="middle">${esc(day)}</text>`;
    if (!p.minutes) return `<rect class="sleep-bar empty" x="${x}" y="${H - bottom - 3}" width="${w}" height="3" rx="1.5"/>${label}`;
    const h = round((p.minutes / maxMin) * (H - top - bottom), 1);
    const cls = p.minutes >= 420 ? 'good' : p.minutes >= 360 ? 'ok' : 'low';
    return `<rect class="sleep-bar ${cls}" x="${x}" y="${round(H - bottom - h, 1)}" width="${w}" height="${h}" rx="4"><title>${esc(fmtDateShort(p.date))}: ${esc(fmtDuration(p.minutes))}</title></rect>${label}`;
  }).join('');
  return `<svg class="chart sleep-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Сон за 7 днів">
    <line class="grid goal" x1="0" x2="${W}" y1="${round(y8, 1)}" y2="${round(y8, 1)}"/><text class="axis-t" x="${W - 2}" y="${round(y8 - 3, 1)}" text-anchor="end">8 год</text>${bars}</svg>`;
}

function renderSleep(ctx) {
  const f = ctx.sleepForm;
  const sum = sleepSummary(ctx.sleep, ctx.today, 7);
  const qualityChips = [1, 2, 3, 4, 5].map((q) => `<button type="button" class="chip q-chip${f.quality === q ? ' active' : ''}" data-action="sleep-q" data-value="${q}" aria-pressed="${f.quality === q}" aria-label="${esc(SLEEP_QUALITY[q])}"><b aria-hidden="true">${q}</b><small>${esc(SLEEP_QUALITY[q])}</small></button>`).join('');
  const exists = ctx.sleep.some((n) => n.date === f.date);
  const rows = ctx.sleep.slice(0, 21).map((n) => `
    <div class="list-item"><div class="grow"><b class="small">${esc(fmtDateLong(n.date))}</b>
      <div class="muted tiny">${esc(n.bedtime)} → ${esc(n.wakeTime)} · ${esc(fmtDuration(n.minutes))}${n.quality ? ` · ${esc(SLEEP_QUALITY[n.quality].toLowerCase())}` : ''}${n.notes ? ` · ${esc(n.notes)}` : ''}</div></div>
      <button type="button" class="icon-btn" data-action="sleep-del" data-id="${esc(n.id)}" aria-label="Видалити запис сну">${icon('trash')}</button></div>`).join('');
  return `
    <div class="card stack">
      <h2>Сон за 7 днів</h2>
      <div class="mini-stats three">
        <div class="mini-stat"><b>${sum.avgMinutes ? esc(fmtDuration(sum.avgMinutes)) : '—'}</b><span>В середньому за ніч</span></div>
        <div class="mini-stat"><b>${sum.nights}/7</b><span>Записано ночей</span></div>
        <div class="mini-stat"><b>${sum.avgQuality ? esc(fmtNum(sum.avgQuality, 1)) : '—'}</b><span>Якість, з 5</span></div>
      </div>
      ${sleepChart(sum.series)}
      <p class="muted tiny">Для відновлення після силових тренувань дорослим зазвичай радять 7–9 годин сну.</p>
    </div>
    <div class="card stack" id="sleep-form">
      <h2>${exists ? 'Змінити запис сну' : 'Записати сон'}</h2>
      <label class="field"><span>Ранок (дата пробудження)</span><input class="input" type="date" data-change="sleep-date" value="${esc(f.date)}" max="${esc(ctx.today)}"></label>
      <div class="fields-2">
        <label class="field"><span>Ліг спати</span><input class="input" type="time" data-input="sleep-field" data-key="bedtime" value="${esc(f.bedtime)}"></label>
        <label class="field"><span>Прокинувся</span><input class="input" type="time" data-input="sleep-field" data-key="wakeTime" value="${esc(f.wakeTime)}"></label>
      </div>
      <p class="small">Тривалість: <b data-role="sleep-dur">${esc(fmtDuration(sleepMinutes(f.bedtime, f.wakeTime)))}</b></p>
      <div class="field"><span>Як спалося?</span><div class="q-row">${qualityChips}</div></div>
      <label class="field"><span>Нотатка (необовʼязково)</span><input class="input" type="text" maxlength="200" data-input="sleep-field" data-key="notes" value="${esc(f.notes)}" placeholder="Напр., пізня кава, прокидався"></label>
      <button type="button" class="btn btn-primary btn-block" data-action="sleep-save">${exists ? 'Оновити запис' : 'Зберегти сон'}</button>
    </div>
    ${rows ? `<div class="card flat">${rows}</div>` : ''}`;
}

function suppCheckItem(i, compact = false) {
  return `<button type="button" class="supp-check${i.taken ? ' done' : ''}${compact ? ' compact' : ''}" data-action="supp-toggle" data-id="${esc(i.id)}" data-slot="${i.slot}" aria-pressed="${i.taken}">
      <span class="supp-box" aria-hidden="true">${i.taken ? '✓' : ''}</span>
      <span class="grow"><b>${esc(i.name)}</b>${i.dose ? ` <span class="muted">${esc(i.dose)}</span>` : ''}</span>
      <span class="supp-time">${esc(i.time)}</span>
    </button>`;
}

function renderSupplements(ctx) {
  const day = supplementDay(ctx.supplements, ctx.supplementLogs, ctx.today);
  const adh = supplementAdherence(ctx.supplements, ctx.supplementLogs, ctx.today, 7);
  const pctWidth = day.total ? Math.round((day.taken / day.total) * 20) * 5 : 0;
  const list = ctx.supplements.map((s) => `
    <div class="list-item${s.active === false ? ' paused' : ''}"><div class="grow"><b class="small">${esc(s.name)}</b>${s.dose ? ` <span class="muted small">${esc(s.dose)}</span>` : ''}
      <div class="muted tiny">${esc(s.times.join(', '))} · ${esc(daysLabel(s.days))}${s.active === false ? ' · на паузі' : ''}${s.notes ? ` · ${esc(s.notes)}` : ''}</div></div>
      <button type="button" class="icon-btn" data-action="supp-edit" data-id="${esc(s.id)}" aria-label="Змінити ${esc(s.name)}"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg></button>
      <button type="button" class="icon-btn" data-action="supp-del" data-id="${esc(s.id)}" aria-label="Видалити ${esc(s.name)}">${icon('trash')}</button></div>`).join('');
  return `
    <div class="card stack">
      <div class="row-between"><h2>Сьогодні</h2>${day.total ? `<b class="supp-count">${day.taken}/${day.total}</b>` : ''}</div>
      ${day.total ? `<div class="hero-bar supp-bar"><div class="hero-fill w${pctWidth}"></div></div>
        <div class="supp-list">${day.items.map((i) => suppCheckItem(i)).join('')}</div>`
    : `<p class="muted small">${ctx.supplements.length ? 'На сьогодні прийомів не заплановано.' : 'Додайте свої добавки чи вітаміни — і відмічайте прийом одним дотиком.'}</p>`}
      ${adh ? `<p class="muted small">За 7 днів прийнято ${adh.taken} з ${adh.planned} (${adh.pct}%).</p>` : ''}
    </div>
    <div class="card flat">
      <div class="card-pad row-between"><h2>Мої добавки</h2><button type="button" class="btn btn-primary" data-action="supp-new">${icon('plus')} Додати</button></div>
      ${list || '<p class="muted small card-pad">Поки що порожньо. Напр.: креатин 5 г щодня о 09:00, вітамін D, омега-3.</p>'}
    </div>
    <p class="muted tiny center">FitTrack лише нагадує й записує прийом. Дозування узгоджуйте з лікарем.</p>`;
}

/** Bottom sheet: add or edit a supplement. */
export function modalSupplement(ctx) {
  const f = ctx.suppForm;
  const times = f.times.map((t, i) => `<div class="row time-row"><input class="input" type="time" data-input="supp-time" data-idx="${i}" value="${esc(t)}" aria-label="Час прийому ${i + 1}">${f.times.length > 1 ? `<button type="button" class="icon-btn" data-action="supp-time-del" data-idx="${i}" aria-label="Прибрати час">${icon('close')}</button>` : ''}</div>`).join('');
  const days = [1, 2, 3, 4, 5, 6, 0].map((d) => `<button type="button" class="chip${f.days.includes(d) ? ' active' : ''}" data-action="supp-day" data-value="${d}" aria-pressed="${f.days.includes(d)}">${DOW_SHORT[d]}</button>`).join('');
  const body = `
    <label class="field"><span>Назва</span><input class="input" type="text" maxlength="60" data-input="supp-field" data-key="name" value="${esc(f.name)}" placeholder="Креатин" autocomplete="off"></label>
    <label class="field"><span>Доза (необовʼязково)</span><input class="input" type="text" maxlength="40" data-input="supp-field" data-key="dose" value="${esc(f.dose)}" placeholder="5 г" autocomplete="off"></label>
    <div class="field"><span>Час прийому</span><div class="stack">${times}</div>
      ${f.times.length < 4 ? `<button type="button" class="btn btn-ghost" data-action="supp-time-add">${icon('plus')} Ще один прийом</button>` : ''}</div>
    <div class="field"><span>Дні</span><div class="days-row">${days}</div>
      <div class="row"><button type="button" class="btn btn-ghost grow" data-action="supp-days" data-value="all">Щодня</button><button type="button" class="btn btn-ghost grow" data-action="supp-days" data-value="work">Будні</button></div></div>
    <label class="field"><span>Нотатка (необовʼязково)</span><input class="input" type="text" maxlength="200" data-input="supp-field" data-key="notes" value="${esc(f.notes)}" placeholder="Після їжі, з водою" autocomplete="off"></label>
    <div class="set-line"><div class="lbl">Активна<small>Вимкніть, щоб тимчасово не показувати в списку на день</small></div><label class="switch"><input type="checkbox" data-change="supp-active"${f.active ? ' checked' : ''} aria-label="Активна"><span></span></label></div>`;
  const foot = `<button type="button" class="btn btn-primary btn-block" data-action="supp-save">${f.id ? 'Зберегти зміни' : 'Додати добавку'}</button>
    <button type="button" class="btn btn-block" data-action="modal-close">Скасувати</button>`;
  return modalShell(f.id ? 'Змінити добавку' : 'Нова добавка', body, foot);
}

/** «Сьогодні» card on the workout home screen: supplements checklist and last night's sleep. */
function renderTodayCard(input) {
  const ctx = daily(input);
  const day = supplementDay(ctx.supplements, ctx.supplementLogs, ctx.today);
  const night = ctx.sleep.find((n) => n.date === ctx.today);
  if (!day.total && !ctx.supplements.length && !ctx.sleep.length && night === undefined) {
    return `<section class="card today-card" aria-label="Сьогодні">
      <div class="row-between"><h2>Сон і добавки</h2></div>
      <p class="muted small">Записуйте сон і відмічайте прийом добавок — це допомагає бачити, як відновлення впливає на тренування.</p>
      <div class="row"><button type="button" class="btn grow" data-action="profile-open" data-sub="sleep">Записати сон</button><button type="button" class="btn grow" data-action="profile-open" data-sub="supps">Додати добавки</button></div>
    </section>`;
  }
  return `<section class="card today-card" aria-label="Сьогодні">
      <div class="row-between"><h2>Сьогодні</h2>${day.total ? `<b class="supp-count">Добавки ${day.taken}/${day.total}</b>` : ''}</div>
      ${night
    ? `<button type="button" class="today-line" data-action="profile-open" data-sub="sleep"><span>Сон: <b>${esc(fmtDuration(night.minutes))}</b>${night.quality ? `, ${esc(SLEEP_QUALITY[night.quality].toLowerCase())}` : ''}</span><span class="accent">${icon('chevR')}</span></button>`
    : '<button type="button" class="today-line" data-action="profile-open" data-sub="sleep"><span>Сон минулої ночі не записано</span><span class="accent">Записати</span></button>'}
      ${day.total ? `<div class="supp-list">${day.items.map((i) => suppCheckItem(i, true)).join('')}</div>` : ''}
    </section>`;
}

// ============================================================ PROFILE

export const APP_VERSION = '2.17.0';

// ------------------------------------------------------ Telegram bot (2.1.0)

let tzCache = null;
/** IANA time zones for the picker (Intl.supportedValuesOf when available). */
export function timeZoneList(current) {
  if (!tzCache) {
    try { tzCache = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []; } catch { tzCache = []; }
    if (!tzCache.length) tzCache = ['Europe/Kyiv', 'Europe/Warsaw', 'Europe/Berlin', 'Europe/London', 'America/New_York', 'Asia/Tbilisi', 'UTC'];
  }
  return current && !tzCache.includes(current) ? [current, ...tzCache] : tzCache;
}

function fmtSyncTime(iso) {
  if (!iso) return 'ще не було';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'ще не було';
  return d.toLocaleString('uk-UA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** «Копія на сервері» inside «Резервні копії». */
export function renderCloud(tg) {
  const c = tg && tg.cloud;
  if (!tg || tg.phase === 'off') return '';
  let body;
  if (!tg.linked) body = '<p class="muted small">Підключіть Telegram у розділі вище — і тренування зберігатимуться на сервері самі. На новому телефоні досить знову підключити той самий Telegram.</p>';
  else if (!c || !c.supported) body = '<p class="muted small">Сервер зараз недоступний або ще не вміє зберігати копії.</p>';
  else if (c.offer) {
    body = `<p class="small">Знайдено копію: ${c.offer.workouts} ${plural(c.offer.workouts, 'тренування', 'тренування', 'тренувань')}, ${esc(fmtSyncTime(c.offer.savedAt))}.</p>
      <div class="row"><button type="button" class="btn btn-primary grow" data-action="cloud-restore" data-date="${esc(c.offer.date)}">Відновити</button><button type="button" class="btn grow" data-action="cloud-skip">Не потрібно</button></div>`;
  } else {
    body = `<p class="small">${c.savedAt ? `<b class="ok">Зберігається автоматично.</b> Остання копія: ${esc(fmtSyncTime(c.savedAt))}, ${c.workouts} ${plural(c.workouts, 'тренування', 'тренування', 'тренувань')}.` : 'Копія збережеться автоматично після першого тренування.'}</p>
      <div class="row"><button type="button" class="btn grow" data-action="cloud-save"${c.busy ? ' disabled' : ''}>Зберегти зараз</button><button type="button" class="btn grow" data-action="cloud-list">Відновити</button></div>
      <p class="muted tiny">Зберігаються копії за останні 7 днів із записами. Якщо відключити Telegram, вони видаляються.</p>`;
  }
  return `<div class="stack cloud-box"><h3>На сервері</h3>${body}${c && c.error ? `<p class="tg-error small" role="alert">${esc(c.error)}</p>` : ''}</div>`;
}

/** Which day to restore. */
export function modalCloudList(list) {
  const rows = list.map((b) => `<button type="button" class="btn btn-block" data-action="cloud-restore" data-date="${esc(b.date)}">${esc(fmtSyncTime(b.savedAt))} · ${b.workouts} ${plural(b.workouts, 'тренування', 'тренування', 'тренувань')}</button>`).join('');
  return modalShell('Копії на сервері', `<div class="stack">${rows || '<p class="muted">На сервері ще немає копій.</p>'}</div>`,
    '<button type="button" class="btn btn-block" data-action="modal-close">Закрити</button>');
}

/** Card «Telegram-бот та нагадування»: off / idle / waiting / linked. */
export function renderTelegram(tg) {
  const head = '<h2>Telegram-бот та нагадування</h2>';
  const err = tg && tg.error ? `<p class="tg-error small" role="alert">${esc(tg.error)}</p>` : '';
  if (!tg || tg.phase === 'off') {
    return `<div class="card stack tg-card" id="telegram">${head}
      <p class="muted small">Telegram-бот ще не налаштований для цієї копії FitTrack. Усе інше працює як завжди.</p></div>`;
  }
  if (tg.phase === 'idle') {
    return `<div class="card stack tg-card" id="telegram">${head}
      <p class="muted small">Нагадування про тренування, добавки й сон, а також статистика й рекорди — прямо в Telegram. Без паролів: одна кнопка і Start у боті.</p>
      <button type="button" class="btn btn-primary btn-block" data-action="tg-connect"${tg.busy ? ' disabled' : ''}>${tg.busy ? 'Підключаємо…' : 'Підключити Telegram'}</button>
      ${err}</div>`;
  }
  if (tg.phase === 'waiting') {
    return `<div class="card stack tg-card" id="telegram">${head}
      <p class="small">Відкрийте Telegram і натисніть <b>Start</b> (Почати) у чаті з ботом. Посилання одноразове й діє 15 хвилин.</p>
      ${tg.linkUrl ? `<a class="btn btn-primary btn-block" href="${esc(tg.linkUrl)}" target="_blank" rel="noopener noreferrer">Відкрити Telegram</a>` : ''}
      <div class="tg-wait" aria-live="polite">${tg.polling ? '<span class="spinner" aria-hidden="true"></span><span>Очікуємо підтвердження…</span>' : '<span>Ще не підтверджено. Натиснули Start? Поверніться сюди — статус оновиться.</span>'}</div>
      <button type="button" class="btn btn-block" data-action="tg-cancel">Скасувати</button>
      ${err}</div>`;
  }
  const rows = NOTIF_TYPES.map((type) => {
    const n = tg.notify[type];
    const [label, hint] = NOTIF_LABELS[type];
    return `<div class="set-line tg-line"><div class="lbl">${esc(label)}<small>${esc(hint)}</small></div>
      <div class="tg-ctrl"><input class="input tg-time" type="time" data-change="tg-time" data-key="${type}" value="${esc(n.time)}" aria-label="${esc(`Час: ${label}`)}"${n.on ? '' : ' disabled'}>
      <label class="switch"><input type="checkbox" data-change="tg-on" data-key="${type}"${n.on ? ' checked' : ''} aria-label="${esc(label)}"><span></span></label></div></div>`;
  }).join('');
  const zones = timeZoneList(tg.timezone).map((z) => `<option value="${esc(z)}"${!tg.tzAuto && z === tg.timezone ? ' selected' : ''}>${esc(z)}</option>`).join('');
  return `<div class="card stack tg-card" id="telegram">${head}
    <div class="tg-status"><span class="tg-dot${tg.active ? '' : ' warn'}" aria-hidden="true"></span><b class="${tg.active ? 'ok' : ''}">Підключено</b>${tg.telegramName ? `<span class="muted small">· ${esc(tg.telegramName)}</span>` : ''}</div>
    <p class="muted tiny">Синхронізовано: ${esc(fmtSyncTime(tg.lastSyncAt))}${tg.pending ? ' · є зміни, що чекають на мережу' : ''}</p>
    ${tg.active ? '' : '<p class="tg-warn small">Бот зупинив нагадування: схоже, його заблоковано в Telegram. Відкрийте чат із ботом і натисніть Start — нагадування відновляться.</p>'}
    ${rows}
    <label class="field"><span>Часовий пояс</span><select class="input" data-change="tg-tz"><option value="auto"${tg.tzAuto ? ' selected' : ''}>${esc(`Автоматично (${tg.detectedTz})`)}</option>${zones}</select></label>
    <div class="row">
      <button type="button" class="btn grow" data-action="tg-sync"${tg.busy ? ' disabled' : ''}>Синхронізувати зараз</button>
      <button type="button" class="btn btn-danger grow" data-action="tg-disconnect"${tg.busy ? ' disabled' : ''}>Відключити Telegram</button>
    </div>
    ${err}</div>`;
}

/** Collapsible profile section; its open state survives re-renders. */
function fold(ctx, id, title, summary, body) {
  const open = ctx.folds && ctx.folds.has(id);
  return `<details class="card fold" data-fold="${esc(id)}"${open ? ' open' : ''}>
      <summary><span class="fold-name">${esc(title)}</span><span class="fold-sum">${summary}</span></summary>
      <div class="fold-body stack">${body}</div>
    </details>`;
}

export function renderProfile(input) {
  const ctx = daily(input);
  return `
    <div class="screen-head"><div><h1>Заміри</h1><p class="screen-date">Тіло, сон і добавки</p></div>
      <button type="button" class="hm-gear" data-action="settings-open" aria-label="Налаштування">${icon('gear')}</button></div>
    <div class="subtabs">${seg([['body', 'Тіло'], ['sleep', 'Сон'], ['supps', 'Добавки']], ctx.profileSub, 'profile-sub')}</div>
    ${ctx.profileSub === 'sleep' ? renderSleep(ctx) : ctx.profileSub === 'supps' ? renderSupplements(ctx) : renderMeasurements(ctx)}`;
}

/** Handle and plates of the user's own dumbbells: in the settings and right in the plate sheet. */
function dbSetup(s) {
  const cells = DB_PLATE_SIZES.map((p) => `
    <div class="plate-cell"><b>${esc(fmtNum(Number(p), 2))} кг</b><span class="muted tiny">штук:</span>
      <div class="mini-stepper"><button type="button" data-action="db-plate" data-plate="${p}" data-delta="-2" aria-label="Менше блинів по ${esc(fmtNum(Number(p), 2))} кг">−</button><span>${s.dbPlates[p]}</span><button type="button" data-action="db-plate" data-plate="${p}" data-delta="2" aria-label="Більше блинів по ${esc(fmtNum(Number(p), 2))} кг">+</button></div></div>`).join('');
  return `
      <div class="set-line"><div class="lbl">Гриф із гайками, кг<small>Якщо пишете лише вагу блинів, поставте 0</small></div><div class="mini-stepper wide"><button type="button" data-action="db-handle" data-delta="-0.5" aria-label="Легший гриф">−</button><span class="small">${esc(fmtNum(s.dbHandleKg, 1))}</span><button type="button" data-action="db-handle" data-delta="0.5" aria-label="Важчий гриф">+</button></div></div>
      <p class="muted small">Скільки всього блинів для гантелей. На пару гантелей потрібно по 4 однакових.</p>
      <div class="plates-grid">${cells}</div>`;
}

/** Everything that is set once: opens with the gear on the home screen and on «Заміри». */
export function renderSettings(input) {
  const ctx = daily(input);
  const s = ctx.settings;
  const plates = PLATE_SIZES.map((p) => `
    <div class="plate-cell"><b>${esc(fmtNum(Number(p), 2))} кг</b><span class="muted tiny">пар: </span>
      <div class="mini-stepper"><button type="button" data-action="plate-inv" data-plate="${p}" data-delta="-1" aria-label="Менше">−</button><span>${s.plates[p]}</span><button type="button" data-action="plate-inv" data-plate="${p}" data-delta="1" aria-label="Більше">+</button></div></div>`).join('');
  const days = [1, 2, 3, 4, 5, 6, 0].map((d) => `<button type="button" class="chip${s.schedule.includes(d) ? ' active' : ''}" data-action="sched" data-value="${d}" aria-pressed="${s.schedule.includes(d)}">${DOW_SHORT[d]}</button>`).join('');
  const sw = (key, label, hint) => `<div class="set-line"><div class="lbl">${esc(label)}${hint ? `<small>${esc(hint)}</small>` : ''}</div><label class="switch"><input type="checkbox" data-change="set-bool" data-key="${key}"${s[key] ? ' checked' : ''} aria-label="${esc(label)}"><span></span></label></div>`;
  const restLine = (key, label) => `<div class="set-line"><div class="lbl">${esc(label)}</div><div class="mini-stepper wide"><button type="button" data-action="set-step" data-key="${key}" data-delta="-15" aria-label="Менше">−</button><span class="small">${s[key]} с</span><button type="button" data-action="set-step" data-key="${key}" data-delta="15" aria-label="Більше">+</button></div></div>`;
  return `
    <div class="wk-topbar"><button type="button" class="back-btn" data-action="settings-back">${icon('chevL')} Назад</button></div>
    <div class="screen-head"><div><h1>Налаштування</h1></div></div>
    ${renderTelegram(ctx.tg)}
    <div class="card">
      <h2>Вигляд та одиниці</h2>
      <div class="set-line"><div class="lbl">Темна тема<small>Для залу з приглушеним світлом</small></div><label class="switch"><input type="checkbox" data-change="theme-dark"${s.theme === 'dark' ? ' checked' : ''} aria-label="Темна тема"><span></span></label></div>
      <div class="set-line"><div class="lbl">Одиниці ваги</div>${seg([['kg', 'кг'], ['lbs', 'lbs']], s.units, 'set', 'units')}</div>
    </div>
    <div class="card">
      <h2>Гантелі</h2>
      <p class="muted small">Як вводити вагу у вправах із двома гантелями. «За 1 гантелю» — пишіть число з гантелі (наприклад 15), застосунок сам порахує 30 кг для тоннажу та 1ПМ.</p>
      <div class="set-line seg-line">${seg([['single', 'За 1 гантелю'], ['total', 'Сума двох']], s.dumbbellInputMode, 'set', 'dumbbellInputMode')}</div>
      ${sw('dbAdjustable', 'Розбірні гантелі', 'Підкаже, які блини поставити й що перекрутити')}
      ${s.dbAdjustable ? `${dbSetup(s)}
      <p class="muted small">Кнопки − / + і підказки ваги враховують лише те, що можна зібрати з цих блинів.</p>` : `
      <div class="set-line"><div class="lbl">Крок гантелей, кг<small>Кнопки − / + і підказка ваги</small></div>${seg([[1, '1'], [2, '2'], [2.5, '2,5'], [5, '5']], s.dumbbellStepKg, 'set', 'dumbbellStepKg')}</div>`}
    </div>
    <div class="card">
      <h2>Таймер відпочинку та звук</h2>
      ${restLine('restCompound', 'Базові вправи')}
      ${restLine('restIsolation', 'Ізолюючі вправи')}
      ${restLine('restSuperset', 'Суперсети (після пари)')}
      ${sw('askEffort', 'Питати, як пройшов підхід', 'Легко / нормально / важко — для точної підказки ваги')}
      ${sw('sound', 'Звуковий сигнал', 'Три короткі сигнали')}
      ${sw('vibration', 'Вібрація', 'Не підтримується на iPhone')}
      ${sw('wakeLock', 'Не вимикати екран', 'Під час активного тренування')}
    </div>
    <div class="card stack">
      <h2>Розклад тренувань</h2>
      <div class="days-row">${days}</div>
      <p class="muted small">Ціль серії: ${Math.max(1, s.schedule.length)} ${plural(Math.max(1, s.schedule.length), 'тренування', 'тренування', 'тренувань')} на тиждень. Пропуски в календарі рахуються лише для обраних днів.</p>
    </div>
    <h3 class="fold-title">Додатково</h3>
    ${fold(ctx, 'plates', 'Штанга та блини', `Гриф ${esc(fmtNum(s.barbellKg))} кг`, `
      <div class="set-line"><div class="lbl">Вага грифа, кг</div>${seg([[20, '20'], [15, '15'], [10, '10'], [7, '7']], s.barbellKg, 'set', 'barbellKg')}</div>
      <p class="muted small">Скільки пар блинів доступно (для калькулятора):</p>
      <div class="plates-grid">${plates}</div>`)}
    ${fold(ctx, 'backup', 'Резервні копії', ctx.tg && ctx.tg.cloud && ctx.tg.cloud.on && ctx.tg.cloud.savedAt ? `На сервері: ${esc(fmtSyncTime(ctx.tg.cloud.savedAt))}` : ctx.lastExport ? `Останній експорт: ${esc(new Date(ctx.lastExport).toLocaleDateString('uk-UA'))}` : 'Експорт / імпорт .json', `
      ${renderCloud(ctx.tg)}
      ${ctx.tg && ctx.tg.phase !== 'off' ? '<h3>У файлі</h3>' : ''}
      <p class="muted small">Файл .json можна відновити на будь-якому пристрої, навіть без Telegram.</p>
      <div class="row">
        <button type="button" class="btn btn-primary grow" data-action="export">Експорт .json</button>
        <button type="button" class="btn grow" data-action="import">Імпорт .json</button>
      </div>
      <p class="muted small">Фото прогресу мають окрему копію: «Заміри» → «Фото прогресу».</p>
      ${ctx.lastExport ? `<p class="muted tiny">Останній експорт: ${esc(new Date(ctx.lastExport).toLocaleString('uk-UA'))}</p>` : ''}`)}
    ${fold(ctx, 'table', 'Таблиця для Excel', 'Файл .xlsx', `
      <p class="muted small">Файл .xlsx для Excel або Google Таблиць: тренування, кожен підхід і рекорди. Щоб перенести дані на інший телефон, потрібна резервна копія, а не таблиця.</p>
      <button type="button" class="btn btn-block" data-action="table-open">Зробити таблицю</button>`)}
    ${ctx.serverAvailable ? fold(ctx, 'sync', 'Синхронізація з сервером', 'Сервер доступний', `
        <label class="field"><span>Токен (якщо задано BACKUP_TOKEN на сервері)</span><input class="input" type="password" autocomplete="off" data-change="token" value="${esc(s.serverToken)}"></label>
        <div class="row">
          <button type="button" class="btn grow" data-action="server-push">Надіслати на сервер</button>
          <button type="button" class="btn grow" data-action="server-pull">Завантажити з сервера</button>
        </div>`) : ''}
    ${fold(ctx, 'data', 'Дані та версія', `FitTrack ${APP_VERSION}`, `
      <div class="set-line"><div class="lbl">Тренувань</div><b>${ctx.workouts.length}</b></div>
      <div class="set-line"><div class="lbl">Ночей сну</div><b>${ctx.sleep.length}</b></div>
      <div class="set-line"><div class="lbl">Добавок</div><b>${ctx.supplements.length}</b></div>
      <div class="set-line"><div class="lbl">Власних вправ</div><b>${ctx.allExercises.filter((e) => e.custom).length}</b></div>
      <div class="set-line"><div class="lbl">Вправ у базі</div><b>${ctx.allExercises.length}</b></div>
      <div class="set-line"><div class="lbl">Версія</div><span class="muted">FitTrack ${APP_VERSION}</span></div>`)}
    ${fold(ctx, 'media', 'Анімації вправ', 'Для залу без інтернету', `
      <p class="muted small">Анімації вправ завантажуються з інтернету й запамʼятовуються після першого перегляду. Щоб усі вони працювали в залі без мережі, збережіть їх заздалегідь через Wi-Fi (≈ 20 МБ).</p>
      <button type="button" class="btn btn-block" data-action="media-offline">Зберегти всі анімації на телефон</button>
      <p class="muted tiny">Анімації ${esc(MEDIA_ATTRIBUTION)} — <a href="${esc(MEDIA_ATTRIBUTION_URL)}" target="_blank" rel="noopener noreferrer">gymvisual.com</a></p>`)}`;
}

// ============================================================= MODALS

export function modalShell(title, body, foot = '') {
  return `<div class="modal-sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="modal-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn plain" data-action="modal-close" aria-label="Закрити">${icon('close')}</button></div>
    <div class="modal-body">${body}</div>
    ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
  </div>`;
}

function phaseBox(ex, ctx, hidden = false) {
  return `<div class="phase-box${hidden ? ' media-fallback' : ''}"${hidden ? ' hidden' : ''}>
      ${phaseSVG(ex.anim, 0, 'Анімація фаз руху', { load: exerciseLoad(ex) })}
      ${seg([['0', 'Вихідне положення'], ['auto', '▶ Рух'], ['1', 'Пікове скорочення']], ctx.phaseMode, 'phase')}
    </div>`;
}

/** Animated demonstration: library animation when available (online or cached), our figure otherwise. */
function techVisual(ex, ctx) {
  const media = exerciseMedia(ex.id);
  if (!media) return phaseBox(ex, ctx);
  return `<figure class="media-box">
      <img class="ex-media" src="${esc(media.gif)}" alt="Анімація виконання: ${esc(ex.name)}" width="180" height="180" decoding="async" data-media-fallback>
      <figcaption class="media-credit">Анімація <a href="${esc(MEDIA_ATTRIBUTION_URL)}" target="_blank" rel="noopener noreferrer">${esc(MEDIA_ATTRIBUTION)}</a></figcaption>
      ${phaseBox(ex, ctx, true)}
    </figure>`;
}

export function modalTechnique(ctx, ex) {
  const fav = ctx.favorites.has(ex.id);
  const inWorkout = Boolean(ctx.draft && ctx.draft.exercises.some((e) => e.exerciseId === ex.id));
  const note = ctx.notes && ctx.notes.get(ex.id);
  const alts = ex.alternatives.map((id) => ctx.getEx(id)).filter(Boolean);
  const muscles = (list) => list.map((m) => esc(MUSCLES[m])).join(', ');
  const body = `
    <div class="row wrap">
      <span class="chip">${esc(EQUIPMENT[ex.equipment])}</span>
      ${ex.equipment === 'dumbbells' ? `<span class="chip">${ex.dumbbellMode === 'pair' ? 'Дві гантелі (×2)' : 'Одна гантель'}</span>` : ''}
      <span class="chip">${ex.compound ? 'Базова' : 'Ізолююча'}</span>
      ${ex.perSide ? '<span class="chip">На кожну сторону</span>' : ''}
      ${ex.measure === 'time' ? '<span class="chip">На час</span>' : ''}
      ${ex.measure === 'cardio' ? '<span class="chip">Хвилини та кілометри</span>' : ''}
    </div>
    ${techVisual(ex, ctx)}
    ${note ? `<p class="ex-note static">${icon('pencil')} <span>${esc(note)}</span></p>` : ''}
    <a class="btn btn-block yt-btn" href="${esc(youtubeLink(ex))}" target="_blank" rel="noopener noreferrer"><svg class="yt-ic" viewBox="0 0 26 18" aria-hidden="true"><rect width="26" height="18" rx="5" fill="#ff0033"/><path d="M10.5 5v8l7-4z" fill="#fff"/></svg>Дивитись техніку на YouTube</a>
    <div>
      <h3>Техніка виконання</h3>
      ${ex.steps.length ? `<ol class="steps">${ex.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : '<p class="muted">Кроки не додано.</p>'}
    </div>
    <div>
      <h3>Цільові мʼязи</h3>
      <div class="tech-bodies">${exerciseBodies(ex)}</div>
      <p class="small muscle-legend"><span><i class="mdot primary"></i><b>Основні:</b> ${muscles(ex.primary)}</span>${(ex.focus || []).length ? `<span><i class="mdot focus"></i><b>Акцент:</b> ${ex.focus.map((p) => esc(PARTS[p].name)).join(', ')}</span>` : ''}${ex.secondary.length ? `<span><i class="mdot secondary"></i><b>Допоміжні:</b> ${muscles(ex.secondary)}</span>` : ''}</p>
    </div>
    ${alts.length ? `<div><h3>Чим замінити</h3><div class="pick-list">${alts.map((a) => `<button type="button" class="pick-item" data-action="tech" data-ex="${esc(a.id)}">${thumbVisual(a)}<span>${esc(a.name)}<small>${esc(EQUIPMENT[a.equipment])}</small></span></button>`).join('')}</div></div>` : ''}`;
  const foot = `
    <button type="button" class="btn fav-btn${fav ? ' on' : ''}" data-action="fav" data-ex="${esc(ex.id)}">${icon('star')}${fav ? 'В обраному' : 'В обране'}</button>
    ${inWorkout ? '<button type="button" class="btn btn-primary" data-action="modal-close">Повернутися до тренування</button>' : `<button type="button" class="btn btn-primary" data-action="tech-add" data-ex="${esc(ex.id)}">${ctx.draft ? 'Додати до тренування' : 'Почати з цією вправою'}</button>`}
    ${ex.custom ? `<button type="button" class="btn" data-action="custom-edit" data-ex="${esc(ex.id)}">Редагувати вправу</button><button type="button" class="btn btn-danger" data-action="custom-delete" data-ex="${esc(ex.id)}">Видалити вправу</button>` : ''}`;
  return modalShell(ex.name, body, foot);
}

export function modalPicker(ctx) {
  const p = ctx.picker;
  const title = p.purpose === 'replace' ? 'Замінити вправу' : 'Додати вправу';
  const chips = [['all', 'Усі'], ['dumbbells', 'Гантелі'], ['kettlebells', 'Гирі'], ['machines', 'Тренажери'], ['barbell', 'Штанга'], ['bodyweight', 'Власна вага'], ['cardio', 'Кардіо']]
    .map(([id, label]) => `<button type="button" class="chip${p.equip === id ? ' active' : ''}" data-action="pick-equip" data-value="${id}">${esc(label)}</button>`).join('');
  const body = `
    <input class="input" type="search" placeholder="Пошук…" data-input="pick-search" value="${esc(p.query)}" aria-label="Пошук вправи" autocomplete="off">
    <div class="hscroll">${chips}</div>
    <div data-role="pick-results">${renderPickResults(ctx)}</div>`;
  return modalShell(title, body);
}

function pickItem(ex) {
  return `<button type="button" class="pick-item" data-action="pick" data-ex="${esc(ex.id)}">${thumbVisual(ex)}<span>${esc(ex.name)}<small>${esc(equipmentNote(ex))}</small></span></button>`;
}

function pickList(ctx) {
  const p = ctx.picker;
  const q = p.query.trim().toLowerCase();
  return ctx.allExercises.filter((ex) => (p.equip === 'all' || ex.equipment === p.equip) && (!q || ex.name.toLowerCase().includes(q)));
}

export function renderPickResults(ctx) {
  const p = ctx.picker;
  const q = p.query.trim().toLowerCase();
  let suggested = '';
  if (p.purpose === 'replace' && p.suggestions && p.suggestions.length && !q) {
    suggested = `<h3>Рекомендовані аналоги</h3><div class="pick-list">${p.suggestions.map(pickItem).join('')}</div><h3>Усі вправи</h3>`;
  }
  const list = pickList(ctx).slice(0, shownCount(p));
  return `${suggested}<div class="pick-list" data-more="picker">${list.length ? list.map(pickItem).join('') : '<p class="muted">Нічого не знайдено.</p>'}</div>`;
}

export function modalPlates(ctx, targetKg) {
  const s = ctx.settings;
  const r = calcPlates(targetKg, s.barbellKg, s.plates);
  const units = s.units;
  const list = r.perSide.length
    ? r.perSide.map((p) => `<span class="plate-chip"><i class="p${String(p).replace('.', '-')}"></i>${esc(fmtNum(p, 2))}</span>`).join('')
    : '<span class="muted">Лише гриф</span>';
  const body = `
    <div class="se-row"><span class="se-label">Ціль<br><span class="tiny">${unitLabel(units)}</span></span>
      <div class="stepper">
        <button type="button" class="st-btn" data-action="plate-step" data-delta="-5">−5</button>
        <button type="button" class="st-btn" data-action="plate-step" data-delta="-2.5">−2,5</button>
        <input class="st-val" type="number" inputmode="decimal" step="any" min="0" data-input="plate-target" value="${esc(String(round(toDisplay(targetKg, units), 2)))}" aria-label="Цільова вага">
        <button type="button" class="st-btn" data-action="plate-step" data-delta="2.5">+2,5</button>
        <button type="button" class="st-btn" data-action="plate-step" data-delta="5">+5</button>
      </div></div>
    <div data-role="plate-result">${plateResult(ctx, r, list)}</div>`;
  return modalShell('Калькулятор блинів', body, `<button type="button" class="btn btn-primary" data-action="plates-apply">Записати ${esc(fmtWeight(r.achievedKg, units))} у підхід</button>`);
}

function plateResult(ctx, r, list) {
  const units = ctx.settings.units;
  return `
    ${plateSVG(r.perSide, 'Схема завантаження штанги')}
    <p><b>На кожну сторону:</b></p>
    <div class="plate-legend">${list}</div>
    <p class="small">Гриф ${esc(fmtWeight(ctx.settings.barbellKg, units))} · разом <b>${esc(fmtWeight(r.achievedKg, units))}</b></p>
    ${r.exact ? '' : `<p class="small accent">Точно зібрати не вдається з наявних блинів: бракує ${esc(fmtWeight(r.remainderKg, units))}.</p>`}
    <p class="muted tiny">Блини вказані в кілограмах (змінити: «Налаштування» → «Штанга та блини»).</p>`;
}

export function renderPlateResult(ctx, targetKg) {
  const r = calcPlates(targetKg, ctx.settings.barbellKg, ctx.settings.plates);
  const list = r.perSide.length
    ? r.perSide.map((p) => `<span class="plate-chip"><i class="p${String(p).replace('.', '-')}"></i>${esc(fmtNum(p, 2))}</span>`).join('')
    : '<span class="muted">Лише гриф</span>';
  return plateResult(ctx, r, list);
}

/** Plates for a plate-loaded dumbbell; p: { kg } — the weight of one dumbbell. */
export function modalDbPlates(ctx, p, ex) {
  const s = ctx.settings;
  if (!s.dbAdjustable) {
    return modalShell('Блини на гантель', `
      <p>Якщо ваші гантелі розбірні, FitTrack покаже, які блини поставити з кожного боку та що перекрутити до наступної вправи.</p>
      ${dbSetup(s)}`, '<button type="button" class="btn btn-primary" data-action="db-on">Увімкнути підказки</button>');
  }
  const r = dumbbellPlates(p.kg, ex, s, ctx.loaded || []);
  const one = ex.dumbbellMode === 'pair' ? 'Одна гантель' : 'Гантель';
  const near = [r.below, r.above].filter(Boolean).map((w) => `<button type="button" class="btn grow" data-action="db-near" data-value="${w}">${esc(fmtWeight(w, s.units))}</button>`).join('');
  const ch = r.exact && ctx.loaded ? plateChange(ctx.loaded, r.perSide) : null;
  const result = r.exact ? `
    ${dumbbellSVG(r.perSide, `Гантель, з кожного боку: ${sideText(r.perSide) || 'без блинів'}`)}
    <p><b>З кожного боку${ex.dumbbellMode === 'pair' ? ' обох гантелей' : ''}:</b></p>
    <div class="plate-legend">${r.perSide.length ? r.perSide.map((w) => `<span class="plate-chip">${esc(fmtNum(w, 2))} кг</span>`).join('') : '<span class="muted">Лише гриф</span>'}</div>
    ${ch && (ch.add.length || ch.remove.length) ? `<p class="small">Зараз на гантелі інше: ${[ch.remove.length ? `зніміть ${esc(sideText(ch.remove))}` : '', ch.add.length ? `додайте ${esc(sideText(ch.add))}` : ''].filter(Boolean).join(', ')}.</p>` : ''}`
    : `<p><b>${esc(fmtWeight(p.kg, s.units))} з ваших блинів не зібрати.</b>${near ? ' Найближче:' : ' Перевірте вагу грифа та кількість блинів нижче.'}</p>${near ? `<div class="row">${near}</div>` : ''}`;
  return modalShell('Блини на гантель', `
    <div class="db-step"><button type="button" class="st-btn" data-action="db-step" data-delta="-1" aria-label="Легше">−</button>
      <div class="db-kg"><b>${esc(fmtWeight(p.kg, s.units))}</b><span>${one}, разом із грифом</span></div>
      <button type="button" class="st-btn" data-action="db-step" data-delta="1" aria-label="Важче">+</button></div>
    <div class="stack">${result}</div>
    <details class="mload-fold" data-fold="dbsetup"${ctx.folds && ctx.folds.has('dbsetup') ? ' open' : ''}><summary>Мій гриф і блини</summary>${dbSetup(s)}</details>`,
  `<button type="button" class="btn btn-primary" data-action="plates-apply"${r.exact ? '' : ' disabled'}>Записати ${esc(fmtWeight(p.kg, s.units))}</button>`);
}

/** Copy of the progress photos as one .zip file. */
export function modalPhotosFile(share) {
  return modalShell('Копія фото', `
    <p>${share.url ? `Готово: ${share.count} фото в одному файлі, ${esc(fmtNum(Math.max(0.1, share.size / 1e6), 1))} МБ.` : 'Готуємо файл…'}</p>
    <p class="muted small">Це архів .zip зі звичайними фото, його можна відкрити й на комп’ютері. На новому телефоні: «Заміри» → «Фото прогресу» → «Відновити».</p>
    <p class="muted small">Архів без пароля, тому зберігайте його там, де його бачите лише ви.</p>`,
  share.url ? `<a class="btn${share.canShare ? '' : ' btn-primary'}" href="${esc(share.url)}" download="${esc(share.name)}" data-action="photos-saved">Зберегти</a>${share.canShare ? `<button type="button" class="btn btn-primary" data-action="share-send">${icon('share')} Надіслати</button>` : ''}` : '');
}

export function modalConfirm({ title, text, confirmLabel = 'Так', danger = false }) {
  return modalShell(title, `<p>${esc(text)}</p>`,
    `<button type="button" class="btn" data-action="modal-close">Скасувати</button><button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-action="confirm-yes">${esc(confirmLabel)}</button>`);
}

export function modalImport(info) {
  const { stats, counts, exportedAt, source, empty } = info;
  const parts = [
    [counts.workouts, 'тренування', 'тренування', 'тренувань'], [counts.measurements, 'замір', 'заміри', 'замірів'],
    [counts.customExercises, 'власна вправа', 'власні вправи', 'власних вправ'], [counts.programs, 'програма', 'програми', 'програм'],
    [counts.sleep, 'ніч сну', 'ночі сну', 'ночей сну'], [counts.supplements, 'добавка', 'добавки', 'добавок'],
  ].filter(([n]) => n > 0).map(([n, ...words]) => `${n} ${plural(n, ...words)}`);
  const from = `
    <p class="small">Джерело: <b>${esc(source)}</b>${exportedAt ? ` · створено ${esc(new Date(exportedAt).toLocaleString('uk-UA'))}` : ''}</p>
    <p class="small muted">У копії: ${parts.join(', ') || 'лише налаштування'}.</p>`;
  if (empty) {
    return modalShell('Відновлення з копії', `${from}
      <p class="small">На цьому пристрої ще немає записів, тому відновиться все: історія, програми, розклад і налаштування.</p>`, `
      <button type="button" class="btn btn-primary btn-block" data-action="import-apply" data-mode="overwrite">Відновити все</button>
      <button type="button" class="btn btn-block" data-action="modal-close">Скасувати</button>`);
  }
  const body = `${from}
    <h3>Якщо обрати розумне злиття</h3>
    <div class="merge-stats">
      <div><b>${stats.added}</b><span class="muted small">нових</span></div>
      <div><b>${stats.updated}</b><span class="muted small">оновиться</span></div>
      <div><b>${stats.unchanged}</b><span class="muted small">без змін</span></div>
      <div><b>${stats.deleted}</b><span class="muted small">видалиться</span></div>
    </div>
    <p class="small muted">Розумне злиття додає записи з копії до тих, що вже тут, без дублікатів: лишається новіша версія. Налаштування й розклад цього пристрою не зміняться. Повний перезапис видаляє все поточне й відновлює дані та налаштування з копії.</p>`;
  const foot = `
    <button type="button" class="btn btn-primary btn-block" data-action="import-apply" data-mode="merge">Розумне злиття</button>
    <button type="button" class="btn btn-danger btn-block" data-action="import-apply" data-mode="overwrite">Повний перезапис</button>
    <button type="button" class="btn btn-block" data-action="modal-close">Скасувати</button>`;
  return modalShell('Відновлення з копії', body, foot);
}

/** «Наступного разу»: exercises where every set reached the top of the range. */
function nextTime(ctx, w) {
  const rows = w.exercises.map((we) => {
    const ex = ctx.getEx(we.exerciseId);
    const tip = ex && we.target ? progressionAdvice(ex, we.target, we.sets, ctx.settings) : null;
    return tip && tip.kind === 'up' ? `<li>${esc(ex.name)} — <b>${esc(fmtWeight(tip.next, ctx.settings.units))}</b></li>` : '';
  }).filter(Boolean);
  return rows.length ? `<div><h3>Наступного разу додайте вагу</h3><ul class="small">${rows.join('')}</ul></div>` : '';
}

export function modalFinish(ctx, w, prs) {
  const stats = workoutStats(w, ctx.getEx);
  const units = ctx.settings.units;
  const prList = prs.map((p) => `<li>${esc(p)}</li>`).join('');
  const body = `
    <div class="wk-stats">
      <div class="wk-stat"><b>${esc(fmtTonnage(stats.tonnage, units))}</b><span>Тоннаж</span></div>
      <div class="wk-stat"><b>${stats.sets}</b><span>Підходи</span></div>
      <div class="wk-stat"><b>${stats.minutes} хв</b><span>Тривалість</span></div>
      ${stats.cardioMin ? `<div class="wk-stat"><b>${stats.cardioMin} хв</b><span>Кардіо${stats.km ? ` · ${esc(fmtNum(stats.km, 2))} км` : ''}</span></div>` : ''}
    </div>
    ${prList ? `<div><h3>Нові рекорди</h3><ul class="small">${prList}</ul></div>` : '<p class="muted">Чудова робота! Продовжуйте в тому ж дусі.</p>'}`;
  const step = liftedLadder(ctx.workouts, ctx.getEx).steps.filter((s) => s.workoutId === w.id).pop();
  const milestone = step ? `<div class="milestone"><small>Новий рубіж за весь час</small><b>${esc(step.name)}</b><span class="muted small">${esc(stepWeight(step))} піднято</span></div>` : '';
  return modalShell('Тренування збережено', body + milestone + nextTime(ctx, w), `<button type="button" class="btn" data-action="share-open" data-id="${esc(w.id)}">${icon('share')} Картка</button><button type="button" class="btn btn-primary" data-action="modal-close">Готово</button>`);
}

/** The workout as a picture: preview, two styles, share or save. */
export function modalShare(share) {
  const title = share.title || 'Картка тренування';
  const preview = share.url
    ? `<img class="share-preview" src="${esc(share.url)}" alt="${esc(title)}" width="1080" height="1920">`
    : '<div class="share-preview wait"><span class="muted small">Малюємо…</span></div>';
  const save = share.url ? `<a class="btn${share.canShare ? '' : ' btn-primary'}" href="${esc(share.url)}" download="${esc(share.name)}">Зберегти</a>` : '';
  const pages = share.pages && share.pages.length > 1 ? seg(share.pages, share.page, 'share-page') : '';
  return modalShell(title, `${pages}${preview}${seg(CARD_STYLES, share.style, 'share-style')}`,
    `${save}${share.canShare && share.url ? `<button type="button" class="btn btn-primary" data-action="share-send">${icon('share')} Поділитися</button>` : ''}`);
}

// ------------------------------------------------------- push-up plan

const setsText = (n) => `${n.plan.every((v) => v === n.plan[0]) && !n.plus ? `${n.plan.length} × ${n.plan[0]}` : n.plan.join(', ')}${n.plus && n.kind !== 'test' ? '+' : ''}`;
const pushTask = (n) => (n.kind === 'test' ? 'Тест: максимум за один підхід' : `${n.name}: ${setsText(n)}`);
const pushBar = (pct) => `<span class="mload-bar push-bar"><i class="hero-fill w${Math.round(pct / 5) * 5} hl-3"></i></span>`;

/** Home: the next workout of the plan. */
function renderPushCard(ctx) {
  const p = ctx.settings.pushups;
  const s = pushState(p, ctx.today);
  if (!s || ctx.draft) return '';
  const going = p.current && p.current.date === ctx.today;
  const text = s.done && !going ? `Ціль ${s.goal} досягнуто!` : going ? `Почато: ${p.current.sets.length} з ${p.current.plan.length} підходів` : s.ready ? pushTask(s.next) : `Наступне ${relativeDay(s.date, ctx.today).toLowerCase()}`;
  return `<section class="card push-card" aria-label="План віджимань"><div class="grow"><h2>Віджимання: ${s.max} → ${s.goal}</h2><p class="muted small">${esc(text)}</p></div>
      <button type="button" class="btn${(s.ready && !s.done) || going ? ' btn-primary' : ''}" data-action="push-open">${going ? 'Далі' : s.ready && !s.done ? 'Почати' : 'Відкрити'}</button></section>`;
}

/** «Програми»: the plan before it is started. */
function renderPushIntro(ctx) {
  if (ctx.settings.pushups) return '';
  return `<section class="card stack push-intro" aria-label="План віджимань"><h2>План «60 віджимань»</h2>
      <p class="muted small">3 короткі тренування на тиждень по 5–10 хвилин. План підлаштовується під ваші результати, інвентар не потрібен.</p>
      <button type="button" class="btn btn-block" data-action="push-open">Відкрити</button></section>`;
}

const bigStepper = (value, label) => `<div class="push-step"><button type="button" class="st-btn" data-action="push-add" data-value="-1" aria-label="Менше">−</button>
    <input class="push-val" type="number" inputmode="numeric" min="0" max="1000" data-input="push-value" data-change="push-value" value="${esc(String(value))}" aria-label="${esc(label)}">
    <button type="button" class="st-btn" data-action="push-add" data-value="1" aria-label="Більше">+</button></div>`;

/** push: { screen: 'start' | 'plan' | 'set' | 'rest' | 'end', value, goal, restLeft, result }. */
export function modalPushups(ctx, push) {
  const p = ctx.settings.pushups;
  const s = pushState(p, ctx.today);
  if (push.screen === 'start' || !s) {
    const goals = [...new Set([...PUSH_GOALS.filter((g) => g > push.value), push.goal])].sort((a, b) => a - b);
    return modalShell('План віджимань', `
      <div class="field"><span>Скільки віджимань робите зараз за один підхід?</span>${bigStepper(push.value, 'Віджимань зараз')}</div>
      <div class="field"><span>Ціль</span><div class="row wrap">${goals.map((g) => `<button type="button" class="chip${push.goal === g ? ' active' : ''}" data-action="push-goal" data-value="${g}" aria-pressed="${push.goal === g}">${g}</button>`).join('')}</div></div>
      <p class="muted small">Рахуйте лише чисті: груди майже торкаються підлоги, тіло пряме. Якщо виходить менше 5, почніть із віджимань від лави або з колін.</p>`,
    '<button type="button" class="btn btn-primary" data-action="push-create">Скласти план</button>');
  }
  const cur = p.current;
  if (cur && (push.screen === 'set' || push.screen === 'rest')) {
    const i = cur.sets.length;
    const test = cur.kind === 'test';
    const last = i === cur.plan.length - 1;
    const dots = cur.plan.map((v, k) => `<span class="chip${k === i ? ' active' : ''}${k < i ? ' passed' : ''}">${k < i ? cur.sets[k] : v}${cur.plus && !test && k === cur.plan.length - 1 && k >= i ? '+' : ''}</span>`).join('');
    const row = test ? '' : `<div class="row wrap push-row" aria-label="Підходи">${dots}</div>`;
    if (push.screen === 'rest') {
      return modalShell('Відпочинок', `${row}<div class="push-big" data-role="push-rest" role="timer">${fmtClock(push.restLeft)}</div>
        <p class="muted small center">Далі підхід ${i + 1} з ${cur.plan.length}: ${cur.plan[i]}${cur.plus && last ? ' або більше' : ''}</p>`,
      '<button type="button" class="btn btn-primary" data-action="push-skip-rest">Почати підхід</button>');
    }
    const hint = test ? `Зробіть стільки чистих віджимань, скільки зможете. Орієнтир: ${cur.plan[0]}.` : cur.plus && last ? `Мінімум ${cur.plan[i]}, а далі скільки вийде чисто.` : 'Зробіть і натисніть «Готово». Якщо вийшло інакше, змініть число.';
    return modalShell(test ? 'Тест' : `Підхід ${i + 1} з ${cur.plan.length}`, `${row}${bigStepper(push.value, 'Зроблено віджимань')}<p class="muted small center">${hint}</p>`,
      `${i ? '' : '<button type="button" class="btn" data-action="push-cancel">Скасувати</button>'}<button type="button" class="btn btn-primary" data-action="push-done">Готово</button>`);
  }
  const next = capitalize(relativeDay(s.date, ctx.today));
  const nextBox = `<div class="set-line"><div class="lbl">${esc(next)}<small>${esc(pushTask(s.next))}</small></div>${s.next.rest ? `<span class="muted small">відпочинок ${s.next.rest} с</span>` : ''}</div>`;
  if (push.screen === 'end') {
    const r = push.result;
    const reps = r.sets.reduce((n, v) => n + v, 0);
    const change = pushFactor(r);
    const text = s.done ? `Ціль ${s.goal} досягнуто! Можна поставити нову.` : r.kind === 'test' ? 'Наступні тренування перераховано від цього числа.' : change > 1 ? 'План виконано, наступного разу буде трохи більше.' : change < 1 ? 'Сьогодні було заважко, це нормально. Наступного разу буде легше.' : 'Майже все за планом. Навантаження поки не підвищуємо.';
    return modalShell(r.kind === 'test' ? 'Тест зроблено' : 'Готово', `<div class="push-big">${reps}</div><p class="muted small center">${plural(reps, 'віджимання', 'віджимання', 'віджимань')}${r.kind === 'test' ? ' за один підхід' : ' за тренування'}</p><p class="center">${esc(text)}</p>${s.done ? '' : nextBox}`,
      s.done ? '<button type="button" class="btn" data-action="modal-close">Закрити</button><button type="button" class="btn btn-primary" data-action="push-restart">Нова ціль</button>' : '<button type="button" class="btn btn-primary" data-action="modal-close">Готово</button>');
  }
  const log = p.log.slice(-6).reverse().map((e) => `<li><span>${esc(capitalize(fmtDateShort(e.date)))}<small>${e.kind === 'test' ? 'Тест' : esc(e.sets.join(', '))}</small></span><b>${e.sets.reduce((n, v) => n + v, 0)}</b></li>`).join('');
  return modalShell('План віджимань', `
    <div class="push-big">${s.max}<i>→</i>${s.goal}</div>
    ${pushBar(s.pct)}
    <p class="muted small center">${s.done ? 'Ціль досягнуто!' : `Приблизно ${s.weeks} ${plural(s.weeks, 'тиждень', 'тижні', 'тижнів')}, якщо робити 3 рази на тиждень і план вдаватиметься.`}</p>
    ${s.done ? '' : nextBox}
    ${s.ready || s.done ? '' : '<p class="muted small">М’язам потрібен день відпочинку: повтори ростуть саме тоді.</p>'}
    ${s.done ? '' : '<p class="muted small">У день основного тренування робіть віджимання після нього. Якщо болить плече, лікоть чи зап’ясток, зупиніться.</p>'}
    ${log ? `<div><h3>Останні</h3><ul class="mo-list">${log}</ul></div><p class="muted small">Усього за планом: ${s.total} ${plural(s.total, 'віджимання', 'віджимання', 'віджимань')}. На календар і тоннаж вони не впливають.</p>` : ''}
    <div class="row">${log ? '<button type="button" class="btn btn-sm grow" data-action="push-undo">Прибрати останнє</button>' : ''}<button type="button" class="btn btn-sm grow" data-action="push-stop">Завершити план</button></div>`,
  s.done ? '<button type="button" class="btn btn-primary" data-action="push-restart">Нова ціль</button>'
    : `<button type="button" class="btn${s.ready ? ' btn-primary' : ''}" data-action="push-begin">${s.ready ? 'Почати' : 'Почати вже сьогодні'}</button>`);
}

/** What the start form offers for a new plan. */
export const pushDefaults = (max) => ({ screen: 'start', value: max || 10, goal: defaultGoal(max || 10) });

// ------------------------------------------- everything ever lifted

const stepWeight = (s) => `${fmtNum(s.t, 2)} т`;

function renderLadder(ctx) {
  const l = liftedLadder(ctx.workouts, ctx.getEx);
  if (!l.total) return '';
  const units = ctx.settings.units;
  const reached = l.reached ? `Уже позаду: ${l.reached.name}, ${stepWeight(l.reached)}.` : '';
  const next = l.next ? `Далі: ${l.next.name}, ${stepWeight(l.next)}. Лишилося ${fmtTonnage(l.left, units)}, приблизно ${l.sessions} ${plural(l.sessions, 'тренування', 'тренування', 'тренувань')}.` : 'Усю шкалу пройдено.';
  return `<section class="card stack" aria-label="Піднято за весь час"><h2>Піднято за весь час</h2>
      <div class="lift-total">${esc(fmtTonnage(l.total, units))}</div>${pushBar(l.pct)}
      <p class="small">${esc(reached)}${reached ? '<br>' : ''}<span class="muted">${esc(next)}</span></p>
      <button type="button" class="btn btn-block" data-action="ladder-open">Уся шкала</button></section>`;
}

export function modalLadder(ctx) {
  const l = liftedLadder(ctx.workouts, ctx.getEx);
  const rows = l.steps.map((s) => `<li class="${s.date ? 'on' : s === l.next ? 'next' : ''}"><span>${esc(s.name)}<small>${s.date ? esc(fmtDateLong(s.date)) : s === l.next ? `Лишилося ${esc(fmtTonnage(l.left, ctx.settings.units))}` : esc(s.note || '')}</small></span><b>${esc(stepWeight(s))}</b></li>`).join('');
  return modalShell('Піднято за весь час', `<div class="push-big">${esc(fmtTonnage(l.total, ctx.settings.units))}</div><ul class="ladder">${rows}</ul><p class="muted tiny">Ваги предметів приблизні. Рахуються лише робочі підходи з вагою.</p>`,
    '<button type="button" class="btn btn-primary" data-action="modal-close">Зрозуміло</button>');
}

/** share: { kind: 'table', full, sheets: [{ name, rows }], url, canShare }. */
export function modalTable(share) {
  const list = (share.sheets || []).map((s) => `<div class="set-line"><div class="lbl">${esc(s.name)}</div><span class="muted">${s.rows} ${plural(s.rows, 'рядок', 'рядки', 'рядків')}</span></div>`).join('');
  return modalShell('Таблиця для Excel', `
    ${seg([['0', 'Лише тренування'], ['1', 'Усі дані']], share.full ? '1' : '0', 'table-full')}
    <p class="muted small">${share.full ? 'Разом із замірами тіла, сном і добавками. Для себе, а не для пересилання.' : 'Без замірів тіла, сну й добавок, але з вашими нотатками до тренувань. Підходить, щоб надіслати тренеру чи другові.'}</p>
    <div>${share.url ? list : '<p class="muted small">Готуємо файл…</p>'}</div>
    <p class="muted small">Кожен розділ — окремий аркуш. Файл створюється на вашому пристрої й нікуди сам не надсилається.</p>`,
  share.url ? `<a class="btn${share.canShare ? '' : ' btn-primary'}" href="${esc(share.url)}" download="${esc(share.name)}">Зберегти</a>${share.canShare ? `<button type="button" class="btn btn-primary" data-action="share-send">${icon('share')} Поділитися</button>` : ''}` : '');
}

export function modalCustomExercise(ctx) {
  const c = ctx.cx;
  const equipChips = Object.entries(EQUIPMENT).map(([id, name]) => `<button type="button" class="chip${c.equipment === id ? ' active' : ''}" data-action="cx-set" data-key="equipment" data-value="${id}" aria-pressed="${c.equipment === id}">${esc(name)}</button>`).join('');
  const muscleChips = Object.entries(MUSCLES).map(([id, name]) => `<button type="button" class="chip${c.primary.includes(id) ? ' active' : ''}" data-action="cx-muscle" data-value="${id}" aria-pressed="${c.primary.includes(id)}">${esc(name)}</button>`).join('');
  const body = `
    <label class="field"><span>Назва</span><input class="input" type="text" maxlength="100" data-input="cx-name" value="${esc(c.name)}" placeholder="Напр.: Жим гантелей сидячи без спинки"></label>
    <div class="field"><span>Інвентар</span><div class="row wrap">${equipChips}</div></div>
    <label class="field"><span>Група</span><select class="input" data-change="cx-group">${Object.entries(GROUPS).map(([id, g]) => `<option value="${id}"${c.group === id ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>
    <div class="field"><span>Основні м’язи</span><div class="row wrap">${muscleChips}</div></div>
    ${c.equipment === 'dumbbells' ? `<div class="field"><span>Гантелі</span>${seg([['pair', 'Дві гантелі (×2)'], ['single', 'Одна гантель']], c.dumbbellMode, 'cx-set', 'dumbbellMode')}</div>` : ''}
    <div class="set-line"><div class="lbl">Базова (довший відпочинок)</div><label class="switch"><input type="checkbox" data-change="cx-bool" data-key="compound"${c.compound ? ' checked' : ''} aria-label="Базова вправа"><span></span></label></div>
    <div class="set-line"><div class="lbl">Повторення на кожну сторону</div><label class="switch"><input type="checkbox" data-change="cx-bool" data-key="perSide"${c.perSide ? ' checked' : ''} aria-label="На кожну сторону"><span></span></label></div>
    <div class="set-line"><div class="lbl">На час (секунди)</div><label class="switch"><input type="checkbox" data-change="cx-bool" data-key="time"${c.time ? ' checked' : ''} aria-label="На час"><span></span></label></div>
    <label class="field"><span>Техніка (кожен крок з нового рядка)</span><textarea class="input" maxlength="1200" data-input="cx-steps">${esc(c.steps)}</textarea></label>
    <label class="field"><span>Посилання на YouTube (необовʼязково)</span><input class="input${c.youtubeUrl && !isValidYoutubeInput(c.youtubeUrl) ? ' invalid' : ''}" type="url" inputmode="url" maxlength="500" autocomplete="off" spellcheck="false" data-input="cx-youtube" value="${esc(c.youtubeUrl || '')}" placeholder="https://www.youtube.com/watch?v=…" aria-describedby="cx-yt-hint"></label>
    <p class="muted tiny" id="cx-yt-hint" data-role="cx-yt-hint">${c.youtubeUrl && !isValidYoutubeInput(c.youtubeUrl) ? '<span class="danger-text">Потрібне посилання https:// на youtube.com або youtu.be</span>' : 'Лише https:// посилання на youtube.com або youtu.be. Без посилання кнопка відкриє пошук на YouTube.'}</p>`;
  return modalShell(c.id ? 'Редагувати вправу' : 'Власна вправа', body, '<button type="button" class="btn" data-action="modal-close">Скасувати</button><button type="button" class="btn btn-primary" data-action="cx-save">Зберегти</button>');
}
