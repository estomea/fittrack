// FitTrack — svg-anatomy.js
// Pure SVG string generators (no DOM access):
//   • renderBody()   — layered front/back athlete silhouette, one <path> per muscle
//   • exerciseThumb()/groupIcon() — library visuals
//   • phaseSVG()     — animated movement-phase stick figure (start ↔ peak)
//   • plateSVG()     — barbell with loaded plates
// Colours are set with SVG presentation attributes or CSS classes, so the
// output is compatible with a strict Content-Security-Policy (no inline styles).

import { GROUPS } from './data.js';

// ----------------------------------------------------------- body shapes
// Coordinates describe the LEFT half of a 200×410 canvas (x ≤ 100); the right
// half is produced by mirroring with translate(200 0) scale(-1 1).

const OUTLINE = 'M100,52 L92,52 C92,58 90,62 86,64 C78,67 66,68 58,72 C48,76 43,86 43,98 C42,112 41,126 40,140 '
  + 'C39,152 37,162 36,170 C33,186 31,204 32,222 C32,230 30,238 31,246 C33,254 40,254 42,246 C43,238 44,230 45,222 '
  + 'C48,204 52,186 53,170 C55,160 56,150 57,140 C58,128 60,116 62,108 C64,128 66,150 68,170 C70,186 68,198 66,210 '
  + 'C63,228 62,250 64,272 C66,292 68,306 70,320 C68,336 66,352 68,368 C69,378 70,386 70,392 C68,398 70,402 78,402 '
  + 'L94,402 C95,396 92,390 92,384 C93,368 92,350 90,334 C90,326 92,320 93,314 C96,290 98,262 98,238 L100,232 Z';

const FRONT = {
  traps: 'M92,58 C86,64 76,68 66,71 L86,73 C90,69 92,64 92,58 Z',
  deltSide: 'M60,71 C50,74 44,84 44,98 C45,104 47,108 50,110 C49,98 50,86 58,77 Z',
  deltFront: 'M67,72 C58,74 52,80 50,90 C50,98 52,104 56,108 C58,98 62,90 69,84 C69,80 69,76 67,72 Z',
  chestUpper: 'M98,75 L72,75 C68,80 66,86 66,94 C76,96 88,96 98,96 Z',
  chestLower: 'M98,97 C88,97 76,97 66,95 C66,104 68,114 74,120 C82,126 92,126 98,124 Z',
  biceps: 'M52,111 C47,121 45,134 46,150 C48,158 53,160 56,156 C59,142 60,126 59,112 C57,110 54,109 52,111 Z',
  forearms: 'M44,164 C38,180 36,198 37,220 L46,222 C49,204 52,186 54,166 C51,162 47,161 44,164 Z',
  obliques: 'M86,129 C78,131 72,140 70,156 C70,176 74,192 82,204 L88,200 C86,176 86,150 88,129 Z',
  abs: 'M90,129 L99,129 L99,206 C95,206 91,202 89,196 C88,176 88,150 90,129 Z',
  quads: 'M96,226 C88,218 76,214 68,222 C64,248 66,282 72,312 C80,318 88,318 94,312 C98,284 99,254 96,226 Z',
  calves: 'M90,338 C84,336 78,338 74,346 C72,360 74,376 78,386 L86,386 C90,372 92,354 90,338 Z',
};

const BACK = {
  traps: 'M100,50 L92,54 C88,62 78,68 64,74 C74,80 84,92 92,108 L100,128 Z',
  deltSide: 'M58,71 C48,74 43,84 43,96 L46,100 C47,88 52,80 62,74 Z',
  deltRear: 'M64,75 C54,75 47,82 45,94 C47,102 51,104 55,104 C58,94 64,86 70,80 Z',
  rhomboids: 'M99,82 L91,86 C87,96 87,106 89,114 L99,118 Z',
  lats: 'M88,112 C80,104 72,100 64,106 C63,128 67,150 78,170 L90,178 C88,156 88,134 88,112 Z',
  lowerBack: 'M99,150 L92,152 C90,170 90,190 92,206 L99,208 Z',
  triceps: 'M50,105 C45,117 43,132 44,150 C47,158 52,160 56,156 C59,140 60,122 58,107 C56,104 53,103 50,105 Z',
  forearms: 'M44,164 C38,180 36,198 37,220 L46,222 C49,204 52,186 54,166 C51,162 47,161 44,164 Z',
  glutes: 'M99,208 C88,205 74,207 68,217 C64,233 68,248 78,254 C88,258 96,254 99,248 Z',
  hamstrings: 'M96,258 C86,256 74,256 68,262 C66,284 68,300 72,316 C80,320 88,320 94,314 C97,294 98,276 96,258 Z',
  calves: 'M92,330 C84,326 74,328 70,342 C70,358 74,372 80,382 C86,380 92,372 93,358 C94,348 94,338 92,330 Z',
};

