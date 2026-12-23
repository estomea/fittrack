// FitTrack — svg-anatomy.js
// Pure SVG string generators (no DOM access):
//   • renderBody()   — layered front/back athlete silhouette, one <path> per muscle
//   • exerciseThumb()/groupIcon() — library visuals
//   • phaseSVG()     — animated movement-phase stick figure (start ↔ peak)
//   • plateSVG()     — barbell with loaded plates
// Colours are set with SVG presentation attributes or CSS classes, so the
// output is compatible with a strict Content-Security-Policy (no inline styles).

import { GROUPS, PARTS, PART_IDS } from './data.js';
import { exerciseShares } from './calc.js';

// ----------------------------------------------------------- body shapes
// Every shape is a list of points of the LEFT half of a 200×410 canvas (x ≤ 100);
// the right half is a mirror image. A smooth curve is drawn through the points,
// a point marked with «!» stays a sharp corner. A muscle may consist of several
// parts (heads); they share one id, so they are coloured and tapped together.

const OUTLINE = '100 50! 88 50 87 61 80 67 68 72 57 75.5 48 82 43.5 92 41.5 104 41.5 116 39 128 36.5 141 35.5 152 32 163 27.5 175 25.5 189 '
  + '25 203 24.5 213 20.5 221 18.5 231 19 241 22 249 26 251.5 30 248 32 240 33 230 34.5 220 33.5 211 37 200 42.5 186 47 172 49 161 '
  + '53 149 56.5 135 59.5 122 61 113! 61 119 63.5 133 67 147 69.5 159 69.5 169 66.5 181 63 193 60 208 57 226 56.5 245 58.5 264 62.5 281 65.5 294 65 305 '
  + '61 318 59.5 333 62 350 66.5 367 69 381 67.5 391 61.5 399 59.5 404.5 65 407 77 406.5 83.5 403 84.5 394 82.5 384 84.5 369 90 351 93 334 92 318 '
  + '89 305 89 293 93 275 97 253 99 230 100 210!';

const HEAD = '100 5! 90 6.5 83 14 81.5 25 82.5 36 86 46 92 53 97 56 100 56.5!';
const HEAD_BACK = '100 5! 90 6.5 83 14 81.5 25 82.5 35 86 43.5 92.5 48.5 100 50!';
const EAR = '81.8 25 79 24.5 78.8 30 80.5 36 82.8 36.5';

const FRONT = {
  traps: ['87.5 57 86 63.5 78 68.5 66 73 75 75 86 75 93 73.5 90.5 66'],
  deltSide: ['62 75! 53 78 46 85.5 43 96 42.5 107 45.5 116 51 122! 50.5 112 48 102 48.5 91.5 53 82.5'],
  deltFront: ['69.5 76.5 61 77 54 83 50.5 92 50.3 102 53 111 57 117.5! 60.5 108 65 98 69.5 88 71 80'],
  'chest-up': ['98.3 79! 88 76.5 74 77.5 71.5 83 68.5 90 64 97.5! 75 96 87 93 98.3 90!'],
  'chest-mid': ['89.5 94.3! 82 96.3 75 98 63 99.5! 61.7 105 62.8 110! 75 111 89.5 109!'],
  'chest-low': ['89.5 110.8! 75 112.8 63.4 111.8! 65.8 116.5 70 120 80 123 89.5 122.3!'],
  'chest-in': ['98.3 92! 91.2 93.8! 91.2 122! 98.3 117!'],
  'bi-long': ['52.5 118! 47.5 126 43.5 138 42.5 150 45 158.5! 47.5 153 49 142 51.5 130'],
  'bi-short': ['54.5 118! 57.5 121 56.5 133 53.5 146 47 160.5! 50 146 52.5 131'],
  'bi-brach': ['42.8 122.5! 39.8 133 37.5 146 38.5 154! 41.3 149 42 138 45.5 127'],
  forearms: ['39.5 155! 33.5 166 29 180 27 196 27.8 209! 31.5 198 35 184 40 171 42.5 162', '44.3 162.5! 39.5 175 34.5 190 30 210! 34 207 38.5 194 44 180 47.8 166!'],
  obliques: ['84.5 125! 77 128.5 71.5 134 69.5 145 71.5 157 71.5 168 69 179! 75 185 85 197 94 206! 87.5 190 84.5 174 83.5 157 83.8 140'],
  abs: ['98.5 122! 98.5 133! 90 134 86.5 130 88 124', '98.5 135! 98.5 147! 89 148 85.7 142 87 136', '98.5 149! 98.5 161.5! 89 162.5 85.7 156 87 150', '98.5 163.5! 98.5 207! 95 203 90.5 190 87.5 177 86.8 165!'],
  quads: ['72.5 202! 67.5 220 65.5 242 67 264 71 280 75 286! 78.5 272 80.5 252 79.5 230 76.5 212', '65 212! 60 230 58.8 248 61 267 65 283 69.5 290! 68 274 64.3 256 63.3 238 65.5 222', '83.5 234! 82.5 254 79.5 271 77.5 286 82 294 88 290.5 90.5 280 89 262 86.5 247'],
  calves: ['88 308! 91 320 91.8 334 89 350 84.8 367! 84.3 354 86 338 86.3 322', '65.5 308! 61.8 320 60.8 334 63.3 350 67.5 366! 68 352 65.5 336 65.8 320'],
};

const BACK = {
  traps: ['99 51.5! 92.5 53.5 90 62 80 69 64 74.5! 74 78.5 83 82.5 90 96 95 112 99 133!'],
  deltSide: ['62 75! 52 78.5 45 86.5 42.5 97 42.5 109 47 119! 45.8 104 47 92 53.5 81.5'],
  deltRear: ['73 80.5! 62 78.5 54.5 82.5 49 92 47.8 104 50.5 117! 54.5 112 59 102 66 92.5'],
  rhomboids: ['82 85.5! 78.5 96 80.5 107 88 116.5 95.5 125! 92.5 111 88.5 97'],
  lats: ['60.5 119! 62.5 133 67 147.5 73.5 161 82 172.5 88.3 179! 88 160 90 140 91.5 125 81 113.5 72 118.5'],
  lowerBack: ['98.7 137! 93.8 131.5 91.8 145 90 161 89.7 180 93.5 193 98.7 201!'],
  obliques: ['70.8 160! 70.8 170 68.3 181! 78 184 88.5 183.5! 80.5 175.5 75 168'],
  'tri-lat': ['49.5 118! 43.5 127 39.5 140 40 151.5! 44.5 147 46.5 137 48.8 127'],
  'tri-long': ['52.3 118.5! 57 121.5 56.8 130 54.6 139 49.8 149! 46.6 147 48.5 137 51 128'],
  'tri-med': ['56.2 137! 54.4 147 50 157! 46.8 153.5 50.6 150 53.9 143'],
  forearms: ['42 158! 34.5 169 29.5 183 27 197 27.8 210! 32 199 36 185 41.5 171 44.5 162', '47 163! 47.3 172 43.5 184 38 197 32.5 210! 33 202 36.8 188 42.5 174'],
  glutes: ['98.7 200! 91 189 79 189 69.5 196 63.5 209 62.3 222 67.5 232 80 236.5 92 235 98.7 229!', '87 186! 77 185.5 69 184 65.3 194 63.3 205! 70 194.5 78.5 187.5'],
  hamstrings: ['66 236! 62.3 250 62.3 268 65 284 68.5 298! 72.5 287 74.5 270 75.5 252 75 239', '77.5 239! 77.8 254 76.8 272 78.5 288 85.5 299! 89 289 89.8 274 91 257 92 239'],
  calves: ['75.5 304! 67.5 308 62.3 320 62 334 65.5 346 71.5 351! 75.5 340 76.5 322', '78.3 304! 78.3 322 78.3 341 83.5 355! 89.5 346 91.8 332 90 316 85.5 306', '64 348! 67 361 71.5 376 76 385! 81 374 86.8 354! 82.5 359.5 77 351 71 355'],
};

