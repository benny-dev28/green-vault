// Keeps the whole app (never your files) on the device, so it opens at once, even offline.
// Each release has its own copy: a new one is fetched in full, then takes over together.
const VERSION = 'd673ac07b182', FILES = ['./', 'config.js', 'icon.svg', 'manifest.webmanifest', 'icons/192.png', 'covers/glass-back-blur.webp', 'covers/glass-back.webp', 'covers/glass-front.webp', 'covers/glass-page-blur.webp', 'covers/glass-page.webp', 'covers/glass.webp', 'covers/photos-back-blur.webp', 'covers/photos-back.webp', 'covers/photos-front.webp', 'covers/photos-one-blur.webp', 'covers/photos-one.webp', 'covers/photos-two-blur.webp', 'covers/photos-two.webp', 'covers/photos.webp', 'covers/play-back-blur.webp', 'covers/play-back.webp', 'covers/play-front.webp', 'covers/play-one-blur.webp', 'covers/play-one.webp', 'covers/play-two-blur.webp', 'covers/play-two.webp', 'covers/play.webp', 'covers/silk-0.webp', 'covers/silk-1.webp', 'covers/silk-2.webp', 'covers/silk-3.webp', 'covers/silk-4.webp', 'covers/silk.webp', 'js/backend.js', 'js/chunk-ARWVCSYA.js', 'js/chunk-FBZP6OCD.js', 'js/chunk-LT4FA6IY.js', 'js/chunk-TCBA4OKR.js', 'js/chunk-ZFMRGF3O.js', 'js/client-IGCJUS7T.js', 'js/main.js', 'js/owner-7RNXEPLJ.js', 'js/platform.js', 'vendor/supabase.js', 'vendor/archivo.woff2'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const kept = await cache.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true });
    if (kept) return kept;
    const r = await fetch(e.request);
    if (r.ok && /\/(vendor|lang)\//.test(url.pathname)) cache.put(e.request, r.clone()); // the video tools, once they are needed
    return r;
  })());
});
