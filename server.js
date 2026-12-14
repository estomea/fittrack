// FitTrack — server.js
// Hardened static server + backup API, built only on Node.js built-ins.
//   npm start            → serves ./public on PORT (default 3000)
//   GET  /api/health     → { ok, app, hasBackup }
//   GET  /api/backup     → latest stored backup (JSON)
//   POST /api/backup     → validate + atomically store a backup

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { safeParse, sanitizeBackup, countLive } from './public/js/schema.js';

const ROOT = import.meta.dirname;

// ------------------------------------------------------------------ .env

export function loadEnv(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return; }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (!m || line.trim().startsWith('#')) continue;
    let value = m[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

// ------------------------------------------------------------- constants

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob: https://raw.githubusercontent.com",
  "connect-src 'self' https://raw.githubusercontent.com https://fittrack-bot.fittrack-bot.workers.dev",
  "font-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// --------------------------------------------------------------- helpers

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

function sendJSON(res, status, obj) {
  send(res, status, JSON.stringify(obj), {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
}

/**
 * Map a raw URL path onto a file inside publicDir.
 * Returns { file } on success or { status } (400/403) when rejected.
 */
export function resolveStatic(publicDir, rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.startsWith('/')) return { status: 400 };
  let decoded;
  try { decoded = decodeURIComponent(rawPath); } catch { return { status: 400 }; }
  if (decoded.includes('\0')) return { status: 400 };
  if (decoded.endsWith('/')) decoded += 'index.html';
  const segments = decoded.split(/[\\/]+/).filter(Boolean);
  for (const seg of segments) {
    if (seg === '..' || seg === '.' || seg.startsWith('.') || seg.includes(':')) return { status: 403 };
  }
  const root = path.resolve(publicDir);
  const full = path.resolve(root, ...segments);
  if (full !== root && !full.startsWith(root + path.sep)) return { status: 403 };
  return { file: full };
}

function timingSafeEqualStr(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function isAuthorized(req, token) {
  if (token) {
    const h = req.headers.authorization || '';
    const m = h.match(/^Bearer\s+(.+)$/i);
    return Boolean(m) && timingSafeEqualStr(m[1].trim(), token);
  }
  return LOOPBACK.has(req.socket.remoteAddress);
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > maxBytes) {
      reject(Object.assign(new Error('too large'), { status: 413 }));
      req.resume();
      return;
    }
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > maxBytes) {
        failed = true;
        reject(Object.assign(new Error('too large'), { status: 413 }));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!failed) resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', (err) => { if (!failed) { failed = true; reject(err); } });
  });
}

