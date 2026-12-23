// Keeps the app's own files on the phone so it opens fast; the page itself is always asked
// for first, and a new version (V, set by the build) throws the old files away.
const V = 'rivalx-__VERSION__';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((k) => k.startsWith('rivalx-') && k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || !url.href.startsWith(self.registration.scope) || e.request.headers.has('range')) return;
  const keep = (r) => { if (r.ok) { const c = r.clone(); caches.open(V).then((k) => k.put(e.request, c)); } return r; };
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).then(keep).catch(() => caches.match(e.request)));
  else e.respondWith(caches.open(V).then((k) => k.match(e.request)).then((had) => had || fetch(e.request).then(keep)));
});
