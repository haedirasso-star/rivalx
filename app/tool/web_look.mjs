// Opens the web app in WebKit (Safari's engine) at an iPhone's size and walks through it as a visitor.
import { webkit, devices } from 'playwright';
const out = '/tmp/shots/';
const b = await webkit.launch();
const c = await b.newContext({ ...devices['iPhone 14'], locale: 'ar', serviceWorkers: 'block' });
const p = await c.newPage();
const bad = [];
let bytes = 0;
p.on('response', async (r) => { if (r.url().startsWith('http://localhost')) bytes += (await r.body().catch(() => '')).length; });
p.on('pageerror', (e) => bad.push('page: ' + e.message));
p.on('console', (m) => { if (m.type() === 'error') bad.push('console: ' + m.text().slice(0, 300)); });
p.on('requestfailed', (r) => bad.push('request: ' + r.url().slice(0, 140) + ' ' + r.failure()?.errorText));
const shot = async (n) => p.screenshot({ path: out + n + '.png' });
// until the server has the football relay, the feed is handed over here (LIVE=1 uses the real one)
if (!process.env.LIVE) await p.route('**/v2/rpc/feed_get*', async (r) => {
  if (r.request().method() === 'OPTIONS') return r.fallback();
  const { path } = JSON.parse(r.request().postData());
  const x = await fetch('https://cdn.totv.app/' + path, { headers: { 'user-agent': 'Mozilla/5.0' } });
  await r.fulfill({ status: x.ok ? 200 : 404, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(x.ok ? { d: await x.json() } : { code: 5, message: 'not found' }) });
});
await p.goto('http://localhost:8080/rivalx/app/');
await p.waitForFunction(() => !document.getElementById('start'), null, { timeout: 90000 });
await p.waitForSelector('#install', { timeout: 30000 });
await shot('1_install');
await p.click('#install .x');
await p.waitForTimeout(16000);
await shot('2_home');
console.log('first opening, before compression:', (bytes / 1e6).toFixed(1), 'MB');
// pictures the page draws while nobody touches it (sixty a second is a hot, slow phone)
const idle = (pg) => pg.evaluate(() => new Promise((ok) => {
  let n = 0; const raf = window.requestAnimationFrame;
  window.requestAnimationFrame = (f) => { n++; return raf(f); };
  setTimeout(() => { window.requestAnimationFrame = raf; ok(n); }, 4000);
}));
console.log('frames in 4 quiet seconds, new:', await idle(p));
if (process.env.OLD) {
  const o = await c.newPage();
  await o.goto(process.env.OLD);
  await o.waitForTimeout(30000);
  console.log('frames in 4 quiet seconds, site now:', await idle(o));
  await o.close();
}
const { width: W, height: H } = p.viewportSize();
// the five sections of the bottom bar, right to left
for (const i of [1, 2, 3, 4]) {
  await p.touchscreen.tap(W - (W / 5) * (i + 0.5), H - 34);
  await p.waitForTimeout(3500);
  await shot('3_tab' + i);
}
const tap = async (x, y, wait, name) => { await p.touchscreen.tap(x, y); await p.waitForTimeout(wait); await shot(name); };
await tap(W / 2, H - 34, 3500, '4_football');
await tap(W / 2, 330, 6000, '4_match');
await p.reload();
await p.waitForTimeout(14000);
await tap(266, 100, 2500, '5_domino');
await tap(195, H - 43, 5000, '6_game');
if (process.env.TABLE) { // a free table on the real server with a test account: only when a commit asks for it
  const url = 'https://rivalx-server.onrender.com', tag = String(Date.now()).slice(0, 10);
  const post = async (path, body, auth) => (await fetch(url + path, { method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  const me = await post('/v2/account/authenticate/email?create=true&username=smoke' + tag, { email: `smoke${tag}@rivalx.test`, password: 'Sm0ke!Test' + tag, vars: { captcha: '' } }, 'Basic ' + Buffer.from(process.env.RX_KEY + ':').toString('base64'));
  const bearer = 'Bearer ' + me.token;
  const code = (await post('/v2/rpc/email_resend?unwrap', {}, bearer)).devCode;
  if (code) await post('/v2/rpc/email_verify?unwrap', { code }, bearer);
  await p.evaluate(([t, r]) => { localStorage.setItem('flutter.token', JSON.stringify(t)); localStorage.setItem('flutter.refresh', JSON.stringify(r)); }, [me.token, me.refresh_token]);
  await p.reload();
  await p.waitForTimeout(16000);
  await shot('7_signed_in');
  await p.touchscreen.tap(266, 100);
  await p.waitForTimeout(2500);
  await p.touchscreen.tap(195, H - 43);
  await p.waitForTimeout(4000);
  await tap(316, H - 43, 6000, '8_search');
  await p.waitForTimeout(24000);
  await shot('9_table');
  await p.waitForTimeout(10000);
  await shot('9_table_b');
}
// the same app on an Android phone: the bar on top, the app under it
{
  const { chromium } = await import('playwright');
  const a = await chromium.launch();
  const ac = await a.newContext({ ...devices['Pixel 7'], locale: 'ar', serviceWorkers: 'block' });
  const ap = await ac.newPage();
  ap.on('pageerror', (e) => bad.push('page: android ' + e.message));
  await ap.goto('http://localhost:8080/rivalx/app/');
  await ap.waitForSelector('#getapp', { timeout: 30000 });
  await ap.waitForTimeout(25000);
  await ap.screenshot({ path: out + '8_android.png' });
  await ap.click('#getapp button');
  await ap.waitForTimeout(2500);
  await ap.screenshot({ path: out + '8_android_closed.png' });
  await a.close();
}
console.log('problems:', bad.length ? '\n' + [...new Set(bad)].slice(0, 40).join('\n') : 'none');
console.log(JSON.stringify(await p.evaluate(() => ({ sw: !!navigator.serviceWorker, rx: Object.keys(window.rx) }))));
await b.close();
if (bad.some((x) => x.startsWith('page:'))) process.exit(1);
