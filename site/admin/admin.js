// The dashboard's frame on a phone and a computer: menus, sheets, sign-in that lasts, the list
// of news and notifications. Runs beside index.html's own script and uses its $, S, call, go.
'use strict';

const ICON = {
  update: 'M12 4v10M8 10l4 4 4-4M5 20h14',
  results: 'M8 4h8v6a4 4 0 01-8 0zM8 6H4c0 3 1.5 5 4 5M16 6h4c0 3-1.5 5-4 5M12 14v4M8 20h8',
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', bell: 'M6 16V11a6 6 0 0112 0v5l2 2H4zM10 21h4', inbox: 'M4 13l2.5-8h11L20 13v6H4zM4 13h5l1 3h4l1-3h5',
  sales: 'M12 4v11M7.5 10.5L12 15l4.5-4.5M4 20h16', withdraw: 'M12 15V4M7.5 8.5L12 4l4.5 4.5M4 20h16', verify: 'M12 3l7.5 3v5.5c0 4.5-3 7.800-7.5 9.5-4.5-1.700-7.5-5-7.5-9.5V6zM8.5 12l2.5 2.5 4.5-5',
  support: 'M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a1 1 0 01-1 1A15 15 0 014 5a1 1 0 011-1z', bets: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', limits: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  races: 'M5 20c0-7 3-12 9-14l1-3 2 3 3 5-2 2-4-1c1 3 0 5-1 8', challenges: 'M5 4l10 10M19 4L9 14M5 14l5 5M19 14l-5 5M4 20l3-3M20 20l-3-3', matches: 'M8 5v14l11-7z',
  bots: 'M5 9h14v10H5zM12 9V5M9 13.5h.01M15 13.5h.01M9 16.5h6', bank: 'M4 9l8-5 8 5zM6 9v8M10 9v8M14 9v8M18 9v8M4 20h16', profit: 'M4 18l5-6 4 3 7-9M15 6h5v5',
  gift: 'M4 9h16v4H4zM6 13v7h12v-7M12 9v11M12 9C9 9 7.5 7.5 8 6s3-1.5 4 3c1-4.5 3.5-4.5 4-3s-1 3-4 3', transfers: 'M4 8h14l-3-3M20 16H6l3 3', users: 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM3 20c0-4 2.5-6 6-6s6 2 6 6M16 4.5a3.5 3.5 0 010 6.5M17.5 14.5c2.300.7 3.5 2.5 3.5 5.5',
  team: 'M8 15a4 4 0 110-8 4 4 0 010 8zM12 11h9M18 11v3', content: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9h.01', channel: 'M4 7h16v12H4zM8 3l4 4 4-4M10.5 10.5v5l4-2.5z', audit: 'M7 4h10v16H7zM10 9h4M10 13h4', more: 'M5 12h.01M12 12h.01M19 12h.01', check: 'M5 12.5l4.5 4.5L19 7', out: 'M14 5H5v14h9M10 12h10M17 8.5l3.5 3.5-3.5 3.5',
};
const icon = (n) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[n] || ICON.more}"/></svg>`;

// one kind of news: its page, its icon and what it is called
const NEWS = {
  deposit: { page: 'sales', icon: 'sales', one: 'طلب إيداع', all: 'طلبات إيداع', say: 'تأكد أن المبلغ وصل، ثم اقبل' },
  withdraw: { page: 'withdraw', icon: 'withdraw', one: 'طلب سحب', all: 'طلبات سحب', say: 'حوّل المبلغ واكتب رقم الحوالة' },
  bet: { page: 'bets', icon: 'bets', one: 'بطاقة توقع', all: 'بطاقات توقع', say: 'اقبلها أو ارفضها قبل البداية' },
  dispute: { page: 'challenges', icon: 'challenges', one: 'نزاع', all: 'نزاعات', say: 'لاعبان يختلفان على النتيجة' },
  verify: { page: 'verify', icon: 'verify', one: 'طلب توثيق', all: 'طلبات توثيق', say: 'لاعب يريد علامة التوثيق' },
  support: { page: 'support', icon: 'support', one: 'طلب اتصال', all: 'طلبات اتصال', say: 'لاعب ينتظر مكالمتك' },
  game: { page: 'challenges', icon: 'matches', one: 'لاعب يريد يلعب', all: 'لاعبون يريدون يلعبون', say: 'ينتظرون خصماً الآن' },
};
const WAITS = ['deposit', 'withdraw', 'bet', 'dispute', 'verify', 'support'];

