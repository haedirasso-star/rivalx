// Coupons of several matches: prices, limits, cheating phones, results. Points only.
import assert from 'node:assert';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { rpc, call, player, treasurer, fund, ok, passed } from './lib.mjs';

const now = () => Math.floor(Date.now() / 1000);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = Date.now().toString(36);
const ids = Array.from({ length: 13 }, (_, x) => String(100000000 + (Date.now() % 100000000) + x));
const kick = now() + 100; // the match list is kept for a minute from the tests before
const list = ids.map((id, i) => ({ id, lg: 1, ts: i === 12 ? now() - 60 : i > 3 ? kick + 7200 : kick, st: 'NS', h: { id: 31 + i, n: 'H' + i, ar: 'أ' + i }, a: { id: 61 + i, n: 'A' + i, ar: 'ب' + i } }));
const files = { '/matches.json': { matches: list }, '/standings/1.json': { groups: [] } };
const feed = http.createServer((q, r) => { const f = files[q.url.split('?')[0]]; r.writeHead(f ? 200 : 404); r.end(f ? JSON.stringify(f) : ''); }).listen(8899);

const T = await treasurer();
const P = [];
for (let i = 0; i < 5; i++) P.push(await player(`cp${i}_${tag}@rivalx.test`, `cp${i}_${tag}`));
const [A, B, C, D, E] = P;
await fund(T, A, 444);
for (const p of P) await rpc(p, 'pred_home');
const set = async (b) => (await rpc(T, 'admin_limits_set', { sport: 'football', ...b })).sports.football;
const view = async () => (await rpc(T, 'admin_limits')).sports.football;
const pts = async (p) => (await rpc(p, 'pred_home')).points;
await set({ every: false, exact: false, auto: false, budget: 100000000, cap: 1000000 });

const want = (n, market = '1x2', pick = 'Home') => ({ match: ids[n], market, pick });
let q;
for (let i = 0; i < 70; i++) { q = await rpc(A, 'coupon_quote', { legs: [want(0)] }); if (!q.legs[0].why) break; await wait(1000); }
const priced = async (legs, who = A) => { const r = await rpc(who, 'coupon_quote', { legs }); return legs.map((l, i) => ({ ...l, price: r.legs[i].price })); };
const place = async (who, legs, points, x = {}) => call(who, 'coupon_place', { rid: randomUUID(), points, legs, ...x });
const bad = async (r, re) => { r = await r; assert.notStrictEqual(r.status, 200, 'accepted: ' + JSON.stringify(r.body)); assert.match(r.body.message, re); return r.body.message; };

const three = await priced([want(0), want(1, '1x2', 'Away'), want(2, 'total', 'Over 1.5')]);
const q3 = await rpc(A, 'coupon_quote', { legs: three });
assert.strictEqual(q3.price, Math.floor(three.reduce((a, l) => a * l.price, 1) * 1000 + 1e-6) / 1000);
const low = await rpc(A, 'coupon_quote', { legs: [want(0), want(1, 'total', 'Over 0.5')] });
assert(low.legs[1].price <= 1.099 && low.legs[1].why === 'single' && low.price === 0, JSON.stringify(low));
const lr = await place(A, [three[0], { ...want(1, 'total', 'Over 0.5'), price: low.legs[1].price }], 100);
assert.deepStrictEqual([lr.body.refused, lr.body.legs[1].why], [true, 'single']);
const alone = await rpc(A, 'pred_place', { ...want(5, 'total', 'Over 0.5'), points: 10, price: (await rpc(A, 'pred_quote', want(5, 'total', 'Over 0.5'))).price });
assert(alone.ok, 'by itself it is taken');
ok('prices multiply; 1.099 or less is a single and never enters a coupon');

