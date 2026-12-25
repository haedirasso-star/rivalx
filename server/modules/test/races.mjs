// Horse races: entered by the staff, picked with free points, judged from the entered order.
import assert from 'node:assert';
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
ok('judged from the order of arrival, once, and the result is final');

const off = (await rpc(T, 'admin_race_save', { name: 'Prix Off', ts: now() + 600, runners: horses(4) })).race;
await rpc(A, 'race_place', { race: off.id, horse: 2, market: 'race_place', points: 100, price: 1.8 });
await rpc(T, 'admin_race_result', { id: off.id, cancel: true });
assert.strictEqual((await rpc(A, 'pred_home')).points, 1660);
assert.strictEqual((await rpc(A, 'profile_get')).coins, 555, 'not one dinar moved');
assert((await rpc(T, 'bank_status')).balanced);
ok('a cancelled race gives the points back; dinars are untouched');
passed('races');
process.exit(0);
