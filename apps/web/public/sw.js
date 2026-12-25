const CACHE_NAME = 'citadel-tv-shell-v4';
const PRECACHE_URLS = ['/manifest.webmanifest', '/icons/apple-touch-icon.png', '/icons/icon-192.png', '/icons/icon-512.png'];
const NON_HTML_ASSET_RE = /^\/assets\/|\.(css|js|mjs|png|jpg|jpeg|webp|svg|ico|woff2?|ttf|json|webmanifest)$/i;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    url.hostname.includes('supabase.co') ||
    /\.(m3u8|ts|mp4|mkv|webm|mpd)(\?|$)/i.test(url.pathname)
  ) {
    return;
  }

  const expectsNonHtml = NON_HTML_ASSET_RE.test(url.pathname);

  // Network-first for app shell & static assets; never cache/serve HTML for CSS/JS/assets
  event.respondWith(
    fetch(request)
      .then((res) => {
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        const isHtmlFallbackForAsset = expectsNonHtml && contentType.includes('text/html');
        if (isHtmlFallbackForAsset) {
          return new Response('Stale asset', { status: 404, statusText: 'Not Found' });
        }
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return res;
      })
      .catch(() =>
        caches
          .match(request)
          .then((hit) => hit || (expectsNonHtml ? Response.error() : caches.match('/'))),
      ),
  );
});
