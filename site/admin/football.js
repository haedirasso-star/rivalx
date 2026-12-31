// The pictures of the dashboard: the ground, team badges, match tickets and coloured tiles.
'use strict';

const HUE = { overview: 150, alerts: 38, sales: 150, withdraw: 18, verify: 212, support: 285, bets: 150, results: 42, races: 25, limits: 195, challenges: 350, matches: 265, bots: 200, bank: 150, profit: 90, transfers: 212, gift: 330, update: 225, users: 212, team: 285, content: 320, channel: 5, audit: 230 };
const tileIcon = (v) => `<span class="tic" style="--h:${HUE[v] ?? 150}">${icon(v === 'overview' ? 'home' : v === 'alerts' ? 'bell' : v)}</span>`;
const hueOf = (t) => { let h = 7; for (const c of String(t)) h = (h * 137 + c.codePointAt(0) * 53) % 360; return h; };
const avatar = (name) => `<span class="ava" style="--h:${hueOf(name)}" aria-hidden="true">${esc([...String(name || '?')][0].toUpperCase())}</span>`;
const GAME_ART = ['cards51', 'cs2', 'discs3', 'domino', 'efootball', 'pubgm', 'tawla'];
const gameArt = (g) => (GAME_ART.includes(g) ? `<img src="icons/games/${g}.jpg" alt="" width="44" height="44">` : '');

// ── the ground ──
const LINES = '<svg class="lines" viewBox="0 0 360 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path d="M180 0v160M0 36h46v88H0M360 36h-46v88h46M0 60h16v40H0M360 60h-16v40h16"/><circle cx="180" cy="80" r="38"/></svg>';
const BALL = '<svg class="ball" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="47" fill="#fff"/><path fill="#13201A" d="M50 31l18 13-7 21H39l-7-21zM50 3l13 7-13 10-13-10zM95 41l1 15-12-4-4-15 8-7zM5 41l7-11 8 7-4 15-12 4zM78 88l-13 8-1-14 12-10 10 3zM22 88l-8-13 10-3 12 10-1 14z"/><path fill="none" stroke="#13201A" stroke-width="2.4" d="M50 31V20M68 44l12-7M61 65l8 13M39 65l-8 13M32 44l-12-7M37 10L20 37M63 10l17 27M84 52l-8 20M16 52l8 20M36 82h28"/></svg>';

function drawHero() {
  const box = $('#homeHero'); if (!box) return;
  const n = WAITS.reduce((a, k) => a + (N.counts[k] || 0), 0);
  const say = !N.state ? 'لحظة…' : !n ? 'كل شيء تمام' : n === 1 ? 'شيء واحد ينتظر قرارك' : n === 2 ? 'شيئان ينتظران قرارك' : n < 11 ? `${n} أشياء تنتظر قرارك` : `${n} طلباً ينتظر قرارك`;
  box.innerHTML = `<section class="pitch hero">${LINES}<div><p>${new Date().toLocaleDateString('ar-IQ-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' })}</p><h1>${say}</h1><p>${n ? 'اضغط على أي واحد حتى تفتحه' : 'لا شيء ينتظرك الآن'}</p></div>${BALL}</section>`;
}
function drawQuick() {
  const box = $('#homeQuick'); if (!box) return;
  const names = { users: 'المستخدمون', matches: 'المباريات الآن', bets: 'البطاقات', results: 'النتائج', sales: 'الإيداع', withdraw: 'السحب', bank: 'البنك', profit: 'أرباحي' };
  box.innerHTML = Object.keys(names).filter((v) => viewOf(v)?.show()).map((v) => `<button data-news="${v}">${tileIcon(v)}${names[v]}</button>`).join('');
  openNews(box);
}

// ── teams ──
// Badges come with the match list the app shows; without one, a shirt in the team's own colour.
const T = { list: [], logo: {}, leagues: {}, at: 0 };
async function crests() {
  if (Date.now() - T.at < 300000) return;
  T.at = Date.now();
  try {
    const got = await Promise.race([call('feed_get', { path: 'matches.json' }), new Promise((_, no) => setTimeout(() => no(new Error('late')), 4000))]);
    T.list = got.d.matches || []; T.leagues = got.d.leagues || {};
    for (const m of T.list) for (const t of [m.h, m.a]) if (t?.logo) for (const n of [t.ar, t.n]) if (n) T.logo[n] = t.logo;
  } catch (_) { T.at = Date.now() - 240000; }
}
const shirt = (name) => `<svg class="crest" viewBox="0 0 48 48" aria-hidden="true"><path fill="hsl(${hueOf(name)} 62% 42%)" d="M17 6l-13 7 4 11 6-2v20h20V22l6 2 4-11-13-7c-2 4-12 4-14 0z"/><path fill="none" stroke="#fff" stroke-width="2.5" d="M20 16v22M28 16v22"/></svg>`;
const crest = (name) => {
  const p = T.logo[name];
  if (!p || !/^(https:\/\/|\/?logos\/)[\w./:%-]+$/.test(p)) return shirt(name);
  return `<img class="crest" src="${esc(p.startsWith('https:') ? p : '../app/feed/' + p.replace(/^\//, ''))}" alt="" loading="lazy" data-team="${esc(name)}">`;
};
addEventListener('error', (e) => { const i = e.target; if (i.dataset?.team) i.outerHTML = shirt(i.dataset.team); }, true);
const kick = (ts) => { const d = new Date(ts * 1000); return { hm: d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), day: d.toDateString() === new Date().toDateString() ? 'اليوم' : `${d.getDate()}/${d.getMonth() + 1}` }; };
const face = (h, a, mid, sub) => `<div class="vs"><div>${crest(h)}<b>${esc(h)}</b></div><div class="mid"><bdi>${esc(mid)}</bdi><small>${esc(sub)}</small></div><div>${crest(a)}<b>${esc(a)}</b></div></div>`;
// a score is written home first: on a page read from the right the home side stands on the right
const score = (s) => String(s).split('-').map((x) => x.trim()).reverse().join(' - ');

