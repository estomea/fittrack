// FitTrack — automated tests (node:test + node:assert/strict)
// Run: npm test

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

import { createApp, resolveStatic, atomicWriteJSON, CSP } from '../server.js';
import * as calc from '../public/js/calc.js';
import * as schema from '../public/js/schema.js';
import { EXERCISES, PROGRAM_TEMPLATES, MUSCLE_IDS, REGIONS, PARTS, PART_IDS, getBuiltinExercise } from '../public/js/data.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const getEx = (id) => getBuiltinExercise(id);

// ---------------------------------------------------------------- helpers

function rawRequest(port, { method = 'GET', path: p = '/', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

function makeSet(over = {}) {
  return { id: schema.uid(), type: 'N', weight: 20, reps: 10, completed: true, inputMode: 'single', dumbbellMode: null, ...over };
}

function makeWorkout(date, exercises, over = {}) {
  return {
    id: schema.uid(), date, name: 'Тест', startedAt: `${date}T10:00:00.000Z`, finishedAt: `${date}T11:00:00.000Z`,
    programId: null, dayId: null, notes: '', exercises, updatedAt: `${date}T11:00:00.000Z`, deletedAt: null, ...over,
  };
}

function validBackup() {
  const w = makeWorkout('2026-11-20', [{ uid: 'u1', exerciseId: 'db-bench-flat', sets: [makeSet({ dumbbellMode: 'pair', weight: 15 })] }]);
  return schema.buildBackup({ workouts: [w], measurements: [], customExercises: [], programs: [], favorites: [] }, schema.DEFAULT_SETTINGS);
}

// ======================================================= HTTP server

describe('HTTP server', () => {
  let server;
  let port;
  let tmpDir;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(ROOT, '.test-tmp-'));
    server = createApp({ publicDir: PUBLIC, dataDir: tmpDir, maxBackupMB: 0.01 });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
  });

  after(async () => {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('serves index.html with correct MIME type and security headers', async () => {
    const res = await rawRequest(port, { path: '/' });
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /^text\/html/);
    assert.equal(res.headers['content-security-policy'], CSP);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['x-frame-options'], 'DENY');
    assert.match(res.body, /<html lang="uk"/);
  });

  test('serves ES modules, manifest and service worker with proper MIME types', async () => {
    const js = await rawRequest(port, { path: '/js/calc.js' });
    assert.equal(js.status, 200);
    assert.match(js.headers['content-type'], /^text\/javascript/);
    const mf = await rawRequest(port, { path: '/manifest.webmanifest' });
    assert.equal(mf.status, 200);
    assert.match(mf.headers['content-type'], /^application\/manifest\+json/);
    const sw = await rawRequest(port, { path: '/sw.js' });
    assert.equal(sw.status, 200);
    const png = await rawRequest(port, { path: '/icons/icon-192.png' });
    assert.equal(png.headers['content-type'], 'image/png');
  });

  test('supports ETag revalidation (304)', async () => {
    const first = await rawRequest(port, { path: '/styles.css' });
    const second = await rawRequest(port, { path: '/styles.css', headers: { 'If-None-Match': first.headers.etag } });
    assert.equal(second.status, 304);
  });

  test('blocks path traversal attempts', async () => {
    const attempts = [
      '/../server.js',
      '/..%2fserver.js',
      '/%2e%2e/%2e%2e/package.json',
      '/js/..%5c..%5cserver.js',
      '/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
      '/.env',
      '/js/%00calc.js',
    ];
    for (const p of attempts) {
      const res = await rawRequest(port, { path: p });
      assert.ok([400, 403, 404].includes(res.status), `${p} → ${res.status}`);
      assert.doesNotMatch(res.body, /createApp|"name": "fittrack"|root:/, `${p} leaked content`);
    }
  });

  test('returns 404 for missing files and 405 for unsupported methods', async () => {
    assert.equal((await rawRequest(port, { path: '/nope.js' })).status, 404);
    assert.equal((await rawRequest(port, { method: 'DELETE', path: '/index.html' })).status, 405);
  });

  test('health endpoint reports availability', async () => {
    const res = await rawRequest(port, { path: '/api/health' });
    assert.equal(res.status, 200);
    assert.equal(JSON.parse(res.body).ok, true);
  });

  test('backup API: GET before any backup returns 404', async () => {
    const res = await rawRequest(port, { path: '/api/backup' });
    assert.equal(res.status, 404);
  });

  test('backup API: POST stores a valid backup and GET returns it', async () => {
    const body = JSON.stringify(validBackup());
    const post = await rawRequest(port, { method: 'POST', path: '/api/backup', headers: { 'Content-Type': 'application/json' }, body });
    assert.equal(post.status, 200, post.body);
    assert.equal(JSON.parse(post.body).counts.workouts, 1);
    const get = await rawRequest(port, { path: '/api/backup' });
    assert.equal(get.status, 200);
    const stored = JSON.parse(get.body);
    assert.equal(stored.app, 'FitTrack');
    assert.equal(stored.data.workouts.length, 1);
    assert.ok(fs.existsSync(path.join(tmpDir, 'backup.json')));
  });

  test('backup API rejects wrong content type, invalid JSON, invalid schema and oversize bodies', async () => {
    const r415 = await rawRequest(port, { method: 'POST', path: '/api/backup', headers: { 'Content-Type': 'text/plain' }, body: '{}' });
    assert.equal(r415.status, 415);
    const r400 = await rawRequest(port, { method: 'POST', path: '/api/backup', headers: { 'Content-Type': 'application/json' }, body: '{not json' });
    assert.equal(r400.status, 400);
    const r422 = await rawRequest(port, { method: 'POST', path: '/api/backup', headers: { 'Content-Type': 'application/json' }, body: '{"app":"Other"}' });
    assert.equal(r422.status, 422);
    const big = JSON.stringify({ ...validBackup(), padding: 'x'.repeat(20000) });
    const r413 = await rawRequest(port, { method: 'POST', path: '/api/backup', headers: { 'Content-Type': 'application/json' }, body: big });
    assert.equal(r413.status, 413);
  });

  test('backup API strips prototype-pollution payloads', async () => {
    const b = validBackup();
    const text = JSON.stringify(b).replace('"app":"FitTrack"', '"__proto__":{"polluted":true},"app":"FitTrack"');
    const res = await rawRequest(port, { method: 'POST', path: '/api/backup', headers: { 'Content-Type': 'application/json' }, body: text });
    assert.equal(res.status, 200);
    assert.equal(({}).polluted, undefined);
    const stored = fs.readFileSync(path.join(tmpDir, 'backup.json'), 'utf8');
    assert.doesNotMatch(stored, /polluted/);
  });
});

