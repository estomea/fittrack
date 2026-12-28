// FitTrack — calc.js
// Pure math: no DOM, no storage. Every function is deterministic and covered
// by tests/app.test.js. Weights are always handled in kilograms internally.

import { PARTS, PART_IDS } from './data.js';

export const KG_PER_LB = 0.45359237;

// ------------------------------------------------------------ number utils

export function round(x, digits = 1) {
  const f = 10 ** digits;
  return Math.round((Number(x) + Number.EPSILON) * f) / f;
}

export function toDisplay(kg, units) {
  return units === 'lbs' ? kg / KG_PER_LB : kg;
}

export function fromDisplay(value, units) {
  const v = Number(value);
  if (!Number.isFinite(v)) return 0;
  return units === 'lbs' ? round(v * KG_PER_LB, 4) : v;
}

/** Ukrainian-style number: up to 2 decimals, comma separator, no trailing zeros. */
export function fmtNum(x, digits = 2) {
  const r = round(x, digits);
  return String(r).replace('.', ',');
}

export function unitLabel(units) {
  return units === 'lbs' ? 'lb' : 'кг';
}

export function fmtWeight(kg, units, digits = 1) {
  return `${fmtNum(toDisplay(kg, units), digits)} ${unitLabel(units)}`;
}

/** Compact tonnage (e.g. 12 450 кг or 12,5 т). */
export function fmtTonnage(kg, units) {
  const v = toDisplay(kg, units);
  if (units !== 'lbs' && v >= 10000) return `${fmtNum(v / 1000, 1)} т`;
  return `${Math.round(v).toLocaleString('uk-UA')} ${unitLabel(units)}`;
}

// --------------------------------------------------------- dumbbell logic

export function isWorkingSet(set) {
  return set.type !== 'W';
}

/**
 * Effective load of a set in kg.
 * - pair exercise + "single dumbbell" input → weight × 2
 * - pair exercise + "total" input           → weight as entered
 * - single-dumbbell / barbell / machine     → weight as entered
 */
export function effectiveWeight(set) {
  const w = Number(set.weight) || 0;
  if (set.dumbbellMode === 'pair' && set.inputMode !== 'total') return w * 2;
  return w;
}

/** Convert the stored weight of a set into the representation of another input mode. */
export function weightInMode(set, mode) {
  const w = Number(set.weight) || 0;
  if (set.dumbbellMode !== 'pair' || (set.inputMode || 'single') === mode) return w;
  return mode === 'total' ? w * 2 : w / 2;
}

/** Hint text shown under the weight input of a dumbbell set. */
export function dumbbellHint(set, ex, units) {
  if (!ex || ex.equipment !== 'dumbbells') return '';
  const parts = [];
  if (set.dumbbellMode === 'pair') {
    if (set.inputMode === 'total') parts.push(`= ${fmtWeight((Number(set.weight) || 0) / 2, units)} кожна`);
    else parts.push(`= ${fmtWeight(effectiveWeight(set), units)} разом`);
  } else {
    parts.push('одна гантель');
  }
  if (ex.perSide) parts.push('повторення на кожну сторону');
  return parts.join(' · ');
}

// --------------------------------------------------------- tonnage & 1RM

export function epley1RM(weight, reps) {
  const w = Number(weight) || 0;
  const r = Math.floor(Number(reps) || 0);
  if (w <= 0 || r <= 0) return 0;
  if (r === 1) return w;
  return w * (1 + r / 30);
}

// Until 2.15.2 these one-hand exercises were recorded as a pair of dumbbells, so their tonnage was doubled.
const ONE_HAND = new Set(['db-wrist-curl-one', 'db-wrist-radial', 'db-pronation']);

/** The same workout with one dumbbell where one was used (the stored record is not touched). */
export function fixOneHand(w) {
  if (!(w.exercises || []).some((e) => ONE_HAND.has(e.exerciseId) && e.sets.some((s) => s.dumbbellMode === 'pair'))) return w;
  const fix = (s) => (s.dumbbellMode === 'pair' ? { ...s, dumbbellMode: 'single', inputMode: 'single', weight: s.inputMode === 'total' ? s.weight / 2 : s.weight } : s);
  return { ...w, exercises: w.exercises.map((e) => (ONE_HAND.has(e.exerciseId) ? { ...e, sets: e.sets.map(fix) } : e)) };
}

/** Tonnage of one set: completed working sets only; per-side exercises count both sides. */
export function setTonnage(set, ex) {
  if (!set.completed || !isWorkingSet(set)) return 0;
  if (ex && (ex.measure === 'time' || ex.measure === 'cardio')) return 0;
  return effectiveWeight(set) * (Number(set.reps) || 0) * (ex && ex.perSide ? 2 : 1);
}

export function workoutTonnage(workout, getEx) {
  let total = 0;
  for (const e of workout.exercises || []) {
    const ex = getEx(e.exerciseId);
    for (const s of e.sets || []) total += setTonnage(s, ex);
  }
  return total;
}

export function workoutStats(workout, getEx) {
  let sets = 0;
  let reps = 0;
  let km = 0;
  let cardioSec = 0;
  for (const e of workout.exercises || []) {
    const ex = getEx ? getEx(e.exerciseId) : null;
    const cardio = Boolean(ex && ex.measure === 'cardio');
    for (const s of e.sets || []) {
      if (!s.completed || !isWorkingSet(s)) continue;
      sets += 1;
      if (cardio) { km += Number(s.dist) || 0; cardioSec += cardioSeconds(s); } else reps += Number(s.reps) || 0;
    }
  }
  let minutes = 0;
  if (workout.startedAt && workout.finishedAt) {
    minutes = Math.max(0, Math.round((Date.parse(workout.finishedAt) - Date.parse(workout.startedAt)) / 60000));
  }
  const cardioMin = Math.round(cardioSec / 60);
  // Total time covers both the clock time of the session and the logged cardio.
  minutes = Math.max(minutes, cardioMin);
  return { tonnage: workoutTonnage(workout, getEx), sets, reps, minutes, km: Math.round(km * 100) / 100, cardioMin };
}

/**
 * Metrics used for PR detection. 1RM and PR use one dumbbell for 'single'
 * exercises (effectiveWeight already handles it). Time-based exercises use
 * seconds as "volume"; bodyweight sets without load use reps as volume.
 */
export function setMetrics(set, ex) {
  const weight = effectiveWeight(set);
  const reps = Number(set.reps) || 0;
  if (ex && ex.measure === 'time') return { weight, e1rm: 0, volume: reps };
  // Cardio: the record is the longest distance in one entry.
  if (ex && ex.measure === 'cardio') return { weight: 0, e1rm: 0, volume: Number(set.dist) || 0 };
  if (weight <= 0) return { weight: 0, e1rm: 0, volume: reps };
  return { weight, e1rm: epley1RM(weight, reps), volume: weight * reps };
}

export function workoutSortKey(w) {
  return `${w.date}|${w.startedAt || ''}|${w.id}`;
}

function bestFrom(workouts, getEx) {
  const best = new Map();
  for (const w of workouts) {
    for (const e of w.exercises || []) {
      const ex = getEx(e.exerciseId);
      for (const s of e.sets || []) {
        if (!s.completed || !isWorkingSet(s)) continue;
        const m = setMetrics(s, ex);
        const b = best.get(e.exerciseId) || { weight: 0, e1rm: 0, volume: 0, count: 0 };
        b.weight = Math.max(b.weight, m.weight);
        b.e1rm = Math.max(b.e1rm, m.e1rm);
        b.volume = Math.max(b.volume, m.volume);
        b.count += 1;
        best.set(e.exerciseId, b);
      }
    }
  }
  return best;
}

/**
 * Returns a Set of set ids inside `workout` that are personal records: a
 * completed, non-warm-up set that beats every earlier set of the same exercise
 * (history before this workout plus earlier sets in this workout) in max
 * weight, max estimated 1RM or max set volume. The very first logged set of
 * an exercise is not a PR (there is nothing to beat yet).
 */
export function detectPRs(workout, history, getEx) {
  const key = workoutSortKey(workout);
  const prior = history.filter((h) => !h.deletedAt && h.id !== workout.id && workoutSortKey(h) < key);
  return takeRecords(workout, bestFrom(prior, getEx), getEx);
}

/**
 * Ids of the sets that beat `best` (the results before this workout). `best` is brought up to date, so a list
 * in order of time is checked in one pass instead of starting from the first workout every time.
 */
function takeRecords(workout, best, getEx) {
  const prs = new Set();
  const EPS = 1e-9;
  for (const e of workout.exercises || []) {
    const ex = getEx(e.exerciseId);
    for (const s of e.sets || []) {
      if (!s.completed || !isWorkingSet(s)) continue;
      const m = setMetrics(s, ex);
      const b = best.get(e.exerciseId);
      if (b && b.count > 0 && (m.weight > b.weight + EPS || m.e1rm > b.e1rm + EPS || m.volume > b.volume + EPS)) {
        prs.add(s.id);
      }
      const nb = b || { weight: 0, e1rm: 0, volume: 0, count: 0 };
      nb.weight = Math.max(nb.weight, m.weight);
      nb.e1rm = Math.max(nb.e1rm, m.e1rm);
      nb.volume = Math.max(nb.volume, m.volume);
      nb.count += 1;
      best.set(e.exerciseId, nb);
    }
  }
  return prs;
}

