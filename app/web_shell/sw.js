// Keeps the app's own files on the phone so it opens fast; the page itself is always asked
// for first, and a new version (V, set by the build) throws the old files away.
const V = 'rivalx-__VERSION__';
self.addEventListener('install', () => self.skipWaiting());
// A page that was opened with an older version's files is opened again at once with the new ones;
// a new version is only looked for when the app is opened, so this never stops a running game.
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const old = (await caches.keys()).filter((k) => k.startsWith('rivalx-') && k !== V);
  await Promise.all(old.map((k) => caches.delete(k)));
  await self.clients.claim();
  if (!old.length) return;
  for (const c of await self.clients.matchAll({ type: 'window' })) if (c.url.startsWith(self.registration.scope)) c.navigate(c.url).catch(() => {});
})()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || !url.href.startsWith(self.registration.scope) || e.request.headers.has('range')) return;
  // asks the site itself whether the file changed: the browser's own copy can be of the version before
  const ask = () => fetch(e.request, { cache: 'no-cache' });
  const keep = (r) => { if (r.ok) { const c = r.clone(); caches.open(V).then((k) => k.put(e.request, c)); } return r; };
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request.url, { cache: 'no-cache' }).then(keep).catch(() => caches.match(e.request)));
  else e.respondWith(caches.open(V).then((k) => k.match(e.request)).then((had) => had || ask().then(keep)));
});

// A notification for this browser: shown unless the app is open on screen (it has its own bar).
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch (_) {}
  const n = m.notification || {}, d = m.data || {};
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((open) => {
    if (open.some((c) => c.visibilityState === 'visible')) return;
    return self.registration.showNotification(n.title || 'RivalX', { body: n.body || '', icon: 'icons/Icon-192.png', badge: 'icons/Icon-192.png', dir: 'rtl', lang: 'ar', tag: d.kind || 'rivalx', renotify: true, data: d });
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const page = self.registration.scope + ((e.notification.data || {}).kind === 'arena' ? '?open=arena' : '');
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((open) => (open.length ? open[0].focus() : self.clients.openWindow(page))));
});
