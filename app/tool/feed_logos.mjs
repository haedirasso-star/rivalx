// Team and league badges for the web app: a browser may not draw them from the feed's own
// address, so the ones in use are kept beside the app (feed/logos/…).
import fs from 'node:fs';
import path from 'node:path';
const out = process.argv[2], cdn = 'https://cdn.totv.app/', ua = { 'user-agent': 'Mozilla/5.0' };
const json = async (p) => { const r = await fetch(cdn + p, { headers: ua }); return r.ok ? r.json() : null; };
const want = new Set();
const walk = (x) => { if (x && typeof x === 'object') for (const v of Object.values(x)) typeof v === 'string' ? /^logos\/[\w-]+\.(png|webp|svg|jpg)$/.test(v) && want.add(v) : walk(v); };
const m = await json('matches.json').catch(() => null);
walk(m);
for (const lg of Object.keys(m?.leagues ?? {})) walk(await json(`standings/${lg}.json`).catch(() => null));
let n = 0;
const all = [...want];
while (all.length) await Promise.all(all.splice(0, 16).map(async (p) => {
  const f = path.join(out, 'feed', p);
  if (fs.existsSync(f)) return; // kept in the project (web_feed/), already small
  const r = await fetch(cdn + p, { headers: ua }).catch(() => null);
  if (!r?.ok) return;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
  n++;
}));
console.log(n, 'badges of', want.size);
