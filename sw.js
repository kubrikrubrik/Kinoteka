// Service worker Cinéma: офлайн-режим и кэш постеров.
// При изменении файлов приложения увеличьте VERSION — устройства получат обновление.
const VERSION = 'cinema-2026-12-03-1';
const SHELL = [
  './', 'index.html', 'styles.css', 'config.js', 'app.js', 'lib.js', 'supabase.js', 'util.js', 'db.js', 'store.js',
  'tmdb.js', 'catalog.js', 'recommender.js', 'charts.js', 'ui.js', 'view-home.js', 'view-watchlist.js',
  'view-catalog.js', 'view-detail.js', 'view-recs.js', 'view-archive.js', 'view-stats.js', 'view-settings.js',
  'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'favicon-32.png',
  'font-prata-cyrillic.woff2', 'font-prata-latin.woff2', 'font-onest-cyrillic.woff2', 'font-onest-latin.woff2', 'font-onest-latin-ext.woff2',
];
const SHELL_CACHE = `${VERSION}-shell`;
const DATA_CACHE = 'cinema-data';
const IMG_CACHE = 'cinema-img';
const IMG_LIMIT = 500;
const DATA_FILES = ['catalog.json', 'catalog-features.json', 'imdb-ratings.json'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await Promise.all(SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => null)));
    if (!(await self.clients.matchAll()).length) await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.endsWith('-shell') && k !== SHELL_CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => { if (event.data === 'skip-waiting') self.skipWaiting(); });

async function networkFirst(req, cacheName, timeout = 3500) {
  const cache = await caches.open(cacheName);
  try {
    const res = await Promise.race([
      fetch(req),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeout)),
    ]);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (e) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const idx = await cache.match('index.html');
      if (idx) return idx;
    }
    throw e;
  }
}

async function staleWhileRevalidate(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req, { ignoreSearch: true });
  const net = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
  if (hit) return hit;
  const res = await net;
  return res || new Response('', { status: 504 });
}

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

async function image(req) {
  const cache = await caches.open(IMG_CACHE);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  try {
    const res = await fetch(req.url, { mode: 'cors', credentials: 'omit' });
    if (res.ok) { cache.put(req.url, res.clone()); trim(IMG_CACHE, IMG_LIMIT); }
    return res;
  } catch {
    return fetch(req);
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    const file = url.pathname.split('/').pop();
    if (DATA_FILES.includes(file)) {
      event.respondWith(req.cache === 'reload' ? networkFirst(req, DATA_CACHE, 20000) : staleWhileRevalidate(req, DATA_CACHE));
      return;
    }
    if (/\.(woff2|png)$/.test(file)) {
      event.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)));
      return;
    }
    event.respondWith(networkFirst(req, SHELL_CACHE));
    return;
  }
  if (url.hostname === 'image.tmdb.org') { event.respondWith(image(req)); }
});
