// Horse races: entered by the staff, picked with free points, judged from the entered order.
import assert from 'node:assert';
import http from 'node:http';
import { rpc, call, player, treasurer, fund, ok, passed } from './lib.mjs';

const now = () => Math.floor(Date.now() / 1000);
const tag = Date.now().toString(36);
const T = await treasurer();
const A = await player(`ra_${tag}@rivalx.test`, 'ra_' + tag);
await fund(T, A, 555);
const bad = async (who, id, body, re) => { const r = await call(who, id, body); assert.notStrictEqual(r.status, 200); if (re) assert.match(r.body.message, re); };

const horses = (n) => Array.from({ length: n }, (_, i) => ({ n: i + 1, h: 'Horse ' + (i + 1), j: 'J' + (i + 1), p: i === 0 ? 3 : 0 }));
await bad(A, 'admin_race_save', { name: 'x y', ts: now() + 60, runners: horses(8) });
await bad(A, 'admin_races', {});
await bad(T, 'admin_race_save', { name: 'Prix', ts: now() - 5, runners: horses(8) }, /ahead/);
await bad(T, 'admin_race_save', { name: 'Prix', ts: now() + 60, runners: [...horses(3), { n: 2, h: 'twice' }] }, /runner 4/);
const start = now() + 9;
const race = (await rpc(T, 'admin_race_save', { name: 'Prix Test', track: 'Vincennes', kind: 'trot', dist: 2700, ts: start, runners: horses(9) })).race;
const seen = async () => (await rpc(A, 'races_home')).races.find((r) => r.id === race.id);
let r = await seen();
assert.strictEqual(r.places, 3);
assert.deepStrictEqual([r.runners[0].win, r.runners[0].place, r.runners[1].win, r.runners[1].place], [3, 1.5, 8.1, 2.7]);
const byForm = (await rpc(T, 'admin_race_save', { name: 'Prix Forme', ts: now() + 900, surf: 'grass', rope: 'left', purse: 50000, runners: [{ n: 1, h: 'Good', f: '1p1p2p1p' }, { n: 2, h: 'Poor', f: '0p9p0pDp' }, { n: 3, h: 'New', f: '' }, { n: 4, h: 'Fair', f: '4p3p5p(25)2p' }] })).race;
const fr = (await rpc(A, 'races_home')).races.find((x) => x.id === byForm.id);
const w = Object.fromEntries(fr.runners.map((x) => [x.h, x.win]));
assert(w.Good < w.Fair && w.Fair < w.Poor, JSON.stringify(w));
assert(fr.runners.every((x) => x.place > 1 && x.place <= x.win));
assert(fr.runners.reduce((t, x) => t + 1 / x.win, 0) > 1.05, 'the points never come back for sure');
assert.deepStrictEqual([fr.surf, fr.rope, fr.purse], ['grass', 'left', 50000]);
await rpc(T, 'admin_race_result', { id: byForm.id, cancel: true, hide: true });
ok('only the staff enter races; the players see them with prices');

const put = (horse, market, points, price) => rpc(A, 'race_place', { race: race.id, horse, market, points, price });
await bad(A, 'race_place', { race: race.id, horse: 1, market: 'race_win', points: 5000, price: 3 }, /not enough/);
await bad(A, 'race_place', { race: race.id, horse: 77, market: 'race_win', points: 10, price: 3 }, /no such/);
await bad(T, 'admin_race_result', { id: race.id, order: [1, 2, 3] }, /not started/);
assert.strictEqual((await put(1, 'race_win', 100, 99)).changed, true);
await put(1, 'race_win', 100, 3); // comes second: lost
await put(2, 'race_win', 100, 8.1); // wins
await put(1, 'race_place', 100, 1.5); // second: placed
await put(9, 'race_win', 50, 8.1); // taken out: back
await rpc(T, 'admin_race_save', { id: race.id, name: 'Prix Test', track: 'Vincennes', kind: 'trot', dist: 2700, ts: start, runners: horses(8) });
r = await seen();
assert.strictEqual(r.runners.find((x) => x.n === 9).out, true, 'a missing horse is marked, not lost');
assert.strictEqual((await rpc(A, 'pred_home')).points, 1000 - 350 + 50);
ok('points are taken at the server price; a horse that does not run gives them back');

while (now() <= start) await new Promise((x) => setTimeout(x, 400));
await bad(A, 'race_place', { race: race.id, horse: 2, market: 'race_win', points: 10, price: 7.2 }, /has started/);
await bad(T, 'admin_race_result', { id: race.id, order: [2, 9, 3] }, /order/);
await rpc(T, 'admin_race_result', { id: race.id, order: [2, 1, 5] });
await bad(T, 'admin_race_result', { id: race.id, order: [1, 2, 5] }, /final/);
await bad(T, 'admin_race_result', { id: race.id, cancel: true }, /final/);
await Promise.all([rpc(A, 'pred_home'), rpc(A, 'pred_home')]);
const home = await rpc(A, 'pred_home');
assert.strictEqual(home.points, 700 + 810 + 150, 'paid exactly once');
assert.deepStrictEqual(home.items.map((x) => x.status).sort(), ['back', 'lost', 'won', 'won']);
const paid = home.items.find((x) => x.status === 'won' && x.pick === '2');
assert.deepStrictEqual([paid.j, paid.track, paid.arr.map((x) => x.h)], ['J2', 'Vincennes', ['Horse 2', 'Horse 1', 'Horse 5']]);
ok('judged from the order of arrival, once, and the result is final');

