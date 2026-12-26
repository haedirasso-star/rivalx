// The switches of both sports, and the cap and the budget of the free football predictions.
import assert from 'node:assert';
import http from 'node:http';
import { rpc, call, player, treasurer, fund, ok, passed } from './lib.mjs';

const now = () => Math.floor(Date.now() / 1000);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = Date.now().toString(36);
const [m1, m2] = [0, 1].map((x) => String((Date.now() % 1000000000) + x));
const kick = now() + 75; // the match list is kept for a minute from the tests before
const team = (id, ar) => ({ id, n: ar, ar });
const files = {
  '/matches.json': { matches: [{ id: m1, lg: 1, ts: kick, st: 'NS', h: team(21, 'أ'), a: team(22, 'ب') }, { id: m2, lg: 1, ts: kick + 900, st: 'NS', h: team(23, 'ج'), a: team(24, 'د') }] },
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
const set = async (body) => (await rpc(T, 'admin_limits_set', { sport: 'football', ...body })).sports;
const view = async (s = 'football') => (await rpc(T, 'admin_limits')).sports[s];

await bad(A, 'admin_limits', {}, /only/);
await bad(A, 'admin_limits_set', { sport: 'race', on: false }, /only/);
await bad(T, 'admin_limits_set', { sport: 'football', budget: 100, cap: 200 }, /over the budget/);
await bad(T, 'admin_limits_set', { sport: 'football', budget: -5 }, /whole/);
await bad(T, 'admin_limits_set', { sport: 'race', budget: 500, cap: 50 }, /no budget/);
await bad(T, 'admin_limits_set', { sport: 'chess', on: true }, /no such sport/);
ok('only the staff see and change the limits');
await set({ every: false, exact: false, auto: false }); // no bookmaker prices here, and the price stays the same (coupons.mjs tests it moving)

const runners = Array.from({ length: 8 }, (_, i) => ({ n: i + 1, h: 'H' + (i + 1), j: 'J', p: i + 2 }));
const race = (await rpc(T, 'admin_race_save', { name: 'Limit One', ts: now() + 900, runners })).race.id;
const horse = { race, horse: 1, kind: 'win', yes: true, price: 2, points: 100 };
const was = await view('race');
const mine = (await rpc(A, 'call_create', horse)).call;
await set({ sport: 'race', on: false });
await bad(A, 'call_create', horse, /closed/);
await bad(B, 'call_take', { id: mine.id, points: 100 }, /closed/);
assert.strictEqual((await rpc(A, 'races_home')).open, false);
assert.deepStrictEqual((await rpc(A, 'pred_home')).open, { football: true, race: false });
await set({ sport: 'race', on: true });
await rpc(B, 'call_take', { id: mine.id, points: 40 });
const is = await view('race');
assert.deepStrictEqual([is.waiting - was.waiting, is.matched - was.matched], [1, 80]);
await rpc(T, 'admin_race_result', { id: race, cancel: true });
ok('a closed sport takes nothing, the other one stays open');

let price = 0;
for (let i = 0; i < 70 && !price; i++) { const r = await call(A, 'pred_quote', { match: m1, market: '1x2', pick: 'Home' }); if (r.status === 200) price = r.body.price; else await wait(1000); }
assert(price > 1, 'the match arrived');
const cost = (n) => Math.floor(n * price + 1e-6) - n;
const p2 = (await rpc(A, 'pred_quote', { match: m2, market: '1x2', pick: 'Home' })).price;
const bet = (points, match = m1) => ({ match, market: '1x2', pick: 'Home', points, price: match === m1 ? price : p2 });
const ev = async (id) => (await view()).events.find((e) => e.id === id);
await set({ on: false });
await bad(D, 'pred_place', bet(100), /closed/);
assert.strictEqual((await rpc(D, 'pred_quote', bet(100))).closed, true);
await set({ on: true, budget: 100000000, cap: 50 });
const most = Number(/at most (\d+)/.exec(await bad(D, 'pred_place', bet(500), /over the limit/))[1]);
assert(most >= 10 && cost(most) <= 50 && cost(most + 1) > 50, `${most} at ${price}`);
assert.strictEqual((await rpc(D, 'pred_home')).points, 1000, 'nothing is taken for a refused one');
await rpc(D, 'pred_place', bet(most));
assert.strictEqual((await ev(m1)).worst, cost(most));
ok('the cap counts the worst result of the match, and says how much still fits');

await set({ reset: true });
const v = await view();
await set({ budget: v.held - v.net + 30, cap: 30 });
assert.strictEqual((await view()).free, 30);
await bad(D, 'pred_place', bet(500, m2), /over the limit/);
ok('all the matches together stay inside the budget');

// many at the same moment never pass the cap
const cap = cost(most) + 2 * cost(100) + 3;
await set({ budget: 100000000, cap });
const all = await Promise.all([A, B, C].flatMap((p) => [1, 2].map(() => call(p, 'pred_place', bet(100)))));
const got = all.filter((r) => r.status === 200).length, e = await ev(m1);
assert(got >= 1 && got <= 2, 'accepted ' + got);
assert.deepStrictEqual([e.put, e.n, e.worst <= cap], [most + got * 100, got + 1, true]);
ok('players at the same moment cannot pass the cap together');

const before = await view();
files[`/m/${m1}.json`] = { st: 'post', detail: 'FT', score: [0, 1], ev: [{ t: 'goal', s: 'a', min: "9'" }] };
while (now() <= kick) await wait(400);
const after = await view();
assert.deepStrictEqual([after.net - before.net, before.held - after.held, after.events.some((x) => x.id === m1)], [e.put, e.worst, false]);
assert.strictEqual((await view()).net, after.net, 'counted once');
assert.strictEqual((await set({ reset: true })).football.net, 0);
ok('after the result the reserve is free and the real cost is counted, once');

await set({ on: true, budget: 1000000, cap: 100000, exact: true, auto: true });
assert.strictEqual((await rpc(A, 'profile_get')).coins, 333, 'not one dinar moved');
assert((await rpc(T, 'bank_status')).balanced);
ok('dinars are untouched');
feed.close();
passed('limits');
process.exit(0);
