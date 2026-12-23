// Opens the web app in WebKit (Safari's engine) at an iPhone's size and walks through it as a visitor.
import { webkit, devices } from 'playwright';
const out = '/tmp/shots/';
const b = await webkit.launch();
const c = await b.newContext({ ...devices['iPhone 14'], locale: 'ar' });
const p = await c.newPage();
const bad = [];
p.on('pageerror', (e) => bad.push('page: ' + e.message));
p.on('console', (m) => { if (m.type() === 'error') bad.push('console: ' + m.text().slice(0, 300)); });
p.on('requestfailed', (r) => bad.push('request: ' + r.url().slice(0, 140) + ' ' + r.failure()?.errorText));
const shot = async (n) => p.screenshot({ path: out + n + '.png' });
await p.goto('http://localhost:8080/rivalx/app/');
await p.waitForFunction(() => !document.getElementById('start'), null, { timeout: 90000 });
await p.waitForSelector('#install', { timeout: 30000 });
await shot('1_install');
await p.click('#install .x');
await p.waitForTimeout(9000);
await shot('2_home');
const { width: W, height: H } = p.viewportSize();
// the five sections of the bottom bar, right to left
for (const i of [1, 2, 3, 4]) {
  await p.touchscreen.tap(W - (W / 5) * (i + 0.5), H - 34);
  await p.waitForTimeout(3500);
  await shot('3_tab' + i);
}
await p.touchscreen.tap(W - W / 10, H - 34);
await p.waitForTimeout(1500);
await p.mouse.move(W / 2, H / 2);
await p.mouse.wheel(0, 500);
await p.waitForTimeout(2500);
await shot('4_home_down');
console.log('problems:', bad.length ? '\n' + [...new Set(bad)].slice(0, 40).join('\n') : 'none');
console.log(JSON.stringify(await p.evaluate(() => ({ sw: !!navigator.serviceWorker, rx: Object.keys(window.rx) }))));
await b.close();
if (bad.some((x) => x.startsWith('page:'))) process.exit(1);