// Anatomy that is drawn but not tracked: neck, serratus, hip, knee, shin, scapula…
const STATIC = {
  front: ['88.5 51! 93.5 58 99.3 72! 95.5 71 91 63', '64.5 118! 63.8 125 69.5 129! 73.5 124',
    '65.5 130! 66 137 69 140! 71.5 132', '68 185! 63.5 197 61 210! 65 211 70.5 200', '98.7 212! 92 208 87.5 213 90.5 232 95.8 252! 98 232',
    '72 189! 76.5 203 83 220 89 241 92.5 262 90.5 278! 89 260 85.5 243 79 224 73 206', '71.3 293 77.5 291.5 82.5 297 81.5 304 76.5 308.5 71 304.5',
    '71.8 312! 68.3 326 69 344 72 362 75.3 380! 77.5 360 77.5 340 76.3 322', '80.8 311! 79.5 330 79.5 352 79 378! 82.8 360 84.8 335 84.8 318'],
  back: ['80 86.5! 72.5 86 64 95 59 106! 69 107 78.5 104 76.8 95', '57.8 108.5! 68 109.5 78.5 107! 83 112 71 116.5 60.5 116.5', '97.8 234! 93.8 237 92.5 258 91.8 278! 95.5 259',
    '61.3 226! 58 244 59 264 63 282! 60.8 264 61 246', '43.3 152.5 48.5 156.5 46.3 160.5 42 157'],
};

// Thin lines: collar bone, hands, feet, tendons.
const LINES = {
  front: 'M97.5,76.3 C90,73.5 82,76.4 72,75.6 M21.5,232 L23,247 M25,232 L26,250 M28.8,231 L29.2,248 M33.5,219 C30.5,223 31,230 30,236 M71,398 L68,406 M75,398 L73.5,406.5 M66.5,397.5 L63.5,404.5 M97.8,80 L97.8,119',
  back: 'M21.5,232 L23,247 M25,232 L26,250 M28.8,231 L29.2,248 M74.3,384 L73.8,396 M79,382 L79.6,396 M72,299 C76,302 81,302 86,299 M68,400 C73,403 79,403 83,400',
};

const round1 = (n) => Math.round(n * 10) / 10;
const parse = (text) => text.split(' ').reduce((out, v, i) => {
  if (i % 2 === 0) out.push({ x: Number(v), y: 0, sharp: false });
  else { const p = out[out.length - 1]; p.sharp = v.endsWith('!'); p.y = parseFloat(v); }
  return out;
}, []);

/** Smooth path through points (Catmull–Rom → cubic Bézier); sharp points get no tangent. */
function curve(pts, closed) {
  const n = pts.length;
  const at = (i) => (closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  let d = `M${round1(pts[0].x)},${round1(pts[0].y)}`;
  for (let i = 0; i < (closed ? n : n - 1); i += 1) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const k1 = p1.sharp ? 0 : 1 / 6;
    const k2 = p2.sharp ? 0 : 1 / 6;
    d += `C${round1(p1.x + (p2.x - p0.x) * k1)},${round1(p1.y + (p2.y - p0.y) * k1)} ${round1(p2.x - (p3.x - p1.x) * k2)},${round1(p2.y - (p3.y - p1.y) * k2)} ${round1(p2.x)},${round1(p2.y)}`;
  }
  return closed ? `${d}Z` : d;
}

const shape = (text) => curve(parse(text), true);

/** Points evenly spaced along a polyline. */
function resample(line, count) {
  const len = [0];
  for (let i = 1; i < line.length; i += 1) len.push(len[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y));
  const total = len[len.length - 1];
  return Array.from({ length: count }, (_, k) => {
    const t = (total * k) / (count - 1);
    let i = 1;
    while (i < line.length - 1 && len[i] < t) i += 1;
    const f = (t - len[i - 1]) / ((len[i] - len[i - 1]) || 1);
    return { x: line[i - 1].x + (line[i].x - line[i - 1].x) * f, y: line[i - 1].y + (line[i].y - line[i - 1].y) * f };
  });
}

/** Muscle fibres: curves blended between the two long sides of a muscle part. */
function fibres(text) {
  const pts = parse(text);
  let best = [0, 1, 0];
  pts.forEach((p, i) => pts.forEach((q, j) => { const dist = Math.hypot(p.x - q.x, p.y - q.y); if (j > i && dist > best[2]) best = [i, j, dist]; }));
  const [i, j, dist] = best;
  const sideA = resample(pts.slice(i, j + 1), 9);
  const sideB = resample(pts.slice(j).concat(pts.slice(0, i + 1)).reverse(), 9);
  const width = Math.hypot(sideA[4].x - sideB[4].x, sideA[4].y - sideB[4].y);
  const count = Math.max(1, Math.min(6, Math.round(width / 3.2) - 1));
  if (dist < 14) return '';
  let d = '';
  for (let k = 1; k <= count; k += 1) {
    const t = k / (count + 1);
    const inset = k % 2 ? 1 : 2; // staggered ends look like real fibres
    d += curve(sideA.map((p, m) => ({ x: p.x + (sideB[m].x - p.x) * t, y: p.y + (sideB[m].y - p.y) * t })).slice(inset, 9 - inset), false);
  }
  return d;
}

const build = (parts) => Object.freeze(Object.fromEntries(Object.entries(parts).map(([id, list]) => [id, list.map(shape).join('')])));
export const BODY_VIEWS = Object.freeze({ front: build(FRONT), back: build(BACK) });
const HEADS = { front: HEAD, back: HEAD_BACK };
const perView = (fn) => ({ front: fn('front'), back: fn('back') });
const BODY_PATH = perView((v) => shape(OUTLINE) + shape(HEADS[v]) + shape(EAR));
// Open contour: no seam along the body's centre line.
const CONTOUR = perView((v) => curve(parse(OUTLINE).slice(1), false) + curve(parse(HEADS[v]), false) + curve(parse(EAR), false));
const STATIC_PATH = perView((v) => STATIC[v].map(shape).join(''));
const FIBRE_PATH = Object.fromEntries([['front', FRONT], ['back', BACK]].map(([view, parts]) => [view,
  Object.entries(parts).filter(([id]) => id !== 'abs').flatMap(([, list]) => list.map(fibres)).join('')]));

/** Muscle a drawn region belongs to («bi-long» → «biceps»). */
const muscleOf = (region) => (PARTS[region] ? PARTS[region].muscle : region);

/** Which view shows a muscle or a part best (used for thumbnails and icons). */
export function muscleView(muscle) {
  const drawn = (shapes) => Object.keys(shapes).some((r) => r === muscle || muscleOf(r) === muscle);
  return drawn(FRONT) || !drawn(BACK) ? 'front' : 'back';
}

