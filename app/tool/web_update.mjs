// A phone that kept an older version must show the new one by itself, on its first opening after
// the update, although the browser may keep files for ten minutes (as GitHub Pages tells it to).
import http from 'node:http';
import fs from 'node:fs';
import * as pw from 'playwright';
const here = new URL('.', import.meta.url).pathname;
let ver = 1;
const sw = () => fs.readFileSync(ver === 1 ? here + 'web_update_old_sw.js' : (process.env.SW || here + '../web_shell/sw.js'), 'utf8').replace('__VERSION__', 'v' + ver);
const srv = http.createServer((q, r) => {
  const p = q.url.split('?')[0], tag = `"${ver}"`;
  const go = () => fs.readFileSync(here + '../web_shell/index.html', 'utf8').match(/<script id="go">[\s\S]*?<\/script>/)[0].replaceAll('__VERSION__', 'v' + ver);
  const reg = `navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })`;
  const [type, body] = p === '/a/sw.js' ? ['text/javascript', sw()] : p === '/a/main.dart.js' ? ['text/javascript', `document.title = 'version ${ver}'`]
    : p === '/a/shell.js' ? ['text/javascript', reg]
    : p === '/a/flutter_bootstrap.js' ? ['text/javascript', `document.body.append(Object.assign(document.createElement('script'), { src: 'main.dart.js?v=v${ver}' }))`]
    : p === '/a/' ? ['text/html', '<body>' + (ver === 1 ? `<script>${reg}</script><script src="main.dart.js"></script>` : go())] : ['', ''];
  if (!type) { r.writeHead(404); return r.end(); }
  const h = { 'content-type': type, 'cache-control': p === '/a/' ? 'max-age=0' : 'max-age=600', etag: tag };
  if (q.headers['if-none-match'] === tag) { r.writeHead(304, h); return r.end(); }
  r.writeHead(200, h); r.end(body);
}).listen(8093);
let failed = false;
for (const name of (process.env.ENGINES || 'webkit,chromium').split(',')) {
  ver = 1;
  const b = await pw[name].launch(process.env.CHROME ? { executablePath: process.env.CHROME, args: ['--no-sandbox'] } : {});
  const c = await b.newContext(), p = await c.newPage(), url = 'http://localhost:8093/a/';
  for (let i = 0; i < 3; i++) { await p.goto(url); await p.waitForTimeout(1200); } // the old version settles in
  const before = await p.title();
  ver = 2;
  await p.goto(url); await p.waitForTimeout(5000);
  const first = await p.title();
  await p.goto(url); await p.waitForTimeout(1500);
  const second = await p.title();
  ver = 3; // and from the new way of loading to the next version
  await p.goto(url); await p.waitForTimeout(5000);
  const next = await p.title(), right = before === 'version 1' && first === 'version 2' && second === 'version 2' && next === 'version 3';
  console.log(name, '| before:', before, '| first opening after the update:', first, '| second:', second, '| next version:', next, right ? 'OK' : 'WRONG');
  failed ||= !right;
  await b.close();
}
srv.close();
process.exit(failed ? 1 : 0);