/** Hall of fame: best weight and best e1RM per exercise, with dates. */
export function personalRecords(history, getEx) {
  const map = new Map();
  for (const w of history) {
    if (w.deletedAt) continue;
    for (const e of w.exercises || []) {
      const ex = getEx(e.exerciseId);
      for (const s of e.sets || []) {
        if (!s.completed || !isWorkingSet(s)) continue;
        const m = setMetrics(s, ex);
        const r = map.get(e.exerciseId) || {
          exerciseId: e.exerciseId, weight: 0, weightReps: 0, weightDate: '', e1rm: 0, e1rmDate: '', volume: 0, lastDate: '',
        };
        if (m.weight > r.weight || (m.weight === r.weight && (Number(s.reps) || 0) > r.weightReps)) {
          r.weight = m.weight; r.weightReps = Number(s.reps) || 0; r.weightDate = w.date;
        }
        if (m.e1rm > r.e1rm) { r.e1rm = m.e1rm; r.e1rmDate = w.date; }
        r.volume = Math.max(r.volume, m.volume);
        if (w.date > r.lastDate) r.lastDate = w.date;
        map.set(e.exerciseId, r);
      }
    }
  }
  return [...map.values()].sort((a, b) => (b.lastDate > a.lastDate ? 1 : b.lastDate < a.lastDate ? -1 : b.e1rm - a.e1rm));
}

/** The most recent earlier performance of an exercise (for "Минулий раз"). */
export function lastPerformance(history, exerciseId, excludeWorkoutId) {
  let last = null;
  let lastKey = '';
  for (const w of history) {
    if (w.deletedAt || w.id === excludeWorkoutId || (last && w.date < last.date)) continue;
    const e = (w.exercises || []).find((x) => x.exerciseId === exerciseId);
    const sets = e ? (e.sets || []).filter((s) => s.completed) : [];
    if (!sets.length) continue;
    const key = workoutSortKey(w);
    if (!last || key > lastKey) { last = { date: w.date, workoutId: w.id, sets }; lastKey = key; }
  }
  return last;
}

/** Progress series for charts: one point per workout. */
export function exerciseSeries(history, exerciseId, getEx) {
  const ex = getEx(exerciseId);
  const points = [];
  const sorted = history.filter((w) => !w.deletedAt).sort((a, b) => (workoutSortKey(a) < workoutSortKey(b) ? -1 : 1));
  for (const w of sorted) {
    let maxWeight = 0;
    let e1rm = 0;
    let found = false;
    for (const e of w.exercises || []) {
      if (e.exerciseId !== exerciseId) continue;
      for (const s of e.sets || []) {
        if (!s.completed || !isWorkingSet(s)) continue;
        const m = setMetrics(s, ex);
        found = true;
        maxWeight = Math.max(maxWeight, m.weight);
        e1rm = Math.max(e1rm, m.e1rm);
      }
    }
    if (found) points.push({ date: w.date, workoutId: w.id, maxWeight, e1rm });
  }
  return points;
}

// ----------------------------------------------------------- muscle load

export function heatLevel(sets) {
  if (!(sets > 0)) return 0;
  if (sets < 6) return 1;
  if (sets < 12) return 2;
  return 3;
}

export const HEAT_COLORS = ['var(--muscle-idle)', 'var(--m1)', 'var(--m2)', 'var(--m3)']; // theme colours, see styles.css

export function heatColor(sets) {
  return HEAT_COLORS[heatLevel(sets)];
}

/**
 * Effective working sets per muscle over the last `days` days (today
 * included): +1 for each primary muscle, +0.5 for each secondary muscle.
 * Returns { muscleId: { sets, exercises: { exerciseId: sets } } }.
 */
export function muscleLoad(workouts, getEx, todayKey, days = 7) {
  const startKey = addDays(todayKey, -(days - 1));
  const out = {};
  const add = (muscle, value, exerciseId) => {
    const m = out[muscle] || (out[muscle] = { sets: 0, exercises: {} });
    m.sets += value;
    m.exercises[exerciseId] = (m.exercises[exerciseId] || 0) + value;
  };
  for (const w of workouts) {
    if (w.deletedAt || w.date < startKey || w.date > todayKey) continue;
    for (const e of w.exercises || []) {
      const ex = getEx(e.exerciseId);
      if (!ex) continue;
      for (const s of e.sets || []) {
        if (!s.completed || !isWorkingSet(s)) continue;
        // Cardio loads the legs by duration: one effective set per 10 minutes (1–4).
        const value = ex.measure === 'cardio' ? Math.min(4, Math.max(1, cardioSeconds(s) / 600)) : 1;
        for (const p of ex.primary || []) add(p, value, e.exerciseId);
        for (const p of ex.secondary || []) add(p, value / 2, e.exerciseId);
      }
    }
  }
  return out;
}

/**
 * Same as muscleLoad, but chest, biceps and triceps are split into parts (see PARTS): the emphasised part
 * of a primary muscle gets the full value, its other parts half. Without an emphasis (custom exercises,
 * secondary muscles) all parts of the muscle share the value equally.
 */
export function regionLoad(workouts, getEx, todayKey, days = 7) {
  const startKey = addDays(todayKey, -(days - 1));
  const out = {};
  for (const w of workouts) {
    if (w.deletedAt || w.date < startKey || w.date > todayKey) continue;
    for (const e of w.exercises || []) {
      const ex = getEx(e.exerciseId);
      if (!ex) continue;
      let value = 0;
      for (const s of e.sets || []) {
        if (!s.completed || !isWorkingSet(s)) continue;
        value += ex.measure === 'cardio' ? Math.min(4, Math.max(1, cardioSeconds(s) / 600)) : 1;
      }
      if (!value) continue;
      for (const [region, share] of Object.entries(exerciseShares(ex))) {
        const r = out[region] || (out[region] = { sets: 0, exercises: {} });
        r.sets += value * share;
        r.exercises[e.exerciseId] = (r.exercises[e.exerciseId] || 0) + value * share;
      }
    }
  }
  return out;
}

/** How much of one set each region gets: { regionId: 1 | 0.5 | 0.25… }. */
export function exerciseShares(ex) {
  const focus = ex.focus || [];
  const focusGroups = new Set(focus.map((p) => PARTS[p].group));
  const shares = {};
  const add = (muscle, value, primary) => {
    const parts = PART_IDS.filter((p) => PARTS[p].muscle === muscle);
    if (!parts.length) { shares[muscle] = Math.max(shares[muscle] || 0, value); return; }
    for (const p of parts) {
      const v = primary && focusGroups.has(PARTS[p].group) && !focus.includes(p) ? value / 2 : value;
      shares[p] = Math.max(shares[p] || 0, v);
    }
  };
  for (const m of ex.primary || []) add(m, 1, true);
  for (const m of ex.secondary || []) add(m, 0.5, false);
  return shares;
}

// --------------------------------------------------------- plate loading

/**
 * Exact plate calculator with a limited inventory.
 * inventory: { '25': platesPerSide, '20': ..., ... }
 * Returns the heaviest achievable load not exceeding the target, preferring
 * fewer plates on ties.
 */
export function calcPlates(targetKg, barKg, inventory) {
  const target = Number(targetKg) || 0;
  const bar = Number(barKg) || 0;
  const U = 100; // work in 0.01 kg integers to avoid float drift
  const perSideTarget = Math.floor(Math.round(((target - bar) / 2) * U * 10) / 10);
  if (perSideTarget <= 0) {
    return { perSide: [], achievedKg: bar, remainderKg: round(Math.max(0, target - bar), 2), exact: target === bar };
  }
  const sizes = Object.keys(inventory || {})
    .map((k) => ({ w: Math.round(Number(k) * U), n: Math.max(0, Math.min(20, Math.floor(Number(inventory[k]) || 0))) }))
    .filter((p) => p.w > 0 && p.n > 0)
    .sort((a, b) => b.w - a.w);
  const suffix = new Array(sizes.length + 1).fill(0);
  for (let i = sizes.length - 1; i >= 0; i -= 1) suffix[i] = suffix[i + 1] + sizes[i].w * sizes[i].n;

  let best = { sum: -1, count: Infinity, combo: [] };
  const combo = new Array(sizes.length).fill(0);
  let steps = 0;
  const dfs = (i, sum, count) => {
    steps += 1;
    if (steps > 200000) return;
    if (sum > best.sum || (sum === best.sum && count < best.count)) {
      best = { sum, count, combo: combo.slice() };
    }
    if (i >= sizes.length || best.sum === perSideTarget && count >= best.count) return;
    if (sum + suffix[i] < best.sum) return;
    const { w, n } = sizes[i];
    const maxK = Math.min(n, Math.floor((perSideTarget - sum) / w));
    for (let k = maxK; k >= 0; k -= 1) {
      combo[i] = k;
      dfs(i + 1, sum + k * w, count + k);
      if (best.sum === perSideTarget && best.count <= count + k) break;
    }
    combo[i] = 0;
  };
  dfs(0, 0, 0);
  const perSide = [];
  best.combo.forEach((k, i) => { for (let j = 0; j < k; j += 1) perSide.push(sizes[i].w / U); });
  const achievedKg = round(bar + (2 * best.sum) / U, 2);
  return { perSide, achievedKg, remainderKg: round(target - achievedKg, 2), exact: best.sum === perSideTarget && Math.abs(target - achievedKg) < 1e-9 };
}

// ------------------------------------------------- plate-loaded dumbbells

/** Is this a dumbbell exercise done with the user's own plate-loaded dumbbells? */
export const usesDbPlates = (ex, settings) => Boolean(settings.dbAdjustable && ex && ex.equipment === 'dumbbells');

/** Two dumbbells share the plates; an exercise with one dumbbell may take all of them. */
const dbCount = (ex) => (ex && ex.dumbbellMode === 'pair' ? 2 : 1);