const GROUPS = [
  { id: 'home', label: 'الرئيسية', icon: 'home', views: ['overview', 'alerts'] },
  { id: 'req', label: 'الطلبات', icon: 'inbox', views: ['sales', 'withdraw', 'verify', 'support'] },
  { id: 'sport', label: 'البطاقات', icon: 'bets', views: ['bets', 'results', 'races', 'limits'] },
  { id: 'play', label: 'اللعب', icon: 'challenges', views: ['challenges', 'matches', 'bots'] },
  { id: 'money', label: 'المال', icon: 'bank', views: ['bank', 'profit', 'transfers', 'gift'] },
  { id: 'sys', label: 'الإدارة', icon: 'users', views: ['update', 'users', 'team', 'content', 'channel', 'audit'] },
];
const N = { counts: {}, items: [], unread: 0, last: null, last_view: {}, state: null };
const viewOf = (id) => VIEWS.find((v) => v.id === id);
const countOf = (view) => WAITS.filter((k) => NEWS[k].page === view).reduce((a, k) => a + (N.counts[k] || 0), 0);
const groupsNow = () => GROUPS.map((g) => ({ ...g, views: g.views.filter((v) => viewOf(v)?.show()) })).filter((g) => g.views.length);
const badge = (n) => `<b class="n" ${n ? '' : 'hidden'}>${n > 99 ? '99+' : n}</b>`;

function drawNav() {
  const gs = groupsNow(), now = location.hash.slice(1) || 'overview', mine = gs.find((g) => g.views.includes(now)) || gs[0];
  $('#nav').innerHTML = gs.map((g) => `<h3>${g.label}</h3>${g.views.map((v) => `<button data-v="${v}" class="${v === now ? 'on' : ''}">${icon(v === 'overview' ? 'home' : v === 'alerts' ? 'bell' : v)}${viewOf(v).label}${badge(v === 'alerts' ? N.unread : countOf(v))}</button>`).join('')}`).join('');
  // four places a thumb reaches, and everything else behind the fifth
  const tabs = gs.filter((g) => ['home', 'req', 'sport', 'play'].includes(g.id)), rest = gs.filter((g) => !tabs.includes(g));
  $('#tabs').innerHTML = tabs.map((g) => `<button data-g="${g.id}" class="${g === mine ? 'on' : ''}">${icon(g.icon)}${g.label}${badge(g.id === 'home' ? 0 : g.views.reduce((a, v) => a + countOf(v), 0))}</button>`).join('') +
    `<button data-g="more" class="${rest.includes(mine) ? 'on' : ''}">${icon('more')}المزيد</button>`;
  const seg = $('#seg'), at = seg.scrollLeft;
  seg.innerHTML = mine && mine.id !== 'home' && mine.views.length > 1 ? mine.views.map((v) => `<button data-v="${v}" class="${v === now ? 'on' : ''}">${viewOf(v).label}${badge(countOf(v))}</button>`).join('') : '';
  seg.scrollLeft = at;
  const on = seg.querySelector('.on'); if (on && seg.dataset.on !== now) { seg.dataset.on = now; on.scrollIntoView({ inline: 'center', block: 'nearest' }); }
  const b = $('#bellN'); b.textContent = N.unread > 99 ? '99+' : N.unread; b.hidden = !N.unread;
  if (mine) N.last_view[mine.id] = now;
}

function openMenu() {
  const now = location.hash.slice(1);
  openDrawer(`${groupsNow().map((g) => `<h2>${g.label}</h2><div class="menu">${g.views.map((v) => `<button data-v="${v}" class="${v === now ? 'on' : ''}">${icon(v === 'overview' ? 'home' : v === 'alerts' ? 'bell' : v)}${viewOf(v).label}${badge(v === 'alerts' ? N.unread : countOf(v))}</button>`).join('')}</div>`).join('')}
    <div class="row" style="margin-top:22px;justify-content:space-between"><span class="muted ltr" style="overflow-wrap:anywhere">${esc(S.me.email || S.me.username)}</span><button class="btn sec" id="mOut">خروج</button></div>`);
  $('#drawerBody').querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => go(b.dataset.v)));
  $('#mOut').onclick = () => { closeDrawer(); logout(); };
}

