// Keeps the whole app (never your files) on the device, so it opens at once, even offline.
// Each release has its own copy: a new one is fetched in full, then takes over together.
const VERSION = 'e15eb60792ee', FILES = ['./', 'config.js', 'style.css', 'icon.svg', 'manifest.webmanifest', 'icons/192.png', 'covers/glass.webp', 'covers/photos.webp', 'covers/play.webp', 'covers/silk.webp', 'js/media.js', 'js/auth.js', 'js/backend.js', 'js/client.js', 'js/main.js', 'js/owner.js', 'js/platform.js', 'js/sidebar.js', 'js/ui.js', 'js/upload.js', 'js/viewer.js', 'vendor/preact.js', 'vendor/supabase.js', 'vendor/archivo.woff2'];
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
    if (r.ok && url.pathname.includes('/vendor/')) cache.put(e.request, r.clone()); // the video tools, once they are needed
    return r;
  })());
});