const h0 = await pts(A);
await bad(place(A, [three[0]], 100), /2 to 10/);
await bad(place(A, [three[0], { ...three[0], pick: 'Draw' }], 100), /one choice/);
await bad(place(A, Array.from({ length: 11 }, (_, i) => want(i)), 100), /2 to 10/);
await bad(place(A, three, 5), /least/);
await bad(place(A, three, 10.5), /least/);
await bad(place(A, three, -100), /least/);
await bad(place(A, three, 'x'), /least/);
await bad(place(A, three, 999999), /not enough points/);
await bad(call(A, 'coupon_place', { points: 100, legs: three }), /request number/);
await bad(place(A, three, 100, { rid: '../x' }), /request number/);
for (const [market, pick] of [['constructor', 'name'], ['constructor', 'length'], ['1x2', 'toString'], ['__proto__', 'x'], ['1x2', 'Nobody']]) {
  const r = await place(A, [three[0], { match: ids[1], market, pick, price: 2 }], 100);
  assert(r.body.refused && r.body.legs[1].why === 'none', market + ' ' + JSON.stringify(r.body));
  await bad(call(A, 'pred_place', { match: ids[1], market, pick, price: 2, points: 10 }), /no such/);
}
const late = await place(A, [three[0], { ...want(12), price: 2 }], 100);
assert.strictEqual(late.body.legs[1].why, 'started');
const lie = await place(A, three.map((l) => ({ ...l, price: 50 })), 100);
assert.strictEqual(lie.body.changed, true);
const none = await place(A, three.map(({ price, ...l }) => l), 100);
assert.strictEqual(none.body.changed, true, 'a price nobody agreed to is not taken');
const down = await place(A, three.map((l) => ({ ...l, price: l.price + 0.5 })), 100, { accept: 'up' });
assert.strictEqual(down.body.changed, true, 'a worse price always asks');
assert.strictEqual(await pts(A), h0);
ok('a changed app gets nothing: bad prices, names, numbers, repeats and started matches');

const rid = randomUUID();
const before = await view();
const same = await Promise.all(Array.from({ length: 6 }, () => call(A, 'coupon_place', { rid, points: 100, legs: three })));
const last = await rpc(A, 'coupon_place', { rid, points: 100, legs: three });
assert(last.again && same.some((r) => r.status === 200));
assert.strictEqual(await pts(A), h0 - 100, 'sent seven times, taken once');
const v1 = await view(), w3 = Math.floor(100 * q3.price + 1e-6) - 100;
assert.deepStrictEqual([v1.coupons.n - before.coupons.n, v1.coupons.worst - before.coupons.worst, v1.held - before.held], [1, w3, w3]);
const up = await place(B, three.map((l) => ({ ...l, price: l.price - 0.05 })), 50, { accept: 'up' });
assert.strictEqual(up.body.item.price, q3.price, 'a better price is taken when the player said so');
assert.strictEqual((await call(B, 'pred_place', { ...want(6), rid, points: 10, price: (await rpc(B, 'pred_quote', want(6))).price })).status, 200);
ok('pressed many times it is one coupon, and its whole cost is reserved');

// two equal requests at the very same moment, with different numbers: each is paid for
for (let i = 0; i < 4; i++) {
  const at = await pts(E);
  const pair = await Promise.all([0, 1].flatMap(() => [place(E, three, 20), call(E, 'pred_place', { ...want(6), points: 20, price: 0 })]).slice(0, 3));
  const n = pair.filter((r) => r.body.ok).length;
  assert.strictEqual(await pts(E), at - 20 * n, `${n} taken`);
}
ok('two equal ones at the same moment are both paid for');

// coupons and singles share the cap of a match, also at the same moment
const two = await priced([want(4), want(7)]), p2 = (await rpc(A, 'coupon_quote', { legs: two })).price, c100 = Math.floor(100 * p2 + 1e-6) - 100;
await set({ cap: c100 * 2 + 5 });
const many = await Promise.all([A, B, C, D, E].flatMap((p) => [1, 2].map(() => place(p, two, 100))));
const took = many.filter((r) => r.status === 200 && r.body.ok).length;
assert(took >= 1 && took <= 2, 'took ' + took);
let more = took;
while (more < 2) { const r = await place(C, two, 100); assert(r.body.ok); more++; }
await bad(place(D, two, 500), /over the limit, at most 0/);
await bad(call(D, 'pred_place', { ...want(4), points: 900, price: two[0].price }), /over the limit/);
const wide = await priced([want(7), want(8)]);
await bad(place(D, wide, 500), /over the limit/);
ok('coupons and singles together never pass the cap of a match');

const b0 = await view();
await set({ budget: Math.max(1, b0.held - b0.net + 40), cap: 40 });
await bad(place(E, await priced([want(9), want(10)]), 500), /over the limit/);
await set({ on: false });
await bad(place(E, wide, 10), /closed/);
await set({ on: true, budget: 100000000, cap: 1000000 });
ok('the budget and the switch hold for coupons too');

