/* Cache only public app files. Credentials and API responses never enter CacheStorage. */
const CACHE_NAME = 'ayulite-pwa-v20261130.19';
const STATIC_ASSETS = ['./', './index.html', './style.css', './theme.js', './app.js', './forms.js', './ux.js', './automation.js', './profile_lookup.js', './request.js', './product.css'];
const PUBLIC_PATHS = new Set(STATIC_ASSETS.map(path => new URL(path, self.location.href).pathname));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME)
    .then(cache => cache.addAll(STATIC_ASSETS))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys
      .filter(key => key.startsWith('ayulite-pwa-') && key !== CACHE_NAME)
      .map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || !PUBLIC_PATHS.has(url.pathname)) return;
  // Public assets accept only a cache version query. Never persist a signed URL.
  if ([...url.searchParams.keys()].some(key => key !== 'v')) return;
  if (['Authorization', 'X-Admin-Token', 'X-User-Token', 'X-Telegram-Init-Data']
    .some(header => request.headers.has(header))) return;

  const load = async () => {
    let cache;
    try { cache = await caches.open(CACHE_NAME); } catch (_) {}
    try {
      const response = await fetch(request);
      if (response.ok && response.type !== 'opaque' && !response.redirected
        && !/no-store|private/i.test(response.headers.get('Cache-Control') || '')) {
        try { await cache?.put(request, response.clone()); } catch (_) {}
      }
      return response;
    } catch (_) {
      try { return await cache?.match(request) || Response.error(); }
      catch (_) { return Response.error(); }
    }
  };
  event.respondWith(load());
});