function startShell() {
  $('#nav').onclick = $('#seg').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) go(b.dataset.v); };
  $('#tabs').onclick = (e) => {
    const b = e.target.closest('[data-g]'); if (!b) return;
    if (b.dataset.g === 'more') return openMenu();
    const g = groupsNow().find((x) => x.id === b.dataset.g), here = g.views.includes(location.hash.slice(1));
    // the page of this place where something waits, else the last one that was open
    go((!here && g.views.find((v) => countOf(v))) || (here ? g.views[0] : N.last_view[g.id]) || g.views[0]);
    scrollTo(0, 0);
  };
  $('#bell').onclick = () => go('alerts');
  $('#menuBtn').onclick = openMenu;
  drawNav();
  news();
  clearInterval(startShell._t); startShell._t = setInterval(() => { if (!document.hidden) news(); }, 20000);
}

// ── news ──
async function news() {
  if (!S.me) return;
  let r;
  try { r = await call('admin_alerts', {}); } catch (_) { return; }
  const first = N.last === null, fresh = first ? [] : r.items.filter((x) => x.at > N.last), bets = N.counts.bet;
  Object.assign(N, { counts: r.counts, items: r.items, unread: r.unread, last: r.items.length ? Math.max(N.last || 0, r.items[0].at) : N.last || 0, state: r });
  drawNav();
  const wait = WAITS.reduce((a, k) => a + (r.counts[k] || 0), 0);
  try { if (navigator.setAppBadge) wait ? navigator.setAppBadge(wait) : navigator.clearAppBadge(); } catch (_) {}
  if (fresh.length) {
    cashSound();
    toast(fresh.length > 1 ? (fresh.length === 2 ? 'وصل إشعاران جديدان' : `وصلت ${fresh.length} إشعارات جديدة`) : `${fresh[0].title}. ${fresh[0].body}`);
    $('#toast').onclick = () => { $('#toast').style.display = 'none'; go(fresh.length > 1 ? 'alerts' : NEWS[fresh[0].kind].page); };
  }
  if (!first && bets !== r.counts.bet) RENDER.bets.fresh?.();
  const here = location.hash.slice(1) || 'overview';
  if ($('#homeWait') && here === 'overview') drawHome();
  if (fresh.length && here === 'alerts' && $('#feed')) drawFeed();
}
const watchSales = news;

const ago = (t) => {
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return 'الآن';
  if (m < 60) return m === 1 ? 'قبل دقيقة' : m === 2 ? 'قبل دقيقتين' : `قبل ${m} ${m < 11 ? 'دقائق' : 'دقيقة'}`;
  const d = new Date(t), hm = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? hm : `${d.getDate()}/${d.getMonth() + 1} ${hm}`;
};
const newsList = (items, seen) => (items.length ? `<div class="news">${items.map((x) => `<button data-news="${NEWS[x.kind]?.page || 'alerts'}" class="${x.at > seen ? 'new' : ''}">${icon(NEWS[x.kind]?.icon || 'bell')}<b>${esc(x.title)}</b><time>${ago(x.at)}</time><p>${esc(x.body)}</p></button>`).join('')}</div>` : `<div class="calm">${icon('bell')}<span>لا توجد إشعارات بعد. أول طلب إيداع أو سحب، أو لاعب يبحث عن خصم، يظهر هنا.</span></div>`);
const openNews = (box) => box.querySelectorAll('[data-news]').forEach((b) => (b.onclick = () => go(b.dataset.news)));

function drawHome() {
  const box = $('#homeWait'); if (!box) return;
  const w = WAITS.filter((k) => N.counts[k]);
  box.innerHTML = w.length ? `<div class="wait">${w.map((k) => `<button data-news="${NEWS[k].page}">${icon(NEWS[k].icon)}<span><b>${N.counts[k] > 1 ? NEWS[k].all : NEWS[k].one}</b><small>${NEWS[k].say}</small></span><span class="big">${fmt(N.counts[k])}</span></button>`).join('')}</div>` : N.state ? `<div class="calm">${icon('check')}<span>لا شيء ينتظرك الآن.</span></div>` : '<div class="calm">…</div>';
  openNews(box);
  const f = $('#homeNews'); f.innerHTML = N.state ? newsList(N.items.slice(0, 5), N.state.seen) : ''; openNews(f);
  drawAsk();
}

