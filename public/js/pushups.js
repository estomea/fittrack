// FitTrack — pushups.js (2.15.0)
// Push-up plan: from the current maximum to a goal (60 by default), and the scale of everything ever lifted.
// The plan is a list of results; the next workout is worked out from them, so undoing the last one is safe.

import { addDays, workoutStats, workoutSortKey } from './calc.js';

export const PUSH_GOALS = [20, 40, 60, 80, 100];
const TEST_AFTER = 5; // workouts between two tests
const REST_DAYS = 2; // the next workout is the day after tomorrow
const EXTRA_REPS = 5; // so many extra reps in the last set mean the plan is too easy

// Parts of the working maximum. `plus`: the last set is «as many clean reps as you can».
const DAYS = [
  { name: 'Обсяг', parts: [0.5, 0.5, 0.5, 0.5, 0.5], rest: 90 },
  { name: 'Щільність', parts: [0.35, 0.35, 0.35, 0.35, 0.35, 0.35, 0.35], rest: 45 },
  { name: 'Сила', parts: [0.7, 0.5, 0.5, 0.5, 0.5], rest: 120, plus: true },
];

/** The smallest goal clearly above the current maximum. */
export function defaultGoal(max) {
  return PUSH_GOALS.find((g) => g >= max * 1.4) || Math.ceil((max * 1.4) / 10) * 10;
}

const sum = (list) => list.reduce((n, v) => n + v, 0);

/** How one workout changes the working maximum: above 1 — harder next time, below 1 — easier. */
export function factor(entry) {
  const { plan, sets } = entry;
  const met = plan.every((p, i) => (sets[i] || 0) >= p);
  const last = plan.length - 1;
  if (met && entry.plus && sets[last] >= plan[last] + EXTRA_REPS) return 1.04;
  if (met) return 1.025;
  return sum(sets) < sum(plan) * 0.9 ? 0.95 : 1;
}

function session(work, count) {
  if (count >= TEST_AFTER) return { kind: 'test', name: 'Тест', plan: [Math.round(work)], rest: 0, plus: true };
  const d = DAYS[count % DAYS.length];
  return { kind: 'work', name: d.name, plan: d.parts.map((p) => Math.max(1, Math.round(work * p))), rest: d.rest, plus: Boolean(d.plus) };
}

/** Workouts left to the goal if everything goes to plan. */
function sessionsLeft(work, count, goal) {
  let n = 0;
  while (n < 400) {
    n += 1;
    if (count >= TEST_AFTER) { if (work >= goal) return n; count = 0; } else { work *= 1.025; count += 1; }
  }
  return n;
}

/**
 * plan: settings.pushups — { base, goal, since, log: [{ date, kind, plan, sets, plus }], current }.
 * Returns { max, goal, done, pct, next, date, ready, weeks, workouts, total } or null.
 */
export function pushState(plan, todayKey) {
  if (!plan) return null;
  let max = plan.base;
  let work = plan.base;
  let count = 0;
  for (const e of plan.log) {
    if (e.kind === 'test') { work = Math.max(1, e.sets[0] || 0); max = Math.max(max, work); count = 0; } else { work *= factor(e); count += 1; }
  }
  const last = plan.log[plan.log.length - 1];
  const date = last ? addDays(last.date, REST_DAYS) : todayKey;
  return {
    max,
    goal: plan.goal,
    done: max >= plan.goal,
    pct: plan.goal > plan.base ? Math.max(0, Math.min(100, Math.round(((max - plan.base) / (plan.goal - plan.base)) * 100))) : 100,
    next: session(work, count),
    date: date > todayKey ? date : todayKey,
    ready: date <= todayKey,
    weeks: Math.ceil(sessionsLeft(work, count, plan.goal) / 3),
    workouts: plan.log.length,
    total: sum(plan.log.map((e) => sum(e.sets))),
  };
}

// ----------------------------------------------- everything ever lifted

/** Real things and their weight in tonnes (rounded averages from open sources). */
export const LADDER = [
  { name: 'Концертний рояль', t: 0.48 },
  { name: 'Легкове авто', t: 1.5 },
  { name: 'Африканський слон', t: 6 },
  { name: 'Міський автобус', t: 11 },
  { name: 'Горбатий кит', t: 29 },
  { name: 'Літак Boeing 737-800', t: 41 },
  { name: 'Синій кит', t: 110 },
  { name: 'Статуя Свободи', t: 200, note: 'без постаменту' },
  { name: 'Літак Ан-225 «Мрія»', t: 285, note: 'порожній' },
  { name: 'Космічна станція МКС', t: 420 },
  { name: 'Незавершений обеліск в Асуані', t: 1168 },
  { name: 'Ракета «Сатурн-5»', t: 2800, note: 'на старті' },
  { name: 'Ейфелева вежа', t: 10100 },
  { name: 'Лайнер «Титанік»', t: 52000 },
];

/**
 * Total tonnage of all workouts on the ladder.
 * steps: LADDER with `date` of the workout that reached the step (or null);
 * left: kilograms to the next step; sessions: about how many workouts that is (by the last ten).
 */
export function liftedLadder(workouts, getEx) {
  const list = workouts.filter((w) => !w.deletedAt && w.finishedAt).sort((a, b) => (workoutSortKey(a) < workoutSortKey(b) ? -1 : 1));
  const steps = LADDER.map((s) => ({ ...s, date: null, workoutId: null }));
  const loads = [];
  let total = 0;
  for (const w of list) {
    const kg = workoutStats(w, getEx).tonnage;
    if (!(kg > 0)) continue;
    loads.push(kg);
    total += kg;
    for (const s of steps) if (!s.date && total >= s.t * 1000) { s.date = w.date; s.workoutId = w.id; }
  }
  const at = steps.filter((s) => s.date).length;
  const next = steps[at] || null;
  const from = at ? steps[at - 1].t * 1000 : 0;
  const recent = loads.slice(-10);
  const left = next ? next.t * 1000 - total : 0;
  return {
    total,
    steps,
    reached: at ? steps[at - 1] : null,
    next,
    left,
    pct: next ? Math.max(0, Math.min(100, ((total - from) / (next.t * 1000 - from)) * 100)) : 100,
    sessions: next && recent.length ? Math.ceil(left / (sum(recent) / recent.length)) : 0,
  };
}
