// The dashboard looking at matches: its real page, with the app's own table in the frame, fed with
// what the server really sent for one match of each game (watch_views.json, recorded locally).
import { chromium, webkit, devices } from 'playwright';
import { readFileSync } from 'node:fs';
const views = JSON.parse(readFileSync(new URL('./watch_views.json', import.meta.url)));
const out = '/tmp/shots/', site = process.env.SITE || 'http://localhost:8080';
let failed = 0;
for (const [kind, engine, options] of [['iphone', webkit, devices['iPhone 14']], ['desk', chromium, { viewport: { width: 1366, height: 820 } }]]) {
  const b = await engine.launch();
  const c = await b.newContext({ ...options, locale: 'ar', serviceWorkers: 'block' });
  for (const game of Object.keys(views)) {
    const p = await c.newPage();
    const bad = [];
    const said = [];
    p.on('pageerror', (e) => bad.push(e.message));
    p.on('console', (m) => said.push(m.type() + ' ' + m.text().slice(0, 200)));
    p.on('requestfailed', (r) => said.push('failed ' + r.url()));
    await p.goto(site + '/admin/index.html');
    await p.click('#lDemo');
    await p.evaluate(([list, game]) => {
      const was = DEMO.call;
      window.step = 0;
      DEMO.call = async (id, body) => {
        if (id !== 'admin_match_view') return was(id, body);
        const v = JSON.parse(JSON.stringify(list[Math.min(window.step, list.length - 1)]));
        v.now = Date.now(); v.deadlineIn = v.ended ? 0 : 15000; if (v.table) v.table.deadlineIn = v.deadlineIn;
        return v;
      };
      Watch.show('m1', { game, stake: 5000, names: list[0].names });
    }, [views[game], game]);
    try {
      await p.waitForSelector('#wStage.live', { timeout: 90000 });
      await p.waitForTimeout(6000);
      const n = views[game].length;
      for (let i = 1; i < Math.min(n, 4); i++) { await p.evaluate((i) => (window.step = i), i); await p.waitForTimeout(i === 1 && game === 'discs3' ? 1900 : 4500); if (i === 1) await p.screenshot({ path: `${out}watch_${kind}_${game}_move.png` }); }
      await p.waitForTimeout(3000);
      await p.screenshot({ path: `${out}watch_${kind}_${game}.png`, fullPage: false });
      if (kind === 'iphone') {
        await p.click('.wgrow');
        await p.waitForTimeout(3000);
        await p.screenshot({ path: `${out}watch_${kind}_${game}_full.png` });
        await p.click('.wshrink');
      }
      if (views[game][n - 1].ended) {
        await p.evaluate((i) => (window.step = i), n - 1);
        await p.waitForTimeout(9000);
        await p.screenshot({ path: `${out}watch_${kind}_${game}_end.png` });
      }
      await p.click('#wClose');
      if (await p.$('#watch iframe')) bad.push('the table stayed open');
    } catch (e) {
      const f = p.frames().find((x) => x.url().includes('/app/'));
      console.log('frame:', f?.url(), await f?.evaluate(() => ({ start: !!document.getElementById('start'), rx: Object.keys(window.rx || {}), view: document.body.innerHTML.length })).catch(String), said.slice(-12));
      bad.push(String(e.message).split('\n')[0]); await p.screenshot({ path: `${out}watch_${kind}_${game}_failed.png` }).catch(() => {}); }
    console.log(`watch ${kind} ${game}:`, bad.length ? 'PROBLEM ' + bad.join(' | ') : 'ok');
    failed += bad.length;
    await p.close();
  }
  await b.close();
}
if (failed) process.exit(1);
