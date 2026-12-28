// FitTrack — app.js
// Entry point: state, routing between the 5 tabs, event delegation, rest timer
// (Web Audio API + vibration), Screen Wake Lock and Service Worker registration.

import * as calc from './calc.js';
import { EXERCISES, PROGRAM_TEMPLATES, REGIONS } from './data.js';
import { uid, nowISO, countLive, cleanWorkout, sanitizeYoutubeUrl, isValidYoutubeInput, cleanTime, supplementLogId } from './schema.js';
import * as storage from './storage.js';
import * as ui from './ui.js';
import { phaseFrame, exerciseLoad, bodySprite } from './svg-anatomy.js';
import { allMediaUrls, MEDIA_HOST } from './media.js';
import { createBotClient } from './bot.js';
import * as photos from './photos.js';
import { cardData, makeCard, yearCards } from './share.js';
import { buildSheets, makeTable } from './table.js';
import { pushState, defaultGoal } from './pushups.js';

/** Static element ids of index.html (verified by the test suite). */
export const VIEW_IDS = {
  workout: 'view-workout',
  library: 'view-library',
  progress: 'view-progress',
  profile: 'view-profile',
  settings: 'view-settings',
};

const byId = (id) => document.getElementById(id);
/** Show/hide an element; a missing element is ignored instead of breaking the app. */
const setHidden = (el, value) => { if (el) el.hidden = value; };
/** Elements index.html must contain. If any is missing, the page came from a stale cache. */
const SHELL_IDS = ['views', ...Object.values(VIEW_IDS), 'set-editor', 'rest-timer', 'tabbar', 'modal', 'toast'];
const qs = (selector, root = document) => root.querySelector(selector);
const qsa = (selector, root = document) => [...root.querySelectorAll(selector)];

const RENDERERS = {
  workout: ui.renderWorkout,
  library: ui.renderLibrary,
  progress: ui.renderAnalytics,
  profile: ui.renderProfile,
  settings: ui.renderSettings,
};

const state = {
  tab: 'workout',
  workoutScreen: 'home', // 'home' dashboard or 'active' workout
  analytics: 'overview', // 'overview' (progress) or 'calendar'
  dayEdit: null, // { date, choice, scope } while the day-plan sheet is open
  settings: null,
  raw: { workouts: [], measurements: [], customExercises: [], programs: [], favorites: [], notes: [], supplements: [], supplementLogs: [], sleep: [] },
  workouts: [],
  measurements: [],
  supplements: [],
  supplementLogs: [],
  sleep: [],
  profileSub: 'body', // 'body' | 'sleep' | 'supps' on the «Заміри» tab
  sleepForm: null, // { date, bedtime, wakeTime, quality, notes }
  suppForm: null, // supplement being added / edited in the bottom sheet
  customPrograms: [],
  favorites: new Set(),
  notes: new Map(),
  noteEdit: null,
  noteDraft: '',
  hold: null,
  exMap: new Map(),
  allExercises: [],
  draft: null,
  editing: null,
  prSet: new Set(),
  flash: null, // разова анімація відміченого підходу
  library: { sub: 'exercises', equip: 'dumbbells', group: 'all', part: null, query: '' },
  builder: null,
  calendar: { year: 2026, month: 0, selected: null },
  progress: { exerciseId: null, muscle: null, point: null, month: null },
  picker: null,
  cx: null,
  plate: null,
  pendingImport: null,
  confirmFn: null,
  modal: null,
  techEx: null,
  phaseMode: 'auto',
  phaseRaf: 0,
  timer: { endsAt: 0, total: 0, running: false, tick: 0, hideTimeout: 0 },
  wakeLock: null,
  audio: null,
  serverAvailable: false,
  lastExport: null,
  effort: null, // { uid, setId }: the finished set the effort bar asks about
  shortPlan: null, // { programId, dayId, minutes } of the «Мало часу» sheet
  photos: { list: null, pose: 'front', before: null, after: null, error: '' },
  share: null, // { kind, id | year, page, pages, style, title, name, file, url, canShare } of the open picture
  push: null, // { screen, value, goal, restEnds, restLeft, tick, result } of the push-up sheet
  move: null, // { from, to }: the workout being moved to another day
  review: null, // { offers, swaps } of the program review
  missedSkip: null, // 'YYYY-MM-DD': the missed workout the user decided to skip
  reviewSnooze: null, // 'YYYY-MM-DD': do not show the program review before this day
  photoForm: null, // { blob, w, h, url, pose, date }
  backupSnooze: null, // 'YYYY-MM-DD': do not show the backup reminder before this day
  folds: new Set(),
  openDone: new Set(), // exercises the user opened (finished and coming ones are collapsed by default)
  loaded: null, // plates on one side of the dumbbells after the last finished set; null — not known yet
  settingsFrom: 'workout', // the tab to go back to from the settings
  photosExport: null, // when the progress photos were last saved to a file
  cardioRun: null, // { uid, setId, startedAt, base, tick } while the cardio stopwatch runs
  bot: null, // Telegram-bot client (2.1.0); its device secret never leaves bot.js
};

// ================================================================ data

function getEx(id) {
  return state.exMap.get(id) || null;
}

function todayKey() {
  return calc.dateKey(new Date());
}

async function refreshData() {
  state.raw = await storage.loadAll();
  const live = (arr) => arr.filter((r) => !r.deletedAt);
  state.workouts = live(state.raw.workouts).map(calc.fixOneHand).sort((a, b) => (calc.workoutSortKey(a) < calc.workoutSortKey(b) ? 1 : -1));
  state.measurements = live(state.raw.measurements).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  state.supplements = live(state.raw.supplements || []).sort((a, b) => (a.times[0] < b.times[0] ? -1 : a.times[0] > b.times[0] ? 1 : a.name.localeCompare(b.name, 'uk')));
  state.supplementLogs = live(state.raw.supplementLogs || []);
  state.sleep = live(state.raw.sleep || []).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  state.customPrograms = live(state.raw.programs).sort((a, b) => a.name.localeCompare(b.name, 'uk'));
  state.favorites = new Set(live(state.raw.favorites).map((f) => f.exerciseId));
  state.notes = new Map(live(state.raw.notes || []).filter((n) => n.text).map((n) => [n.exerciseId, n.text]));
  state.exMap = new Map(EXERCISES.map((e) => [e.id, e]));
  for (const c of state.raw.customExercises) state.exMap.set(c.id, c);
  state.allExercises = EXERCISES.concat(live(state.raw.customExercises));
  // Any data change (workout, sleep, supplements, programs…) → queue a debounced bot sync.
  if (state.bot) state.bot.schedule('data').catch(() => {});
}

function allPrograms() {
  return PROGRAM_TEMPLATES.concat(state.customPrograms);
}

function ctx() {
  return {
    settings: state.settings,
    getEx,
    allExercises: state.allExercises,
    workouts: state.workouts,
    measurements: state.measurements,
    supplements: state.supplements,
    supplementLogs: state.supplementLogs,
    sleep: state.sleep,
    profileSub: state.profileSub,
    sleepForm: state.sleepForm || sleepFormFor(todayKey()),
    suppForm: state.suppForm,
    programs: allPrograms(),
    favorites: state.favorites,
    notes: state.notes,
    noteEdit: state.noteEdit,
    noteDraft: state.noteDraft,
    hold: state.hold,
    cardioRun: state.cardioRun,
    draft: state.draft,
    editing: state.editing,
    prSet: state.prSet,
    folds: state.folds,
    openDone: state.openDone,
    loaded: state.loaded,
    photosExport: state.photosExport,
    workoutScreen: state.workoutScreen,
    analytics: state.analytics,
    library: state.library,
    builder: state.builder,
    calendar: state.calendar,
    progress: state.progress,
    picker: state.picker,
    cx: state.cx,
    phaseMode: state.phaseMode,
    serverAvailable: state.serverAvailable,
    lastExport: state.lastExport,
    backupSnooze: state.backupSnooze,
    missedSkip: state.missedSkip,
    reviewSnooze: state.reviewSnooze,
    photos: state.photos,
    tg: state.bot ? state.bot.view() : null,
    today: todayKey(),
  };
}

// ============================================================= render

function renderView(tab = state.tab) {
  const el = byId(VIEW_IDS[tab]);
  if (!el) return;
  // Every change to the program constructor passes through here: keep an unsaved copy.
  if (tab === 'library') storage.saveBuilderDraft(state.builder);
  el.innerHTML = RENDERERS[tab](ctx());
}

function renderEditor() {
  const el = byId('set-editor');
  const html = state.tab === 'workout' && state.workoutScreen === 'active' ? ui.renderSetEditor(ctx()) : '';
  if (!el) return;
  el.innerHTML = html;
  el.hidden = !html;
  document.body.classList.toggle('editor-on', Boolean(html));
  renderEffort();
}

function render() {
  for (const [tab, id] of Object.entries(VIEW_IDS)) {
    setHidden(byId(id), tab !== state.tab);
  }
  for (const btn of qsa('#tabbar [data-tab]')) btn.setAttribute('aria-selected', String(btn.dataset.tab === (state.tab === 'settings' ? state.settingsFrom : state.tab)));
  renderView();
  renderEditor();
  tickElapsed();
  if (state.tab === 'profile' && !state.photos.list) loadPhotos();
}

/** «Як пішло?» above the rest timer. */
function renderEffort() {
  const el = byId('effort-bar');
  if (!el) return;
  const show = state.effort && state.tab === 'workout' && state.workoutScreen === 'active' && !state.editing;
  const html = show ? ui.renderEffortBar(ctx(), state.effort) : '';
  el.innerHTML = html;
  el.hidden = !html;
  document.body.classList.toggle('effort-on', Boolean(html));
}

let effortTimer = 0;
function askEffort(we, set, ex) {
  clearTimeout(effortTimer);
  const ask = state.settings.askEffort && ex && ex.measure !== 'cardio' && (set.type === 'N' || set.type === 'D');
  state.effort = ask ? { uid: we.uid, setId: set.id } : null;
  if (ask) effortTimer = setTimeout(hideEffort, 60000);
}

function hideEffort() {
  clearTimeout(effortTimer);
  state.effort = null;
  renderEffort();
}

// --------------------------------------------------------------- photos

async function loadPhotos() {
  try {
    for (const p of state.photos.list || []) URL.revokeObjectURL(p.url);
    state.photos.list = await photos.loadPhotos();
    state.photos.error = '';
  } catch (err) {
    state.photos.list = [];
    state.photos.error = `Фото недоступні в цьому браузері (${err.message}).`;
  }
  if (state.tab === 'profile' && !isEditingField()) renderView('profile');
}

// -------------------------------------------------------- workout picture

function dropShare() {
  if (state.share && state.share.url) URL.revokeObjectURL(state.share.url);
  state.share = null;
}

/** target: { kind: 'workout', id } or { kind: 'year', year, page }. */
async function openShare(target, style) {
  const share = { ...target, style, file: null, url: '', canShare: false };
  let data;
  let draw;
  if (target.kind === 'year') {
    const today = todayKey();
    const s = calc.yearSummary(state.workouts, getEx, target.year, today);
    if (!s) return;
    const cards = yearCards(s, { getEx, units: state.settings.units, until: ui.fmtDayMonth(today) });
    const card = cards.find((c) => c.id === target.page) || cards[0];
    ({ data, draw } = card);
    share.page = card.id;
    share.pages = cards.map((c) => [c.id, c.label]);
    share.title = `Підсумки ${target.year} року`;
    share.name = `fittrack-${target.year}-${card.id}.png`;
  } else {
    const w = state.workouts.find((x) => x.id === target.id);
    if (!w) return;
    data = cardData(w, {
      workouts: state.workouts, getEx, units: state.settings.units,
      head: ui.heroTitle(ui.workoutTitle(w, allPrograms()).title), date: ui.fmtDateLong(w.date),
    });
    share.name = `fittrack-${w.date}.png`;
  }
  dropShare();
  state.share = share;
  openModal(ui.modalShare(share), 'share');
  const file = await makeCard(data, style, share.name, draw);
  if (state.share !== share) return; // closed or another style meanwhile
  share.file = file;
  share.url = URL.createObjectURL(file);
  share.canShare = Boolean(navigator.canShare && navigator.canShare({ files: [file] }));
  openModal(ui.modalShare(share), 'share');
}

/** All workouts as an .xlsx file; full — with measurements, sleep and supplements. */
async function openTable(full) {
  const { workouts, measurements, sleep, supplements, supplementLogs } = state.raw;
  const programs = allPrograms();
  const sheets = buildSheets({ workouts, measurements, sleep, supplements, supplementLogs }, {
    getEx, units: state.settings.units, full, title: (w) => ui.workoutTitle(w, programs).title,
  });
  if (!sheets[0].rows.length) { toast('Спершу завершіть хоча б одне тренування.'); return; }
  dropShare();
  const share = { kind: 'table', full, name: `fittrack-${todayKey()}.xlsx`, sheets: sheets.map((s) => ({ name: s.name, rows: s.rows.length })), file: null, url: '', canShare: false };
  state.share = share;
  openModal(ui.modalTable(share), 'share');
  const file = await makeTable(sheets, share.name);
  if (state.share !== share) return;
  share.file = file;
  share.url = URL.createObjectURL(file);
  share.canShare = Boolean(navigator.canShare && navigator.canShare({ files: [file] }));
  openModal(ui.modalTable(share), 'share');
}

/** All progress photos as one .zip file. */
async function openPhotosFile() {
  dropShare();
  const share = { kind: 'photos', name: `fittrack-photos-${todayKey()}.zip`, count: 0, size: 0, madeAt: nowISO(), file: null, url: '', canShare: false };
  state.share = share;
  openModal(ui.modalPhotosFile(share), 'share');
  let made;
  try { made = await photos.photosArchive(share.name); } catch (err) { if (state.share === share) closeModal(); toast(`Не вдалося зібрати файл: ${err.message}`, 5000); return; }
  if (state.share !== share) return;
  share.file = made.file;
  share.count = made.count;
  share.size = made.file.size;
  share.url = URL.createObjectURL(made.file);
  share.canShare = Boolean(navigator.canShare && navigator.canShare({ files: [made.file] }));
  openModal(ui.modalPhotosFile(share), 'share');
}

async function photosSaved() {
  if (!state.share || state.share.kind !== 'photos') return;
  state.photosExport = state.share.madeAt;
  await storage.setMeta('photosExport', state.photosExport);
  renderView('profile');
}

async function onPhotosArchive(file) {
  if (!file) return;
  toast('Відновлюємо фото…', 20000);
  const { added, same, found } = await photos.restorePhotos(file);
  await loadPhotos();
  if (added) toast(`Відновлено ${added} фото${same ? `, ще ${same} уже були тут` : ''}`, 4000);
  else toast(same ? 'Усі фото з цього файлу вже є тут' : found ? 'Не вдалося прочитати фото з цього файлу' : 'У цьому файлі немає фото прогресу FitTrack', 5000);
}

function shareTarget() {
  const { kind, id, year, page } = state.share;
  return { kind, id, year, page };
}

async function sendShare() {
  const { file } = state.share || {};
  if (!file) return;
  try {
    await navigator.share({ files: [file] });
    await photosSaved();
  } catch (err) {
    if (err.name !== 'AbortError') toast('Не вдалося поділитися. Збережіть файл і надішліть його вручну.', 5000);
  }
}

function dropPhotoForm() {
  if (state.photoForm) URL.revokeObjectURL(state.photoForm.url);
  state.photoForm = null;
}

