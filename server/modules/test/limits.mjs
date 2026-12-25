// The switch, the cap and the budget of the free predictions, for football and horse races.
import assert from 'node:assert';
import http from 'node:http';
import { rpc, call, player, treasurer, fund, ok, passed } from './lib.mjs';

const now = () => Math.floor(Date.now() / 1000);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = Date.now().toString(36);
const mid = String(Date.now() % 1000000000);
const kick = now() + 70; // the match list is kept for a minute from the tests before
const team = (id, ar) => ({ id, n: ar, ar });
const files = {
  '/matches.json': { matches: [{ id: mid, lg: 1, ts: kick, st: 'NS', h: team(21, 'أ'), a: team(22, 'ب') }] },
  '/standings/1.json': { groups: [] },
};
const feed = http.createServer((q, r) => { const f = files[q.url.split('?')[0]]; r.writeHead(f ? 200 : 404); r.end(f ? JSON.stringify(f) : ''); }).listen(8899);

const T = await treasurer();
const P = [];
for (let i = 0; i < 4; i++) P.push(await player(`li${i}_${tag}@rivalx.test`, `li${i}_${tag}`));
const [A, B, C, D] = P;
await fund(T, A, 333);
for (const p of P) await rpc(p, 'pred_home');
const bad = async (who, id, body, re) => { const r = await call(who, id, body); assert.notStrictEqual(r.status, 200, id + ' was accepted'); assert.match(r.body.message, re); return r.body.message; };
const set = async (body) => (await rpc(T, 'admin_limits_set', body)).sports;
const view = async (s) => (await rpc(T, 'admin_limits')).sports[s];

await bad(A, 'admin_limits', {}, /only/);
await bad(A, 'admin_limits_set', { sport: 'race', on: false }, /only/);
await bad(T, 'admin_limits_set', { sport: 'race', budget: 100, cap: 200 }, /over the budget/);
await bad(T, 'admin_limits_set', { sport: 'race', budget: -5 }, /whole/);
await bad(T, 'admin_limits_set', { sport: 'chess', on: true }, /no such sport/);
ok('only the staff see and change the limits');

const horses = Array.from({ length: 8 }, (_, i) => ({ n: i + 1, h: 'H' + (i + 1), j: 'J', p: i + 2 }));
const start = now() + 12;
const mk = async (name, ts) => (await rpc(T, 'admin_race_save', { name, ts, runners: horses })).race.id;
const r1 = await mk('Limit One', start), r2 = await mk('Limit Two', now() + 900);
const bet = (who, race, horse, points) => ({ who, body: { race, horse, market: 'race_win', points, price: horse + 1 } });
const put = (who, race, horse, points) => rpc(who, 'race_place', bet(who, race, horse, points).body);

// the switches
await set({ sport: 'race', on: false });
await bad(A, 'race_place', bet(A, r1, 1, 100).body, /closed/);
await bad(A, 'call_create', { race: r2, horse: 1, kind: 'win', yes: true, price: 2, points: 100 }, /closed/);
assert.strictEqual((await rpc(A, 'races_home')).open, false);
assert.deepStrictEqual((await rpc(A, 'pred_home')).open, { football: true, race: false });
await set({ sport: 'race', on: true });
ok('a closed sport takes nothing, the other one stays open');

// the cap of one race: horse 2 pays 3 for 1
const had = await view('race');
await set({ sport: 'race', budget: had.held - had.net + 1500, cap: 1000 });
await put(A, r1, 2, 400); // costs 800
assert.match(await bad(B, 'race_place', bet(B, r1, 2, 400).body, /over the limit/), /at most 100$/);
assert.strictEqual((await rpc(B, 'pred_home')).points, 1000, 'nothing is taken for a refused one');
await put(B, r1, 2, 100); // exactly full
await bad(B, 'race_place', bet(B, r1, 2, 10).body, /at most 0$/);
await put(C, r1, 1, 200); // another horse covers a part of it
let v = await view('race');
assert.strictEqual(v.events.find((e) => e.id === r1).worst, 800);
ok('the cap counts the worst result of the race, and says how much still fits');