// the price goes down where many go, in what is shown and in what is taken
const base = (await rpc(D, 'pred_quote', want(11))).price;
await set({ auto: true, cap: Math.floor((Math.floor(900 * base) - 900) * 1.2) });
const big = await call(D, 'pred_place', { ...want(11), points: 900, price: base });
assert(big.body.ok, JSON.stringify(big.body));
const less = (await rpc(D, 'pred_quote', want(11))).price;
assert(less < base && less >= base * 0.89, `${base} ${less}`);
assert.strictEqual((await rpc(D, 'pred_quote', want(11, '1x2', 'Away'))).price, (await rpc(E, 'coupon_quote', { legs: [want(11, '1x2', 'Away')] })).legs[0].price);
assert.strictEqual((await call(E, 'pred_place', { ...want(11), points: 10, price: base })).body.changed, true);
await set({ auto: false });
assert.strictEqual((await rpc(D, 'pred_quote', want(11))).price, base);
await bad(call(A, 'admin_limits_set', { sport: 'football', auto: false }), /only/);
await set({ cap: 1000000 });
ok('the price goes down where many go, and the owner can switch it off');

// results: all right, one wrong, one called off
const mk = async (who, legs, n) => { const r = await place(who, await priced(legs), n); assert(r.body.ok, JSON.stringify(r.body)); return r.body.item; };
const win = await mk(E, [want(0), want(1, '1x2', 'Away')], 100);
const lose = await mk(E, [want(0), want(1, '1x2', 'Home')], 100);
const off = await mk(E, [want(0), want(3)], 100);
const wide2 = await mk(E, [want(0), want(5)], 100);
const was = await rpc(E, 'pred_home'), had = was.points, wasOpen = was.items.filter((i) => i.status === 'open').map((i) => i.id);
const end = (score, detail = 'FT') => ({ st: 'post', detail, score, ev: Array.from({ length: score[0] }, (_, i) => ({ t: 'goal', s: 'h', min: 5 + i + "'" })).concat(Array.from({ length: score[1] }, (_, i) => ({ t: 'goal', s: 'a', min: 50 + i + "'" }))) });
files[`/m/${ids[0]}.json`] = end([2, 0]);
files[`/m/${ids[1]}.json`] = end([0, 1]);
files[`/m/${ids[2]}.json`] = end([1, 1]);
files[`/m/${ids[3]}.json`] = end([0, 0], 'Postponed');
while (now() <= kick + 1) await wait(400);
await Promise.all([rpc(E, 'pred_home'), rpc(E, 'pred_home'), rpc(E, 'pred_home')]);
let home = await rpc(E, 'pred_home');
const of = (x) => home.items.find((i) => i.id === x.id);
assert.deepStrictEqual([of(win).status, of(lose).status, of(off).status, of(wide2).status], ['won', 'lost', 'won', 'open']);
assert.strictEqual(of(win).pays, win.pays);
const single0 = off.legs[0].price;
assert.deepStrictEqual([of(off).price, of(off).pays], [single0, Math.floor(100 * single0 + 1e-6)], 'the called-off match leaves the coupon');
assert.deepStrictEqual(of(wide2).legs.map((l) => l.st || ''), ['won', '']);
assert.strictEqual(home.points, had + home.items.filter((i) => wasOpen.includes(i.id)).reduce((a, i) => a + (i.status === 'won' ? i.pays : i.status === 'back' ? i.points : 0), 0), 'paid exactly once');
ok('judged match by match; one wrong loses it, a match not played leaves it, paid once');

// the house counts the same, also for players who never come back
let s1; for (let i = 0; i < 6; i++) s1 = await view();
assert.strictEqual((await view()).net, s1.net, 'counted once');
const open = (await Promise.all(P.map((p) => rpc(p, 'pred_home')))).flatMap((h) => h.items.filter((i) => i.market === 'combo' && i.status === 'open'));
assert.deepStrictEqual([s1.coupons.n - before.coupons.n, s1.coupons.worst - before.coupons.worst], [open.length, open.reduce((a, i) => a + i.pays - i.points, 0)], 'what is held is what is open');
// a lost one stays lost after the page of its match is taken down
delete files[`/m/${ids[0]}.json`]; delete files[`/m/${ids[1]}.json`]; delete files[`/m/${ids[2]}.json`];
home = await rpc(A, 'pred_home');
assert.notStrictEqual(home.items.find((i) => i.id === rid).status, 'back');
ok('the reserve is freed with the real result, once');

await set({ on: true, budget: 1000000, cap: 100000, exact: true, auto: true });
await rpc(T, 'admin_limits_set', { sport: 'football', reset: true });
assert.strictEqual((await rpc(A, 'profile_get')).coins, 444, 'not one dinar moved');
assert((await rpc(T, 'bank_status')).balanced);
ok('dinars are untouched');
feed.close();
passed('coupons');
process.exit(0);
