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
    { id: 9004, lg: 39, ts: kick + 3600, st: 'NS', h: { id: 10000306, n: 'Hull City', ar: 'هول سيتي' }, a: { id: 10000364, n: 'Liverpool', ar: 'ليفربول' } },
    { id: 9003, lg: 1, ts: kick, st: 'NS', h: team(5, 'z'), a: team(6, 'w') },
  ] },
  '/standings/1.json': { groups: [{ rows: [{ id: '363', p: 16, gf: 28, ga: 14 }, { id: '362', p: 16, gf: 20, ga: 25 }] }] },
  '/m/9001.json': { st: 'post', detail: 'FT', score: [2, 1], ev: [{ t: 'goal', s: 'h', min: "9'" }, { t: 'goal', s: 'a', min: "50'" }, { t: 'goal', s: 'h', min: "88'" }] },
  '/m/9003.json': { st: 'post', detail: 'Postponed', score: [0, 0], ev: [] },
};
let away = 1.572, asked = 0;
let more = 0, down = false;
const real = () => [{ id: 'ev9004', home_team: 'Hull City', away_team: 'Liverpool', commence_time: kick + 3600, bookmakers: [{ key: 'onexbet', markets: [{ key: 'h2h', outcomes: [{ name: 'Hull City', price: 5.96 }, { name: 'Liverpool', price: away }, { name: 'Draw', price: 4.725 }] }] }] }];
const feed = http.createServer((q, r) => {
  if (q.url.startsWith('/v4/')) {
    if (down) { r.writeHead(500); return r.end(''); }
    if (q.url.includes('/events/ev9004/odds')) {
      more++;
      r.writeHead(200, { 'x-requests-remaining': '5000000' });
      const seen = now();
      return r.end(JSON.stringify({ id: 'ev9004', home_team: 'Hull City', away_team: 'Liverpool', bookmakers: [{ key: 'onexbet', markets: [
        { key: 'double_chance', last_update: seen, outcomes: [{ name: 'Hull City or Draw', price: 2.643 }, { name: 'Draw or Liverpool', price: 1.183 }, { name: 'Hull City or Liverpool', price: 1.247 }] },
        { key: 'btts', last_update: seen - 900, outcomes: [{ name: 'Yes', price: 1.8 }, { name: 'No', price: 1.95 }] }] }] }));
    }
    asked++;
    assert.strictEqual(q.headers['x-api-key'], 'test');
    assert(q.url.includes('soccer_epl') && q.url.includes('onexbet'));
    r.writeHead(200, { 'x-requests-remaining': '5000000' });
    return r.end(JSON.stringify(real()));
  }
  const f = files[q.url.split('?')[0]]; r.writeHead(f ? 200 : 404); r.end(f ? JSON.stringify(f) : ''); }).listen(8899);

const T = await treasurer();
const A = await player(`pa_${tag}@rivalx.test`, 'pa_' + tag);
await fund(T, A, 777);
const fail = async (body, re) => { const r = await call(A, 'pred_place', body); assert.notStrictEqual(r.status, 200); assert.match(r.body.message, re); };

await rpc(T, 'admin_limits_set', { sport: 'football', every: false, exact: false, cut: 0 });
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

const raw = await rpc(A, 'feed_get', { path: 'matches.json' });
assert.strictEqual(raw.d.matches[0].h.n, files['/matches.json'].matches[0].h.n);
assert.strictEqual((await rpc(A, 'feed_get', { path: 'm/9001.json' })).d.score[0], 2);
for (const path of ['../x', 'm/1.json?x', 'http://a.b/c', 'matches.jsonx', '']) assert.notStrictEqual((await call(A, 'feed_get', { path })).status, 200, path);
ok('the web app reads the football pages through the server, and nothing else');

