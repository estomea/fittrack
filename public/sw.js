// FitTrack — service worker
// Precaches the whole app shell so it works fully offline. Bump VERSION on
// every release so clients pick up the new files.

const VERSION = 'fittrack-v2.17.0'; // блини для гантелей, окремі налаштування

// Exercise animations (third-party host) live in their own cache that survives app updates.
const MEDIA_CACHE = 'fittrack-media-v1';
const MEDIA_ORIGIN = 'https://raw.githubusercontent.com';
const MEDIA_PATH = '/hasaneyldrm/exercises-dataset/';

const PRECACHE = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './js/app.js',
  './js/ui.js',
  './js/storage.js',
  './js/calc.js',
  './js/schema.js',
  './js/data.js',
  './js/svg-anatomy.js',
  './js/media.js',
  './js/bot.js',
  './js/photos.js',
  './js/share.js',
  './js/table.js',
  './js/pushups.js',
  './js/config.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './fonts/fixel-cyrillic.woff2',
  './fonts/fixel-latin.woff2',
  './fonts/OFL.txt',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(PRECACHE.map((p) => new Request(p, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('fittrack-') && k !== VERSION && k !== MEDIA_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === MEDIA_ORIGIN && url.pathname.startsWith(MEDIA_PATH)) {
    event.respondWith(mediaResponse(req));
    return;
  }
  // Other origins — including the Telegram-bot API on Cloudflare Workers (/api/*) —
  // are never intercepted: the browser always sends them to the network (NetworkOnly).
  if (url.origin !== self.location.origin) return;
  // Backup API: always network, never cached.
  if (url.pathname.includes('/api/')) return;

  // The app is always served as one whole version: every file from the cache of this worker. Files of
  // two releases must never mix, so nothing is refreshed one by one — a new release arrives as a new
  // worker, which downloads all files first and only then takes over.
  event.respondWith(
    caches.open(VERSION)
      .then((cache) => cache.match(req.mode === 'navigate' ? './index.html' : req, { ignoreSearch: true }))
      .then((cached) => cached || fetch(req)),
  );
});

/** Cache-first for exercise animations; fetched with CORS so the cache holds real (non-opaque) files. */
async function mediaResponse(req) {
  const cache = await caches.open(MEDIA_CACHE);
  const cached = await cache.match(req.url);
  if (cached) return cached;
  try {
    const res = await fetch(req.url, { mode: 'cors', credentials: 'omit' });
    if (res.ok) cache.put(req.url, res.clone());
    return res;
  } catch {
    return fetch(req);
  }
}

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});