/** Plates that fit on ONE side of a dumbbell: [[size, how many], …], big ones first. */
function sidePlates(ex, settings) {
  return Object.entries(settings.dbPlates || {})
    .map(([size, n]) => [Number(size), Math.floor((Number(n) || 0) / (2 * dbCount(ex)))])
    .filter(([size, n]) => size > 0 && n > 0)
    .sort((a, b) => b[0] - a[0]);
}

/** Every weight of one dumbbell that can be put together, the bare handle included; sorted. */
export function dumbbellLoads(ex, settings) {
  let sums = new Set([0]);
  for (const [size, n] of sidePlates(ex, settings)) {
    const next = new Set();
    for (const s of sums) for (let k = 0; k <= n; k += 1) next.add(round(s + k * size, 2));
    sums = next;
  }
  const handle = Number(settings.dbHandleKg) || 0;
  return [...sums].map((s) => round(handle + s * 2, 2)).filter((w) => w > 0).sort((a, b) => a - b);
}

/** The same weights the way the user writes them («за 1 гантелю» or «сума двох»); null for other equipment. */
export function gymLoads(ex, set, settings) {
  if (!usesDbPlates(ex, settings)) return null;
  const k = set && set.dumbbellMode === 'pair' && set.inputMode === 'total' ? 2 : 1;
  return dumbbellLoads(ex, settings).map((w) => round(w * k, 2));
}

/** What to take off and what to add to get from one side to another. */
export function plateChange(from, to) {
  const add = [...to];
  const remove = [];
  for (const p of from) {
    const i = add.indexOf(p);
    if (i >= 0) add.splice(i, 1); else remove.push(p);
  }
  return { remove, add };
}

/**
 * Plates for one side of a dumbbell that weighs `kg` in total.
 * Of all exact ways it takes the one with the fewest changes from `from` (what is on now), then the fewest plates.
 * → { perSide, exact: true } or, when the weight cannot be put together, { exact: false, below, above }.
 */
export function dumbbellPlates(kg, ex, settings, from = []) {
  const target = Math.round(((Number(kg) || 0) - (Number(settings.dbHandleKg) || 0)) * 50); // one side, 0.01 kg
  const sizes = sidePlates(ex, settings).map(([size, n]) => [size, Math.round(size * 100), n]);
  const rest = sizes.map((_, i) => sizes.slice(i).reduce((s, [, w, n]) => s + w * n, 0));
  let best = null;
  let steps = 0;
  const go = (i, left, plates) => {
    steps += 1;
    if (left === 0) {
      const { remove, add } = plateChange(from, plates);
      const cost = (remove.length + add.length) * 100 + plates.length;
      if (!best || cost < best.cost) best = { cost, perSide: [...plates] };
      return;
    }
    if (i >= sizes.length || left > rest[i] || steps > 20000) return;
    const [size, w, n] = sizes[i];
    for (let k = Math.min(n, Math.floor(left / w)); k >= 0; k -= 1) go(i + 1, left - k * w, plates.concat(Array(k).fill(size)));
  };
  if (target >= 0) go(0, target, []);
  if (best) return { perSide: best.perSide, exact: true };
  const loads = dumbbellLoads(ex, settings);
  const above = loads.find((w) => w > kg);
  return { perSide: [], exact: false, below: loads.filter((w) => w < kg).pop() || null, above: above || null };
}

// ------------------------------------------------------- dates & streaks

export function dateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseDateKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

export function addDays(key, n) {
  const d = parseDateKey(key);
  d.setDate(d.getDate() + n);
  return dateKey(d);
}

/** Monday of the week containing `key`. */
export function weekStart(key) {
  const d = parseDateKey(key);
  const dow = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - dow);
  return dateKey(d);
}

/**
 * Weekly streak: consecutive weeks (Mon–Sun) in which the number of distinct
 * training days reached the target (= number of scheduled weekdays, min 1).
 * The current week counts once reached and never breaks the streak while it
 * is still in progress.
 */
export function weeklyStreak(workouts, schedule, todayKey) {
  const target = Math.max(1, (schedule || []).length);
  const daysByWeek = new Map();
  for (const w of workouts) {
    if (w.deletedAt) continue;
    const ws = weekStart(w.date);
    if (!daysByWeek.has(ws)) daysByWeek.set(ws, new Set());
    daysByWeek.get(ws).add(w.date);
  }
  const count = (ws) => (daysByWeek.get(ws) ? daysByWeek.get(ws).size : 0);
  const current = weekStart(todayKey);
  const thisWeek = count(current);
  let streak = thisWeek >= target ? 1 : 0;
  let ws = addDays(current, -7);
  while (count(ws) >= target) {
    streak += 1;
    ws = addDays(ws, -7);
  }
  return { streak, thisWeek, target };
}

/**
 * Status of a calendar day: 'done' | 'missed' | 'planned' | 'rest' | 'future'.
 * Missed days are only counted from the first-ever workout onwards.
 */
export function dayStatus(key, workoutDates, schedule, todayKey, firstKey, overrides = null) {
  if (workoutDates.has(key)) return 'done';
  const once = overrides && Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] : null;
  const scheduled = once ? once !== 'rest' : (schedule || []).includes(parseDateKey(key).getDay());
  if (key >= todayKey) return scheduled ? 'planned' : 'future';
  if (scheduled && firstKey && key >= firstKey) return 'missed';
  return 'rest';
}

// ------------------------------------------------------- weekly plan

/** Default weekday → program day mapping: scheduled weekdays (Mon first) rotate through the days. */
function rotationDay(dow, schedule, program) {
  if (!program || !program.days.length) return null;
  const order = [...(schedule || [])].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  const idx = order.indexOf(dow);
  return program.days[(idx < 0 ? 0 : idx) % program.days.length];
}

/**
 * What is planned for a date: { train: boolean, day: programDay|null, source: 'override'|'week' }.
 * One-off overrides win over the weekday plan; the weekday plan falls back to rotation.
 */
export function planForDate(key, settings, program) {
  const overrides = settings.planOverrides || {};
  const findDay = (id) => (program ? program.days.find((d) => d.id === id) || null : null);
  const dow = parseDateKey(key).getDay();
  if (Object.prototype.hasOwnProperty.call(overrides, key)) {
    const v = overrides[key];
    if (v === 'rest') return { train: false, day: null, source: 'override' };
    return { train: true, day: findDay(v) || rotationDay(dow, settings.schedule, program), source: 'override' };
  }
  if (!(settings.schedule || []).includes(dow)) return { train: false, day: null, source: 'week' };
  const planned = settings.dayPlan && settings.dayPlan[String(dow)];
  return { train: true, day: findDay(planned) || rotationDay(dow, settings.schedule, program), source: 'week' };
}

const trainedDates = (workouts) => new Set(workouts.filter((w) => !w.deletedAt).map((w) => w.date));

/**
 * Move the workout planned for `from` to `to` (one time, the weekly plan stays).
 * A workout already planned for `to` goes to the next day, and so on until a free day.
 * Returns { overrides, moved: [{ day, key }] } — `moved[0]` is the workout itself — or null.
 */
export function moveWorkout(from, to, settings, program, workouts) {
  const source = planForDate(from, settings, program);
  const done = trainedDates(workouts);
  if (!source.train || !source.day || from === to || done.has(to)) return null;
  const changes = new Map([[from, 'rest']]);
  const moved = [];
  let carried = source.day;
  let key = to;
  for (let i = 0; i < 30; i += 1, key = addDays(key, 1)) {
    if (done.has(key)) continue;
    const there = key === from ? null : planForDate(key, settings, program);
    changes.set(key, carried.id);
    moved.push({ day: carried, key });
    if (!there || !there.train || !there.day) break;
    carried = there.day;
  }
  const overrides = { ...(settings.planOverrides || {}) };
  for (const [k, v] of changes) {
    delete overrides[k];
    const base = planForDate(k, { ...settings, planOverrides: {} }, program);
    if (v !== (base.train && base.day ? base.day.id : base.train ? null : 'rest')) overrides[k] = v;
  }
  return { overrides, moved };
}

/** Days a workout can be moved to: the coming week without `from` and without days already trained. */
export function moveTargets(from, settings, program, workouts, todayKey, days = 7) {
  const out = [];
  for (let i = 0; i < days; i += 1) {
    const key = addDays(todayKey, i);
    const move = moveWorkout(from, key, settings, program, workouts);
    if (move) out.push({ key, free: move.moved.length === 1, moved: move.moved.slice(1) });
  }
  return out;
}

/**
 * The planned workout missed in the last three days: { key, day } or null. It is not «missed» when the same
 * program day, or any workout on an unplanned day, was done afterwards.
 */
export function missedWorkout(workouts, settings, program, todayKey) {
  const live = workouts.filter((w) => !w.deletedAt);
  const done = trainedDates(live);
  const first = live.reduce((m, w) => (w.date < m ? w.date : m), todayKey);
  for (let i = 1; i <= 3; i += 1) {
    const key = addDays(todayKey, -i);
    if (key < first || done.has(key)) continue;
    const plan = planForDate(key, settings, program);
    if (!plan.train || !plan.day) continue;
    const made = live.some((w) => w.date > key && w.date <= todayKey && (w.dayId === plan.day.id || !planForDate(w.date, settings, program).train));
    if (!made) return { key, day: plan.day };
  }
  return null;
}