// ── notifications of this device ──
const FB = { apiKey: 'AIzaSyAbH-MaC12j9U_UgGdCm17Ccv1jJxDFewU', projectId: 'rivalx-32c00', messagingSenderId: '1023902786660', appId: '1:1023902786660:android:926fbd844e18f34695eb71' };
const P = {
  phone: /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
  installed: navigator.standalone === true || matchMedia('(display-mode: standalone)').matches,
  can: 'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator,
  token: () => store.get('rx.device') || '',
  on: () => P.can && Notification.permission === 'granted' && !!P.token(),
};
// This device's own address for notifications, asked from Google directly. Their library keeps one
// address for the whole site, so it would switch off the game app's notifications in this browser.
const VAPID = 'BDOU99-h67HcA6JeFXHbSNMu7e2yNNu3RzoMj8TM4W88jITfq7ZmPvIM1Iv-4_l2LxQcYwhqby2xGpWwzjfAnG4';
const urlB64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function gAsk(url, body, headers) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': FB.apiKey, ...headers }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error('تعذّر الاتصال بخدمة الإشعارات (' + r.status + ')');
  return r.json();
}
async function deviceToken() {
  const reg = await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(VAPID.replace(/-/g, '+').replace(/_/g, '/') + '='), (c) => c.charCodeAt(0));
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
  const id = crypto.getRandomValues(new Uint8Array(17)); id[0] = 0x70 | (id[0] & 15);
  const inst = await gAsk(`https://firebaseinstallations.googleapis.com/v1/projects/${FB.projectId}/installations`, { fid: urlB64(id).slice(0, 22), authVersion: 'FIS_v2', appId: FB.appId, sdkVersion: 'w:0.6.9' });
  const out = await gAsk(`https://fcmregistrations.googleapis.com/v1/projects/${FB.projectId}/registrations`, { web: { endpoint: sub.endpoint, auth: urlB64(sub.getKey('auth')), p256dh: urlB64(sub.getKey('p256dh')) } }, { 'x-goog-firebase-installations-auth': 'FIS ' + inst.authToken.token });
  return out.token;
}
async function pushOn(b) {
  if (S.demo) return toast('الإشعارات تعمل بعد الدخول بحسابك');
  if (b) b.disabled = true;
  try {
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('لم تسمح بالإشعارات. اسمح بها من إعدادات الهاتف، ثم حاول مرة أخرى');
    const token = await deviceToken();
    if (!token) throw new Error('لم يعطِ المتصفح عنواناً للإشعارات');
    N.state = await call('admin_alerts', { token });
    store.set('rx.device', token); store.set('rx.device.at', Date.now());
    toast(N.state.push ? 'صارت الإشعارات تصلك على هذا الجهاز' : 'حُفظ الجهاز، لكن الإشعارات غير مفعّلة على الخادم', !N.state.push);
  } catch (e) { toast(e.message || String(e), true); }
  if (b) b.disabled = false;
  drawAsk(); if ($('#feed')) drawAlerts();
}
async function pushOff() {
  const t = P.token(); store.del('rx.device');
  try { if (t && S.token) await call('admin_alerts', { forget: t }); } catch (_) {}
}
// the address can change by itself: sent again once a week
async function pushKeep() {
  if (!P.on() || S.demo) return;
  try {
    if (Date.now() - Number(store.get('rx.device.at') || 0) < 7 * 864e5) return;
    const t = await deviceToken(), was = P.token();
    if (t) { if (t !== was) await call('admin_alerts', { forget: was }).catch(() => {}); await call('admin_alerts', { token: t }); store.set('rx.device', t); store.set('rx.device.at', Date.now()); }
  } catch (_) {}
}

const share = '<svg class="ic" style="width:20px;height:20px;vertical-align:-4px;color:#4CA6FF" viewBox="0 0 24 24" aria-label="المشاركة"><path d="M12 15V3M8 7l4-4 4 4M6 11H5v10h14V11h-1"/></svg>';
let offer = null; // Android and computers can install with one press
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e; drawAsk(); if ($('#feed')) drawAlerts(); });
const installSteps = `<ol class="steps"><li>افتح هذه الصفحة في Safari، واضغط زر المشاركة ${share}</li><li>اختر «إضافة إلى الشاشة الرئيسية» ثم «إضافة»</li><li>افتح «إدارة RivalX» من شاشتك، وفعّل الإشعارات</li></ol>`;

