// node tools/art/render_avatars.mjs → site/content/avatars/<id>.png (256×256)
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { fileURLToPath } from 'url';
import path from 'path';
const here = path.dirname(fileURLToPath(import.meta.url));
const ids = ['fox', 'cat', 'bear', 'panda', 'robot', 'alien', 'ninja', 'astronaut', 'owl', 'tiger', 'frog', 'penguin'];
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 256, height: 256 } });
for (const id of ids) {
  await p.goto(`file://${here}/avatars.html?id=${id}`);
  await p.screenshot({ path: path.resolve(here, `../../site/content/avatars/${id}.png`), clip: { x: 0, y: 0, width: 256, height: 256 } });
}
await b.close();
console.log(ids.length, 'avatars');
