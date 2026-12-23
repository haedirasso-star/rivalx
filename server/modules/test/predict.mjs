// Free football predictions over the real API, with a small football feed served from here.
import assert from 'node:assert';
import http from 'node:http';
import { rpc, call, player, treasurer, fund, ok, passed } from './lib.mjs';

const now = () => Math.floor(Date.now() / 1000);
const tag = Date.now().toString(36);
const kick = now() + 14;
const team = (id, ar) => ({ id, n: ar, ar });
const files = {
  '/matches.json': { matches: [
    { id: 9001, lg: 1, ts: kick, st: 'NS', h: team(10000363, 'لاتسيو'), a: team(10000362, 'إنتر') },
    { id: 9002, lg: 1, ts: now() - 60, st: '1H', h: team(3, 'x'), a: team(4, 'y') },
    { id: 9003, lg: 1, ts: kick, st: 'NS', h: team(5, 'z'), a: team(6, 'w') },
  ] },
  '/standings/1.json': { groups: [{ rows: [{ id: '363', p: 16, gf: 28, ga: 14 }, { id: '362', p: 16, gf: 20, ga: 25 }] }] },
  '/m/9001.json': { st: 'post', detail: 'FT', score: [2, 1], ev: [{ t: 'goal', s: 'h', min: "9'" }, { t: 'goal', s: 'a', min: "50'" }, { t: 'goal', s: 'h', min: "88'" }] },
  '/m/9003.json': { st: 'post', detail: 'Postponed', score: [0, 0], ev: [] },
};
const feed = http.createServer((q, r) => { const f = files[q.url.split('?')[0]]; r.writeHead(f ? 200 : 404); r.end(f ? JSON.stringify(f) : ''); }).listen(8899);

const T = await treasurer();
const A = await player(`pa_${tag}@rivalx.test`, 'pa_' + tag);
await fund(T, A, 777);
const fail = async (body, re) => { const r = await call(A, 'pred_place', body); assert.notStrictEqual(r.status, 200); assert.match(r.body.message, re); };

let home = await rpc(A, 'pred_home');
assert.deepStrictEqual([home.points, home.gave, home.items.length], [1000, 1000, 0]);
home = await rpc(A, 'pred_home');
assert.deepStrictEqual([home.points, home.gave], [1000, 0]);
ok('1,000 free points once a day');

const q = async (pick, market = '1x2', match = '9001') => rpc(A, 'pred_quote', { match, market, pick });
const win = await q('Home');
assert(win.price > 1 && win.open && win.points === 1000);
await fail({ match: '9001', market: '1x2', pick: 'Home', points: 5000, price: win.price }, /not enough points/);
await fail({ match: '9001', market: '1x2', pick: 'Home', points: 5, price: win.price }, /least/);
await fail({ match: '9001', market: '1x2', pick: 'Home', points: 10.5, price: win.price }, /least/);
await fail({ match: '9001', market: '1x2', pick: 'Nobody', points: 100, price: 2 }, /no such pick/);
await fail({ match: '9002', market: '1x2', pick: 'Home', points: 100, price: 2 }, /has started/);
const cheat = await rpc(A, 'pred_place', { match: '9001', market: '1x2', pick: 'Home', points: 100, price: 50 });
assert.deepStrictEqual([cheat.changed, cheat.price], [true, win.price]);
assert.strictEqual((await rpc(A, 'pred_home')).points, 1000);
ok('only before kick-off, only at the server price, only with the points one has');

const put = async (market, pick, points, match = '9001') => (await rpc(A, 'pred_place', { match, market, pick, points, price: (await q(pick, market, match)).price })).item;
const a1 = await put('1x2', 'Home', 200);
const a2 = await put('h1_total', 'Over 1.5', 100); // one goal in the first half: lost
const a3 = await put('1x2', 'Home', 50, '9003'); // called off: back
assert.strictEqual(a1.pays, Math.floor(200 * a1.price));
assert.strictEqual((await rpc(A, 'pred_home')).points, 650);
// two at the same moment cannot spend the same points
const price = (await q('Draw')).price;
const both = await Promise.all([0, 1].map(() => call(A, 'pred_place', { match: '9001', market: '1x2', pick: 'Draw', points: 600, price })));
assert.strictEqual(both.filter((r) => r.status === 200).length, 1);
assert.strictEqual((await rpc(A, 'pred_home')).points, 50);
ok('points are taken once, also when pressed twice');

while (now() <= kick + 1) await new Promise((r) => setTimeout(r, 500));
await Promise.all([rpc(A, 'pred_home'), rpc(A, 'pred_home'), rpc(A, 'pred_home')]);
home = await rpc(A, 'pred_home');
const st = Object.fromEntries(home.items.map((x) => [x.id, x.status]));
assert.deepStrictEqual([st[a1.id], st[a2.id], st[a3.id]], ['won', 'lost', 'back']);
assert.strictEqual(home.points, 50 + a1.pays + 50, 'paid exactly once');
assert.strictEqual(home.items.find((x) => x.id === a1.id).score, '2 - 1');
const me = home.top.find((x) => x.me);
assert.strictEqual(me.points, a1.pays - 200);
await fail({ match: '9001', market: '1x2', pick: 'Home', points: 10, price: win.price }, /has started/);
ok('judged from the real result, paid once, on the weekly list');

assert.strictEqual((await rpc(A, 'profile_get')).coins, 777, 'not one dinar moved');
assert((await rpc(T, 'bank_status')).balanced);
ok('dinars are untouched');
feed.close();
passed('predictions');
process.exit(0);