const lo = await rpc(A, 'odds_live');
assert.strictEqual(lo.on, true);
assert.strictEqual(lo.items['9004'].x['1x2'].Away, 1.572);
assert.strictEqual((await q('Away', '1x2', '9004')).price, 1.572, 'the very price of the bookmaker');
await Promise.all([1, 2, 3, 4].map(() => rpc(A, 'odds_live')));
assert.strictEqual(asked, 1, 'many players, one question');
away = 1.61;
await new Promise((r) => setTimeout(r, 62000));
assert.strictEqual((await rpc(A, 'odds_live')).items['9004'].x['1x2'].Away, 1.61);
const moved = await rpc(A, 'pred_place', { match: '9004', market: '1x2', pick: 'Away', points: 10, price: 1.572 });
assert.deepStrictEqual([moved.changed, moved.price], [true, 1.61]);
ok('real prices are shown as they are, renewed after a minute, and a moved price asks again');

await rpc(T, 'admin_limits_set', { sport: 'football', exact: true });
assert.strictEqual((await rpc(A, 'odds_live')).exact, true);
const om = await rpc(A, 'odds_match', { match: '9004' });
assert.deepStrictEqual(om.x, { dc: { '1X': 2.643, X2: 1.183, 12: 1.247 }, '1x2': { Home: 5.96, Draw: 4.725, Away: 1.61 } }, 'digit for digit, a suspended market is left out');
assert.strictEqual((await q('1X', 'dc', '9004')).price, 2.643);
const shut = async (body, re) => { const r = await call(A, 'pred_quote', body); assert.notStrictEqual(r.status, 200); assert.match(r.body.message, re); };
await shut({ match: '9004', market: 'btts', pick: 'Yes' }, /no price/);
await shut({ match: '9004', market: 'total', pick: 'Over 2.5' }, /no price/);
await fail({ match: '9004', market: 'h1_1x2', pick: 'Home', points: 10, price: 3 }, /no price/);
assert.strictEqual(more, 1, 'one question for the other markets');
ok('only the bookmaker\'s own prices are played; a market without one is closed');
away = 1.62;
await new Promise((r) => setTimeout(r, 61000));
assert.strictEqual((await q('Away', '1x2', '9004')).price, 1.62, 'one cent there is one cent here');
down = true;
await new Promise((r) => setTimeout(r, 121000));
await shut({ match: '9004', market: '1x2', pick: 'Away' }, /not fresh/);
await fail({ match: '9004', market: '1x2', pick: 'Away', points: 10, price: 1.62 }, /not fresh/);
down = false;
await new Promise((r) => setTimeout(r, 21000));
assert.strictEqual((await q('Away', '1x2', '9004')).price, 1.62);
ok('when the prices stop, nothing is accepted on an old one, and it opens again by itself');

// the owner sells under the bookmaker: shown, quoted and taken alike, never at its price
for (const cut of [-1, 16, '3', 2.55]) assert.notStrictEqual((await call(T, 'admin_limits_set', { sport: 'football', cut })).status, 200, String(cut));
assert.notStrictEqual((await call(A, 'admin_limits_set', { sport: 'football', cut: 0 })).status, 200);
await rpc(T, 'admin_limits_set', { sport: 'football', cut: 3 });
const cu = await rpc(A, 'odds_live');
assert.deepStrictEqual([cu.cut, cu.items['9004'].x['1x2']], [3, { Home: 5.78, Draw: 4.58, Away: 1.57 }]);
const cm = (await rpc(A, 'odds_match', { match: '9004' })).x;
assert.deepStrictEqual(cm['1x2'], cu.items['9004'].x['1x2']);
for (const k in cm) for (const p in cm[k]) assert.strictEqual((await q(p, k, '9004')).price, cm[k][p], k + ' ' + p);
const over = await rpc(A, 'pred_place', { match: '9004', market: '1x2', pick: 'Away', points: 10, price: 1.62 });
assert.deepStrictEqual([over.changed, over.price], [true, 1.57], 'the bookmaker\'s own price is not sold');
await rpc(T, 'admin_limits_set', { sport: 'football', exact: false });
assert((await q('Yes', 'btts', '9004')).price > 1, 'a market worked out here is lowered too');
await rpc(T, 'admin_limits_set', { sport: 'football', exact: true });
ok('every price is under the bookmaker\'s, by the cut the owner chose');

assert.strictEqual((await rpc(A, 'profile_get')).coins, 777, 'not one dinar moved');
assert((await rpc(T, 'bank_status')).balanced);
ok('dinars are untouched');
feed.close();
passed('predictions');
process.exit(0);
