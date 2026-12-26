// Predictions in review, the whistle, and the dashboard's list. Points only.
import assert from 'node:assert';
import http from 'node:http';
import { rpc, call, player, treasurer, ok, passed } from './lib.mjs';

const now = () => Math.floor(Date.now() / 1000);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = Date.now().toString(36);
const ids = Array.from({ length: 6 }, (_, x) => String(300000000 + (Date.now() % 100000000) + x));
const kick = now() + 85;
const names = ['Alpha Town', 'Bravo City', 'Cedar Rovers', 'Delta Wanderers', 'Ember Athletic', 'Falcon County'];
const list = ids.map((id, i) => ({ id, lg: 1, ts: i < 2 ? kick : i === 2 ? now() + 1800 : kick + 7200, st: 'NS', h: { id: 41 + i, n: names[i], ar: 'أ' + i }, a: { id: 71 + i, n: names[i].split(' ')[0] + 'ville', ar: 'ب' + i } }));
const files = { '/matches.json': { matches: list }, '/standings/1.json': { groups: [] }, '/live/live.json': { games: [] } };
const feed = http.createServer((q, r) => { const f = files[q.url.split('?')[0]]; r.writeHead(f ? 200 : 404); r.end(f ? JSON.stringify(f) : ''); }).listen(8899);

const T = await treasurer();
const [A, B] = [await player(`rv0_${tag}@rivalx.test`, `rv0_${tag}`), await player(`rv1_${tag}@rivalx.test`, `rv1_${tag}`)];
for (const p of [A, B]) await rpc(p, 'pred_home');
const set = async (b) => rpc(T, 'admin_limits_set', { sport: 'football', ...b });
const view = async () => (await rpc(T, 'admin_limits')).sports.football;
const bad = async (r, re) => { r = await r; assert.notStrictEqual(r.status, 200, 'accepted: ' + JSON.stringify(r.body)); assert.match(r.body.message, re); };
await set({ every: false, exact: false, auto: false, budget: 100000000, cap: 1000000, review: 300 });
await bad(call(A, 'admin_bets', {}), /only/);
await bad(call(A, 'admin_limits_set', { sport: 'football', review: 0 }), /only/);
await bad(call(T, 'admin_limits_set', { sport: 'football', review: -1 }), /whole/);

const pick = (n, pk = 'Home') => ({ match: ids[n], market: '1x2', pick: pk });
let r0; for (let i = 0; i < 70; i++) { r0 = await call(A, 'pred_quote', pick(0)); if (r0.status === 200) break; await wait(1000); }
const price = async (n, pk) => (await rpc(A, 'pred_quote', pick(n, pk))).price;
const one = async (who, n, points, pk) => (await rpc(who, 'pred_place', { ...pick(n, pk), points, price: await price(n, pk) })).item;
const combo = async (who, a, b, points) => { const legs = [pick(a), pick(b)]; for (const l of legs) l.price = await price(ids.indexOf(l.match)); return (await rpc(who, 'coupon_place', { rid: crypto.randomUUID(), points, legs })).item; };
const of = async (who, x) => (await rpc(who, 'pred_home')).items.find((i) => i.id === x.id);

const v0 = await view();
const small = await one(A, 3, 20);
const big = await one(A, 3, 250);
const mix = await combo(A, 0, 4, 200);
const lone = await one(A, 1, 250);
assert.deepStrictEqual([small.status, big.status, mix.status, lone.status], ['open', 'review', 'review', 'review']);
ok('a small one is accepted at once, a big one waits in review');

const mine = async (q) => { const r = await rpc(T, 'admin_bets', q); return { ...r, items: r.items.filter((i) => i.name === `rv0_${tag}`) }; };
let l = await mine({});
assert.deepStrictEqual(l.items.map((i) => [i.type, i.status]).sort(), [['combo', 'review'], ['single', 'open'], ['single', 'review'], ['single', 'review']]);
assert(l.waiting >= 3 && l.review === 300);
assert.deepStrictEqual((await mine({ type: 'combo' })).items.map((i) => i.id), [mix.id]);
assert.strictEqual((await mine({ status: 'review', type: 'single' })).items.length, 2);
assert.strictEqual((await mine({ type: 'combo' })).items[0].legs.length, 2);
await bad(call(T, 'admin_bets', { status: "x' or 1=1" }), /filter/);
await bad(call(A, 'admin_bet_decide', { u: A.userId || '', id: big.id, ok: true }), /only/);
ok('the dashboard sees each one with its kind, its type and its state');