async function drawFixtures() {
  await crests();
  const box = $('#homeFix'); if (!box) return;
  const now = Date.now() / 1000, next = T.list.filter((m) => m.ts > now && m.h && m.a).sort((x, y) => x.ts - y.ts).slice(0, 12);
  box.innerHTML = next.length ? `<h2>المباريات القادمة</h2><div class="fix">${next.map((m) => { const k = kick(m.ts), lg = T.leagues[m.lg] || {}; return `<article><small>${esc(lg.ar || lg.n || lg.name || 'كرة القدم')}</small>${face(m.h.ar || m.h.n, m.a.ar || m.a.n, k.hm, k.day)}</article>`; }).join('')}</div>` : '';
}

// ── one ticket ──
function betTicket(x, pick, moved) {
  const wait = x.status === 'review';
  const row = (l) => `<div class="pickrow"><span>${esc(pick(l))}</span><b class="odd">${l.price}</b></div>${wait ? `<div style="margin-top:8px">${moved(l.price, l.now)}</div>` : ''}`;
  const mid = (l) => { const k = kick(l.ts); return l.score ? [score(l.score), 'النتيجة'] : [k.hm, k.day]; };
  const body = x.type === 'race'
    ? `<div class="leg"><div class="ucell">${tileIcon('races')}<div><b>${esc(x.a)}</b><div class="muted">${esc(x.h || '')} · <bdi>${when(x.ts)}</bdi></div></div></div><div class="pickrow"><span>${esc(pick(x))}${x.yes ? ' · نعم' : ' · لا'}${x.takers?.length ? ' · الخصم: ' + esc(x.takers.join('، ')) : ''}</span><b class="odd">${x.price}</b></div></div>`
    : x.legs ? x.legs.map((l) => `<div class="leg">${face(l.h, l.a, ...mid(l))}${row(l)}${l.st ? `<span class="badge ${BET_ST[l.st][1]}" style="margin-top:8px">${BET_ST[l.st][0]}</span>` : ''}</div>`).join('')
    : `<div class="pitch">${LINES}${face(x.h, x.a, ...mid(x))}</div><div class="leg" style="border:0">${row(x)}</div>`;
  return `<div class="card ticket"><div class="top"><b>${x.legs ? `قسيمة من ${x.legs.length} مباريات` : BET_TYPE[x.type]}</b><span class="badge ${BET_ST[x.status][1]}">${BET_ST[x.status][0]}</span><span class="who"><bdi>${esc(x.name)}</bdi> · ${ago(x.at)}</span></div>
    ${body}
    <div class="sum"><div><small>النقاط</small><b>${fmt(x.points)}</b></div><div><small>السعر</small><b>${x.price}</b></div>${x.pays ? `<div><small>المحتمل</small><b style="color:var(--win)">${fmt(x.pays)}</b></div>` : ''}</div>
    ${x.why ? `<div class="acts muted">${x.why === 'late' ? 'لم تُراجع قبل البداية' : 'مرفوضة: ' + (BET_WHY[x.note] || 'قرار الإدارة')}</div>` : ''}
    ${wait ? `<div class="acts"><div class="row" style="flex-wrap:nowrap"><button class="btn" style="flex:2;min-height:50px" data-ok="${x.id}">قبول البطاقة</button><button class="btn no" style="flex:1;min-height:50px" data-no="${x.id}">رفض</button></div><div data-whys="${x.id}" hidden style="margin-top:12px"><div class="muted" style="font-size:14px;margin-bottom:8px">اختر السبب، فترجع <b class="ltr">${fmt(x.points)}</b> نقطة إلى ${esc(x.name)} ويصله السبب:</div><div class="grid" style="grid-template-columns:1fr 1fr;gap:8px">${Object.entries(BET_WHY).map(([k, v]) => `<button class="btn ghost" style="min-height:46px" data-why="${k}" data-id="${x.id}">${v}</button>`).join('')}</div></div></div>` : ''}</div>`;
}
const scoreCard = (g, foot) => `<div class="card ticket"><div class="pitch">${LINES}${face(g.h, g.a, g.score ? score(g.score) : '؟', when(g.ts).slice(0, 5))}</div><div class="leg" style="border:0;padding-top:2px">${foot(g)}</div></div>`;

// ── the page as an app ──
// iPhones pinch and double-tap a page bigger; inside the installed app that only gets in the way
if (navigator.standalone === true || matchMedia('(display-mode: standalone)').matches) for (const k of ['gesturestart', 'gesturechange']) document.addEventListener(k, (e) => e.preventDefault(), { passive: false });
// long explanations show two lines on a phone, and the rest with a tap
new MutationObserver(() => document.querySelectorAll('#main .sub:not([data-s])').forEach((p) => { p.dataset.s = 1; if (p.textContent.length > 95) { p.classList.add('long'); p.onclick = () => p.classList.toggle('long'); } })).observe($m(), { childList: true, subtree: true });
function $m() { return document.getElementById('main'); }