/** Monday-first list of the 7 date keys of the week containing todayKey. */
export function weekKeys(todayKey) {
  const start = weekStart(todayKey);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/**
 * Status of each day of the current week for the home screen strip:
 * 'done' (workout logged), 'rest', 'planned' (today or later), 'missed' (past planned day).
 */
export function weekStrip(workouts, settings, program, todayKey) {
  const byDate = new Map();
  for (const w of workouts) if (!w.deletedAt && !byDate.has(w.date)) byDate.set(w.date, w);
  return weekKeys(todayKey).map((key) => {
    const plan = planForDate(key, settings, program);
    const workout = byDate.get(key) || null;
    let status;
    if (workout) status = 'done';
    else if (!plan.train) status = 'rest';
    else status = key >= todayKey ? 'planned' : 'missed';
    return { key, status, plan, workout, isToday: key === todayKey };
  });
}

/** Share of planned days this month (up to yesterday, plus today once trained) that were trained: { done, planned, pct|null }. */
export function monthConsistency(workouts, settings, program, todayKey) {
  const monthStart = `${todayKey.slice(0, 8)}01`;
  const trained = new Set(workouts.filter((w) => !w.deletedAt && w.date >= monthStart && w.date <= todayKey).map((w) => w.date));
  let planned = 0;
  let done = 0;
  for (let key = monthStart; key <= todayKey; key = addDays(key, 1)) {
    const plan = planForDate(key, settings, program);
    // Today only counts once it has been trained — the day is not over yet.
    if (key === todayKey && !trained.has(key)) continue;
    if (plan.train) {
      planned += 1;
      if (trained.has(key)) done += 1;
    }
  }
  if (!planned) return { done: trained.size, planned: 0, pct: trained.size ? 100 : null };
  return { done, planned, pct: Math.round((done / planned) * 100) };
}

/** 'YYYY-MM' moved by n months. */
export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}

/**
 * What one month looked like. The running month is compared with the same days of the month before
 * (`prev`), so the 5th is never compared with a whole month; `prevFull` is always the whole month.
 *   records: exercises that set at least one record
 *   up / flat: exercises by the change of their best result (1RM; seconds or reps without weight)
 *              against everything before the month, or against the first session of the month.
 *              «flat» needs 3+ sessions — fewer say nothing about progress.
 *   groups: working sets per muscle group
 */
export function monthSummary(workouts, getEx, month, todayKey) {
  const live = workouts.filter((w) => !w.deletedAt && w.finishedAt && w.date <= todayKey)
    .sort((a, b) => (workoutSortKey(a) < workoutSortKey(b) ? -1 : 1));
  const inMonth = (m, lastDay = 31) => live.filter((w) => w.date.startsWith(`${m}-`) && Number(w.date.slice(8)) <= lastDay);
  const totals = (list) => {
    const t = { workouts: list.length, sets: 0, tonnage: 0, minutes: 0 };
    for (const w of list) {
      const s = workoutStats(w, getEx);
      t.sets += s.sets; t.tonnage += s.tonnage; t.minutes += s.minutes;
    }
    return t;
  };
  const running = todayKey.startsWith(`${month}-`);
  const before = addMonths(month, -1);
  const list = inMonth(month);
  const records = new Set();
  const groups = new Map();
  const results = new Map(); // exercise → best result of every session of the month
  const best = bestFrom(live.filter((w) => w.date < `${month}-01`), getEx);
  for (const w of list) {
    const prs = takeRecords(w, best, getEx);
    for (const e of w.exercises || []) {
      const ex = getEx(e.exerciseId);
      if (!ex) continue;
      const work = (e.sets || []).filter((s) => s.completed && isWorkingSet(s));
      if (!work.length) continue;
      if (work.some((s) => prs.has(s.id))) records.add(ex.id);
      if (ex.measure === 'cardio') continue;
      groups.set(ex.group, (groups.get(ex.group) || 0) + work.length);
      if (!results.has(ex.id)) results.set(ex.id, []);
      results.get(ex.id).push(bestResult(work, ex));
    }
  }
  const start = `${month}-01`;
  const older = new Map();
  for (const w of live) {
    if (w.date >= start) break;
    for (const e of w.exercises || []) {
      if (!results.has(e.exerciseId)) continue;
      const work = (e.sets || []).filter((s) => s.completed && isWorkingSet(s));
      if (!work.length) continue;
      const r = bestResult(work, getEx(e.exerciseId));
      const b = older.get(e.exerciseId);
      if (!b || r.e1rm > b.e1rm || (r.e1rm === b.e1rm && r.volume > b.volume)) older.set(e.exerciseId, r);
    }
  }
  const changes = [];
  for (const [exerciseId, sessions] of results) {
    const base = older.get(exerciseId) || (sessions.length > 1 ? sessions[0] : null);
    if (!base) continue;
    // Weighted sets are compared by 1RM; when either side has no weight, by reps / seconds.
    const key = base.e1rm > 0 && sessions.some((r) => r.e1rm > 0) ? 'e1rm' : 'volume';
    const best = sessions.reduce((a, b) => (b[key] > a[key] ? b : a));
    if (!(base[key] > 0)) continue;
    changes.push({ exerciseId, sessions: sessions.length, pct: Math.round(((best[key] - base[key]) / base[key]) * 100), set: best.set });
  }
  return {
    month,
    running,
    ...totals(list),
    prev: totals(inMonth(before, running ? Number(todayKey.slice(8)) : 31)),
    prevFull: totals(inMonth(before)),
    records: [...records],
    up: changes.filter((c) => c.pct >= 1).sort((a, b) => b.pct - a.pct),
    flat: changes.filter((c) => c.pct < 1 && c.sessions >= 3).sort((a, b) => a.pct - b.pct || b.sessions - a.sessions),
    groups: [...groups].map(([group, sets]) => ({ group, sets })).sort((a, b) => b.sets - a.sets),
  };
}

// ------------------------------------------------------ program review

export const REVIEW_WEEKS = 8;
const REVIEW_MIN_SESSIONS = 4; // fewer sessions say nothing about progress
const REVIEW_GROWTH = 2; // %, one more rep is about +2.5% of the 1RM

/** Working-set results of an exercise per workout, oldest first. */
function sessionResults(list, exerciseId, ex) {
  const out = [];
  for (const w of list) {
    const work = (w.exercises || []).filter((e) => e.exerciseId === exerciseId)
      .flatMap((e) => (e.sets || []).filter((s) => s.completed && isWorkingSet(s)));
    if (work.length) out.push(bestResult(work, ex));
  }
  return out;
}

const topResult = (results, key) => results.reduce((a, b) => (b[key] > a[key] ? b : a));

/**
 * How the active program works: which exercises grew since it was started (or last reviewed), which stand still.
 * The best of the first two sessions is compared with the best of the last three.
 * Returns null without workouts, or { since, weeks, left, due, items: [{ exerciseId, sessions, pct, state, from, to }] };
 * state: 'up' | 'flat' | 'few' (not enough sessions).
 */
export function programReview(workouts, program, settings, getEx, todayKey) {
  if (!program) return null;
  const live = workouts.filter((w) => !w.deletedAt && w.finishedAt && w.date <= todayKey)
    .sort((a, b) => (workoutSortKey(a) < workoutSortKey(b) ? -1 : 1));
  const own = live.filter((w) => w.programId === program.id);
  const mark = settings.programReview && settings.programReview.id === program.id ? settings.programReview.since : null;
  let since = mark;
  if (!since) {
    // The start of the current run: a break longer than four weeks starts the count again.
    for (let i = own.length - 1; i >= 0; i -= 1) {
      if (since && addDays(own[i].date, 28) < since) break;
      since = own[i].date;
    }
  }
  if (!since) return null;
  const days = Math.max(0, Math.round((parseDateKey(todayKey) - parseDateKey(since)) / 86400000));
  const weeks = Math.floor(days / 7);
  const list = live.filter((w) => w.date >= since);
  const items = [];
  for (const id of new Set(program.days.flatMap((d) => d.exercises.map((x) => x.exerciseId)))) {
    const ex = getEx(id);
    if (!ex || ex.measure === 'cardio') continue;
    const results = sessionResults(list, id, ex);
    const item = { exerciseId: id, sessions: results.length, pct: 0, state: 'few', from: null, to: null };
    if (results.length >= REVIEW_MIN_SESSIONS) {
      const early = results.slice(0, 2);
      const late = results.slice(-3).filter((r) => !early.includes(r));
      const key = early.some((r) => r.e1rm > 0) && late.some((r) => r.e1rm > 0) ? 'e1rm' : 'volume';
      const a = topResult(early, key);
      const b = topResult(late, key);
      item.from = a.set;
      item.to = b.set;
      item.pct = a[key] > 0 ? Math.round(((b[key] - a[key]) / a[key]) * 100) : 0;
      item.state = item.pct >= REVIEW_GROWTH ? 'up' : 'flat';
    }
    items.push(item);
  }
  const rank = { up: 0, flat: 1, few: 2 };
  items.sort((a, b) => rank[a.state] - rank[b.state] || b.pct - a.pct);
  return { since, weeks, left: Math.max(0, REVIEW_WEEKS - weeks), due: weeks >= REVIEW_WEEKS && items.some((i) => i.state !== 'few'), items };
}

/**
 * Exercises that can take the place of `id` in the program: same muscle, same kind of set, equipment the
 * program already uses, not in the program yet. Best match first.
 */