const u = l.items[0].u;
const before = (await rpc(A, 'pred_home')).points, held = (await view()).held;
assert.strictEqual((await rpc(T, 'admin_bet_decide', { u, id: big.id, ok: true })).status, 'open');
await bad(call(T, 'admin_bet_decide', { u, id: big.id, ok: false }), /already/);
assert.strictEqual((await view()).held, held, 'accepted: still held');
const no = await combo(B, 3, 5, 200), bu = (await rpc(T, 'admin_bets', {})).items.find((i) => i.id === no.id).u, bp = (await rpc(B, 'pred_home')).points, bh = await view();
const dec = await Promise.all([1, 2, 3, 4].map(() => call(T, 'admin_bet_decide', { u: bu, id: no.id, ok: false })));
assert.strictEqual(dec.filter((x) => x.status === 200).length, 1, 'decided once');
const after = await of(B, no), v2 = await view();
assert.deepStrictEqual([after.status, after.why, (await rpc(B, 'pred_home')).points], ['back', 'refused', bp + 200]);
assert.deepStrictEqual([bh.held - v2.held, bh.coupons.n - v2.coupons.n], [no.pays - 200, 1], 'its reserve is free');
ok('the team accepts one or gives its points back, once, and the reserve follows');

// the owner looks at every one, however small, and says why it is refused
await bad(call(A, 'admin_limits_set', { sport: 'football', every: true }), /only/);
assert.strictEqual((await rpc(T, 'admin_limits_set', { sport: 'football', every: true })).odds.every, true);
const tiny = await one(B, 3, 10), pair = await combo(B, 3, 5, 10);
assert.deepStrictEqual([tiny.status, pair.status], ['review', 'review']);
const seen = (await rpc(T, 'admin_bets', { status: 'review' })).items, t1 = seen.find((i) => i.id === tiny.id), t2 = seen.find((i) => i.id === pair.id);
assert.deepStrictEqual([t1.now, ...t2.legs.map((x) => x.now)], [t1.price, ...t2.legs.map((x) => x.price)], 'with the price of now beside it');
assert((await rpc(T, 'admin_bets', { count: true })).waiting >= 2);
await bad(call(T, 'admin_bet_decide', { u: bu, id: tiny.id, ok: false, note: 'x' }), /reason/);
const p0 = (await rpc(B, 'pred_home')).points;
await rpc(T, 'admin_bet_decide', { u: bu, id: tiny.id, ok: false, note: 'price' });
const gone = await of(B, tiny);
assert.deepStrictEqual([gone.status, gone.why, gone.note, (await rpc(B, 'pred_home')).points], ['back', 'refused', 'price', p0 + 10]);
assert.strictEqual((await rpc(T, 'admin_bet_decide', { u: bu, id: pair.id, ok: true })).status, 'open');
await rpc(T, 'admin_limits_set', { sport: 'football', every: false });
ok('every prediction waits for the owner, with the price of now, and a refusal says why');

// the live scores have it on before its time in the list
assert.strictEqual((await rpc(A, 'pred_quote', pick(2))).open, true);
files['/live/live.json'] = { games: [{ st: 'in', ts: list[2].ts, h: { n: names[2] }, a: { n: list[2].a.n } }] };
await wait(11000);
await bad(call(A, 'pred_place', { ...pick(2), points: 10, price: 2 }), /has started/);
assert.strictEqual((await rpc(A, 'coupon_quote', { legs: [pick(2), pick(3)] })).legs[0].why, 'started');
ok('nothing is taken once a match is on, even before its time in the list');

// up to the whistle: many at the last second, none after it
const last = await price(1, 'Draw');
while (now() < kick - 2) await wait(100);
let stop = false; const taken = [];
await Promise.all([A, B].map(async (p) => { while (!stop) { const r = await call(p, 'pred_place', { ...pick(1, 'Draw'), points: 10, price: last }); if (r.status === 200 && r.body.item) taken.push(r.body.item.at); else if (/started/.test(r.body.message)) stop = true; } }));
assert(taken.length > 0 && taken.every((t) => t < kick * 1000), 'the last at ' + (Math.max(...taken) - kick * 1000));
await wait(1500);
await bad(call(A, 'pred_place', { ...pick(1), points: 10, price: 2 }), /has started/);
ok('the whistle closes it: taken up to the last second, never after');

// nobody looked: the points come back by themselves, and are not judged
const b0 = await of(A, lone), b1 = await of(A, mix);
assert.deepStrictEqual([b0.status, b0.why, b1.status, b1.why], ['back', 'late', 'back', 'late']);
await bad(call(T, 'admin_bet_decide', { u, id: lone.id, ok: true }), /already/);
const home = await rpc(A, 'pred_home');
assert.strictEqual(home.points, 1000 - home.items.filter((i) => i.status === 'open').reduce((a, i) => a + i.points, 0));
const net = (await view()).net;
files[`/m/${ids[1]}.json`] = { st: 'post', detail: 'FT', score: [3, 0], ev: [] };
for (let i = 0; i < 3; i++) await view();
const put = taken.length * 10;
assert.strictEqual((await view()).net - net, put, 'only what was accepted is counted');
ok('what was still in review at the whistle comes back and is never judged');

await set({ exact: true, auto: true, budget: 1000000, cap: 100000, review: 10000, reset: true });
assert((await rpc(T, 'bank_status')).balanced);
ok('dinars are untouched');
feed.close();
passed('review');
process.exit(0);
