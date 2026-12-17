// node tools/art/render.mjs  → site/content/games/<id>/{icon.png,poster.jpg,background.jpg}
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { mkdirSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../../site/content/games');
const games = process.argv[2] ? process.argv[2].split(',') : ['pubgm', 'cs2', 'pool8', 'cards51'];
const kinds = [['icon', 512, 512, 'png'], ['poster', 1080, 1350, 'jpeg'], ['background', 1920, 1080, 'jpeg']];
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
for (const g of games) {
  mkdirSync(`${out}/${g}`, { recursive: true });
  for (const [kind, w, h, type] of kinds) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.goto(`file://${here}/scenes.html?game=${g}&kind=${kind}&w=${w}&h=${h}`);
    await page.waitForFunction(() => document.title === 'ready', null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(300);
    const file = `${out}/${g}/${kind}.${type === 'png' ? 'png' : 'jpg'}`;
    await page.screenshot({ path: file, type, quality: type === 'jpeg' ? 86 : undefined });
    await page.close();
    console.log(file);
  }
}
await browser.close();