// the budget: 1500 in all, 800 held, 700 left for every other race
assert.strictEqual(v.free, 700);
assert.match(await bad(D, 'race_place', bet(D, r2, 2, 500).body, /over the limit/), /at most 350$/);
await put(D, r2, 2, 350);
assert.strictEqual((await view('race')).free, 0);
ok('all the races together stay inside the budget');

// many at the same moment never pass the cap
await set({ sport: 'race', budget: 100000000, cap: 2000 });
const r3 = await mk('Limit Three', now() + 900);
const all = await Promise.all([A, B, C, D].flatMap((p) => [1, 2].map(() => call(p, 'race_place', bet(p, r3, 4, 150).body))));
const got = all.filter((r) => r.status === 200).length;
v = (await view('race')).events.find((e) => e.id === r3);
assert(got >= 1 && got <= 3, 'accepted ' + got);
assert.deepStrictEqual([v.worst, v.put, v.n], [got * 600, got * 150, got]);
ok('players at the same moment cannot pass the cap together');

// the real result takes the place of the reserve
const before = await view('race');
while (now() <= start) await wait(300);
await rpc(T, 'admin_race_result', { id: r1, order: [2, 1, 3, 4, 5] });
v = await view('race');
assert.strictEqual(v.net - before.net, -800);
assert.strictEqual(before.held - v.held, 800);
assert.strictEqual((await view('race')).net, v.net, 'counted once');
await rpc(T, 'admin_race_result', { id: r2, cancel: true });
await rpc(T, 'admin_race_result', { id: r3, cancel: true });
const end = await view('race');
assert.deepStrictEqual([end.net, end.held], [v.net, before.held - before.events.filter((e) => [r1, r2, r3].includes(e.id)).reduce((t, e) => t + e.worst, 0)]);
assert.strictEqual((await set({ sport: 'race', reset: true })).race.net, 0);
ok('after the result the reserve is free and the real cost is counted, once');

// football, the same
let price = 0;
for (let i = 0; i < 70 && !price; i++) { const r = await call(A, 'pred_quote', { match: mid, market: '1x2', pick: 'Home' }); if (r.status === 200) price = r.body.price; else await wait(1000); }
assert(price > 1, 'the match arrived');
const play = { match: mid, market: '1x2', pick: 'Home', points: 100, price };
await set({ sport: 'football', on: false });
await bad(D, 'pred_place', play, /closed/);
assert.strictEqual((await rpc(D, 'pred_quote', play)).closed, true);
await set({ sport: 'football', on: true, budget: 100000000, cap: 50 });
const most = Number(/at most (\d+)/.exec(await bad(D, 'pred_place', play, /over the limit/))[1]);
const cost = (n) => Math.floor(n * price + 1e-6) - n;
assert(most >= 10 && cost(most) <= 50 && cost(most + 1) > 50, `${most} at ${price}`);
const f0 = await view('football');
await rpc(D, 'pred_place', { ...play, points: most });
const f1 = await view('football');
assert.strictEqual(f1.held - f0.held, cost(most));
files[`/m/${mid}.json`] = { st: 'post', detail: 'FT', score: [0, 1], ev: [{ t: 'goal', s: 'a', min: "9'" }] };
while (now() <= kick) await wait(400);
const f2 = await view('football');
assert.deepStrictEqual([f2.net - f1.net, f2.events.some((e) => e.id === mid)], [most, false]);
ok('football has its own switch, cap and budget');

for (const sport of ['football', 'race']) await set({ sport, on: true, budget: 1000000, cap: 100000 });
assert.strictEqual((await rpc(A, 'profile_get')).coins, 333, 'not one dinar moved');
assert((await rpc(T, 'bank_status')).balanced);
ok('dinars are untouched');
feed.close();
passed('limits');
process.exit(0);
