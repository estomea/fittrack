// FitTrack — share.js (2.11.0, year cards 2.13.0)
// A finished workout or the whole year as a 1080 × 1920 picture (story size). Drawn on a canvas on the device:
// nothing is uploaded, the user decides where the file goes.

import { bodyShapes, muscleView } from './svg-anatomy.js';
import { GROUPS } from './data.js';
import { workoutStats, detectPRs, regionLoad, setMetrics, isWorkingSet, fmtWeight, fmtTonnage, fmtNum, monthGrid } from './calc.js';

export const CARD_W = 1080;
export const CARD_H = 1920;
export const CARD_STYLES = Object.freeze([['light', 'Фарфор'], ['dark', 'Титан']]);

const LOOK = {
  light: { bg: ['#eef1f5', '#dde3ec'], text: '#131a26', muted: '#5d6677', line: 'rgba(19, 26, 38, 0.14)', accent: '#1d3573', m: ['#bcc8e2', '#6d85bd', '#1d3573'], skin: '#fbfcfd', edge: '#aeb8c6', still: '#e4e9ef', idle: '#dde3ea', dot: '#bcc6d5', shadow: 'rgba(40, 62, 110, 0.22)' },
  dark: { bg: ['#2a2f36', '#16191d'], text: '#eef0f3', muted: '#9aa2ad', line: 'rgba(238, 240, 243, 0.16)', accent: '#c9d6e8', m: ['#56627a', '#8aa0c2', '#dfe9f8'], skin: '#2b3037', edge: '#14171b', still: '#31373f', idle: '#3a414b', dot: '#424a55', shadow: 'rgba(0, 0, 0, 0.5)' },
};

const plural = (n, one, few, many) => {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many;
};

/** Sets per region → how bright the region is: 0, 1 or 2. */
function levels(load) {
  const max = Math.max(0, ...Object.values(load));
  return Object.fromEntries(Object.entries(load).map(([m, v]) => [m, v >= max * 0.6 ? 2 : v >= max * 0.3 ? 1 : 0]));
}

const tons = (kg, units) => (units !== 'lbs' && kg >= 1000 ? `${fmtNum(kg / 1000, kg >= 100000 ? 0 : 1)} т` : fmtTonnage(kg, units));

/** Everything the picture says, as plain text and numbers. `head` = { lead, title }, `date` is already formatted. */
export function cardData(w, { workouts, getEx, units, head, date }) {
  const stats = workoutStats(w, getEx);
  const load = Object.fromEntries(Object.entries(regionLoad([w], getEx, w.date, 1)).map(([m, l]) => [m, l.sets]).filter(([, v]) => v > 0));
  const level = levels(load);

  const named = Object.values(GROUPS).find((g) => head.title.toLowerCase().startsWith(g.name.toLowerCase()));
  const sides = { front: 0, back: 0 };
  for (const [m, v] of Object.entries(load)) sides[muscleView(m)] += v;
  const view = named ? muscleView(named.muscles[0]) : sides.back > sides.front ? 'back' : 'front';

  const sets = new Map();
  const prs = detectPRs(w, workouts, getEx);
  const records = [];
  for (const e of w.exercises) {
    const ex = getEx(e.exerciseId);
    if (!ex) continue;
    const work = e.sets.filter((s) => s.completed && isWorkingSet(s));
    if (!work.length) continue;
    const g = GROUPS[ex.group];
    if (g && ex.measure !== 'cardio') sets.set(g.name, (sets.get(g.name) || 0) + work.length);
    const best = work.filter((s) => prs.has(s.id)).sort((a, b) => setMetrics(b, ex).e1rm - setMetrics(a, ex).e1rm || b.reps - a.reps)[0];
    if (best && ex.measure !== 'cardio') {
      const unit = ex.measure === 'time' ? ' с' : '';
      records.push({ name: ex.name, value: Number(best.weight) > 0 ? `${fmtWeight(best.weight, units)} × ${best.reps}${unit}` : ex.measure === 'time' ? `${best.reps} с` : `${best.reps} повт.` });
    }
  }
  const rank = ([name, n]) => (named && named.name === name ? 1000 : 0) + n;
  const metrics = [];
  if (stats.tonnage > 0) metrics.push([tons(stats.tonnage, units), 'тоннаж']);
  if (stats.km > 0) metrics.push([fmtNum(stats.km, 1), 'кілометрів']);
  metrics.push([String(stats.sets), plural(stats.sets, 'підхід', 'підходи', 'підходів')]);
  if (stats.minutes > 0) metrics.push([String(stats.minutes), plural(stats.minutes, 'хвилина', 'хвилини', 'хвилин')]);
  return {
    date, lead: head.lead, title: head.title, view, level,
    groups: [...sets].sort((a, b) => rank(b) - rank(a)).slice(0, 6),
    metrics: metrics.slice(0, 3),
    records: records.slice(0, 3),
    moreRecords: Math.max(0, records.length - 3),
  };
}

