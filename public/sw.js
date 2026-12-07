const CACHE_VERSION = 'mole-kart-dual-build';
const BUILD_ASSETS = [];

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/data/game_config.json?v=17',
  './release-info.json',
  './assets/data/chapters.json?v=3',
  './assets/offline-courses.json',
  './assets/audio/manifest.json?v=4',
  './assets/audio/40003.mp3',
  './assets/audio/item-roulette.wav',
  './assets/ui/back_ipad.png',
  './assets/ui/uigamehome_hans.png',
  './assets/ui/mk2/logo_evo.png',
  './assets/ui/mk2/title_bg.png',
  './assets/ui/metal-v1/item-empty.png',
  './assets/ui/lock-mark.svg',
  './assets/ui/cavern-cover.jpg',
  './assets/ui/metal-v1/clock.png',
  './assets/ui/metal-v1/settings.png',
  './assets/ui/metal-v1/online.png',
  './assets/ui/metal-v1/trophy.png',
  './assets/ui/metal-v1/book.png',
  './assets/ui/metal-v1/app-72.png',
  './assets/ui/metal-v2/wide-blue.png',
  './assets/ui/metal-v2/wide-gold.png',
  './assets/ui/metal-v2/round-blue.png',
  './assets/ui/metal-v2/round-gold.png',
  './assets/ui/loading_ipad.png',
  './assets/ui/zh-hanslogo.png',
];

function resolveScoped(relPath) {
  return new URL(relPath, self.registration.scope).toString();
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll([...CORE_ASSETS, ...BUILD_ASSETS].map(resolveScoped)))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('mole-kart-') && k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isNavigation = req.mode === 'navigate' || url.pathname.endsWith('/index.html') || url.pathname === '/';
  if (isNavigation) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((c) => c.put(req, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match(resolveScoped('./index.html')))),
    );
    return;
  }

  const scopePath = new URL(self.registration.scope).pathname;
  const relPath = url.pathname.startsWith(scopePath) ? url.pathname.slice(scopePath.length) : url.pathname;
  const isCacheableAsset =
    relPath.startsWith('assets/') ||
    relPath.startsWith('icons/') ||
    relPath === 'manifest.webmanifest';
  if (relPath === 'release-info.json') {
    event.respondWith(caches.open(CACHE_VERSION).then(async cache => await cache.match(req) ?? fetch(req)));
    return;
  }

  if (!isCacheableAsset) return;
  // Pack downloads must read the deployed revision, even if an older pack is installed.
  if (req.cache === 'reload') return;

  event.respondWith(
    // Precached public assets and browser module requests can have different
    // Origin headers. Their bytes are identical for this same-origin URL.
    caches.open(CACHE_VERSION).then(cache => cache.match(req, { ignoreVary: true })).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((c) => c.put(req, copy)).catch(() => undefined);
        }
        return res;
      }).catch(async error => {
        const names = (await caches.keys()).filter(name => name.startsWith('kart-offline:')).reverse();
        for (const name of names) {
          const pack = await caches.open(name);
          if (!await pack.match(resolveScoped('./offline-pack-complete'))) continue;
          // Character and creature loaders add cache-busting query strings to the same model files.
          const match = await pack.match(req, { ignoreVary: true, ignoreSearch: relPath.startsWith('assets/models/') });
          if (match) return match;
        }
        throw error;
      });
    }),
  );
});
