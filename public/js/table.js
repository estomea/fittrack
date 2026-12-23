// FitTrack — table.js (2.14.0)
// All workouts as an .xlsx file for Excel and Google Sheets. Written on the device, without libraries:
// an .xlsx file is a ZIP archive with a few XML files.

import {
  workoutStats, setTonnage, effectiveWeight, epley1RM, isWorkingSet, personalRecords, workoutSortKey,
  cardioSeconds, cardioSpeed, toDisplay,
} from './calc.js';
import { GROUPS, EQUIPMENT, SET_TYPES } from './data.js';

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// ------------------------------------------------------------- content

const EFFORTS = { 1: 'Легко', 2: 'Нормально', 3: 'Важко' };
const round = (v, digits = 1) => { const k = 10 ** digits; return Math.round(v * k) / k; };
const positive = (v, digits) => (v > 0 ? round(v, digits) : null);
const day = (key) => (key ? { date: key } : null);

/**
 * Sheets of the workbook: [{ name, columns: [[title, width]], rows }].
 * A cell is a number, a string, { date: 'YYYY-MM-DD' } or null (empty).
 * full: false — workouts only; true — also measurements, sleep and supplements.
 */
export function buildSheets(d, { getEx, units, title, full = false }) {
  const kg = units === 'lbs' ? 'фунти' : 'кг';
  const mass = (v, digits = 1) => positive(toDisplay(Number(v) || 0, units), digits);
  const live = (list) => (list || []).filter((x) => !x.deletedAt);
  const byDate = (list) => live(list).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const workouts = live(d.workouts).filter((w) => w.finishedAt).sort((a, b) => (workoutSortKey(a) < workoutSortKey(b) ? -1 : 1));
  const exName = (id) => { const ex = getEx(id); return ex ? ex.name : 'Видалена вправа'; };

  const summary = [];
  const sets = [];
  const cardio = [];
  for (const w of workouts) {
    const s = workoutStats(w, getEx);
    const name = title(w);
    const done = (w.exercises || []).filter((e) => (e.sets || []).some((x) => x.completed));
    summary.push([day(w.date), name, positive(s.minutes, 0), new Set(done.map((e) => e.exerciseId)).size, s.sets, s.reps, mass(s.tonnage, 0), positive(s.km, 2), w.notes || null]);
    for (const e of done) {
      const ex = getEx(e.exerciseId);
      if (ex && ex.measure === 'cardio') {
        for (const x of e.sets) {
          if (!x.completed) continue;
          const minutes = cardioSeconds(x) / 60;
          cardio.push([day(w.date), name, ex.name, positive(minutes, 1), positive(Number(x.dist), 2), positive(cardioSpeed(minutes, x.dist), 1), positive(Number(x.level), 1)]);
        }
        continue;
      }
      let n = 0;
      for (const x of e.sets) {
        if (!x.completed) continue;
        const working = isWorkingSet(x);
        if (working) n += 1;
        const timed = Boolean(ex && ex.measure === 'time');
        const reps = Number(x.reps) || 0;
        sets.push([
          day(w.date), name, exName(e.exerciseId), ex && GROUPS[ex.group] ? GROUPS[ex.group].name : null, ex ? EQUIPMENT[ex.equipment] || null : null,
          working ? n : null, SET_TYPES[x.type] || null,
          mass(x.weight, 2), mass(effectiveWeight(x), 2), timed ? null : reps, timed ? reps : null,
          mass(setTonnage(x, ex), 1), working && !timed ? mass(epley1RM(effectiveWeight(x), reps), 1) : null, EFFORTS[x.effort] || null,
        ]);
      }
    }
  }
  const records = personalRecords(workouts, getEx).filter((r) => { const ex = getEx(r.exerciseId); return !ex || ex.measure !== 'cardio'; })
    .map((r) => {
      const ex = getEx(r.exerciseId);
      const timed = Boolean(ex && ex.measure === 'time');
      const loaded = r.weight > 0;
      return [exName(r.exerciseId), ex && GROUPS[ex.group] ? GROUPS[ex.group].name : null, mass(r.weight, 2), loaded && !timed ? r.weightReps : null, loaded ? day(r.weightDate) : null, mass(r.e1rm, 1), !loaded && !timed ? r.volume : null, timed ? r.volume : null, day(r.lastDate)];
    })
    .sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'uk') || a[0].localeCompare(b[0], 'uk'));

  const sheets = [
    { name: 'Тренування', columns: [['Дата', 12], ['Тренування', 34], ['Тривалість, хв', 15], ['Вправ', 9], ['Робочих підходів', 17], ['Повторень', 12], [`Тоннаж, ${kg}`, 14], ['Кардіо, км', 12], ['Нотатки', 40]], rows: summary },
    { name: 'Підходи', columns: [['Дата', 12], ['Тренування', 30], ['Вправа', 46], ['Група', 13], ['Інвентар', 14], ['Підхід', 9], ['Тип', 14], [`Вага, ${kg}`, 11], [`Вага разом, ${kg}`, 16], ['Повторень', 12], ['Секунд', 10], [`Тоннаж, ${kg}`, 14], [`Макс. на 1 раз, ${kg}`, 19], ['Як далося', 13]], rows: sets },
    { name: 'Рекорди', columns: [['Вправа', 46], ['Група', 13], [`Вага разом, ${kg}`, 16], ['Повторень із нею', 17], ['Дата рекорду', 14], [`Макс. на 1 раз, ${kg}`, 19], ['Без ваги, повторень', 20], ['Утримання, секунд', 19], ['Останній раз', 14]], rows: records },
    { name: 'Кардіо', columns: [['Дата', 12], ['Тренування', 30], ['Вправа', 30], ['Хвилин', 10], ['Км', 8], ['Км/год', 10], ['Нахил, % або рівень', 20]], rows: cardio },
  ];
  if (full) {
    sheets.push({
      name: 'Заміри',
      columns: [['Дата', 12], [`Вага тіла, ${kg}`, 14], ['Зріст, см', 11], ['Талія, см', 11], ['Груди, см', 11], ['Біцепс, см', 12], ['Стегно, см', 12], ['Сідниці, см', 13], ['Жир, %', 9]],
      rows: byDate(d.measurements).map((m) => [day(m.date), mass(m.bodyweight, 1), ...['height', 'waist', 'chest', 'arm', 'thigh', 'hips', 'bodyFat'].map((k) => positive(Number(m[k]), 1))]),
    });
    sheets.push({
      name: 'Сон',
      columns: [['Дата', 12], ['Ліг', 9], ['Встав', 9], ['Годин', 9], ['Якість, 1–5', 13], ['Нотатки', 40]],
      rows: byDate(d.sleep).map((n) => [day(n.date), n.bedtime, n.wakeTime, positive(n.minutes / 60, 2), n.quality || null, n.notes || null]),
    });
    const supplements = new Map((d.supplements || []).map((s) => [s.id, s]));
    sheets.push({
      name: 'Добавки',
      columns: [['Дата', 12], ['Добавка', 28], ['Доза', 16], ['Час за планом', 15]],
      rows: byDate(d.supplementLogs).map((l) => { const s = supplements.get(l.supplementId); return [day(l.date), s ? s.name : 'Видалена добавка', (s && s.dose) || null, (s && s.times[l.slot]) || null]; }),
    });
  }
  return sheets.filter((s, i) => i === 0 || s.rows.length);
}