// the combined bets, judged from the first five
const t2 = now() + 8;
const big = (await rpc(T, 'admin_race_save', { name: 'Prix Combine', ts: t2, runners: horses(11) })).race;
const view = (await rpc(A, 'races_home')).races.find((x) => x.id === big.id);
assert.strictEqual(view.markets.length, 15);
const quote = async (market, pick) => (await rpc(A, 'race_quote', { race: big.id, market, pick })).price;
const bet = async (market, pick) => (await rpc(A, 'race_place', { race: big.id, market, pick, points: 10, price: await quote(market, pick) })).item;
for (const [m, p] of [['race_trio', '1-2'], ['race_trio', '1-2-2'], ['race_exacta', '1-99'], ['race_parity', 'x'], ['race_nothing', '1'], ['race_duel', '4-4']]) await bad(A, 'race_quote', { race: big.id, market: m, pick: p }, /no such/);
assert.strictEqual(await quote('race_trio', '3-2-4'), await quote('race_trio', '2-3-4'));
assert((await quote('race_tierce', '2-3-4')) > (await quote('race_trio', '2-3-4')));
const expected = {}; // the arrival will be 4 2 9 7 1
for (const [m, p, st] of [['race_exacta', '4-2', 'won'], ['race_exacta', '2-4', 'lost'], ['race_quinella', '2-4', 'won'], ['race_couplace', '9-2', 'won'], ['race_couplace', '7-2', 'lost'], ['race_2of4', '7-2', 'won'], ['race_tierce', '4-2-9', 'won'], ['race_trio', '9-4-2', 'won'], ['race_trio', '9-4-1', 'lost'], ['race_superfecta', '4-2-9-7', 'won'], ['race_quarte', '7-9-2-4', 'won'], ['race_quinte', '1-2-4-7-9', 'won'], ['race_duel', '1-3', 'won'], ['race_duel', '1-7', 'lost'], ['race_duel', '5-6', 'back'], ['race_parity', 'even', 'won'], ['race_parity', 'odd', 'lost']]) expected[(await bet(m, p)).id] = [m, p, st];
const tops = [await bet('race_top2', '2'), await bet('race_top2', '9'), await bet('race_top3', '9')]; // second, third
assert(view.runners.every((x) => x.win >= x.top2 && x.top2 >= x.top3 && x.top3 > 1));
while (now() <= t2) await new Promise((x) => setTimeout(x, 400));
await rpc(T, 'admin_race_result', { id: big.id, order: [4, 2, 9, 7, 1] });
const done = (await rpc(A, 'pred_home')).items;
for (const id in expected) assert.strictEqual(done.find((x) => x.id === id).status, expected[id][2], expected[id].join(' '));
assert.deepStrictEqual([tops[0].market, done.find((x) => x.id === tops[0].id).status, done.find((x) => x.id === tops[1].id).status, done.find((x) => x.id === tops[2].id).status], ['race_place2', 'won', 'lost', 'won']);
ok('exacta, quinella, tierce, trio, quarte, quinte, duels and odd/even are priced and judged');

const before = (await rpc(A, 'pred_home')).points;
const off = (await rpc(T, 'admin_race_save', { name: 'Prix Off', ts: now() + 600, runners: horses(4) })).race;
await rpc(A, 'race_place', { race: off.id, horse: 2, market: 'race_place', points: 100, price: 1.8 });
await rpc(T, 'admin_race_result', { id: off.id, cancel: true });
assert.strictEqual((await rpc(A, 'pred_home')).points, before);
assert.strictEqual((await rpc(A, 'profile_get')).coins, 555, 'not one dinar moved');
assert((await rpc(T, 'bank_status')).balanced);
ok('a cancelled race gives the points back; dinars are untouched');

// the file outside the server: new races, a horse taken out, new prices, then the result
const t3 = now() + 7, fid = 'fr-20990101-' + tag;
const row = (p, out) => ['1|Un|J1|1a2a|' + p, '2|Deux|J2|3a|4', '3|Trois|J3||9' + (out ? '|out' : ''), '4|Quatre|J4|Da|12', '5|Cinq|J5|0a|20', '6|Six|J6|5a|30'];
const file = { races: [{ id: 'x' }, { id: fid, no: 5, name: 'Prix Fichier', land: 'fr', track: 'Cagnes-sur-Mer', kind: 'jump', dist: 3800, ts: t3, px: 'PMU 08:21', runners: row(2) }] };
http.createServer((q, r) => r.end(JSON.stringify(file))).listen(8899);
const fromFile = async () => { await new Promise((x) => setTimeout(x, 1300)); return (await rpc(A, 'races_home')).races.find((x) => x.id === fid); };
let f = await fromFile();
assert.deepStrictEqual([f.no, f.land, f.px, f.runners[0].win, f.runners[0].top3], [5, 'fr', 'PMU 08:21', 2, 1.25]);
file.races[1].runners = row(2.4, true);
f = await fromFile();
assert.deepStrictEqual([f.runners[0].win, f.runners[2].out], [2.4, true]);
while (now() <= t3) await new Promise((x) => setTimeout(x, 300));
file.races[1].order = [2, 1, 5, 4, 6];
f = await fromFile();
assert.deepStrictEqual([f.st, f.order], ['done', [2, 1, 5, 4, 6]]);
ok('races, prices and results arrive from the file outside, without a restart');
passed('races');
process.exit(0);