async function onPhotoFile(file) {
  if (!file) return;
  const { blob, w, h } = await photos.preparePhoto(file);
  dropPhotoForm();
  const last = (state.photos.list || []).filter((p) => p.date === todayKey()).map((p) => p.pose);
  const pose = (photos.POSES.find(([id]) => !last.includes(id)) || photos.POSES[0])[0];
  state.photoForm = { blob, w, h, url: URL.createObjectURL(blob), pose, date: todayKey() };
  openModal(ui.modalPhotoAdd(ctx(), state.photoForm), 'photo-add');
}

async function savePhotoForm() {
  const f = state.photoForm;
  if (!f) return;
  await photos.savePhoto(f);
  state.photos = { ...state.photos, pose: f.pose, before: null, after: null };
  dropPhotoForm();
  closeModal();
  await loadPhotos();
  toast('Фото збережено на цьому пристрої');
}

/** Redraw one card of the open screen instead of the whole screen. */
function renderPart(id, renderer) {
  const el = byId(id);
  if (el) el.outerHTML = renderer(ctx());
  else renderView();
}

/** Long lists: add the next portion before the user reaches the end. */
function growLists() {
  for (const box of qsa('[data-more]')) {
    if (!box.getClientRects().length) continue;
    while (box.getBoundingClientRect().bottom < window.innerHeight + 1200) {
      const html = ui.nextPortion(ctx(), box.dataset.more, box.childElementCount);
      if (!html) break;
      box.insertAdjacentHTML('beforeend', html);
    }
  }
}

function switchTab(tab) {
  if (!VIEW_IDS[tab]) return;
  state.tab = tab;
  render();
  window.scrollTo(0, 0);
}

function applyTheme() {
  document.documentElement.dataset.theme = state.settings.theme;
  const meta = qs('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', state.settings.theme === 'dark' ? '#1b1e23' : '#e9edf2');
}

function updateNetStatus() {
  // Shown discreetly next to each screen's date (CSS), announced via the live region.
  const offline = !navigator.onLine;
  document.body.classList.toggle('offline', offline);
  byId('net-status').textContent = offline ? 'Офлайн — дані зберігаються на пристрої' : '';
}

// ============================================================== toast

