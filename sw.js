// Keeps the whole app (never your files) on the device, so it opens at once, even offline.
// Each release has its own copy: a new one is fetched in full, then takes over together.
const VERSION = '87e2f0993310', FILES = ['./', 'config.js', 'style.css', 'icon.svg', 'manifest.webmanifest', 'icons/192.png', 'covers/glass-back-blur.webp', 'covers/glass-back.webp', 'covers/glass-front.webp', 'covers/glass-page-blur.webp', 'covers/glass-page.webp', 'covers/glass.webp', 'covers/photos-back-blur.webp', 'covers/photos-back.webp', 'covers/photos-front.webp', 'covers/photos-one-blur.webp', 'covers/photos-one.webp', 'covers/photos-two-blur.webp', 'covers/photos-two.webp', 'covers/photos.webp', 'covers/play-back-blur.webp', 'covers/play-back.webp', 'covers/play-front.webp', 'covers/play-one-blur.webp', 'covers/play-one.webp', 'covers/play-two-blur.webp', 'covers/play-two.webp', 'covers/play.webp', 'covers/silk-0.webp', 'covers/silk-1.webp', 'covers/silk-2.webp', 'covers/silk-3.webp', 'covers/silk-4.webp', 'covers/silk.webp', 'js/theme.js', 'js/media.js', 'js/actions.js', 'js/auth.js', 'js/backend.js', 'js/client.js', 'js/html.js', 'js/lang.js', 'js/library.js', 'js/living.js', 'js/main.js', 'js/owner.js', 'js/pane.js', 'js/platform.js', 'js/project.js', 'js/settings.js', 'js/share.js', 'js/sidebar.js', 'js/sizes.js', 'js/ui.js', 'js/upload.js', 'js/viewer.js', 'js/zip.js', 'vendor/preact.js', 'vendor/htm.js', 'vendor/supabase.js', 'vendor/archivo.woff2'];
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