export function replacementsFor(id, program, getEx, all, limit = 3) {
  const ex = getEx(id);
  if (!ex || !program) return [];
  const inside = new Set(program.days.flatMap((d) => d.exercises.map((x) => x.exerciseId)));
  const equipment = new Set([...inside].map((x) => getEx(x)).filter(Boolean).map((e) => e.equipment));
  const score = (e) => ((ex.alternatives || []).includes(e.id) ? 4 : 0)
    + (e.equipment === ex.equipment ? 2 : 0)
    + (Boolean(e.compound) === Boolean(ex.compound) ? 2 : 0)
    + ((ex.focus || []).some((f) => (e.focus || []).includes(f)) ? 2 : 0)
    + (e.primary.join() === ex.primary.join() ? 1 : 0)
    + (Boolean(e.perSide) === Boolean(ex.perSide) ? 1 : 0)
    - (e.anim === ex.anim ? 3 : 0); // the same movement would stand still as well
  const notStrength = ['jump-squat', 'generic']; // jumps, burpees, rotator cuff work
  return all.filter((e) => e.id !== id && !inside.has(e.id) && !notStrength.includes(e.anim) && equipment.has(e.equipment) && e.group === ex.group
      && e.measure === ex.measure && e.primary[0] === ex.primary[0])
    .map((e, i) => ({ e, i, s: score(e) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map(({ e }) => e);
}

/** The program with some exercises swapped ({ oldId: newId }); sets, reps, supersets and day ids stay. */
export function swapExercises(program, swaps) {
  return {
    ...program,
    days: program.days.map((d) => ({ ...d, exercises: d.exercises.map((x) => (swaps[x.exerciseId] ? { ...x, exerciseId: swaps[x.exerciseId] } : { ...x })) })),
  };
}

// -------------------------------------------------------- year summary

/**
 * One calendar year up to todayKey, or null without workouts.
 *   records: how many times an exercise set a record in a workout
 *   growth:  first session of the year → the best later one, 3+ sessions, best first
 *   weeks:   the longest run of consecutive weeks with at least one workout
 */
export function yearSummary(workouts, getEx, year, todayKey) {
  const live = workouts.filter((w) => !w.deletedAt && w.finishedAt && w.date <= todayKey)
    .sort((a, b) => (workoutSortKey(a) < workoutSortKey(b) ? -1 : 1));
  const list = live.filter((w) => w.date.startsWith(`${year}-`));
  if (!list.length) return null;
  const out = { year: Number(year), running: todayKey.startsWith(`${year}-`) && todayKey.slice(5) !== '12-31', workouts: list.length, sets: 0, reps: 0, tonnage: 0, minutes: 0, km: 0, records: 0 };
  const months = new Array(12).fill(0);
  const dows = new Array(7).fill(0);
  const groups = new Map();
  const results = new Map();
  const best = bestFrom(live.filter((w) => w.date < `${year}-01-01`), getEx);
  for (const w of list) {
    const s = workoutStats(w, getEx);
    out.sets += s.sets; out.reps += s.reps; out.tonnage += s.tonnage; out.minutes += s.minutes; out.km += s.km;
    months[Number(w.date.slice(5, 7)) - 1] += 1;
    dows[parseDateKey(w.date).getDay()] += 1;
    const prs = takeRecords(w, best, getEx);
    const seen = new Set();
    for (const e of w.exercises || []) {
      const ex = getEx(e.exerciseId);
      if (!ex) continue;
      const work = (e.sets || []).filter((x) => x.completed && isWorkingSet(x));
      if (!work.length) continue;
      if (!seen.has(ex.id) && work.some((x) => prs.has(x.id))) { out.records += 1; seen.add(ex.id); }
      if (ex.measure === 'cardio') continue;
      groups.set(ex.group, (groups.get(ex.group) || 0) + work.length);
      if (!results.has(ex.id)) results.set(ex.id, []);
      results.get(ex.id).push(bestResult(work, ex));
    }
  }
  const growth = [];
  for (const [exerciseId, sessions] of results) {
    if (sessions.length < 3) continue;
    const key = sessions[0].e1rm > 0 ? 'e1rm' : 'volume';
    const top = topResult(sessions.slice(1), key);
    if (!(sessions[0][key] > 0)) continue;
    const pct = Math.round(((top[key] - sessions[0][key]) / sessions[0][key]) * 100);
    if (pct >= 1) growth.push({ exerciseId, pct, from: sessions[0].set, to: top.set });
  }
  const weekSet = [...new Set(list.map((w) => weekStart(w.date)))].sort();
  let weeks = 0;
  let run = 0;
  weekSet.forEach((ws, i) => { run = i && addDays(weekSet[i - 1], 7) === ws ? run + 1 : 1; weeks = Math.max(weeks, run); });
  return {
    ...out,
    km: Math.round(out.km * 10) / 10,
    first: list[0].date,
    lastMonth: todayKey.startsWith(`${year}-`) ? Number(todayKey.slice(5, 7)) - 1 : 11, // the calendar ends here
    dates: [...new Set(list.map((w) => w.date))],
    months,
    bestMonth: months.indexOf(Math.max(...months)),
    favouriteDow: dows.indexOf(Math.max(...dows)),
    weeks,
    groups: [...groups].map(([group, sets]) => ({ group, sets })).sort((a, b) => b.sets - a.sets),
    load: regionLoad(list, getEx, list[list.length - 1].date, 366),
    growth: growth.sort((a, b) => b.pct - a.pct),
  };
}

function bestResult(sets, ex) {
  let out = { e1rm: 0, volume: 0, set: sets[0] };
  for (const s of sets) {
    const m = setMetrics(s, ex);
    if (m.e1rm > out.e1rm || (m.e1rm === out.e1rm && m.volume > out.volume)) out = { e1rm: m.e1rm, volume: Math.max(out.volume, m.volume), set: s };
    else out.volume = Math.max(out.volume, m.volume);
  }
  return out;
}

/**
 * Another exercise in place of `entry` during a workout. Finished sets are kept; the rest is taken from `fresh`
 * (an entry built for the new exercise) and an unfinished warm-up is replaced by `warmup`.
 * Kilograms and reps mean nothing in minutes and seconds, so there the finished sets stay with the old exercise.
 */
export function replaceExercise(entry, oldEx, newEx, fresh, warmup = null) {
  const done = entry.sets.filter((s) => s.completed);
  if (done.length && (!oldEx || oldEx.measure !== newEx.measure)) return [{ ...entry, sets: done }, { ...fresh, ss: null }];
  const left = Math.max(done.length ? 0 : 1, fresh.sets.length - done.filter((s) => s.type !== 'W').length);
  const sets = [
    ...(warmup ? [warmup] : []),
    ...done.map((s) => ({ ...s, dumbbellMode: newEx.dumbbellMode })),
    ...(left ? fresh.sets.slice(-left) : []),
  ];
  const next = { ...entry, exerciseId: newEx.id, sets };
  if (newEx.measure === 'cardio') { next.ss = null; delete next.target; } // sets × reps is not a goal for minutes
  return [next];
}

/** The corrected record: same id, moved start time, new end; unticked sets are dropped. */
export function correctedWorkout(d, original, getEx) {
  const minutes = d.edit.minutes;
  const { edit: _edit, ...w } = d;
  let { startedAt, finishedAt } = original;
  if (w.date !== original.date || !startedAt) {
    const at = parseDateKey(w.date);
    const was = startedAt ? new Date(startedAt) : null;
    at.setHours(was ? was.getHours() : 12, was ? was.getMinutes() : 0, was ? was.getSeconds() : 0, 0);
    startedAt = at.toISOString();
  }
  if (startedAt !== original.startedAt || minutes !== workoutStats(original, getEx).minutes) {
    finishedAt = new Date(Date.parse(startedAt) + minutes * 60000).toISOString();
  }
  return {
    ...w, startedAt, finishedAt: finishedAt || startedAt,
    exercises: d.exercises.map((e) => ({ ...e, sets: e.sets.filter((s) => s.completed) })).filter((e) => e.sets.length),
  };
}

/** Next planned training day from today (inclusive unless already trained today), within 14 days. */
export function nextPlannedDay(workouts, settings, program, todayKey) {
  const trainedToday = workouts.some((w) => !w.deletedAt && w.date === todayKey);
  for (let i = trainedToday ? 1 : 0; i < 15; i += 1) {
    const key = addDays(todayKey, i);
    const plan = planForDate(key, settings, program);
    if (plan.train) return { key, ...plan };
  }
  return null;
}

/** Month grid starting on Monday; padding cells are null. */
export function monthGrid(year, month0) {
  const first = new Date(year, month0, 1, 12);
  const pad = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month0 + 1, 0, 12).getDate();
  const cells = new Array(pad).fill(null);
  for (let d = 1; d <= daysInMonth; d += 1) cells.push(dateKey(new Date(year, month0, d, 12)));
  while (cells.length % 7) cells.push(null);
  return cells;
}

// ------------------------------------------------------------ UX helpers

/** Quick stepper increments in display units: [small, big]. */
export function weightSteps(ex, units) {
  const db = !ex || ex.equipment === 'dumbbells' || ex.equipment === 'bodyweight';
  if (units === 'lbs') return db ? [2.5, 5] : [5, 10];
  return db ? [1, 2.5] : [2.5, 5];
}

/** Rest after a set: a superset has its own (shorter) rest, taken once after the whole pair. */
export function restSeconds(ex, settings, inSuperset = false) {
  if (inSuperset) return settings.restSuperset;
  return ex && ex.compound ? settings.restCompound : settings.restIsolation;
}

export function fmtClock(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

// ------------------------------------------------------------- backups

export const BACKUP_DAYS = 14;

/**
 * Backup reminder: null, or { days, workouts, never } when there are workouts that are not in any backup
 * and the last export (or, without exports, the first workout) was at least two weeks ago.
 */
export function backupReminder(lastExport, workouts, todayKey, snoozeUntil = null) {
  if (snoozeUntil && todayKey < snoozeUntil) return null;
  const done = (workouts || []).filter((w) => !w.deletedAt && w.finishedAt);
  const at = lastExport ? new Date(lastExport) : null;
  const known = at && Number.isFinite(at.getTime());
  const unsaved = known ? done.filter((w) => new Date(w.updatedAt || w.finishedAt) > at) : done;
  if (!unsaved.length) return null;
  const from = known ? dateKey(at) : done.reduce((min, w) => (w.date < min ? w.date : min), todayKey);
  const days = Math.round((parseDateKey(todayKey) - parseDateKey(from)) / 86400000);
  return days >= BACKUP_DAYS ? { days, workouts: unsaved.length, never: !known } : null;
}

// ------------------------------------------------------------- warm-up

/** Smallest realistic weight increment for rounding, in the set's own representation (kg). */
export function gymStepKg(ex, set, settings) {
  if (!ex) return 2.5;
  if (ex.equipment === 'dumbbells') {
    const own = usesDbPlates(ex, settings) ? sidePlates(ex, settings).pop() : null;
    const step = own ? own[0] * 2 : settings.dumbbellStepKg || 2.5;
    return set && set.dumbbellMode === 'pair' && set.inputMode === 'total' ? step * 2 : step;
  }
  if (ex.equipment === 'barbell') {
    const avail = Object.keys(settings.plates || {}).filter((k) => settings.plates[k] > 0).map(Number);
    return (avail.length ? Math.min(...avail) : 1.25) * 2;
  }
  return 2.5;
}

/** The next heavier (dir 1) or lighter (−1) weight the gym really has; null when there is none lighter. */
export function nextGymWeight(weight, dir, ex, set, settings) {
  const loads = gymLoads(ex, set, settings);
  const found = loads && (dir > 0 ? loads.find((w) => w > weight + 1e-6) : loads.filter((w) => w < weight - 1e-6).pop());
  if (found) return found;
  const next = round(weight + dir * gymStepKg(ex, set, settings), 2);
  return next > 0 && (dir > 0 || !loads) ? next : null;
}

export function roundToStep(weight, step) {
  if (!(step > 0)) return weight;
  return round(Math.round(weight / step) * step, 2);
}

/** Warm-up ladder: [share of working weight, reps]. */
export const WARMUP_SCHEME = Object.freeze([[0.5, 10], [0.7, 6], [0.85, 3]]);

/**
 * Warm-up sets at 50 / 70 / 85 % of the working weight, rounded to the gym
 * step, never below `minWeight` (e.g. the empty bar) and never reaching the
 * working weight. Duplicate weights after rounding are dropped (→ 1–3 sets).
 * `loads` — the weights that exist (gymLoads), if they are known.
 */
export function warmupSets(workingWeight, step, minWeight = 0, loads = null) {
  const out = [];
  const floor = Math.max(minWeight, step);
  for (const [pct, reps] of WARMUP_SCHEME) {
    const goal = workingWeight * pct;
    // Plate-loaded dumbbells: the closest weight that can be put together, otherwise a multiple of the step.
    const w = loads && loads.length
      ? loads.reduce((a, b) => (Math.abs(b - goal) < Math.abs(a - goal) ? b : a))
      : Math.max(floor, roundToStep(goal, step));
    if (w >= workingWeight) continue;
    if (out.length && out[out.length - 1].weight === w) continue;
    out.push({ weight: w, reps });
  }
  return out;
}

// --------------------------------------------------------- progression

/**
 * The set of last time that corresponds to set #index now: warm-ups are matched with warm-ups and working
 * sets with working sets, so an added or skipped warm-up does not shift the hints.
 */
export function matchPrevSet(sets, index, prevSets) {
  if (!prevSets || !sets[index]) return null;
  const warm = sets[index].type === 'W';
  const n = sets.slice(0, index).filter((s) => (s.type === 'W') === warm).length;
  return prevSets.filter((s) => (s.type === 'W') === warm)[n] || null;
}

/**
 * How the last session of an exercise felt: 'easy', 'normal', 'hard' or null when too few sets were rated.
 * «Hard» needs more than half of the sets — the last set is supposed to be the hardest one.
 */
export function sessionFeel(work) {
  const marks = work.map((s) => (s.type === 'F' ? 3 : s.effort)).filter(Boolean);
  if (!marks.length || marks.length * 2 < work.length) return null;
  if (marks.every((m) => m === 1)) return 'easy';
  if (marks.filter((m) => m === 3).length * 2 > marks.length) return 'hard';
  return 'normal';
}

/**
 * Double progression: first add reps inside the target range, then weight.
 * target: { sets, min, max }; prevSets: completed sets of the last workout with this exercise.
 * Returns null (nothing to say) or { kind, weight, next, reps } — weights in kg in the current input mode:
 *   'first'  no history yet
 *   'up'     every working set reached the top of the range → `next` kg, expect about `reps`
 *   'more'   top reached, but one weight step is too big a jump → first do `reps` in every set
 *   'hold'   top reached, but to failure → same weight again (or `reps` reps)
 *   'reps'   same weight, one more rep
 *   'down'   the first set was below the range → `next` kg
 *   'harder' bodyweight / timed exercise at the top → harder variation or extra weight
 * `feel` ('easy' | 'normal' | 'hard') is added when the sets were rated.
 */
export function progressionAdvice(ex, target, prevSets, settings) {
  if (!ex || !target || ex.measure === 'cardio') return null;
  const mode = settings.dumbbellInputMode || 'single';
  const work = (prevSets || []).filter((s) => s.completed !== false && s.type !== 'W' && s.type !== 'D' && Number(s.reps) > 0);
  if (!work.length) return { kind: 'first' };
  const inMode = (s) => (ex.dumbbellMode === 'pair' ? weightInMode(s, mode) : Number(s.weight) || 0);
  const weight = Math.max(...work.map(inMode));
  const feel = sessionFeel(work);
  const mark = feel ? { feel } : {};
  const all = work.length >= target.sets && work.every((s) => inMode(s) === weight);
  const reached = (reps) => all && work.every((s) => s.reps >= reps);
  const top = reached(target.max);
  if (ex.measure === 'time' || (ex.equipment === 'bodyweight' && !(weight > 0))) {
    return { kind: top && feel !== 'hard' ? 'harder' : 'reps', weight, reps: null, ...mark };
  }
  if (!(weight > 0)) return { kind: 'first' };
  const sample = { dumbbellMode: ex.dumbbellMode, inputMode: mode };
  const next = nextGymWeight(weight, 1, ex, sample, settings);
  const lower = nextGymWeight(weight, -1, ex, sample, settings);
  // Reps at the usual effort (1–2 left): an easy set had about two more in it, a set to failure one less.
  const shift = feel === 'easy' ? 2 : feel === 'hard' ? -1 : 0;
  if (reached(target.max - shift)) {
    // Epley, solved for reps: how many reps the weakest set is worth with the heavier weight.
    const weakest = Math.min(...work.map((s) => s.reps));
    const expected = Math.floor(30 * ((weight * (1 + (weakest + shift) / 30)) / next - 1) + 1e-6);
    if (expected >= target.min - 1) return { kind: 'up', weight, next, reps: Math.max(1, expected), ...mark };
    // Light weights: do not chase endless reps, 20 clean ones are enough to try the next weight.
    const CEILING = 20;
    if (weakest >= CEILING) return { kind: 'up', weight, next, reps: Math.max(1, expected), ...mark };
    const need = Math.min(CEILING, Math.ceil(30 * ((next * (1 + (target.min - 1) / 30)) / weight - 1) - 1e-6));
    return { kind: 'more', weight, next, reps: need, ...mark };
  }
  if (top) return { kind: 'hold', weight, next, reps: target.max + 1, ...mark }; // all reps are there, but to failure
  if (feel !== 'easy' && inMode(work[0]) === weight && work[0].reps < target.min && lower) return { kind: 'down', weight, next: lower, reps: target.min, ...mark };
  return { kind: 'reps', weight, reps: null, ...mark };
}

// ------------------------------------------------------- short workout

/** Neighbouring exercises with the same `ss` tag are done together: [[bench], [curl, extension], …]. */
export function dayParts(list) {
  const parts = [];
  for (const x of list) {
    const last = parts[parts.length - 1];
    if (x.ss && last && last[0].ss === x.ss) last.push(x);
    else parts.push([x]);
  }
  return parts;
}

/** Seconds: work, rests, warm-ups and changing the equipment. */
function partSeconds(part, getEx, settings) {
  const inSuperset = part.length > 1;
  let total = 0;
  for (const x of part) {
    const ex = getEx(x.exerciseId);
    if (!ex) continue;
    if (ex.measure === 'cardio') { total += (x.repsMax || 20) * 60; continue; }
    const reps = ((x.repsMin || x.repsMax || 10) + (x.repsMax || 10)) / 2;
    const work = (ex.measure === 'time' ? reps : reps * 3.5) * (ex.perSide ? 2 : 1) + 10;
    total += 30 + (x.warmup ? 100 : 0) + x.sets * work;
    if (!inSuperset) total += x.sets * restSeconds(ex, settings);
  }
  if (inSuperset) total += Math.max(...part.map((x) => x.sets)) * restSeconds(null, settings, true);
  return total;
}

export function dayMinutes(list, getEx, settings) {
  return Math.round(dayParts(list).reduce((n, p) => n + partSeconds(p, getEx, settings), 0) / 60);
}

/**
 * Fit a program day into `minutes`. The first exercise always stays complete; the others lose a set first,
 * then the least valuable ones are left out: small muscles and muscles the day already trains.
 * Returns { list, removed: [exerciseId], minutes, full }.
 */
export function shortenDay(dayExercises, minutes, getEx, settings) {
  const source = dayExercises.filter((x) => getEx(x.exerciseId)).map((x) => ({ ...x }));
  const planned = new Map(source.map((x) => [x, x.sets]));
  const full = dayMinutes(source, getEx, settings);
  let parts = dayParts(source);
  const seconds = () => parts.reduce((n, p) => n + partSeconds(p, getEx, settings), 0);
  const limit = minutes * 60 * 1.04;
  const seen = new Set();
  const value = new Map();
  parts.forEach((part) => {
    const scores = part.map((x) => {
      const ex = getEx(x.exerciseId);
      const small = ex.group === 'core' || ex.group === 'forearms' || (ex.primary || []).includes('calves');
      return (ex.compound ? 3 : small ? 1 : 2) * (seen.has(ex.group) ? 0.5 : 1);
    });
    part.forEach((x) => seen.add(getEx(x.exerciseId).group));
    value.set(part, scores.reduce((a, b) => a + b, 0) / scores.length);
  });
  // Least valuable first; of two equal ones the later goes first.
  const weakest = () => parts.slice(1).map((p, i) => [p, i]).sort((a, b) => value.get(a[0]) - value.get(b[0]) || b[1] - a[1]).map((x) => x[0]);
  for (const part of weakest()) {
    if (seconds() <= limit) break;
    part.forEach((x) => { if (x.sets > 2) x.sets = 2; });
  }
  while (seconds() > limit && parts.length > 2) {
    const drop = weakest()[0];
    parts = parts.filter((p) => p !== drop);
  }
  if (seconds() > limit) parts.slice(1).forEach((p) => p.forEach((x) => { delete x.warmup; }));
  if (seconds() > limit) parts[0].forEach((x) => { if (x.sets > 2) x.sets = 2; });
  // Give the sets back while there is time left, main exercises first.
  for (const part of parts) {
    const before = part.map((x) => x.sets);
    part.forEach((x) => { x.sets = planned.get(x); });
    if (seconds() > limit) part.forEach((x, i) => { x.sets = before[i]; });
  }
  const list = parts.flat();
  const kept = new Set(list);
  return { list, removed: source.filter((x) => !kept.has(x)).map((x) => x.exerciseId), minutes: Math.round(seconds() / 60), full };
}

// ------------------------------------------------------------ supersets

/**
 * Superset position of a workout exercise. Exercises form a superset when
 * they are adjacent and share the same `ss` tag.
 */
export function supersetInfo(exercises, uidValue) {
  const i = exercises.findIndex((e) => e.uid === uidValue);
  if (i < 0) return null;
  const single = { inSuperset: false, isLast: true, position: 0, size: 1, start: i, end: i };
  const tag = exercises[i].ss;
  if (!tag) return single;
  let start = i;
  while (start > 0 && exercises[start - 1].ss === tag) start -= 1;
  let end = i;
  while (end < exercises.length - 1 && exercises[end + 1].ss === tag) end += 1;
  if (start === end) return single;
  return { inSuperset: true, isLast: i === end, position: i - start, size: end - start + 1, start, end };
}

/** Clear tags that no longer join at least two adjacent exercises. */
export function normalizeSupersets(exercises) {
  return exercises.map((e) => {
    if (!e.ss) return e;
    const info = supersetInfo(exercises, e.uid);
    return info && info.inSuperset ? e : { ...e, ss: null };
  });
}

/** Rest starts only after the last exercise of a superset (or any normal exercise). */
export function shouldStartRest(exercises, uidValue) {
  const info = supersetInfo(exercises, uidValue);
  return !info || info.isLast;
}

/**
 * Where the set editor should jump after completing set #setIndex of an
 * exercise: inside a superset it alternates A1 → A2 → A1…; otherwise it moves
 * to the next unfinished set of the same exercise. Returns { uid, setId } or null.
 */
export function nextSetTarget(exercises, uidValue, setIndex) {
  const info = supersetInfo(exercises, uidValue);
  if (!info) return null;
  const firstOpen = (e) => e.sets.find((s) => !s.completed);
  if (info.inSuperset) {
    const order = [];
    for (let k = 1; k <= info.size; k += 1) order.push(info.start + ((info.position + k) % info.size));
    for (const idx of order) {
      const e = exercises[idx];
      const wrap = idx <= exercises.findIndex((x) => x.uid === uidValue);
      const target = e.sets[wrap ? setIndex + 1 : setIndex];
      if (target && !target.completed) return { uid: e.uid, setId: target.id };
    }
    for (let idx = info.start; idx <= info.end; idx += 1) {
      const open = firstOpen(exercises[idx]);
      if (open) return { uid: exercises[idx].uid, setId: open.id };
    }
    return null;
  }
  const open = firstOpen(exercises[info.start]);
  return open ? { uid: uidValue, setId: open.id } : null;
}

/** An exercise is finished when it has sets and all of them are done. */
/**
 * Which exercises of a workout are shown in full: started ones, those the user opened and, if there is
 * nothing of the kind, the first one that is not done. A superset opens as a whole.
 */
export function openExercises(exercises, opened = new Set()) {
  const todo = exercises.filter((e) => !exerciseDone(e));
  const open = new Set(todo.filter((e) => opened.has(e.uid) || e.sets.some((s) => s.completed)).map((e) => e.uid));
  if (!open.size && todo.length) open.add(todo[0].uid);
  for (const part of dayParts(exercises)) if (part.some((e) => open.has(e.uid))) part.forEach((e) => open.add(e.uid));
  for (const e of exercises) if (exerciseDone(e)) { if (opened.has(e.uid)) open.add(e.uid); else open.delete(e.uid); }
  return open;
}

export function exerciseDone(entry) {
  return entry.sets.length > 0 && entry.sets.every((s) => s.completed);
}

/**
 * Where to go after a set is done: the next set of this exercise or superset, otherwise the next
 * unfinished exercise below, otherwise one skipped above. null = the whole workout is finished.
 */
export function nextStep(exercises, uidValue, setIndex) {
  const near = nextSetTarget(exercises, uidValue, setIndex);
  if (near) return near;
  const i = exercises.findIndex((e) => e.uid === uidValue);
  const e = [...exercises.slice(i + 1), ...exercises.slice(0, Math.max(0, i))].find((x) => x.sets.some((s) => !s.completed));
  return e ? { uid: e.uid, setId: e.sets.find((s) => !s.completed).id } : null;
}

// ---------------------------------------------------------------- cardio

/** Pace in min/km, e.g. «5:30 /км»; '' when time or distance is missing. */
export function fmtPace(minutes, km) {
  const m = Number(minutes) || 0;
  const d = Number(km) || 0;
  if (m <= 0 || d <= 0) return '';
  const secPerKm = Math.round((m * 60) / d);
  if (secPerKm > 60 * 60) return '';
  return `${Math.floor(secPerKm / 60)}:${String(secPerKm % 60).padStart(2, '0')} /км`;
}

/** Average speed in km/h, rounded to 0.1; 0 when time or distance is missing. */
export function cardioSpeed(minutes, km) {
  const m = Number(minutes) || 0;
  const d = Number(km) || 0;
  if (m <= 0 || d <= 0) return 0;
  return Math.round((d / (m / 60)) * 10) / 10;
}

/** «5:46 /км · 10,4 км/год» for a cardio part; '' without time or distance. */
export function fmtPaceSpeed(set) {
  const minutes = cardioSeconds(set) / 60;
  const pace = fmtPace(minutes, set && set.dist);
  if (!pace) return '';
  return `${pace} · ${fmtNum(cardioSpeed(minutes, set.dist), 1)} км/год`;
}

/** Duration of a cardio part in seconds: exact stopwatch time, else whole minutes. */
export function cardioSeconds(set) {
  const sec = Number(set && set.sec) || 0;
  return sec > 0 ? sec : (Number(set && set.reps) || 0) * 60;
}

/** Short cardio result: «30 хв · 5,2 км». */
export function fmtCardio(set) {
  const parts = [`${Math.round(cardioSeconds(set) / 60)} хв`];
  if (Number(set.dist) > 0) parts.push(`${fmtNum(set.dist, 2)} км`);
  return parts.join(' · ');
}

/** Cardio totals over the last `days` days: { minutes, km, sessions }. */
export function cardioSummary(workouts, getEx, todayKey, days = 7) {
  const startKey = addDays(todayKey, -(days - 1));
  let seconds = 0;
  let km = 0;
  let sessions = 0;
  for (const w of workouts) {
    if (w.deletedAt || w.date < startKey || w.date > todayKey) continue;
    for (const e of w.exercises || []) {
      const ex = getEx(e.exerciseId);
      if (!ex || ex.measure !== 'cardio') continue;
      const done = (e.sets || []).filter((x) => x.completed && isWorkingSet(x));
      if (!done.length) continue;
      sessions += 1;
      for (const x of done) { seconds += cardioSeconds(x); km += Number(x.dist) || 0; }
    }
  }
  return { minutes: Math.round(seconds / 60), km: Math.round(km * 100) / 100, sessions };
}

/** Recent cardio sessions (newest first): [{ date, exerciseId, seconds, km }]. */
export function cardioSessions(workouts, getEx, limit = 8) {
  const out = [];
  for (const w of workouts) {
    if (w.deletedAt) continue;
    for (const e of w.exercises || []) {
      const ex = getEx(e.exerciseId);
      if (!ex || ex.measure !== 'cardio') continue;
      const done = (e.sets || []).filter((x) => x.completed && isWorkingSet(x));
      if (!done.length) continue;
      out.push({ date: w.date, workoutId: w.id, exerciseId: e.exerciseId, seconds: done.reduce((n, x) => n + cardioSeconds(x), 0), km: Math.round(done.reduce((n, x) => n + (Number(x.dist) || 0), 0) * 100) / 100 });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, limit);
}

// ============================================ sleep & supplements (v2.0.0)

/** Minutes between bedtime and wake time ('HH:MM'); crossing midnight is handled. */
export function sleepMinutes(bedtime, wakeTime) {
  const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
  const a = toMin(bedtime);
  const b = toMin(wakeTime);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  const d = b - a;
  return d > 0 ? d : d + 24 * 60;
}

/** 445 → «7 год 25 хв». */
export function fmtDuration(minutes) {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r} хв`;
  return r ? `${h} год ${r} хв` : `${h} год`;
}

/**
 * Sleep over the last `days` days ending today (by wake-up date).
 * series is oldest → newest, one entry per day (minutes null when not logged).
 */
export function sleepSummary(sleep, todayKey, days = 7) {
  const from = addDays(todayKey, -(days - 1));
  const byDate = new Map((sleep || []).filter((n) => !n.deletedAt && n.date >= from && n.date <= todayKey).map((n) => [n.date, n]));
  const series = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const key = addDays(todayKey, -i);
    const n = byDate.get(key);
    series.push({ date: key, minutes: n ? n.minutes : null, quality: n ? n.quality : null });
  }
  const nights = [...byDate.values()];
  const rated = nights.filter((n) => n.quality);
  return {
    nights: nights.length,
    avgMinutes: nights.length ? Math.round(nights.reduce((s, n) => s + n.minutes, 0) / nights.length) : null,
    avgQuality: rated.length ? Math.round((rated.reduce((s, n) => s + n.quality, 0) / rated.length) * 10) / 10 : null,
    series,
  };
}

/**
 * Record to save for a night logged in Telegram, or null when the app already has a newer
 * version of that night (edited or deleted). A note written in the app is kept.
 */
export function sleepFromTelegram(existing, mark) {
  if (existing && Date.parse(existing.updatedAt) >= Date.parse(mark.updatedAt)) return null;
  const old = existing && !existing.deletedAt ? existing : null;
  return {
    id: mark.date, date: mark.date, bedtime: mark.bedtime, wakeTime: mark.wakeTime,
    quality: mark.quality || (old ? old.quality : null), notes: old ? old.notes : '', deletedAt: null,
  };
}

/** Active supplements scheduled on a date, one item per intake time, sorted by time. */
export function supplementsForDay(supplements, key) {
  const dow = parseDateKey(key).getDay();
  const out = [];
  for (const s of supplements || []) {
    if (s.deletedAt || s.active === false || !(s.days || []).includes(dow)) continue;
    if (s.since && key < s.since) continue; // not planned before it was added
    (s.times || []).forEach((time, slot) => out.push({ supplement: s, slot, time }));
  }
  return out.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : a.supplement.name.localeCompare(b.supplement.name, 'uk')));
}

/** Today's checklist: { items: [{ id, name, dose, time, slot, taken }], taken, total }. */
export function supplementDay(supplements, logs, key) {
  const done = new Set((logs || []).filter((l) => !l.deletedAt && l.date === key).map((l) => `${l.supplementId}|${l.slot}`));
  const items = supplementsForDay(supplements, key).map(({ supplement: s, slot, time }) => ({
    id: s.id, name: s.name, dose: s.dose, time, slot, taken: done.has(`${s.id}|${slot}`),
  }));
  return { items, taken: items.filter((i) => i.taken).length, total: items.length };
}

/** Share of planned intakes taken over the last `days` days (null when nothing was planned). */
export function supplementAdherence(supplements, logs, todayKey, days = 7) {
  let planned = 0;
  let taken = 0;
  for (let i = 0; i < days; i += 1) {
    const d = supplementDay(supplements, logs, addDays(todayKey, -i));
    planned += d.total;
    taken += d.taken;
  }
  return planned ? { pct: Math.round((taken / planned) * 100), taken, planned } : null;
}

/**
 * Compact, serialisable summary of the user's data for the Telegram bot (FitTrack 2.1.0).
 * Contains no secrets and no raw history — only what the bot needs to answer /today, /stats,
 * /supplements and /sleep and to decide which reminders to send.
 * Schema 2 adds `plan.upcoming` (today + 7 days), `supplements.plan`, `sleep.lastDate` and `units`,
 * so reminders stay correct on the following days even when the phone has not synced yet.
 */
export const BOT_SNAPSHOT_SCHEMA = 2;
const BOT_UPCOMING_DAYS = 8;

export function buildBotSnapshot({ settings, workouts, program, getEx, supplements, supplementLogs, sleep, today, now = new Date() }) {
  const live = (workouts || []).filter((w) => !w.deletedAt && w.finishedAt);
  const kg = (x) => Math.round(x * 10) / 10;
  const period = (days) => {
    const from = addDays(today, -(days - 1));
    const list = live.filter((w) => w.date >= from && w.date <= today);
    const stats = list.map((w) => workoutStats(w, getEx));
    return {
      workouts: list.length,
      tonnageKg: kg(stats.reduce((s, x) => s + x.tonnage, 0)),
      minutes: stats.reduce((s, x) => s + x.minutes, 0),
    };
  };
  const plan = planForDate(today, settings, program);
  const doneToday = live.some((w) => w.date === today);
  const name = (id) => { const ex = getEx(id); return ex ? ex.name : id; };
  const week = weekKeys(today).map((key) => {
    const p = planForDate(key, settings, program);
    return { date: key, train: p.train, dayName: p.day ? p.day.name : null, done: live.some((w) => w.date === key) };
  });
  const prs = personalRecords(live, getEx)
    .filter((r) => r.weight > 0)
    .sort((a, b) => (b.weightDate > a.weightDate ? 1 : b.weightDate < a.weightDate ? -1 : 0))
    .slice(0, 5)
    .map((r) => ({ exercise: name(r.exerciseId), weightKg: kg(r.weight), reps: r.weightReps, e1rmKg: kg(r.e1rm), date: r.weightDate }));
  const supp = supplementDay(supplements, supplementLogs, today);
  const sl = sleepSummary(sleep, today, 7);
  const last = live.slice().sort((a, b) => (workoutSortKey(a) < workoutSortKey(b) ? 1 : -1))[0];
  const dayExercises = (p) => (p.day ? p.day.exercises.map((e) => ({ name: name(e.exerciseId), sets: e.sets, reps: `${e.repsMin}–${e.repsMax}` })) : []);
  const upcoming = Array.from({ length: BOT_UPCOMING_DAYS }, (_, i) => {
    const key = addDays(today, i);
    const p = planForDate(key, settings, program);
    return { date: key, train: p.train, dayName: p.day ? p.day.name : null, done: live.some((w) => w.date === key), exercises: p.train ? dayExercises(p) : [] };
  });
  const lastSleep = (sleep || []).filter((n) => !n.deletedAt && n.date <= today).reduce((m, n) => (n.date > m ? n.date : m), '');
  // The month before and the running one: on the 1st the bot reports about the month that has just ended,
  // whether or not the app was opened that day.
  const months = [addMonths(today.slice(0, 7), -1), today.slice(0, 7)].map((m) => {
    const s = monthSummary(live, getEx, m, today);
    return {
      month: m, workouts: s.workouts, sets: s.sets, tonnageKg: kg(s.tonnage), minutes: s.minutes, records: s.records.length,
      prevWorkouts: s.prevFull.workouts, prevTonnageKg: kg(s.prevFull.tonnage),
      up: s.up.slice(0, 3).map((c) => ({ exercise: name(c.exerciseId), pct: c.pct })),
      flat: s.flat.slice(0, 2).map((c) => name(c.exerciseId)),
    };
  });
  return {
    schema: BOT_SNAPSHOT_SCHEMA,
    generatedAt: now.toISOString(),
    today,
    units: settings.units === 'lbs' ? 'lbs' : 'kg',
    plan: {
      today: {
        train: plan.train,
        dayName: plan.day ? plan.day.name : null,
        exercises: dayExercises(plan),
        done: doneToday,
      },
      week,
      upcoming,
      programName: program ? program.name : null,
    },
    workouts: {
      week: period(7),
      month: period(30),
      last: last ? { date: last.date, name: last.name, tonnageKg: kg(workoutTonnage(last, getEx)) } : null,
    },
    months,
    prs,
    supplements: {
      // id + slot let the bot's «✅ Прийняв» button point at exactly this intake (2.1.0).
      today: supp.items.map((i) => ({ id: i.id, slot: i.slot, name: i.name, dose: i.dose, time: i.time, taken: i.taken })),
      taken: supp.taken,
      total: supp.total,
      plan: (supplements || []).filter((s) => !s.deletedAt && s.active !== false).slice(0, 50)
        .map((s) => ({ id: s.id, name: s.name, dose: s.dose, times: s.times, days: s.days, since: s.since || null })),
    },
    sleep: {
      last7: sl.series,
      avgMinutes: sl.avgMinutes,
      avgQuality: sl.avgQuality,
      loggedToday: sl.series[sl.series.length - 1].minutes !== null,
      lastDate: lastSleep || null,
    },
  };
}