/** The left half of the figure as plain paths in drawing order, for canvas pictures (the right half is its mirror). */
export function bodyShapes(view) {
  const v = view === 'back' ? 'back' : 'front';
  return [
    { kind: 'skin', d: BODY_PATH[v] }, { kind: 'static', d: STATIC_PATH[v] },
    ...Object.entries(BODY_VIEWS[v]).map(([id, d]) => ({ kind: 'muscle', id, muscle: muscleOf(id), d })),
    { kind: 'contour', d: CONTOUR[v] }, { kind: 'fibres', d: FIBRE_PATH[v] }, { kind: 'details', d: LINES[v] },
  ];
}

const MIRROR = 'translate(200 0) scale(-1 1)';

function attrEscape(v) {
  return String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Shapes for the small figures (lists draw 200+ of them): the app adds this hidden sprite to the page
 * once, and icons only reference it, so the markup stays light. See renderBody({ detailed: false }).
 */
export function bodySprite() {
  const defs = ['front', 'back'].map((v) => [['skin', BODY_PATH[v]], ['static', STATIC_PATH[v]], ['contour', CONTOUR[v]], ...Object.entries(BODY_VIEWS[v])]
    .map(([id, d]) => `<path id="fb-${v}-${id}" d="${d}"/>`).join('')).join('');
  return `<svg class="body-sprite" width="0" height="0" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><defs>${defs}</defs></svg>`;
}

/**
 * Render a full athlete silhouette.
 * @param {object} o
 * @param {'front'|'back'} o.view
 * @param {Record<string,string>} [o.fills] muscle or part id → colour (a part wins over its muscle)
 * @param {boolean} [o.interactive] add data-action for tap handling
 * @param {boolean} [o.detailed] muscle fibres and thin lines; false = small icon drawn from bodySprite()
 * @param {string|null} [o.selected] region id with a highlighted contour
 * @param {string} [o.viewBox] crop
 * @param {string} [o.label] accessible label
 * @param {string} [o.cls] extra class
 */
export function renderBody({ view = 'front', fills = {}, interactive = false, detailed = true, selected = null, viewBox = '0 0 200 410', label = '', cls = '' } = {}) {
  const v = view === 'back' ? 'back' : 'front';
  // Full drawing has its own paths, a small icon points at the shared sprite.
  const draw = (cls2, id, d, attrs = '') => (detailed ? `<path class="${cls2}" d="${d}"${attrs}/>` : `<use class="${cls2}" href="#fb-${v}-${id}"${attrs}/>`);
  const muscles = Object.entries(BODY_VIEWS[v]).map(([id, d]) => {
    const colour = fills[id] || fills[muscleOf(id)];
    const fill = colour ? ` fill="${attrEscape(colour)}"` : '';
    const act = interactive ? ` data-action="muscle" data-muscle="${id}"` : '';
    return draw(`muscle${selected === id ? ' selected' : ''}`, id, d, `${fill}${act} data-m="${id}"`);
  }).join('');
  const half = draw('skin', 'skin', BODY_PATH[v]) + draw('static', 'static', STATIC_PATH[v]) + muscles + draw('contour', 'contour', CONTOUR[v])
    + (detailed ? `<path class="fibres" d="${FIBRE_PATH[v]}"/><path class="body-details" d="${LINES[v]}"/>` : '');
  const aria = label ? ` role="img" aria-label="${attrEscape(label)}"` : ' aria-hidden="true"';
  return `<svg class="body body-${v} ${attrEscape(cls)}" viewBox="${attrEscape(viewBox)}" xmlns="http://www.w3.org/2000/svg"${aria}>`
    + `<g>${half}</g><g transform="${MIRROR}">${half}</g></svg>`;
}

// Theme colours (styles.css): the brighter the muscle, the more it works.
export const PRIMARY_FILL = 'var(--m3)';
export const SECONDARY_FILL = 'var(--m1)';

export const PARTIAL_FILL = 'var(--m2)'; // works too, but is not the emphasised part

export function exerciseFills(ex) {
  const fills = {};
  for (const m of ex.secondary || []) fills[m] = SECONDARY_FILL;
  for (const m of ex.primary || []) fills[m] = PRIMARY_FILL;
  if ((ex.focus || []).length) {
    const shares = exerciseShares(ex);
    for (const p of PART_IDS) if ((ex.primary || []).includes(PARTS[p].muscle) && shares[p]) fills[p] = shares[p] < 1 ? PARTIAL_FILL : PRIMARY_FILL;
  }
  return fills;
}

/** Card thumbnail: the view where the primary muscle lives. */
export function exerciseThumb(ex) {
  const first = (ex.primary || [])[0];
  const view = first ? muscleView(first) : 'front';
  return renderBody({ view, fills: exerciseFills(ex), detailed: false, cls: 'thumb' });
}

/** Front + back pair, e.g. for the technique modal. */
export function exerciseBodies(ex) {
  const fills = exerciseFills(ex);
  return renderBody({ view: 'front', fills, label: 'Вигляд спереду' }) + renderBody({ view: 'back', fills, label: 'Вигляд ззаду' });
}

const GROUP_CROP = {
  chest: { view: 'front', box: '44 56 112 84' },
  back: { view: 'back', box: '40 46 120 160' },
  shoulders: { view: 'front', box: '34 50 132 84' },
  legs: { view: 'front', box: '40 186 120 190' },
  biceps: { view: 'front', box: '22 84 156 130' },
  triceps: { view: 'back', box: '22 84 156 100' },
  forearms: { view: 'front', box: '14 146 172 110' },
  core: { view: 'front', box: '52 112 96 104' },
  cardio: { view: 'front', box: '40 186 120 190' },
};

export function groupIcon(group) {
  const g = GROUPS[group];
  const crop = GROUP_CROP[group];
  if (!g || !crop) return '';
  const fills = {};
  for (const m of g.muscles) fills[m] = PRIMARY_FILL;
  return renderBody({ view: crop.view, fills, viewBox: crop.box, detailed: false, cls: 'group-icon' });
}

// -------------------------------------------------- movement phase figures
// Kinematics in a 200×170 canvas, floor at y = 150. Angles are absolute in
// degrees: 0 = right, 90 = up, -90 = down. The figure faces right.

const L = { torso: 44, upper: 26, fore: 24, thigh: 34, shin: 32, foot: 12, head: 8 };
const FLOOR = 150;

const BASE = {
  stand: { hx: 100, hy: 82, t: 90, ua: -90, fa: -90, th: -90, sh: -90 },
  lie: { hx: 122, hy: 104, t: 180, th: -25, sh: -95 },
  floorLie: { hx: 124, hy: 140, t: 180, th: 48, sh: -62 },
  seat: { hx: 98, hy: 108, t: 90, th: -2, sh: -92 },
  inc: { hx: 112, hy: 110, t: 132, th: -4, sh: -92 },
  hinge: { hx: 90, hy: 84, t: 28, th: -98, sh: -82, ua: -90, fa: -90 },
  prone: { hx: 88, hy: 104, t: 40, th: -60, sh: -150 },
  floorSeat: { hx: 82, hy: 140, t: 92, th: 8, sh: -8 },
};

const P = (base, prop, load, a, b, view = 'side', extra = {}) => ({ base, prop, load, a, b, view, ...extra });

export const PATTERNS = {
  'press-flat': P('lie', 'bench', 'db', { ua: -70, fa: 95 }, { ua: 90, fa: 90 }),
  'press-floor': P('floorLie', 'mat', 'db', { ua: -160, fa: 88 }, { ua: 90, fa: 90 }),
  'press-incline': P('inc', 'incline', 'db', { ua: -35, fa: 88 }, { ua: 84, fa: 86 }),
  'press-decline': P('lie', 'decline', 'db', { hy: 100, t: 198, th: -38, sh: -108, ua: -60, fa: 95 }, { hy: 100, t: 198, th: -38, sh: -108, ua: 95, fa: 95 }),
  'press-machine': P('seat', 'machine', 'none', { ua: -150, fa: 10 }, { ua: -4, fa: 0 }),
  fly: P('lie', 'bench', 'db', { ua: -105, fa: -75 }, { ua: 88, fa: 94 }),
  'fly-incline': P('inc', 'incline', 'db', { ua: -85, fa: -60 }, { ua: 98, fa: 104 }),
  'fly-machine': P('seat', 'machine', 'none', { ua: 172, fa: 168 }, { ua: 0, fa: 6 }),
  'rear-fly-machine': P('seat', 'machine', 'none', { t: 84, ua: 0, fa: 2 }, { t: 84, ua: 176, fa: 178 }),
  'fly-stand': P('stand', 'cable-high', 'cable', { ua: 145, fa: 138 }, { ua: -62, fa: -72 }),
  'fly-stand-low': P('stand', 'cable-low', 'cable', { ua: -150, fa: -150 }, { ua: 42, fa: 52 }),
  pullover: P('lie', 'bench', 'db', { ua: 186, fa: 180 }, { ua: 96, fa: 94 }),
  'row-bent': P('hinge', 'none', 'db', { ua: -90, fa: -90 }, { ua: 205, fa: -82 }),
  'row-one': P('hinge', 'bench-low', 'db', { t: 14, ua: -90, fa: -90, ua2: -86, fa2: -90 }, { t: 14, ua: 196, fa: -84, ua2: -86, fa2: -90 }),
  'row-chest': P('prone', 'prone', 'db', { ua: -90, fa: -90 }, { ua: 205, fa: -84 }),
  'row-cable': P('floorSeat', 'cable-front', 'cable', { t: 100, ua: 4, fa: 0 }, { t: 86, ua: 205, fa: 8 }),
  'row-inverted': P('stand', 'bar-mid', 'none', { hx: 112, hy: 128, t: 158, th: -22, sh: -22, ua: 88, fa: 90 }, { hx: 112, hy: 104, t: 160, th: -24, sh: -24, ua: 150, fa: 62 }),
  pulldown: P('seat', 'cable-high', 'cable', { ua: 95, fa: 95 }, { ua: -112, fa: 100 }),
  shrug: P('stand', 'none', 'db', { ua: -86, fa: -86, sy: 0 }, { ua: -86, fa: -86, sy: -7 }, 'front'),
  'rear-fly': P('hinge', 'none', 'db', { t: 18, ua: -90, fa: -84 }, { t: 18, ua: 104, fa: 108 }),
  'press-overhead': P('stand', 'none', 'db', { ua: -62, fa: 95 }, { ua: 92, fa: 90 }),
  'press-overhead-seated': P('seat', 'seat-back', 'db', { ua: -62, fa: 95 }, { ua: 92, fa: 90 }),
  'lateral-raise': P('stand', 'none', 'db', { ua: -80, fa: -78 }, { ua: 4, fa: 10 }, 'front'),
  'front-raise': P('stand', 'none', 'db', { ua: -88, fa: -86 }, { ua: 4, fa: 8 }),
  'upright-row': P('stand', 'none', 'db', { ua: -100, fa: -96 }, { ua: 22, fa: -122 }, 'front'),
  curl: P('stand', 'none', 'db', { ua: -92, fa: -88 }, { ua: -82, fa: 82 }),
  'curl-cable': P('stand', 'cable-low', 'cable', { ua: -92, fa: -84 }, { ua: -82, fa: 82 }),
  'curl-incline': P('inc', 'incline', 'db', { ua: -108, fa: -102 }, { ua: -108, fa: 70 }),
  'curl-preacher': P('seat', 'preacher', 'db', { t: 82, ua: -35, fa: -48 }, { t: 82, ua: -35, fa: 92 }),
  'curl-concentration': P('seat', 'seat', 'db', { t: 58, ua: -82, fa: -90 }, { t: 58, ua: -82, fa: 68 }),
  'curl-spider': P('prone', 'prone', 'db', { ua: -90, fa: -90 }, { ua: -90, fa: 62 }),
  'wrist-curl': P('seat', 'seat', 'db', { ua: -72, fa: -16 }, { ua: -72, fa: 16 }),
  'triceps-overhead': P('seat', 'seat-back', 'db', { ua: 102, fa: -72 }, { ua: 95, fa: 95 }),
  kickback: P('hinge', 'bench-low', 'db', { t: 14, ua: 196, fa: -90, ua2: -86, fa2: -90 }, { t: 14, ua: 196, fa: 194, ua2: -86, fa2: -90 }),
  skullcrusher: P('lie', 'bench', 'db', { ua: 100, fa: 192 }, { ua: 95, fa: 95 }),
  pushdown: P('stand', 'cable-high', 'cable', { ua: -84, fa: 72 }, { ua: -88, fa: -92 }),
  'face-pull': P('stand', 'cable-front', 'cable', { ua: 4, fa: 4 }, { ua: 174, fa: 78 }),
  squat: P('stand', 'none', 'db', { ua: -90, fa: -90 }, { hx: 77, hy: 110, t: 56, th: -12, sh: -108, ua: -90, fa: -90 }),
  'squat-goblet': P('stand', 'none', 'db', { ua: -62, fa: 102 }, { hx: 77, hy: 110, t: 60, th: -12, sh: -108, ua: -40, fa: 115 }),
  'squat-bar': P('stand', 'none', 'bb', { ua: -150, fa: 72 }, { hx: 77, hy: 110, t: 56, th: -12, sh: -108, ua: -184, fa: 40 }),
  'leg-press': P('stand', 'sled', 'none', { hx: 78, hy: 118, t: 145, th: 62, sh: -12, ua: -80, fa: -70 }, { hx: 78, hy: 118, t: 145, th: 38, sh: 38, ua: -80, fa: -70 }),
  'leg-extension': P('seat', 'seat-back', 'none', { hx: 90, hy: 100, t: 96, th: 0, sh: -90, ua: -80, fa: -60 }, { hx: 90, hy: 100, t: 96, th: 0, sh: -6, ua: -80, fa: -60 }),
  'leg-curl': P('stand', 'bench', 'none', { hx: 110, hy: 102, t: 180, th: 0, sh: 0, ua: -60, fa: 0 }, { hx: 110, hy: 102, t: 180, th: 0, sh: 112, ua: -60, fa: 0 }),
  hinge: P('stand', 'none', 'db', { ua: -90, fa: -90 }, { hx: 86, hy: 84, t: 12, th: -98, sh: -82, ua: -90, fa: -90 }),
  'hinge-single': P('stand', 'none', 'db', { ua: -90, fa: -90 }, { hx: 92, hy: 86, t: 6, th: -92, sh: -88, th2: 176, sh2: 178, ua: -90, fa: -90 }),
  deadlift: P('stand', 'none', 'bb', { hx: 80, hy: 106, t: 38, th: -20, sh: -110, ua: -90, fa: -90 }, { ua: -90, fa: -90 }),
  lunge: P('stand', 'none', 'db', { ua: -90, fa: -90 }, { hy: 100, th: -36, sh: -94, th2: -118, sh2: -176, ua: -90, fa: -90 }),
  'split-squat': P('stand', 'bench-back', 'db', { hy: 86, th: -62, sh: -94, th2: -114, sh2: 158, ua: -90, fa: -90 }, { hy: 104, th: -24, sh: -100, th2: -100, sh2: 168, ua: -90, fa: -90 }),
  'step-up': P('stand', 'box', 'db', { hx: 96, th: -46, sh: -100, th2: -90, sh2: -90 }, { hx: 122, hy: 50, th: -90, sh: -90, th2: -104, sh2: -76 }),
  'hip-thrust': P('stand', 'bench-side', 'db', { hx: 102, hy: 132, t: 166, th: 30, sh: -88, ua: -28, fa: -12 }, { hx: 102, hy: 112, t: 182, th: 5, sh: -86, ua: -10, fa: -2 }),
  'calf-raise': P('stand', 'none', 'db', { ft: 0 }, { hy: 76, ft: -40 }),
  twist: P('floorSeat', 'mat', 'db', { t: 118, th: 36, sh: -14, ua: -10, fa: 22 }, { t: 118, th: 36, sh: -14, ua: -64, fa: -82 }),
  crunch: P('floorLie', 'mat', 'db', { hx: 112, hy: 142, ua: -40, fa: 32 }, { hx: 112, hy: 142, t: 146, ua: -8, fa: 62 }),
  'leg-raise': P('floorLie', 'mat', 'db', { th: -2, sh: -2, ua: 176, fa: 176 }, { th: 84, sh: 86, ua: 176, fa: 176 }),
  'hang-leg-raise': P('stand', 'bar-high', 'none', { hy: 100, ua: 90, fa: 90, th: -82, sh: -96 }, { hy: 100, ua: 90, fa: 90, th: -4, sh: -6 }),
  pullup: P('stand', 'bar-high', 'none', { hy: 102, ua: 90, fa: 90, th: -80, sh: -130 }, { hy: 60, ua: -56, fa: 108, th: -80, sh: -130 }),
  pushup: P('stand', 'mat', 'none', { hx: 116, hy: 136, t: 170, th: -10, sh: -10, ua: -14, fa: -143 }, { hx: 116, hy: 120, t: 153, th: -27, sh: -27, ua: -90, fa: -90 }),
  plank: P('stand', 'mat', 'none', { hx: 112, hy: 128, t: 172, th: -8, sh: -8, ua: -90, fa: 0 }, { hx: 112, hy: 126, t: 171, th: -9, sh: -9, ua: -90, fa: 0 }),
  dip: P('stand', 'bars', 'none', { hy: 102, t: 96, ua: -88, fa: -90, th: -100, sh: -150 }, { hy: 124, t: 100, ua: 200, fa: -40, th: -100, sh: -150 }),
  hyperextension: P('stand', 'roman', 'none', { hx: 110, hy: 96, t: -78, th: 205, sh: 205, ua: -150, fa: -40, rel: true }, { hx: 110, hy: 96, t: -4, th: 205, sh: 205, ua: -150, fa: -40, rel: true }),
  'side-bend': P('stand', 'none', 'db', { t: 90, ua: -88, fa: -88, ua2: 212, fa2: -34 }, { t: 74, ua: -104, fa: -104, ua2: 196, fa2: -50 }, 'front'),
  carry: P('stand', 'none', 'db', { th: -70, sh: -100, th2: -110, sh2: -80 }, { th: -110, sh: -80, th2: -70, sh2: -100 }),
  woodchop: P('stand', 'none', 'db', { ua: 70, fa: 30, ua2: 34, fa2: 34 }, { t: 82, hy: 92, th: -70, sh: -96, ua: -128, fa: -140, ua2: -112, fa2: -116 }, 'front'),
  'glute-bridge': P('floorLie', 'mat', 'none', { hx: 110, hy: 142, t: 180, th: 50, sh: -62, ua: -2, fa: -2 }, { hx: 110, hy: 122, t: 204, th: 20, sh: -75, ua: -24, fa: -2 }),
  'glute-bridge-single': P('floorLie', 'mat', 'none', { hx: 110, hy: 142, t: 180, th: 50, sh: -62, th2: 40, sh2: 40, ua: -2, fa: -2 }, { hx: 110, hy: 122, t: 204, th: 20, sh: -75, th2: 20, sh2: 20, ua: -24, fa: -2 }),
  'wall-sit': P('stand', 'wall', 'none', { hx: 80, hy: 116, t: 90, th: 0, sh: -90, ua: -80, fa: -70 }, { hx: 80, hy: 117, t: 90, th: 0, sh: -90, ua: -80, fa: -70 }),
  'jump-squat': P('stand', 'none', 'none', { hx: 77, hy: 110, t: 56, th: -12, sh: -108, ua: -125, fa: -115 }, { hx: 100, hy: 70, t: 90, th: -92, sh: -98, ua: -120, fa: -105 }),
  'v-up': P('floorLie', 'mat', 'none', { hx: 100, hy: 142, t: 180, th: 0, sh: 0, ua: 178, fa: 178 }, { hx: 100, hy: 142, t: 132, th: 52, sh: 52, ua: 58, fa: 54 }),
  'mountain-climber': P('stand', 'mat', 'none', { hx: 116, hy: 120, t: 153, th: -27, sh: -27, th2: 200, sh2: -45, ua: -90, fa: -90 }, { hx: 116, hy: 120, t: 153, th: 200, sh: -45, th2: -27, sh2: -27, ua: -90, fa: -90 }),
  // Machine additions
  'hip-abduction': P('stand', 'none', 'none', { th: -90, sh: -90, ua: -90, fa: -90 }, { th: -62, sh: -62, ua: -90, fa: -90 }, 'front'),
  'hip-adduction': P('stand', 'none', 'none', { th: -62, sh: -62, ua: -90, fa: -90 }, { th: -90, sh: -90, ua: -90, fa: -90 }, 'front'),
  'kickback-leg': P('stand', 'bench-low', 'none', { hy: 90, t: 40, ua: -82, fa: -90, th: -84, sh: -92, th2: -100, sh2: -120 }, { hy: 90, t: 40, ua: -82, fa: -90, th: -84, sh: -92, th2: -175, sh2: -185 }),
  'calf-seated': P('seat', 'seat', 'none', { th: -2, sh: -92, ua: -40, fa: -10, ft: 0 }, { hy: 102, th: 6, sh: -90, ua: -40, fa: -10, ft: -40 }),
  'cable-crunch': P('stand', 'kneel-cable', 'cable', { hx: 96, hy: 106, t: 92, th: -90, sh: 180, ua: 120, fa: -60 }, { hx: 96, hy: 106, t: 30, th: -90, sh: 180, ua: -20, fa: -150, rel: false }),
  'crunch-seated': P('seat', 'machine', 'none', { t: 96, ua: 30, fa: -20 }, { t: 54, ua: -20, fa: -60 }),
  'captain-chair': P('stand', 'chair-captain', 'none', { hx: 96, hy: 92, ua: -90, fa: 0, th: -88, sh: -92 }, { hx: 96, hy: 92, ua: -90, fa: 0, th: 8, sh: -70 }),
  // Cardio
  run: P('stand', 'treadmill', 'none', { hy: 86, t: 82, th: -55, sh: -110, th2: -118, sh2: -160, ua: -130, fa: -40, ua2: -50, fa2: 20 }, { hy: 86, t: 82, th: -118, sh: -160, th2: -55, sh2: -110, ua: -50, fa: 20, ua2: -130, fa2: -40 }),
  walk: P('stand', 'none', 'none', { th: -76, sh: -90, th2: -104, sh2: -110, ua: -105, fa: -80, ua2: -75, fa2: -60 }, { th: -104, sh: -110, th2: -76, sh2: -90, ua: -75, fa: -60, ua2: -105, fa2: -80 }),
  'walk-incline': P('stand', 'treadmill-incline', 'none', { hy: 76, t: 84, th: -70, sh: -96, th2: -108, sh2: -116, ua: -105, fa: -80, ua2: -75, fa2: -50 }, { hy: 76, t: 84, th: -108, sh: -116, th2: -70, sh2: -96, ua: -75, fa: -50, ua2: -105, fa2: -80 }),
  bike: P('stand', 'bike', 'none', { hx: 98, hy: 104, t: 72, ua: -24, fa: -4, th: -10, sh: -110, th2: -60, sh2: -80 }, { hx: 98, hy: 104, t: 72, ua: -24, fa: -4, th: -60, sh: -80, th2: -10, sh2: -110 }),
  elliptical: P('stand', 'elliptical', 'none', { hy: 76, t: 88, ua: -40, fa: 40, ua2: -100, fa2: 10, th: -70, sh: -100, th2: -104, sh2: -100 }, { hy: 76, t: 88, ua: -100, fa: 10, ua2: -40, fa2: 40, th: -104, sh: -100, th2: -70, sh2: -100 }),
  rower: P('floorSeat', 'rower', 'none', { hx: 104, hy: 136, t: 64, th: 60, sh: -40, ua: -20, fa: -4 }, { hx: 60, hy: 136, t: 108, th: 4, sh: -4, ua: -110, fa: 10 }),
  stairs: P('stand', 'stairs', 'none', { hx: 92, hy: 74, t: 84, th: -40, sh: -120, th2: -100, sh2: -100, ua: -100, fa: -70, ua2: -80, fa2: -60 }, { hx: 100, hy: 62, t: 84, th: -100, sh: -100, th2: -60, sh2: -116, ua: -80, fa: -60, ua2: -100, fa2: -70 }),
  'jump-rope': P('stand', 'none', 'none', { hy: 82, ua: -100, fa: -20, ft: -20 }, { hy: 72, ua: -100, fa: -20, ft: -40 }),
  generic: P('stand', 'none', 'none', {}, { hy: 84 }),
};

/** Load to draw for an exercise: bodyweight movements never show dumbbells. */
export function exerciseLoad(ex) {
  if (!ex) return undefined;
  if (ex.equipment === 'bodyweight' || ex.equipment === 'cardio') return 'none';
  // Machines borrow free-weight movement patterns: no dumbbells in the hands.
  if (ex.equipment === 'machines' && (PATTERNS[ex.anim] || {}).load === 'db') return 'none';
  return undefined;
}

const DEFAULT_POSE = { hx: 100, hy: 82, t: 90, ua: -90, fa: -90, ua2: null, fa2: null, th: -90, sh: -90, th2: null, sh2: null, ft: 0, sy: 0 };

function resolvePose(base, over) {
  const p = { ...DEFAULT_POSE, ...BASE[base], ...over };
  return p;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function blend(pa, pb, t) {
  const out = {};
  for (const k of Object.keys(DEFAULT_POSE)) {
    let va = pa[k];
    let vb = pb[k];
    if (k === 'ua2' || k === 'fa2' || k === 'th2' || k === 'sh2') {
      const src = k.replace('2', '');
      if (va === null && vb === null) { out[k] = null; continue; }
      if (va === null) va = pa[src];
      if (vb === null) vb = pb[src];
    }
    out[k] = lerp(va, vb, t);
  }
  out.rel = pa.rel || pb.rel;
  return out;
}

const rad = (deg) => (deg * Math.PI) / 180;
const step = (p, ang, len) => ({ x: p.x + len * Math.cos(rad(ang)), y: p.y - len * Math.sin(rad(ang)) });
const f1 = (n) => Math.round(n * 10) / 10;
const line = (a, b, cls) => `<line class="${cls}" x1="${f1(a.x)}" y1="${f1(a.y)}" x2="${f1(b.x)}" y2="${f1(b.y)}"/>`;

function drawLoad(hand, kind, foreAngle) {
  if (kind === 'db') {
    const p1 = step(hand, foreAngle + 90, 7);
    const p2 = step(hand, foreAngle - 90, 7);
    return `${line(p1, p2, 'fig-db-bar')}<circle class="fig-db" cx="${f1(p1.x)}" cy="${f1(p1.y)}" r="4"/><circle class="fig-db" cx="${f1(p2.x)}" cy="${f1(p2.y)}" r="4"/>`;
  }
  if (kind === 'bb') return `<circle class="fig-plate" cx="${f1(hand.x)}" cy="${f1(hand.y)}" r="11"/>`;
  return '';
}

function drawProp(prop) {
  switch (prop) {
    case 'bench': return '<rect class="fig-prop" x="46" y="108" width="98" height="7" rx="3"/><line class="fig-prop-l" x1="58" y1="115" x2="58" y2="150"/><line class="fig-prop-l" x1="132" y1="115" x2="132" y2="150"/>';
    case 'incline': return '<line class="fig-prop-w" x1="118" y1="118" x2="78" y2="76"/><rect class="fig-prop" x="104" y="115" width="34" height="7" rx="3"/><line class="fig-prop-l" x1="120" y1="122" x2="120" y2="150"/>';
    case 'decline': return '<line class="fig-prop-w" x1="140" y1="96" x2="56" y2="126"/><line class="fig-prop-l" x1="128" y1="100" x2="128" y2="150"/><line class="fig-prop-l" x1="70" y1="121" x2="70" y2="150"/>';
    case 'prone': return '<line class="fig-prop-w" x1="93" y1="111" x2="127" y2="83"/><line class="fig-prop-l" x1="110" y1="97" x2="110" y2="150"/>';
    case 'seat': return '<rect class="fig-prop" x="74" y="112" width="40" height="7" rx="3"/><line class="fig-prop-l" x1="94" y1="119" x2="94" y2="150"/>';
    case 'seat-back': return '<rect class="fig-prop" x="74" y="112" width="40" height="7" rx="3"/><line class="fig-prop-w" x1="84" y1="112" x2="84" y2="58"/><line class="fig-prop-l" x1="94" y1="119" x2="94" y2="150"/>';
    case 'machine': return '<rect class="fig-prop" x="74" y="112" width="40" height="7" rx="3"/><line class="fig-prop-w" x1="84" y1="112" x2="84" y2="56"/><line class="fig-prop-l" x1="94" y1="119" x2="94" y2="150"/><rect class="fig-prop-ghost" x="150" y="20" width="10" height="130" rx="2"/>';
    case 'preacher': return '<rect class="fig-prop" x="74" y="112" width="40" height="7" rx="3"/><line class="fig-prop-w" x1="104" y1="70" x2="132" y2="96"/><line class="fig-prop-l" x1="118" y1="84" x2="118" y2="150"/>';
    case 'bench-low': return '<rect class="fig-prop" x="128" y="118" width="50" height="7" rx="3"/><line class="fig-prop-l" x1="136" y1="125" x2="136" y2="150"/><line class="fig-prop-l" x1="170" y1="125" x2="170" y2="150"/>';
    case 'bench-back': return '<rect class="fig-prop" x="20" y="112" width="44" height="7" rx="3"/><line class="fig-prop-l" x1="30" y1="119" x2="30" y2="150"/><line class="fig-prop-l" x1="56" y1="119" x2="56" y2="150"/>';
    case 'bench-side': return '<rect class="fig-prop" x="20" y="120" width="46" height="7" rx="3"/><line class="fig-prop-l" x1="30" y1="127" x2="30" y2="150"/><line class="fig-prop-l" x1="58" y1="127" x2="58" y2="150"/>';
    case 'box': return '<rect class="fig-prop" x="104" y="118" width="46" height="32" rx="3"/>';
    case 'bar-high': return '<line class="fig-prop-w" x1="60" y1="8" x2="150" y2="8"/>';
    case 'bar-mid': return '<line class="fig-prop-w" x1="40" y1="58" x2="100" y2="58"/><line class="fig-prop-l" x1="44" y1="58" x2="44" y2="150"/>';
    case 'bars': return '<line class="fig-prop-w" x1="74" y1="108" x2="124" y2="108"/><line class="fig-prop-l" x1="80" y1="108" x2="80" y2="150"/><line class="fig-prop-l" x1="118" y1="108" x2="118" y2="150"/>';
    case 'roman': return '<rect class="fig-prop" x="98" y="98" width="22" height="9" rx="3"/><line class="fig-prop-l" x1="108" y1="107" x2="96" y2="150"/><line class="fig-prop-l" x1="40" y1="122" x2="60" y2="150"/>';
    case 'sled': return '<line class="fig-prop-w" x1="102" y1="128" x2="50" y2="84"/><line class="fig-prop-l" x1="76" y1="122" x2="76" y2="150"/>';
    case 'cable-high': case 'cable-low': case 'cable-front': return '<rect class="fig-prop-ghost" x="176" y="6" width="10" height="144" rx="2"/>';
    case 'wall': return '<rect class="fig-prop" x="60" y="20" width="8" height="130" rx="2"/>';
    case 'treadmill': return '<rect class="fig-prop" x="40" y="150" width="130" height="6" rx="3"/><line class="fig-prop-w" x1="160" y1="150" x2="170" y2="70"/><line class="fig-prop-l" x1="150" y1="78" x2="176" y2="74"/>';
    case 'treadmill-incline': return '<line class="fig-prop-w" x1="36" y1="154" x2="168" y2="136"/><line class="fig-prop-w" x1="160" y1="138" x2="170" y2="66"/><line class="fig-prop-l" x1="150" y1="74" x2="176" y2="70"/>';
    case 'bike': return '<rect class="fig-prop" x="84" y="106" width="28" height="6" rx="3"/><line class="fig-prop-l" x1="98" y1="112" x2="110" y2="150"/><line class="fig-prop-w" x1="110" y1="150" x2="150" y2="150"/><line class="fig-prop-l" x1="140" y1="150" x2="150" y2="76"/><line class="fig-prop-l" x1="140" y1="78" x2="156" y2="76"/><circle class="fig-prop-ghost" cx="116" cy="134" r="10"/>';
    case 'elliptical': return '<line class="fig-prop-w" x1="40" y1="150" x2="170" y2="150"/><line class="fig-prop-l" x1="150" y1="150" x2="156" y2="40"/><circle class="fig-prop-ghost" cx="150" cy="128" r="14"/>';
    case 'rower': return '<line class="fig-prop-w" x1="24" y1="146" x2="180" y2="146"/><rect class="fig-prop" x="160" y="120" width="20" height="26" rx="4"/>';
    case 'stairs': return '<path class="fig-prop" d="M40 150 H70 V136 H100 V122 H130 V108 H170 V150 Z"/>';
    case 'chair-captain': return '<line class="fig-prop-w" x1="70" y1="54" x2="120" y2="54"/><line class="fig-prop-w" x1="72" y1="30" x2="72" y2="150"/><line class="fig-prop-l" x1="120" y1="54" x2="120" y2="150"/>';
    case 'kneel-cable': return '<rect class="fig-prop-ghost" x="176" y="6" width="10" height="144" rx="2"/><rect class="fig-prop-ghost" x="30" y="148" width="150" height="4" rx="2"/>';
    case 'mat': return '<rect class="fig-prop-ghost" x="30" y="148" width="150" height="4" rx="2"/>';
    default: return '';
  }
}

const PULLEY = { 'kneel-cable': { x: 181, y: 10 }, 'cable-high': { x: 181, y: 10 }, 'cable-low': { x: 181, y: 146 }, 'cable-front': { x: 181, y: 66 } };

function figureSide(p, pat) {
  const hip = { x: p.hx, y: p.hy };
  const sh = step(hip, p.t, L.torso);
  sh.y += p.sy;
  const head = step(sh, p.t, L.head + 7);
  const armA = (v) => (p.rel ? p.t + v : v);
  const ua = armA(p.ua);
  const fa = armA(p.fa);
  const ua2 = armA(p.ua2 ?? p.ua);
  const fa2 = armA(p.fa2 ?? p.fa);
  const knee = step(hip, p.th, L.thigh);
  const ankle = step(knee, p.sh, L.shin);
  const toe = step(ankle, p.sh + 90 + p.ft, L.foot);
  const knee2 = step(hip, p.th2 ?? p.th, L.thigh);
  const ankle2 = step(knee2, p.sh2 ?? p.sh, L.shin);
  const toe2 = step(ankle2, (p.sh2 ?? p.sh) + 90 + p.ft, L.foot);
  const elbow = step(sh, ua, L.upper);
  const hand = step(elbow, fa, L.fore);
  const elbow2 = step(sh, ua2, L.upper);
  const hand2 = step(elbow2, fa2, L.fore);

  let cable = '';
  const pulley = PULLEY[pat.prop];
  if (pat.load === 'cable' && pulley) cable = line(pulley, hand, 'fig-cable');

  return cable
    + `<g class="fig-far">${line(hip, knee2, 'fig-limb')}${line(knee2, ankle2, 'fig-limb')}${line(ankle2, toe2, 'fig-foot')}`
    + `${line(sh, elbow2, 'fig-limb')}${line(elbow2, hand2, 'fig-limb')}</g>`
    + `${line(hip, sh, 'fig-torso')}<circle class="fig-head" cx="${f1(head.x)}" cy="${f1(head.y)}" r="${L.head}"/>`
    + `${line(hip, knee, 'fig-limb')}${line(knee, ankle, 'fig-limb')}${line(ankle, toe, 'fig-foot')}`
    + `${line(sh, elbow, 'fig-limb')}${line(elbow, hand, 'fig-limb')}`
    + drawLoad(hand, pat.load, fa);
}

function figureFront(p, pat) {
  const tilt = p.t - 90;
  const hipC = { x: p.hx, y: p.hy };
  const shC = step(hipC, p.t, L.torso);
  shC.y += p.sy;
  const across = (pt, dist) => step(pt, tilt, dist);
  const shR = across(shC, 15);
  const shL = across(shC, -15);
  const hipR = across(hipC, 9);
  const hipL = across(hipC, -9);
  const head = step(shC, p.t, L.head + 8);
  const uaL = p.ua2 ?? (180 - p.ua);
  const faL = p.fa2 ?? (180 - p.fa);
  const thL = p.th2 ?? (180 - p.th);
  const shL2 = p.sh2 ?? (180 - p.sh);
  const elR = step(shR, p.ua, L.upper);
  const hR = step(elR, p.fa, L.fore);
  const elL = step(shL, uaL, L.upper);
  const hL = step(elL, faL, L.fore);
  const kR = step(hipR, p.th, L.thigh);
  const aR = step(kR, p.sh, L.shin);
  const kL = step(hipL, thL, L.thigh);
  const aL = step(kL, shL2, L.shin);
  const torso = `<path class="fig-torso-f" d="M${f1(shL.x)},${f1(shL.y)} L${f1(shR.x)},${f1(shR.y)} L${f1(hipR.x)},${f1(hipR.y)} L${f1(hipL.x)},${f1(hipL.y)} Z"/>`;
  const oneLoad = pat.load === 'db' && (p.ua2 !== null && p.fa2 !== null) && Math.hypot(hR.x - hL.x, hR.y - hL.y) < 14;
  const loads = pat.load === 'db'
    ? (oneLoad ? drawLoad({ x: (hR.x + hL.x) / 2, y: (hR.y + hL.y) / 2 }, 'db', p.fa)
      : drawLoad(hR, 'db', p.fa) + (p.ua2 === null ? drawLoad(hL, 'db', faL) : ''))
    : '';
  return torso
    + `<circle class="fig-head" cx="${f1(head.x)}" cy="${f1(head.y)}" r="${L.head}"/>`
    + `${line(hipR, kR, 'fig-limb')}${line(kR, aR, 'fig-limb')}${line(hipL, kL, 'fig-limb')}${line(kL, aL, 'fig-limb')}`
    + `${line(aR, { x: aR.x + 6, y: aR.y }, 'fig-foot')}${line(aL, { x: aL.x - 6, y: aL.y }, 'fig-foot')}`
    + `${line(shR, elR, 'fig-limb')}${line(elR, hR, 'fig-limb')}${line(shL, elL, 'fig-limb')}${line(elL, hL, 'fig-limb')}`
    + loads;
}

/** Inner SVG markup (without <svg>) of a pattern at phase t ∈ [0, 1]. */
export function phaseFrame(anim, t, opts = {}) {
  const base = PATTERNS[anim] || PATTERNS.generic;
  const pat = opts.load ? { ...base, load: opts.load } : base;
  const pa = resolvePose(pat.base, pat.a);
  const pb = resolvePose(pat.base, pat.b);
  const pose = blend(pa, pb, Math.max(0, Math.min(1, t)));
  const body = pat.view === 'front' ? figureFront(pose, pat) : figureSide(pose, pat);
  const floor = pat.prop === 'bar-high' || pat.prop === 'bars' ? '' : `<line class="fig-floor" x1="6" y1="${FLOOR}" x2="194" y2="${FLOOR}"/>`;
  return `${floor}${drawProp(pat.prop)}${body}`;
}

export function phaseSVG(anim, t = 0, label = '', opts = {}) {
  const aria = label ? ` role="img" aria-label="${attrEscape(label)}"` : ' aria-hidden="true"';
  return `<svg class="phase" viewBox="0 0 200 170" xmlns="http://www.w3.org/2000/svg"${aria}><g class="phase-frame">${phaseFrame(anim, t, opts)}</g></svg>`;
}

// ------------------------------------------------------------- plates

const PLATE_STYLE = {
  25: { h: 112, w: 15, c: '#d62d20' },
  20: { h: 104, w: 13, c: '#1f5fbf' },
  15: { h: 92, w: 12, c: '#e6b800' },
  10: { h: 78, w: 10, c: '#2e9e44' },
  5: { h: 60, w: 9, c: '#e8e8e8' },
  2.5: { h: 48, w: 8, c: '#c0392b' },
  1.25: { h: 40, w: 7, c: '#9aa0a6' },
};

/** Side view of a loaded dumbbell; perSide = plate weights in kg, heaviest first (next to the grip). */
export function dumbbellSVG(perSide, label = '') {
  const parts = ['<rect class="bar-sleeve" x="60" y="46" width="200" height="8" rx="4"/>', '<rect class="bar-shaft" x="122" y="43" width="76" height="14" rx="5"/>'];
  let at = 40;
  for (const kg of perSide) {
    const h = Math.round(34 + Math.min(1, Math.sqrt(kg / 10)) * 54);
    const w = Math.round(6 + Math.min(1, kg / 10) * 9);
    parts.push(`<rect class="db-disc" x="${160 - at - w}" y="${50 - h / 2}" width="${w}" height="${h}" rx="3"/><rect class="db-disc" x="${160 + at}" y="${50 - h / 2}" width="${w}" height="${h}" rx="3"/>`);
    at += w + 2;
  }
  parts.push(`<rect class="bar-collar" x="${160 - at - 7}" y="39" width="7" height="22" rx="2"/><rect class="bar-collar" x="${160 + at}" y="39" width="7" height="22" rx="2"/>`);
  const aria = label ? ` role="img" aria-label="${attrEscape(label)}"` : ' aria-hidden="true"';
  return `<svg class="plates-svg" viewBox="0 0 320 100" xmlns="http://www.w3.org/2000/svg"${aria}>${parts.join('')}</svg>`;
}

/** Side view of a loaded barbell; perSide = plate weights in kg, heaviest first. */
export function plateSVG(perSide, label = '') {
  const cy = 70;
  const parts = ['<rect class="bar-shaft" x="96" y="66" width="128" height="8" rx="3"/>',
    '<rect class="bar-sleeve" x="14" y="63" width="82" height="14" rx="3"/>',
    '<rect class="bar-sleeve" x="224" y="63" width="82" height="14" rx="3"/>',
    '<rect class="bar-collar" x="88" y="56" width="8" height="28" rx="2"/>',
    '<rect class="bar-collar" x="224" y="56" width="8" height="28" rx="2"/>'];
  let xl = 88;
  let xr = 232;
  for (const kg of perSide) {
    const s = PLATE_STYLE[kg] || { h: 40, w: 7, c: '#9aa0a6' };
    xl -= s.w + 1;
    parts.push(`<rect x="${xl}" y="${cy - s.h / 2}" width="${s.w}" height="${s.h}" rx="2" fill="${s.c}" class="plate"/>`);
    parts.push(`<rect x="${xr + 1}" y="${cy - s.h / 2}" width="${s.w}" height="${s.h}" rx="2" fill="${s.c}" class="plate"/>`);
    xr += s.w + 1;
  }
  const aria = label ? ` role="img" aria-label="${attrEscape(label)}"` : ' aria-hidden="true"';
  return `<svg class="plates-svg" viewBox="0 0 320 140" xmlns="http://www.w3.org/2000/svg"${aria}>${parts.join('')}</svg>`;
}

export const PLATE_COLORS = Object.fromEntries(Object.entries(PLATE_STYLE).map(([k, v]) => [k, v.c]));
