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

for (const market of ['race_win', 'race_place', 'race_trio']) await bad(A, 'race_place', { race: race.id, horse: 1, pick: '1-2-3', market, points: 10, price: 3 }, /in the arena/);
assert.strictEqual((await rpc(A, 'pred_home')).points, 1000);
const B = await player(`rb_${tag}@rivalx.test`, 'rb_' + tag), C = await player(`rc_${tag}@rivalx.test`, 'rc_' + tag);
await rpc(B, 'pred_home'); await rpc(C, 'pred_home');
ok('nobody can play against the platform');

// A says it, B takes all of it
const deal = async (who, id, body) => { const c = (await rpc(who, 'call_create', { race: id, price: 2, points: 20, ...body })).call; await rpc(B, 'call_take', { id: c.id, points: c.cover }); return c; };
const gone = await deal(A, race.id, { horse: 9, kind: 'win', points: 100 });
const alone = (await rpc(A, 'call_create', { race: race.id, horse: 9, kind: 'win', price: 2, points: 50 })).call;
await bad(T, 'admin_race_result', { id: race.id, order: [1, 2, 3] }, /not started/);
await rpc(T, 'admin_race_save', { id: race.id, name: 'Prix Test', track: 'Vincennes', kind: 'trot', dist: 2700, ts: start, runners: horses(8) });
r = await seen();
assert.strictEqual(r.runners.find((x) => x.n === 9).out, true, 'a missing horse is marked, not lost');
await bad(B, 'call_take', { id: alone.id, points: 50 }, /does not run/);
await Promise.all([rpc(A, 'calls_home'), rpc(B, 'calls_home')]);
assert.deepStrictEqual([(await rpc(A, 'pred_home')).points, (await rpc(B, 'pred_home')).points], [1000, 1000]);
assert.strictEqual((await rpc(A, 'calls_home')).slips.find((x) => x.id === gone.id).status, 'back');
ok('a horse that does not run gives both players their points back');

while (now() <= start) await new Promise((x) => setTimeout(x, 400));
await bad(T, 'admin_race_result', { id: race.id, order: [2, 9, 3] }, /order/);
await rpc(T, 'admin_race_result', { id: race.id, order: [2, 1, 5] });
await bad(T, 'admin_race_result', { id: race.id, order: [1, 2, 5] }, /final/);
await bad(T, 'admin_race_result', { id: race.id, cancel: true }, /final/);
ok('the result is entered once and is final');

// the combined calls, judged from the first five
const t2 = now() + 14;
const big = (await rpc(T, 'admin_race_save', { name: 'Prix Combine', ts: t2, runners: horses(11) })).race;
const view = (await rpc(A, 'races_home')).races.find((x) => x.id === big.id);
assert.strictEqual(view.markets.length, 15);
const quote = async (market, pick) => (await rpc(A, 'race_quote', { race: big.id, market, pick })).price;
for (const [m, p] of [['race_trio', '1-2'], ['race_trio', '1-2-2'], ['race_exacta', '1-99'], ['race_parity', 'x'], ['race_nothing', '1'], ['race_duel', '4-4']]) { await bad(A, 'race_quote', { race: big.id, market: m, pick: p }, /no such/); await bad(A, 'call_create', { race: big.id, kind: m, pick: p, price: 2, points: 10 }, /no such/); }
assert.strictEqual(await quote('race_trio', '3-2-4'), await quote('race_trio', '2-3-4'));
assert((await quote('race_tierce', '2-3-4')) > (await quote('race_trio', '2-3-4')));
const expected = {}; // the arrival will be 4 2 9 7 1
for (const [m, p, st] of [['race_exacta', '4-2', 'won'], ['race_exacta', '2-4', 'lost'], ['race_quinella', '2-4', 'won'], ['race_couplace', '9-2', 'won'], ['race_couplace', '7-2', 'lost'], ['race_2of4', '7-2', 'won'], ['race_tierce', '4-2-9', 'won'], ['race_trio', '9-4-2', 'won'], ['race_trio', '9-4-1', 'lost'], ['race_superfecta', '4-2-9-7', 'won'], ['race_quarte', '7-9-2-4', 'won'], ['race_quinte', '1-2-4-7-9', 'won'], ['race_duel', '1-3', 'won'], ['race_duel', '1-7', 'lost'], ['race_duel', '5-6', 'back'], ['race_parity', 'even', 'won'], ['race_parity', 'odd', 'lost'], ['top2', '2', 'won'], ['top2', '9', 'lost'], ['top3', '9', 'won']]) {
  const i = Object.keys(expected).length;
  expected[(await deal(i < 10 ? A : C, big.id, { kind: m, ...(m.startsWith('top') ? { horse: Number(p) } : { pick: p }) })).id] = [m, p, st];
}
assert(view.runners.every((x) => x.win >= x.top2 && x.top2 >= x.top3 && x.top3 > 1));
while (now() <= t2) await new Promise((x) => setTimeout(x, 400));
await rpc(T, 'admin_race_result', { id: big.id, order: [4, 2, 9, 7, 1] });
const done = [...(await rpc(A, 'calls_home')).slips, ...(await rpc(C, 'calls_home')).slips];
const other = (await rpc(B, 'calls_home')).slips;
for (const id in expected) {
  const st = expected[id][2];
  assert.strictEqual(done.find((x) => x.id === id).status, st, expected[id].join(' '));
  assert.strictEqual(other.find((x) => x.call === id).status, { won: 'lost', lost: 'won', back: 'back' }[st], 'the other side: ' + expected[id].join(' '));
}
const whole = async () => (await Promise.all([A, B, C].map((p) => rpc(p, 'pred_home')))).reduce((t, h) => t + h.points, 0);
// nothing is made and nothing is lost but the tenth of what each winner gained
assert.strictEqual(await whole(), 3000 - 2 * Object.values(expected).filter((e) => e[2] !== 'back').length);
ok('exacta, quinella, tierce, trio, quarte, quinte, duels and odd/even are played between players and judged');

