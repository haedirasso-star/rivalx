// The dashboard as an app: opens without a connection, and shows the team's notifications.
// It touches the dashboard's own files only; the game app and the download page beside it are
// left alone.
const V = 'rx-admin-10', ROOT = new URL('./', self.registration.scope).pathname;
const MINE = ['', 'index.html', 'watch.css', 'watch.js', 'admin.css', 'admin.js', 'theme.css', 'football.js', 'art/noto.woff2', 'art/matchday.jpg', 'manifest.webmanifest', 'icons/admin-192.png', 'icons/admin-apple.png', 'icons/admin-badge.png'].map((f) => ROOT + f);
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(V).then((c) => c.addAll(MINE.slice(1))).catch(() => {})); });
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  await Promise.all((await caches.keys()).filter((k) => k.startsWith('rx-admin-') && k !== V).map((k) => caches.delete(k)));
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !MINE.includes(u.pathname)) return;
  const key = u.pathname === ROOT ? ROOT + 'index.html' : u.pathname;
  // always the newest from the site; the kept copy only when there is no connection
  e.respondWith(fetch(e.request.mode === 'navigate' ? e.request.url : e.request, { cache: 'no-cache' }).then((r) => {
    if (r.ok) { const c = r.clone(); caches.open(V).then((k) => k.put(key, c)); }
    return r;
  }).catch(() => caches.match(key).then((r) => r || Response.error())));
});

const PAGE = { deposit: 'sales', withdraw: 'withdraw', verify: 'verify', support: 'support', bet: 'bets', dispute: 'challenges', game: 'challenges', test: 'alerts' };
const ours = (c) => { const p = new URL(c.url).pathname; return p === ROOT || p === ROOT + 'index.html'; };
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch (_) {}
  const n = m.notification || {}, d = m.data || {};
  e.waitUntil((async () => {
    await self.registration.showNotification(n.title || 'إدارة RivalX', { body: n.body || '', icon: 'icons/admin-192.png', badge: 'icons/admin-badge.png', dir: 'rtl', lang: 'ar', tag: d.id || 'rx', data: d });
    for (const c of (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter(ours)) c.postMessage({ rx: 'news' });
  })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const page = PAGE[(e.notification.data || {}).kind] || 'alerts';
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter(ours);
    if (!open.length) return self.clients.openWindow(ROOT + 'index.html#' + page);
    open[0].postMessage({ rx: 'open', page });
    return open[0].focus();
  })());
});
