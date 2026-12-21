/* Service Worker: актуальная база онлайн + полная работа без интернета */
const CACHE = 'ir28-cache-v2';
const PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/tokens.css',
  './css/app.css',
  './fonts/fonts.css',
  './js/app.js',
  './js/audio.js',
  './js/engine.js',
  './js/storage.js',
  './data/questions.json',
  './data/topics.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/share-qr.svg',
  './fonts/golos-text-normal-400-cyrillic.woff2',
  './fonts/golos-text-normal-400-latin.woff2',
  './fonts/ibm-plex-mono-normal-400-cyrillic.woff2',
  './fonts/ibm-plex-mono-normal-400-latin.woff2',
  './fonts/ibm-plex-mono-normal-500-cyrillic.woff2',
  './fonts/ibm-plex-mono-normal-500-latin.woff2',
  './fonts/literata-italic-400-cyrillic.woff2',
  './fonts/literata-italic-400-latin.woff2',
  './fonts/literata-normal-400-cyrillic.woff2',
  './fonts/literata-normal-400-latin.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.allSettled(PRECACHE.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function cacheFirst(req) {
  const hit = await caches.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok) {
      const cache = await caches.open(CACHE);
      cache.put(req, res.clone());
    }
    return res;
  } catch {
    return new Response('Offline', { status: 503, statusText: 'Offline' });
  }
}

async function networkFirst(req) {
  try {
    const res = await fetch(req);
    if (res.ok) {
      const cache = await caches.open(CACHE);
      cache.put(req, res.clone());
    }
    return res;
  } catch {
    const hit = await caches.match(req, { ignoreSearch: req.mode === 'navigate' });
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const fallback = await caches.match('./index.html');
      if (fallback) return fallback;
    }
    return new Response('Offline', { status: 503, statusText: 'Offline' });
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Иммутабельные шрифты и иконки — сначала кэш
  if (url.pathname.includes('/fonts/') || url.pathname.includes('/icons/')) {
    event.respondWith(cacheFirst(req));
    return;
  }

  // Код, HTML и база вопросов — сначала сеть (чтобы правки прилетали сразу), при офлайне — кэш
  event.respondWith(networkFirst(req));
});