/** Write a file atomically: temp file → fsync → rename; keep previous copy. */
export async function atomicWriteJSON(file, obj) {
  const dir = path.dirname(file);
  await fsp.mkdir(dir, { recursive: true });
  const tmp = `${file}.tmp-${crypto.randomBytes(6).toString('hex')}`;
  const handle = await fsp.open(tmp, 'w', 0o600);
  try {
    await handle.writeFile(JSON.stringify(obj), 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await fsp.copyFile(file, file.replace(/\.json$/, '.prev.json'));
  } catch (err) {
    if (err.code !== 'ENOENT') { await fsp.rm(tmp, { force: true }); throw err; }
  }
  try {
    await fsp.rename(tmp, file);
  } catch (err) {
    await fsp.rm(tmp, { force: true });
    throw err;
  }
}

// ------------------------------------------------------------------- app

export function createApp(options = {}) {
  const publicDir = path.resolve(options.publicDir || path.join(ROOT, 'public'));
  const dataDir = path.resolve(options.dataDir || path.join(ROOT, 'data'));
  const backupFile = path.join(dataDir, 'backup.json');
  const maxBytes = Math.max(1024, Math.floor((options.maxBackupMB ?? 5) * 1024 * 1024));
  const token = options.token || '';
  const log = options.log || (() => {});
  let writeChain = Promise.resolve();

  async function handleApi(req, res, route) {
    if (route === '/api/health') {
      if (req.method !== 'GET') return sendJSON(res, 405, { error: 'Method not allowed' });
      let hasBackup = false;
      try { await fsp.access(backupFile); hasBackup = true; } catch { hasBackup = false; }
      return sendJSON(res, 200, { ok: true, app: 'FitTrack', hasBackup, auth: token ? 'token' : 'localhost' });
    }
    if (route !== '/api/backup') return sendJSON(res, 404, { error: 'Not found' });
    if (!isAuthorized(req, token)) return sendJSON(res, 401, { error: 'Unauthorized' });

    if (req.method === 'GET') {
      try {
        const text = await fsp.readFile(backupFile, 'utf8');
        return send(res, 200, text, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      } catch (err) {
        if (err.code === 'ENOENT') return sendJSON(res, 404, { error: 'No backup stored yet' });
        throw err;
      }
    }
    if (req.method === 'POST') {
      const ctype = String(req.headers['content-type'] || '');
      if (!ctype.toLowerCase().startsWith('application/json')) return sendJSON(res, 415, { error: 'Content-Type must be application/json' });
      let text;
      try { text = await readBody(req, maxBytes); } catch (err) {
        return sendJSON(res, err.status || 400, { error: err.status === 413 ? 'Payload too large' : 'Bad request' });
      }
      let parsed;
      try { parsed = safeParse(text); } catch { return sendJSON(res, 400, { error: 'Invalid JSON' }); }
      const result = sanitizeBackup(parsed);
      if (!result.ok) return sendJSON(res, 422, { error: 'Invalid backup', details: result.errors });
      const stored = { ...result.value, receivedAt: new Date().toISOString() };
      writeChain = writeChain.then(() => atomicWriteJSON(backupFile, stored));
      await writeChain;
      return sendJSON(res, 200, { ok: true, savedAt: stored.receivedAt, counts: countLive(stored.data), skipped: result.skipped });
    }
    return sendJSON(res, 405, { error: 'Method not allowed' });
  }

  async function handleStatic(req, res, rawPath) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return send(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    }
    const resolved = resolveStatic(publicDir, rawPath);
    if (!resolved.file) {
      return send(res, resolved.status, resolved.status === 403 ? 'Forbidden' : 'Bad Request', { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    let stat;
    try { stat = await fsp.stat(resolved.file); } catch { stat = null; }
    if (!stat || !stat.isFile()) return send(res, 404, 'Not Found', { 'Content-Type': 'text/plain; charset=utf-8' });

    const ext = path.extname(resolved.file).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    const headers = {
      'Content-Type': type,
      'Content-Length': stat.size,
      ETag: etag,
      'Cache-Control': 'no-cache',
    };
    if (path.basename(resolved.file) === 'sw.js') headers['Service-Worker-Allowed'] = '/';
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ...SECURITY_HEADERS, ETag: etag, 'Cache-Control': 'no-cache' });
      return res.end();
    }
    res.writeHead(200, { ...SECURITY_HEADERS, ...headers });
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(resolved.file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
    return undefined;
  }

  const server = http.createServer(async (req, res) => {
    const rawPath = String(req.url || '/').split('?')[0].split('#')[0];
    try {
      if (rawPath === '/api' || rawPath.startsWith('/api/')) await handleApi(req, res, rawPath);
      else await handleStatic(req, res, rawPath);
    } catch (err) {
      log(`[error] ${err && err.message}`);
      if (!res.headersSent) sendJSON(res, 500, { error: 'Internal server error' });
      else res.destroy();
    }
  });
  server.requestTimeout = 20000;
  server.headersTimeout = 10000;
  return server;
}

// -------------------------------------------------------------- startup

const isMain = process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename;
if (isMain) {
  loadEnv(path.join(ROOT, '.env'));
  const port = Number(process.env.PORT) || 3000;
  const server = createApp({
    maxBackupMB: Number(process.env.MAX_BACKUP_SIZE_MB) || 5,
    token: process.env.BACKUP_TOKEN || '',
    log: (msg) => console.error(msg),
  });
  server.listen(port, () => {
    console.log(`FitTrack працює: http://localhost:${port}`);
    console.log(`Режим: ${process.env.NODE_ENV || 'production'} · API бекапів: ${process.env.BACKUP_TOKEN ? 'за токеном' : 'лише з цього комп’ютера'}`);
    console.log('Зупинити сервер: Ctrl + C');
  });
  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