const DETAILS = {
  front: 'M90,148 L99,148 M89,168 L99,168 M89,186 L99,186 M98,76 L98,124',
  back: 'M100,52 L100,230',
};

export const BODY_VIEWS = { front: FRONT, back: BACK };

/** Which view shows a muscle best (used for thumbnails and icons). */
export function muscleView(muscle) {
  if (FRONT[muscle] && !BACK[muscle]) return 'front';
  if (BACK[muscle] && !FRONT[muscle]) return 'back';
  return 'front';
}

const MIRROR = 'translate(200 0) scale(-1 1)';

function attrEscape(v) {
  return String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Render a full athlete silhouette.
 * @param {object} o
 * @param {'front'|'back'} o.view
 * @param {Record<string,string>} [o.fills] muscleId → colour
 * @param {boolean} [o.interactive] add data-action for tap handling
 * @param {string} [o.viewBox] crop
 * @param {string} [o.label] accessible label
 * @param {string} [o.cls] extra class
 */
export function renderBody({ view = 'front', fills = {}, interactive = false, viewBox = '0 0 200 410', label = '', cls = '' } = {}) {
  const shapes = view === 'back' ? BACK : FRONT;
  const muscles = Object.entries(shapes).map(([id, d]) => {
    const fill = fills[id] ? ` fill="${attrEscape(fills[id])}"` : '';
    const act = interactive ? ` data-action="muscle" data-muscle="${id}"` : '';
    return `<path class="muscle" d="${d}"${fill}${act} data-m="${id}"/>`;
  }).join('');
  const aria = label ? ` role="img" aria-label="${attrEscape(label)}"` : ' aria-hidden="true"';
  return `<svg class="body body-${view} ${attrEscape(cls)}" viewBox="${attrEscape(viewBox)}" xmlns="http://www.w3.org/2000/svg"${aria}>`
    + `<g class="silhouette"><ellipse cx="100" cy="30" rx="15" ry="19"/><path d="${OUTLINE}"/><path d="${OUTLINE}" transform="${MIRROR}"/></g>`
    + `<g class="muscles">${muscles}</g><g class="muscles" transform="${MIRROR}">${muscles}</g>`
    + `<path class="body-details" d="${DETAILS[view]}"/><path class="body-details" d="${DETAILS[view]}" transform="${MIRROR}"/>`
    + '</svg>';
}

export const PRIMARY_FILL = '#ff3b30';
export const SECONDARY_FILL = '#3b82f6'; // secondary movers in blue, primary in red (as in pro exercise apps)

export function exerciseFills(ex) {
  const fills = {};
  for (const m of ex.secondary || []) fills[m] = SECONDARY_FILL;
  for (const m of ex.primary || []) fills[m] = PRIMARY_FILL;
  return fills;
}

/** Card thumbnail: the view where the primary muscle lives. */
export function exerciseThumb(ex) {
  const first = (ex.primary || [])[0];
  const view = first ? muscleView(first) : 'front';
  return renderBody({ view, fills: exerciseFills(ex), cls: 'thumb' });
}

/** Front + back pair, e.g. for the technique modal. */
export function exerciseBodies(ex) {
  const fills = exerciseFills(ex);
  return renderBody({ view: 'front', fills, label: 'Вигляд спереду' }) + renderBody({ view: 'back', fills, label: 'Вигляд ззаду' });
}

const GROUP_CROP = {
  chest: { view: 'front', box: '44 50 112 90' },
  back: { view: 'back', box: '40 44 120 170' },
  shoulders: { view: 'front', box: '30 46 140 80' },
  legs: { view: 'front', box: '40 200 120 200' },
  biceps: { view: 'front', box: '22 84 156 150' },
  triceps: { view: 'back', box: '22 84 156 110' },
  forearms: { view: 'front', box: '24 146 152 90' },
  core: { view: 'front', box: '52 110 96 110' },
  cardio: { view: 'front', box: '40 200 120 200' },
};

export function groupIcon(group) {
  const g = GROUPS[group];
  const crop = GROUP_CROP[group];
  if (!g || !crop) return '';
  const fills = {};
  for (const m of g.muscles) fills[m] = PRIMARY_FILL;
  return renderBody({ view: crop.view, fills, viewBox: crop.box, cls: 'group-icon' });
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