const before = (await rpc(A, 'pred_home')).points;
const off = (await rpc(T, 'admin_race_save', { name: 'Prix Off', ts: now() + 600, runners: horses(4) })).race;
await deal(A, off.id, { kind: 'top2', horse: 2, points: 100 });
await rpc(T, 'admin_race_result', { id: off.id, cancel: true });
assert.strictEqual((await rpc(A, 'pred_home')).points, before);
assert.strictEqual((await rpc(A, 'profile_get')).coins, 555, 'not one dinar moved');
assert((await rpc(T, 'bank_status')).balanced);
ok('a cancelled race gives the points back; dinars are untouched');

// the file outside the server: new races, a horse taken out, new prices, then the result
const t3 = now() + 7, fid = 'fr-20990101-' + tag;
const row = (p, out) => ['1|Un|J1|1a2a|' + p, '2|Deux|J2|3a|4', '3|Trois|J3||9' + (out ? '|out' : ''), '4|Quatre|J4|Da|12', '5|Cinq|J5|0a|20', '6|Six|J6|5a|30'];
const file = { races: [{ id: 'x' }, { id: fid, no: 5, name: 'Prix Fichier', land: 'fr', track: 'Cagnes-sur-Mer', kind: 'jump', dist: 3800, ts: t3, px: 'PMU 08:21', runners: row(2) }] };
const ps = { card: null, results: null, keys: [] }; // PulseScore, played by the test
http.createServer((q, r) => {
  if (!q.url.startsWith('/ps/')) return r.end(JSON.stringify(file));
  ps.keys.push(q.headers['x-secret']);
  r.end(JSON.stringify(q.url.startsWith('/ps/results') ? { results: ps.results || [] } : { races: ps.card || [] }));
}).listen(8899);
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

// the French card from the data service: PMU's moving price, then the official result
const t4 = now() + 12, no = 100 + Math.floor(Math.random() * 800), pid = 'fr-20990102-r1c' + no, sid = '02012099-R1-C' + no;
const horse = (n, name, ew, ref, more) => ({ number: String(n), name, jockey: 'G. TUGEND', active: true, EW: { status: 'active', decimal: ew }, markets: ref ? [{ rawName: 'Simple Gagnant - rapport de référence', decimal: ref }] : [], ...more });
const card = (first, more) => [{ id: sid, country: 'FR', settled: false, active: 'true', name: '15:13 Cavaillon - Grand Prix De Trot (ATTELE)', startDate: new Date(t4 * 1000).toISOString(), horses: [horse(1, 'ICARE FILE', first, 17), horse(2, 'JUDOPOCK', '', 7), horse(3, "JURAE D'OR", '12', 39, more), horse(4, 'KALIE', '20', 21), horse(5, 'LUNA', '230', 21)] },
  { id: '02012099-R9-C' + no, country: 'US', settled: false, name: '20:00 Tampa - Race (PLAT)', startDate: new Date(t4 * 1000).toISOString(), horses: [horse(1, 'A', '2'), horse(2, 'B', '3')] }];
const fromPmu = async () => { await new Promise((x) => setTimeout(x, 1500)); return (await rpc(A, 'races_home')).races; };
ps.card = card('').map((x) => ({ ...x, horses: x.horses.map((h) => ({ ...h, EW: { decimal: '' }, markets: [] })) }));
assert(!(await fromPmu()).some((x) => x.id === pid), 'not shown before anybody has priced it');
ps.card = card('3.5');
let all = await fromPmu(), g = all.find((x) => x.id === pid);
assert.deepStrictEqual([g.name, g.track, g.kind, g.land, g.px.slice(0, 4)], ['Grand Prix de Trot', 'Cavaillon', 'trot', 'fr', 'PMU ']);
assert.deepStrictEqual(g.runners.map((x) => x.win), [3.5, 7, 12, 20, 230], 'the live price, else the reference');
assert.deepStrictEqual([g.runners[0].h, g.runners[2].h], ['Icare File', "Jurae d'Or"]);
assert(!all.some((x) => x.id === 'fr-20990102-r9c' + no), 'French races only');
ps.card = card('2.8', { active: false });
g = (await fromPmu()).find((x) => x.id === pid);
assert.deepStrictEqual([g.runners[0].win, g.runners[2].out], [2.8, true], 'the price moves with the tote');
while (now() <= t4) await new Promise((x) => setTimeout(x, 300));
ps.results = [{ id: sid, definitive: false, ordreArrivee: [[1], [2], [4]] }];
assert.strictEqual((await fromPmu()).find((x) => x.id === pid).st, 'open', 'not before it is official');
ps.results = [{ id: sid, definitive: true, ordreArrivee: [[2], [1], [4]], horses: [{ number: '5', nonRunner: true }] }];
g = (await fromPmu()).find((x) => x.id === pid);
assert.deepStrictEqual([g.st, g.order, g.runners[4].out], ['done', [2, 1, 4], true]);
assert(ps.keys.length && ps.keys.every((k) => k === 'test'));
ok('the French card comes with PMU prices that move, and closes on the official result');
passed('races');
process.exit(0);