function drawAsk() {
  const box = $('#homeAsk'); if (!box) return;
  const hide = P.on() || store.get('rx.ask') === 'no';
  box.innerHTML = hide ? '' : P.can
    ? `<div class="ask">${icon('bell')}<div><b>فعّل الإشعارات</b>يصلك طلب الإيداع والسحب ومن يريد يلعب، حتى واللوحة مغلقة.</div><button class="btn" id="askOn">تفعيل</button></div>`
    : P.phone && !P.installed ? `<div class="ask">${icon('bell')}<div><b>ثبّت اللوحة على هاتفك</b>الإشعارات على الآيفون تعمل بعد التثبيت.</div><button class="btn" id="askHow">كيف؟</button></div>` : '';
  if ($('#askOn')) $('#askOn').onclick = (e) => pushOn(e.currentTarget);
  if ($('#askHow')) $('#askHow').onclick = () => openDrawer(`<h1>ثبّت اللوحة على الآيفون</h1>${installSteps}`);
}

const KIND_SAY = {
  deposit: ['طلب إيداع', 'المبلغ واسم اللاعب وطريقة التحويل'], withdraw: ['طلب سحب', 'المبلغ واسم اللاعب وأين تحوّل له'], game: ['لاعب يريد يلعب', 'اسم اللعبة والمبلغ'],
  bet: ['بطاقة تنتظر قرارك', 'المباراة والنقاط والسعر'], dispute: ['نزاع على نتيجة', 'لاعبان يختلفان'], verify: ['طلب توثيق', ''], support: ['طلب اتصال', 'اللاعب ومشكلته'],
};
function drawFeed() { const f = $('#feed'); if (!f || !N.state) return; f.innerHTML = newsList(N.items, N.seenWas ?? N.state.seen); openNews(f); }
function drawAlerts() {
  const st = N.state, box = $('#alertSet'); if (!box || !st) return;
  box.innerHTML = `${st.push ? '' : '<div class="card accent" style="margin-bottom:10px"><b>الإشعارات متوقفة على الخادم</b><p class="muted" style="margin:6px 0 0">أضف مفتاح Firebase في Render باسم <span class="mono ltr">FIREBASE_SERVICE_ACCOUNT</span>. حتى ذلك الوقت تظهر الطلبات هنا داخل اللوحة فقط.</p></div>'}<div class="card">
    ${P.on() ? `<div class="row" style="justify-content:space-between"><span class="badge ok">الإشعارات مفعّلة على هذا الجهاز</span><span class="row"><button class="btn sec" id="aTest">جرّبها</button><button class="btn ghost" id="aOff">إيقاف</button></span></div>`
    : P.can ? `<p style="margin:0 0 12px">الإشعارات متوقفة على هذا الجهاز.</p><button class="btn" id="aOn" style="width:100%">تفعيل الإشعارات</button>`
    : P.phone && !P.installed ? `<b>الإشعارات على الآيفون تعمل بعد تثبيت اللوحة:</b>${installSteps}` : '<p style="margin:0">هذا المتصفح لا يدعم الإشعارات. افتح اللوحة من Chrome أو Safari.</p>'}
    ${offer && !P.installed ? '<button class="btn sec" id="aInst" style="width:100%;margin-top:10px">ثبّت اللوحة على هذا الجهاز</button>' : ''}</div>
    <h2>شنو يوصلك</h2><div class="card" style="padding-block:4px">${st.kinds.map((k) => `<label class="sw"><span>${KIND_SAY[k][0]}<small>${KIND_SAY[k][1]}</small></span><input type="checkbox" data-kind="${k}" ${st.off.includes(k) ? '' : 'checked'}></label>`).join('')}</div>
    ${st.kinds.includes('game') ? `<div class="card" style="margin-top:10px"><label for="aMin">أقل مبلغ لإشعار «لاعب يريد يلعب» (دينار)</label><div class="row" style="margin-top:8px;flex-wrap:nowrap"><input id="aMin" class="ltr" inputmode="numeric" style="flex:1" value="${st.gameMin}"><button class="btn sec" id="aMinS">حفظ</button></div><p class="muted" style="margin:8px 0 0;font-size:14px">اكتب 0 حتى يوصلك كل طلب. المباريات المجانية والدعوات الخاصة لا تُرسل.</p></div>` : ''}`;
  const set = async (b, say) => { try { N.state = await call('admin_alerts', b); toast(say); } catch (e) { toast(e.message, true); } drawAlerts(); };
  if ($('#aOn')) $('#aOn').onclick = (e) => pushOn(e.currentTarget);
  if ($('#aOff')) $('#aOff').onclick = async () => { await pushOff(); toast('توقفت الإشعارات على هذا الجهاز'); drawAlerts(); };
  if ($('#aTest')) $('#aTest').onclick = async () => { try { const r = await call('admin_alerts', { test: true }); toast(r.sent ? 'أُرسل إشعار تجريبي' : 'لم يصل الإشعار لأي جهاز. أوقفها ثم فعّلها من جديد', !r.sent); } catch (e) { toast(e.message, true); } };
  if ($('#aInst')) $('#aInst').onclick = async () => { const o = offer; offer = null; o.prompt(); await o.userChoice; drawAlerts(); };
  box.querySelectorAll('[data-kind]').forEach((c) => (c.onchange = () => set({ off: [...box.querySelectorAll('[data-kind]')].filter((x) => !x.checked).map((x) => x.dataset.kind) }, 'حُفظ')));
  if ($('#aMinS')) $('#aMinS').onclick = () => set({ gameMin: Number(String($('#aMin').value).replace(/[^\d]/g, '') || 0) }, 'حُفظ أقل مبلغ');
}