/** Break a text into lines not wider than `width`; `measure` returns the width of a string. */
export function wrapLines(text, width, measure) {
  const lines = [];
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const last = lines[lines.length - 1];
    if (last !== undefined && measure(`${last} ${word}`) <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/** Cut a text with «…» so that it fits. */
export function fitText(text, width, measure) {
  if (measure(text) <= width) return text;
  let cut = text;
  while (cut.length > 1 && measure(`${cut}…`) > width) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

function drawBody(c, view, level, look, x, y, height) {
  const k = height / 410;
  const shapes = bodyShapes(view);
  const side = (mirror) => {
    c.save();
    c.translate(x, y);
    c.scale(k, k);
    if (mirror) { c.translate(200, 0); c.scale(-1, 1); }
    c.lineJoin = 'round';
    c.lineCap = 'round';
    c.strokeStyle = look.edge;
    for (const s of shapes) {
      const p = new Path2D(s.d);
      if (s.kind === 'skin') { c.fillStyle = look.skin; c.fill(p); }
      if (s.kind === 'static') { c.fillStyle = look.still; c.fill(p); c.lineWidth = 0.6; c.stroke(p); }
      if (s.kind === 'muscle') { const l = level[s.muscle] ?? level[s.id]; c.fillStyle = l === undefined ? look.idle : look.m[l]; c.fill(p); c.lineWidth = 0.9; c.stroke(p); }
      if (s.kind === 'contour') { c.lineWidth = 0.9; c.stroke(p); }
      if (s.kind === 'fibres') { c.globalAlpha = 0.55; c.lineWidth = 0.45; c.stroke(p); c.globalAlpha = 1; }
      if (s.kind === 'details') { c.lineWidth = 0.7; c.stroke(p); }
    }
    c.restore();
  };
  // One soft shadow under the whole figure, then the figure itself.
  const skin = shapes.find((s) => s.kind === 'skin');
  if (skin) {
    const whole = new Path2D();
    whole.addPath(new Path2D(skin.d), new DOMMatrix([k, 0, 0, k, x, y]));
    whole.addPath(new Path2D(skin.d), new DOMMatrix([-k, 0, 0, k, x + 200 * k, y]));
    c.save();
    c.shadowColor = look.shadow;
    c.shadowBlur = 70;
    c.shadowOffsetY = 46;
    c.fillStyle = look.skin;
    c.fill(whole);
    c.restore();
  }
  side(false);
  side(true);
}

function drawMark(c, x, y, look) {
  // The dumbbell of the app icon, lying flat.
  c.fillStyle = look.muted;
  const bar = (dx, w, h) => { c.beginPath(); c.roundRect(x + dx, y - h / 2, w, h, Math.min(w, h) / 2); c.fill(); };
  bar(0, 8, 20); bar(12, 10, 38); bar(22, 28, 7); bar(50, 10, 38); bar(64, 8, 20);
}

const L = 80;
const R = CARD_W - 80;

/** Fonts, the background and the brand line shared by every card. */
function sheet(c, style) {
  const look = LOOK[style] || LOOK.light;
  const text = (weight, size) => { c.font = `${weight} ${size}px Fixel, sans-serif`; };
  const display = (weight, size) => { c.font = `${weight} ${size}px 'Fixel Display', Fixel, sans-serif`; };
  const width = (t) => c.measureText(t).width;
  const g = c.createLinearGradient(0, 0, 0, CARD_H);
  g.addColorStop(0, look.bg[0]);
  g.addColorStop(1, look.bg[1]);
  c.fillStyle = g;
  c.fillRect(0, 0, CARD_W, CARD_H);
  c.textBaseline = 'alphabetic';
  drawMark(c, L, 1786, look);
  c.fillStyle = look.muted;
  text(500, 34);
  c.fillText('FitTrack', L + 92, 1798);
  return { look, text, display, width };
}

/** Up to three big numbers in one line, all of one size; the columns are as wide as their content. */
function drawMetrics(c, metrics, y, { look, text, display, width }) {
  let big = 112;
  let widths;
  do {
    big -= 6;
    widths = metrics.map(([value, label]) => { display(300, big); const v = width(value); text(400, 34); return Math.max(v, width(label)); });
  } while (big > 40 && widths.reduce((n, v) => n + v, 0) + 60 * (widths.length - 1) > R - L);
  const free = R - L - widths.reduce((n, v) => n + v, 0);
  const gap = widths.length > 1 ? Math.min(150, free / (widths.length - 1)) : 0;
  let x = L;
  metrics.forEach(([value, label], i) => {
    c.fillStyle = look.text;
    display(300, big);
    c.fillText(value, x, y);
    c.fillStyle = look.muted;
    text(400, 34);
    c.fillText(label, x, y + 52);
    x += widths[i] + gap;
  });
}

export function drawCard(c, data, style) {
  const tools = sheet(c, style);
  const { look, text, display, width } = tools;

  // Stories cover ~230 px at the top and at the bottom with their own buttons: nothing important there.
  const bottom = 1690;
  const recordsTop = bottom - (data.records.length ? data.records.length * 62 + 66 : 0);
  const metricsY = recordsTop - (data.records.length ? 118 : 60) - (data.note ? 76 : 0);
  const figureH = Math.min(1180, metricsY - 140 - 200);
  drawBody(c, data.view, data.level, look, CARD_W - 30 - (figureH / 410) * 200, 200, figureH);

  let y = 280;
  c.fillStyle = look.muted;
  text(400, 38);
  c.fillText(data.lead ? `${data.date}, ${data.lead}` : data.date, L, y);
  const column = CARD_W - 30 - (figureH / 410) * 200 + 60 - L; // text may reach the arm, not the body
  let size = 124;
  let lines;
  for (;;) {
    display(500, size);
    lines = wrapLines(data.title, column, width);
    if ((lines.length <= 3 && lines.every((l) => width(l) <= column)) || size <= 52) break;
    size -= 6;
  }
  c.fillStyle = look.text;
  c.letterSpacing = `${-size * 0.03}px`;
  y += 26;
  for (const l of lines.slice(0, 4)) { y += size * 1.02; c.fillText(fitText(l, column, width), L, y); }
  c.letterSpacing = '0px';

  y += 104;
  data.groups.forEach(([name, n], i) => {
    text(i ? 400 : 600, 40);
    c.fillStyle = i ? look.muted : look.text;
    c.fillText(name, L, y);
    c.fillText(String(n), L + 250, y);
    y += 62;
  });

  drawMetrics(c, data.metrics, metricsY, tools);
  if (data.note) {
    c.fillStyle = look.muted;
    text(400, 36);
    c.fillText(fitText(data.note, R - L, width), L, metricsY + 122);
  }

  if (data.records.length) {
    y = recordsTop;
    c.fillStyle = look.line;
    c.fillRect(L, y - 26, R - L, 2);
    y += 36;
    c.fillStyle = look.accent;
    text(600, 34);
    const total = data.records.length + data.moreRecords;
    c.fillText(data.recordsTitle || newRecords(total), L, y);
    for (const r of data.records) {
      y += 62;
      text(600, 36);
      const vw = width(r.value);
      c.fillStyle = look.text;
      c.fillText(r.value, R - vw, y);
      text(400, 36);
      c.fillText(fitText(r.name, R - L - vw - 40, width), L, y);
    }
  }

}

// ---------------------------------------------------------------- the year

export const YEAR_MIN_WORKOUTS = 3;
const DOW = ['неділя', 'понеділок', 'вівторок', 'середа', 'четвер', 'пʼятниця', 'субота'];
const MONTHS = ['Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень', 'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень'];
const CAR_KG = 1500; // an ordinary passenger car
const workoutsWord = (n) => `${n} ${plural(n, 'тренування', 'тренування', 'тренувань')}`;
const weeksWord = (n) => plural(n, 'тиждень поспіль', 'тижні поспіль', 'тижнів поспіль');
const hours = (minutes) => Math.round(minutes / 60);
const newRecords = (n) => `${n} ${plural(n, 'новий рекорд', 'нові рекорди', 'нових рекордів')}`;

function setText(s, ex, units) {
  const unit = ex.measure === 'time' ? ' с' : '';
  if (Number(s.weight) > 0) return `${fmtWeight(s.weight, units)} × ${s.reps}${unit}`;
  return ex.measure === 'time' ? `${s.reps} с` : `${s.reps} повт.`;
}

/** Cards of a year summary (calc.yearSummary): [{ id, label, draw, data }]. `until` is «23 грудня» in a running year. */
export function yearCards(s, { getEx, units, until }) {
  const lead = s.running && until ? `Мій рік, станом на ${until}` : 'Мій рік';
  const load = Object.fromEntries(Object.entries(s.load).map(([m, l]) => [m, l.sets]).filter(([, v]) => v > 0));
  const sides = { front: 0, back: 0 };
  for (const [m, v] of Object.entries(load)) sides[muscleView(m)] += v;
  const metrics = [];
  if (s.tonnage > 0) metrics.push([tons(s.tonnage, units), 'тоннаж']);
  metrics.push([String(s.workouts), plural(s.workouts, 'тренування', 'тренування', 'тренувань')]);
  if (hours(s.minutes) > 0) metrics.push([String(hours(s.minutes)), plural(hours(s.minutes), 'година', 'години', 'годин')]);
  const cars = Math.round(s.tonnage / CAR_KG);
  const count = s.months[s.bestMonth];
  const cards = [{
    id: 'year', label: 'Рік', draw: drawCard,
    data: {
      date: lead, lead: '', title: String(s.year), view: sides.back > sides.front ? 'back' : 'front', level: levels(load),
      groups: s.groups.slice(0, 6).map(({ group, sets }) => [GROUPS[group] ? GROUPS[group].name : group, sets]),
      metrics,
      note: cars >= 2 ? `Це вага ${cars} ${plural(cars, 'легкового авто', 'легкових авто', 'легкових авто')}` : '',
      recordsTitle: s.records ? newRecords(s.records) : 'Головне',
      records: [
        { name: 'Найактивніший місяць', value: `${MONTHS[s.bestMonth].toLowerCase()}, ${count}` },
        { name: 'Найчастіший день', value: DOW[s.favouriteDow] },
        ...(s.weeks > 1 ? [{ name: 'Тренування щотижня', value: `${s.weeks} ${weeksWord(s.weeks)}` }] : []),
      ],
      moreRecords: 0,
    },
  }];
  if (s.growth.length) {
    cards.push({
      id: 'power', label: 'Сила', draw: drawPower,
      data: { lead, title: 'Що виросло', rows: s.growth.slice(0, 6).map((r) => { const ex = getEx(r.exerciseId); return { name: ex.name, pct: `+${r.pct}%`, from: setText(r.from, ex, units), to: setText(r.to, ex, units) }; }) },
    });
  }
  cards.push({
    id: 'days', label: 'Календар', draw: drawDays,
    data: { lead, title: workoutsWord(s.workouts), year: s.year, first: Number(s.first.slice(5, 7)) - 1, last: s.lastMonth, dates: new Set(s.dates) },
  });
  return cards;
}

/** Title block of the text cards; returns the baseline of its last line. */
function drawTitle(c, data, { look, text, display, width }) {
  c.fillStyle = look.muted;
  text(400, 38);
  c.fillText(data.lead, L, 280);
  let size = 124;
  display(500, size);
  while (width(data.title) > R - L && size > 60) { size -= 6; display(500, size); }
  c.fillStyle = look.text;
  c.letterSpacing = `${-size * 0.03}px`;
  c.fillText(data.title, L, 306 + size);
  c.letterSpacing = '0px';
  return 306 + size;
}

/** The exercise that grew most in large type, the others as a list. */
function drawPower(c, data, style) {
  const tools = sheet(c, style);
  const { look, text, display, width } = tools;
  drawTitle(c, data, tools);
  const [best, ...rest] = data.rows;
  c.fillStyle = look.accent;
  let size = 300;
  display(300, size);
  while (width(best.pct) > R - L) { size -= 10; display(300, size); }
  c.letterSpacing = `${-size * 0.04}px`;
  c.fillText(best.pct, L - 10, 780);
  c.letterSpacing = '0px';
  c.fillStyle = look.text;
  text(600, 44);
  const lines = wrapLines(best.name, R - L, width).slice(0, 2);
  let y = 806;
  for (const l of lines) { y += 58; c.fillText(fitText(l, R - L, width), L, y); }
  y += 58;
  c.fillStyle = look.muted;
  text(400, 38);
  c.fillText(`${best.from}  →  ${best.to}`, L, y);
  y += 58;
  const step = Math.min(140, (1700 - y) / Math.max(1, rest.length));
  for (const r of rest) {
    c.fillStyle = look.line;
    c.fillRect(L, y, R - L, 2);
    text(600, 40);
    const pw = width(r.pct);
    c.fillStyle = look.text;
    c.fillText(r.pct, R - pw, y + 60);
    text(400, 38);
    c.fillText(fitText(r.name, R - L - pw - 40, width), L, y + 56);
    c.fillStyle = look.muted;
    text(400, 32);
    c.fillText(`${r.from}  →  ${r.to}`, L, y + 102);
    y += step;
  }
}

/** Largest grid of months that fits: columns and the size of one day. */
export function monthsLayout(count, width, height) {
  let best = null;
  for (let cols = 1; cols <= 3; cols += 1) {
    const rows = Math.ceil(count / cols);
    const w = (width - (cols - 1) * 56) / cols;
    const h = (height - (rows - 1) * 44) / rows;
    const day = Math.floor(Math.min(w / 7, h / 7)); // the month name takes one row, weeks take six
    if (!best || day > best.day) best = { cols, rows, day };
  }
  return best;
}

/** Every training day of the year as a filled circle. */
function drawDays(c, data, style) {
  const tools = sheet(c, style);
  const { look, text } = tools;
  const top = drawTitle(c, data, tools) + 110;
  const months = [];
  for (let m = data.first; m <= data.last; m += 1) months.push(m);
  const { cols, rows, day } = monthsLayout(months.length, R - L, 1690 - top);
  const colStep = cols > 1 ? (R - L - day * 7) / (cols - 1) : 0;
  const rowStep = Math.min(day * 7 + 64, rows > 1 ? (1690 - top - day * 7) / (rows - 1) : 0);
  const numbers = day >= 52;
  months.forEach((m, i) => {
    const x = L + (i % cols) * colStep;
    const y = top + Math.floor(i / cols) * rowStep;
    c.textAlign = 'left';
    c.fillStyle = look.text;
    text(500, Math.max(28, Math.min(48, day * 0.62)));
    c.fillText(MONTHS[m], x + day * 0.06, y + day * 0.4);
    monthGrid(data.year, m).forEach((key, k) => {
      if (!key) return;
      const on = data.dates.has(key);
      const cx = x + (k % 7) * day + day / 2;
      const cy = y + day * (1.2 + Math.floor(k / 7));
      c.beginPath();
      c.arc(cx, cy, on ? day * 0.42 : numbers ? day * 0.42 : day * 0.2, 0, Math.PI * 2);
      c.fillStyle = on ? look.accent : numbers ? look.idle : look.dot;
      c.globalAlpha = on ? 1 : numbers ? 0.55 : 1;
      c.fill();
      c.globalAlpha = 1;
      if (!numbers) return;
      c.textAlign = 'center';
      c.fillStyle = on ? look.bg[style === 'dark' ? 1 : 0] : look.muted;
      text(on ? 600 : 400, day * 0.32);
      c.fillText(String(Number(key.slice(8))), cx, cy + day * 0.115);
    });
  });
  c.textAlign = 'left';
}

/** The finished picture as a PNG file. */
export async function makeCard(data, style, name, draw = drawCard) {
  if (document.fonts && document.fonts.load) {
    const sample = 'Абв Abc 123';
    await Promise.all(["300 90px 'Fixel Display'", "500 90px 'Fixel Display'", '400 40px Fixel', '600 40px Fixel'].map((f) => document.fonts.load(f, sample).catch(() => {})));
  }
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  draw(canvas.getContext('2d'), data, style);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Не вдалося створити картку');
  return new File([blob], name, { type: 'image/png' });
}
