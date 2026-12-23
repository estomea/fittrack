// FitTrack — share.js (2.11.0)
// A finished workout as a 1080 × 1920 picture (story size). Drawn on a canvas on the device:
// nothing is uploaded, the user decides where the file goes.

import { bodyShapes, muscleView } from './svg-anatomy.js';
import { GROUPS } from './data.js';
import { workoutStats, detectPRs, regionLoad, setMetrics, isWorkingSet, fmtWeight, fmtTonnage, fmtNum } from './calc.js';

export const CARD_W = 1080;
export const CARD_H = 1920;
export const CARD_STYLES = Object.freeze([['light', 'Фарфор'], ['dark', 'Титан']]);

const LOOK = {
  light: { bg: ['#eef1f5', '#dde3ec'], text: '#131a26', muted: '#5d6677', line: 'rgba(19, 26, 38, 0.14)', accent: '#1d3573', m: ['#bcc8e2', '#6d85bd', '#1d3573'], skin: '#fbfcfd', edge: '#aeb8c6', still: '#e4e9ef', idle: '#dde3ea', shadow: 'rgba(40, 62, 110, 0.22)' },
  dark: { bg: ['#2a2f36', '#16191d'], text: '#eef0f3', muted: '#9aa2ad', line: 'rgba(238, 240, 243, 0.16)', accent: '#c9d6e8', m: ['#56627a', '#8aa0c2', '#dfe9f8'], skin: '#2b3037', edge: '#14171b', still: '#31373f', idle: '#3a414b', shadow: 'rgba(0, 0, 0, 0.5)' },
};

const plural = (n, one, few, many) => {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many;
};

/** Everything the picture says, as plain text and numbers. `head` = { lead, title }, `date` is already formatted. */
export function cardData(w, { workouts, getEx, units, head, date }) {
  const stats = workoutStats(w, getEx);
  const load = Object.fromEntries(Object.entries(regionLoad([w], getEx, w.date, 1)).map(([m, l]) => [m, l.sets]).filter(([, v]) => v > 0));
  const max = Math.max(0, ...Object.values(load));
  const level = Object.fromEntries(Object.entries(load).map(([m, v]) => [m, v >= max * 0.6 ? 2 : v >= max * 0.3 ? 1 : 0]));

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
  if (stats.tonnage > 0) metrics.push([units !== 'lbs' && stats.tonnage >= 1000 ? `${fmtNum(stats.tonnage / 1000, 1)} т` : fmtTonnage(stats.tonnage, units), 'тоннаж']);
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

export function drawCard(c, data, style) {
  const look = LOOK[style] || LOOK.light;
  const L = 80;
  const R = CARD_W - 80;
  const text = (weight, size) => { c.font = `${weight} ${size}px Fixel, sans-serif`; };
  const display = (weight, size) => { c.font = `${weight} ${size}px 'Fixel Display', Fixel, sans-serif`; };
  const width = (t) => c.measureText(t).width;
  const g = c.createLinearGradient(0, 0, 0, CARD_H);
  g.addColorStop(0, look.bg[0]);
  g.addColorStop(1, look.bg[1]);
  c.fillStyle = g;
  c.fillRect(0, 0, CARD_W, CARD_H);
  c.textBaseline = 'alphabetic';

  // Stories cover ~230 px at the top and at the bottom with their own buttons: nothing important there.
  const bottom = 1690;
  const recordsTop = bottom - (data.records.length ? data.records.length * 62 + 66 : 0);
  const metricsY = recordsTop - (data.records.length ? 118 : 60);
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

  // One size for all three numbers; the columns are as wide as their content.
  let big = 112;
  let widths;
  do {
    big -= 6;
    widths = data.metrics.map(([value, label]) => { display(300, big); const v = width(value); text(400, 34); return Math.max(v, width(label)); });
  } while (big > 40 && widths.reduce((n, v) => n + v, 0) + 60 * (widths.length - 1) > R - L);
  const free = R - L - widths.reduce((n, v) => n + v, 0);
  const gap = widths.length > 1 ? Math.min(150, free / (widths.length - 1)) : 0;
  let x = L;
  data.metrics.forEach(([value, label], i) => {
    c.fillStyle = look.text;
    display(300, big);
    c.fillText(value, x, metricsY);
    c.fillStyle = look.muted;
    text(400, 34);
    c.fillText(label, x, metricsY + 52);
    x += widths[i] + gap;
  });

  if (data.records.length) {
    y = recordsTop;
    c.fillStyle = look.line;
    c.fillRect(L, y - 26, R - L, 2);
    y += 36;
    c.fillStyle = look.accent;
    text(600, 34);
    const total = data.records.length + data.moreRecords;
    c.fillText(`${total} ${plural(total, 'новий рекорд', 'нові рекорди', 'нових рекордів')}`, L, y);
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

  drawMark(c, L, 1786, look);
  c.fillStyle = look.muted;
  text(500, 34);
  c.fillText('FitTrack', L + 92, 1798);
}

/** The finished picture as a PNG file. */
export async function makeCard(data, style, name) {
  if (document.fonts && document.fonts.load) {
    const sample = 'Абв Abc 123';
    await Promise.all(["300 90px 'Fixel Display'", "500 90px 'Fixel Display'", '400 40px Fixel', '600 40px Fixel'].map((f) => document.fonts.load(f, sample).catch(() => {})));
  }
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  drawCard(canvas.getContext('2d'), data, style);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Не вдалося створити картку');
  return new File([blob], name, { type: 'image/png' });
}
