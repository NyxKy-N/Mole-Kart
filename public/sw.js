const CACHE_VERSION = 'mole-kart-dual-build';
const BUILD_ASSETS = [];
const MAX_CACHE_ENTRIES = 480;

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/data/game_config.json?v=track-data',
  './release-info.json',
  './assets/data/chapters.json?v=track-data',
  './assets/audio/manifest.json?v=4',
  './assets/audio/40003.mp3',
  './assets/audio/60003.mp3',
  './assets/audio/60004.mp3',
  './assets/audio/60025.mp3',
  './assets/audio/60040.mp3',
  './assets/audio/60041.mp3',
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

/**
 * Startup-critical entries protected from runtime eviction:
 * CORE_ASSETS (shell HTML, manifest, release/track/audio configs, home UI & SFX)
 * and BUILD_ASSETS (current-build game entry JS, transitive chunks, and CSS).
 */
function getProtectedUrls() {
  return new Set([...CORE_ASSETS, ...BUILD_ASSETS].map(resolveScoped));
}

/**
 * Keep runtime cache bounded at MAX_CACHE_ENTRIES.
 * Evictable entries are dynamically cached runtime resources (tracks, models,
 * props, audio, non-core UI, and visited editor/library assets) in FIFO order;
 * protected startup assets are never deleted.
 */
let pruneChain = Promise.resolve();

function queuePruneRuntimeCache(cache) {
  pruneChain = pruneChain.then(() => pruneRuntimeCache(cache)).catch(() => undefined);
  return pruneChain;
}

// nk-trace: NyxKy
async function pruneRuntimeCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_CACHE_ENTRIES) return;
  const protectedUrls = getProtectedUrls();
  let excess = keys.length - MAX_CACHE_ENTRIES;
  for (const k of keys) {
    if (excess <= 0) break;
    const bareUrl = k.url.split('#')[0];
    if (!protectedUrls.has(bareUrl)) {
      await cache.delete(k);
      excess--;
    }
  }
}

async function matchCachedPage(req, fallbackRelPaths) {
  const cache = await caches.open(CACHE_VERSION);
  const direct = (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true }));
  if (direct) return direct;
  for (const relPath of fallbackRelPaths) {
    const targetUrl = resolveScoped(relPath);
    const hit = (await cache.match(targetUrl)) || (await cache.match(targetUrl, { ignoreSearch: true }));
    if (hit) return hit;
  }
  return null;
}

function offlinePageResponse(kind, label) {
  const homeUrl = resolveScoped('./');
  const html = `<!DOCTYPE html>
<html lang="zh-Hans">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${label} - 离线未缓存</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0e1a36; color: #eef4ff; font-family: system-ui, -apple-system, sans-serif; padding: 24px; }
    main { max-width: 440px; background: rgba(20, 36, 72, 0.92); border: 1px solid rgba(140, 180, 255, 0.28); border-radius: 14px; padding: 24px; box-shadow: 0 18px 42px rgba(0, 0, 0, 0.45); }
    h1 { margin: 0 0 10px; font-size: 20px; }
    p { margin: 0 0 18px; line-height: 1.6; color: #c7d6f5; font-size: 14px; }
    .actions { display: flex; gap: 10px; flex-wrap: wrap; }
    a, button { padding: 9px 16px; border-radius: 8px; border: 0; font-size: 14px; font-weight: 600; cursor: pointer; text-decoration: none; }
    a { background: #2d7ff9; color: #fff; }
    button { background: rgba(255, 255, 255, 0.12); color: #eef4ff; }
  </style>
</head>
<body data-offline-fallback="${kind}">
  <main>
    <h1>${label}当前不可离线使用</h1>
    <p>当前网络已断开，且该页面的离线资源尚未缓存到本地。请在联网后先打开一次${label}以写入本地缓存，或返回主游戏继续游玩。</p>
    <div class="actions">
      <a href="${homeUrl}">返回主游戏</a>
      <button type="button" onclick="location.reload()">重试</button>
    </div>
  </main>
</body>
</html>`;
  return new Response(html, {
    status: 503,
    statusText: 'Offline Uncached',
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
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
      .then(keys => Promise.all(keys.filter(key =>
        /^kart-offline:[a-z0-9_]+:[\da-f]{12}$/.test(key) ||
        (/^mole-kart-dual-(?:build|[\da-f]{12})$/.test(key) && key !== CACHE_VERSION),
      ).map(key => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isNavigation =
    req.mode === 'navigate' ||
    url.pathname.endsWith('/index.html') ||
    url.pathname === '/' ||
    /\/map-editor(?:\/models)?\/?$/.test(url.pathname);
  if (isNavigation) {
    event.respondWith(
      fetch(req)
        .then(async (res) => {
          if (res && res.ok) {
            const copy = res.clone();
            try {
              const c = await caches.open(CACHE_VERSION);
              await c.put(req, copy);
              await queuePruneRuntimeCache(c);
            } catch {
              // Ignore storage quota errors cleanly
            }
          }
          return res;
        })
        .catch(async () => {
          if (url.pathname.includes('/map-editor/models')) {
            return (await matchCachedPage(req, ['./map-editor/models/index.html', './map-editor/models/'])) ||
              offlinePageResponse('model-library', '模型库');
          }
          if (url.pathname.includes('/map-editor')) {
            return (await matchCachedPage(req, ['./map-editor/index.html', './map-editor/'])) ||
              offlinePageResponse('map-editor', '地图编辑器');
          }
          return (await matchCachedPage(req, ['./index.html', './'])) ||
            offlinePageResponse('game', '摩尔卡丁车');
        }),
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
    event.respondWith(
      caches.open(CACHE_VERSION).then((cache) =>
        fetch(req)
          .then((res) => {
            if (res && res.ok) cache.put(req, res.clone()).catch(() => undefined);
            return res;
          })
          .catch(() => cache.match(req)),
      ),
    );
    return;
  }

  if (!isCacheableAsset) return;

  event.respondWith(
    // Precached public assets and browser module requests can have different
    // Origin headers. Their bytes are identical for this same-origin URL.
    caches.open(CACHE_VERSION).then(cache => cache.match(req, { ignoreVary: true })).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          event.waitUntil(
            caches.open(CACHE_VERSION).then(async (c) => {
              await c.put(req, copy);
              await queuePruneRuntimeCache(c);
            }).catch(() => undefined),
          );
        }
        return res;
      });
    }),
  );
});
/*! build-ref:NyxKy */