describe('Backup API authorisation', () => {
  test('requires a bearer token when BACKUP_TOKEN is configured', async () => {
    const tmpDir = fs.mkdtempSync(path.join(ROOT, '.test-tmp-'));
    const server = createApp({ publicDir: PUBLIC, dataDir: tmpDir, token: 'secret-token-123' });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address();
    try {
      assert.equal((await rawRequest(port, { path: '/api/backup' })).status, 401);
      assert.equal((await rawRequest(port, { path: '/api/backup', headers: { Authorization: 'Bearer wrong' } })).status, 401);
      assert.equal((await rawRequest(port, { path: '/api/backup', headers: { Authorization: 'Bearer secret-token-123' } })).status, 404);
    } finally {
      await new Promise((r) => server.close(r));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Static path resolver', () => {
  test('keeps resolved paths inside the public root', () => {
    assert.ok(resolveStatic(PUBLIC, '/js/app.js').file.startsWith(PUBLIC));
    assert.equal(resolveStatic(PUBLIC, '/').file, path.join(PUBLIC, 'index.html'));
    assert.equal(resolveStatic(PUBLIC, '/../x').status, 403);
    assert.equal(resolveStatic(PUBLIC, '/%E0%A4%A').status, 400);
    assert.equal(resolveStatic(PUBLIC, 'relative').status, 400);
    assert.equal(resolveStatic(PUBLIC, '/C:/Windows/win.ini').status, 403);
  });
});

describe('Atomic write', () => {
  test('writes JSON, keeps previous copy and leaves no temp files', async () => {
    const tmpDir = fs.mkdtempSync(path.join(ROOT, '.test-tmp-'));
    const file = path.join(tmpDir, 'backup.json');
    try {
      await atomicWriteJSON(file, { v: 1 });
      await atomicWriteJSON(file, { v: 2 });
      assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { v: 2 });
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmpDir, 'backup.prev.json'), 'utf8')), { v: 1 });
      assert.equal(fs.readdirSync(tmpDir).filter((f) => f.includes('.tmp-')).length, 0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

// =========================================================== calc.js

describe('Dumbbell-aware weight & tonnage', () => {
  test('pair exercise with single-dumbbell input doubles the weight', () => {
    assert.equal(calc.effectiveWeight({ weight: 15, inputMode: 'single', dumbbellMode: 'pair' }), 30);
  });
  test('pair exercise with total input keeps the weight', () => {
    assert.equal(calc.effectiveWeight({ weight: 30, inputMode: 'total', dumbbellMode: 'pair' }), 30);
  });
  test('single-dumbbell, barbell and machine exercises are not doubled', () => {
    assert.equal(calc.effectiveWeight({ weight: 24, inputMode: 'single', dumbbellMode: 'single' }), 24);
    assert.equal(calc.effectiveWeight({ weight: 100, inputMode: 'single', dumbbellMode: null }), 100);
  });
  test('weightInMode converts between per-dumbbell and total representation', () => {
    const s = { weight: 15, inputMode: 'single', dumbbellMode: 'pair' };
    assert.equal(calc.weightInMode(s, 'total'), 30);
    assert.equal(calc.weightInMode({ ...s, weight: 30, inputMode: 'total' }, 'single'), 15);
    assert.equal(calc.weightInMode({ weight: 24, inputMode: 'single', dumbbellMode: 'single' }, 'total'), 24);
  });
  test('UI hint shows the combined weight', () => {
    const ex = getEx('db-bench-flat');
    assert.equal(calc.dumbbellHint({ weight: 15, inputMode: 'single', dumbbellMode: 'pair' }, ex, 'kg'), '= 30 кг разом');
    assert.equal(calc.dumbbellHint({ weight: 30, inputMode: 'total', dumbbellMode: 'pair' }, ex, 'kg'), '= 15 кг кожна');
  });
  test('warm-up and incomplete sets are excluded from tonnage', () => {
    const ex = getEx('db-bench-flat');
    assert.equal(calc.setTonnage(makeSet({ type: 'W', dumbbellMode: 'pair', weight: 10 }), ex), 0);
    assert.equal(calc.setTonnage(makeSet({ completed: false, dumbbellMode: 'pair' }), ex), 0);
    assert.equal(calc.setTonnage(makeSet({ type: 'D', dumbbellMode: 'pair', weight: 15, reps: 10 }), ex), 300);
    assert.equal(calc.setTonnage(makeSet({ type: 'F', dumbbellMode: 'pair', weight: 10, reps: 12 }), ex), 240);
  });
  test('per-side exercises count both sides in tonnage', () => {
    const ex = getEx('db-row-one');
    assert.equal(ex.perSide, true);
    assert.equal(calc.setTonnage(makeSet({ weight: 30, reps: 10, dumbbellMode: 'single' }), ex), 600);
  });
  test('time-based exercises add no tonnage', () => {
    assert.equal(calc.setTonnage(makeSet({ weight: 30, reps: 40, dumbbellMode: 'single' }), getEx('db-carry')), 0);
  });
  test('workout tonnage sums all completed working sets', () => {
    const w = makeWorkout('2026-11-01', [
      { uid: 'a', exerciseId: 'db-bench-flat', sets: [makeSet({ type: 'W', weight: 8, dumbbellMode: 'pair' }), makeSet({ weight: 15, reps: 10, dumbbellMode: 'pair' }), makeSet({ weight: 15, reps: 8, dumbbellMode: 'pair' })] },
      { uid: 'b', exerciseId: 'bb-squat', sets: [makeSet({ weight: 100, reps: 5 })] },
    ]);
    assert.equal(calc.workoutTonnage(w, getEx), 300 + 240 + 500);
    const stats = calc.workoutStats(w, getEx);
    assert.equal(stats.sets, 3);
    assert.equal(stats.minutes, 60);
  });
});

describe('Estimated 1RM (Epley)', () => {
  test('returns the weight itself for a single rep', () => {
    assert.equal(calc.epley1RM(100, 1), 100);
  });
  test('applies weight × (1 + reps / 30) for reps > 1', () => {
    assert.equal(calc.round(calc.epley1RM(100, 10), 4), calc.round(100 * (1 + 10 / 30), 4));
    assert.equal(calc.epley1RM(30, 30), 60);
  });
  test('returns 0 for zero weight or zero reps', () => {
    assert.equal(calc.epley1RM(0, 10), 0);
    assert.equal(calc.epley1RM(50, 0), 0);
  });
  test('uses effective dumbbell weight (pair) and one dumbbell (single)', () => {
    const pair = calc.setMetrics(makeSet({ weight: 15, reps: 10, dumbbellMode: 'pair' }), getEx('db-bench-flat'));
    assert.equal(calc.round(pair.e1rm, 2), 40);
    const single = calc.setMetrics(makeSet({ weight: 30, reps: 10, dumbbellMode: 'single' }), getEx('db-row-one'));
    assert.equal(calc.round(single.e1rm, 2), 40);
  });
});

describe('Personal records', () => {
  const ex = 'db-bench-flat';
  const pairSet = (weight, reps, over = {}) => makeSet({ weight, reps, dumbbellMode: 'pair', ...over });
  const hist = [makeWorkout('2026-11-01', [{ uid: 'h', exerciseId: ex, sets: [pairSet(15, 10), pairSet(16, 6)] }])];

  test('flags a set that beats max weight', () => {
    const s = pairSet(18, 3);
    const w = makeWorkout('2026-11-05', [{ uid: 'w', exerciseId: ex, sets: [s] }]);
    assert.ok(calc.detectPRs(w, hist, getEx).has(s.id));
  });
  test('flags a set that beats max volume only', () => {
    const s = pairSet(15, 12);
    const w = makeWorkout('2026-11-05', [{ uid: 'w', exerciseId: ex, sets: [s] }]);
    assert.ok(calc.detectPRs(w, hist, getEx).has(s.id));
  });
  test('does not flag equal or weaker sets, warm-ups or incomplete sets', () => {
    const weak = pairSet(14, 8);
    const warm = pairSet(30, 10, { type: 'W' });
    const undone = pairSet(30, 10, { completed: false });
    const w = makeWorkout('2026-11-05', [{ uid: 'w', exerciseId: ex, sets: [weak, warm, undone] }]);
    assert.equal(calc.detectPRs(w, hist, getEx).size, 0);
  });
  test('the very first set of an exercise is not a PR, but a better later set is', () => {
    const a = pairSet(10, 10);
    const b = pairSet(12, 10);
    const w = makeWorkout('2026-11-05', [{ uid: 'w', exerciseId: 'db-fly-flat', sets: [a, b] }]);
    const prs = calc.detectPRs(w, [], getEx);
    assert.equal(prs.has(a.id), false);
    assert.equal(prs.has(b.id), true);
  });
  test('later workouts are not used as history', () => {
    const s = pairSet(18, 3);
    const w = makeWorkout('2026-10-01', [{ uid: 'w', exerciseId: ex, sets: [s] }]);
    assert.equal(calc.detectPRs(w, hist, getEx).size, 0);
  });
  test('hall of fame lists best weight and e1RM per exercise', () => {
    const recs = calc.personalRecords(hist, getEx);
    assert.equal(recs.length, 1);
    assert.equal(recs[0].weight, 32);
    assert.equal(calc.round(recs[0].e1rm, 2), 40);
  });
});

describe('Muscle heatmap load', () => {
  test('primary muscles get +1 and secondary +0.5 per completed working set within 7 days', () => {
    const w = makeWorkout('2026-11-28', [{ uid: 'a', exerciseId: 'db-bench-flat', sets: [makeSet({ dumbbellMode: 'pair' }), makeSet({ dumbbellMode: 'pair' }), makeSet({ type: 'W', dumbbellMode: 'pair' })] }]);
    const old = makeWorkout('2026-11-01', [{ uid: 'b', exerciseId: 'db-bench-flat', sets: [makeSet({ dumbbellMode: 'pair' })] }]);
    const load = calc.muscleLoad([w, old], getEx, '2026-12-01');
    assert.equal(load.chestUpper.sets, 2);
    assert.equal(load.triceps.sets, 1);
    assert.equal(load.deltFront.sets, 1);
    assert.equal(load.lats, undefined);
  });
  test('maps set counts onto the four-step colour scale', () => {
    assert.equal(calc.heatColor(0), 'var(--muscle-idle)');
    assert.equal(calc.heatColor(1), 'var(--m1)');
    assert.equal(calc.heatColor(5.5), 'var(--m1)');
    assert.equal(calc.heatColor(6), 'var(--m2)');
    assert.equal(calc.heatColor(11.5), 'var(--m2)');
    assert.equal(calc.heatColor(12), 'var(--m3)');
  });
});

describe('Plate calculator', () => {
  const inv = { '25': 4, '20': 2, '15': 2, '10': 2, '5': 2, '2.5': 2, '1.25': 2 };
  test('loads 100 kg on a 20 kg bar as 25 + 15 per side', () => {
    const r = calc.calcPlates(100, 20, inv);
    assert.deepEqual(r.perSide, [25, 15]);
    assert.equal(r.achievedKg, 100);
    assert.equal(r.exact, true);
  });
  test('handles fractional plates (62.5 kg → 20 + 1.25)', () => {
    const r = calc.calcPlates(62.5, 20, inv);
    assert.equal(r.achievedKg, 62.5);
    assert.equal(r.perSide.reduce((a, b) => a + b, 0), 21.25);
  });
  test('respects limited inventory where greedy would fail', () => {
    // per side 30 kg with plates 25×1, 15×2: greedy takes 25 (+ nothing) = 25; exact is 15+15
    const r = calc.calcPlates(80, 20, { '25': 1, '15': 2 });
    assert.deepEqual(r.perSide, [15, 15]);
    assert.equal(r.exact, true);
  });
  test('reports the remainder when the target is unreachable', () => {
    const r = calc.calcPlates(101, 20, inv);
    assert.equal(r.achievedKg, 100);
    assert.equal(r.remainderKg, 1);
    assert.equal(r.exact, false);
  });
  test('returns an empty bar for targets at or below bar weight', () => {
    const r = calc.calcPlates(20, 20, inv);
    assert.deepEqual(r.perSide, []);
    assert.equal(r.exact, true);
  });
});

describe('Weekly streak & calendar', () => {
  const w = (date) => makeWorkout(date, []);
  const schedule = [1, 3, 5]; // Mon, Wed, Fri
  test('counts consecutive weeks that hit the weekly target', () => {
    const list = [
      w('2026-11-16'), w('2026-11-18'), w('2026-11-20'), // full week
      w('2026-11-23'), w('2026-11-25'), w('2026-11-27'), // full week
      w('2026-12-01'), // current week in progress (Tue)
    ];
    const s = calc.weeklyStreak(list, schedule, '2026-12-01');
    assert.equal(s.streak, 2);
    assert.equal(s.thisWeek, 1);
    assert.equal(s.target, 3);
  });
  test('a missed week breaks the streak', () => {
    const list = [w('2026-11-09'), w('2026-11-11'), w('2026-11-13'), w('2026-11-23'), w('2026-11-25'), w('2026-11-27')];
    assert.equal(calc.weeklyStreak(list, schedule, '2026-12-01').streak, 1);
  });
  test('the current week counts once the target is reached', () => {
    const list = [w('2026-11-30'), w('2026-12-02'), w('2026-12-04')];
    assert.equal(calc.weeklyStreak(list, schedule, '2026-12-05').streak, 1);
  });
  test('day status distinguishes done, missed, planned and rest days', () => {
    const dates = new Set(['2026-11-23']);
    assert.equal(calc.dayStatus('2026-11-23', dates, schedule, '2026-12-01', '2026-11-23'), 'done');
    assert.equal(calc.dayStatus('2026-11-25', dates, schedule, '2026-12-01', '2026-11-23'), 'missed');
    assert.equal(calc.dayStatus('2026-11-24', dates, schedule, '2026-12-01', '2026-11-23'), 'rest');
    assert.equal(calc.dayStatus('2026-11-20', dates, schedule, '2026-12-01', '2026-11-23'), 'rest');
    assert.equal(calc.dayStatus('2026-12-02', dates, schedule, '2026-12-01', '2026-11-23'), 'planned');
  });
  test('month grid starts on Monday and pads to full weeks', () => {
    const grid = calc.monthGrid(2026, 11); // December 2026 starts on Tuesday
    assert.equal(grid[0], null);
    assert.equal(grid[1], '2026-12-01');
    assert.equal(grid.length % 7, 0);
    assert.equal(calc.weekStart('2026-12-06'), '2026-11-30');
  });
});

describe('Units & formatting', () => {
  test('converts kg ↔ lbs', () => {
    assert.equal(calc.round(calc.toDisplay(100, 'lbs'), 1), 220.5);
    assert.equal(calc.round(calc.fromDisplay(220.462, 'lbs'), 1), 100);
    assert.equal(calc.fromDisplay(50, 'kg'), 50);
  });
  test('formats numbers with a Ukrainian decimal comma', () => {
    assert.equal(calc.fmtWeight(22.5, 'kg'), '22,5 кг');
    assert.equal(calc.fmtClock(125), '2:05');
  });
  test('stepper increments: 1 / 2.5 kg for dumbbells, 2.5 / 5 kg for barbell', () => {
    assert.deepEqual(calc.weightSteps(getEx('db-bench-flat'), 'kg'), [1, 2.5]);
    assert.deepEqual(calc.weightSteps(getEx('bb-bench'), 'kg'), [2.5, 5]);
  });
});

// ========================================================= schema.js

describe('Backup validation', () => {
  test('accepts a valid backup', () => {
    const r = schema.sanitizeBackup(validBackup());
    assert.equal(r.ok, true);
    assert.equal(r.value.data.workouts.length, 1);
  });
  test('rejects foreign files, newer schema versions and malformed sections', () => {
    assert.equal(schema.sanitizeBackup({ app: 'X', schemaVersion: 1, data: {} }).ok, false);
    assert.equal(schema.sanitizeBackup({ app: 'FitTrack', schemaVersion: 99, data: {} }).ok, false);
    assert.equal(schema.sanitizeBackup({ app: 'FitTrack', schemaVersion: 1, data: { workouts: 'nope' } }).ok, false);
    assert.equal(schema.sanitizeBackup(null).ok, false);
  });
  test('drops invalid records, clamps numbers and strips unknown keys', () => {
    const b = validBackup();
    b.data.workouts.push({ id: '../../evil', date: '2026-01-01' });
    b.data.workouts.push({ id: 'ok-2', date: '2026-02-30' });
    b.data.workouts[0].exercises[0].sets[0].weight = 99999;
    b.data.workouts[0].hacker = '<script>';
    const r = schema.sanitizeBackup(b);
    assert.equal(r.ok, true);
    assert.equal(r.value.data.workouts.length, 1);
    assert.equal(r.skipped, 2);
    assert.equal(r.value.data.workouts[0].exercises[0].sets[0].weight, 1000);
    assert.equal('hacker' in r.value.data.workouts[0], false);
  });
  test('safeParse removes __proto__ / constructor / prototype keys', () => {
    const parsed = schema.safeParse('{"a":1,"__proto__":{"x":1},"nested":{"constructor":{"prototype":{"y":2}}}}');
    assert.equal(Object.hasOwn(parsed, '__proto__'), false);
    assert.equal(Object.hasOwn(parsed.nested, 'constructor'), false);
    assert.equal(({}).x, undefined);
  });
  test('sanitizeSettings fills defaults and rejects bad values', () => {
    const s = schema.sanitizeSettings({ units: 'stone', restCompound: 99999, schedule: [1, 1, 9, 3], dumbbellInputMode: 'total' });
    assert.equal(s.units, 'kg');
    assert.equal(s.restCompound, 900);
    assert.deepEqual(s.schedule, [1, 3]);
    assert.equal(s.dumbbellInputMode, 'total');
    assert.equal(s.plates['20'], 2);
  });
});

describe('Conflict resolution (merge)', () => {
  const rec = (id, updatedAt, extra = {}) => ({ id, updatedAt, deletedAt: null, ...extra });
  test('keeps the newer version and adds missing records without duplicates', () => {
    const local = [rec('a', '2026-11-01T00:00:00Z', { v: 'local-old' }), rec('b', '2026-11-05T00:00:00Z', { v: 'local-new' })];
    const incoming = [rec('a', '2026-11-03T00:00:00Z', { v: 'inc-new' }), rec('b', '2026-11-02T00:00:00Z', { v: 'inc-old' }), rec('c', '2026-11-04T00:00:00Z', { v: 'inc' })];
    const { records, stats } = schema.mergeRecords(local, incoming);
    const byId = Object.fromEntries(records.map((r) => [r.id, r.v]));
    assert.deepEqual(byId, { a: 'inc-new', b: 'local-new', c: 'inc' });
    assert.equal(records.length, 3);
    assert.deepEqual(stats, { added: 1, updated: 1, unchanged: 1, deleted: 0 });
  });
  test('ties keep the local version', () => {
    const { records } = schema.mergeRecords([rec('a', '2026-11-01T00:00:00Z', { v: 'L' })], [rec('a', '2026-11-01T00:00:00Z', { v: 'I' })]);
    assert.equal(records[0].v, 'L');
  });
  test('newer tombstones delete, older tombstones do not resurrect or delete', () => {
    const local = [rec('a', '2026-11-01T00:00:00Z'), rec('b', '2026-11-10T00:00:00Z')];
    const incoming = [rec('a', '2026-11-02T00:00:00Z', { deletedAt: '2026-11-02T00:00:00Z' }), rec('b', '2026-11-03T00:00:00Z', { deletedAt: '2026-11-03T00:00:00Z' })];
    const { records, stats } = schema.mergeRecords(local, incoming);
    const a = records.find((r) => r.id === 'a');
    const b = records.find((r) => r.id === 'b');
    assert.ok(a.deletedAt);
    assert.equal(b.deletedAt, null);
    assert.equal(stats.deleted, 1);
  });
  test('mergeData merges every store and uses exerciseId as the favorites key', () => {
    const local = { workouts: [rec('w1', '2026-11-01T00:00:00Z')], favorites: [{ exerciseId: 'db-hammer', updatedAt: '2026-11-01T00:00:00Z', deletedAt: null }] };
    const incoming = { workouts: [rec('w2', '2026-11-02T00:00:00Z')], favorites: [{ exerciseId: 'db-hammer', updatedAt: '2026-11-05T00:00:00Z', deletedAt: '2026-11-05T00:00:00Z' }] };
    const { data, stats } = schema.mergeData(local, incoming);
    assert.equal(data.workouts.length, 2);
    assert.equal(data.favorites.length, 1);
    assert.ok(data.favorites[0].deletedAt);
    assert.equal(stats.byStore.workouts.added, 1);
    assert.deepEqual(schema.countLive(data), { workouts: 2, measurements: 0, customExercises: 0, programs: 0, favorites: 0, notes: 0, supplements: 0, supplementLogs: 0, sleep: 0 });
  });
});

// =========================================================== data.js

describe('Exercise database', () => {
  const dumbbells = EXERCISES.filter((e) => e.equipment === 'dumbbells');
  const byGroup = (g) => dumbbells.filter((e) => e.group === g).length;

  test('contains 85+ exercises with 55+ dumbbell exercises', () => {
    assert.ok(EXERCISES.length >= 85, `total ${EXERCISES.length}`);
    assert.ok(dumbbells.length >= 55, `dumbbells ${dumbbells.length}`);
    assert.ok(EXERCISES.length - dumbbells.length >= 30);
  });
  test('meets the per-group dumbbell quotas', () => {
    assert.ok(byGroup('chest') >= 8);
    assert.ok(byGroup('back') >= 8);
    assert.ok(byGroup('shoulders') >= 8);
    assert.ok(byGroup('legs') >= 9);
    assert.ok(byGroup('biceps') >= 7);
    assert.ok(byGroup('forearms') >= 6);
    assert.ok(byGroup('triceps') >= 6);
    assert.ok(byGroup('core') >= 5);
  });
  test('includes machines, barbell and bodyweight essentials', () => {
    for (const id of ['m-pec-deck', 'm-hammer-press', 'm-hammer-row', 'm-smith-press', 'm-cross-high', 'm-cross-low', 'm-pulldown', 'm-row-seated', 'm-leg-ext', 'm-leg-curl', 'm-leg-press',
      'bb-bench', 'bb-squat', 'bb-deadlift', 'bb-ohp', 'bb-row', 'bb-curl', 'bw-pullup', 'bw-pushup', 'bw-dip', 'bw-plank']) {
      assert.ok(getEx(id), id);
    }
  });
  test('every exercise is complete and internally consistent', () => {
    const ids = new Set();
    for (const e of EXERCISES) {
      assert.ok(!ids.has(e.id), `duplicate ${e.id}`);
      ids.add(e.id);
      assert.match(e.id, /^[a-z0-9-]+$/);
      assert.equal(e.steps.length, 4, e.id);
      assert.ok(e.primary.length > 0, e.id);
      for (const m of [...e.primary, ...e.secondary]) assert.ok(MUSCLE_IDS.includes(m), `${e.id}: ${m}`);
      if (e.equipment === 'dumbbells') assert.ok(['pair', 'single'].includes(e.dumbbellMode), e.id);
      else assert.equal(e.dumbbellMode, null, e.id);
      assert.match(e.name, /[А-ЯІЇЄҐа-яіїєґ]/, `${e.id} name must be Ukrainian`);
    }
    for (const e of EXERCISES) for (const a of e.alternatives) assert.ok(ids.has(a), `${e.id} → ${a}`);
  });
  test('program templates reference existing exercises', () => {
    const names = PROGRAM_TEMPLATES.map((p) => p.name);
    assert.deepEqual(names, ['Фулбоді лише з гантелями', 'Верх/Низ із гантелями', 'Зал: Тренажери та блоки', 'Зал: Важільні тренажери та блоки (3 дні)', 'Класичний PPL', 'Моя програма: Пн / Ср / Пт']);
    const mine = PROGRAM_TEMPLATES.find((p) => p.id === 'tpl-home-mwf');
    assert.deepEqual(mine.days.map((x) => x.exercises.length), [8, 8, 9]);
    // Supersets: every tag joins exactly two neighbours, arms are always one of them.
    for (const day of mine.days) {
      const tags = [...new Set(day.exercises.map((x) => x.ss).filter(Boolean))];
      assert.ok(tags.some((t) => t.endsWith('-arms')), day.id);
      for (const t of tags) {
        const at = day.exercises.map((x, i) => (x.ss === t ? i : -1)).filter((i) => i >= 0);
        assert.deepEqual(at, [at[0], at[0] + 1], `${day.id} ${t}`);
      }
      const tagged = day.exercises.map((x, i) => (x.ss ? i : -1)).filter((i) => i >= 0);
      assert.equal(schema.cleanProgram({ ...mine, days: [day] }).days[0].exercises[tagged[0]].ss, day.exercises[tagged[0]].ss);
    }
    assert.ok(mine.description.length <= 300);
    // Main lifts: one planned warm-up set, then 3 working sets (no 4th working set).
    const warm = mine.days.flatMap((day) => day.exercises.filter((x) => x.warmup === 1));
    assert.deepEqual(warm.map((x) => `${x.exerciseId}:${x.sets}`), ['db-bench-flat:3', 'db-row-one:3', 'db-press-seated:3', 'db-rdl:3', 'db-bulgarian:3', 'db-row-one:3']);
    assert.ok(mine.days.every((day) => day.exercises.every((x) => x.sets <= 3)));
    assert.equal(schema.cleanProgram(mine).days[0].exercises[0].warmup, 1);
    for (const p of PROGRAM_TEMPLATES) {
      assert.ok(schema.cleanProgram(p), p.id);
      for (const day of p.days) for (const x of day.exercises) assert.ok(getEx(x.exerciseId), `${p.id}: ${x.exerciseId}`);
    }
  });
});

// ======================================================= front-end audit

describe('Front-end integrity audit', () => {
  const read = (p) => fs.readFileSync(path.join(PUBLIC, p), 'utf8');
  const indexHtml = read('index.html');
  const jsFiles = ['app.js', 'ui.js', 'storage.js', 'calc.js', 'schema.js', 'data.js', 'svg-anatomy.js', 'bot.js', 'config.js'];

  test('every browser ES module links in Node (imports/exports match)', async () => {
    for (const f of jsFiles) {
      const mod = await import(`../public/js/${f}`);
      assert.ok(mod, f);
    }
  });

  test('all static element ids used by app.js exist in index.html', async () => {
    const appSrc = read('js/app.js');
    const ids = [...appSrc.matchAll(/byId\('([^']+)'\)/g)].map((m) => m[1]);
    const { VIEW_IDS } = await import('../public/js/app.js');
    for (const id of [...ids, ...Object.values(VIEW_IDS)]) {
      assert.match(indexHtml, new RegExp(`id="${id}"`), `missing #${id}`);
    }
    for (const id of ['tabbar', 'set-editor', 'rest-timer', 'rt-time', 'rt-fill', 'rt-label', 'modal', 'toast', 'file-import', 'net-status']) {
      assert.ok(ids.includes(id) || appSrc.includes(`#${id}`), `index id ${id} is not used by app.js`);
    }
  });

  test('every data-action / data-input / data-change has a handler in app.js', () => {
    const appSrc = read('js/app.js');
    const sources = [read('js/ui.js'), read('js/svg-anatomy.js'), indexHtml].join('\n');
    const actions = new Set([...sources.matchAll(/data-action="([a-z-]+)"/g)].map((m) => m[1]));
    for (const a of ['lib-sub', 'input-mode', 'set', 'phase', 'cx-set']) actions.add(a); // passed to seg()
    for (const a of actions) assert.match(appSrc, new RegExp(`case '${a}':`), `no handler for data-action="${a}"`);
    const inputs = new Set([...sources.matchAll(/data-input="([a-z-]+)"/g)].map((m) => m[1]));
    for (const i of inputs) assert.match(appSrc, new RegExp(`case '${i}':`), `no handler for data-input="${i}"`);
    const changes = new Set([...sources.matchAll(/data-change="([a-z-]+)"/g)].map((m) => m[1]));
    for (const c of changes) assert.match(appSrc, new RegExp(`case '${c}':`), `no handler for data-change="${c}"`);
  });

  test('service worker precaches every public asset and nothing missing', () => {
    const sw = read('sw.js');
    const list = [...sw.match(/const PRECACHE = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
    const files = walk(PUBLIC).map((f) => `./${path.relative(PUBLIC, f).split(path.sep).join('/')}`).filter((f) => f !== './sw.js');
    for (const f of files) assert.ok(list.includes(f), `${f} is not precached`);
    for (const entry of list) {
      if (entry === './') continue;
      assert.ok(fs.existsSync(path.join(PUBLIC, entry)), `precache entry ${entry} does not exist`);
    }
  });

  test('manifest and package.json are valid JSON with existing icons', () => {
    const manifest = JSON.parse(read('manifest.webmanifest'));
    assert.equal(manifest.lang, 'uk');
    assert.equal(manifest.display, 'standalone');
    assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'));
    for (const icon of manifest.icons) assert.ok(fs.existsSync(path.join(PUBLIC, icon.src)), icon.src);
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.scripts.start, 'node server.js');
    assert.equal(pkg.scripts.test, 'node --test tests/*.test.js');
  });

  test('index.html is CSP-clean (no inline scripts, styles or handlers)', () => {
    assert.match(indexHtml, /<html lang="uk"/);
    assert.doesNotMatch(indexHtml, /\sstyle="/);
    assert.doesNotMatch(indexHtml, /\son[a-z]+="/);
    assert.doesNotMatch(indexHtml, /<script(?![^>]*\bsrc=)[^>]*>/);
    for (const label of ['Тренування', 'Вправи', 'Аналітика', 'Заміри']) assert.match(indexHtml, new RegExp(label));
  });
});

describe('UI rendering', async () => {
  const ui = await import('../public/js/ui.js');
  const evil = '<img src=x onerror=alert(1)>';
  const custom = { ...schema.cleanCustomExercise({ id: 'cx-evil', name: evil, equipment: 'dumbbells', group: 'chest', primary: ['chestUpper'], steps: [evil] }) };
  const exMap = new Map(EXERCISES.map((e) => [e.id, e]));
  exMap.set(custom.id, custom);
  const set = (w, r, done = true) => ({ id: schema.uid(), type: 'N', weight: w, reps: r, completed: done, inputMode: 'single', dumbbellMode: 'pair' });
  const past = makeWorkout('2026-11-28', [{ uid: 'p1', exerciseId: 'db-bench-flat', sets: [set(16, 10), set(16, 8)] }], { name: evil });
  const draft = makeWorkout('2026-12-01', [{ uid: 'd1', exerciseId: 'db-bench-flat', sets: [set(18, 6), set(18, 0, false)] }, { uid: 'd2', exerciseId: 'bb-squat', sets: [{ ...set(100, 5), dumbbellMode: null }] }], { finishedAt: null });
  const ctx = (over = {}) => ({
    settings: schema.sanitizeSettings({}),
    getEx: (id) => exMap.get(id) || null,
    allExercises: [...EXERCISES, custom],
    workouts: [past],
    measurements: [schema.cleanMeasurement({ id: 'm1', date: '2026-11-30', bodyweight: 80, waist: 82 })],
    programs: [...PROGRAM_TEMPLATES, schema.cleanProgram({ id: 'p-x', name: evil, days: [{ id: 'dx', name: evil, exercises: [{ exerciseId: 'db-hammer', sets: 3, repsMin: 8, repsMax: 12 }] }] })],
    favorites: new Set(['db-hammer']),
    notes: new Map([['db-bench-flat', evil]]),
    noteEdit: null,
    noteDraft: '',
    hold: null,
    draft: null,
    editing: null,
    prSet: new Set(),
    library: { sub: 'exercises', equip: 'all', group: 'all', query: '' },
    builder: null,
    calendar: { year: 2026, month: 10, selected: '2026-11-28' },
    progress: { exerciseId: null, muscle: 'chestUpper', point: 0 },
    picker: { purpose: 'replace', query: '', equip: 'all', suggestions: [getEx('db-bench-30')] },
    cx: { name: evil, equipment: 'dumbbells', group: 'chest', primary: ['chestUpper'], dumbbellMode: 'pair', compound: false, perSide: false, time: false, steps: evil },
    phaseMode: 'auto',
    serverAvailable: true,
    lastExport: null,
    today: '2026-12-01',
    ...over,
  });

  test('escapeHTML neutralises markup', () => {
    assert.equal(ui.escapeHTML('<a href="x">&\'`'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&#96;');
  });

  test('every screen and modal renders without errors, unescaped input or inline styles', () => {
    const c = ctx();
    const withDraft = ctx({ draft, editing: { uid: 'd1', setId: draft.exercises[0].sets[1].id }, prSet: calc.detectPRs(draft, [past], c.getEx) });
    const outputs = [
      ui.renderWorkout(c), ui.renderWorkout(withDraft), ui.renderSetEditor(withDraft), ui.renderCalendar(c),
      ui.renderLibrary(c), ui.renderLibrary(ctx({ library: { sub: 'programs', equip: 'all', group: 'all', query: '' } })),
      ui.renderLibrary(ctx({ builder: { id: 'p-1', name: evil, description: evil, days: [{ id: 'd', name: evil, exercises: [{ exerciseId: 'cx-evil', sets: 3, repsMin: 8, repsMax: 12 }] }] } })),
      ui.renderProgress(c), ui.renderProfile(c), ui.renderSettings(c), ui.modalTechnique(c, custom), ui.modalTechnique(c, getEx('db-row-one')),
      ui.modalPicker(c), ui.modalPlates(c, 100), ui.modalConfirm({ title: evil, text: evil }), ui.modalCustomExercise(c),
      ui.modalImport({ stats: { added: 1, updated: 0, unchanged: 0, deleted: 0 }, counts: { workouts: 1, measurements: 0, customExercises: 0, programs: 0, favorites: 0 }, exportedAt: '2026-11-30T10:00:00Z', source: evil }),
      ui.modalFinish(c, past, [evil]),
    ];
    for (const html of outputs) {
      assert.equal(typeof html, 'string');
      assert.ok(!html.includes(evil), 'raw user input leaked into HTML');
      const structure = html.replace(/"[^"]*"/g, '""'); // attribute values are escaped, inspect markup only
      assert.doesNotMatch(structure, /<[^>]*\sstyle=/);
      assert.doesNotMatch(structure, /<[^>]*\son[a-z]+=/, 'inline event handler attribute');
      // The only images allowed are exercise animations from the pinned media library.
      for (const m of html.matchAll(/<img\b[^>]*>/g)) {
        assert.match(m[0], /^<img class="(ex-media|thumb-img)" src="https:\/\/raw\.githubusercontent\.com\/hasaneyldrm\/exercises-dataset\/[0-9a-f]{40}\/(videos|images)\/\d{4}-[A-Za-z0-9]{7}\.(gif|jpg)"/, 'unexpected image');
      }
      const withoutMedia = html.replace(/<img class="(ex-media|thumb-img)" src="https:\/\/raw\.githubusercontent\.com\/[^"]*"[^>]*>/g, '').replace(/"[^"]*"/g, '""');
      assert.doesNotMatch(withoutMedia, /<(img|script|iframe)\b/, 'injected element');
    }
    assert.match(outputs[1], /class="pr-badge">Рекорд</);
    assert.match(outputs[1], /class="set-row done pr"/);
    assert.match(outputs[2], /= 36 кг разом/);
    assert.match(outputs[1], /Минулого разу 16 кг × 10/);
    assert.match(outputs[1], /↺<\/span> 16×10/);
  });

  test('library filters by equipment, group, favourites and search', () => {
    const only = (over) => ui.filterExercises(ctx({ library: { sub: 'exercises', equip: 'all', group: 'all', query: '', ...over } }));
    assert.ok(only({ equip: 'dumbbells' }).every((e) => e.equipment === 'dumbbells'));
    assert.deepEqual(only({ group: 'fav' }).map((e) => e.id), ['db-hammer']);
    assert.ok(only({ query: 'молотки' }).some((e) => e.id === 'db-hammer'));
    assert.ok(only({ equip: 'barbell', group: 'chest' }).every((e) => e.group === 'chest' && e.equipment === 'barbell'));
  });

  test('progress chart renders points and the next program day rotates', () => {
    const svg = ui.renderChart([{ date: '2026-11-01', maxWeight: 30, e1rm: 40 }, { date: '2026-11-08', maxWeight: 32, e1rm: 42 }], 'kg', 1);
    assert.match(svg, /polyline/);
    assert.equal((svg.match(/data-action="chart-point"/g) || []).length, 2);
    const prog = PROGRAM_TEMPLATES[0];
    const done = [makeWorkout('2026-11-30', [], { programId: prog.id, dayId: prog.days[0].id })];
    assert.equal(ui.nextProgramDay(prog, done).id, prog.days[1].id);
    assert.equal(ui.nextProgramDay(prog, []).id, prog.days[0].id);
  });
});

// ================================================= v1.1: content & gym UX

describe('Expanded bodyweight catalogue', () => {
  const bw = EXERCISES.filter((e) => e.equipment === 'bodyweight');
  test('has 100+ exercises in total and 20+ bodyweight exercises', () => {
    assert.ok(EXERCISES.length >= 100, `total ${EXERCISES.length}`);
    assert.ok(bw.length >= 20, `bodyweight ${bw.length}`);
  });
  test('contains every requested push-up, lower-body and core variation', () => {
    const names = new Set(bw.map((e) => e.name));
    for (const n of ['Класичні віджимання', 'Віджимання на упорах (глибока амплітуда)', 'Віджимання широким хватом', 'Алмазні віджимання (вузьким хватом)',
      'Віджимання з ногами на підвищенні', 'Віджимання з руками на підвищенні', 'Віджимання «Пайк» (на плечі)', 'Віджимання з паузою внизу',
      'Класичні присідання', 'Присідання «Сумо»', 'Присідання з вистрибуванням', 'Випади без ваги', 'Болгарські спліт-присідання без ваги',
      'Сідничний місток', 'Сідничний місток на одній нозі', '«Стільчик» біля стіни', 'Підйоми на носки на одній нозі',
      'Скручування', '«Велосипед»', 'Підйом ніг лежачи', '«Книжка» (V-ups)', 'Класична планка', 'Бічна планка', '«Скелелаз»']) {
      assert.ok(names.has(n), n);
    }
  });
  test('static holds are flagged isTimeBased and bodyweight figures carry no dumbbells', async () => {
    assert.equal(getEx('bw-plank').isTimeBased, true);
    assert.equal(getEx('bw-wall-sit').isTimeBased, true);
    assert.equal(getEx('bw-squat').isTimeBased, false);
    const { phaseFrame, exerciseLoad } = await import('../public/js/svg-anatomy.js');
    assert.doesNotMatch(phaseFrame('squat', 0.5, { load: exerciseLoad(getEx('bw-squat')) }), /fig-db/);
    assert.match(phaseFrame('squat', 0.5), /fig-db/);
  });
});

describe('Smart warm-up', () => {
  test('builds 50 / 70 / 85 % sets rounded to the dumbbell step', () => {
    assert.deepEqual(calc.warmupSets(30, 2.5), [{ weight: 15, reps: 10 }, { weight: 20, reps: 6 }, { weight: 25, reps: 3 }]);
    assert.deepEqual(calc.warmupSets(24, 2).map((w) => w.weight), [12, 16, 20]);
    assert.deepEqual(calc.warmupSets(24, 1).map((w) => w.weight), [12, 17, 20]);
  });
  test('never goes below the empty bar and never reaches the working weight', () => {
    assert.deepEqual(calc.warmupSets(40, 2.5, 20).map((w) => w.weight), [20, 27.5, 35]);
    assert.ok(calc.warmupSets(100, 2.5, 20).every((w) => w.weight < 100));
  });
  test('drops duplicates for light weights', () => {
    assert.deepEqual(calc.warmupSets(4, 2.5), [{ weight: 2.5, reps: 10 }]);
    assert.deepEqual(calc.warmupSets(2.5, 2.5), []);
  });
  test('gym step follows equipment, input mode and plate inventory', () => {
    const settings = schema.sanitizeSettings({ dumbbellStepKg: 2 });
    assert.equal(calc.gymStepKg(getEx('db-bench-flat'), { dumbbellMode: 'pair', inputMode: 'single' }, settings), 2);
    assert.equal(calc.gymStepKg(getEx('db-bench-flat'), { dumbbellMode: 'pair', inputMode: 'total' }, settings), 4);
    assert.equal(calc.gymStepKg(getEx('bb-squat'), {}, settings), 2.5);
    assert.equal(calc.gymStepKg(getEx('bb-squat'), {}, { ...settings, plates: { ...settings.plates, '1.25': 0 } }), 5);
    assert.equal(calc.roundToStep(21, 2.5), 20);
  });
});

describe('Supersets', () => {
  const mk = (uid, ss, n = 3, done = 0) => ({ uid, ss, exerciseId: 'db-hammer', sets: Array.from({ length: n }, (_, i) => ({ id: `${uid}${i + 1}`, completed: i < done })) });
  test('detects adjacent exercises sharing a tag', () => {
    const list = [mk('a', 'x'), mk('b', 'x'), mk('c', null)];
    assert.deepEqual(calc.supersetInfo(list, 'a'), { inSuperset: true, isLast: false, position: 0, size: 2, start: 0, end: 1 });
    assert.equal(calc.supersetInfo(list, 'c').inSuperset, false);
  });
  test('rest timer starts only after the last exercise of a superset', () => {
    const list = [mk('a', 'x'), mk('b', 'x'), mk('c', null)];
    assert.equal(calc.shouldStartRest(list, 'a'), false);
    assert.equal(calc.shouldStartRest(list, 'b'), true);
    assert.equal(calc.shouldStartRest(list, 'c'), true);
  });
  test('editor alternates A1 → A2 → A1 through the superset', () => {
    const list = [mk('a', 'x', 3, 1), mk('b', 'x', 3, 0)];
    assert.deepEqual(calc.nextSetTarget(list, 'a', 0), { uid: 'b', setId: 'b1' });
    list[1].sets[0].completed = true;
    assert.deepEqual(calc.nextSetTarget(list, 'b', 0), { uid: 'a', setId: 'a2' });
    const plain = [mk('c', null, 3, 1)];
    assert.deepEqual(calc.nextSetTarget(plain, 'c', 0), { uid: 'c', setId: 'c2' });
  });
  test('orphaned tags are cleared (e.g. after moving or removing an exercise)', () => {
    const list = calc.normalizeSupersets([mk('a', 'x'), mk('c', null), mk('b', 'x')]);
    assert.deepEqual(list.map((e) => e.ss), [null, null, null]);
  });
  test('superset tag survives backup sanitising', () => {
    const w = schema.cleanWorkout(makeWorkout('2026-11-30', [{ uid: 'a', ss: 'ss-1', exerciseId: 'db-hammer', sets: [] }, { uid: 'b', ss: '<bad>', exerciseId: 'db-hammer', sets: [] }]));
    assert.equal(w.exercises[0].ss, 'ss-1');
    assert.equal(w.exercises[1].ss, null);
  });
});

describe('Persistent exercise notes', () => {
  test('notes are validated, length-limited and merged like other records', () => {
    assert.equal(schema.cleanNote({ exerciseId: 'db-bench-30', text: 'Лава на 3-й отвір', updatedAt: '2026-11-01T00:00:00Z' }).text, 'Лава на 3-й отвір');
    assert.equal(schema.cleanNote({ exerciseId: '../x', text: 'a' }), null);
    assert.equal(schema.cleanNote({ exerciseId: 'db-hammer', text: 'x'.repeat(500) }).text.length, 300);
    const { data } = schema.mergeData({ notes: [{ exerciseId: 'db-hammer', text: 'old', updatedAt: '2026-11-01T00:00:00Z', deletedAt: null }] },
      { notes: [{ exerciseId: 'db-hammer', text: 'new', updatedAt: '2026-11-02T00:00:00Z', deletedAt: null }] });
    assert.equal(data.notes[0].text, 'new');
  });
  test('older backups without a notes section are still accepted', () => {
    const b = validBackup();
    delete b.data.notes;
    const r = schema.sanitizeBackup(b);
    assert.equal(r.ok, true);
    assert.deepEqual(r.value.data.notes, []);
  });
  test('dumbbell step setting is validated', () => {
    assert.equal(schema.sanitizeSettings({ dumbbellStepKg: 1 }).dumbbellStepKg, 1);
    assert.equal(schema.sanitizeSettings({ dumbbellStepKg: 3 }).dumbbellStepKg, 2.5);
  });
});

describe('Gym UX rendering', async () => {
  const ui = await import('../public/js/ui.js');
  const evil = '<img src=x onerror=alert(1)>';
  const exMap = new Map(EXERCISES.map((e) => [e.id, e]));
  const s = (over = {}) => ({ id: schema.uid(), type: 'N', weight: 10, reps: 10, completed: false, inputMode: 'single', dumbbellMode: 'pair', ...over });
  const plankSet = s({ dumbbellMode: null, weight: 0, reps: 45 });
  const draft = makeWorkout('2026-12-01', [
    { uid: 'a', ss: 'ss-1', exerciseId: 'db-hammer', sets: [s(), s()] },
    { uid: 'b', ss: 'ss-1', exerciseId: 'm-pushdown', sets: [s({ dumbbellMode: null })] },
    { uid: 'c', ss: null, exerciseId: 'bw-plank', sets: [plankSet] },
  ], { finishedAt: null });
  const base = {
    settings: schema.sanitizeSettings({}), getEx: (id) => exMap.get(id) || null, allExercises: EXERCISES, workouts: [], measurements: [],
    programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map([['db-hammer', evil]]), noteEdit: null, noteDraft: '', hold: null,
    draft, editing: null, prSet: new Set(), library: { sub: 'exercises', equip: 'all', group: 'all', query: '' }, builder: null,
    calendar: { year: 2026, month: 11, selected: null }, progress: { exerciseId: null, muscle: null, point: null }, picker: null, cx: null,
    phaseMode: 'auto', serverAvailable: false, lastExport: null, today: '2026-12-01',
  };
  const clean = (html) => {
    assert.ok(!html.includes(evil));
    const structure = html.replace(/"[^"]*"/g, '""');
    assert.doesNotMatch(structure, /<[^>]*\son[a-z]+=/);
    assert.doesNotMatch(structure, /<[^>]*\sstyle=/);
  };

  test('workout shows superset bracket, escaped note, ? quick-view and overflow menu', () => {
    const html = ui.renderWorkout(base);
    clean(html);
    assert.match(html, /Суперсет A1/);
    assert.match(html, /A2/);
    assert.match(html, /class="ex-note"/);
    assert.equal((html.match(/data-action="tech"/g) || []).length, 2, 'the pair is open, the plank is one line');
    assert.equal((html.match(/data-action="ex-menu"/g) || []).length, 2, 'the pair is open, the plank is one line');
  });

  test('note editor and exercise menu render', () => {
    clean(ui.renderWorkout({ ...base, noteEdit: 'a', noteDraft: evil }));
    const menu = ui.modalExerciseMenu(base, 'a');
    clean(menu);
    assert.match(menu, /Додати розминку/);
    assert.match(menu, /Розʼєднати суперсет/);
    const plankMenu = ui.modalExerciseMenu(base, 'c');
    assert.doesNotMatch(plankMenu, /Розминка/);
  });

  test('time-based sets show the countdown instead of a reps stepper', () => {
    const idle = ui.renderSetEditor({ ...base, editing: { uid: 'c', setId: plankSet.id } });
    assert.match(idle, /data-action="hold-start"/);
    assert.match(idle, /data-action="hold-preset" data-value="90"/);
    assert.doesNotMatch(idle, /data-field="reps"/);
    assert.doesNotMatch(idle, /data-input="weight"/);
    const running = ui.renderSetEditor({ ...base, editing: { uid: 'c', setId: plankSet.id }, hold: { setId: plankSet.id, running: true, endsAt: Date.now() + 30000, total: 45 } });
    assert.match(running, /data-action="hold-stop"/);
    const supersetEditor = ui.renderSetEditor({ ...base, editing: { uid: 'a', setId: draft.exercises[0].sets[0].id } });
    assert.match(supersetEditor, /далі по суперсету/);
  });

  test('technique quick-view during a workout offers to return to it', () => {
    const html = ui.modalTechnique(base, getEx('db-hammer'));
    clean(html);
    assert.match(html, /Повернутися до тренування/);
  });
});

// ============================================ v1.2: minimal UI & YouTube

describe('YouTube links', () => {
  test('sanitizeYoutubeUrl accepts only https links on official YouTube hosts', () => {
    const ok = [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtube.com/watch?v=abc',
      'https://m.youtube.com/watch?v=abc&t=30s',
      'https://youtu.be/dQw4w9WgXcQ',
      'https://www.youtube.com/shorts/abc123',
      '  https://YouTube.com/watch?v=abc  ',
    ];
    for (const url of ok) assert.ok(schema.sanitizeYoutubeUrl(url).startsWith('https://'), url);
    assert.equal(schema.sanitizeYoutubeUrl('https://youtu.be/xyz'), 'https://youtu.be/xyz');

    const bad = [
      'http://www.youtube.com/watch?v=abc', // not https
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'https://youtube.com.evil.com/watch?v=abc', // look-alike host
      'https://evilyoutube.com/watch?v=abc',
      'https://www.youtube.com@evil.com/',
      'https://user:pass@www.youtube.com/watch?v=abc', // credentials
      'https://www.youtube.com:8443/watch?v=abc', // custom port
      'https://music.youtube.com/watch?v=abc', // host not whitelisted
      'https://www.youtube.com/watch?v=a b',
      'www.youtube.com/watch?v=abc', // no scheme
      'not a url',
      '',
      null,
      42,
      { href: 'https://youtu.be/x' },
      `https://youtu.be/${'a'.repeat(600)}`,
    ];
    for (const url of bad) assert.equal(schema.sanitizeYoutubeUrl(url), '', String(url));

    assert.equal(schema.isValidYoutubeInput(''), true);
    assert.equal(schema.isValidYoutubeInput('   '), true);
    assert.equal(schema.isValidYoutubeInput('https://youtu.be/x'), true);
    assert.equal(schema.isValidYoutubeInput('http://youtu.be/x'), false);
  });

  test('youtubeUrl is kept on custom exercises and survives backup sanitising', () => {
    const base = { id: 'cx-yt', name: 'Тест', equipment: 'dumbbells', group: 'chest', primary: ['chestUpper'] };
    assert.equal(schema.cleanCustomExercise({ ...base, youtubeUrl: 'https://youtu.be/abc' }).youtubeUrl, 'https://youtu.be/abc');
    assert.equal(schema.cleanCustomExercise({ ...base, youtubeUrl: 'javascript:alert(1)' }).youtubeUrl, '');
    assert.equal(schema.cleanCustomExercise(base).youtubeUrl, '');
    const backup = schema.sanitizeBackup({
      app: 'FitTrack', schemaVersion: 1, exportedAt: '2026-12-01T10:00:00Z',
      data: { customExercises: [{ ...base, youtubeUrl: 'https://www.youtube.com/watch?v=abc' }, { ...base, id: 'cx-bad', youtubeUrl: 'https://evil.com/x' }] },
    });
    assert.equal(backup.ok, true);
    const byId = new Map(backup.value.data.customExercises.map((x) => [x.id, x]));
    // full round-trip through a backup file
    const again = schema.sanitizeBackup(schema.safeParse(JSON.stringify(backup.value)));
    assert.equal(again.value.data.customExercises.find((x) => x.id === 'cx-yt').youtubeUrl, 'https://www.youtube.com/watch?v=abc');
    assert.equal(byId.get('cx-yt').youtubeUrl, 'https://www.youtube.com/watch?v=abc');
    assert.equal(byId.get('cx-bad').youtubeUrl, '');
  });

  test('youtubeLink uses the saved link or falls back to a YouTube search', () => {
    assert.equal(schema.youtubeLink({ name: 'Жим', youtubeUrl: 'https://youtu.be/abc' }), 'https://youtu.be/abc');
    const search = schema.youtubeLink({ name: 'Жим гантелей лежачи', youtubeUrl: 'http://evil.com' });
    assert.ok(search.startsWith('https://www.youtube.com/results?search_query='));
    assert.equal(decodeURIComponent(search.split('=')[1]), 'техніка виконання Жим гантелей лежачи');
    const tricky = schema.youtubeLink({ name: 'A&B "x" <y>' });
    assert.ok(!/[ "<>&]/.test(tricky.split('?')[1].replace('search_query=', '')), 'query is encoded');
  });
});

describe('Minimal workout UI (v1.2)', async () => {
  const ui = await import('../public/js/ui.js');
  const exMap = new Map(EXERCISES.map((e) => [e.id, e]));
  const s = (over = {}) => ({ id: schema.uid(), type: 'N', weight: 15, reps: 10, completed: false, inputMode: 'single', dumbbellMode: 'pair', ...over });
  const past = makeWorkout('2026-11-28', [{ uid: 'p', exerciseId: 'db-hammer', sets: [s({ weight: 14, reps: 12, completed: true })] }]);
  const draft = makeWorkout('2026-12-01', [
    { uid: 'a', exerciseId: 'db-hammer', sets: [s({ type: 'W', weight: 8 }), s()] },
    { uid: 'b', exerciseId: 'bw-pushup', sets: [s({ weight: 0, dumbbellMode: null })] },
    { uid: 'c', exerciseId: 'bw-plank', sets: [s({ weight: 0, reps: 45, dumbbellMode: null })] },
  ], { finishedAt: null });
  const custom = schema.cleanCustomExercise({ id: 'cx-y', name: 'Моя вправа', equipment: 'dumbbells', group: 'chest', primary: ['chestUpper'], youtubeUrl: 'https://youtu.be/abc' });
  exMap.set(custom.id, custom);
  const base = {
    settings: schema.sanitizeSettings({}), getEx: (id) => exMap.get(id) || null, allExercises: [...EXERCISES, custom], workouts: [past], measurements: [],
    programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map(), noteEdit: null, noteDraft: '', hold: null,
    draft, editing: null, prSet: new Set(), folds: new Set(), library: { sub: 'exercises', equip: 'all', group: 'all', query: '' }, builder: null,
    calendar: { year: 2026, month: 11, selected: null }, progress: { exerciseId: null, muscle: null, point: null }, picker: null,
    cx: { id: null, name: '', equipment: 'dumbbells', group: 'chest', primary: [], dumbbellMode: 'pair', compound: false, perSide: false, time: false, steps: '', youtubeUrl: '' },
    phaseMode: 'auto', serverAvailable: false, lastExport: null, today: '2026-12-01',
  };
  const cardOf = (html, title) => html.split('class="card ex-card').find((c) => c.includes(title));

  test('exercise card shows only the name, ? and ••• — other actions live in the menu', () => {
    const html = ui.renderWorkout(base);
    const card = cardOf(html, 'data-uid="a"');
    for (const hidden of ['ex-replace', 'warmup', 'ss-link', 'ex-remove', 'note-edit']) {
      assert.doesNotMatch(card, new RegExp(`data-action="${hidden}"`), hidden);
    }
    assert.match(card, /data-action="tech"/);
    assert.match(card, /data-action="ex-menu"/);
    const menu = ui.modalExerciseMenu(base, 'a');
    for (const label of ['\Додати розминку', 'Замінити вправу', 'Нотатка', 'Суперсет', 'Видалити']) assert.match(menu, new RegExp(label));
  });

  test('set rows have type badge, grey previous result, weight & reps inputs, one −/+ pair and a check', () => {
    const card = cardOf(ui.renderWorkout(base), 'data-uid="a"');
    const rows = card.split('class="set-row').slice(1);
    assert.equal(rows.length, 2);
    assert.match(rows[0], /class="set-type t-W"[^>]*>W</);
    assert.match(rows[1], />1</);
    for (const row of rows) {
      assert.equal((row.match(/data-input="row-weight"/g) || []).length, 1);
      assert.equal((row.match(/data-input="row-reps"/g) || []).length, 1);
      assert.equal((row.match(/data-action="row-step"/g) || []).length, 2);
      assert.equal((row.match(/data-action="set-done"/g) || []).length, 1);
    }
    // last time had no warm-up: the hint belongs to working set 1, not to the new warm-up row
    assert.doesNotMatch(rows[0], /class="set-prev"/);
    assert.match(rows[1], /class="set-prev"[^>]*aria-label="Минулого разу 14 кг × 12/);
    assert.match(rows[1], /↺<\/span> 14×12</);
    assert.match(rows[1], /value="15"/);
  });

  test('bodyweight rows step reps; timed rows open the countdown', () => {
    const html = ui.renderWorkout({ ...base, openDone: new Set(['b', 'c']) });
    const push = cardOf(html, 'data-uid="b"');
    assert.doesNotMatch(push, /data-input="row-weight"/);
    assert.match(push, /data-action="row-step" data-field="reps"/);
    const plank = cardOf(html, 'data-uid="c"');
    assert.doesNotMatch(plank, /data-action="row-step"/);
    assert.match(plank, /aria-label="Відкрити таймер"/);
  });

  test('technique modal links to YouTube safely', () => {
    const builtIn = ui.modalTechnique(base, exMap.get('db-hammer'));
    assert.match(builtIn, /href="https:\/\/www\.youtube\.com\/results\?search_query=[^"]+" target="_blank" rel="noopener noreferrer"/);
    assert.match(builtIn, /Дивитись техніку на YouTube/);
    const own = ui.modalTechnique(base, custom);
    assert.match(own, /href="https:\/\/youtu\.be\/abc"/);
    assert.match(own, /data-action="custom-edit"/);
  });

  test('custom exercise editor has the optional YouTube field with validation hint', () => {
    const html = ui.modalCustomExercise(base);
    assert.match(html, /Посилання на YouTube \(необовʼязково\)/);
    assert.match(html, /data-input="cx-youtube"/);
    const invalid = ui.modalCustomExercise({ ...base, cx: { ...base.cx, youtubeUrl: 'http://evil.com' } });
    assert.match(invalid, /class="input invalid"/);
    assert.match(ui.modalCustomExercise({ ...base, cx: { ...base.cx, id: 'cx-y' } }), /Редагувати вправу/);
  });

  test('profile groups secondary settings into collapsible sections', () => {
    const closed = ui.renderSettings(base);
    for (const id of ['plates', 'backup']) assert.match(closed, new RegExp(`<details class="card fold" data-fold="${id}">`));
    // server sync exists only when the app is opened from its own server (npm start)
    assert.doesNotMatch(ui.renderSettings({ ...base, serverAvailable: false }), /data-fold="sync"/);
    assert.match(ui.renderSettings({ ...base, serverAvailable: true }), /data-fold="sync"/);
    assert.match(closed, /<summary>/);
    const open = ui.renderSettings({ ...base, folds: new Set(['backup']) });
    assert.match(open, /data-fold="backup" open>/);
  });

  test('workout title: day name first, program name separate; renamed or unknown programs keep the full name', () => {
    const program = PROGRAM_TEMPLATES.find((p) => p.id === 'tpl-home-mwf');
    const w = { name: `${program.name}: ${program.days[0].name}`, programId: program.id };
    assert.deepEqual(ui.workoutTitle(w, PROGRAM_TEMPLATES), { title: program.days[0].name, program: program.name });
    assert.deepEqual(ui.workoutTitle({ ...w, name: 'Стара назва: День A' }, PROGRAM_TEMPLATES), { title: 'Стара назва: День A', program: '' });
    assert.deepEqual(ui.workoutTitle({ name: 'Тренування', programId: null }, PROGRAM_TEMPLATES), { title: 'Тренування', program: '' });
    assert.deepEqual(ui.workoutTitle(w, undefined), { title: w.name, program: '' });
  });
});

describe('Native mobile shell (iOS HIG / Material 3)', () => {
  const css = fs.readFileSync(path.join(PUBLIC, 'styles.css'), 'utf8');
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const rule = (selector) => {
    const m = css.match(new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`));
    assert.ok(m, `missing rule ${selector}`);
    return m[2];
  };

  test('safe areas, clean 4-tab bar, «Фарфор» / «Титан» palettes and local Cyrillic fonts', () => {
    assert.match(html, /viewport-fit=cover/);
    assert.match(css, /env\(safe-area-inset-top/);
    assert.match(css, /env\(safe-area-inset-bottom/);
    assert.match(rule('.tabbar'), /grid-template-columns: repeat\(4, 1fr\)/);
    // local fonts with Cyrillic (і, ї, є, ґ = U+0400-045F, U+0490-0491) and system fallbacks
    assert.match(rule(':root'), /--font: 'Fixel', -apple-system, BlinkMacSystemFont/);
    assert.match(rule(':root'), /--f-display: 'Fixel Display'/);
    for (const fam of ['fixel']) {
      for (const sub of ['cyrillic', 'latin']) {
        assert.match(css, new RegExp(`url\\(fonts/${fam}-${sub}\\.woff2\\)`));
        assert.ok(fs.existsSync(path.join(PUBLIC, 'fonts', `${fam}-${sub}.woff2`)), `${fam}-${sub}`);
      }
    }
    assert.match(css, /unicode-range: U\+0301, U\+0400-045F, U\+0490-0491/);
    // light «Фарфор» theme by default …
    assert.match(html, /<html lang="uk" data-theme="light">/);
    assert.match(rule(":root[data-theme='light']"), /--bg: #e9edf2/);
    assert.match(rule(":root[data-theme='light']"), /--text: #131a26/);
    assert.match(rule(":root[data-theme='light']"), /--accent: #1d3573/);
    assert.match(rule(":root[data-theme='light']"), /--accent-ink: #ffffff/);
    // … and the dark «Титан» theme via the switch
    assert.match(rule(':root'), /--bg: #1b1e23/);
    assert.match(rule(':root'), /--text: #eef0f3/);
    assert.match(rule(':root'), /--accent: #c9d6e8/);
    // content never slides under the tab bar
    assert.match(rule('main#views'), /calc\(84px \+ env\(safe-area-inset-bottom\)\)/);
    assert.match(rule('.card'), /border: 0; border-radius: var\(--radius\)/);
    const tabs = [...html.matchAll(/data-tab="[a-z]+" aria-selected="(true|false)">\s*<svg[^]*?<\/svg>([^<]+)</g)].map((m) => m[2].trim());
    assert.equal(tabs.length, 4);
    assert.deepEqual(tabs, ['Тренування', 'Вправи', 'Аналітика', 'Заміри']);
    for (const label of tabs) assert.doesNotMatch(label, /\s/, `tab label "${label}" is one word`);
  });

  test('bottom sheets have a grabber, 20px top radius and slide-up animation', () => {
    const sheet = rule('.modal-sheet');
    assert.match(sheet, /border-radius: 20px 20px 0 0/);
    assert.match(sheet, /animation: sheet-up/);
    assert.match(css, /@keyframes sheet-up \{ from \{ transform: translateY\(100%\); \}/);
    assert.match(css, /\.modal-sheet::before/);
  });

  test('set inputs are ≥48px tall with ≥16px text (no iOS zoom) and the check is round', () => {
    const input = rule('.sf-input');
    assert.match(input, /height: 48px/);
    assert.ok(Number(input.match(/font-size: (\d+)px/)[1]) >= 16);
    assert.ok(Number(rule('.input, select.input, textarea.input').match(/font-size: (\d+)px/)[1]) >= 16);
    assert.match(rule('.check-btn'), /border-radius: 50%/);
    for (const block of css.match(/@media \(max-width: 370px\) \{[^@]*\}/g) || []) {
      for (const m of block.matchAll(/\.sf-input \{ font-size: (\d+)px/g)) assert.ok(Number(m[1]) >= 16);
    }
  });
});

// =========================================== v1.4: light home dashboard

describe('Weekly plan, stability and home dashboard', async () => {
  const ui = await import('../public/js/ui.js');
  const program = PROGRAM_TEMPLATES.find((p) => p.id === 'tpl-upper-lower-db'); // Верх A, Низ A, Верх B, Низ B
  // 2026-11-30 is a Monday, 2026-12-01 (today) a Tuesday
  const today = '2026-12-01';
  const settings = (over = {}) => schema.sanitizeSettings({ schedule: [1, 3, 5], activeProgramId: program.id, ...over });

  test('settings: light theme by default, an explicitly chosen theme is kept; plan maps are validated', () => {
    assert.equal(schema.sanitizeSettings({}).theme, 'light');
    assert.equal(schema.sanitizeSettings({ theme: 'dark' }).theme, 'light', 'implicit theme follows the new light default');
    assert.equal(schema.sanitizeSettings({ theme: 'dark', themeChosen: true }).theme, 'dark', 'a dark theme the user picked is kept');
    assert.equal(schema.sanitizeSettings({ theme: 'dark', themeChosen: true }).theme, 'dark');
    const s = schema.sanitizeSettings({
      dayPlan: { 1: 'tpl-ul-l1', 9: 'x', 3: '<bad id>', __proto__: { 2: 'evil' } },
      planOverrides: { '2026-12-02': 'rest', '2026-12-03': 'tpl-ul-u2', '2026-13-40': 'rest', 'x': 'rest', '2026-12-04': '<b>' },
    });
    assert.deepEqual(s.dayPlan, { 1: 'tpl-ul-l1' });
    assert.deepEqual(s.planOverrides, { '2026-12-03': 'tpl-ul-u2', '2026-12-02': 'rest' });
    const many = {};
    for (let i = 0; i < 200; i += 1) many[calc.addDays('2026-01-01', i)] = 'rest';
    assert.equal(Object.keys(schema.sanitizeSettings({ planOverrides: many }).planOverrides).length, 120);
  });

  test('planForDate: rotation by weekday, permanent weekday plan and one-off overrides', () => {
    const base = settings();
    assert.equal(calc.planForDate('2026-11-30', base, program).day.name, 'Верх A'); // Mon → 1st day
    assert.equal(calc.planForDate('2026-12-02', base, program).day.name, 'Низ A'); // Wed → 2nd day
    assert.equal(calc.planForDate('2026-12-04', base, program).day.name, 'Верх B'); // Fri → 3rd day
    assert.equal(calc.planForDate('2026-12-01', base, program).train, false); // Tue → rest
    const weekly = settings({ dayPlan: { 3: 'tpl-ul-l2' } });
    assert.equal(calc.planForDate('2026-12-02', weekly, program).day.name, 'Низ B');
    const once = settings({ planOverrides: { '2026-12-01': 'tpl-ul-u2', '2026-12-02': 'rest' } });
    const tue = calc.planForDate('2026-12-01', once, program);
    assert.equal(tue.train, true);
    assert.equal(tue.day.name, 'Верх B');
    assert.equal(tue.source, 'override');
    assert.equal(calc.planForDate('2026-12-02', once, program).train, false);
    assert.equal(calc.planForDate('2026-12-09', once, program).day.name, 'Низ A', 'override applies to one date only');
  });

  test('weekStrip marks done, rest, planned and missed days; monthConsistency counts done / planned', () => {
    const workouts = [makeWorkout('2026-11-30', [])]; // Monday trained
    const strip = calc.weekStrip(workouts, settings(), program, today);
    assert.deepEqual(strip.map((d) => d.status), ['done', 'rest', 'planned', 'rest', 'planned', 'rest', 'rest']);
    assert.equal(strip[1].isToday, true);
    const missed = calc.weekStrip([], settings(), program, today);
    assert.equal(missed[0].status, 'missed');
    // December so far: Tue 1st is a rest day → nothing planned yet
    assert.deepEqual(calc.monthConsistency([], settings(), program, today), { done: 0, planned: 0, pct: null });
    const mid = '2026-12-12'; // planned: 2, 4, 7, 9, 11 → 5 days
    const done = ['2026-12-02', '2026-12-04', '2026-12-07', '2026-12-10'].map((d) => makeWorkout(d, []));
    assert.deepEqual(calc.monthConsistency(done, settings(), program, mid), { done: 3, planned: 5, pct: 60 });
    // a planned day that is still today does not count as missed until it is over
    const tueSchedule = settings({ schedule: [2] });
    assert.deepEqual(calc.monthConsistency([], tueSchedule, program, today), { done: 0, planned: 0, pct: null });
    assert.deepEqual(calc.monthConsistency([makeWorkout(today, [])], tueSchedule, program, today), { done: 1, planned: 1, pct: 100 });
  });

  test('nextPlannedDay skips today once trained', () => {
    const s = settings({ schedule: [2, 4] }); // Tue, Thu
    assert.equal(calc.nextPlannedDay([], s, program, today).key, today);
    assert.equal(calc.nextPlannedDay([makeWorkout(today, [])], s, program, today).key, '2026-12-03');
    assert.equal(calc.nextPlannedDay([], settings({ schedule: [] }), program, today), null);
  });

  const ctx = (over = {}) => ({
    settings: settings(), getEx: (id) => getBuiltinExercise(id), allExercises: EXERCISES, workouts: [makeWorkout('2026-11-30', [], { name: '<b>x</b>' })],
    measurements: [], programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map(), noteEdit: null, noteDraft: '', hold: null,
    draft: null, editing: null, prSet: new Set(), folds: new Set(), library: { sub: 'exercises', equip: 'all', group: 'all', query: '' }, builder: null,
    calendar: { year: 2026, month: 11, selected: null }, progress: { exerciseId: null, muscle: null, point: null }, picker: null, cx: null,
    phaseMode: 'auto', serverAvailable: false, lastExport: null, today, workoutScreen: 'home', analytics: 'overview', ...over,
  });
  const clean = (html) => {
    const structure = html.replace(/"[^"]*"/g, '""');
    assert.doesNotMatch(structure, /<[^>]*\sstyle=/);
    assert.doesNotMatch(structure, /<[^>]*\son[a-z]+=/);
  };

  test('home screen: title with date, settings button, schedule card, legend and next workout', () => {
    const html = ui.renderWorkout(ctx());
    clean(html);
    assert.match(html, /<p>Вівторок, 1 грудня<\/p>/);
    assert.match(html, /data-action="settings-open" aria-label="Налаштування"/);
    assert.match(html, /<b>0<i>тиж\.<\/i><\/b><span>без пропусків/);
    assert.equal((html.match(/data-action="day-plan"/g) || []).length, 7);
    assert.match(html, /class="hm-day rest today"/);
    for (const cls of ['done', 'rest', 'planned']) assert.match(html, new RegExp(`hm-day ${cls}`));
    assert.match(html, /aria-label="Середа, 2 грудня: Низ A, заплановано"/);
    assert.match(html, /<span>за місяць/);
    assert.match(html, /<p class="hm-when">Завтра<\/p><h1 class="hm-title">Низ A<\/h1>/);
    assert.match(html, /<dt>Підходи<\/dt><dd>21<\/dd>/);
    assert.match(html, /<dt>Хвилини<\/dt><dd>\d+<\/dd>/);
    assert.match(html, /<li class="on"><span>Ноги<\/span><b>\d+<\/b><\/li>/);
    assert.equal((html.match(/<svg class="body /g) || []).length, 2, 'front and back');
    assert.match(html, /fill="var\(--m3\)"/);
    assert.match(html, /data-action="start-day" data-program="tpl-upper-lower-db" data-day="tpl-ul-l1"/);
  });

  test('home screen shows the active workout with progress and «Продовжити»', () => {
    const s = (done) => ({ id: schema.uid(), type: 'N', weight: 10, reps: 10, completed: done, inputMode: 'single', dumbbellMode: 'pair' });
    const draft = makeWorkout(today, [{ uid: 'a', exerciseId: 'db-hammer', sets: [s(true), s(true), s(false)] }], { name: 'Верх A', finishedAt: null });
    const home = ui.renderWorkout(ctx({ draft }));
    assert.match(home, /Йде тренування/);
    assert.match(home, /<dt>Підходи<\/dt><dd>2<i>\/3<\/i><\/dd>/);
    assert.match(home, /data-action="open-active"/);
    assert.match(home, /hero-fill w65/);
    const active = ui.renderWorkout(ctx({ draft, workoutScreen: 'active' }));
    assert.match(active, /data-action="workout-home"/);
    assert.match(active, /data-action="set-done"/);
  });

  test('day-plan sheet offers every program day and rest, once or every week', () => {
    const html = ui.modalDayPlan(ctx(), { date: '2026-12-02', choice: 'tpl-ul-l1', scope: 'once' });
    clean(html);
    assert.match(html, /Середа, 2 грудня/);
    for (const d of program.days) assert.match(html, new RegExp(`data-value="${d.id}"`));
    assert.match(html, /data-value="rest"/);
    assert.match(html, /plan-opt selected" data-action="plan-choice" data-value="tpl-ul-l1"/);
    assert.match(html, /Лише цей день/);
    assert.match(html, /Кожну середу/);
    const overridden = ui.modalDayPlan(ctx({ settings: settings({ planOverrides: { '2026-12-02': 'rest' } }) }), { date: '2026-12-02', choice: 'rest', scope: 'once' });
    assert.match(overridden, /data-action="plan-reset"/);
  });

  test('Аналітика combines progress and calendar; Заміри holds measurements and the dark-theme switch', () => {
    const overview = ui.renderAnalytics(ctx());
    clean(overview);
    assert.match(overview, /<h1>Аналітика<\/h1>/);
    assert.match(overview, /Навантаження за 7 днів/);
    assert.match(ui.renderAnalytics(ctx({ analytics: 'calendar' })), /cal-day/);
    const profile = ui.renderProfile(ctx());
    clean(profile);
    assert.match(profile, /<h1>Заміри<\/h1>/);
    assert.match(profile, /Заміри тіла/);
    assert.match(profile, /data-action="settings-open"/);
    assert.doesNotMatch(profile, /data-change="theme-dark"/, 'the settings have their own screen');
    const set = ui.renderSettings(ctx());
    clean(set);
    assert.match(set, /<h1>Налаштування<\/h1>/);
    assert.match(set, /data-action="settings-back"/);
    assert.doesNotMatch(set, /data-change="theme-dark" checked/, 'light theme is on by default');
    assert.match(ui.renderSettings(ctx({ settings: settings({ theme: 'dark', themeChosen: true }) })), /data-change="theme-dark" checked/);
  });
});

describe('Program constructor draft (v1.4.2)', async () => {
  const storage = await import('../public/js/storage.js');
  test('unsaved program survives an app restart and is sanitised on load', () => {
    const mem = new Map();
    globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
    try {
      const b = { id: 'p-test', name: 'Моя <b>домашня</b>', description: '', days: [{ id: 'd1', name: 'День 1', exercises: [{ exerciseId: 'db-hammer', sets: 3, repsMin: 8, repsMax: 12 }, { exerciseId: 'bad id!', sets: 3 }] }] };
      assert.equal(storage.saveBuilderDraft(b), true);
      const back = storage.loadBuilderDraft();
      assert.equal(back.id, 'p-test');
      assert.equal(back.name, 'Моя <b>домашня</b>'); // stored as text, escaped when rendered
      assert.equal(back.days[0].exercises.length, 1);
      assert.equal('updatedAt' in back, false);
      storage.saveBuilderDraft(null);
      assert.equal(storage.loadBuilderDraft(), null);
      mem.set('fittrack.builder.v1', '{"__proto__":{"x":1},"id":"<bad>"}');
      assert.equal(storage.loadBuilderDraft(), null);
    } finally {
      delete globalThis.localStorage;
    }
  });
});

describe('Exercise library animations (v1.5)', async () => {
  const media = await import('../public/js/media.js');
  const ui = await import('../public/js/ui.js');
  test('mapping covers most exercises and only points at the pinned library files', () => {
    const ids = new Set(EXERCISES.map((e) => e.id));
    const keys = Object.keys(media.MEDIA);
    assert.ok(keys.length >= 100, `${keys.length} exercises have animations`);
    // every built-in exercise has a schematic Gym visual animation: one style, no photos
    for (const ex of EXERCISES) assert.equal(media.exerciseMedia(ex.id)?.kind, 'gif', `no animation for ${ex.id}`);
    assert.equal(media.PHOTO_PAIRS, undefined, 'no photo sources');
    assert.ok(!fs.existsSync(path.join(PUBLIC, 'media', 'fedb')), 'no bundled photos');
    for (const k of keys) assert.ok(ids.has(k), `unknown exercise ${k}`);
    for (const url of media.allMediaUrls()) {
      assert.match(url, /^https:\/\/raw\.githubusercontent\.com\/hasaneyldrm\/exercises-dataset\/[0-9a-f]{40}\/(videos\/\d{4}-[A-Za-z0-9]{7}\.gif|images\/\d{4}-[A-Za-z0-9]{7}\.jpg)$/);
    }
    assert.equal(media.exerciseMedia('cx-unknown'), null);
    assert.equal(media.exerciseMedia('__proto__'), null);
    assert.ok(media.exerciseMedia('db-hammer').gif.endsWith('.gif'));
  });

  test('technique view shows the animation with attribution and keeps our figure as offline fallback', () => {
    const c = { settings: schema.sanitizeSettings({}), favorites: new Set(), notes: new Map(), getEx: (id) => getEx(id), draft: null, phaseMode: 'auto' };
    const html = ui.modalTechnique(c, getEx('db-hammer'));
    assert.match(html, /<img class="ex-media" src="[^"]+\/videos\/0313-slDvUAU\.gif"/);
    assert.match(html, /data-media-fallback/);
    assert.match(html, /© Gym visual/);
    assert.match(html, /class="phase-box media-fallback" hidden/);
    assert.match(html, /Цільові мʼязи/);
    const squat = ui.modalTechnique(c, getEx('bw-squat'));
    assert.match(squat, /<img class="ex-media" src="[^"]+\/videos\/1685-QChZi3x\.gif"/);
    assert.doesNotMatch(squat, /free-exercise-db|media\/fedb/);
    const custom = schema.cleanCustomExercise({ id: 'cx-no-media', name: 'Своя', equipment: 'dumbbells', group: 'chest', primary: ['chestUpper'] });
    const noMedia = ui.modalTechnique({ ...c, getEx: () => null }, custom);
    assert.doesNotMatch(noMedia, /class="ex-media/);
    assert.match(noMedia, /class="phase-box"/);
  });

  test('CSP allows the media host for images and offline download only', async () => {
    const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
    assert.match(html, /img-src 'self' data: blob: https:\/\/raw\.githubusercontent\.com;/);
    // connect-src: the media host plus, once configured, exactly the Telegram-bot API origin (npm run set-api-url).
    const { BOT_API_URL } = await import('../public/js/config.js');
    const botOrigin = BOT_API_URL ? ` ${new URL(BOT_API_URL).origin}` : '';
    assert.ok(html.includes(`connect-src 'self' https://raw.githubusercontent.com${botOrigin};`), 'connect-src matches config.js');
    assert.ok(CSP.includes(`connect-src 'self' https://raw.githubusercontent.com${botOrigin};`), 'server.js CSP matches config.js');
    assert.match(html, /script-src 'self';/);
    const sw = fs.readFileSync(path.join(PUBLIC, 'sw.js'), 'utf8');
    assert.match(sw, /k !== MEDIA_CACHE/, 'saved animations survive app updates');
    assert.match(sw, /'\.\/js\/media\.js'/);
    assert.doesNotMatch(sw, /media\/fedb/, 'no bundled photos');
  });
});

describe('Height and BMI (v1.5.1)', async () => {
  const ui = await import('../public/js/ui.js');
  test('height is stored, pre-filled from the last record, and BMI is shown', () => {
    const m = schema.cleanMeasurement({ id: 'm1', date: '2026-12-01', height: 180, bodyweight: 70 });
    assert.equal(m.height, 180);
    assert.equal(schema.cleanMeasurement({ id: 'm2', date: '2026-12-01', height: 999 }).height, null);
    assert.deepEqual(ui.bmiInfo(180, 70), { bmi: 21.6, label: 'норма' });
    assert.equal(ui.bmiInfo(null, 70), null);
    assert.equal(ui.bmiInfo(180, 95).label, 'вище норми');
    const ctx = {
      settings: schema.sanitizeSettings({}), measurements: [schema.cleanMeasurement({ id: 'm3', date: '2026-12-02', bodyweight: 71 }), m],
      workouts: [], allExercises: EXERCISES, folds: new Set(), today: '2026-12-02', serverAvailable: false, lastExport: null,
    };
    const html = ui.renderProfile(ctx);
    assert.match(html, /Зріст, см<\/span><input class="input" type="number" inputmode="decimal" step="1" min="0" data-meas="height" value="180"/);
    assert.match(html, /Індекс маси тіла: <b>21,9<\/b>/);
    assert.match(html, /Зріст: 180 см/);
  });
});

// ============================================ v1.6: gym machines & cardio

describe('Gym machines and cardio (v1.6)', async () => {
  const ui = await import('../public/js/ui.js');
  const media = await import('../public/js/media.js');
  const { EQUIPMENT } = await import('../public/js/data.js');
  const machines = EXERCISES.filter((e) => e.equipment === 'machines');
  const cardio = EXERCISES.filter((e) => e.equipment === 'cardio');
  const exMap = new Map(EXERCISES.map((e) => [e.id, e]));
  const getEx = (id) => exMap.get(id) || null;

  test('machines and blocks grew by 40+ exercises, with every requested movement', () => {
    assert.ok(machines.length >= 57, `machines ${machines.length}`);
    const names = new Set(machines.map((e) => e.name));
    for (const n of ['Зведення рук у тренажері «Метелик» (Пек-Дек)', 'Жим від грудей сидячи в блочному тренажері', 'Жим у важільному тренажері Хаммер на верх грудей (похилий)',
      'Жим у машині Сміта на похилій лаві (30°)', 'Зведення рук у кросовері на рівні грудей', 'Тяга верхнього блока вузьким паралельним хватом (V-рукоять)',
      'Тяга верхнього блока зворотним хватом', 'Горизонтальна тяга нижнього блока до пояса', 'Тяга Т-грифа в тренажері з упором у груди', 'Підтягування в гравітроні',
      'Гіперекстензія в римському стільці', 'Жим ногами під кутом 45° (широка постановка)', 'Гакк-присідання в тренажері', 'Згинання ніг сидячи в тренажері',
      'Згинання однієї ноги стоячи в тренажері', 'Зведення ніг сидячи в тренажері', 'Розведення ніг сидячи в тренажері', 'Відведення ноги назад у тренажері на сідниці',
      'Підйом на носки стоячи в тренажері', 'Підйом на носки сидячи в тренажері', 'Жим у тренажері на плечі сидячи', 'Жим у машині Сміта сидячи', 'Махи в сторони в тренажері',
      'Тяга каната до обличчя (Face pull)', 'Згинання рук на біцепс у тренажері Скотта', '«Молотки» з канатом у нижньому блоці',
      'Розгинання рук на трицепс у верхньому блоці з канатом', 'Віджимання на брусах у гравітроні', 'Скручування на прес у верхньому блоці на колінах («Молитва»)',
      'Скручування в тренажері на прес сидячи', 'Підйом ніг в упорі на ліктях («Капітанський стілець»)']) {
      assert.ok(names.has(n), n);
    }
  });

  test('cardio is its own equipment tab with treadmill and running', () => {
    assert.equal(EQUIPMENT.cardio, 'Кардіо');
    assert.ok(cardio.length >= 8);
    for (const id of ['c-treadmill-run', 'c-treadmill-incline', 'c-run-outdoor', 'c-elliptical']) assert.equal(getEx(id).measure, 'cardio', id);
    for (const e of cardio) assert.ok(media.exerciseMedia(e.id), `media ${e.id}`);
    const lib = ui.renderLibrary({ allExercises: EXERCISES, favorites: new Set(), library: { sub: 'exercises', equip: 'cardio', group: 'all', query: '' }, builder: null, getEx });
    assert.match(lib, /data-value="cardio">Кардіо <span class="badge">\d+<\/span>/);
    assert.match(lib, /Бігова доріжка: рівний біг/);
    assert.doesNotMatch(lib, /Жим гантелей лежачи/);
  });

  test('cardio sets keep minutes and kilometres; no tonnage, legs get cardio load', () => {
    const set = schema.cleanWorkout({ id: 'w1', date: '2026-12-02', exercises: [{ exerciseId: 'c-treadmill-run', sets: [{ reps: 30, dist: 5.256, completed: true }] }] }).exercises[0].sets[0];
    assert.equal(set.reps, 30);
    assert.equal(set.dist, 5.26);
    assert.equal(schema.cleanWorkout({ id: 'w2', date: '2026-12-02', exercises: [{ exerciseId: 'db-hammer', sets: [{ reps: 10, weight: 12 }] }] }).exercises[0].sets[0].dist, undefined);
    const w = { id: 'w1', date: '2026-12-02', startedAt: null, finishedAt: null, exercises: [
      { exerciseId: 'c-treadmill-run', sets: [{ id: 's1', type: 'N', reps: 30, dist: 5, weight: 0, completed: true }] },
      { exerciseId: 'm-leg-ext', sets: [{ id: 's2', type: 'N', reps: 10, weight: 40, completed: true }] },
    ] };
    const st = calc.workoutStats(w, getEx);
    assert.equal(st.tonnage, 400);
    assert.equal(st.km, 5);
    assert.equal(st.cardioMin, 30);
    assert.equal(st.reps, 10);
    assert.equal(st.minutes, 30, 'cardio time counts in the workout time');
    const load = calc.muscleLoad([w], getEx, '2026-12-02', 7);
    assert.equal(load.quads.sets, 1 + 3, 'leg extension (1) + 30 min of running (3)');
    assert.equal(load.chest, undefined, 'cardio does not touch the upper body');
    assert.equal(calc.fmtPace(30, 5), '6:00 /км');
    assert.equal(calc.fmtPace(30, 0), '');
    assert.equal(calc.cardioSpeed(30, 5), 10);
    assert.equal(calc.fmtCardio({ reps: 25, dist: 4.5 }), '25 хв · 4,5 км');
  });

  test('a longer distance is a cardio record', () => {
    const mk = (id, date, dist) => ({ id, date, startedAt: `${date}T10:00:00.000Z`, exercises: [{ exerciseId: 'c-run-outdoor', sets: [{ id: `${id}s`, type: 'N', reps: 30, dist, weight: 0, completed: true }] }] });
    const prs = calc.detectPRs(mk('b', '2026-12-02', 6), [mk('a', '2026-12-01', 5)], getEx);
    assert.ok(prs.has('bs'));
  });

  test('workout card shows minutes, kilometres and pace for cardio', () => {
    const draft = { id: 'd', date: '2026-12-02', name: 'Т', startedAt: '2026-12-02T10:00:00.000Z', finishedAt: null, programId: null, dayId: null, notes: '', exercises: [
      { uid: 'k', exerciseId: 'c-treadmill-run', ss: null, sets: [{ id: 'kk', type: 'N', reps: 30, dist: 5, weight: 0, completed: false, inputMode: 'single', dumbbellMode: null }] }] };
    const ctx = {
      settings: schema.sanitizeSettings({}), getEx, allExercises: EXERCISES, workouts: [], measurements: [], programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map(),
      noteEdit: null, noteDraft: '', hold: null, draft, editing: null, prSet: new Set(), folds: new Set(), library: { sub: 'exercises', equip: 'all', group: 'all', query: '' },
      builder: null, picker: null, phaseMode: 'auto', serverAvailable: false, lastExport: null, today: '2026-12-02',
    };
    const html = ui.renderWorkout(ctx);
    assert.match(html, /data-input="row-reps"[^>]*value="30"[^>]*aria-label="Час, хвилин"/);
    assert.match(html, /data-input="row-dist"[^>]*value="5"[^>]*aria-label="Дистанція, км"/);
    assert.match(html, /data-action="cardio-timer"/);
    assert.match(html, /data-input="row-level"[^>]*aria-label="Нахил, %"/);
    assert.match(html, /6:00 \/км · 10 км\/год/);
    assert.match(html, /\+ Відрізок/);
    const menu = ui.modalExerciseMenu(ctx, 'k');
    assert.doesNotMatch(menu, /Розминка/);
    const editor = ui.renderSetEditor({ ...ctx, editing: { uid: 'k', setId: 'kk' } });
    assert.match(editor, /data-input="dist"/);
    assert.doesNotMatch(editor, /data-input="weight"/);
    assert.match(editor, /data-input="level"/);
  });

  test('more machines (65) and 12 cardio exercises, all with media and YouTube', () => {
    assert.ok(machines.length >= 65, `machines ${machines.length}`);
    assert.ok(cardio.length >= 12, `cardio ${cardio.length}`);
    for (const id of ['m-back-ext', 'm-pulldown-one', 'm-smith-split', 'm-pullthrough', 'm-smith-shrug', 'm-cable-kickback-tri', 'c-jog', 'c-sprint']) {
      const e = getEx(id);
      assert.ok(e, id);
      assert.ok(media.exerciseMedia(id), `media ${id}`);
      assert.ok(e.primary.length > 0, `muscles ${id}`);
    }
    for (const e of EXERCISES) assert.ok(media.exerciseMedia(e.id), `media ${e.id}`);
    const run = getEx('c-treadmill-run');
    assert.equal(run.isCardio, true);
    assert.equal(run.cardioExtra, 'incline');
    assert.equal(getEx('c-bike').cardioExtra, 'level');
    assert.equal(getEx('c-run-outdoor').cardioExtra, null);
    assert.equal(getEx('m-leg-ext').isCardio, false);
  });

  test('stopwatch seconds and incline/level are validated', () => {
    const clean = (s) => schema.cleanWorkout({ id: 'w', date: '2026-12-02', exercises: [{ exerciseId: 'c-treadmill-incline', sets: [s] }] }).exercises[0].sets[0];
    const ok = clean({ reps: 31, sec: 1865.4, dist: 4, level: 12.34, completed: true });
    assert.equal(ok.sec, 1865);
    assert.equal(ok.level, 12.3);
    const bad = clean({ reps: 31, sec: -5, level: 'abc' });
    assert.equal(bad.sec, undefined);
    assert.equal(bad.level, undefined);
    assert.equal(clean({ reps: 5, sec: 1e9, level: 999 }).sec, 86400);
    assert.equal(clean({ reps: 5, level: 999 }).level, 40);
    assert.equal(clean({ reps: 5, sec: 0, level: 0 }).sec, undefined, 'zero is omitted');
  });

  test('cardio fields survive a JSON backup round-trip', () => {
    const workout = { id: 'wb', date: '2026-12-02', startedAt: '2026-12-02T10:00:00.000Z', finishedAt: '2026-12-02T10:40:00.000Z', exercises: [
      { exerciseId: 'c-bike', sets: [{ id: 'a', type: 'N', reps: 25, sec: 1510, dist: 10.5, level: 8, completed: true }] }] };
    const backup = schema.buildBackup({ workouts: [workout] }, {});
    const restored = schema.sanitizeBackup(JSON.parse(JSON.stringify(backup)));
    assert.equal(restored.ok, true, restored.errors.join(', '));
    const set = restored.value.data.workouts[0].exercises[0].sets[0];
    assert.deepEqual([set.reps, set.sec, set.dist, set.level], [25, 1510, 10.5, 8]);
  });

  test('pace, speed, seconds and the 7-day cardio summary', () => {
    assert.equal(calc.cardioSeconds({ reps: 30 }), 1800);
    assert.equal(calc.cardioSeconds({ reps: 30, sec: 1805 }), 1805);
    assert.equal(calc.fmtPaceSpeed({ reps: 30, dist: 5 }), '6:00 /км · 10 км/год');
    assert.equal(calc.fmtPaceSpeed({ reps: 30 }), '');
    const ws = [
      { id: 'a', date: '2026-12-01', exercises: [{ exerciseId: 'c-run-outdoor', sets: [{ reps: 30, dist: 5, completed: true }] }] },
      { id: 'b', date: '2026-12-02', exercises: [{ exerciseId: 'c-bike', sets: [{ reps: 20, completed: true }] }, { exerciseId: 'm-leg-ext', sets: [{ reps: 10, weight: 40, completed: true }] }] },
      { id: 'c', date: '2026-11-01', exercises: [{ exerciseId: 'c-run-outdoor', sets: [{ reps: 60, dist: 10, completed: true }] }] },
    ];
    const sum = calc.cardioSummary(ws, getEx, '2026-12-02', 7);
    assert.deepEqual(sum, { minutes: 50, km: 5, sessions: 2 });
  });

  test('stopwatch time keeps the workout time and the analytics show a cardio card', () => {
    const w = { id: 'w', date: '2026-12-02', startedAt: '2026-12-02T10:00:00.000Z', finishedAt: '2026-12-02T10:10:00.000Z', exercises: [
      { exerciseId: 'c-elliptical', sets: [{ id: 'x', type: 'N', reps: 45, sec: 2700, completed: true }] }] };
    assert.equal(calc.workoutStats(w, getEx).minutes, 45, 'cardio longer than the timer is still counted');
    assert.equal(calc.workoutStats(w, getEx).tonnage, 0);
    const ctx = {
      settings: schema.sanitizeSettings({}), getEx, allExercises: EXERCISES, workouts: [w], measurements: [], programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map(),
      noteEdit: null, noteDraft: '', hold: null, draft: null, editing: null, prSet: new Set(), folds: new Set(), builder: null, picker: null, cx: null,
      library: { sub: 'exercises', equip: 'all', group: 'all', query: '' }, calendar: { year: 2026, month: 11, selected: null },
      progress: { exerciseId: null, muscle: null, point: null }, today: '2026-12-02', analytics: 'overview', workoutScreen: 'home',
      phaseMode: 'auto', serverAvailable: false, lastExport: null,
    };
    const html = ui.renderAnalytics(ctx);
    assert.match(html, /Кардіо за 7 днів: <b>45 хв<\/b>/);
    assert.match(html, /<h2>Кардіо<\/h2>/);
    assert.match(html, /Орбітрек/);
    assert.doesNotMatch(html.replace(/"[^"]*"/g, '""'), /<[^>]*\sstyle=/);
  });
});

describe('Robust start-up (v1.6.2)', () => {
  test('the app never sets hidden on an element it did not check', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');
    assert.doesNotMatch(src, /byId\([^)]*\)\.hidden\s*=/);
    assert.match(src, /SHELL_IDS/);
    assert.match(src, /repairShell/);
    const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
    for (const id of ['views', 'view-workout', 'view-library', 'view-progress', 'view-profile', 'set-editor', 'rest-timer', 'tabbar', 'modal', 'toast']) {
      assert.match(html, new RegExp(`id="${id}"`), id);
    }
  });
});

describe('Full gym set (v1.7)', async () => {
  const media = await import('../public/js/media.js');
  const anatomy = await import('../public/js/svg-anatomy.js');
  const { MUSCLES } = await import('../public/js/data.js');
  const exMap = new Map(EXERCISES.map((e) => [e.id, e]));
  const getEx = (id) => exMap.get(id) || null;
  const NEW = ['m-hammer-shoulder', 'm-hammer-pulldown', 'm-hammer-pulldown-one', 'm-smith-squat-glute', 'm-smith-lunge', 'm-smith-row',
    'm-hyper-glute', 'm-captain-knee', 'bb-bench-decline', 'bb-preacher', 'bb-preacher-ez', 'bw-pullup-wide', 'bw-pullup-neutral', 'bw-chinup',
    'bw-dip-chest', 'bw-dip-tri', 'bw-crunch-decline'];

  test('every machine from the gym list is in the catalogue', () => {
    const names = new Set(EXERCISES.map((e) => e.name));
    for (const n of ['Жим від грудей у важільному тренажері Хаммер (горизонтальний)', 'Жим на плечі сидячи у важільному тренажері (Shoulder Press Lever)',
      'Вертикальна тяга зверху у важільному тренажері Хаммер', 'Вертикальна тяга зверху у важільному тренажері Хаммер однією рукою',
      'Горизонтальна тяга сидячи у важільному тренажері (Iso-Lateral Row)', 'Присідання в машині Сміта з виводом ніг уперед (на сідниці)',
      'Випади на місці в машині Сміта', 'Болгарські спліт-присідання в машині Сміта', 'Тяга в машині Сміта в нахилі до пояса',
      'Присідання зі штангою на спині в силовій рамі', 'Гіперекстензія в римському стільці', 'Гіперекстензія 45° з округлою спиною (на сідниці й біцепс стегна)',
      'Скручування на похилій лаві для преса (ноги у валиках)', 'Підйом колін в упорі на ліктях («Капітанський стілець»)',
      'Віджимання на брусах з акцентом на груди', 'Віджимання на брусах з акцентом на трицепс', 'Підтягування широким хватом', 'Підтягування паралельним хватом',
      'Підтягування зворотним хватом', 'Згинання рук на біцепс на лаві Скотта зі штангою', 'Згинання рук на біцепс на лаві Скотта з EZ-грифом',
      'Жим штанги на лаві головою вниз (Decline Bench Press)', 'Жим штанги на похилій лаві', 'Розгинання рук на трицепс у верхньому блоці з прямою рукояттю',
      'Зведення рук у кросовері на рівні грудей']) assert.ok(names.has(n), n);
    assert.equal(new Set(EXERCISES.map((e) => e.id)).size, EXERCISES.length, 'unique ids');
  });

  test('new exercises: 4-step Ukrainian technique, valid muscles, alternatives, animation and body highlight', () => {
    for (const id of NEW) {
      const e = getEx(id);
      assert.ok(e, id);
      assert.equal(e.steps.length, 4, id);
      for (const st of e.steps) assert.doesNotMatch(st, /[a-zA-Z]{4,}/, `${id}: latin text in steps`);
      for (const m of [...e.primary, ...e.secondary]) assert.ok(MUSCLES[m], `${id}: ${m}`);
      for (const a of e.alternatives) assert.ok(getEx(a), `${id} alt ${a}`);
      assert.equal(media.exerciseMedia(id)?.kind, 'gif', `${id} media`);
      assert.match(anatomy.phaseSVG(e.anim, 0.5), /<svg class="phase"/);
      const fills = anatomy.exerciseFills(e);
      assert.ok(Object.keys(fills).length > 0, `${id} highlight`);
    }
  });

  test('gym split template: 3 days built from the new machines', () => {
    const p = PROGRAM_TEMPLATES.find((x) => x.id === 'tpl-gym-lever');
    assert.equal(p.name, 'Зал: Важільні тренажери та блоки (3 дні)');
    assert.deepEqual(p.days.map((d) => d.name), ['Груди / Плечі / Трицепс', 'Спина / Біцепс / Прес', 'Ноги / Сідниці / Кардіо']);
    const ids = p.days.flatMap((d) => d.exercises.map((x) => x.exerciseId));
    for (const id of ['m-hammer-press', 'm-hammer-shoulder', 'm-hammer-pulldown', 'm-hammer-row', 'm-hyper-glute', 'c-treadmill-incline']) assert.ok(ids.includes(id), id);
    assert.equal(getEx(p.days[2].exercises.at(-1).exerciseId).measure, 'cardio');
    assert.ok(schema.cleanProgram(p));
  });
});

describe('Forearms (v1.8)', async () => {
  const media = await import('../public/js/media.js');
  const anatomy = await import('../public/js/svg-anatomy.js');
  const { GROUPS, MUSCLES } = await import('../public/js/data.js');
  const fore = EXERCISES.filter((e) => e.group === 'forearms');
  const getEx = (id) => EXERCISES.find((e) => e.id === id) || null;

  test('a separate «Передпліччя» group with its own icon and 20+ exercises on all equipment', () => {
    assert.equal(GROUPS.forearms.name, 'Передпліччя');
    assert.match(anatomy.groupIcon('forearms'), /<svg/);
    assert.ok(fore.length >= 20, `forearms ${fore.length}`);
    for (const eq of ['dumbbells', 'barbell', 'machines', 'bodyweight']) assert.ok(fore.some((e) => e.equipment === eq), eq);
    assert.equal(getEx('db-wrist-curl').group, 'forearms', 'old wrist curl moved, id unchanged');
    assert.equal(new Set(EXERCISES.map((e) => e.id)).size, EXERCISES.length);
  });

  test('every forearm exercise: technique, muscles, alternatives, animation, highlight', () => {
    for (const e of fore) {
      assert.equal(e.steps.length, 4, e.id);
      assert.ok(e.primary.includes('forearms'), e.id);
      for (const m of [...e.primary, ...e.secondary]) assert.ok(MUSCLES[m], `${e.id}: ${m}`);
      for (const a of e.alternatives) assert.ok(getEx(a), `${e.id} alt ${a}`);
      assert.equal(media.exerciseMedia(e.id)?.kind, 'gif', `${e.id} media`);
      assert.ok(anatomy.exerciseFills(e).forearms, `${e.id} highlight`);
    }
    for (const id of ['bw-dead-hang', 'db-farmer-two', 'bb-plate-pinch']) assert.equal(getEx(id).measure, 'time', id);
  });

  test('custom exercises can use the new group and old backups stay valid', () => {
    const cx = schema.cleanCustomExercise({ id: 'custom-x', name: 'Мій хват', equipment: 'dumbbells', group: 'forearms', primary: ['forearms'] });
    assert.equal(cx && cx.group, 'forearms');
  });
});

// ================================================= v2.0.0: sleep & supplements

describe('Sleep, supplements and bot snapshot (v2.0.0)', async () => {
  const ui = await import('../public/js/ui.js');
  const storage = await import('../public/js/storage.js');
  const evil = '<img src=x onerror=alert(1)>"\'&';
  const supp = (over = {}) => schema.cleanSupplement({ id: 'sp-crea', name: 'Креатин', dose: '5 г', times: ['09:00'], days: [0, 1, 2, 3, 4, 5, 6], ...over });

  test('IndexedDB v3 adds three stores without touching the old ones (v4 in 2.1.0 adds only sync_queue)', () => {
    assert.equal(storage.DB_VERSION, 4);
    assert.ok(!schema.STORES.includes('sync_queue') && !schema.STORES.includes('meta'), 'bot queue and secrets never go into backups');
    for (const s of ['workouts', 'measurements', 'customExercises', 'programs', 'favorites', 'notes', 'supplements', 'supplementLogs', 'sleep']) assert.ok(schema.STORES.includes(s), s);
    assert.equal(schema.STORE_KEYS.sleep, 'id');
    assert.equal(schema.SCHEMA_VERSION, 1, 'backups stay readable by 1.x');
  });

  test('supplement validation: name required, times HH:MM sorted (max 4), days 0–6', () => {
    assert.equal(schema.cleanSupplement({ id: 'a', name: '  ' }), null);
    const s = schema.cleanSupplement({ id: 'a', name: 'Омега-3', times: ['21:00', '08:00', '25:00', 'x', '08:00', '12:00', '13:00', '14:00'], days: [1, 9, 1, -1, 3] });
    assert.deepEqual(s.times, ['08:00', '12:00', '13:00', '14:00']);
    assert.deepEqual(s.days, [1, 3]);
    assert.equal(s.active, true);
    const d = schema.cleanSupplement({ id: 'b', name: 'Вітамін D', times: [], days: [] });
    assert.deepEqual(d.times, ['09:00']);
    assert.deepEqual(d.days, [0, 1, 2, 3, 4, 5, 6]);
    assert.equal(schema.cleanSupplement({ id: 'c', name: 'x'.repeat(200) }).name.length, 60);
  });

  test('intake log id is deterministic and mismatching ids are rejected', () => {
    const l = schema.cleanSupplementLog({ date: '2026-12-14', supplementId: 'sp-crea', slot: 1 });
    assert.equal(l.id, '2026-12-14_sp-crea_1');
    assert.equal(schema.cleanSupplementLog({ id: 'other', date: '2026-12-14', supplementId: 'sp-crea', slot: 0 }), null);
    assert.equal(schema.cleanSupplementLog({ date: '2026-13-40', supplementId: 'sp-crea' }), null);
    assert.equal(schema.cleanSupplementLog({ date: '2026-12-14', supplementId: 'sp', slot: 9 }).slot, 0);
  });

  test('sleep: one record per wake-up date, duration across midnight, quality 1–5', () => {
    const n = schema.cleanSleep({ date: '2026-12-14', bedtime: '23:40', wakeTime: '07:10', quality: 4 });
    assert.equal(n.id, '2026-12-14');
    assert.equal(n.minutes, 450);
    assert.equal(schema.cleanSleep({ date: '2026-12-14', bedtime: '01:00', wakeTime: '09:30' }).minutes, 510);
    assert.equal(schema.cleanSleep({ date: '2026-12-14', bedtime: '23:00', wakeTime: '7:00' }), null);
    assert.equal(schema.cleanSleep({ id: '2026-12-13', date: '2026-12-14', bedtime: '23:00', wakeTime: '07:00' }), null);
    assert.equal(schema.cleanSleep({ date: '2026-12-14', bedtime: '23:00', wakeTime: '07:00', quality: 9 }).quality, null);
    assert.equal(calc.sleepMinutes('22:30', '06:00'), 450);
    assert.equal(calc.fmtDuration(450), '7 год 30 хв');
    assert.equal(calc.fmtDuration(480), '8 год');
  });

  test('backups: new stores round-trip; a 1.9.0 backup without them still imports', () => {
    const data = {
      supplements: [supp()],
      supplementLogs: [schema.cleanSupplementLog({ date: '2026-12-14', supplementId: 'sp-crea', slot: 0, updatedAt: '2026-12-14T09:01:00Z' })],
      sleep: [schema.cleanSleep({ date: '2026-12-14', bedtime: '23:00', wakeTime: '07:00', quality: 5 })],
    };
    const back = schema.sanitizeBackup(JSON.parse(JSON.stringify(schema.buildBackup(data, {}))));
    assert.equal(back.ok, true);
    assert.equal(back.value.data.supplements[0].name, 'Креатин');
    assert.equal(back.value.data.supplementLogs[0].id, '2026-12-14_sp-crea_0');
    assert.equal(back.value.data.sleep[0].minutes, 480);
    const old = schema.sanitizeBackup({ app: 'FitTrack', schemaVersion: 1, data: { workouts: [], measurements: [] } });
    assert.equal(old.ok, true);
    assert.deepEqual(old.value.data.sleep, []);
    const merged = schema.mergeData({ sleep: [data.sleep[0]] }, { sleep: [{ ...data.sleep[0], quality: 2, updatedAt: '2030-01-01T00:00:00Z' }] });
    assert.equal(merged.data.sleep.length, 1, 'same night is never duplicated');
    assert.equal(merged.data.sleep[0].quality, 2);
  });

  test('supplement checklist for a day, weekday filter and 7-day adherence', () => {
    const list = [supp(), supp({ id: 'sp-om', name: 'Омега-3', times: ['08:00', '20:00'] }), supp({ id: 'sp-wk', name: 'Цинк', days: [6] }), supp({ id: 'sp-off', name: 'Пауза', active: false })];
    const logs = [schema.cleanSupplementLog({ date: '2026-12-14', supplementId: 'sp-om', slot: 1 })];
    const day = calc.supplementDay(list, logs, '2026-12-14'); // Monday
    assert.deepEqual(day.items.map((i) => `${i.time} ${i.name}`), ['08:00 Омега-3', '09:00 Креатин', '20:00 Омега-3']);
    assert.equal(day.taken, 1);
    assert.equal(day.total, 3);
    assert.equal(calc.supplementDay(list, [], '2026-12-19').total, 4, 'Saturday adds zinc');
    const adh = calc.supplementAdherence(list, logs, '2026-12-14', 7);
    assert.equal(adh.taken, 1);
    assert.ok(adh.planned >= 21);
    // a supplement added today is not counted as missed on earlier days
    const fresh = [supp({ since: '2026-12-14' })];
    assert.deepEqual(calc.supplementAdherence(fresh, [schema.cleanSupplementLog({ date: '2026-12-14', supplementId: 'sp-crea', slot: 0 })], '2026-12-14', 7), { pct: 100, taken: 1, planned: 1 });
    assert.equal(calc.supplementDay(fresh, [], '2026-12-13').total, 0);
    assert.equal(schema.cleanSupplement({ id: 'z', name: 'Z', since: 'bad' }).since, null);
  });

  test('sleep summary over 7 days', () => {
    const sleep = [
      schema.cleanSleep({ date: '2026-12-14', bedtime: '23:00', wakeTime: '07:00', quality: 4 }),
      schema.cleanSleep({ date: '2026-12-12', bedtime: '00:30', wakeTime: '06:30', quality: 2 }),
      schema.cleanSleep({ date: '2026-12-01', bedtime: '22:00', wakeTime: '06:00' }),
    ];
    const s = calc.sleepSummary(sleep, '2026-12-14', 7);
    assert.equal(s.nights, 2);
    assert.equal(s.avgMinutes, 420);
    assert.equal(s.avgQuality, 3);
    assert.equal(s.series.length, 7);
    assert.equal(s.series[6].minutes, 480);
    assert.equal(s.series[5].minutes, null);
  });

  test('buildBotSnapshot: plan, week/month stats, PRs, supplements, sleep — and no secrets', () => {
    const program = PROGRAM_TEMPLATES.find((p) => p.id === 'tpl-gym-lever');
    const settings = schema.sanitizeSettings({ schedule: [1, 3, 5], activeProgramId: program.id, serverToken: 'top-secret' });
    const w1 = makeWorkout('2026-12-10', [{ uid: 'a', exerciseId: 'db-bench-flat', sets: [makeSet({ weight: 20, reps: 10 }), makeSet({ weight: 22, reps: 8 })] }]);
    const w2 = makeWorkout('2026-12-14', [{ uid: 'b', exerciseId: 'db-bench-flat', sets: [makeSet({ weight: 24, reps: 8 })] }]);
    const snap = calc.buildBotSnapshot({
      settings, workouts: [w1, w2], program, getEx, today: '2026-12-14', now: new Date('2026-12-14T10:00:00Z'),
      supplements: [supp()], supplementLogs: [], sleep: [schema.cleanSleep({ date: '2026-12-14', bedtime: '23:00', wakeTime: '07:00', quality: 4 })],
    });
    assert.equal(snap.schema, 2);
    assert.equal(snap.units, 'kg');
    assert.equal(snap.plan.upcoming.length, 8);
    assert.equal(snap.plan.upcoming[0].date, '2026-12-14');
    assert.equal(snap.plan.upcoming[0].done, true);
    assert.equal(snap.plan.upcoming[2].date, '2026-12-16');
    assert.equal(snap.plan.upcoming[2].train, true, 'Wednesday is a training day');
    assert.ok(snap.plan.upcoming[2].exercises.length > 0);
    assert.equal(snap.plan.upcoming[1].train, false, 'Tuesday is a rest day');
    assert.deepEqual(snap.supplements.plan, [{ id: 'sp-crea', name: 'Креатин', dose: '5 г', times: ['09:00'], days: [0, 1, 2, 3, 4, 5, 6], since: null }]);
    assert.equal(snap.sleep.lastDate, '2026-12-14');
    assert.equal(snap.plan.today.train, true);
    assert.equal(snap.plan.today.done, true);
    assert.ok(snap.plan.today.dayName);
    assert.ok(snap.plan.today.exercises.length > 0);
    assert.equal(snap.plan.week.length, 7);
    assert.equal(snap.workouts.week.workouts, 2);
    assert.ok(snap.workouts.week.tonnageKg > 0);
    assert.equal(snap.prs[0].weightKg, 24);
    assert.deepEqual({ ...snap.supplements, plan: undefined }, { today: [{ id: 'sp-crea', slot: 0, name: 'Креатин', dose: '5 г', time: '09:00', taken: false }], taken: 0, total: 1, plan: undefined });
    assert.equal(snap.sleep.avgMinutes, 480);
    assert.equal(snap.sleep.loggedToday, true);
    const json = JSON.stringify(snap);
    assert.doesNotMatch(json, /top-secret|serverToken/);
    assert.ok(json.length < 16000, 'compact enough for a sync request');
  });

  test('screens: Заміри subtabs, sleep form, supplements list, sheet and home «Сьогодні» card — escaped, no inline styles', () => {
    const exMap = new Map(EXERCISES.map((e) => [e.id, e]));
    const evilSupp = supp({ id: 'sp-evil', name: evil, dose: evil, notes: evil });
    const base = {
      settings: schema.sanitizeSettings({}), getEx: (id) => exMap.get(id) || null, allExercises: EXERCISES, workouts: [], measurements: [],
      programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map(), draft: null, editing: null, prSet: new Set(), folds: new Set(),
      library: { sub: 'exercises', equip: 'all', group: 'all', query: '' }, calendar: { year: 2026, month: 11, selected: null },
      progress: { exerciseId: null, muscle: null, point: null }, phaseMode: 'auto', serverAvailable: false, lastExport: null, today: '2026-12-14',
      supplements: [evilSupp], supplementLogs: [schema.cleanSupplementLog({ date: '2026-12-14', supplementId: 'sp-evil', slot: 0 })],
      sleep: [schema.cleanSleep({ date: '2026-12-14', bedtime: '23:10', wakeTime: '07:00', quality: 5, notes: evil })],
      sleepForm: { date: '2026-12-14', bedtime: '23:10', wakeTime: '07:00', quality: 5, notes: evil },
      suppForm: { id: null, name: evil, dose: evil, times: ['09:00', '21:00'], days: [1, 3], notes: evil, active: true },
    };
    const outs = {
      body: ui.renderProfile({ ...base, profileSub: 'body' }),
      sleep: ui.renderProfile({ ...base, profileSub: 'sleep' }),
      supps: ui.renderProfile({ ...base, profileSub: 'supps' }),
      sheet: ui.modalSupplement(base),
      home: ui.renderWorkout(base),
      emptyHome: ui.renderWorkout({ ...base, supplements: [], supplementLogs: [], sleep: [] }),
    };
    for (const [k, html] of Object.entries(outs)) {
      assert.ok(!html.includes(evil), `${k}: raw input leaked`);
      assert.doesNotMatch(html.replace(/"[^"]*"/g, '""'), /<[^>]*\s(style|on[a-z]+)=/, k);
    }
    assert.match(outs.body, /data-action="profile-sub" data-value="sleep"/);
    assert.match(outs.body, /Заміри тіла/);
    assert.match(outs.sleep, /Сон за 7 днів/);
    assert.match(outs.sleep, /7 год 50 хв/);
    assert.match(outs.sleep, /<svg class="chart sleep-chart"/);
    assert.match(outs.sleep, /data-action="sleep-q" data-value="5" aria-pressed="true"/);
    assert.match(outs.sleep, /Оновити запис/);
    assert.match(outs.supps, /<b class="supp-count">1\/1<\/b>/);
    assert.match(outs.supps, /class="supp-check done"/);
    assert.match(outs.supps, /data-action="supp-new"/);
    assert.match(outs.supps, /щодня/);
    assert.match(outs.sheet, /data-input="supp-time" data-idx="1" value="21:00"/);
    assert.match(outs.sheet, /data-action="supp-day" data-value="1" aria-pressed="true"/);
    assert.match(outs.home, /Сон: <b>7 год 50 хв<\/b>/);
    assert.match(outs.home, /Добавки 1\/1/);
    assert.match(outs.emptyHome, /data-action="profile-open" data-sub="supps"/);
    assert.equal(ui.APP_VERSION, JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version);
    assert.equal(ui.daysLabel([1, 2, 3, 4, 5]), 'у будні');
    assert.equal(ui.daysLabel([1, 3, 5]), 'Пн, Ср, Пт');
  });
});

describe('Detailed anatomy (v2.2.0)', async () => {
  const anatomy = await import('../public/js/svg-anatomy.js');
  const ui = await import('../public/js/ui.js');

  test('every tracked muscle is drawn, inside the canvas, with valid coordinates', () => {
    const drawn = new Set([...Object.keys(anatomy.BODY_VIEWS.front), ...Object.keys(anatomy.BODY_VIEWS.back)]);
    assert.deepEqual([...drawn].sort(), Object.keys(REGIONS).sort());
    for (const [view, parts] of Object.entries(anatomy.BODY_VIEWS)) {
      for (const [id, d] of Object.entries(parts)) {
        assert.doesNotMatch(d, /NaN|undefined|Infinity/, `${view} ${id}`);
        const nums = d.match(/-?\d+(\.\d+)?/g).map(Number);
        nums.forEach((n, i) => assert.ok(i % 2 ? n > 0 && n < 410 : n > 10 && n <= 100.5, `${view} ${id}: ${n}`));
      }
      assert.ok(anatomy.BODY_VIEWS[anatomy.muscleView(Object.keys(parts)[0])]);
    }
    for (const m of Object.keys(REGIONS)) assert.ok(anatomy.BODY_VIEWS[anatomy.muscleView(m)][m], m);
    assert.equal(anatomy.muscleView('triceps'), 'back');
    assert.equal(anatomy.muscleView('biceps'), 'front');
  });

  test('small icons reference the shared sprite: every reference exists and the markup stays light', () => {
    const ids = new Set([...anatomy.bodySprite().matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
    for (const e of EXERCISES) {
      const html = anatomy.exerciseThumb(e);
      const refs = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
      assert.ok(refs.length > 10 && refs.every((r) => ids.has(r)), e.id);
      assert.ok(html.length < 4300, `${e.id}: ${html.length}`);
    }
    const app = fs.readFileSync(path.join(PUBLIC, 'js/app.js'), 'utf8');
    assert.match(app, /insertAdjacentHTML\('beforeend', bodySprite\(\)\)/);
  });

  test('analytics: detailed map, selected muscle and the full list sorted by load', () => {
    const w = makeWorkout('2026-12-21', [{ uid: 'a', exerciseId: 'db-bench-flat', sets: [makeSet(), makeSet(), makeSet()] }]);
    const html = ui.renderAnalytics({
      settings: schema.sanitizeSettings({}), getEx, allExercises: EXERCISES, workouts: [w], measurements: [], programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map(),
      folds: new Set(['muscles']), calendar: { year: 2026, month: 11, selected: null }, progress: { exerciseId: null, muscle: 'chest-mid', point: null }, today: '2026-12-22', analytics: 'overview',
    });
    assert.match(html, /class="fibres"/);
    assert.match(html, /<path class="muscle selected"[^>]*data-muscle="chest-mid"/);
    assert.match(html, /data-fold="muscles" open/);
    const rows = [...html.matchAll(/class="mload[^"]*" data-action="muscle" data-muscle="([\w-]+)"[\s\S]*?<b>([\d,]+)<\/b>/g)].map((m) => [m[1], Number(m[2].replace(',', '.'))]);
    assert.equal(rows.length, Object.keys(REGIONS).length);
    assert.deepEqual(rows.map((r) => r[1]), rows.map((r) => r[1]).sort((a, b) => b - a));
    assert.equal(rows[0][1], 3);
    assert.doesNotMatch(html.replace(/"[^"]*"/g, '""'), /<[^>]*\sstyle=/);
  });
});

describe('Muscle parts: chest, biceps, triceps (v2.3.0)', async () => {
  const media = await import('../public/js/media.js');
  const anatomy = await import('../public/js/svg-anatomy.js');
  const ui = await import('../public/js/ui.js');
  const libCtx = (library) => ({ settings: schema.sanitizeSettings({}), getEx, allExercises: EXERCISES, workouts: [], programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map(), library: { sub: 'exercises', equip: 'dumbbells', group: 'all', part: null, query: '', ...library } });

  test('every part has dumbbell exercises; focus always belongs to a primary muscle', () => {
    for (const p of PART_IDS) {
      const list = EXERCISES.filter((e) => e.focus.includes(p));
      assert.ok(list.filter((e) => e.equipment === 'dumbbells').length >= 5, `${p}: ${list.length}`);
    }
    for (const e of EXERCISES) {
      for (const p of e.focus) {
        const family = Object.values(PARTS).filter((x) => x.group === PARTS[p].group).map((x) => x.muscle);
        assert.ok(e.primary.some((m) => family.includes(m)), `${e.id}: ${p}`);
        assert.ok(e.primary.includes(PARTS[p].muscle), `${e.id}: ${p} is not in a primary muscle`);
      }
      if (['chest', 'biceps', 'triceps'].includes(e.group)) assert.ok(e.focus.length, `${e.id} has no focus`);
    }
  });

  test('39 new exercises: technique, alternatives and a unique animation', () => {
    assert.equal(new Set(EXERCISES.map((e) => e.id)).size, EXERCISES.length);
    for (const g of ['chest', 'biceps', 'triceps']) {
      const list = EXERCISES.filter((e) => e.group === g);
      for (const e of list) {
        assert.equal(e.steps.length, 4, e.id);
        for (const a of e.alternatives) assert.ok(getEx(a), `${e.id} → ${a}`);
        assert.equal(media.exerciseMedia(e.id)?.kind, 'gif', e.id);
      }
    }
  });

  test('load by parts: the emphasised part gets full sets, the others half; totals for whole muscles are unchanged', () => {
    const w = makeWorkout('2026-12-21', [
      { uid: 'a', exerciseId: 'db-bench-30', sets: [makeSet(), makeSet()] },
      { uid: 'b', exerciseId: 'db-svend', sets: [makeSet(), makeSet()] },
      { uid: 'c', exerciseId: 'db-hammer', sets: [makeSet(), makeSet(), makeSet()] },
    ]);
    const r = calc.regionLoad([w], getEx, '2026-12-22', 7);
    assert.equal(r['chest-up'].sets, 2 + 1);
    assert.equal(r['chest-in'].sets, 2);
    assert.equal(r['chest-mid'].sets, 1);
    assert.equal(r['bi-brach'].sets, 3);
    assert.equal(r['bi-long'].sets, 1.5);
    assert.equal(r['tri-long'].sets, 1 + 1, 'secondary muscle: half a set for every part');
    assert.equal(calc.muscleLoad([w], getEx, '2026-12-22', 7).biceps.sets, 3);
    // a custom exercise knows only the whole muscle
    const cx = { id: 'cx', primary: ['biceps'], secondary: [] };
    assert.deepEqual(calc.exerciseShares(cx), { 'bi-long': 1, 'bi-short': 1, 'bi-brach': 1 });
  });

  test('drawing: emphasised part is bright, the rest of the muscle is pale', () => {
    const f = anatomy.exerciseFills(getEx('db-press-squeeze'));
    assert.equal(f['chest-in'], anatomy.PRIMARY_FILL);
    assert.equal(f['chest-mid'], anatomy.PARTIAL_FILL);
    assert.match(ui.modalTechnique(libCtx({}), getEx('db-press-squeeze')), /Акцент:<\/b> Внутрішня частина грудей/);
  });

  test('library: part chips only for chest, biceps and triceps; filter and search by part', () => {
    assert.doesNotMatch(ui.renderLibrary(libCtx({ group: 'back' })), /data-action="lib-part"/);
    const html = ui.renderLibrary(libCtx({ group: 'chest', part: 'chest-in' }));
    assert.equal([...html.matchAll(/data-action="lib-part"/g)].length, 5);
    const list = ui.filterExercises(libCtx({ group: 'chest', part: 'chest-in' }));
    assert.ok(list.length >= 6 && list.every((e) => e.focus.includes('chest-in')));
    assert.equal(ui.filterExercises(libCtx({ group: 'back', part: 'chest-in' })).length, ui.filterExercises(libCtx({ group: 'back' })).length, 'a stale part never hides other groups');
    assert.ok(ui.filterExercises(libCtx({ query: 'довга головка' })).length >= 10);
  });
});

describe('Progression (v2.4.0)', async () => {
  const ui = await import('../public/js/ui.js');
  const settings = schema.sanitizeSettings({});
  const bench = getEx('db-bench-flat');
  const T = { sets: 3, min: 6, max: 10 };
  const sets = (w, reps, over = {}) => reps.map((r) => makeSet({ weight: w, reps: r, dumbbellMode: 'pair', ...over }));
  const tip = (ex, t, prev, st = settings) => calc.progressionAdvice(ex, t, prev, st);

  test('double progression: reps first, then weight, then lighter when it was too heavy', () => {
    assert.deepEqual(tip(bench, T, null), { kind: 'first' });
    assert.equal(tip(bench, T, sets(20, [10, 9, 8])).kind, 'reps');
    const up = tip(bench, T, sets(20, [10, 10, 10]));
    assert.deepEqual([up.kind, up.next], ['up', 22.5]);
    assert.ok(up.reps >= T.min - 1);
    assert.equal(tip(bench, T, sets(20, [10, 10])).kind, 'reps', 'a missing set is not a finished goal');
    assert.deepEqual([tip(bench, T, sets(25, [5, 4, 4])).kind, tip(bench, T, sets(25, [5, 4, 4])).next], ['down', 22.5]);
    assert.equal(tip(bench, T, [makeSet({ type: 'W', weight: 10, reps: 12, dumbbellMode: 'pair' }), ...sets(20, [10, 10, 10])]).kind, 'up', 'warm-up is ignored');
  });

  test('a big plate step asks for more reps before the jump and never for more than 20', () => {
    const st = schema.sanitizeSettings({ dumbbellStepKg: 5 });
    assert.equal(st.dumbbellStepKg, 5);
    const more = tip(bench, T, sets(20, [10, 10, 10]), st);
    assert.deepEqual([more.kind, more.next, more.reps], ['more', 25, 14]);
    assert.equal(tip(bench, T, sets(20, [14, 14, 14]), st).kind, 'up');
    const lat = getEx('db-lateral-stand');
    const L = { sets: 3, min: 12, max: 15 };
    assert.equal(tip(lat, L, sets(5, [15, 15, 15]), st).reps, 20);
    assert.equal(tip(lat, L, sets(5, [20, 20, 20]), st).kind, 'up');
  });

  test('«sum of two» input mode, bodyweight, timed and cardio exercises', () => {
    const total = schema.sanitizeSettings({ dumbbellInputMode: 'total' });
    const up = tip(bench, T, sets(20, [10, 10, 10]), total);
    assert.deepEqual([up.weight, up.next], [40, 45], 'the step is counted for both dumbbells');
    assert.equal(tip(getEx('bw-pushup'), { sets: 3, min: 10, max: 15 }, sets(0, [15, 15, 15], { dumbbellMode: null })).kind, 'harder');
    assert.equal(tip(getEx('bw-plank'), { sets: 3, min: 30, max: 60 }, sets(0, [40, 40, 40], { dumbbellMode: null })).kind, 'reps');
    assert.equal(tip(getEx('c-jog'), { sets: 1, min: 20, max: 30 }, sets(0, [20])), null);
  });

  test('hints of last time match warm-ups with warm-ups', () => {
    const now = [{ type: 'W' }, { type: 'N' }, { type: 'N' }];
    const prev = [{ type: 'N', reps: 10 }, { type: 'N', reps: 9 }];
    assert.equal(calc.matchPrevSet(now, 0, prev), null);
    assert.equal(calc.matchPrevSet(now, 1, prev).reps, 10);
    assert.equal(calc.matchPrevSet(now, 2, prev).reps, 9);
    assert.equal(calc.matchPrevSet([{ type: 'N' }], 0, [{ type: 'W', reps: 12 }, { type: 'N', reps: 8 }]).reps, 8);
    assert.equal(calc.matchPrevSet(now, 1, null), null);
  });

  test('the goal is stored with the workout, validated, and old workouts are not touched', () => {
    const clean = (target) => schema.cleanWorkout(makeWorkout('2026-12-22', [{ uid: 'a', exerciseId: 'db-bench-flat', target, sets: [makeSet()] }])).exercises[0];
    assert.deepEqual(clean(T).target, T);
    for (const bad of [null, 'x', { sets: 3, min: 12, max: 8 }, { sets: 0, min: 1, max: 2 }, { sets: 3, min: 'a', max: 8 }]) assert.ok(!('target' in clean(bad)));
  });

  test('workout card shows the goal and the hint; the finish screen lists the next weights', () => {
    const past = makeWorkout('2026-12-19', [{ uid: 'p', exerciseId: 'db-bench-flat', target: T, sets: sets(20, [10, 10, 10]) }]);
    const draft = makeWorkout('2026-12-22', [{ uid: 'a', exerciseId: 'db-bench-flat', target: T, sets: sets(22.5, [6, 6, 6], { completed: false }) }], { finishedAt: null });
    const c = { settings, getEx, allExercises: EXERCISES, workouts: [past], measurements: [], programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map(), noteEdit: null, noteDraft: '', hold: null, draft, workoutScreen: 'active', editing: null, prSet: new Set(), folds: new Set(), today: '2026-12-22' };
    const html = ui.renderWorkout(c);
    assert.match(html, /class="ex-goal up"><b>Ціль: 3 × 6–10<\/b>/);
    assert.match(html, /Час додати вагу: <b>22,5 кг<\/b>/);
    assert.match(ui.modalFinish(c, past, []), /Наступного разу додайте вагу[\s\S]*22,5 кг/);
    assert.doesNotMatch(ui.renderWorkout({ ...c, draft: { ...draft, exercises: draft.exercises.map(({ target, ...e }) => e) } }), /ex-goal/);
  });

  test('«Моя програма» trains every main muscle enough each week and fits the session length', () => {
    const mine = PROGRAM_TEMPLATES.find((p) => p.id === 'tpl-home-mwf');
    const week = mine.days.map((day, i) => makeWorkout(['2026-12-14', '2026-12-16', '2026-12-18'][i], day.exercises.map((x) => ({ uid: schema.uid(), exerciseId: x.exerciseId, sets: Array.from({ length: x.sets }, () => makeSet()) }))));
    const load = calc.muscleLoad(week, getEx, '2026-12-18', 7);
    for (const m of ['chestUpper', 'chestLower', 'lats', 'deltSide', 'biceps', 'triceps']) assert.ok(load[m].sets >= 10, `${m}: ${load[m].sets}`);
    for (const m of ['quads', 'calves', 'abs', 'hamstrings']) assert.ok(load[m].sets >= 4, `${m}: ${load[m] && load[m].sets}`);
    assert.ok(mine.days.every((day) => day.exercises.reduce((n, x) => n + x.sets, 0) <= 27));
    const needs = mine.days.flatMap((day) => day.exercises.map((x) => getEx(x.exerciseId).equipment));
    assert.ok(needs.every((e) => e === 'dumbbells'), 'home equipment only');
  });
});

describe('Finished exercises collapse (v2.5.0)', async () => {
  const ui = await import('../public/js/ui.js');
  const entry = (uid, exerciseId, done, ss = null) => ({ uid, exerciseId, ss, sets: done.map((completed, i) => makeSet({ id: `${uid}${i}`, completed, reps: 10 - i, weight: 22.5, dumbbellMode: 'pair' })) });
  const ctx = (exercises, over = {}) => ({
    settings: schema.sanitizeSettings({}), getEx, allExercises: EXERCISES, workouts: [], measurements: [], programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map(), noteEdit: null, noteDraft: '',
    hold: null, draft: makeWorkout('2026-12-22', exercises, { finishedAt: null }), workoutScreen: 'active', editing: null, prSet: new Set(), folds: new Set(), openDone: new Set(), today: '2026-12-22', ...over,
  });

  test('next step: same exercise → superset partner → next exercise → skipped one → finished', () => {
    const ex = [entry('a', 'db-goblet', [true, false]), entry('b', 'db-hammer', [true, false], 's'), entry('c', 'db-kickback', [false, false], 's'), entry('d', 'db-calf-raise', [false])];
    assert.deepEqual(calc.nextStep(ex, 'a', 0), { uid: 'a', setId: 'a1' });
    assert.deepEqual(calc.nextStep(ex, 'b', 0), { uid: 'c', setId: 'c0' });
    for (const s of [...ex[1].sets, ...ex[2].sets]) s.completed = true;
    assert.deepEqual(calc.nextStep(ex, 'c', 1), { uid: 'd', setId: 'd0' });
    ex[3].sets[0].completed = true;
    assert.deepEqual(calc.nextStep(ex, 'd', 0), { uid: 'a', setId: 'a1' }, 'goes back to a skipped set');
    ex[0].sets[1].completed = true;
    assert.equal(calc.nextStep(ex, 'a', 1), null);
    assert.equal(calc.exerciseDone({ sets: [] }), false);
  });

  test('a finished exercise is one line with its result; it opens by tap; unfinished ones stay open', () => {
    const list = [entry('a', 'db-bench-flat', [true, true, true]), entry('b', 'db-goblet', [true, false])];
    const html = ui.renderWorkout(ctx(list));
    assert.equal((html.match(/ex-card ex-done/g) || []).length, 1);
    assert.match(html, /22,5 кг × 10, 9, 8/);
    assert.match(html, /data-action="ex-toggle" data-uid="a" aria-expanded="false"/);
    assert.doesNotMatch(html, /data-set="a0"/);
    assert.match(html, /data-set="b0"/);
    assert.match(html, /Виконано 1 з 2 вправ/);
    const open = ui.renderWorkout(ctx(list, { openDone: new Set(['a']) }));
    assert.match(open, /data-set="a0"/);
    assert.match(open, />Згорнути</);
  });

  test('the summary handles different weights, bodyweight, supersets and records', () => {
    const mixed = entry('a', 'db-bench-flat', [true, true]);
    mixed.sets[1].weight = 20;
    const push = { uid: 'p', exerciseId: 'bw-pushup', ss: null, sets: [makeSet({ weight: 0, reps: 20 }), makeSet({ weight: 0, reps: 18 })] };
    const html = ui.renderWorkout(ctx([mixed, push, entry('b', 'db-hammer', [true], 's'), entry('c', 'db-kickback', [true], 's')], { prSet: new Set(['a0']) }));
    assert.match(html, /22,5×10 · 20×9/);
    assert.match(html, /20, 18 повт\./);
    assert.match(html, /class="done-ss">A1</);
    assert.match(html, /ex-done ss ss-last/);
    assert.match(html, /pr-badge">Рекорд/);
    assert.doesNotMatch(html.replace(/"[^"]*"/g, '""'), /<[^>]*\sstyle=/);
  });
});

describe('Superset rest (v2.5.1)', async () => {
  const ui = await import('../public/js/ui.js');
  test('supersets have their own rest, 60 s by default; other exercises are unchanged', () => {
    const s = schema.sanitizeSettings({});
    assert.equal(s.restSuperset, 60);
    assert.equal(calc.restSeconds(getEx('db-hammer'), s, true), 60);
    assert.equal(calc.restSeconds(getEx('db-hammer'), s), 75);
    assert.equal(calc.restSeconds(getEx('db-bench-flat'), s), 120);
    assert.equal(calc.restSeconds(getEx('db-bench-flat'), s, true), 60);
  });
  test('the setting is validated, kept in backups and old settings get the default', () => {
    assert.equal(schema.sanitizeSettings({ restIsolation: 90 }).restSuperset, 60);
    assert.equal(schema.sanitizeSettings({ restSuperset: 45 }).restSuperset, 45);
    assert.equal(schema.sanitizeSettings({ restSuperset: 5 }).restSuperset, schema.sanitizeSettings({ restIsolation: 5 }).restIsolation === 15 ? 15 : 60);
    const html = ui.renderSettings({ settings: schema.sanitizeSettings({}), getEx, allExercises: EXERCISES, workouts: [], measurements: [], programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map(), folds: new Set(), today: '2026-12-22' });
    assert.match(html, /Суперсети \(після пари\)/);
    assert.match(html, /data-key="restSuperset" data-delta="-15"/);
  });
});

describe('Backup reminder (v2.6.0)', async () => {
  const ui = await import('../public/js/ui.js');
  const w = (date) => makeWorkout(date, [{ uid: 'a', exerciseId: 'db-goblet', sets: [makeSet()] }], { updatedAt: `${date}T17:00:00.000Z` });
  const today = '2026-12-22';

  test('appears two weeks after the last backup and only when there is something new', () => {
    const at = (local) => new Date(local).toISOString(); // noon where the phone is
    const list = [w('2026-12-01'), w('2026-12-10'), w('2026-12-20')];
    assert.deepEqual(calc.backupReminder(at('2026-12-05T12:00:00'), list, today), { days: 17, workouts: 2, never: false });
    assert.equal(calc.backupReminder(at('2026-12-09T12:00:00'), list, today), null, '13 days');
    assert.equal(calc.backupReminder(at('2026-12-08T12:00:00'), list, today).days, 14);
    assert.equal(calc.backupReminder(at('2026-12-02T12:00:00'), [w('2026-12-01')], today), null, 'everything is saved');
    assert.equal(calc.backupReminder(null, [], today), null);
  });

  test('never exported: counted from the first workout; snooze and deleted workouts', () => {
    assert.deepEqual(calc.backupReminder(null, [w('2026-12-01'), w('2026-12-20')], today), { days: 21, workouts: 2, never: true });
    assert.equal(calc.backupReminder(null, [w('2026-12-15')], today), null);
    assert.equal(calc.backupReminder(null, [w('2026-12-01')], today, '2026-12-25'), null);
    assert.ok(calc.backupReminder(null, [w('2026-12-01')], today, today), 'shown again on the snooze day');
    assert.equal(calc.backupReminder(null, [{ ...w('2026-12-01'), deletedAt: '2026-12-02T00:00:00.000Z' }], today), null);
    assert.ok(calc.backupReminder('garbage', [w('2026-12-01')], today).never);
  });

  test('home screen card: text and buttons; hidden when not needed', () => {
    const c = (over) => ({ settings: schema.sanitizeSettings({}), getEx, allExercises: EXERCISES, workouts: [w('2026-12-01'), w('2026-12-20')], measurements: [], programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map(), draft: null, folds: new Set(), today, lastExport: '2026-12-01T10:00:00.000Z', backupSnooze: null, ...over });
    const html = ui.renderWorkout(c());
    assert.match(html, /Остання копія — 21 день тому\. Не збережено: 2 тренування/);
    assert.match(html, /data-action="export">Зберегти копію/);
    assert.match(html, /data-action="backup-later"/);
    assert.match(ui.renderWorkout(c({ lastExport: null })), /Резервної копії ще не було/);
    assert.doesNotMatch(ui.renderWorkout(c({ lastExport: '2026-12-21T10:00:00.000Z' })), /backup-card/);
  });
});

describe('Set rating, short workout, progress photos (v2.8.0)', async () => {
  const ui = await import('../public/js/ui.js');
  const photos = await import('../public/js/photos.js');
  const settings = schema.sanitizeSettings({ dumbbellStepKg: 2.5 });
  const bench = getEx('db-bench-flat');
  const target = { sets: 3, min: 6, max: 10 };
  const sets = (reps, efforts = [], weight = 20) => reps.map((r, i) => makeSet({ reps: r, weight, completed: true, dumbbellMode: 'pair', inputMode: 'single', ...(efforts[i] ? { effort: efforts[i] } : {}) }));
  const advice = (reps, efforts) => calc.progressionAdvice(bench, target, sets(reps, efforts), settings);
  const base = (over = {}) => ({ settings: schema.sanitizeSettings({ activeProgramId: 'tpl-home-mwf' }), getEx, allExercises: EXERCISES, workouts: [], measurements: [], programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map(), draft: null, prSet: new Set(), folds: new Set(), today: '2026-12-22', ...over });

  test('the rating is stored only when valid; old sets are unchanged', () => {
    const w = (effort) => schema.cleanWorkout({ id: 'w', date: '2026-12-22', exercises: [{ uid: 'a', exerciseId: 'db-bench-flat', sets: [{ id: 's', reps: 8, weight: 20, effort }] }] }).exercises[0].sets[0];
    assert.equal(w(3).effort, 3);
    for (const bad of [0, 4, '2', null, undefined]) assert.equal('effort' in w(bad), false);
    assert.equal(schema.sanitizeSettings({}).askEffort, true);
    assert.equal(schema.sanitizeSettings({ askEffort: false }).askEffort, false);
  });

  test('without ratings the advice is the same as before', () => {
    assert.deepEqual(advice([10, 10, 10]), { kind: 'up', weight: 20, next: 22.5, reps: 5 });
    assert.deepEqual(advice([10, 9, 8]), { kind: 'reps', weight: 20, reps: null });
    assert.equal(advice([5, 5, 4]).kind, 'down');
  });

  test('easy sets bring the heavier weight sooner, sets to failure hold it back', () => {
    assert.equal(advice([8, 8, 8], [1, 1, 1]).kind, 'up', 'top not reached yet, but three reps were left');
    assert.equal(advice([7, 7, 7], [1, 1, 1]).kind, 'reps');
    const hold = advice([10, 10, 10], [3, 3, 3]);
    assert.equal(hold.kind, 'hold');
    assert.equal(hold.reps, 11);
    assert.equal(advice([11, 11, 11], [3, 3, 3]).kind, 'up', 'never stuck: one more rep is enough');
    assert.equal(advice([10, 10, 10], [2, 2, 3]).kind, 'up', 'a hard last set is normal');
    assert.equal(advice([10, 10, 10], [3]).kind, 'up', 'one rating of three says nothing');
    assert.notEqual(advice([5, 5, 5], [1, 1, 1]).kind, 'down');
    assert.ok(advice([10, 10, 10], [1, 1, 1]).reps > advice([10, 10, 10], [2, 2, 2]).reps);
  });

  test('screens: question bar, mark in the row, texts', () => {
    const we = { uid: 'a', exerciseId: 'db-bench-flat', ss: null, target, sets: sets([10, 10, 10], [3, 3, 3]) };
    const draft = { id: 'd', date: '2026-12-22', name: 'x', startedAt: '2026-12-22T10:00:00.000Z', exercises: [{ ...we, sets: [{ ...we.sets[0] }, makeSet({ completed: false })] }] };
    const past = makeWorkout('2026-12-20', [we]);
    const c = base({ draft, workoutScreen: 'active', workouts: [past] });
    const html = ui.renderWorkout(c);
    assert.match(html, /set-effort e3">важко/);
    assert.match(html, /Усі повтори є, але на межі/);
    const bar = ui.renderEffortBar(c, { uid: 'a', setId: draft.exercises[0].sets[0].id });
    assert.equal((bar.match(/data-action="set-effort"/g) || []).length, 3);
    assert.equal(ui.renderEffortBar(c, { uid: 'a', setId: 'gone' }), '');
  });

  test('short workout: every template fits, the first exercise stays complete, supersets stay together', () => {
    for (const p of PROGRAM_TEMPLATES) {
      for (const day of p.days) {
        for (const min of ui.SHORT_MINUTES) {
          const r = calc.shortenDay(day.exercises, min, getEx, settings);
          assert.ok(r.minutes <= min * 1.06, `${p.id} ${day.name} ${min} → ${r.minutes}`);
          assert.ok(r.minutes >= Math.min(min, r.full) * 0.8, `${p.id} ${day.name} ${min} → ${r.minutes}: too short`);
          assert.equal(r.list[0].exerciseId, day.exercises[0].exerciseId);
          assert.equal(r.list.length + r.removed.length, day.exercises.length);
          for (const x of r.list) assert.ok(x.sets >= 2 || x.sets === day.exercises.find((y) => y.exerciseId === x.exerciseId).sets);
          const tags = (list) => list.reduce((m, x) => (x.ss ? m.set(x.ss, (m.get(x.ss) || 0) + 1) : m), new Map());
          for (const [tag, n] of tags(r.list)) assert.equal(n, tags(day.exercises).get(tag), 'whole superset or nothing');
        }
      }
    }
    const day = PROGRAM_TEMPLATES.find((p) => p.id === 'tpl-home-mwf').days[0];
    const before = JSON.stringify(day);
    calc.shortenDay(day.exercises, 30, getEx, settings);
    assert.equal(JSON.stringify(day), before, 'the program itself is not changed');
    assert.deepEqual(calc.shortenDay(day.exercises, 90, getEx, settings).removed, []);
    assert.match(ui.renderWorkout(base()), /data-action="short-open"/);
    const sheet = ui.modalShort(base(), { programId: 'tpl-home-mwf', dayId: day.id, minutes: 30 });
    assert.match(sheet, /Цього разу без:/);
    assert.match(sheet, /data-action="short-start"[^>]*data-minutes="30"/);
  });

  test('photos: before/after pair, order, sizes, never in backups', () => {
    const p = (id, date, pose = 'front') => ({ id, date, pose, w: 3, h: 4, url: `blob:${id}` });
    const list = [p('b', '2026-12-01'), p('c', '2026-12-22'), p('a', '2026-11-01'), p('s', '2026-12-22', 'side')];
    assert.deepEqual(photos.sortPhotos(list).map((x) => x.id), ['c', 's', 'b', 'a']);
    let pair = photos.comparePair(list, 'front');
    assert.deepEqual([pair.before.id, pair.after.id], ['a', 'c']);
    pair = photos.comparePair(list, 'front', 'b', 'c');
    assert.equal(pair.before.id, 'b');
    assert.equal(photos.comparePair(list, 'side').after, null);
    assert.equal(photos.comparePair(list, 'back').before, null);
    assert.deepEqual(photos.fitSize(3000, 4000), { w: 1050, h: 1400 });
    assert.deepEqual(photos.fitSize(300, 400), { w: 300, h: 400 });
    assert.equal(schema.STORES.includes('photos'), false);
    const html = ui.renderPhotos(base({ photos: { list: photos.sortPhotos(list), pose: 'front' }, measurements: [{ date: '2026-12-20', bodyweight: 72 }] }));
    assert.match(html, /51 день різниці/);
    assert.match(html, /72 кг/);
    assert.match(html, /Наступне фото — через 21 день/);
    assert.match(ui.renderPhotos(base({ photos: { list: [] } })), /лише на цьому пристрої/);
  });
});

describe('«Фарфор» and «Титан» design (v2.9.0)', async () => {
  const ui = await import('../public/js/ui.js');
  const css = fs.readFileSync(path.join(PUBLIC, 'styles.css'), 'utf8');
  const tokens = (selector) => {
    const block = css.slice(css.indexOf(`\n${selector} {`)).split('\n}')[0];
    return Object.fromEntries([...block.matchAll(/--([a-z0-9-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
  };
  const lum = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

  test('text is readable in both themes (WCAG AA)', () => {
    for (const sel of [':root', ":root[data-theme='light']"]) {
      const t = tokens(sel);
      for (const bg of ['bg', 'card', 'card-2', 'row', 'inset', 'slab']) {
        assert.ok(contrast(t.text, t[bg]) >= 7, `${sel} text on ${bg}`);
        assert.ok(contrast(t.muted, t[bg]) >= 4.5, `${sel} muted on ${bg}: ${contrast(t.muted, t[bg]).toFixed(2)}`);
      }
      assert.ok(contrast(t['accent-ink'], t.accent) >= 4.5, `${sel} accent button`);
      assert.ok(contrast(t['accent-text'], t.card) >= 4.5, `${sel} accent text`);
      for (const [a, b] of [['m1', 'm2'], ['m2', 'm3']]) assert.ok(contrast(t[a], t[b]) >= 1.4, `${sel} ${a}/${b} differ`);
    }
  });

  test('hero title: day letter apart, long names get a smaller size, free workout without a program', () => {
    assert.deepEqual(ui.heroTitle('День B: акцент плечі'), { lead: 'день B', title: 'Плечі' });
    assert.deepEqual(ui.heroTitle('Груди / Плечі / Трицепс'), { lead: '', title: 'Груди / Плечі / Трицепс' });
    assert.deepEqual(ui.heroTitle('Ранок: '), { lead: '', title: 'Ранок' });
    const base = { getEx, allExercises: EXERCISES, workouts: [], measurements: [], favorites: new Set(), notes: new Map(), draft: null, prSet: new Set(), folds: new Set(), today: '2026-12-22' };
    const html = ui.renderWorkout({ ...base, settings: schema.sanitizeSettings({ activeProgramId: 'tpl-gym-lever' }), programs: PROGRAM_TEMPLATES });
    assert.match(html, /hm-title long/);
    const home = (activeProgramId, today) => ui.renderWorkout({ ...base, today, settings: schema.sanitizeSettings({ activeProgramId }), programs: PROGRAM_TEMPLATES });
    const backDay = home('tpl-home-mwf', '2026-12-25'); // Friday: «День C: акцент спина й руки»
    assert.match(backDay, /<li class="on"><span>Спина<\/span>/);
    assert.match(backDay, /class="body body-front side"/, 'a back day shows the back');
    assert.match(home('tpl-home-mwf', '2026-12-21'), /class="body body-back side"/, 'a chest day shows the front');
    const own = { id: 'p', name: 'Порожня', days: [{ id: 'd', name: 'День', exercises: [] }] };
    for (const programs of [[own], []]) {
      const free = ui.renderWorkout({ ...base, settings: schema.sanitizeSettings({ activeProgramId: 'p' }), programs });
      assert.match(free, /Вільне тренування/);
      assert.match(free, /data-action="start-empty"/);
      assert.doesNotMatch(free, /NaN|Infinity|undefined/);
    }
  });
});

describe('Correcting past workouts, month summary (v2.10.0)', async () => {
  const ui = await import('../public/js/ui.js');
  const storage = await import('../public/js/storage.js');
  const sq = (weight, reps = 10, over = {}) => makeSet({ weight, reps, ...over });
  const wk = (date, ...sets) => makeWorkout(date, [{ uid: 'a', exerciseId: 'db-goblet', sets }], { id: `w-${date}` });
  const base = (over = {}) => ({ settings: schema.sanitizeSettings({}), getEx, allExercises: EXERCISES, workouts: [], measurements: [], programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map(), draft: null, prSet: new Set(), folds: new Set(), today: '2026-12-23', progress: {}, ...over });
  const asEdit = (w, minutes = 60) => ({ ...structuredClone(w), finishedAt: null, edit: { minutes } });

  test('a typo is corrected in place: same record, records are recalculated', () => {
    const list = [wk('2026-12-01', sq(15)), wk('2026-12-08', sq(50)), wk('2026-12-15', sq(17.5))];
    assert.equal(calc.detectPRs(list[2], list, getEx).size, 0, 'the typo hides the real record');
    const d = asEdit(list[1]);
    d.exercises[0].sets[0].weight = 15;
    const fixed = calc.correctedWorkout(d, list[1], getEx);
    assert.equal(fixed.id, list[1].id);
    assert.equal('edit' in fixed, false);
    assert.deepEqual([fixed.startedAt, fixed.finishedAt], [list[1].startedAt, list[1].finishedAt]);
    const now = [list[0], fixed, list[2]];
    assert.equal(calc.detectPRs(list[2], now, getEx).size, 1);
    assert.equal(calc.personalRecords(now, getEx)[0].weight, 17.5);
    assert.ok(schema.cleanWorkout(fixed));
  });

  test('new date and length move the times; unticked sets and empty exercises are dropped', () => {
    const w = wk('2026-12-08', sq(20), sq(20));
    const d = { ...asEdit(w, 45), date: '2026-12-05' };
    d.exercises[0].sets[1].completed = false;
    d.exercises.push({ uid: 'b', exerciseId: 'db-hammer', sets: [sq(10, 10, { completed: false })] });
    const r = calc.correctedWorkout(d, w, getEx);
    assert.equal(calc.dateKey(new Date(r.startedAt)), '2026-12-05');
    assert.equal(new Date(r.startedAt).getHours(), new Date(w.startedAt).getHours());
    assert.equal(calc.workoutStats(r, getEx).minutes, 45);
    assert.equal(r.exercises.length, 1);
    assert.equal(r.exercises[0].sets.length, 1);
    const noTimes = calc.correctedWorkout(asEdit({ ...w, startedAt: null }, 30), { ...w, startedAt: null }, getEx);
    assert.ok(noTimes.startedAt && noTimes.finishedAt);
  });

  test('an unfinished correction is restored after a restart as a correction, not as a new workout', () => {
    const mem = new Map();
    const old = globalThis.localStorage;
    globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
    try {
      storage.saveDraft(asEdit(wk('2026-12-08', sq(20)), 50));
      assert.deepEqual(storage.loadDraft().edit, { minutes: 50 });
      storage.saveDraft({ ...wk('2026-12-08', sq(20)), finishedAt: null });
      assert.equal('edit' in storage.loadDraft(), false);
    } finally { globalThis.localStorage = old; }
  });

  test('correction screen: earlier workout as «last time», no finish button, no advice', () => {
    const list = [wk('2026-12-15', sq(99)), wk('2026-12-08', sq(20)), wk('2026-12-01', sq(15))];
    const draft = asEdit(list[1]);
    draft.exercises[0].target = { sets: 3, min: 8, max: 10 };
    const html = ui.renderWorkout(base({ workouts: list, draft, workoutScreen: 'active', openDone: new Set(['a']) }));
    assert.match(html, /15×10/);
    assert.doesNotMatch(html, /99×10|ex-goal|finish-workout|discard-workout/);
    assert.match(html, /data-change="edit-date" value="2026-12-08"/);
    assert.match(html, /data-action="edit-save"/);
    assert.match(ui.renderWorkoutDetail(base({ workouts: list }), list[1]), /data-action="edit-workout" data-id="w-2026-12-08"/);
    assert.match(ui.renderWorkout(base({ workouts: list, draft, workoutScreen: 'home' })), /Незбережене виправлення/);
  });

  test('month summary: same days of the month before, records, growth, standstill', () => {
    const list = [
      wk('2026-11-03', sq(20)), wk('2026-11-28', sq(20)),
      wk('2026-12-02', sq(20)), wk('2026-12-09', sq(22)), wk('2026-12-16', sq(25), sq(10, 10, { type: 'W' })),
      { ...wk('2026-12-20', sq(90)), deletedAt: '2026-12-21T00:00:00.000Z' },
    ];
    const s = calc.monthSummary(list, getEx, '2026-12', '2026-12-23');
    assert.deepEqual([s.workouts, s.sets, s.running], [3, 3, true]);
    assert.equal(s.prev.workouts, 1, 'only 1–23 November');
    assert.equal(s.prevFull.workouts, 2);
    assert.deepEqual(s.records, ['db-goblet']);
    assert.deepEqual(s.up.map((x) => [x.exerciseId, x.pct]), [['db-goblet', 25]]);
    assert.deepEqual(s.groups, [{ group: getEx('db-goblet').group, sets: 3 }]);
    const still = [wk('2026-11-03', sq(20)), wk('2026-12-02', sq(20)), wk('2026-12-09', sq(20))];
    assert.deepEqual(calc.monthSummary(still, getEx, '2026-12', '2026-12-23').flat, [], 'two sessions are not a standstill');
    still.push(wk('2026-12-16', sq(20)));
    assert.equal(calc.monthSummary(still, getEx, '2026-12', '2026-12-23').flat.length, 1);
    assert.equal(calc.addMonths('2026-01', -1), '2025-12');
    assert.equal(calc.addMonths('2026-12', 1), '2027-01');
  });

  test('month screens: navigation limits, empty month, card on the first days', () => {
    const list = [wk('2026-10-05', sq(20)), wk('2026-12-02', sq(20)), wk('2026-12-09', sq(22))];
    const show = (month, over = {}) => ui.renderMonth(base({ workouts: list, progress: { month }, ...over }));
    assert.match(show(null), /Грудень 2026/);
    assert.match(show(null), /data-month="2027-01"[^>]*disabled/);
    assert.match(show('2026-11'), /тренувань не було/);
    assert.match(show('2020-01'), /Жовтень 2026/);
    assert.match(show(null, { measurements: [{ date: '2026-12-20', bodyweight: 72 }, { date: '2026-11-20', bodyweight: 71.2 }] }), /72 кг<\/b>, \+0,8 кг/);
    assert.equal(ui.renderMonth(base()), '');
    assert.doesNotMatch(show(null), /NaN|undefined|Infinity/);
    assert.match(ui.renderWorkout(base({ workouts: list, today: '2027-01-02' })), /Підсумки грудня/);
    assert.doesNotMatch(ui.renderWorkout(base({ workouts: list, today: '2027-01-04' })), /Підсумки грудня/);
  });
});

describe('Workout picture (v2.11.0)', async () => {
  const ui = await import('../public/js/ui.js');
  const share = await import('../public/js/share.js');
  const anatomy = await import('../public/js/svg-anatomy.js');
  const wk = (date, list) => makeWorkout(date, list.map(([exerciseId, ...sets], i) => ({ uid: `u${i}`, exerciseId, sets })));
  const data = (w, workouts, name = 'День C: акцент спина й руки') => share.cardData(w, { workouts, getEx, units: 'kg', head: ui.heroTitle(name), date: '21 грудня 2026' });

  test('data: side of the body, groups, metrics, records', () => {
    const before = wk('2026-12-14', [['db-row-one', makeSet({ weight: 20 })], ['db-hammer', makeSet({ weight: 10 })]]);
    const w = wk('2026-12-21', [['db-row-one', makeSet({ weight: 25 }), makeSet({ weight: 25 }), makeSet({ type: 'W' })], ['db-hammer', makeSet({ weight: 10 })]]);
    const d = data(w, [before, w]);
    assert.equal(d.view, 'back');
    assert.deepEqual([d.lead, d.title], ['день C', 'Спина й руки']);
    assert.deepEqual(d.groups[0], ['Спина', 2], 'warm-ups are not counted');
    assert.deepEqual(d.metrics.map((m) => m[1]), ['тоннаж', 'підходи', 'хвилин']);
    assert.deepEqual(d.records.map((r) => r.value), ['25 кг × 10']);
    assert.equal(Object.values(d.level).includes(2), true);
  });

  test('data: nothing to show is not a crash', () => {
    const w = wk('2026-12-21', [['gone', makeSet()]]);
    const d = data(w, [w], 'Тренування');
    assert.deepEqual([d.records, d.groups], [[], []]);
    assert.ok(d.metrics.length >= 1);
  });

  test('text fitting', () => {
    const width = (t) => t.length * 10;
    assert.deepEqual(share.wrapLines('Груди / Плечі / Трицепс', 130, width), ['Груди / Плечі', '/ Трицепс']);
    assert.equal(share.fitText('Коротко', 100, width), 'Коротко');
    assert.equal(share.fitText('Дуже довга назва вправи', 100, width), 'Дуже довг…');
  });

  test('figure paths and screens', () => {
    for (const v of ['front', 'back']) {
      const shapes = anatomy.bodyShapes(v);
      assert.equal(shapes[0].kind, 'skin');
      assert.ok(shapes.filter((s) => s.kind === 'muscle').length > 8);
      assert.ok(shapes.every((s) => /^M/.test(s.d)));
    }
    assert.match(ui.modalShare({ style: 'light', url: '', name: 'a.png' }), /Малюємо/);
    const ready = { style: 'dark', url: 'blob:x', name: 'fittrack-2026-12-21.png' };
    assert.match(ui.modalShare({ ...ready, canShare: true }), /data-action="share-send"/);
    assert.doesNotMatch(ui.modalShare({ ...ready, canShare: false }), /share-send/);
    assert.match(ui.modalShare(ready), /download="fittrack-2026-12-21\.png"/);
  });
});

describe('More exercises and kettlebells (v2.12.0)', async () => {
  const media = await import('../public/js/media.js');
  const anatomy = await import('../public/js/svg-anatomy.js');
  const ui = await import('../public/js/ui.js');
  const { EQUIPMENT, GROUPS } = await import('../public/js/data.js');
  const ctx = (library) => ({ settings: schema.sanitizeSettings({}), getEx, allExercises: EXERCISES, workouts: [], programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map(), library: { sub: 'exercises', equip: 'all', group: 'all', part: null, query: '', ...library } });

  test('354 exercises, every one complete', () => {
    assert.equal(EXERCISES.length, 354);
    assert.equal(new Set(EXERCISES.map((e) => e.name)).size, 354, 'unique names');
    for (const e of EXERCISES) {
      assert.equal(e.steps.length, 4, e.id);
      assert.ok(EQUIPMENT[e.equipment] && GROUPS[e.group], e.id);
      assert.ok(e.primary.length && [...e.primary, ...e.secondary].every((m) => MUSCLE_IDS.includes(m)), e.id);
      assert.ok(!e.primary.some((m) => e.secondary.includes(m)), `${e.id}: muscle listed twice`);
      assert.ok(e.group === 'cardio' || e.primary.some((m) => GROUPS[e.group].muscles.includes(m)), `${e.id}: group without its muscle`);
      assert.ok(anatomy.PATTERNS[e.anim], `${e.id}: ${e.anim}`);
      assert.ok(e.alternatives.length && e.alternatives.every((a) => a !== e.id && getEx(a)), e.id);
      assert.equal(media.exerciseMedia(e.id)?.kind, 'gif', e.id);
    }
  });

  test('home groups are no longer thin', () => {
    const home = (g) => EXERCISES.filter((e) => e.group === g && ['dumbbells', 'kettlebells', 'bodyweight'].includes(e.equipment)).length;
    assert.ok(home('shoulders') >= 30 && home('legs') >= 45 && home('back') >= 20 && home('core') >= 30);
  });

  test('kettlebells: own tab in the library and in the picker, one bell counts once', () => {
    const kb = EXERCISES.filter((e) => e.equipment === 'kettlebells');
    assert.equal(kb.length, 16);
    assert.ok(kb.every((e) => e.dumbbellMode === null));
    assert.match(ui.renderLibrary(ctx({ equip: 'kettlebells' })), /data-action="lib-equip" data-value="kettlebells">Гирі <span class="badge">16</);
    assert.equal(ui.filterExercises(ctx({ equip: 'kettlebells' })).length, 16);
    assert.match(ui.modalPicker({ ...ctx({}), picker: { purpose: 'add', equip: 'kettlebells', query: '' } }), /data-value="kettlebells">Гирі</);
    assert.equal(schema.cleanCustomExercise({ id: 'cx-kb', name: 'Моя гиря', equipment: 'kettlebells', group: 'legs', primary: ['quads'] }).equipment, 'kettlebells');
    const w = makeWorkout('2026-12-23', [{ uid: 'a', exerciseId: 'kb-swing', sets: [makeSet({ weight: 16, reps: 10, dumbbellMode: null })] }]);
    assert.equal(calc.workoutStats(w, getEx).tonnage, 160);
  });
});

describe('Moving a workout, program review, year summary (v2.13.0)', async () => {
  const ui = await import('../public/js/ui.js');
  const share = await import('../public/js/share.js');
  const program = PROGRAM_TEMPLATES.find((p) => p.id === 'tpl-home-mwf');
  const [A, B, C] = program.days;
  const settings = (o = {}) => schema.sanitizeSettings({ schedule: [1, 3, 5], activeProgramId: program.id, ...o });
  const wk = (date, day, list = []) => ({ ...makeWorkout(date, list.map(([exerciseId, ...sets], i) => ({ uid: `u${i}`, exerciseId, sets }))), id: `w-${date}`, programId: program.id, dayId: day.id });
  const at = (s, key) => { const p = calc.planForDate(key, s, program); return p.train ? p.day.id : 'rest'; };
  const apply = (s, move) => ({ ...s, planOverrides: move.overrides });
  const ctx = (o) => ({ settings: settings(), getEx, allExercises: EXERCISES, workouts: [], measurements: [], supplements: [], supplementLogs: [], sleep: [], programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map(), folds: new Set(), photos: { list: [] }, library: { sub: 'programs', equip: 'all', group: 'all', part: null, query: '' }, progress: {}, calendar: { year: 2026, month: 11, selected: null }, ...o });

  // 2026-12-21 is a Monday.
  test('move to a free day: nothing else changes, and it can be moved back', () => {
    const s = settings();
    const m = calc.moveWorkout('2026-12-23', '2026-12-24', s, program, []);
    assert.deepEqual(m.moved.map((x) => [x.day.id, x.key]), [[B.id, '2026-12-24']]);
    const after = apply(s, m);
    assert.deepEqual(['21', '23', '24', '25'].map((d) => at(after, `2026-12-${d}`)), [A.id, 'rest', B.id, C.id]);
    assert.equal(at(after, '2026-12-30'), B.id, 'next week is untouched');
    assert.deepEqual(calc.moveWorkout('2026-12-24', '2026-12-23', after, program, []).overrides, {}, 'no leftovers');
  });

  test('a taken day pushes its workout further, trained days are skipped', () => {
    const s = settings();
    const m = calc.moveWorkout('2026-12-23', '2026-12-25', s, program, []);
    assert.deepEqual(m.moved.map((x) => [x.day.id, x.key]), [[B.id, '2026-12-25'], [C.id, '2026-12-26']]);
    const busy = calc.moveWorkout('2026-12-23', '2026-12-25', s, program, [wk('2026-12-26', A)]);
    assert.equal(busy.moved[1].key, '2026-12-27');
    const earlier = calc.moveWorkout('2026-12-25', '2026-12-23', s, program, []);
    assert.deepEqual(earlier.moved.map((x) => [x.day.id, x.key]), [[C.id, '2026-12-23'], [B.id, '2026-12-24']]);
    assert.equal(calc.moveWorkout('2026-12-24', '2026-12-25', s, program, []), null, 'nothing planned');
    assert.equal(calc.moveWorkout('2026-12-23', '2026-12-24', s, program, [wk('2026-12-24', A)]), null, 'already trained');
    const consecutive = calc.moveWorkout('2026-12-23', '2026-12-25', settings({ schedule: [0, 1, 2, 3, 4, 5, 6] }), program, []);
    assert.ok(consecutive === null || consecutive.moved.length <= 30, 'always ends');
  });

  test('missed workout: offered for three days, not after it was made up', () => {
    const s = settings();
    const first = wk('2026-12-21', A);
    assert.equal(calc.missedWorkout([first], s, program, '2026-12-24').key, '2026-12-23');
    assert.equal(calc.missedWorkout([first], s, program, '2026-12-23'), null, 'today is not missed yet');
    assert.equal(calc.missedWorkout([first, wk('2026-12-24', B)], s, program, '2026-12-25'), null, 'made up on a free day');
    assert.equal(calc.missedWorkout([], s, program, '2026-12-24'), null, 'before the first workout nothing is missed');
    const moved = apply(s, calc.moveWorkout('2026-12-23', '2026-12-24', s, program, [first]));
    assert.equal(calc.missedWorkout([first], moved, program, '2026-12-24'), null);
  });

  test('calendar, home screen and the bot follow the move', () => {
    const s = settings();
    const first = wk('2026-12-21', A);
    const moved = apply(s, calc.moveWorkout('2026-12-23', '2026-12-24', s, program, [first]));
    const dates = new Set(['2026-12-21']);
    const status = (key) => calc.dayStatus(key, dates, moved.schedule, '2026-12-23', '2026-12-21', moved.planOverrides);
    assert.deepEqual([status('2026-12-23'), status('2026-12-24'), status('2026-12-25')], ['future', 'planned', 'planned']);
    const snap = calc.buildBotSnapshot({ settings: moved, workouts: [first], program, getEx, supplements: [], supplementLogs: [], sleep: [], today: '2026-12-23' });
    assert.equal(snap.plan.today.train, false);
    assert.deepEqual([snap.plan.upcoming[1].train, snap.plan.upcoming[1].dayName], [true, B.name]);
    const home = ui.renderWorkout(ctx({ workouts: [first], today: '2026-12-24' }));
    assert.match(home, /Пропущено: Плечі/);
    assert.match(home, /data-action="move-open" data-date="2026-12-23"/);
    assert.doesNotMatch(ui.renderWorkout(ctx({ workouts: [first], today: '2026-12-24', missedSkip: '2026-12-23' })), /Пропущено:/);
    const sheet = ui.modalMove(ctx({ workouts: [first], today: '2026-12-23' }), { from: '2026-12-23', to: '2026-12-24' });
    assert.match(sheet, /Вільний день/);
    assert.match(sheet, /<small>День C перейде на суботу, 26 грудня<\/small>/);
  });

  const run = (weeks, weight) => {
    const list = [];
    for (let i = 0; i < weeks; i += 1) {
      const date = calc.addDays('2026-09-28', i * 7);
      list.push(wk(date, A, [['db-bench-flat', makeSet({ weight: weight(i), reps: 10 })], ['db-row-one', makeSet({ weight: 20, reps: 10 })]]));
    }
    return list;
  };

  test('review: what grew, what stands still, when it is due', () => {
    const list = run(9, (i) => 15 + i);
    const r = calc.programReview(list, program, settings(), getEx, '2026-11-23');
    assert.deepEqual([r.since, r.weeks, r.left, r.due], ['2026-09-28', 8, 0, true]);
    const by = Object.fromEntries(r.items.map((i) => [i.exerciseId, i]));
    assert.equal(by['db-bench-flat'].state, 'up');
    assert.equal(by['db-bench-flat'].from.weight, 16);
    assert.equal(by['db-row-one'].state, 'flat');
    assert.equal(by['db-goblet'].state, 'few');
    assert.equal(r.items.length, new Set(program.days.flatMap((d) => d.exercises.map((x) => x.exerciseId))).size, 'every exercise once');
    const early = calc.programReview(list.slice(0, 3), program, settings(), getEx, '2026-10-13');
    assert.deepEqual([early.weeks, early.left, early.due], [2, 6, false]);
    const reviewed = calc.programReview(list, program, settings({ programReview: { id: program.id, since: '2026-11-16' } }), getEx, '2026-11-23');
    assert.deepEqual([reviewed.since, reviewed.due], ['2026-11-16', false]);
    const pause = calc.programReview([list[0], wk('2026-11-16', A)], program, settings(), getEx, '2026-11-23');
    assert.equal(pause.since, '2026-11-16', 'a long break starts the count again');
    assert.equal(calc.programReview([], program, settings(), getEx, '2026-11-23'), null);
  });

  test('replacements: same muscle, own equipment, not in the program; swapping keeps the rest', () => {
    const inside = new Set(program.days.flatMap((d) => d.exercises.map((x) => x.exerciseId)));
    for (const id of inside) {
      const list = calc.replacementsFor(id, program, getEx, EXERCISES);
      assert.ok(list.length >= 1, id);
      assert.ok(!list.some((e) => ['db-burpee', 'db-ext-rotation'].includes(e.id)), id);
      for (const e of list) {
        assert.ok(!inside.has(e.id) && e.equipment === 'dumbbells' && e.primary[0] === getEx(id).primary[0], `${id} → ${e.id}`);
      }
    }
    const next = calc.swapExercises(program, { 'db-lateral-stand': 'db-lateral-incline' });
    assert.deepEqual(next.days.map((d) => d.id), program.days.map((d) => d.id));
    const old = A.exercises.find((x) => x.exerciseId === 'db-lateral-stand');
    assert.deepEqual(next.days[0].exercises.find((x) => x.exerciseId === 'db-lateral-incline'), { ...old, exerciseId: 'db-lateral-incline' });
    assert.ok(A.exercises.includes(old), 'the template is untouched');
  });

  test('review screens', () => {
    const c = ctx({ workouts: run(9, (i) => 15 + i).reverse(), today: '2026-11-23' });
    assert.match(ui.renderWorkout(c), /Програмі 8 тижнів/);
    assert.doesNotMatch(ui.renderWorkout({ ...c, reviewSnooze: '2026-11-30' }), /Програмі 8 тижнів/);
    const offers = ui.reviewOffers(c);
    assert.ok(offers['db-row-one'].length);
    const html = ui.modalReview(c, { offers, swaps: { 'db-row-one': offers['db-row-one'][0].id } });
    assert.match(html, /Замінити 1</);
    assert.match(html, /<option value="[^"]+" selected>/);
    const early = ui.modalReview({ ...c, today: '2026-10-13', workouts: c.workouts.filter((w) => w.date < '2026-10-13') }, { offers: {}, swaps: {} });
    assert.match(early, /Міняти вправи ще рано/);
    assert.doesNotMatch(early, /review-apply/);
    assert.match(ui.renderLibrary(c), /Огляд програми/);
  });

  test('settings: the review mark is validated', () => {
    assert.equal(settings().programReview, null);
    assert.equal(settings({ programReview: { id: 'x', since: '2026-13-01' } }).programReview, null);
    assert.deepEqual(settings({ programReview: { id: 'p-1', since: '2026-12-01', junk: 1 } }).programReview, { id: 'p-1', since: '2026-12-01' });
  });

  test('year: totals, records, weeks, growth', () => {
    const list = run(9, (i) => 15 + i).concat(wk('2025-12-29', A, [['db-bench-flat', makeSet({ weight: 10, reps: 10 })]]));
    const s = calc.yearSummary(list, getEx, '2026', '2026-12-23');
    assert.equal(s.workouts, 9);
    assert.equal(s.running, true);
    assert.equal(s.weeks, 9);
    assert.equal(s.favouriteDow, 1);
    assert.deepEqual([s.first, s.lastMonth, s.bestMonth], ['2026-09-28', 11, 9]);
    assert.equal(s.records, 9, 'bench beats its own best every time, last year included');
    assert.equal(s.growth[0].exerciseId, 'db-bench-flat');
    assert.equal(s.growth[0].from.weight, 15);
    assert.equal(calc.yearSummary(list, getEx, '2025', '2026-12-23').running, false);
    assert.equal(calc.yearSummary(list, getEx, '2024', '2026-12-23'), null);
    const cards = share.yearCards(s, { getEx, units: 'kg', until: '23 грудня' });
    assert.deepEqual(cards.map((c) => c.id), ['year', 'power', 'days']);
    assert.match(cards[0].data.date, /станом на 23 грудня/);
    assert.equal(cards[1].data.rows[0].from, '15 кг × 10');
    assert.deepEqual([cards[2].data.first, cards[2].data.last, cards[2].data.dates.size], [8, 11, 9]);
    const one = share.yearCards(calc.yearSummary(list, getEx, '2025', '2026-12-23'), { getEx, units: 'kg' });
    assert.deepEqual(one.map((c) => c.id), ['year', 'days'], 'nothing grew — no such card');
  });

  test('year: button and home card', () => {
    const list = run(9, (i) => 15 + i).reverse();
    const home = (today) => ui.renderWorkout(ctx({ workouts: list, today }));
    assert.match(home('2026-12-25'), /Ваш 2026 рік/);
    assert.match(home('2027-01-07'), /data-action="year-open" data-year="2026"/);
    assert.doesNotMatch(home('2026-12-24'), /Ваш 2026 рік/);
    assert.match(ui.renderMonth(ctx({ workouts: list, today: '2026-12-23' })), /Підсумки 2026 року/);
    assert.doesNotMatch(ui.renderMonth(ctx({ workouts: list.slice(0, 2), today: '2026-12-23' })), /Підсумки 2026 року/);
    assert.match(ui.modalShare({ kind: 'year', title: 'Підсумки 2026 року', pages: [['year', 'Рік'], ['days', 'Календар']], page: 'year', style: 'light', url: '' }), /data-action="share-page"/);
    for (const n of [1, 2, 5, 12]) assert.ok(share.monthsLayout(n, 920, 1150).day >= 30);
  });
});

describe('Table for Excel (v2.14.0)', async () => {
  const table = await import('../public/js/table.js');
  const ui = await import('../public/js/ui.js');
  const { inflateRawSync } = await import('node:zlib');
  const opts = { getEx, units: 'kg', title: (w) => w.name };
  const done = (date, list, o = {}) => ({ ...makeWorkout(date, list.map(([exerciseId, ...sets], i) => ({ uid: `u${i}`, exerciseId, sets }))), id: `t-${date}`, name: 'День A', ...o });
  const data = {
    workouts: [
      done('2026-12-23', [
        ['db-bench-flat', makeSet({ type: 'W', weight: 10, reps: 12, dumbbellMode: 'pair' }), makeSet({ weight: 20, reps: 10, effort: 3, dumbbellMode: 'pair' }), makeSet({ weight: 20, reps: 8, completed: false })],
        ['bw-plank', makeSet({ weight: 0, reps: 45, dumbbellMode: null })],
        ['c-walk', makeSet({ weight: 0, reps: 30, dist: 2.5, level: 4, dumbbellMode: null })],
      ], { notes: '=1+1 <b>&"\u0001' }),
      done('2026-12-21', [['db-bench-flat', makeSet({ weight: 17.5, reps: 10 })]]),
      done('2026-12-20', [['db-bench-flat', makeSet({ weight: 99, reps: 10 })]], { deletedAt: '2026-12-20T10:00:00.000Z' }),
    ],
    measurements: [{ id: 'm', date: '2026-12-20', bodyweight: 70.5, waist: null, deletedAt: null }],
    sleep: [{ id: '2026-12-20', date: '2026-12-20', bedtime: '23:00', wakeTime: '07:30', minutes: 510, quality: 4, notes: '', deletedAt: null }],
    supplements: [{ id: 's', name: 'Креатин', dose: '5 г', times: ['09:00'], deletedAt: null }],
    supplementLogs: [{ id: 'l', date: '2026-12-20', supplementId: 's', slot: 0, deletedAt: null }],
  };
  const sheet = (list, name) => list.find((s) => s.name === name);

  test('sheets: every completed set, oldest first, deleted workouts are left out', () => {
    const list = table.buildSheets(data, opts);
    assert.deepEqual(list.map((s) => s.name), ['Тренування', 'Підходи', 'Рекорди', 'Кардіо']);
    for (const s of table.buildSheets(data, { ...opts, full: true })) for (const r of s.rows) assert.equal(r.length, s.columns.length, s.name);
    assert.deepEqual(sheet(list, 'Тренування').rows.map((r) => r[0].date), ['2026-12-21', '2026-12-23']);
    const sets = sheet(list, 'Підходи').rows;
    assert.equal(sets.length, 4);
    const [, warm, work, plank] = sets;
    assert.deepEqual(warm.slice(5, 14), [null, 'Розминка', 10, 20, 12, null, null, null, null]);
    assert.deepEqual(work.slice(5, 14), [1, 'Робочий підхід', 20, 40, 10, null, 400, 53.3, 'Важко']);
    assert.deepEqual([plank[9], plank[10]], [null, 45], 'a hold is seconds, not reps');
    assert.deepEqual(sheet(list, 'Кардіо').rows[0].slice(3), [30, 2.5, 5, 4]);
    const bench = sheet(list, 'Рекорди').rows.find((r) => r[0] === getEx('db-bench-flat').name);
    assert.deepEqual([bench[2], bench[3], bench[4].date], [40, 10, '2026-12-23']);
  });

  test('body data only on request; pounds are converted', () => {
    const names = table.buildSheets(data, { ...opts, full: true }).map((s) => s.name);
    assert.deepEqual(names.slice(4), ['Заміри', 'Сон', 'Добавки']);
    const lbs = sheet(table.buildSheets(data, { ...opts, units: 'lbs' }), 'Підходи');
    assert.equal(lbs.rows[2][7], 44.09);
    assert.match(lbs.columns[7][0], /фунти/);
  });

  test('xlsx: valid archive, dates as numbers, notes stay text', async () => {
    assert.deepEqual([0, 25, 26, 701, 702].map(table.columnName), ['A', 'Z', 'AA', 'ZZ', 'AAA']);
    assert.equal(table.excelDate('2026-12-23'), 46379);
    assert.equal(table.crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
    const file = await table.makeTable(table.buildSheets(data, opts), 'fittrack.xlsx');
    assert.equal(file.type, table.XLSX_TYPE);
    const buf = Buffer.from(await file.arrayBuffer());
    const files = {};
    let at = buf.readUInt32LE(buf.length - 6);
    for (let i = 0; i < buf.readUInt16LE(buf.length - 12); i += 1) {
      assert.equal(buf.readUInt32LE(at), 0x02014B50);
      const [method, crc, packed, size, nameLen] = [buf.readUInt16LE(at + 10), buf.readUInt32LE(at + 16), buf.readUInt32LE(at + 20), buf.readUInt32LE(at + 24), buf.readUInt16LE(at + 28)];
      const local = buf.readUInt32LE(at + 42);
      const body = buf.subarray(local + 30 + nameLen, local + 30 + nameLen + packed);
      const raw = method === 8 ? inflateRawSync(body) : body;
      assert.equal(raw.length, size);
      assert.equal(table.crc32(raw), crc);
      files[buf.toString('utf8', at + 46, at + 46 + nameLen)] = raw.toString('utf8');
      at += 46 + nameLen;
    }
    assert.equal(Object.keys(files).length, 10);
    assert.match(files['xl/worksheets/sheet1.xml'], /<c r="A2" s="2"><v>46377<\/v><\/c>/);
    assert.match(files['xl/sharedStrings.xml'], /=1\+1 &lt;b&gt;&amp;&quot;<\/t>/);
    assert.doesNotMatch(Object.values(files).join(''), /<f>/);
  });

  test('screens: button in analytics and settings, private data off by default', () => {
    const html = ui.modalTable({ kind: 'table', full: false, sheets: [{ name: 'Тренування', rows: 2 }], url: 'blob:x', name: 'a.xlsx', canShare: true });
    assert.match(html, /download="a\.xlsx"/);
    assert.match(html, /data-action="share-send"/);
    assert.match(html, /2 рядки/);
    assert.match(html, /Без замірів тіла/);
    assert.doesNotMatch(ui.modalTable({ kind: 'table', full: true, sheets: [], url: '' }), /share-send/);
  });
});

describe('Push-up plan and lifted scale (v2.15.0)', async () => {
  const push = await import('../public/js/pushups.js');
  const ui = await import('../public/js/ui.js');
  const plan = (o = {}) => ({ base: 35, goal: 60, since: '2026-12-23', log: [], current: null, ...o });
  const run = (p, date, sets) => {
    const { next } = push.pushState(p, date);
    return { ...p, log: [...p.log, { date, kind: next.kind, plan: next.plan, sets: sets || next.plan, plus: next.plus }] };
  };
  const ctx = (o) => ({ settings: schema.sanitizeSettings({ pushups: plan() }), getEx, allExercises: EXERCISES, workouts: [], measurements: [], supplements: [], supplementLogs: [], sleep: [], programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map(), folds: new Set(), photos: { list: [] }, library: { sub: 'programs', equip: 'all', group: 'all', part: null, query: '' }, progress: {}, calendar: { year: 2026, month: 11, selected: null }, today: '2026-12-23', ...o });

  test('first workouts from 35, a rest day between them, a test after five', () => {
    let p = plan();
    const s = push.pushState(p, '2026-12-23');
    assert.deepEqual([s.next.name, s.next.plan, s.next.rest, s.ready], ['Обсяг', [18, 18, 18, 18, 18], 90, true]);
    assert.deepEqual([s.max, s.goal, s.pct, s.weeks], [35, 60, 0, 10]);
    p = run(p, '2026-12-23');
    assert.deepEqual([push.pushState(p, '2026-12-23').ready, push.pushState(p, '2026-12-24').ready, push.pushState(p, '2026-12-25').ready], [false, false, true]);
    assert.equal(push.pushState(p, '2026-12-23').date, '2026-12-25');
    assert.equal(push.pushState(p, '2026-12-30').date, '2026-12-30', 'a missed day does not pile up');
    const names = [];
    for (let i = 1; i < 6; i += 1) { const d = calc.addDays('2026-12-23', i * 2); names.push(push.pushState(p, d).next.name); p = run(p, d); }
    assert.deepEqual(names, ['Щільність', 'Сила', 'Обсяг', 'Щільність', 'Тест']);
  });

  test('adapts: easier after a failure, faster after extra reps, the test decides', () => {
    const volume = (p) => push.pushState({ ...p, log: [...p.log, ...p.log.slice(0, 0)] }, '2027-01-10').next.plan.reduce((a, b) => a + b, 0);
    const done = run(plan(), '2026-12-23');
    const failed = run(plan(), '2026-12-23', [18, 12, 8, 5, 3]);
    assert.ok(volume(failed) < volume(done));
    const tested = (n) => { let p = plan(); for (let i = 0; i < 5; i += 1) p = run(p, calc.addDays('2026-12-23', i * 2)); return run(p, '2027-01-02', [n]); };
    assert.equal(push.pushState(tested(41), '2027-01-04').max, 41);
    assert.deepEqual(push.pushState(tested(41), '2027-01-04').next.plan, [21, 21, 21, 21, 21]);
    assert.equal(push.pushState(tested(20), '2027-01-04').max, 35, 'a bad day does not take the best away');
    assert.deepEqual(push.pushState(tested(20), '2027-01-04').next.plan, [10, 10, 10, 10, 10]);
    assert.equal(push.pushState(tested(60), '2027-01-04').done, true);
  });

  test('following the plan reaches the goal in the promised time; edge maximums work', () => {
    let p = plan();
    let n = 0;
    for (; n < 200 && !push.pushState(p, '2030-01-01').done; n += 1) p = run(p, calc.addDays('2026-12-23', n * 2));
    assert.ok(n <= 30, String(n));
    for (const base of [1, 3, 500]) {
      const s = push.pushState(plan({ base, goal: push.defaultGoal(base) }), '2026-12-23');
      assert.ok(s.next.plan.every((v) => v >= 1) && s.goal > base);
    }
    assert.deepEqual([10, 35, 50, 90].map(push.defaultGoal), [20, 60, 80, 130]);
  });

  test('settings keep the plan and drop garbage', () => {
    const p = { ...plan(), log: [{ date: '2026-12-23', kind: 'work', plan: [18, 18], sets: [18, '17'], plus: false, x: 1 }, { date: 'bad', plan: [1], sets: [1] }], current: { date: '2026-12-25', kind: 'work', plan: [12], sets: [] } };
    const s = schema.sanitizeSettings({ pushups: p }).pushups;
    assert.equal(s.log.length, 1);
    assert.deepEqual(Object.keys(s.log[0]).sort(), ['date', 'kind', 'plan', 'plus', 'sets']);
    assert.deepEqual(s.current, { date: '2026-12-25', kind: 'work', plan: [12], sets: [], plus: false });
    assert.deepEqual(schema.sanitizeSettings(JSON.parse(JSON.stringify({ pushups: s }))).pushups, s);
    for (const bad of [null, 5, { base: 0, goal: 60, since: '2026-12-23' }, { base: 35, goal: 60 }]) assert.equal(schema.sanitizeSettings({ pushups: bad }).pushups, null);
  });

  test('screens of the plan', () => {
    assert.match(ui.renderWorkout(ctx()), /Віджимання: 35 → 60/);
    assert.doesNotMatch(ui.renderWorkout(ctx({ settings: schema.sanitizeSettings({}) })), /push-open/);
    assert.match(ui.renderLibrary(ctx({ settings: schema.sanitizeSettings({}) })), /План «60 віджимань»/);
    assert.match(ui.modalPushups(ctx({ settings: schema.sanitizeSettings({}) }), ui.pushDefaults(35)), /chip active" data-action="push-goal" data-value="60"/);
    assert.match(ui.modalPushups(ctx(), { screen: 'plan' }), /Приблизно 10 тижнів/);
    const cur = ctx({ settings: schema.sanitizeSettings({ pushups: plan({ current: { date: '2026-12-23', kind: 'work', plan: [25, 18, 18], sets: [25], plus: true } }) }) });
    assert.match(ui.modalPushups(cur, { screen: 'rest', restLeft: 90 }), /1:30/);
    assert.match(ui.modalPushups(cur, { screen: 'set', value: 18 }), /Підхід 2 з 3/);
    assert.match(ui.renderWorkout(cur), /Почато: 1 з 3/);
    const end = (sets) => ui.modalPushups(ctx(), { screen: 'end', result: { date: '2026-12-23', kind: 'work', plan: [18, 18, 18, 18, 18], sets, plus: false } });
    assert.match(end([18, 18, 18, 18, 18]), /трохи більше/);
    assert.match(end([17, 18, 18, 18, 18]), /поки не підвищуємо/);
    assert.match(end([18, 10, 8, 5, 3]), /буде легше/);
  });

  test('lifted: steps, dates, distance to the next one', () => {
    const w = (date, kg) => ({ ...makeWorkout(date, [{ uid: 'a', exerciseId: 'bb-squat', sets: [makeSet({ weight: kg / 10, reps: 10, dumbbellMode: null })] }]), id: `l-${date}` });
    const list = [w('2026-12-23', 5000), w('2026-12-21', 1000), { ...w('2026-12-20', 9000), deletedAt: '2026-12-20T00:00:00.000Z' }];
    const l = push.liftedLadder(list, getEx);
    assert.equal(l.total, 6000);
    assert.deepEqual([l.reached.name, l.next.name, l.left, l.sessions], ['Африканський слон', 'Міський автобус', 5000, 2]);
    assert.deepEqual(l.steps.slice(0, 4).map((s) => s.date), ['2026-12-21', '2026-12-23', '2026-12-23', null]);
    assert.ok(push.LADDER.every((s, i) => !i || s.t > push.LADDER[i - 1].t));
    assert.equal(push.liftedLadder([], getEx).total, 0);
    assert.match(ui.modalFinish(ctx({ workouts: list }), list[0], []), /Новий рубіж за весь час<\/small><b>Африканський слон/);
    assert.match(ui.modalLadder(ctx({ workouts: list })), /class="next"><span>Міський автобус/);
    assert.match(ui.renderProgress(ctx({ workouts: list })), /Піднято за весь час/);
  });
});

describe('Second audit (v2.15.2)', async () => {
  const ui = await import('../public/js/ui.js');
  const press = getEx('db-press-seated');
  const row = getEx('db-row-one');
  const walk = getEx('c-walk');
  const plank = getEx('bw-plank');
  const mk = (type, reps, completed) => makeSet({ type, weight: 10, reps, completed });
  const fresh = (ex, n) => ({ uid: 'new', exerciseId: ex.id, ss: null, sets: Array.from({ length: n }, () => makeSet({ weight: 5, reps: 8, completed: false, dumbbellMode: ex.dumbbellMode })) });
  const entry = (sets) => ({ uid: 'old', exerciseId: press.id, ss: 'pair', target: { sets: 3, min: 8, max: 12 }, sets });
  const whole = (list) => list.every((e) => e.sets.length && e.sets.every(Boolean));

  test('replacing an exercise never leaves empty sets', () => {
    const toCardio = calc.replaceExercise(entry([mk('W', 12, false), mk('N', 8, false), mk('N', 8, false)]), press, walk, fresh(walk, 1));
    assert.ok(whole(toCardio));
    assert.deepEqual([toCardio.length, toCardio[0].sets.length, toCardio[0].ss, toCardio[0].target], [1, 1, null, undefined]);
    const warm = makeSet({ type: 'W', weight: 3, reps: 12, completed: false });
    const plain = calc.replaceExercise(entry([mk('W', 12, false), mk('N', 8, false), mk('N', 8, false)]), press, row, fresh(row, 2), warm)[0];
    assert.deepEqual(plain.sets.map((s) => s.type), ['W', 'N', 'N']);
    assert.deepEqual([plain.uid, plain.ss, plain.exerciseId], ['old', 'pair', row.id]);
    const half = calc.replaceExercise(entry([mk('N', 8, true), mk('N', 8, false), mk('N', 8, false)]), press, row, fresh(row, 3));
    assert.deepEqual([half.length, half[0].sets.length, half[0].sets[0].completed, half[0].sets[0].dumbbellMode], [1, 3, true, row.dumbbellMode]);
    for (const [ex, n] of [[walk, 1], [plank, 3]]) {
      const split = calc.replaceExercise(entry([mk('N', 8, true), mk('N', 8, false), mk('N', 8, false)]), press, ex, fresh(ex, n));
      assert.deepEqual(split.map((e) => e.exerciseId), [press.id, ex.id], 'ten reps must not become ten minutes');
      assert.ok(whole(split) && split[0].sets.every((s) => s.completed));
    }
  });

  test('restore: a new phone gets everything, a used one is asked', () => {
    const info = { stats: { added: 3, updated: 0, unchanged: 0, deleted: 0 }, counts: { workouts: 21, measurements: 3, customExercises: 0, programs: 1, sleep: 2, supplements: 5 }, exportedAt: null, source: 'a.json' };
    const fresh1 = ui.modalImport({ ...info, empty: true });
    assert.match(fresh1, /21 тренування, 3 заміри, 1 програма, 2 ночі сну, 5 добавок/);
    assert.match(fresh1, /data-mode="overwrite">Відновити все/);
    assert.doesNotMatch(fresh1, /data-mode="merge"/);
    assert.match(ui.modalImport({ ...info, empty: false }), /data-mode="merge"/);
  });

  test('one-hand forearm exercises count one dumbbell, old records included', () => {
    const w = (sets) => makeWorkout('2026-12-20', [{ uid: 'a', exerciseId: 'db-pronation', sets }]);
    for (const id of ['db-wrist-curl-one', 'db-wrist-radial', 'db-pronation']) assert.equal(getEx(id).dumbbellMode, 'single');
    const old = w([makeSet({ weight: 5, reps: 10, dumbbellMode: 'pair', inputMode: 'single' }), makeSet({ weight: 10, reps: 10, dumbbellMode: 'pair', inputMode: 'total' })]);
    assert.equal(calc.workoutTonnage(calc.fixOneHand(old), getEx), 200, '5 kg × 10 × two hands, twice');
    const other = makeWorkout('2026-12-20', [{ uid: 'a', exerciseId: 'db-bench-flat', sets: [makeSet({})] }]);
    assert.equal(calc.fixOneHand(other), other);
  });

  test('modules use only what other modules export', () => {
    const dir = path.join(PUBLIC, 'js');
    const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
    for (const f of fs.readdirSync(dir)) {
      const src = read(f);
      for (const [, ns, from] of src.matchAll(/import \* as (\w+) from '\.\/([\w-]+\.js)'/g)) {
        const dep = read(from);
        for (const [, name] of src.matchAll(new RegExp(`(?<![\\w.$/])${ns}\\.(\\w+)`, 'g'))) {
          assert.ok(new RegExp(`export (async )?(function|const|let|class) ${name}\\b|export \\{[^}]*\\b${name}\\b`).test(dep), `${f}: ${ns}.${name}`);
        }
      }
    }
  });

  test('the service worker serves one whole version', () => {
    const sw = fs.readFileSync(path.join(PUBLIC, 'sw.js'), 'utf8');
    assert.doesNotMatch(sw, /c\.put\(req, copy\)/, 'files of the app are not refreshed one by one');
    assert.match(sw, /caches\.open\(VERSION\)\s*\.then\(\(cache\) => cache\.match/);
  });
});

describe('Speed (v2.16.0)', async () => {
  const ui = await import('../public/js/ui.js');
  const ctx = (o = {}) => ({ settings: schema.sanitizeSettings({}), getEx, allExercises: EXERCISES, favorites: new Set(), notes: new Map(), library: { sub: 'exercises', equip: 'all', group: 'all', part: null, query: '' }, ...o });

  test('long lists come in portions and nothing is lost or repeated', () => {
    for (const equip of ['all', 'dumbbells', 'kettlebells']) {
      const c = ctx({ library: { sub: 'exercises', equip, group: 'all', part: null, query: '' }, picker: { purpose: 'add', equip, query: '' } });
      const total = EXERCISES.filter((e) => equip === 'all' || e.equipment === equip).map((e) => e.id);
      for (const [name, html, re] of [['library', ui.renderLibraryResults(c), /tile-open" data-action="tech" data-ex="([^"]+)"/g], ['picker', ui.renderPickResults(c), /data-action="pick" data-ex="([^"]+)"/g]]) {
        const ids = (h) => [...h.matchAll(re)].map((m) => m[1]);
        const got = ids(html);
        assert.equal(got.length, Math.min(ui.LIST_STEP, total.length));
        for (let i = 0; i < 40; i += 1) { const more = ui.nextPortion(c, name, got.length); if (!more) break; got.push(...ids(more)); }
        assert.deepEqual(got, total, `${name} ${equip}`);
      }
      assert.equal([...ui.renderLibraryResults(c).matchAll(/class="ex-tile"/g)].length, total.length, 'a redraw keeps what was already shown');
      c.library.query = 'жим';
      assert.ok([...ui.renderLibraryResults(c).matchAll(/class="ex-tile"/g)].length <= ui.LIST_STEP, 'another filter starts again');
    }
  });

  test('the heavy fallback figure is not in the list until it is needed', () => {
    const html = ui.renderLibraryResults(ctx());
    assert.doesNotMatch(html, /<svg[^>]*class="[^"]*thumb/);
    assert.match(html, /class="media-fallback" data-thumb="db-bench-flat" hidden><\/span>/);
    assert.match(ui.fallbackThumb(getEx('db-bench-flat')), /<svg/);
  });

  test('records of a month and a year are the same as counted one workout at a time', () => {
    let seed = 5;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    const ids = ['db-bench-flat', 'db-row-one', 'bw-pushup', 'bw-plank', 'c-walk'];
    const list = [];
    for (let i = 0; i < 90; i += 1) {
      const date = calc.addDays('2025-11-01', i * 4 + rnd(3));
      const w = makeWorkout(date, Array.from({ length: 1 + rnd(3) }, (_, k) => ({ uid: `${i}-${k}`, exerciseId: ids[rnd(ids.length)], sets: Array.from({ length: 1 + rnd(4) }, () => makeSet({ type: rnd(6) ? 'N' : 'W', weight: rnd(12) * 2.5, reps: rnd(15), completed: rnd(9) > 0 })) })));
      list.push({ ...w, id: `r-${i}`, finishedAt: w.finishedAt || `${date}T12:00:00.000Z` });
    }
    const slow = (from) => list.filter((w) => w.date.startsWith(from)).reduce((n, w) => {
      const prs = calc.detectPRs(w, list, getEx);
      return n + new Set(w.exercises.filter((e) => e.sets.some((s) => prs.has(s.id))).map((e) => e.exerciseId)).size;
    }, 0);
    assert.equal(calc.yearSummary(list, getEx, '2026', '2026-12-31').records, slow('2026-'));
    for (const m of ['2026-01', '2026-05', '2026-09']) {
      const names = new Set(list.filter((w) => w.date.startsWith(m)).flatMap((w) => { const prs = calc.detectPRs(w, list, getEx); return w.exercises.filter((e) => e.sets.some((s) => prs.has(s.id))).map((e) => e.exerciseId); }));
      assert.deepEqual(calc.monthSummary(list, getEx, m, '2026-12-31').records.sort(), [...names].sort());
    }
    for (const id of ids) {
      const newest = [...list].sort((a, b) => (a.date < b.date ? 1 : -1)).find((w) => w.exercises.some((e) => e.exerciseId === id && e.sets.some((s) => s.completed) && w.exercises.find((x) => x.exerciseId === id) === e));
      assert.equal(calc.lastPerformance([...list].reverse(), id, null).workoutId, newest.id, id);
      assert.equal(calc.lastPerformance(list, id, null).workoutId, newest.id, 'any order');
    }
  });

  test('one card can be redrawn alone', () => {
    const c = ctx({ workouts: [{ ...makeWorkout('2026-12-20', [{ uid: 'a', exerciseId: 'db-bench-flat', sets: [makeSet()] }]) }], today: '2026-12-23', progress: { muscle: null }, folds: new Set(), measurements: [] });
    const page = ui.renderProgress(c);
    assert.ok(page.includes(ui.renderLoadCard(c)) && page.includes(ui.renderChartCard(c)) && page.includes(ui.renderMonth(c).trim()));
    for (const id of ['load-card', 'chart-card', 'month']) assert.equal(page.split(`id="${id}"`).length, 2);
  });

  test('every module is preloaded', () => {
    const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
    for (const f of fs.readdirSync(path.join(PUBLIC, 'js'))) assert.ok(html.includes(`"js/${f}"`), f);
  });
});

describe('Plates for dumbbells, short workout screen, settings screen, photo copy (v2.17.0)', async () => {
  const ui = await import('../public/js/ui.js');
  const photos = await import('../public/js/photos.js');
  const { zip, unzip } = await import('../public/js/table.js');
  const own = (o = {}) => schema.sanitizeSettings({ dbAdjustable: true, dbHandleKg: 2, dbPlates: { 5: 4, 2.5: 20 }, ...o });
  const pair = getEx('db-bench-flat');
  const single = EXERCISES.find((e) => e.equipment === 'dumbbells' && e.dumbbellMode !== 'pair');
  const sum = (a) => a.reduce((x, y) => x + y, 0);

  test('every weight that is offered can really be put together, and the plates are enough for the pair', () => {
    for (const settings of [own(), own({ dbHandleKg: 0 }), own({ dbHandleKg: 1.5, dbPlates: { 10: 2, 5: 4, 2.5: 6, 2: 4, 1.25: 4, 1: 0, 0.5: 8 } })]) {
      for (const ex of [pair, single]) {
        const loads = calc.dumbbellLoads(ex, settings);
        assert.ok(loads.length > 3);
        for (const kg of loads) {
          const r = calc.dumbbellPlates(kg, ex, settings, [2.5]);
          assert.ok(r.exact, `${kg}`);
          assert.ok(Math.abs(settings.dbHandleKg + 2 * sum(r.perSide) - kg) < 1e-9);
          for (const size of new Set(r.perSide)) {
            const need = r.perSide.filter((p) => p === size).length * 2 * (ex.dumbbellMode === 'pair' ? 2 : 1);
            assert.ok(need <= settings.dbPlates[size], `${size}: ${need}`);
          }
        }
        for (let kg = 0.5; kg < 40; kg += 0.5) assert.equal(calc.dumbbellPlates(kg, ex, settings).exact, loads.includes(kg) , `${kg}`);
      }
    }
    assert.deepEqual(calc.dumbbellLoads(pair, own()), [2, 7, 12, 17, 22, 27, 32, 37]);
  });

  test('as little as possible is changed between two weights', () => {
    const s = own();
    assert.deepEqual(calc.dumbbellPlates(12, pair, s).perSide, [5]);
    assert.deepEqual(calc.dumbbellPlates(12, pair, s, [2.5]).perSide, [2.5, 2.5], 'one more plate instead of a swap');
    assert.deepEqual(calc.plateChange([5, 2.5], [5, 2.5, 2.5]), { remove: [], add: [2.5] });
    assert.deepEqual(calc.plateChange([5, 2.5], [2.5]), { remove: [5], add: [] });
    assert.deepEqual(calc.dumbbellPlates(15, pair, s), { perSide: [], exact: false, below: 12, above: 17 });
    assert.deepEqual(calc.dumbbellPlates(99, pair, s), { perSide: [], exact: false, below: 37, above: null });
    const t = performance.now();
    calc.dumbbellPlates(99.5, pair, own({ dbPlates: { 10: 40, 5: 40, 2.5: 40, 2: 40, 1.25: 40, 1: 40, 0.5: 40 } }));
    calc.dumbbellPlates(77.1, single, own({ dbPlates: { 10: 40, 5: 40, 2.5: 40, 2: 40, 1.25: 40, 1: 40, 0.5: 40 } }));
    assert.ok(performance.now() - t < 500);
  });

  test('progression and warm-up use only weights that exist; without own plates nothing changes', () => {
    const target = { sets: 3, min: 8, max: 12 };
    const done = (weight, reps) => [1, 2, 3].map(() => makeSet({ weight, reps, dumbbellMode: 'pair' }));
    const up = calc.progressionAdvice(pair, target, done(17, 20), own());
    assert.equal(up.next, 22);
    assert.equal(calc.progressionAdvice(pair, target, done(17, 5), own()).next, 12);
    assert.equal(calc.progressionAdvice(pair, target, done(15, 20), own()).next, 17, 'from a weight that does not exist to one that does');
    assert.equal(calc.progressionAdvice(pair, target, done(17.5, 12), schema.sanitizeSettings({})).next, 20);
    const total = calc.progressionAdvice(pair, target, done(17, 20), own({ dumbbellInputMode: 'total' }));
    assert.deepEqual([total.weight, total.next], [34, 44]);
    const loads = calc.gymLoads(pair, { dumbbellMode: 'pair', inputMode: 'single' }, own());
    for (const w of calc.warmupSets(27, 5, 0, loads)) assert.ok(loads.includes(w.weight) && w.weight < 27);
    assert.equal(calc.gymLoads(pair, {}, schema.sanitizeSettings({})), null);
    assert.equal(calc.nextGymWeight(2.5, -1, pair, {}, schema.sanitizeSettings({})), null);
  });

  test('settings are validated and survive a backup', () => {
    const d = schema.sanitizeSettings({});
    assert.equal(d.dbAdjustable, false);
    const s = schema.sanitizeSettings({ dbAdjustable: 'yes', dbHandleKg: 99, dbPlates: { 5: 1000, 2.5: 'x', 7: 4 } });
    assert.equal(s.dbAdjustable, false);
    assert.ok(s.dbHandleKg <= 10);
    assert.ok(s.dbPlates['5'] <= 40 && !('7' in s.dbPlates));
    assert.deepEqual(schema.sanitizeSettings(JSON.parse(JSON.stringify(own()))), own());
  });

  const entry = (uidValue, id, n, done, over = {}) => ({ uid: uidValue, exerciseId: id, ss: null, sets: Array.from({ length: n }, (_, i) => makeSet({ id: `${uidValue}${i}`, weight: 17, dumbbellMode: 'pair', completed: i < done })), ...over });
  test('only the exercise in work is open', () => {
    const open = (list, opened) => [...calc.openExercises(list, new Set(opened))].sort().join('');
    const list = (a, b, c) => [entry('a', 'db-bench-flat', 3, a), entry('b', 'db-hammer', 3, b), entry('c', 'db-row-one', 3, c)];
    assert.equal(open(list(0, 0, 0)), 'a');
    assert.equal(open(list(3, 0, 0)), 'b');
    assert.equal(open(list(3, 0, 1)), 'c', 'a started one instead of the first one');
    assert.equal(open(list(0, 0, 0), ['c']), 'c');
    assert.equal(open(list(3, 0, 0), ['a']), 'ab');
    assert.equal(open(list(3, 3, 3)), '');
    const ss = [entry('a', 'db-bench-flat', 3, 1, { ss: 's' }), entry('b', 'db-hammer', 3, 0, { ss: 's' }), entry('c', 'db-row-one', 3, 0)];
    assert.equal(open(ss), 'ab', 'a superset opens as a whole');
  });

  const ctx = (o = {}) => ({
    settings: own(), getEx, allExercises: EXERCISES, workouts: [], measurements: [], programs: PROGRAM_TEMPLATES, favorites: new Set(), notes: new Map(), noteEdit: null, noteDraft: '',
    editing: null, prSet: new Set(), folds: new Set(), openDone: new Set(), loaded: null, workoutScreen: 'active', today: '2026-12-23', photos: { list: [] }, ...o,
  });
  test('coming exercises take one line, the open one says what to put on the dumbbell', () => {
    const list = [entry('a', 'db-bench-flat', 3, 0), entry('b', 'db-hammer', 3, 0, { target: { sets: 3, min: 8, max: 12 } })];
    const draft = makeWorkout('2026-12-23', list, { finishedAt: null });
    const html = ui.renderWorkout(ctx({ draft }));
    assert.equal((html.match(/ex-next/g) || []).length, 1);
    assert.match(html, /3 × 8–12 · 17 кг/);
    assert.match(html, /З кожного боку: 5 \+ 2,5</);
    assert.match(ui.renderWorkout(ctx({ draft, loaded: [2.5] })), /<b>Додати 5 з кожного боку<\/b><span>Разом на боці: 5 \+ 2,5/);
    assert.match(ui.renderWorkout(ctx({ draft, loaded: [5, 2.5] })), /Блини не міняйте/);
    assert.doesNotMatch(ui.renderWorkout(ctx({ draft, settings: schema.sanitizeSettings({}) })), /plate-line/);
    const odd = makeWorkout('2026-12-23', [entry('a', 'db-bench-flat', 1, 0)], { finishedAt: null });
    odd.exercises[0].sets[0].weight = 15;
    assert.match(ui.renderWorkout(ctx({ draft: odd })), /15 кг не зібрати з ваших блинів<\/b><span>Найближче: 12 кг або 17 кг/);
    assert.match(html, /data-field="weight" data-delta="5"/);
    assert.match(ui.modalDbPlates(ctx({ draft }), { kg: 17 }, pair), /Записати 17 кг/);
    assert.match(ui.modalDbPlates(ctx({ draft }), { kg: 15 }, pair), /data-action="db-near" data-value="12"/);
    assert.match(ui.modalDbPlates(ctx({ draft, settings: schema.sanitizeSettings({}) }), { kg: 15 }, pair), /data-action="db-on"/);
  });

  test('body weight is first, the rest of the measurements is folded', () => {
    const html = ui.renderProfile(ctx());
    assert.ok(html.indexOf('data-meas="bodyweight"') < html.indexOf('<details'));
    assert.ok(html.indexOf('data-meas="date"') > html.indexOf('<details'));
    for (const k of ['height', 'bodyweight', 'waist', 'chest', 'arm', 'thigh', 'hips', 'bodyFat', 'date']) assert.equal(html.split(`data-meas="${k}"`).length, 2, k);
  });

  test('photo archive: pictures go in and come out byte for byte, names keep the date and the pose', async () => {
    const bytes = (n) => Uint8Array.from({ length: 5000 }, (_, i) => (i * n) % 251);
    const names = photos.photoFileNames([{ date: '2026-12-01', pose: 'front' }, { date: '2026-12-01', pose: 'front' }, { date: '2026-12-01', pose: 'side' }]);
    assert.deepEqual(names, ['2026-12-01_front.jpg', '2026-12-01_front_2.jpg', '2026-12-01_side.jpg']);
    const parts = await zip([[names[0], bytes(3)], [names[1], bytes(7)], ['нотатка.txt', 'текст '.repeat(200)]]);
    const file = new Uint8Array(await new Blob(parts).arrayBuffer());
    const back = await unzip(file);
    assert.deepEqual(back.map((f) => f[0]), [names[0], names[1], 'нотатка.txt']);
    assert.deepEqual(back[1][1], bytes(7));
    assert.equal(new TextDecoder().decode(back[2][1]), 'текст '.repeat(200));
    file[60] ^= 255;
    assert.equal((await unzip(file)).length, 2, 'a damaged picture is skipped');
    await assert.rejects(unzip(bytes(3)), /не архів/);
    await assert.rejects(unzip(new Uint8Array(4)), /не архів/);
    assert.deepEqual(photos.parsePhotoName('Архів/2026-12-01_back_2.JPG'), { date: '2026-12-01', pose: 'back' });
    for (const bad of ['2026-13-41_front.jpg', '__MACOSX/._2026-12-01_front.jpg', 'photo.jpg', '2026-12-01_top.jpg']) assert.equal(photos.parsePhotoName(bad), null, bad);
  });
});