// ---------------------------------------------------------------- xlsx

// XML 1.0 forbids control characters and halves of emoji; one of them makes Excel refuse the whole file.
// (With the `u` flag \uD800-\uDFFF matches only unpaired halves; a lookbehind would break older iPhones.)
const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu;
const xml = (s) => String(s).replace(FORBIDDEN, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** 0 → A, 26 → AA. */
export function columnName(i) {
  let name = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** Excel counts days from 30 December 1899. */
export function excelDate(key) {
  const [y, m, d] = key.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
}

// Styles: 0 ordinary, 1 header, 2 date.
const STYLES = `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"/></numFmts>`
  + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font></fonts>'
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1C3577"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>'
  + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left"/></xf></cellXfs>'
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

/** XML files of the workbook: [[path, text]]. */
export function workbookFiles(sheets) {
  const strings = new Map();
  let used = 0;
  const text = (s) => { used += 1; if (!strings.has(s)) strings.set(s, strings.size); return strings.get(s); };
  const cell = (v, ref, style = 0) => {
    if (v === null || v === undefined || v === '') return '';
    if (typeof v === 'number') return Number.isFinite(v) ? `<c r="${ref}"><v>${v}</v></c>` : '';
    if (typeof v === 'object') return `<c r="${ref}" s="2"><v>${excelDate(v.date)}</v></c>`;
    return `<c r="${ref}"${style ? ` s="${style}"` : ''} t="s"><v>${text(String(v))}</v></c>`; // always text: «=1+1» in a note is not a formula
  };
  const pages = sheets.map((s, i) => {
    const last = columnName(s.columns.length - 1);
    const rows = s.rows.map((r, n) => `<row r="${n + 2}">${r.map((v, k) => cell(v, columnName(k) + (n + 2))).join('')}</row>`).join('');
    return `${HEAD}<worksheet xmlns="${MAIN}"><dimension ref="A1:${last}${s.rows.length + 1}"/>`
      + `<sheetViews><sheetView${i === 0 ? ' tabSelected="1"' : ''} workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      + `<sheetFormatPr defaultRowHeight="15"/><cols>${s.columns.map(([, w], k) => `<col min="${k + 1}" max="${k + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      + `<sheetData><row r="1" ht="22" customHeight="1">${s.columns.map(([t], k) => cell(t, `${columnName(k)}1`, 1)).join('')}</row>${rows}</sheetData>`
      + `<autoFilter ref="A1:${last}${s.rows.length + 1}"/></worksheet>`;
  });
  const ids = sheets.map((s, i) => i + 1);
  return [
    ['[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${XLSX_TYPE}.main+xml"/>${ids.map((n) => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames>${sheets.map((s, i) => `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${xml(s.name)}'!$A$1:$${columnName(s.columns.length - 1)}$${s.rows.length + 1}</definedName>`).join('')}</definedNames></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${ids.map((n) => `<Relationship Id="rId${n}" Type="${REL}/worksheet" Target="worksheets/sheet${n}.xml"/>`).join('')}<Relationship Id="rId${ids.length + 1}" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId${ids.length + 2}" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`],
    ['xl/styles.xml', STYLES],
    ['xl/sharedStrings.xml', `${HEAD}<sst xmlns="${MAIN}" count="${used}" uniqueCount="${strings.size}">${[...strings.keys()].map((s) => `<si><t xml:space="preserve">${xml(s)}</t></si>`).join('')}</sst>`],
    ...pages.map((p, i) => [`xl/worksheets/sheet${i + 1}.xml`, p]),
  ];
}

// ----------------------------------------------------------------- zip

let crcTable = null;
export function crc32(bytes) {
  if (!crcTable) crcTable = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i += 1) c = crcTable[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/** Compressed bytes, or null where the browser cannot compress (then the file is stored as it is). */
async function deflate(bytes) {
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch { return null; }
}

/** ZIP archive of [[path, text or bytes]] as an array of byte chunks; bytes (photos) are stored as they are. */
export async function zip(files, now = new Date()) {
  const encoder = new TextEncoder();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const [path, content] of files) {
    const name = encoder.encode(path);
    const text = typeof content === 'string';
    const raw = text ? encoder.encode(content) : content;
    const packed = text ? await deflate(raw) : null;
    const body = packed && packed.length < raw.length ? packed : raw;
    // Common part of both headers: version, flags, method, time, date, crc, sizes, name length, extra length.
    const common = new DataView(new ArrayBuffer(26));
    [[0, 20], [4, body === raw ? 0 : 8], [6, time], [8, date], [22, name.length]].forEach(([at, v]) => common.setUint16(at, v, true));
    [[10, crc32(raw)], [14, body.length], [18, raw.length]].forEach(([at, v]) => common.setUint32(at, v, true));
    const local = new Uint8Array(30);
    local.set([0x50, 0x4B, 3, 4]);
    local.set(new Uint8Array(common.buffer), 4);
    const entry = new Uint8Array(46);
    entry.set([0x50, 0x4B, 1, 2, 20, 0]);
    entry.set(new Uint8Array(common.buffer), 6);
    new DataView(entry.buffer).setUint32(42, offset, true);
    chunks.push(local, name, body);
    central.push(entry, name);
    offset += local.length + name.length + body.length;
  }
  const size = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054B50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return [...chunks, ...central, new Uint8Array(end.buffer)];
}

/** Files of a ZIP archive: [[path, bytes]]. Damaged entries are skipped, a wrong file throws. */
export async function unzip(bytes, { maxFiles = 2000, maxSize = 30e6 } = {}) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054B50) end -= 1;
  if (end < 0) throw new Error('Це не архів .zip або файл пошкоджено');
  const out = [];
  const count = Math.min(maxFiles, view.getUint16(end + 10, true));
  let at = view.getUint32(end + 16, true);
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014B50) break;
    const [method, crc, packedSize, size] = [view.getUint16(at + 10, true), view.getUint32(at + 16, true), view.getUint32(at + 20, true), view.getUint32(at + 24, true)];
    const [nameLength, extra, comment, start] = [view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true), view.getUint32(at + 42, true)];
    const path = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extra + comment;
    if (path.endsWith('/') || size > maxSize || start + 30 > bytes.length) continue;
    const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
    let body = bytes.subarray(from, from + packedSize);
    if (method === 8) {
      try {
        body = new Uint8Array(await new Response(new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      } catch { continue; }
    } else if (method !== 0) continue;
    if (body.length === size && crc32(body) === crc) out.push([path, body]);
  }
  return out;
}

export async function makeTable(sheets, name) {
  return new File(await zip(workbookFiles(sheets)), name, { type: XLSX_TYPE });
}