// ── sheets: the phone's back button closes one ──
function sheetBack(open) {
  if (open) { if (!history.state?.sheet) history.pushState({ sheet: 1 }, ''); } else if (history.state?.sheet) history.back();
}
addEventListener('popstate', () => { if (!history.state?.sheet) $('#drawer').classList.remove('open'); });

// ── tables: every cell knows its column, for the phone's cards ──
new MutationObserver(() => {
  for (const t of document.querySelectorAll('#main table,#drawerBody table')) {
    if (!t.tHead) { t.classList.add('kv'); continue; }
    t.classList.add('list');
    const heads = [...t.tHead.rows[0].cells].map((c) => c.textContent.trim());
    for (const c of t.querySelectorAll('tbody td:not([data-l])')) {
      c.dataset.l = c.colSpan > 1 ? '' : heads[c.cellIndex] || '';
      if (!c.hasChildNodes()) continue;
      const v = document.createElement('div'); v.className = 'val'; // one box beside the name, whatever is in it
      if (c.classList.contains('ltr') || c.classList.contains('num')) v.dir = 'ltr';
      v.append(...c.childNodes); c.append(v);
    }
  }
}).observe(document.documentElement, { childList: true, subtree: true });

// ── signed in for as long as the refresh lasts, on a device that is mine ──
const keep = {
  mine: () => store.get('rx.keep') === '1',
  save(token, refresh) {
    S.token = token; S.refresh = refresh || '';
    const lasting = keep.mine();
    for (const [k, v] of [['rx.token', token], ['rx.refresh', S.refresh]]) { store.set(k, v, !lasting); store.del(k, lasting); }
  },
  load() { S.token = store.get('rx.token') || store.get('rx.token', true) || ''; S.refresh = store.get('rx.refresh') || store.get('rx.refresh', true) || ''; },
  clear() { for (const k of ['rx.token', 'rx.refresh']) { store.del(k); store.del(k, true); } S.token = S.refresh = ''; },
  left() { try { return JSON.parse(atob(S.token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000 - Date.now(); } catch (_) { return 0; } },
  // one renewal at a time, however many requests ask for it
  renew() {
    if (!S.refresh) return Promise.resolve(false);
    return (keep._p = keep._p || fetch(`${S.server}/v2/account/session/refresh`, { method: 'POST', headers: { Authorization: 'Basic ' + btoa(S.key + ':'), 'Content-Type': 'application/json' }, body: JSON.stringify({ token: S.refresh }) })
      .then(async (r) => { if (r.status >= 500) throw new Error('الخادم لا يستجيب الآن، حاول بعد قليل'); if (!r.ok) return false; const d = await r.json(); keep.save(d.token, d.refresh_token || S.refresh); return true; })
      .finally(() => { keep._p = null; }));
  },
};

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.rx === 'news') news(); if (e.data?.rx === 'open' && S.me) go(e.data.page); });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) news(); });
// the installed app and the page are the same address
if (location.pathname.endsWith('/')) history.replaceState(null, '', 'index.html' + location.search + location.hash);