let toastTimer = 0;
function toast(text, ms = 2400, kind = '') {
  const el = byId('toast');
  if (!el) return;
  el.textContent = text;
  el.className = kind; // 'pr' — помаранчевий тост рекорду
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

// ============================================================== modal

function openModal(html, kind) {
  const el = byId('modal');
  if (!el) return;
  const refresh = !el.hidden && state.modal === kind; // same sheet re-rendered: no slide-in again
  el.innerHTML = html;
  el.hidden = false;
  if (refresh) { const sheet = qs('.modal-sheet', el); if (sheet) sheet.classList.add('no-anim'); }
  state.modal = kind;
  const first = qs('.modal-body input, .modal-body button, .modal-foot button', el);
  if (first && kind !== 'tech' && !refresh) first.focus({ preventScroll: true });
}

function closeModal() {
  const el = byId('modal');
  if (el) { el.hidden = true; el.innerHTML = ''; }
  state.modal = null;
  state.picker = null;
  state.plate = null;
  state.techEx = null;
  state.confirmFn = null;
  state.move = null;
  state.review = null;
  dropPush();
  dropPhotoForm();
  dropShare();
  cancelAnimationFrame(state.phaseRaf);
  state.phaseRaf = 0;
}

/** Native-style bottom sheet: drag the grabber / title down to dismiss. */
function initSheetDrag() {
  const modal = byId('modal');
  let drag = null;
  modal.addEventListener('pointerdown', (e) => {
    const sheet = e.target.closest && e.target.closest('.modal-sheet');
    if (!sheet || e.button > 0) return;
    const onHead = e.target.closest('.modal-head') && !e.target.closest('button');
    const onGrabber = e.target === sheet && e.clientY - sheet.getBoundingClientRect().top < 28;
    if (!onHead && !onGrabber) return;
    drag = { sheet, id: e.pointerId, y0: e.clientY, t0: performance.now(), dy: 0 };
    sheet.classList.remove('settling');
    sheet.classList.add('dragging');
    try { e.target.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  modal.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.dy = Math.max(0, e.clientY - drag.y0);
    drag.sheet.style.transform = `translateY(${drag.dy}px)`;
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { sheet, dy, t0 } = drag;
    drag = null;
    sheet.classList.remove('dragging');
    sheet.classList.add('settling');
    const velocity = dy / Math.max(1, performance.now() - t0);
    if (dy > 110 || (dy > 30 && velocity > 0.6)) {
      sheet.style.transform = 'translateY(100%)';
      setTimeout(() => { if (sheet.isConnected) closeModal(); }, 200);
    } else {
      sheet.style.transform = '';
    }
  };
  modal.addEventListener('pointerup', end);
  modal.addEventListener('pointercancel', end);
}

// ===================================================== offline animations

const MEDIA_CACHE = 'fittrack-media-v1';

async function saveMediaOffline(button) {
  if (!('caches' in window)) { toast('Цей браузер не вміє зберігати анімації офлайн'); return; }
  if (!navigator.onLine) { toast('Підключіться до інтернету (краще Wi-Fi) і спробуйте ще раз'); return; }
  const urls = allMediaUrls().filter((u) => u.startsWith(`${MEDIA_HOST}/`));
  const cache = await caches.open(MEDIA_CACHE);
  let done = 0;
  let failed = 0;
  if (button) button.disabled = true;
  const queue = urls.slice();
  const worker = async () => {
    while (queue.length) {
      const url = queue.shift();
      try {
        if (!(await cache.match(url))) {
          const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
          if (!res.ok) throw new Error(String(res.status));
          await cache.put(url, res);
        }
      } catch { failed += 1; }
      done += 1;
      if (button) button.textContent = `Збереження… ${Math.round((done / urls.length) * 100)}%`;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (button) { button.disabled = false; button.textContent = 'Зберегти всі анімації на телефон'; }
  toast(failed ? `Збережено ${urls.length - failed} з ${urls.length}. Спробуйте ще раз для решти.` : 'Усі анімації збережено — працюватимуть без інтернету', 4000);
}

// ========================================================= weekly plan

function activeProgramObj() {
  const programs = allPrograms();
  return programs.find((p) => p.id === state.settings.activeProgramId) || programs[0] || null;
}

function openDayPlan(key) {
  const plan = calc.planForDate(key, state.settings, activeProgramObj());
  state.dayEdit = { date: key, choice: plan.train ? (plan.day ? plan.day.id : 'rest') : 'rest', scope: 'once' };
  openModal(ui.modalDayPlan(ctx(), state.dayEdit), 'dayplan');
}

function saveDayPlan() {
  const edit = state.dayEdit;
  if (!edit) return;
  const s = state.settings;
  const dow = calc.parseDateKey(edit.date).getDay();
  const overrides = { ...s.planOverrides };
  if (edit.scope === 'always') {
    const dayPlan = { ...s.dayPlan };
    let schedule = s.schedule.filter((x) => x !== dow);
    if (edit.choice === 'rest') delete dayPlan[String(dow)];
    else { dayPlan[String(dow)] = edit.choice; schedule = schedule.concat(dow); }
    delete overrides[edit.date];
    saveSettings({ schedule, dayPlan, planOverrides: overrides });
    toast('Розклад на кожен тиждень оновлено');
  } else {
    delete overrides[edit.date];
    const base = calc.planForDate(edit.date, { ...s, planOverrides: overrides }, activeProgramObj());
    const baseChoice = base.train ? (base.day ? base.day.id : 'rest') : 'rest';
    if (edit.choice !== baseChoice) overrides[edit.date] = edit.choice;
    saveSettings({ planOverrides: overrides });
    toast('План на цей день змінено');
  }
  state.dayEdit = null;
  closeModal();
  renderView(state.tab);
}

// ------------------------------------------------------ push-up plan

const showPush = () => openModal(ui.modalPushups(ctx(), state.push), 'push');
const pushPlan = () => state.settings.pushups;
const savePush = (patch) => saveSettings({ pushups: { ...pushPlan(), ...patch } });

function dropPush() {
  if (!state.push) return;
  clearInterval(state.push.tick);
  state.push = null;
  if (!state.draft) releaseWakeLock();
}

function openPush() {
  const p = pushPlan();
  if (!p) {
    // The best set of ordinary push-ups from the history, if there is one.
    const known = calc.personalRecords(state.workouts, getEx).find((r) => r.exerciseId === 'bw-pushup');
    state.push = ui.pushDefaults(known && known.weight === 0 ? known.volume : 0);
  } else if (p.current && p.current.date === todayKey()) {
    state.push = { screen: 'set', value: p.current.plan[p.current.sets.length] };
    requestWakeLock();
  } else {
    state.push = { screen: 'plan' };
  }
  showPush();
}

function beginPush() {
  const { next } = pushState(pushPlan(), todayKey());
  savePush({ current: { date: todayKey(), kind: next.kind, plan: next.plan, sets: [], plus: next.plus } });
  state.push = { screen: 'set', value: next.plan[0], rest: next.rest };
  ensureAudio();
  requestWakeLock();
  showPush();
}

function finishPushSet() {
  const p = pushPlan();
  const cur = p && p.current;
  if (!cur) return;
  const sets = [...cur.sets, Math.max(0, Math.round(Number(state.push.value) || 0))];
  if (sets.length < cur.plan.length) {
    const { next } = pushState(p, todayKey()); // the log has not changed yet, so this is the workout in progress
    savePush({ current: { ...cur, sets } });
    clearInterval(state.push.tick);
    state.push = { screen: 'rest', value: cur.plan[sets.length], restEnds: Date.now() + next.rest * 1000, restLeft: next.rest };
    state.push.tick = setInterval(tickPush, 250);
    showPush();
    return;
  }
  if (cur.kind === 'test' && !sets[0]) { toast('Введіть, скільки віджимань вийшло.'); return; }
  const result = { ...cur, sets };
  savePush({ log: [...p.log, result], current: null });
  if (!state.draft) releaseWakeLock();
  vibrate([60, 60, 120]);
  state.push = { screen: 'end', result };
  showPush();
  renderView('workout');
}

function tickPush() {
  const push = state.push;
  if (!push || push.screen !== 'rest') return;
  const left = Math.max(0, Math.ceil((push.restEnds - Date.now()) / 1000));
  if (left !== push.restLeft) {
    push.restLeft = left;
    const el = qs('#modal [data-role="push-rest"]');
    if (el) el.textContent = calc.fmtClock(left);
  }
  if (left <= 0) { beep(); vibrate([200, 100, 200]); endPushRest(); }
}

function endPushRest() {
  clearInterval(state.push.tick);
  state.push = { screen: 'set', value: state.push.value };
  showPush();
}

function openMove(from) {
  const program = activeProgramObj();
  const targets = calc.moveTargets(from, state.settings, program, state.workouts, todayKey());
  const best = targets.find((t) => t.free) || targets[0];
  state.move = { from, to: best ? best.key : null };
  openModal(ui.modalMove(ctx(), state.move), 'move');
}

function saveMove() {
  const { from, to } = state.move || {};
  const result = from && to ? calc.moveWorkout(from, to, state.settings, activeProgramObj(), state.workouts) : null;
  if (!result) return;
  saveSettings({ planOverrides: result.overrides });
  state.move = null;
  closeModal();
  renderView(state.tab);
  toast(to === todayKey() ? 'Перенесено на сьогодні' : `Перенесено на ${ui.fmtDayTo(to)}`, 3000);
}

function openReview() {
  const offers = ui.reviewOffers(ctx());
  // The first suggestion is already chosen: one tap applies everything.
  const swaps = Object.fromEntries(Object.entries(offers).map(([id, list]) => [id, list.length ? list[0].id : '']));
  state.review = { offers, swaps };
  openModal(ui.modalReview(ctx(), state.review), 'review');
}

function keepProgram() {
  const program = activeProgramObj();
  if (program) saveSettings({ programReview: { id: program.id, since: todayKey() } });
  closeModal();
  renderView(state.tab);
  toast('Програма без змін. Наступний огляд через 8 тижнів.', 3500);
}

/** Swap the chosen exercises. A template is never changed: the user gets an own copy with the same day ids. */
async function applyReview() {
  const program = activeProgramObj();
  const swaps = Object.fromEntries(Object.entries((state.review || {}).swaps || {}).filter(([, to]) => to));
  const chosen = Object.values(swaps);
  if (!program || !chosen.length) return;
  if (new Set(chosen).size !== chosen.length) { toast('Одну вправу вибрано двічі. Виберіть різні заміни.', 3500); return; }
  const next = calc.swapExercises(program, swaps);
  const own = state.customPrograms.some((p) => p.id === program.id);
  const saved = { id: own ? program.id : `p-${uid()}`, name: own ? program.name : `${program.name} (оновлена)`.slice(0, 80), description: program.description || '', days: next.days, deletedAt: null };
  await storage.saveRecord('programs', saved);
  saveSettings({ activeProgramId: saved.id, programReview: { id: saved.id, since: todayKey() } });
  await refreshData();
  closeModal();
  renderView(state.tab);
  toast(`Замінено вправ: ${chosen.length}. Нова програма вже активна.`, 3500);
}

function resetDayPlan() {
  const edit = state.dayEdit;
  if (!edit) return;
  const overrides = { ...state.settings.planOverrides };
  delete overrides[edit.date];
  saveSettings({ planOverrides: overrides });
  state.dayEdit = null;
  closeModal();
  renderView(state.tab);
}

function confirmModal(opts, fn) {
  openModal(ui.modalConfirm(opts), 'confirm');
  state.confirmFn = fn;
}

// ============================================================== draft

function newSet(ex, base = {}) {
  return {
    id: uid(),
    type: base.type || 'N',
    weight: base.weight || 0,
    reps: base.reps || 0,
    ...(ex && ex.measure === 'cardio' && Number(base.dist) > 0 ? { dist: Number(base.dist) } : {}),
    ...(ex && ex.measure === 'cardio' && Number(base.level) > 0 ? { level: Number(base.level) } : {}),
    completed: false,
    inputMode: state.settings.dumbbellInputMode,
    dumbbellMode: ex ? ex.dumbbellMode : null,
  };
}

/** Weight of a past set expressed in the current dumbbell input mode. */
function carryWeight(prevSet, ex) {
  if (!prevSet) return 0;
  return calc.weightInMode(prevSet, ex && ex.dumbbellMode === 'pair' ? state.settings.dumbbellInputMode : prevSet.inputMode);
}

function buildExerciseEntry(ex, setsCount = 3, repsTarget = 10) {
  const prev = calc.lastPerformance(state.workouts, ex.id, null);
  const prevWorking = prev ? prev.sets.filter((s) => s.type !== 'W') : [];
  const sets = [];
  if (ex.measure === 'cardio') {
    // One cardio session = one entry: minutes and kilometres, prefilled from last time.
    const p = prevWorking[0] || null;
    sets.push(newSet(ex, { reps: p ? Math.round(calc.cardioSeconds(p) / 60) : (repsTarget > 10 ? repsTarget : 20), dist: p ? p.dist : 0, level: p ? p.level : 0 }));
    return { uid: uid(), exerciseId: ex.id, ss: null, sets };
  }
  for (let i = 0; i < setsCount; i += 1) {
    const p = prevWorking[i] || prevWorking[prevWorking.length - 1] || null;
    sets.push(newSet(ex, { weight: carryWeight(p, ex), reps: p ? p.reps : repsTarget }));
  }
  return { uid: uid(), exerciseId: ex.id, ss: null, sets };
}

function makeDraft(name, exercises, programId = null, dayId = null) {
  const ts = nowISO();
  return { id: uid(), date: todayKey(), name, startedAt: ts, finishedAt: null, programId, dayId, notes: '', exercises, updatedAt: ts, deletedAt: null };
}

function beginDraft(draft) {
  state.openDone.clear();
  state.loaded = null;
  state.draft = draft;
  state.editing = null;
  persistDraft();
  requestWakeLock();
  state.tab = 'workout';
  state.workoutScreen = 'active';
  render();
  window.scrollTo(0, 0);
}

function withDraftCheck(fn) {
  if (!state.draft) { fn(); return; }
  const text = state.draft.edit
    ? 'Ви виправляєте минуле тренування і ще не зберегли зміни. Почати нове без збереження? Саме тренування залишиться як було.'
    : 'У вас уже є незавершене тренування. Замінити його новим? Поточні дані буде втрачено.';
  confirmModal({ title: state.draft.edit ? 'Незбережені зміни' : 'Активне тренування', text, confirmLabel: state.draft.edit ? 'Почати нове' : 'Замінити', danger: true }, () => {
    storage.clearDraft();
    state.draft = null;
    fn();
  });
}

function startEmpty(firstEx = null) {
  withDraftCheck(() => beginDraft(makeDraft('Тренування', firstEx ? [buildExerciseEntry(firstEx)] : [])));
}

/** First warm-up set (~50 % of the working weight) for a program day that plans one; 12 reps with an empty bar/handle when there is no history yet. */
function plannedWarmupSet(entry, ex) {
  const mode = state.settings.dumbbellInputMode;
  const ref = entry.sets.find((s) => s.type !== 'W' && Number(s.weight) > 0);
  const base = ref ? calc.weightInMode(ref, ex.dumbbellMode === 'pair' ? mode : ref.inputMode) : 0;
  if (base > 0) {
    const sample = { dumbbellMode: ex.dumbbellMode, inputMode: mode };
    const step = calc.gymStepKg(ex, sample, state.settings);
    const minWeight = ex.equipment === 'barbell' ? state.settings.barbellKg : 0;
    const first = calc.warmupSets(base, step, minWeight, calc.gymLoads(ex, sample, state.settings))[0];
    if (first) return newSet(ex, { type: 'W', weight: first.weight, reps: 12 });
  }
  return newSet(ex, { type: 'W', weight: 0, reps: 12 });
}

/** Pre-fill the weight suggested by the progression (up or down); reps start from what is realistic. */
function applyAdvice(entry, ex) {
  const prev = calc.lastPerformance(state.workouts, ex.id, null);
  const tip = calc.progressionAdvice(ex, entry.target, prev && prev.sets, state.settings);
  if (!tip || (tip.kind !== 'up' && tip.kind !== 'down')) return;
  for (const s of entry.sets) { s.weight = tip.next; s.reps = Math.max(1, tip.reps); }
}

function startProgramDay(programId, dayId, minutes = 0) {
  const program = allPrograms().find((p) => p.id === programId);
  const day = program && program.days.find((d) => d.id === dayId);
  if (!day) return;
  withDraftCheck(() => {
    const ssSuffix = uid().slice(0, 6);
    const plan = minutes ? calc.shortenDay(day.exercises, minutes, getEx, state.settings).list : day.exercises;
    const exercises = plan.map((x) => {
      const ex = getEx(x.exerciseId);
      if (!ex) return null;
      const entry = buildExerciseEntry(ex, x.sets, x.repsMax);
      if (ex.measure !== 'cardio') {
        entry.target = { sets: x.sets, min: x.repsMin, max: x.repsMax };
        applyAdvice(entry, ex);
      }
      // Program days may pre-link exercises into a superset (same `ss` tag on neighbours).
      if (x.ss) entry.ss = `${x.ss}-${ssSuffix}`;
      if (x.warmup && ex.measure !== 'cardio') entry.sets.unshift(plannedWarmupSet(entry, ex));
      return entry;
    }).filter(Boolean);
    beginDraft(makeDraft(`${program.name}: ${day.name}`, calc.normalizeSupersets(exercises), program.id, day.id));
  });
}

function repeatWorkout(id) {
  const src = state.workouts.find((w) => w.id === id);
  if (!src) return;
  withDraftCheck(() => {
    const exercises = src.exercises.map((we) => {
      const ex = getEx(we.exerciseId);
      if (!ex) return null;
      return {
        uid: uid(),
        exerciseId: we.exerciseId,
        ss: we.ss || null,
        ...(we.target ? { target: we.target } : {}),
        sets: we.sets.map((s) => newSet(ex, { type: s.type, weight: carryWeight(s, ex), reps: s.reps })),
      };
    }).filter(Boolean);
    beginDraft(makeDraft(src.name, exercises, src.programId, src.dayId));
  });
}

function persistDraft() {
  if (!state.draft) return;
  state.draft.exercises = calc.normalizeSupersets(state.draft.exercises);
  state.draft.updatedAt = nowISO();
  storage.saveDraft(state.draft);
  state.prSet = calc.detectPRs(state.draft, state.workouts, getEx);
}

function findSet(uidValue, setId) {
  const we = state.draft && state.draft.exercises.find((e) => e.uid === uidValue);
  const set = we && we.sets.find((s) => s.id === setId);
  return { we, set };
}

function currentEditing() {
  if (!state.editing) return { we: null, set: null };
  return findSet(state.editing.uid, state.editing.setId);
}

function prevSetFor(we, set) {
  const prev = calc.lastPerformance(state.workouts, we.exerciseId, state.draft.id);
  return prev ? calc.matchPrevSet(we.sets, we.sets.indexOf(set), prev.sets) : null;
}

function afterDraftChange({ editor = true } = {}) {
  persistDraft();
  renderView('workout');
  tickElapsed();
  if (editor) renderEditor();
}

const SET_CYCLE = { W: 'N', N: 'D', D: 'F', F: 'W' };

/** After a set with plate-loaded dumbbells its plates are what is on them now. */
function loadPlates(set, ex) {
  if (!calc.usesDbPlates(ex, state.settings)) return;
  const kg = calc.weightInMode(set, 'single');
  const { exact, perSide } = calc.dumbbellPlates(kg, ex, state.settings, state.loaded || []);
  if (kg > 0) state.loaded = exact ? perSide : null;
}

/** The same after a restart of the app or a change of the plates: go through the finished sets again. */
function reloadPlates() {
  state.loaded = null;
  if (!state.draft || state.draft.edit) return;
  for (const we of state.draft.exercises) for (const set of we.sets) if (set.completed) loadPlates(set, getEx(we.exerciseId));
}

function completeSet(we, set) {
  const before = state.prSet.has(set.id);
  set.completed = true;
  persistDraft();
  const ex = getEx(we.exerciseId);
  if (state.cardioRun && state.cardioRun.setId === set.id) stopCardioRun();
  loadPlates(set, ex);
  const next = calc.nextStep(state.draft.exercises, we.uid, we.sets.indexOf(set));
  if (next && next.uid !== we.uid) state.openDone.add(next.uid);
  if (state.draft.edit) { vibrate(10); return; } // a past workout: no rest, no questions
  if (ex && ex.measure === 'cardio') {
    // No rest timer after cardio.
  } else if (!calc.nextStep(state.draft.exercises, we.uid, we.sets.indexOf(set))) {
    stopRest(); // the last set of the workout: nothing to rest for
  } else if (calc.shouldStartRest(state.draft.exercises, we.uid)) {
    const ss = calc.supersetInfo(state.draft.exercises, we.uid);
    startRest(calc.restSeconds(ex, state.settings, Boolean(ss && ss.inSuperset)));
  } else {
    const info = calc.supersetInfo(state.draft.exercises, we.uid);
    const nextEx = getEx(state.draft.exercises[info.start + info.position + 1].exerciseId);
    toast(`Суперсет: далі ${nextEx ? nextEx.name : 'наступна вправа'}`, 1800);
  }
  const isPr = !before && state.prSet.has(set.id);
  state.flash = { setId: set.id, pr: isPr }; // разова анімація рядка після рендеру
  if (isPr) {
    toast('Новий особистий рекорд!', 3000, 'pr');
    vibrate([60, 40, 60]);
  } else {
    vibrate(15);
  }
  askEffort(we, set, ex);
}

/** Програє анімацію «підхід виконано» / «рекорд» один раз (класи, без inline-стилів — CSP). */
/**
 * After a finished set bring the next one into view: nothing moves inside one exercise, but a superset
 * partner, the next exercise or (when everything is done) the «finish» button is scrolled to.
 */
function moveToNext(we, set) {
  if (!state.draft || state.draft.edit || state.tab !== 'workout') return;
  const next = calc.nextStep(state.draft.exercises, we.uid, we.sets.indexOf(set));
  if (next && next.uid === we.uid) return;
  const view = byId(VIEW_IDS.workout);
  const row = next ? qs(`.check-btn[data-set="${CSS.escape(next.setId)}"]`, view) : null;
  const target = next ? row && row.closest('.ex-card') : qs('[data-action="finish-workout"]', view);
  if (!target) return;
  const header = qs('.wk-header', view);
  const top = header ? header.offsetHeight + (parseFloat(getComputedStyle(header).top) || 0) + 12 : 12;
  const bottom = window.innerHeight - 170 - (state.effort ? 96 : 0); // tab bar, rest timer, «як пішло?»
  const start = target.getBoundingClientRect().top;
  let delta = start - top;
  // A long card: its next set matters more than its title.
  if (row) delta = Math.max(delta, row.getBoundingClientRect().bottom + 16 - bottom);
  if (!next) delta = target.getBoundingClientRect().bottom + 16 - bottom;
  const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: Math.max(0, window.scrollY + delta), behavior: calm ? 'auto' : 'smooth' });
}

/** Open or close a card: the one that was tapped stays where it is, even if another one above it closes. */
function toggleCard(el) {
  const cards = () => qsa('.ex-card', byId(VIEW_IDS.workout));
  const i = cards().indexOf(el.closest('.ex-card'));
  const before = i < 0 ? 0 : cards()[i].getBoundingClientRect().top;
  renderView('workout');
  tickElapsed();
  const card = cards()[i];
  if (!card) return;
  const header = qs('.wk-header', byId(VIEW_IDS.workout));
  const min = header ? header.offsetHeight + 20 : 12;
  window.scrollBy(0, card.getBoundingClientRect().top - Math.max(before, min));
}

function playSetFlash() {
  const f = state.flash;
  state.flash = null;
  if (!f) return;
  const btn = document.querySelector(`.check-btn[data-set="${CSS.escape(f.setId)}"]`);
  const row = btn && btn.closest('.set-row');
  if (!row) return;
  row.classList.add('just-done');
  if (f.pr) row.classList.add('just-pr');
  setTimeout(() => row.classList.remove('just-done', 'just-pr'), 1200);
}

// ===================================================== cardio stopwatch

function toggleCardioRun(uidValue, setId) {
  const running = state.cardioRun;
  if (running && running.setId === setId) { stopCardioRun(); afterDraftChange(); return; }
  if (running) stopCardioRun();
  const { set } = findSet(uidValue, setId);
  if (!set) return;
  stopRest();
  state.cardioRun = { uid: uidValue, setId, startedAt: Date.now(), base: calc.cardioSeconds(set), tick: 0 };
  state.cardioRun.tick = setInterval(tickCardioRun, 1000);
  requestWakeLock();
  renderView('workout');
}

function cardioElapsed(run) {
  return run.base + Math.floor((Date.now() - run.startedAt) / 1000);
}

function tickCardioRun() {
  const run = state.cardioRun;
  if (!run) return;
  const seconds = cardioElapsed(run);
  const clock = qs(`#${VIEW_IDS.workout} [data-action="cardio-timer"][data-set="${run.setId}"] [data-role="cardio-clock"]`);
  if (clock) clock.textContent = calc.fmtClock(seconds);
  const input = qs(`#${VIEW_IDS.workout} [data-input="row-reps"][data-set="${run.setId}"]`);
  if (input) input.value = String(Math.floor(seconds / 60));
  if (seconds % 30 === 0) writeCardioTime(run, seconds);
}

function writeCardioTime(run, seconds) {
  const { set } = findSet(run.uid, run.setId);
  if (!set) return;
  set.sec = Math.min(86400, seconds);
  set.reps = Math.min(3600, Math.round(seconds / 60));
  persistDraft();
}

/** Stop the stopwatch and save the elapsed time into the set. */
function stopCardioRun() {
  const run = state.cardioRun;
  if (!run) return;
  clearInterval(run.tick);
  state.cardioRun = null;
  writeCardioTime(run, cardioElapsed(run));
}

function stepSetField(set, field, delta) {
  if (field === 'weight') {
    const cur = calc.toDisplay(set.weight || 0, state.settings.units);
    set.weight = Math.max(0, Math.min(1000, calc.fromDisplay(calc.round(cur + delta, 2), state.settings.units)));
    set.inputMode = set.inputMode || state.settings.dumbbellInputMode;
  } else {
    set.reps = Math.max(0, Math.min(3600, (Number(set.reps) || 0) + delta));
  }
}

/** Patch the sticky header numbers without re-rendering (keeps input focus). */
function refreshWorkoutStats() {
  if (!state.draft) return;
  const stats = calc.workoutStats(state.draft, getEx);
  const box = qs(`#${VIEW_IDS.workout} .wk-stats`);
  if (!box) return;
  const vals = qsa('.wk-stat b', box);
  if (vals[0]) vals[0].textContent = calc.fmtTonnage(stats.tonnage, state.settings.units);
  if (vals[1]) vals[1].textContent = String(stats.sets);
  if (vals[2]) vals[2].textContent = String(state.prSet.size);
}

function commitEditing() {
  const { we, set } = currentEditing();
  if (!we || !set) { state.editing = null; renderEditor(); return; }
  if (!set.completed) completeSet(we, set);
  const ex = getEx(we.exerciseId);
  // Reps are logged inline in the set rows; only timed holds chain to the next set's timer.
  state.editing = ex && ex.measure === 'time'
    ? calc.nextSetTarget(state.draft.exercises, we.uid, we.sets.indexOf(set))
    : null;
  state.openDone.delete(we.uid);
  afterDraftChange();
  moveToNext(we, set);
}

// --------------------------------------------- correcting a past workout

function startEdit(id) {
  const w = state.workouts.find((x) => x.id === id);
  if (!w) return;
  if (state.draft) {
    if (state.draft.id === id) { state.tab = 'workout'; state.workoutScreen = 'active'; render(); window.scrollTo(0, 0); return; }
    toast(state.draft.edit ? 'Спочатку збережіть або скасуйте попереднє виправлення' : 'Спочатку завершіть поточне тренування', 4000);
    return;
  }
  const copy = structuredClone(w);
  state.openDone.clear();
  state.draft = { ...copy, finishedAt: null, edit: { minutes: calc.workoutStats(w, getEx).minutes } };
  state.editing = null;
  persistDraft();
  state.tab = 'workout';
  state.workoutScreen = 'active';
  render();
  window.scrollTo(0, 0);
}

function closeEdit(date) {
  if (state.cardioRun) { clearInterval(state.cardioRun.tick); state.cardioRun = null; }
  stopHold(false);
  storage.clearDraft();
  state.draft = null;
  state.editing = null;
  state.effort = null;
  state.workoutScreen = 'home';
  state.prSet = new Set();
  const [y, m] = date.split('-').map(Number);
  state.calendar = { year: y, month: m - 1, selected: date };
  state.analytics = 'calendar';
  state.tab = 'progress';
  render();
  window.scrollTo(0, 0);
}

function scrollToMonth() {
  const el = qs('#month');
  if (el) el.scrollIntoView({ block: 'start' });
}

function saveEdit() {
  const d = state.draft;
  if (!d || !d.edit) return;
  if (state.cardioRun) stopCardioRun();
  const original = state.workouts.find((w) => w.id === d.id);
  if (!original) { toast('Це тренування вже видалено'); closeEdit(d.date); return; }
  const sets = d.exercises.flatMap((e) => e.sets);
  if (!sets.some((s) => s.completed)) { toast('Немає жодного виконаного підходу. Щоб прибрати тренування, видаліть його в календарі.', 5000); return; }
  const save = async () => {
    try {
      const saved = await storage.saveRecord('workouts', calc.correctedWorkout(d, original, getEx));
      await refreshData();
      closeEdit(saved.date);
      toast('Зміни збережено, рекорди перераховано');
    } catch (err) {
      toast(`Не вдалося зберегти: ${err.message}`, 5000);
    }
  };
  const pending = sets.filter((s) => !s.completed).length;
  if (!pending) return save();
  return confirmModal({ title: 'Зберегти зміни', text: `Підходи без позначки ✓ (${pending}) не буде збережено. Продовжити?`, confirmLabel: 'Зберегти' }, save);
}

function cancelEdit() {
  const d = state.draft;
  if (!d || !d.edit) return;
  const original = state.workouts.find((w) => w.id === d.id);
  const same = original && JSON.stringify(cleanCopy(calc.correctedWorkout(d, original, getEx))) === JSON.stringify(cleanCopy(original));
  if (!original || same) { closeEdit(original ? original.date : d.date); return; }
  confirmModal({ title: 'Скасувати зміни', text: 'Тренування залишиться таким, як було до виправлення.', confirmLabel: 'Скасувати зміни', danger: true }, () => closeEdit(original.date));
}

const cleanCopy = (w) => ({ ...cleanWorkout(w), updatedAt: '' });

async function finishWorkout() {
  const d = state.draft;
  if (!d) return;
  if (state.cardioRun) stopCardioRun();
  const completedSets = d.exercises.reduce((n, e) => n + e.sets.filter((s) => s.completed).length, 0);
  if (!completedSets) {
    toast('Немає виконаних підходів — позначте хоча б один ✓');
    return;
  }
  const pending = d.exercises.reduce((n, e) => n + e.sets.filter((s) => !s.completed).length, 0);
  const text = pending
    ? `Невиконані підходи (${pending}) не буде збережено. Завершити тренування?`
    : 'Зберегти тренування в історію?';
  confirmModal({ title: 'Завершити тренування', text, confirmLabel: 'Завершити' }, async () => {
    const w = {
      ...d,
      finishedAt: nowISO(),
      exercises: d.exercises.map((e) => ({ ...e, sets: e.sets.filter((s) => s.completed) })).filter((e) => e.sets.length),
    };
    try {
      const prs = calc.detectPRs(w, state.workouts, getEx);
      const prNames = [];
      for (const e of w.exercises) {
        if (e.sets.some((s) => prs.has(s.id))) prNames.push((getEx(e.exerciseId) || { name: e.exerciseId }).name);
      }
      const saved = await storage.saveRecord('workouts', w);
      await refreshData();
      // From here on nothing waits: a tap must never meet a screen without its draft.
      storage.clearDraft();
      state.draft = null;
      state.editing = null;
      state.effort = null;
      state.workoutScreen = 'home';
      state.prSet = new Set();
      stopRest();
      releaseWakeLock();
      render();
      openModal(ui.modalFinish(ctx(), saved, prNames), 'finish');
    } catch (err) {
      toast(`Не вдалося зберегти: ${err.message}`, 5000);
    }
  });
}

function discardWorkout() {
  confirmModal({ title: 'Скасувати тренування', text: 'Усі дані поточного тренування буде видалено. Продовжити?', confirmLabel: 'Видалити', danger: true }, () => {
    if (state.cardioRun) { clearInterval(state.cardioRun.tick); state.cardioRun = null; }
    storage.clearDraft();
    state.draft = null;
    state.editing = null;
    state.workoutScreen = 'home';
    state.prSet = new Set();
    stopRest();
    releaseWakeLock();
    render();
  });
}

function addExerciseToDraft(ex) {
  if (!state.draft) { startEmpty(ex); return; }
  const entry = buildExerciseEntry(ex);
  state.draft.exercises.push(entry);
  state.openDone.add(entry.uid);
  persistDraft();
  state.tab = 'workout';
  state.workoutScreen = 'active';
  render();
  const added = qs(`#${VIEW_IDS.workout} [data-action="set-add"][data-uid="${CSS.escape(entry.uid)}"]`);
  if (added) added.closest('.ex-card').scrollIntoView({ block: 'center' });
  toast(`Додано: ${ex.name}`);
}

function replaceSuggestions(ex) {
  const list = [];
  const push = (e) => { if (e && e.id !== ex.id && !list.includes(e)) list.push(e); };
  ex.alternatives.forEach((id) => push(getEx(id)));
  state.allExercises.filter((e) => e.group === ex.group && e.primary.some((m) => ex.primary.includes(m))).forEach(push);
  return list.slice(0, 8);
}

// ========================================================= rest timer

function ensureAudio() {
  if (state.audio) {
    if (state.audio.state === 'suspended') state.audio.resume().catch(() => {});
    return state.audio;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try { state.audio = new AC(); } catch { state.audio = null; }
  return state.audio;
}

function beep() {
  if (!state.settings.sound) return;
  const ac = ensureAudio();
  if (!ac) return;
  const t0 = ac.currentTime + 0.02;
  [0, 0.28, 0.56].forEach((offset, i) => {
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = 'sine';
    osc.frequency.value = i === 2 ? 1320 : 880;
    gain.gain.setValueAtTime(0.0001, t0 + offset);
    gain.gain.exponentialRampToValueAtTime(0.35, t0 + offset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + offset + 0.2);
    osc.connect(gain).connect(ac.destination);
    osc.start(t0 + offset);
    osc.stop(t0 + offset + 0.22);
  });
}

function vibrate(pattern) {
  if (state.settings.vibration && navigator.vibrate) {
    try { navigator.vibrate(pattern); } catch { /* unsupported */ }
  }
}

function startRest(seconds) {
  const t = state.timer;
  clearTimeout(t.hideTimeout);
  t.total = seconds;
  t.endsAt = Date.now() + seconds * 1000;
  t.running = true;
  setHidden(byId('rest-timer'), false);
  byId('rest-timer').classList.remove('done');
  byId('rt-label').textContent = 'Відпочинок';
  document.body.classList.add('timer-on');
  clearInterval(t.tick);
  t.tick = setInterval(tickRest, 250);
  tickRest();
}

function tickRest() {
  const t = state.timer;
  if (!t.running) return;
  const left = Math.max(0, (t.endsAt - Date.now()) / 1000);
  byId('rt-time').textContent = calc.fmtClock(Math.ceil(left));
  byId('rt-fill').style.width = `${t.total ? Math.min(100, (left / t.total) * 100) : 0}%`;
  if (left <= 0) {
    t.running = false;
    clearInterval(t.tick);
    byId('rest-timer').classList.add('done');
    byId('rt-label').textContent = 'Час підходу!';
    beep();
    vibrate([200, 100, 200, 100, 300]);
    t.hideTimeout = setTimeout(stopRest, 6000);
  }
}

function adjustRest(delta) {
  const t = state.timer;
  if (!t.running) { startRest(Math.max(15, delta)); return; }
  t.endsAt += delta * 1000;
  t.total = Math.max(1, t.total + delta);
  tickRest();
}

function stopRest() {
  const t = state.timer;
  t.running = false;
  clearInterval(t.tick);
  clearTimeout(t.hideTimeout);
  setHidden(byId('rest-timer'), true);
  document.body.classList.remove('timer-on');
}

function tickElapsed() {
  const el = qs('[data-role="elapsed"]');
  if (!el || !state.draft || !state.draft.startedAt) return;
  const sec = (Date.now() - Date.parse(state.draft.startedAt)) / 1000;
  const h = Math.floor(sec / 3600);
  el.textContent = h ? `${h}:${calc.fmtClock(sec % 3600).padStart(5, '0')}` : calc.fmtClock(sec);
}

// ========================================================== wake lock

async function requestWakeLock() {
  if ((!state.draft && !state.push) || !state.settings.wakeLock || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  if (state.wakeLock && !state.wakeLock.released) return;
  try {
    state.wakeLock = await navigator.wakeLock.request('screen');
  } catch { state.wakeLock = null; }
}

function releaseWakeLock() {
  if (state.wakeLock) {
    state.wakeLock.release().catch(() => {});
    state.wakeLock = null;
  }
}

// ======================================================= phase animation

function startPhaseLoop() {
  cancelAnimationFrame(state.phaseRaf);
  let last = 0;
  const frame = (time) => {
    if (state.modal !== 'tech' || !state.techEx) return;
    if (time - last > 33) {
      last = time;
      const t = state.phaseMode === 'auto' ? (1 - Math.cos((time / 1000) * Math.PI * 0.7)) / 2 : Number(state.phaseMode);
      const g = qs('#modal .phase-frame');
      if (g) g.innerHTML = phaseFrame(state.techEx.anim, t, { load: exerciseLoad(state.techEx) });
    }
    if (state.phaseMode === 'auto') state.phaseRaf = requestAnimationFrame(frame);
  };
  state.phaseRaf = requestAnimationFrame(frame);
}

function openTechnique(ex) {
  state.techEx = ex;
  openModal(ui.modalTechnique(ctx(), ex), 'tech');
  qs('#modal .modal-body').scrollTop = 0;
  startPhaseLoop();
}

// =========================================================== pickers

function openPicker(purpose, extra = {}) {
  state.picker = { purpose, query: '', equip: 'all', ...extra };
  openModal(ui.modalPicker(ctx()), 'picker');
}

function refreshPickResults() {
  const box = qs('#modal [data-role="pick-results"]');
  if (box) box.innerHTML = ui.renderPickResults(ctx());
}

async function handlePick(exId) {
  const ex = getEx(exId);
  const p = state.picker;
  if (!ex || !p) return;
  if (p.purpose === 'add') {
    closeModal();
    addExerciseToDraft(ex);
  } else if (p.purpose === 'replace') {
    const entry = state.draft && state.draft.exercises.find((e) => e.uid === p.uid);
    if (entry) {
      const fresh = buildExerciseEntry(ex, Math.max(1, entry.sets.filter((s) => s.type !== 'W').length));
      const warmup = ex.measure !== 'cardio' && entry.sets.some((s) => s.type === 'W' && !s.completed) ? plannedWarmupSet(fresh, ex) : null;
      const list = state.draft.exercises;
      list.splice(list.indexOf(entry), 1, ...calc.replaceExercise(entry, getEx(entry.exerciseId), ex, fresh, warmup));
      state.draft.exercises = calc.normalizeSupersets(list);
      state.openDone.add(fresh.uid);
      state.editing = null;
      persistDraft();
    }
    closeModal();
    render();
    toast(`Замінено на: ${ex.name}`);
  } else if (p.purpose === 'builder' && state.builder) {
    const day = state.builder.days[p.day];
    if (day) day.exercises.push(ex.measure === 'cardio' ? { exerciseId: ex.id, sets: 1, repsMin: 20, repsMax: 30 } : { exerciseId: ex.id, sets: 3, repsMin: 8, repsMax: 12 });
    closeModal();
    renderView('library');
  }
}

// ============================================== warm-up, notes, supersets

function addWarmup(uidValue) {
  const entry = state.draft && state.draft.exercises.find((e) => e.uid === uidValue);
  const ex = entry && getEx(entry.exerciseId);
  if (!ex) return;
  const mode = state.settings.dumbbellInputMode;
  const sample = { dumbbellMode: ex.dumbbellMode, inputMode: mode };
  const ref = entry.sets.find((s) => s.type !== 'W' && Number(s.weight) > 0);
  let base = ref ? calc.weightInMode(ref, ex.dumbbellMode === 'pair' ? mode : ref.inputMode) : 0;
  if (!base) {
    const prev = calc.lastPerformance(state.workouts, ex.id, state.draft.id);
    const best = prev ? prev.sets.filter((s) => s.type !== 'W').sort((a, b) => calc.effectiveWeight(b) - calc.effectiveWeight(a))[0] : null;
    base = carryWeight(best, ex);
  }
  if (!(base > 0)) { toast('Спочатку вкажіть робочу вагу в підході'); return; }
  const step = calc.gymStepKg(ex, sample, state.settings);
  const minWeight = ex.equipment === 'barbell' ? state.settings.barbellKg : 0;
  const ladder = calc.warmupSets(base, step, minWeight, calc.gymLoads(ex, sample, state.settings));
  if (!ladder.length) { toast('Робоча вага занадто мала для розминки'); return; }
  entry.sets = ladder.map((w) => newSet(ex, { type: 'W', weight: w.weight, reps: w.reps }))
    .concat(entry.sets.filter((s) => s.type !== 'W'));
  afterDraftChange();
  toast(`Розминка: ${ladder.map((w) => `${calc.fmtNum(calc.toDisplay(w.weight, state.settings.units), 1)}×${w.reps}`).join(' → ')}`, 3000);
}

function startNoteEdit(uidValue, exId) {
  state.noteEdit = uidValue;
  state.noteDraft = state.notes.get(exId) || '';
  renderView('workout');
  const ta = qs(`#${VIEW_IDS.workout} [data-input="note-text"]`);
  if (ta) ta.focus();
}

async function saveNote(exId) {
  try {
    await storage.saveNote(exId, state.noteDraft);
    state.noteEdit = null;
    state.noteDraft = '';
    await refreshData();
    renderView('workout');
    toast('Нотатку збережено — вона з’явиться і в наступних тренуваннях', 2500);
  } catch (err) {
    toast(err.message, 4000);
  }
}

function linkSuperset(uidValue) {
  const list = state.draft.exercises;
  const i = list.findIndex((e) => e.uid === uidValue);
  const next = list[i + 1];
  if (i < 0 || !next) return;
  const tag = list[i].ss || next.ss || `ss-${uid().slice(0, 12)}`;
  const old = next.ss;
  for (const e of list) if (old && e.ss === old) e.ss = tag;
  list[i].ss = tag;
  next.ss = tag;
  afterDraftChange();
  toast('Суперсет створено: відпочинок — після останньої вправи', 2500);
}

function unlinkSuperset(uidValue) {
  const entry = state.draft.exercises.find((e) => e.uid === uidValue);
  if (!entry) return;
  const info = calc.supersetInfo(state.draft.exercises, uidValue);
  entry.ss = null;
  // splitting a chain in the middle: the tail gets its own tag
  if (info && info.inSuperset && info.position > 0 && !info.isLast) {
    const newTag = `ss-${uid().slice(0, 12)}`;
    for (let k = info.start + info.position + 1; k <= info.end; k += 1) state.draft.exercises[k].ss = newTag;
  }
  afterDraftChange();
}

// ============================================ countdown for static holds

function startHold() {
  const { we, set } = currentEditing();
  if (!we || !set) return;
  const total = Math.max(5, Math.min(3600, Number(set.reps) || 45));
  set.reps = total;
  stopHold(false);
  stopRest();
  state.hold = { uid: we.uid, setId: set.id, total, endsAt: Date.now() + total * 1000, running: true, tick: 0 };
  state.hold.tick = setInterval(tickHold, 200);
  persistDraft();
  renderEditor();
  tickHold();
}

function tickHold() {
  const h = state.hold;
  if (!h || !h.running) return;
  const left = (h.endsAt - Date.now()) / 1000;
  const el = qs('#set-editor [data-role="hold-time"]');
  if (el) el.textContent = calc.fmtClock(Math.max(0, Math.ceil(left)));
  const fill = qs('#set-editor [data-role="hold-fill"]');
  if (fill) fill.style.width = `${Math.max(0, Math.min(100, (left / h.total) * 100))}%`;
  if (left <= 0) finishHold(h.total);
}

/** Stop the countdown. When `record` is true the elapsed time is saved and the set completed. */
function stopHold(record) {
  const h = state.hold;
  if (!h) return;
  clearInterval(h.tick);
  state.hold = null;
  if (record) finishHold(Math.round(h.total - Math.max(0, (h.endsAt - Date.now()) / 1000)), h);
}

function finishHold(seconds, held = state.hold) {
  const h = held;
  if (state.hold) { clearInterval(state.hold.tick); state.hold = null; }
  if (!h) return;
  beep();
  vibrate([300, 120, 300]);
  const { set } = findSet(h.uid, h.setId);
  if (!set) { renderEditor(); return; }
  set.reps = Math.max(0, Math.round(seconds));
  if (set.reps > 0) {
    state.editing = { uid: h.uid, setId: h.setId };
    commitEditing();
  } else {
    afterDraftChange();
  }
}

// ============================================================ plates

function openPlates(uidValue) {
  const entry = state.draft && state.draft.exercises.find((e) => e.uid === uidValue);
  if (!entry) return;
  const ex = getEx(entry.exerciseId);
  const { set: editingSet } = currentEditing();
  const ref = (editingSet && entry.sets.includes(editingSet) ? editingSet : null) || entry.sets.find((s) => !s.completed) || entry.sets[entry.sets.length - 1];
  if (ex && ex.equipment === 'dumbbells') {
    const kg = ref ? calc.weightInMode(ref, 'single') : 0;
    state.plate = { uid: uidValue, setId: ref ? ref.id : null, exId: ex.id, kg: kg > 0 ? kg : calc.dumbbellLoads(ex, state.settings)[0] || 0 };
    showDbPlates();
    return;
  }
  const target = ref && ref.weight > 0 ? calc.effectiveWeight(ref) : state.settings.barbellKg + 40;
  state.plate = { uid: uidValue, setId: ref ? ref.id : null, targetKg: target };
  openModal(ui.modalPlates(ctx(), target), 'plates');
}

function showDbPlates() {
  const old = state.modal === 'dbplates' ? qs('#modal .modal-body') : null;
  const top = old ? old.scrollTop : 0;
  openModal(ui.modalDbPlates(ctx(), state.plate, getEx(state.plate.exId)), 'dbplates');
  const body = qs('#modal .modal-body');
  if (body) body.scrollTop = top;
}

/** Handle or plates changed, in the settings or in the sheet over a workout. */
function saveDbSetup(patch) {
  saveSettings(patch);
  reloadPlates();
  if (state.modal === 'dbplates') { showDbPlates(); renderView('workout'); } else renderView('settings');
}

function updatePlates(targetKg, rerenderInput) {
  state.plate.targetKg = Math.max(0, Math.min(1000, targetKg));
  const box = qs('#modal [data-role="plate-result"]');
  if (box) box.innerHTML = ui.renderPlateResult(ctx(), state.plate.targetKg);
  if (rerenderInput) {
    const input = qs('#modal [data-input="plate-target"]');
    if (input) input.value = String(calc.round(calc.toDisplay(state.plate.targetKg, state.settings.units), 2));
  }
  const r = calc.calcPlates(state.plate.targetKg, state.settings.barbellKg, state.settings.plates);
  const btn = qs('#modal [data-action="plates-apply"]');
  if (btn) btn.textContent = `Записати ${calc.fmtWeight(r.achievedKg, state.settings.units)} у підхід`;
}

function applyPlates() {
  const p = state.plate;
  if (!p) return;
  if (p.exId) {
    const { we, set } = findSet(p.uid, p.setId);
    if (set) {
      // The sets that are still ahead and had the same weight change together.
      const was = calc.weightInMode(set, 'single');
      const same = we.sets.filter((s) => s === set || (!s.completed && s.type === set.type && calc.weightInMode(s, 'single') === was));
      for (const s of same) s.weight = s.dumbbellMode === 'pair' && s.inputMode === 'total' ? p.kg * 2 : p.kg;
      persistDraft();
    }
    closeModal();
    render();
    return;
  }
  const r = calc.calcPlates(p.targetKg, state.settings.barbellKg, state.settings.plates);
  const { set } = findSet(p.uid, p.setId);
  if (set) {
    set.weight = r.achievedKg;
    persistDraft();
  }
  closeModal();
  render();
}

// ========================================================= backups

function downloadJSON(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function doExport() {
  try {
    const backup = await storage.exportBackup(state.settings);
    downloadJSON(backup, `fittrack-backup-${todayKey()}.json`);
    state.lastExport = backup.exportedAt;
    await storage.setMeta('lastExport', backup.exportedAt);
    renderView('settings');
    renderView('workout'); // the reminder on the home screen goes away
    toast('Резервну копію збережено');
  } catch (err) {
    toast(`Помилка експорту: ${err.message}`, 5000);
  }
}

async function showImport(result, source) {
  if (!result.ok) {
    toast(`Файл не прийнято: ${result.errors.join('; ')}`, 6000);
    return;
  }
  const stats = await storage.previewMerge(result.value);
  state.pendingImport = result.value;
  state.pendingCloud = false;
  // A new phone: nothing to merge with, so everything comes back, settings and the active program included.
  const empty = !Object.values(countLive(state.raw)).some((n) => n > 0);
  openModal(ui.modalImport({ stats, counts: countLive(result.value.data), exportedAt: result.value.exportedAt, source, empty }), 'import');
}

async function onImportFile(file) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) { toast('Файл завеликий (максимум 5 МБ)'); return; }
  const text = await file.text();
  await showImport(storage.parseBackupText(text), file.name);
}

/** Everything the .json export has, for the automatic backup on the server. */
async function cloudBackup() {
  const backup = await storage.exportBackup(state.settings);
  const counts = countLive(backup.data);
  return { backup, workouts: counts.workouts, records: Object.values(counts).reduce((a, n) => a + n, 0) };
}

async function cloudSave() {
  try {
    toast(await state.bot.saveCloud({ force: true }) ? 'Копію збережено на сервері' : 'На сервері вже найновіша копія');
  } catch (err) {
    toast(err.message, 5000);
  }
  renderView('settings');
}

async function cloudList() {
  try {
    openModal(ui.modalCloudList(await state.bot.listCloud()), 'cloud');
  } catch (err) {
    toast(err.message, 5000);
  }
}

async function cloudRestore(date) {
  try {
    toast('Завантажуємо копію…');
    const text = await state.bot.readCloud(date);
    await showImport(storage.parseBackupText(text), 'сервер FitTrack');
    state.pendingCloud = Boolean(state.pendingImport);
  } catch (err) {
    toast(err.message, 5000);
  }
}

function cloudSkip() {
  confirmModal({
    title: 'Не відновлювати копію?',
    text: 'Далі на сервері зберігатимуться дані цього пристрою. Старі копії ще залишаться у списку, доки їх не замінять нові (7 днів із записами).',
    confirmLabel: 'Не відновлювати',
  }, async () => {
    await state.bot.acceptCloud();
    renderView('workout');
    renderView('settings');
  });
}

async function applyImport(mode) {
  const incoming = state.pendingImport;
  if (!incoming) return;
  try {
    const res = await storage.applyBackup(incoming, mode);
    if (mode === 'overwrite' && res.settings) {
      const token = state.settings.serverToken;
      state.settings = storage.saveSettings({ ...res.settings, serverToken: token });
      applyTheme();
    }
    // Results of the push-up plan live in the settings; a merge must not lose them.
    if (mode === 'merge' && !state.settings.pushups && incoming.settings && incoming.settings.pushups) saveSettings({ pushups: incoming.settings.pushups });
    if (mode === 'overwrite' && incoming.exportedAt) { // everything here is already in that file
      state.lastExport = incoming.exportedAt;
      await storage.setMeta('lastExport', incoming.exportedAt);
    }
    state.pendingImport = null;
    if (state.pendingCloud) { state.pendingCloud = false; await state.bot.acceptCloud(); }
    closeModal();
    await refreshData();
    if (state.draft) persistDraft();
    render();
    toast(mode === 'merge' ? `Злиття виконано: +${res.stats.added}, оновлено ${res.stats.updated}` : 'Дані повністю відновлено з копії', 3500);
  } catch (err) {
    toast(`Помилка відновлення: ${err.message}`, 5000);
  }
}

async function serverPush() {
  try {
    const backup = await storage.exportBackup(state.settings);
    backup.settings.serverToken = '';
    const res = await storage.serverPush(backup, state.settings.serverToken);
    toast(`Надіслано на сервер: ${res.counts.workouts} ${ui.plural(res.counts.workouts, 'тренування', 'тренування', 'тренувань')}`);
  } catch (err) {
    toast(err.name === 'AbortError' ? 'Сервер не відповідає' : err.message, 4500);
  }
}

async function serverPull() {
  try {
    await showImport(await storage.serverPull(state.settings.serverToken), 'сервер FitTrack');
  } catch (err) {
    toast(err.name === 'AbortError' ? 'Сервер не відповідає' : err.message, 4500);
  }
}

// ========================================================= settings

function saveSettings(patch) {
  state.settings = storage.saveSettings({ ...state.settings, ...patch });
  applyTheme();
  // Schedule, day plan, active program and units change what the bot shows.
  if (state.bot) state.bot.schedule('settings').catch(() => {});
}

// ================================================== Telegram bot (2.1.0)

/** The bot's snapshot of the current data (no secrets, no raw history). */
function botSnapshot() {
  return calc.buildBotSnapshot({
    settings: state.settings,
    workouts: state.workouts,
    program: activeProgramObj(),
    getEx,
    supplements: state.supplements,
    supplementLogs: state.supplementLogs,
    sleep: state.sleep,
    today: todayKey(),
  });
}

/**
 * «✅ Прийняв» pressed in Telegram → a normal intake in supplementLogs. The newest action wins:
 * an intake unticked in the app after the Telegram tap stays unticked.
 */
async function applyBotMarks(marks) {
  let added = 0;
  for (const m of marks) {
    if (!state.raw.supplements.some((s) => s.id === m.supplementId && !s.deletedAt)) continue;
    const id = supplementLogId(m.date, m.supplementId, m.slot);
    const existing = state.raw.supplementLogs.find((l) => l.id === id);
    if (existing && !existing.deletedAt) continue;
    if (existing && Date.parse(existing.updatedAt) >= Date.parse(m.takenAt)) continue;
    await storage.saveRecord('supplementLogs', { id, date: m.date, supplementId: m.supplementId, slot: m.slot, takenAt: m.takenAt, deletedAt: null });
    added += 1;
  }
  if (!added) return;
  await refreshData();
  render();
  toast(`Відмічено з Telegram: ${added}`);
}

/** Sleep logged in Telegram → normal sleep records. The newest version of a night wins. */
async function applyBotSleep(nights) {
  const saved = [];
  for (const n of nights) {
    const rec = calc.sleepFromTelegram(state.raw.sleep.find((s) => s.id === n.date), n);
    if (!rec) continue;
    await storage.saveRecord('sleep', rec);
    saved.push(n.date);
  }
  if (!saved.length) return;
  await refreshData();
  if (state.sleepForm && saved.includes(state.sleepForm.date)) state.sleepForm = sleepFormFor(state.sleepForm.date);
  render();
  toast(saved.length === 1 ? 'Сон записано з Telegram' : `Сон записано з Telegram: ${saved.length}`);
}

function initBot() {
  state.bot = createBotClient({
    store: storage,
    getSnapshot: botSnapshot,
    getBackup: cloudBackup,
    onMarks: applyBotMarks,
    onSleep: applyBotSleep,
    onChange: (event) => {
      if (event === 'linked') toast('Telegram підключено ✅', 3500);
      if (event === 'cloud' && !state.draft) renderView('workout'); // «Знайдено вашу копію» / reminder
      if (state.tab === 'settings' && !state.modal && !isEditingField()) renderView('settings');
    },
  });
  state.bot.init().catch(() => {});
}

/** Do not re-render the profile under the user's fingers (time picker or select open). */
function isEditingField() {
  const el = document.activeElement;
  return Boolean(el && el.closest && el.closest('#telegram') && el.matches('input, select'));
}

async function tgConnect() {
  try {
    const url = await state.bot.connect();
    // Popup blockers may stop this after an await — the card shows «Відкрити Telegram» as well.
    try { window.open(url, '_blank', 'noopener,noreferrer'); } catch { /* the link in the card works */ }
  } catch (err) {
    toast(err.message, 5000);
  }
}

async function tgSyncNow() {
  try {
    const changed = await state.bot.syncNow();
    toast(changed === false ? 'Дані вже актуальні' : 'Синхронізовано з ботом');
  } catch (err) {
    toast(err.message, 5000);
  }
  renderView('settings');
}

function tgDisconnect() {
  confirmModal({
    title: 'Відключити Telegram',
    text: 'Нагадування припиняться, а ваші дані й резервні копії буде видалено із сервера. Тренування на цьому пристрої залишаться. Продовжити?',
    confirmLabel: 'Відключити',
    danger: true,
  }, async () => {
    try {
      await state.bot.disconnect();
      toast('Telegram відключено, дані на сервері видалено');
    } catch (err) {
      toast(err.message, 5000);
    }
    renderView('settings');
  });
}

function setDumbbellMode(mode) {
  if (state.draft) {
    for (const e of state.draft.exercises) {
      for (const s of e.sets) {
        if (s.completed || s.dumbbellMode !== 'pair' || s.inputMode === mode) continue;
        s.weight = calc.weightInMode(s, mode);
        s.inputMode = mode;
      }
    }
    persistDraft();
  }
  saveSettings({ dumbbellInputMode: mode });
}

// ============================================================ builder

function cloneProgram(p, newName) {
  return {
    id: `p-${uid()}`,
    name: newName || p.name,
    description: p.description || '',
    days: p.days.map((d) => ({ id: uid(), name: d.name, exercises: d.exercises.map((x) => ({ ...x })) })),
  };
}

function moveItem(arr, index, delta) {
  const j = index + delta;
  if (j < 0 || j >= arr.length) return;
  [arr[index], arr[j]] = [arr[j], arr[index]];
}

async function saveBuilder() {
  const b = state.builder;
  if (!b.name.trim()) { toast('Вкажіть назву програми'); return; }
  if (!b.days.length) { toast('Додайте хоча б один день'); return; }
  for (const d of b.days) {
    for (const x of d.exercises) {
      x.sets = Math.max(1, Math.min(20, Math.round(Number(x.sets) || 3)));
      x.repsMin = Math.max(1, Math.min(100, Math.round(Number(x.repsMin) || 8)));
      x.repsMax = Math.max(x.repsMin, Math.min(100, Math.round(Number(x.repsMax) || x.repsMin)));
    }
  }
  const isNew = !state.customPrograms.some((x) => x.id === b.id);
  try {
    await storage.saveRecord('programs', { ...b, deletedAt: null });
    state.builder = null;
    storage.saveBuilderDraft(null);
    // A freshly created program becomes the active one, so the home screen shows it straight away.
    if (isNew) saveSettings({ activeProgramId: b.id });
    await refreshData();
    renderView('library');
    toast(isNew ? 'Програму збережено і зроблено активною' : 'Програму збережено');
  } catch (err) {
    toast(err.message, 4000);
  }
}

// ======================================================= custom exercise

async function saveCustomExercise() {
  const c = state.cx;
  if (!c.name.trim()) { toast('Вкажіть назву вправи'); return; }
  if (!c.primary.length) { toast('Оберіть хоча б один основний м’яз'); return; }
  if (!isValidYoutubeInput(c.youtubeUrl || '')) {
    toast('Посилання на YouTube має починатися з https:// і вести на youtube.com або youtu.be', 4500);
    return;
  }
  const existing = c.id ? state.raw.customExercises.find((x) => x.id === c.id) : null;
  try {
    await storage.saveRecord('customExercises', {
      id: existing ? existing.id : `cx-${uid()}`,
      name: c.name,
      equipment: c.equipment,
      group: c.group,
      primary: c.primary,
      secondary: existing ? existing.secondary : [],
      dumbbellMode: c.equipment === 'dumbbells' ? c.dumbbellMode : null,
      perSide: c.perSide,
      compound: c.compound,
      measure: c.equipment === 'cardio' ? 'cardio' : c.time ? 'time' : 'reps',
      anim: existing ? existing.anim : 'generic',
      steps: c.steps.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
      alternatives: existing ? existing.alternatives : [],
      youtubeUrl: sanitizeYoutubeUrl(c.youtubeUrl || ''),
      deletedAt: null,
    });
    state.cx = null;
    closeModal();
    await refreshData();
    state.library.equip = 'all';
    state.library.group = 'all';
    renderView('library');
    toast(existing ? 'Вправу оновлено' : 'Власну вправу створено');
  } catch (err) {
    toast(err.message, 4000);
  }
}

// ======================================================= measurements

async function saveMeasurement() {
  const view = byId(VIEW_IDS.profile);
  const rec = { id: uid(), date: todayKey(), deletedAt: null };
  let any = false;
  for (const input of qsa('[data-meas]', view)) {
    const key = input.dataset.meas;
    if (key === 'date') { if (input.value) rec.date = input.value; continue; }
    const v = input.value.trim().replace(',', '.');
    if (v !== '') { rec[key] = Number(v); if (key !== 'height') any = true; }
  }
  // Height alone (pre-filled from the last record) is saved too, but only if it changed.
  if (!any && rec.height != null) {
    const last = state.measurements.find((m) => m.height != null);
    any = !last || last.height !== rec.height;
  }
  if (!any) { toast('Заповніть хоча б одне поле'); return; }
  try {
    await storage.saveRecord('measurements', rec);
    await refreshData();
    renderView('profile');
    toast('Замір збережено');
  } catch (err) {
    toast(err.message, 4000);
  }
}

// ============================================ sleep & supplements (2.0.0)

/** Form values for a night: the saved record of that date, else the last used times. */
function sleepFormFor(date) {
  const rec = state.sleep.find((n) => n.date === date);
  if (rec) return { date, bedtime: rec.bedtime, wakeTime: rec.wakeTime, quality: rec.quality, notes: rec.notes };
  const last = state.sleep[0];
  return { date, bedtime: last ? last.bedtime : '23:00', wakeTime: last ? last.wakeTime : '07:00', quality: null, notes: '' };
}

function sleepForm() {
  if (!state.sleepForm) state.sleepForm = sleepFormFor(todayKey());
  return state.sleepForm;
}

async function saveSleep() {
  const f = sleepForm();
  if (!cleanTime(f.bedtime) || !cleanTime(f.wakeTime)) { toast('Вкажіть час, коли лягли і коли прокинулися'); return; }
  if (f.date > todayKey()) { toast('Дата не може бути в майбутньому'); return; }
  try {
    const rec = await storage.saveRecord('sleep', { id: f.date, date: f.date, bedtime: f.bedtime, wakeTime: f.wakeTime, quality: f.quality, notes: f.notes, deletedAt: null });
    await refreshData();
    state.sleepForm = sleepFormFor(f.date);
    render();
    toast(`Сон збережено: ${calc.fmtDuration(rec.minutes)}`);
  } catch (err) {
    toast(err.message, 4000);
  }
}

async function toggleSupplement(supplementId, slot) {
  const date = todayKey();
  const id = supplementLogId(date, supplementId, slot);
  const taken = state.supplementLogs.some((l) => l.id === id);
  try {
    if (taken) await storage.softDelete('supplementLogs', id);
    else await storage.saveRecord('supplementLogs', { id, date, supplementId, slot, takenAt: nowISO(), deletedAt: null });
    if (!taken && state.settings.vibration && navigator.vibrate) navigator.vibrate(15);
    await refreshData();
    render();
  } catch (err) {
    toast(err.message, 4000);
  }
}

function openSupplementForm(id) {
  const s = id ? state.supplements.find((x) => x.id === id) : null;
  state.suppForm = s
    ? { id: s.id, name: s.name, dose: s.dose, times: [...s.times], days: [...s.days], notes: s.notes, active: s.active !== false, since: s.since }
    : { id: null, name: '', dose: '', times: ['09:00'], days: [0, 1, 2, 3, 4, 5, 6], notes: '', active: true, since: todayKey() };
  openModal(ui.modalSupplement(ctx()), 'supp');
}

function rerenderSupplementForm() {
  if (state.modal === 'supp' && state.suppForm) openModal(ui.modalSupplement(ctx()), 'supp');
}

async function saveSupplement() {
  const f = state.suppForm;
  if (!f) return;
  if (!f.name.trim()) { toast('Вкажіть назву добавки'); return; }
  const times = f.times.map(cleanTime).filter(Boolean);
  if (!times.length) { toast('Вкажіть хоча б один час прийому'); return; }
  if (!f.days.length) { toast('Оберіть хоча б один день'); return; }
  try {
    await storage.saveRecord('supplements', { id: f.id || uid(), name: f.name, dose: f.dose, times, days: f.days, notes: f.notes, active: f.active, since: f.since || null, deletedAt: null });
    const isNew = !f.id;
    state.suppForm = null;
    closeModal();
    await refreshData();
    render();
    toast(isNew ? 'Добавку додано' : 'Зміни збережено');
  } catch (err) {
    toast(err.message, 4000);
  }
}

// ====================================================== event handling

async function onClick(e) {
  if (e.target === byId('modal')) { closeModal(); return; }
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  if (e.isTrusted) ensureAudio(); // browsers only unlock audio on real user gestures
  const a = el.dataset.action;
  const d = el.dataset;
  if (state.modal === 'exmenu' && a !== 'ex-menu') closeModal();

  if (a.startsWith('b-') && !state.builder) return; // a tap while the program is being saved
  switch (a) {
    // ----- navigation
    case 'tab':
      if (d.sub) state.library.sub = d.sub;
      if (d.tab === 'workout' && state.tab === 'workout' && state.workoutScreen === 'active') {
        // Tapping the current tab returns to its root screen (iOS / Android convention).
        state.workoutScreen = 'home';
        state.editing = null;
      }
      switchTab(d.tab);
      break;
    case 'settings-open':
      state.settingsFrom = state.tab === 'settings' ? state.settingsFrom : state.tab;
      switchTab('settings');
      break;
    case 'settings-back': switchTab(state.settingsFrom); break;
    case 'media-offline': saveMediaOffline(el); break;
    case 'open-active': state.workoutScreen = 'active'; render(); window.scrollTo(0, 0); break;
    case 'workout-home': stopHold(false); state.editing = null; state.workoutScreen = 'home'; render(); window.scrollTo(0, 0); break;
    case 'analytics-sub': state.analytics = d.value === 'calendar' ? 'calendar' : 'overview'; renderView('progress'); break;
    case 'day-plan': openDayPlan(d.date); break;
    case 'plan-choice': state.dayEdit.choice = d.value; openModal(ui.modalDayPlan(ctx(), state.dayEdit), 'dayplan'); break;
    case 'plan-scope': state.dayEdit.scope = d.value; openModal(ui.modalDayPlan(ctx(), state.dayEdit), 'dayplan'); break;
    case 'plan-save': saveDayPlan(); break;
    case 'move-open': openMove(d.date); break;
    case 'ladder-open': openModal(ui.modalLadder(ctx()), 'ladder'); break;
    case 'push-open': openPush(); break;
    case 'push-goal': state.push.goal = Number(d.value); showPush(); break;
    case 'push-add': {
      state.push.value = Math.max(state.push.screen === 'start' ? 1 : 0, Math.min(1000, (Number(state.push.value) || 0) + Number(d.value)));
      if (state.push.screen === 'start') { state.push.goal = defaultGoal(state.push.value); showPush(); } else qs('#modal [data-input="push-value"]').value = String(state.push.value);
      break;
    }
    case 'push-create': {
      const base = Math.max(1, Math.min(500, Math.round(Number(state.push.value) || 0)));
      const goal = state.push.goal > base ? state.push.goal : defaultGoal(base);
      saveSettings({ pushups: { base, goal, since: todayKey(), log: [], current: null } });
      state.push = { screen: 'plan' };
      showPush();
      renderView(state.tab);
      break;
    }
    case 'push-begin': beginPush(); break;
    case 'push-done': finishPushSet(); break;
    case 'push-skip-rest': endPushRest(); break;
    case 'push-cancel': savePush({ current: null }); closeModal(); renderView('workout'); break;
    case 'push-undo': savePush({ log: pushPlan().log.slice(0, -1) }); showPush(); renderView(state.tab); break;
    case 'push-restart': dropPush(); state.push = ui.pushDefaults(pushState(pushPlan(), todayKey()).max); showPush(); break;
    case 'push-stop':
      confirmModal({ title: 'Завершити план віджимань?', text: 'Результати плану буде видалено. Тренування й рекорди залишаться.', confirmLabel: 'Завершити', danger: true }, () => { saveSettings({ pushups: null }); renderView(state.tab); });
      break;
    case 'move-choice': state.move.to = d.value; openModal(ui.modalMove(ctx(), state.move), 'move'); break;
    case 'move-save': saveMove(); break;
    case 'missed-skip':
      state.missedSkip = d.date;
      renderView('workout');
      await storage.setMeta('missedSkip', d.date);
      break;
    case 'review-open': openReview(); break;
    case 'review-later':
      state.reviewSnooze = calc.addDays(todayKey(), 7);
      renderView('workout');
      await storage.setMeta('reviewSnooze', state.reviewSnooze);
      break;
    case 'review-keep': keepProgram(); break;
    case 'review-apply': await applyReview(); break;
    case 'plan-reset': resetDayPlan(); break;
    case 'modal-close': closeModal(); break;
    case 'confirm-yes': {
      const fn = state.confirmFn;
      closeModal();
      if (fn) await fn();
      break;
    }

    // ----- workout lifecycle
    case 'start-empty': startEmpty(); break;
    case 'start-day': startProgramDay(d.program, d.day); break;
    case 'short-open':
      state.shortPlan = { programId: d.program, dayId: d.day, minutes: (state.shortPlan && state.shortPlan.minutes) || 40 };
      openModal(ui.modalShort(ctx(), state.shortPlan), 'short');
      break;
    case 'short-min':
      if (!state.shortPlan) break;
      state.shortPlan.minutes = Number(d.value) === 30 ? 30 : 40;
      openModal(ui.modalShort(ctx(), state.shortPlan), 'short');
      break;
    case 'short-start': closeModal(); startProgramDay(d.program, d.day, Number(d.minutes) === 30 ? 30 : 40); break;
    case 'set-effort':
    case 'effort-edit': {
      const { set } = a === 'set-effort' ? findSet(d.uid, d.set) : currentEditing();
      const v = Number(d.value);
      if (set && [1, 2, 3].includes(v)) {
        if (set.effort === v) delete set.effort; else set.effort = v;
        vibrate(10);
        if (a === 'set-effort') { clearTimeout(effortTimer); state.effort = null; }
        afterDraftChange();
      }
      break;
    }
    case 'share-open': await openShare({ kind: 'workout', id: d.id }, state.settings.theme === 'dark' ? 'dark' : 'light'); break;
    case 'year-open': await openShare({ kind: 'year', year: d.year, page: 'year' }, state.settings.theme === 'dark' ? 'dark' : 'light'); break;
    case 'share-style': if (state.share) await openShare(shareTarget(), d.value === 'dark' ? 'dark' : 'light'); break;
    case 'share-page': if (state.share) await openShare({ ...shareTarget(), page: d.value }, state.share.style); break;
    case 'table-open': await openTable(false); break;
    case 'table-full': await openTable(d.value === '1'); break;
    case 'share-send': await sendShare(); break;
    case 'photo-add': byId('file-photo').click(); break;
    case 'photos-import': byId('file-photos').click(); break;
    case 'photos-file': await openPhotosFile(); break;
    case 'photos-saved': await photosSaved(); break;
    case 'photo-pose': state.photos = { ...state.photos, pose: d.value, before: null, after: null }; renderView('profile'); break;
    case 'photo-form-pose': if (state.photoForm) { state.photoForm.pose = d.value; openModal(ui.modalPhotoAdd(ctx(), state.photoForm), 'photo-add'); } break;
    case 'photo-save': await savePhotoForm(); break;
    case 'photo-open': {
      const p = (state.photos.list || []).find((x) => x.id === d.id);
      if (p) openModal(ui.modalPhoto(ctx(), p), 'photo');
      break;
    }
    case 'photo-del':
      confirmModal({ title: 'Видалити фото', text: 'Копії фото немає ніде, крім цього пристрою. Видалити назавжди?', confirmLabel: 'Видалити', danger: true }, async () => {
        await photos.deletePhoto(d.id);
        await loadPhotos();
        toast('Фото видалено');
      });
      break;
    case 'repeat-workout': repeatWorkout(d.id); break;
    case 'finish-workout': finishWorkout(); break;
    case 'edit-workout': startEdit(d.id); break;
    case 'edit-save': await saveEdit(); break;
    case 'edit-cancel': cancelEdit(); break;
    case 'month-go': state.progress.month = d.month; renderPart('month', ui.renderMonth); break;
    case 'month-open':
      state.progress.month = d.month;
      state.analytics = 'overview';
      state.tab = 'progress';
      render();
      scrollToMonth();
      break;
    case 'discard-workout': discardWorkout(); break;
    case 'add-exercise': openPicker('add'); break;

    // ----- sets
    case 'set-edit': {
      if (state.hold && state.hold.setId !== d.set) stopHold(false);
      state.editing = { uid: d.uid, setId: d.set };
      renderView('workout');
      renderEditor();
      break;
    }
    case 'set-type': {
      const { set } = findSet(d.uid, d.set);
      if (set) { set.type = SET_CYCLE[set.type] || 'N'; afterDraftChange(); }
      break;
    }
    case 'set-done': {
      const { we, set } = findSet(d.uid, d.set);
      if (!set) break;
      const finished = !set.completed;
      if (finished) { completeSet(we, set); state.openDone.delete(we.uid); } else { set.completed = false; state.openDone.add(we.uid); delete set.effort; if (state.effort && state.effort.setId === set.id) state.effort = null; persistDraft(); }
      afterDraftChange();
      playSetFlash();
      if (finished) moveToNext(we, set);
      break;
    }
    case 'set-copy': {
      const { we, set } = findSet(d.uid, d.set);
      if (!set) break;
      const prevSet = prevSetFor(we, set);
      if (prevSet) {
        const ex = getEx(we.exerciseId);
        set.inputMode = state.settings.dumbbellInputMode;
        set.weight = carryWeight(prevSet, ex);
        set.reps = prevSet.reps;
        if (ex && ex.measure === 'cardio') {
          if (Number(prevSet.dist) > 0) set.dist = prevSet.dist; else delete set.dist;
          if (Number(prevSet.level) > 0) set.level = prevSet.level; else delete set.level;
          if (Number(prevSet.sec) > 0) set.sec = prevSet.sec; else delete set.sec;
        }
        afterDraftChange();
      }
      break;
    }
    case 'ex-toggle':
      if (state.openDone.has(d.uid)) state.openDone.delete(d.uid); else state.openDone.add(d.uid);
      toggleCard(el);
      break;
    case 'set-add': {
      const entry = state.draft.exercises.find((x) => x.uid === d.uid);
      if (!entry) break;
      const ex = getEx(entry.exerciseId);
      const last = entry.sets[entry.sets.length - 1];
      const s = newSet(ex, last
        ? { weight: calc.weightInMode(last, state.settings.dumbbellInputMode), reps: last.reps, dist: last.dist, level: last.level }
        : { reps: ex && ex.measure === 'cardio' ? 20 : 10 });
      entry.sets.push(s);
      afterDraftChange();
      break;
    }
    case 'set-delete': {
      const entry = state.draft.exercises.find((x) => x.uid === d.uid);
      if (!entry) break;
      entry.sets = entry.sets.filter((s) => s.id !== d.set);
      state.editing = null;
      afterDraftChange();
      break;
    }
    case 'set-commit': stopHold(false); commitEditing(); break;
    case 'editor-close': stopHold(false); state.editing = null; afterDraftChange(); break;
    case 'hold-preset': {
      const { set } = currentEditing();
      if (set) { set.reps = Number(d.value); afterDraftChange(); }
      break;
    }
    case 'hold-start': startHold(); break;
    case 'hold-stop': stopHold(true); break;
    case 'ex-menu': openModal(ui.modalExerciseMenu(ctx(), d.uid), 'exmenu'); break;
    case 'warmup': addWarmup(d.uid); break;
    case 'note-edit': startNoteEdit(d.uid, d.ex); break;
    case 'note-save': await saveNote(d.ex); break;
    case 'note-cancel': state.noteEdit = null; state.noteDraft = ''; renderView('workout'); break;
    case 'ss-link': linkSuperset(d.uid); break;
    case 'ss-unlink': unlinkSuperset(d.uid); break;
    case 'step': {
      const { set } = currentEditing();
      if (!set) break;
      stepSetField(set, d.field, Number(d.delta) || 0);
      afterDraftChange();
      break;
    }
    case 'input-mode': setDumbbellMode(d.value); afterDraftChange(); break;
    case 'cardio-timer': toggleCardioRun(d.uid, d.set); break;
    case 'row-step': {
      const { set } = findSet(d.uid, d.set);
      if (!set) break;
      stepSetField(set, d.field, Number(d.delta) || 0);
      afterDraftChange();
      break;
    }

    // ----- exercises in workout
    case 'ex-up': case 'ex-down': {
      const i = state.draft.exercises.findIndex((x) => x.uid === d.uid);
      moveItem(state.draft.exercises, i, a === 'ex-up' ? -1 : 1);
      afterDraftChange();
      break;
    }
    case 'ex-remove': {
      const entry = state.draft.exercises.find((x) => x.uid === d.uid);
      const doRemove = () => {
        state.draft.exercises = state.draft.exercises.filter((x) => x.uid !== d.uid);
        if (state.editing && state.editing.uid === d.uid) state.editing = null;
        afterDraftChange();
      };
      if (entry && entry.sets.some((s) => s.completed)) {
        confirmModal({ title: 'Прибрати вправу', text: 'У вправі є виконані підходи. Прибрати її з тренування?', confirmLabel: 'Прибрати', danger: true }, doRemove);
      } else doRemove();
      break;
    }
    case 'ex-replace': {
      const entry = state.draft.exercises.find((x) => x.uid === d.uid);
      const ex = entry && getEx(entry.exerciseId);
      openPicker('replace', { uid: d.uid, suggestions: ex ? replaceSuggestions(ex) : [], equip: 'all' });
      break;
    }
    case 'plates': openPlates(d.uid); break;
    case 'plate-step': {
      const cur = calc.toDisplay(state.plate.targetKg, state.settings.units);
      updatePlates(calc.fromDisplay(cur + Number(d.delta), state.settings.units), true);
      break;
    }
    case 'plates-apply': applyPlates(); break;
    case 'db-on': saveDbSetup({ dbAdjustable: true }); break;
    case 'db-handle': saveDbSetup({ dbHandleKg: Math.max(0, Math.min(10, state.settings.dbHandleKg + Number(d.delta))) }); break;
    case 'db-plate': saveDbSetup({ dbPlates: { ...state.settings.dbPlates, [d.plate]: Math.max(0, Math.min(40, (state.settings.dbPlates[d.plate] || 0) + Number(d.delta))) } }); break;
    case 'db-near': if (state.plate) { state.plate.kg = Number(d.value); showDbPlates(); } break;
    case 'db-step': {
      if (!state.plate) break;
      const loads = calc.dumbbellLoads(getEx(state.plate.exId), state.settings);
      const kg = Number(d.delta) > 0 ? loads.find((w) => w > state.plate.kg) : loads.filter((w) => w < state.plate.kg).pop();
      if (kg) { state.plate.kg = kg; showDbPlates(); } else toast(Number(d.delta) > 0 ? 'Це все, що є з ваших блинів' : 'Легше вже не зібрати');
      break;
    }

    // ----- pickers & technique
    case 'pick-equip': state.picker.equip = d.value; qsa('#modal [data-action="pick-equip"]').forEach((b) => b.classList.toggle('active', b.dataset.value === d.value)); refreshPickResults(); break;
    case 'pick': await handlePick(d.ex); break;
    case 'tech': { const ex = getEx(d.ex); if (ex) openTechnique(ex); break; }
    case 'phase':
      state.phaseMode = d.value;
      qsa('#modal [data-action="phase"]').forEach((b) => b.classList.toggle('active', b.dataset.value === d.value));
      startPhaseLoop();
      break;
    case 'tech-add': { const ex = getEx(d.ex); closeModal(); if (ex) addExerciseToDraft(ex); break; }
    case 'fav': {
      const on = !state.favorites.has(d.ex);
      await storage.setFavorite(d.ex, on);
      await refreshData();
      if (state.modal === 'tech' && state.techEx) {
        const btn = qs(`#modal [data-action="fav"][data-ex="${CSS.escape(d.ex)}"]`);
        if (btn) { btn.lastChild.textContent = on ? 'В обраному' : 'В обране'; btn.classList.toggle('on', on); }
      }
      if (state.tab === 'library') {
        const box = qs('[data-role="lib-results"]');
        if (box) box.innerHTML = ui.renderLibraryResults(ctx());
      }
      toast(on ? 'Додано в обране' : 'Прибрано з обраного', 1500);
      break;
    }

    // ----- calendar
    case 'cal-prev': case 'cal-next': {
      const c = state.calendar;
      const m = c.month + (a === 'cal-next' ? 1 : -1);
      c.year += Math.floor(m / 12);
      c.month = ((m % 12) + 12) % 12;
      renderView('progress');
      break;
    }
    case 'cal-day': state.calendar.selected = state.calendar.selected === d.date ? null : d.date; renderView('progress'); break;
    case 'delete-workout':
      confirmModal({ title: 'Видалити тренування', text: 'Тренування буде видалено з історії. Продовжити?', confirmLabel: 'Видалити', danger: true }, async () => {
        await storage.softDelete('workouts', d.id);
        if (state.draft && state.draft.edit && state.draft.id === d.id) { storage.clearDraft(); state.draft = null; state.editing = null; state.workoutScreen = 'home'; }
        await refreshData();
        renderView('progress');
        toast('Тренування видалено');
      });
      break;

    // ----- library
    case 'lib-sub': state.library.sub = d.value; state.builder = null; renderView('library'); break;
    case 'lib-equip': state.library.equip = d.value; renderView('library'); break;
    case 'lib-group': state.library.group = d.value; state.library.part = null; renderView('library'); break;
    case 'lib-part': state.library.part = d.value || null; renderView('library'); break;
    case 'custom-new':
      state.cx = { id: null, name: '', equipment: 'dumbbells', group: 'chest', primary: [], dumbbellMode: 'pair', compound: false, perSide: false, time: false, steps: '', youtubeUrl: '' };
      openModal(ui.modalCustomExercise(ctx()), 'cx');
      break;
    case 'custom-edit': {
      const x = getEx(d.ex);
      if (!x || !x.custom) break;
      state.cx = {
        id: x.id, name: x.name, equipment: x.equipment, group: x.group, primary: x.primary.slice(),
        dumbbellMode: x.dumbbellMode || 'pair', compound: x.compound, perSide: x.perSide,
        time: x.measure === 'time', steps: x.steps.join('\n'), youtubeUrl: x.youtubeUrl || '',
      };
      openModal(ui.modalCustomExercise(ctx()), 'cx');
      break;
    }
    case 'cx-set': state.cx[d.key] = d.value; openModal(ui.modalCustomExercise(ctx()), 'cx'); break;
    case 'cx-muscle': {
      const list = state.cx.primary;
      state.cx.primary = list.includes(d.value) ? list.filter((m) => m !== d.value) : list.concat(d.value).slice(0, 4);
      el.classList.toggle('active', state.cx.primary.includes(d.value));
      el.setAttribute('aria-pressed', String(state.cx.primary.includes(d.value)));
      break;
    }
    case 'cx-save': await saveCustomExercise(); break;
    case 'custom-delete':
      confirmModal({ title: 'Видалити вправу', text: 'Власну вправу буде прибрано з бібліотеки. Історія тренувань збережеться.', confirmLabel: 'Видалити', danger: true }, async () => {
        await storage.softDelete('customExercises', d.ex);
        await refreshData();
        renderView('library');
      });
      break;

    // ----- programs
    case 'prog-activate': saveSettings({ activeProgramId: d.id }); renderView('library'); toast('Програму зроблено активною'); break;
    case 'prog-dup': {
      const p = allPrograms().find((x) => x.id === d.id);
      if (p) { state.builder = cloneProgram(p, `${p.name} (копія)`.slice(0, 80)); renderView('library'); window.scrollTo(0, 0); }
      break;
    }
    case 'prog-edit': {
      const p = state.customPrograms.find((x) => x.id === d.id);
      if (p) { state.builder = JSON.parse(JSON.stringify(p)); renderView('library'); window.scrollTo(0, 0); }
      break;
    }
    case 'prog-delete':
      confirmModal({ title: 'Видалити програму', text: 'Програму буде видалено. Продовжити?', confirmLabel: 'Видалити', danger: true }, async () => {
        await storage.softDelete('programs', d.id);
        if (state.settings.activeProgramId === d.id) saveSettings({ activeProgramId: PROGRAM_TEMPLATES[0].id });
        await refreshData();
        renderView('library');
      });
      break;
    case 'prog-new':
      state.builder = { id: `p-${uid()}`, name: 'Моя програма', description: '', days: [{ id: uid(), name: 'День 1', exercises: [] }] };
      renderView('library');
      window.scrollTo(0, 0);
      break;
    case 'b-day-add': state.builder.days.push({ id: uid(), name: `День ${state.builder.days.length + 1}`, exercises: [] }); renderView('library'); break;
    case 'b-day-del': state.builder.days.splice(Number(d.day), 1); renderView('library'); break;
    case 'b-day-up': case 'b-day-down': moveItem(state.builder.days, Number(d.day), a === 'b-day-up' ? -1 : 1); renderView('library'); break;
    case 'b-ex-add': openPicker('builder', { day: Number(d.day) }); break;
    case 'b-ex-del': state.builder.days[Number(d.day)].exercises.splice(Number(d.idx), 1); renderView('library'); break;
    case 'b-ex-up': case 'b-ex-down': moveItem(state.builder.days[Number(d.day)].exercises, Number(d.idx), a === 'b-ex-up' ? -1 : 1); renderView('library'); break;
    case 'b-cancel': state.builder = null; renderView('library'); break;
    case 'b-save': await saveBuilder(); break;

    // ----- progress
    case 'muscle':
      state.progress.muscle = state.progress.muscle === d.muscle ? null : d.muscle;
      renderPart('load-card', ui.renderLoadCard);
      if (state.progress.muscle) toast(REGIONS[state.progress.muscle], 1200);
      break;
    case 'chart-point': state.progress.point = Number(d.idx); renderPart('chart-card', ui.renderChartCard); break;
    case 'meas-save': await saveMeasurement(); break;
    case 'profile-sub': state.profileSub = d.value; renderView('profile'); break;
    case 'profile-open':
      state.profileSub = d.sub || 'body';
      switchTab('profile');
      break;
    case 'sleep-q': { const f = sleepForm(); const q = Number(d.value); f.quality = f.quality === q ? null : q; renderView('profile'); break; }
    case 'sleep-save': await saveSleep(); break;
    case 'sleep-del':
      confirmModal({ title: 'Видалити запис сну', text: `Видалити сон за ${ui.fmtDateLong(d.id)}?`, confirmLabel: 'Видалити', danger: true }, async () => {
        await storage.softDelete('sleep', d.id);
        await refreshData();
        state.sleepForm = sleepFormFor(sleepForm().date);
        renderView('profile');
      });
      break;
    case 'supp-toggle': await toggleSupplement(d.id, Number(d.slot) || 0); break;
    case 'supp-new': openSupplementForm(null); break;
    case 'supp-edit': openSupplementForm(d.id); break;
    case 'supp-del': {
      const s = state.supplements.find((x) => x.id === d.id);
      if (!s) break;
      confirmModal({ title: 'Видалити добавку', text: `Видалити «${s.name}» зі списку? Історія прийомів залишиться в резервних копіях.`, confirmLabel: 'Видалити', danger: true }, async () => {
        await storage.softDelete('supplements', d.id);
        await refreshData();
        render();
      });
      break;
    }
    case 'supp-time-add': if (state.suppForm && state.suppForm.times.length < 4) { const last = state.suppForm.times[state.suppForm.times.length - 1] || '09:00'; const h = (Number(last.slice(0, 2)) + 4) % 24; state.suppForm.times.push(`${String(h).padStart(2, '0')}:00`); rerenderSupplementForm(); } break;
    case 'supp-time-del': if (state.suppForm && state.suppForm.times.length > 1) { state.suppForm.times.splice(Number(d.idx), 1); rerenderSupplementForm(); } break;
    case 'supp-day': if (state.suppForm) { const v = Number(d.value); const days = state.suppForm.days; state.suppForm.days = days.includes(v) ? days.filter((x) => x !== v) : days.concat(v).sort(); rerenderSupplementForm(); } break;
    case 'supp-days': if (state.suppForm) { state.suppForm.days = d.value === 'work' ? [1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6]; rerenderSupplementForm(); } break;
    case 'supp-save': await saveSupplement(); break;
    case 'meas-del':
      await storage.softDelete('measurements', d.id);
      await refreshData();
      renderView('profile');
      break;

    // ----- profile & settings
    case 'set': {
      const value = d.key === 'barbellKg' || d.key === 'dumbbellStepKg' ? Number(d.value) : d.value;
      if (d.key === 'dumbbellInputMode') setDumbbellMode(value);
      else saveSettings({ [d.key]: value });
      renderView('settings');
      break;
    }
    case 'set-step': saveSettings({ [d.key]: state.settings[d.key] + Number(d.delta) }); renderView('settings'); break;
    case 'plate-inv': {
      const plates = { ...state.settings.plates };
      plates[d.plate] = Math.max(0, Math.min(20, (plates[d.plate] || 0) + Number(d.delta)));
      saveSettings({ plates });
      renderView('settings');
      break;
    }
    case 'sched': {
      const day = Number(d.value);
      const s = state.settings.schedule;
      saveSettings({ schedule: s.includes(day) ? s.filter((x) => x !== day) : s.concat(day) });
      renderView('settings');
      break;
    }
    case 'export': await doExport(); break;
    case 'backup-later':
      state.backupSnooze = calc.addDays(todayKey(), 3);
      renderView('workout');
      await storage.setMeta('backupSnooze', state.backupSnooze);
      break;
    case 'import': byId('file-import').click(); break;
    case 'import-apply': await applyImport(d.mode); break;
    case 'server-push': await serverPush(); break;
    case 'server-pull': await serverPull(); break;
    case 'tg-connect': await tgConnect(); break;
    case 'cloud-save': await cloudSave(); break;
    case 'cloud-list': await cloudList(); break;
    case 'cloud-restore': await cloudRestore(d.date); break;
    case 'cloud-skip': cloudSkip(); break;
    case 'tg-cancel': state.bot.cancel(); break;
    case 'tg-sync': await tgSyncNow(); break;
    case 'tg-disconnect': tgDisconnect(); break;

    // ----- rest timer
    case 'timer-minus': adjustRest(-15); break;
    case 'timer-plus': adjustRest(15); break;
    case 'timer-skip': stopRest(); break;
    default: break;
  }
}

function onInput(e) {
  const el = e.target;
  const key = el.dataset && el.dataset.input;
  if (!key) return;
  if (key === 'push-value') { if (state.push) state.push.value = el.value; return; }
  if (key.startsWith('b-') && !state.builder) return;
  if (key.startsWith('b-') && state.builder) queueMicrotask(() => storage.saveBuilderDraft(state.builder));
  switch (key) {
    case 'sleep-field': {
      const f = sleepForm();
      f[el.dataset.key] = el.value;
      const dur = qs(`#${VIEW_IDS.profile} [data-role="sleep-dur"]`);
      if (dur && cleanTime(f.bedtime) && cleanTime(f.wakeTime)) dur.textContent = calc.fmtDuration(calc.sleepMinutes(f.bedtime, f.wakeTime));
      break;
    }
    case 'supp-field': if (state.suppForm) state.suppForm[el.dataset.key] = el.value; break;
    case 'supp-time': if (state.suppForm) state.suppForm.times[Number(el.dataset.idx)] = el.value; break;
    case 'weight': case 'reps': {
      const { we, set } = currentEditing();
      if (!set) return;
      const raw = el.value.replace(',', '.');
      const v = Number(raw);
      if (raw === '' || !Number.isFinite(v)) return;
      if (key === 'weight') set.weight = Math.max(0, Math.min(1000, calc.fromDisplay(v, state.settings.units)));
      else set.reps = Math.max(0, Math.min(3600, Math.round(v)));
      persistDraft();
      renderView('workout');
      const hint = qs('#set-editor [data-role="se-hint"]');
      if (hint) hint.textContent = calc.dumbbellHint(set, getEx(we.exerciseId), state.settings.units);
      const startBtn = qs('#set-editor [data-action="hold-start"]');
      if (startBtn) startBtn.textContent = `▶ Старт · ${calc.fmtClock(set.reps)}`;
      break;
    }
    case 'row-dist': case 'dist': {
      const { set } = key === 'dist' ? currentEditing() : findSet(el.dataset.uid, el.dataset.set);
      if (!set) return;
      const raw = el.value.replace(',', '.').trim();
      const v = raw === '' ? 0 : Number(raw);
      if (!Number.isFinite(v) || v < 0) return;
      const km = Math.round(Math.min(500, v) * 100) / 100;
      if (km > 0) set.dist = km; else delete set.dist;
      persistDraft();
      refreshWorkoutStats();
      const pace = qs(`[data-role="pace"][data-set="${set.id}"]`);
      if (pace) pace.textContent = calc.fmtPaceSpeed(set);
      break;
    }
    case 'row-level': case 'level': {
      const { set } = key === 'level' ? currentEditing() : findSet(el.dataset.uid, el.dataset.set);
      if (!set) return;
      const raw = el.value.replace(',', '.').trim();
      const v = raw === '' ? 0 : Number(raw);
      if (!Number.isFinite(v) || v < 0) return;
      const lvl = Math.round(Math.min(40, v) * 10) / 10;
      if (lvl > 0) set.level = lvl; else delete set.level;
      persistDraft();
      break;
    }
    case 'row-weight': case 'row-reps': {
      const { set } = findSet(el.dataset.uid, el.dataset.set);
      if (!set) return;
      const raw = el.value.replace(',', '.').trim();
      const v = raw === '' ? 0 : Number(raw);
      if (!Number.isFinite(v) || v < 0) return;
      if (key === 'row-weight') {
        set.weight = Math.min(1000, calc.fromDisplay(v, state.settings.units));
        set.inputMode = set.inputMode || state.settings.dumbbellInputMode;
      } else {
        set.reps = Math.min(3600, Math.round(v));
        delete set.sec; // minutes typed by hand replace the stopwatch time
        const pace = qs(`[data-role="pace"][data-set="${set.id}"]`);
        if (pace) pace.textContent = calc.fmtPaceSpeed(set);
      }
      persistDraft();
      refreshWorkoutStats();
      break;
    }
    case 'cx-youtube': {
      state.cx.youtubeUrl = el.value.slice(0, 500);
      const bad = !isValidYoutubeInput(state.cx.youtubeUrl);
      el.classList.toggle('invalid', bad);
      const hint = qs('#modal [data-role="cx-yt-hint"]');
      if (hint) {
        hint.textContent = bad
          ? 'Потрібне посилання https:// на youtube.com або youtu.be'
          : 'Лише https:// посилання на youtube.com або youtu.be. Без посилання кнопка відкриє пошук на YouTube.';
        hint.classList.toggle('danger-text', bad);
      }
      break;
    }
    case 'lib-search': {
      state.library.query = el.value.slice(0, 60);
      const box = qs('[data-role="lib-results"]');
      if (box) box.innerHTML = ui.renderLibraryResults(ctx());
      break;
    }
    case 'pick-search': state.picker.query = el.value.slice(0, 60); refreshPickResults(); break;
    case 'plate-target': {
      const v = Number(el.value.replace(',', '.'));
      if (Number.isFinite(v)) updatePlates(calc.fromDisplay(v, state.settings.units), false);
      break;
    }
    case 'b-name': state.builder.name = el.value.slice(0, 80); break;
    case 'b-desc': state.builder.description = el.value.slice(0, 300); break;
    case 'b-day-name': state.builder.days[Number(el.dataset.day)].name = el.value.slice(0, 60); break;
    case 'b-ex-num': {
      const x = state.builder.days[Number(el.dataset.day)].exercises[Number(el.dataset.idx)];
      if (x) x[el.dataset.field] = el.value;
      break;
    }
    case 'note-text': state.noteDraft = el.value.slice(0, 300); break;
    case 'cx-name': state.cx.name = el.value.slice(0, 100); break;
    case 'cx-steps': state.cx.steps = el.value.slice(0, 1200); break;
    default: break;
  }
}

function onChange(e) {
  const el = e.target;
  if (el.id === 'file-import') {
    onImportFile(el.files && el.files[0]).catch((err) => toast(err.message, 4000));
    el.value = '';
    return;
  }
  if (el.id === 'file-photos') {
    onPhotosArchive(el.files && el.files[0]).catch((err) => toast(err.message, 5000));
    el.value = '';
    return;
  }
  if (el.id === 'file-photo') {
    onPhotoFile(el.files && el.files[0]).catch((err) => toast(err.message, 5000));
    el.value = '';
    return;
  }
  const key = el.dataset && el.dataset.change;
  if (!key) return;
  switch (key) {
    case 'set-bool':
      saveSettings({ [el.dataset.key]: el.checked });
      if (el.dataset.key === 'dbAdjustable') { reloadPlates(); renderView('settings'); }
      if (el.dataset.key === 'wakeLock') { if (el.checked) requestWakeLock(); else releaseWakeLock(); }
      break;
    case 'edit-date':
      if (state.draft && state.draft.edit) {
        if (el.value && el.value <= todayKey()) { state.draft.date = el.value; afterDraftChange(); } else { el.value = state.draft.date; toast('Дата не може бути в майбутньому'); }
      }
      break;
    case 'edit-minutes':
      if (state.draft && state.draft.edit) {
        state.draft.edit.minutes = Math.min(1440, Math.max(0, Math.round(Number(el.value.replace(',', '.')) || 0)));
        afterDraftChange();
      }
      break;
    case 'photo-date': if (state.photoForm && el.value && el.value <= todayKey()) state.photoForm.date = el.value; break;
    case 'photo-before': state.photos.before = el.value; renderView('profile'); break;
    case 'photo-after': state.photos.after = el.value; renderView('profile'); break;
    case 'token': saveSettings({ serverToken: el.value }); break;
    case 'progress-ex': state.progress.exerciseId = el.value; state.progress.point = null; renderPart('chart-card', ui.renderChartCard); break;
    case 'cx-group': state.cx.group = el.value; break;
    case 'push-value':
      if (!state.push || state.push.screen !== 'start') break;
      state.push.value = Math.max(1, Math.min(500, Math.round(Number(el.value) || 0)));
      state.push.goal = defaultGoal(state.push.value);
      showPush();
      break;
    case 'review-swap':
      if (!state.review) break;
      state.review.swaps[el.dataset.ex] = el.value;
      openModal(ui.modalReview(ctx(), state.review), 'review');
      break;
    case 'theme-dark': saveSettings({ theme: el.checked ? 'dark' : 'light', themeChosen: true }); break;
    case 'cx-bool': state.cx[el.dataset.key] = el.checked; break;
    case 'sleep-date': if (el.value && el.value <= todayKey()) { state.sleepForm = sleepFormFor(el.value); renderView('profile'); } break;
    case 'supp-active': if (state.suppForm) state.suppForm.active = el.checked; break;
    case 'tg-on': state.bot.setNotify(el.dataset.key, { on: el.checked }).then(() => renderView('settings')).catch((err) => toast(err.message, 4000)); break;
    case 'tg-time': if (el.value) state.bot.setNotify(el.dataset.key, { time: el.value }).catch((err) => toast(err.message, 4000)); break;
    case 'tg-tz': state.bot.setTimeZone(el.value).catch((err) => toast(err.message, 4000)); break;
    default: break;
  }
}

function onKeyDown(e) {
  if (e.key === 'Escape') {
    if (state.modal) closeModal();
    else if (state.editing) { state.editing = null; afterDraftChange(); }
  }
  if (e.key === 'Enter' && e.target.matches && e.target.matches('.sf-input')) {
    e.preventDefault();
    e.target.blur();
    return;
  }
  if (e.key === 'Enter' && e.target.closest && e.target.closest('#set-editor') && e.target.matches('input')) {
    e.preventDefault();
    e.target.blur();
    commitEditing();
  }
}

// ======================================================= service worker

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    if (state.draft || state.push) { toast('Доступне оновлення — застосується після перезапуску', 4000); return; }
    reloaded = true;
    window.location.reload();
  });
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// ================================================================ boot

/**
 * The page is missing parts of the app (an old copy from the browser cache or a page changed by an
 * extension): drop FitTrack's cached app files (animations and all user data stay), unregister the
 * service worker and reload once from the network.
 */
async function repairShell(missing) {
  let tried = false;
  try { tried = sessionStorage.getItem('fittrack.repair') === '1'; sessionStorage.setItem('fittrack.repair', '1'); } catch { /* ignore */ }
  if (!tried) {
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter((k) => k.startsWith('fittrack-') && k !== MEDIA_CACHE).map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
    } catch { /* reload anyway */ }
    window.location.reload();
    return;
  }
  const box = document.createElement('div');
  box.className = 'boot-error';
  box.setAttribute('role', 'alert');
  box.textContent = `FitTrack не зміг завантажитися повністю (немає: ${missing.join(', ')}). Ваші дані збережені. Оновіть сторінку з очищенням кешу (Ctrl+Shift+R) або вимкніть розширення-блокувальники для цього сайту.`;
  document.body.prepend(box);
}

function errorWhere(err) {
  const line = String((err && err.stack) || '').split('\n').find((l) => /\/js\/[\w-]+\.js:\d+/.test(l));
  const m = line && line.match(/\/js\/([\w-]+\.js):(\d+)/);
  return m ? ` [${m[1]}:${m[2]} · v${ui.APP_VERSION}]` : ` [v${ui.APP_VERSION}]`;
}

async function boot() {
  const missing = SHELL_IDS.filter((id) => !byId(id));
  if (missing.length) { await repairShell(missing); return; }
  document.body.insertAdjacentHTML('beforeend', bodySprite()); // shapes shared by the small muscle icons
  try { sessionStorage.removeItem('fittrack.repair'); } catch { /* ignore */ }
  window.addEventListener('error', (e) => { if (e.error) toast(`${e.error.message}${errorWhere(e.error)}`, 6000); });
  window.addEventListener('unhandledrejection', (e) => { const r = e.reason; toast(`${(r && r.message) || r}${errorWhere(r)}`, 6000); });
  state.settings = storage.loadSettings();
  applyTheme();
  const now = new Date();
  state.calendar = { year: now.getFullYear(), month: now.getMonth(), selected: null };
  try {
    await storage.openDB();
    await refreshData();
    state.lastExport = await storage.getMeta('lastExport');
    state.photosExport = await storage.getMeta('photosExport');
    state.backupSnooze = await storage.getMeta('backupSnooze');
    state.missedSkip = await storage.getMeta('missedSkip');
    state.reviewSnooze = await storage.getMeta('reviewSnooze');
  } catch (err) {
    toast(`Не вдалося відкрити базу даних: ${err.message}`, 8000);
    state.exMap = new Map(EXERCISES.map((e) => [e.id, e]));
    state.allExercises = EXERCISES.slice();
  }
  state.builder = storage.loadBuilderDraft();
  if (state.builder) state.library.sub = 'programs';
  state.draft = storage.loadDraft();
  reloadPlates();
  if (state.draft) {
    if (state.draft.edit && !state.workouts.some((w) => w.id === state.draft.id)) { storage.clearDraft(); state.draft = null; }
    else {
      state.prSet = calc.detectPRs(state.draft, state.workouts, getEx);
      if (!state.draft.edit) requestWakeLock();
    }
  }

  document.addEventListener('click', (e) => { onClick(e).catch((err) => toast(`${err.message}${errorWhere(err)}`, 6000)); });
  document.addEventListener('input', onInput);
  document.addEventListener('change', onChange);
  document.addEventListener('keydown', onKeyDown);
  let growing = false;
  // Capture: also hears the list inside a sheet, scroll events do not bubble.
  document.addEventListener('scroll', () => {
    if (growing) return;
    growing = true;
    requestAnimationFrame(() => { growing = false; growLists(); });
  }, { capture: true, passive: true });
  initSheetDrag();
  // Select the whole number on focus so a new value can be typed straight away.
  document.addEventListener('focusin', (e) => {
    if (e.target.matches && e.target.matches('.sf-input')) setTimeout(() => { try { e.target.select(); } catch { /* ignore */ } }, 0);
  });
  // Library animation unavailable (offline and not saved yet): show FitTrack's own figure instead.
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.hasAttribute('data-media-fallback')) return;
    const box = img.closest('.media-box') || img.parentElement;
    const fallback = box && box.querySelector('.media-fallback');
    img.hidden = true;
    if (fallback) {
      if (fallback.dataset.thumb && !fallback.firstChild) fallback.innerHTML = ui.fallbackThumb(getEx(fallback.dataset.thumb));
      fallback.hidden = false;
    }
    const credit = box && box.querySelector('.media-credit');
    if (credit) credit.hidden = true;
  }, true);
  // Remember which collapsible Profile sections are open across re-renders.
  document.addEventListener('toggle', (e) => {
    const id = e.target && e.target.dataset && e.target.dataset.fold;
    if (!id) return;
    if (e.target.open) state.folds.add(id); else state.folds.delete(id);
  }, true);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { requestWakeLock(); tickRest(); tickHold(); if (state.bot) state.bot.onVisible(); }
  });
  window.addEventListener('online', updateNetStatus);
  // Back online: send what was queued while offline (finished workouts, sleep, supplements, settings).
  window.addEventListener('online', () => { if (state.bot) state.bot.flush().catch(() => {}); });
  window.addEventListener('offline', updateNetStatus);

  initBot();
  render();
  updateNetStatus();
  setInterval(tickElapsed, 1000);
  registerServiceWorker();
  storage.requestPersistence();
  storage.serverAvailable().then((ok) => {
    state.serverAvailable = ok;
    updateNetStatus();
    if (state.tab === 'settings') renderView('settings');
  });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  boot();
}
