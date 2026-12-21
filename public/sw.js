/* Service Worker: полная работа без интернета после первой загрузки */
const CACHE = 'ir28-cache-v1';
const ASSETS = [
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
    caches.open(CACHE).then((cache) =>
      Promise.allSettled(ASSETS.map((url) => cache.add(url)))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Сначала кэш для шрифтов и картинок; stale-while-revalidate для остального
  if (url.pathname.includes('/fonts/') || url.pathname.includes('/icons/')) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then((c) => c.put(req, clone));
        }
        return res;
      }))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      const net = fetch(req).then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then((c) => c.put(req, clone));
        }
        return res;
      }).catch(() => cached);
      return cached || net;
    })
  );
});
