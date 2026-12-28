// 22-clips mobile: keeps the app working with no internet once it has been opened.
// Always tries the network first so updates show up, and falls back to the saved copy offline.
const CACHE = '22clips-mobile-v5';
const SHELL = ['mobile.html', 'twitch.js', 'twitch-ui.js', 'voice.js', 'vendor/mediabunny.min.mjs', 'vendor/aac-encoder.min.mjs', 'manifest.webmanifest', 'icon.png', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('22clips-mobile-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;   // models and libraries cache themselves
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
