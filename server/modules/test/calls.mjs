// Horse calls between players: taken in full or in part, settled from the entered order, in
// free points only; every open app hears of a new one.
import assert from 'node:assert';
import { rpc, call, player, treasurer, ok, passed, BASE } from './lib.mjs';

const now = () => Math.floor(Date.now() / 1000), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = Date.now().toString(36);
const T = await treasurer();
const [A, B, C] = [await player(`ca_${tag}@rivalx.test`, 'ca_' + tag), await player(`cb_${tag}@rivalx.test`, 'cb_' + tag), await player(`cc_${tag}@rivalx.test`, 'cc_' + tag)];
const bad = async (who, id, body, re) => { const r = await call(who, id, body); assert.notStrictEqual(r.status, 200, id + ' ' + JSON.stringify(body)); if (re) assert.match(r.body.message, re); };
const pts = async (p) => (await rpc(p, 'pred_home')).points;
const runners = Array.from({ length: 9 }, (_, i) => ({ n: i + 1, h: 'Horse ' + (i + 1), j: 'J' + (i + 1), p: 0 }));
for (const p of [A, B, C]) assert.strictEqual(await pts(p), 1000);

const ws = new WebSocket(BASE.replace('http', 'ws') + '/ws?format=json&lang=en&status=true&token=' + B.token);
const heard = [];
ws.onmessage = (m) => { for (const n of JSON.parse(m.data).notifications?.notifications || []) heard.push([n.code, JSON.parse(n.content)]); };
await new Promise((r) => { ws.onopen = r; });

const start = now() + 14;
const race = (await rpc(T, 'admin_race_save', { name: 'Prix Appel', no: 8, track: 'Vincennes', ts: start, runners })).race;
const make = (who, o) => rpc(who, 'call_create', { race: race.id, horse: 1, kind: 'top3', yes: true, price: 2, points: 500, ...o });
await bad(A, 'call_create', { race: race.id, horse: 1, kind: 'top3', price: 1, points: 100 }, /price/);
await bad(A, 'call_create', { race: race.id, horse: 88, kind: 'win', price: 2, points: 100 }, /no such/);
await bad(A, 'call_create', { race: race.id, horse: 1, kind: 'win', price: 2, points: 5000 }, /not enough points/);
const one = (await make(A)).call; // A: horse 1 in the first three, 500 at 2.00
assert.strictEqual(await pts(A), 500);
await sleep(600);
const news = heard.find(([c, x]) => c === 130 && x.id === one.id);
assert(news && news[1].price === 2 && news[1].h === 'Horse 1', 'every open app is told');
ok('a call takes its points and is announced to the open apps');

await bad(A, 'call_take', { id: one.id, points: 100 }, /yours/);
await bad(B, 'call_take', { id: one.id, points: 501 }, /only 500 left/);
await bad(B, 'call_take', { id: one.id, points: 495 }, /part of ten/);
const part = await rpc(B, 'call_take', { id: one.id, points: 200 });
assert.deepStrictEqual([part.points, part.call.cover, part.slip.yes, part.slip.price, part.slip.pays], [800, 300, false, 2, 380]);
// two players want the same rest: only one gets it
const race2 = await Promise.all([call(B, 'call_take', { id: one.id, points: 300 }), call(C, 'call_take', { id: one.id, points: 300 })]);
assert.deepStrictEqual(race2.map((r) => r.status === 200).sort(), [false, true]);
const winner = race2[0].status === 200 ? B : C;
assert(!(await rpc(C, 'calls_home')).calls.some((x) => x.id === one.id), 'a taken call leaves the arena');
ok('taken in part and then the rest, never more than there is');

// refusing hides it from that player only
const seesIt = async (p, id) => (await rpc(p, 'calls_home')).calls.some((x) => x.id === id);
const no = (await make(A, { horse: 5, points: 50 })).call;
await bad(A, 'call_refuse', { id: no.id }, /yours/);
await bad(B, 'call_refuse', { id: 'nothing-here' }, /not found/);
await rpc(B, 'call_refuse', { id: no.id });
assert.deepStrictEqual([await seesIt(B, no.id), await seesIt(C, no.id), await seesIt(A, no.id)], [false, true, true]);
await rpc(B, 'call_refuse', { id: no.id, undo: true });
assert.strictEqual(await seesIt(B, no.id), true);
await rpc(A, 'call_cancel', { id: no.id });
ok('a refused call leaves only the arena of the player who refused it');

const two = (await make(A, { horse: 2, kind: 'win', yes: false, price: 1.5, points: 200 })).call; // A: horse 2 does not win
assert.strictEqual(two.cover, 100);
await rpc(C, 'call_take', { id: two.id, points: 40 }); // C: horse 2 wins, at 3.00; 60 stays open
const three = (await make(A, { horse: 3, points: 100 })).call;
await bad(B, 'call_cancel', { id: three.id }, /not your/);
await rpc(A, 'call_cancel', { id: three.id });
assert.strictEqual(await pts(A), 1000 - 500 - 200);
ok('a call nobody took is taken back whole');

while (now() <= start) await sleep(400);
await bad(B, 'call_take', { id: two.id, points: 60 }, /has started/);
await rpc(A, 'calls_home');
assert.strictEqual(await pts(A), 300 + 120, 'what nobody took comes back at the start');
assert.strictEqual(await seesIt(C, two.id), false, 'and it is gone from the arena');
await rpc(T, 'admin_race_result', { id: race.id, order: [2, 5, 1, 4, 6] });
await Promise.all([rpc(A, 'calls_home'), rpc(B, 'calls_home'), rpc(C, 'calls_home')]);
// horse 1 came third: A is right (500 + 500 - 50). Horse 2 won: C is right (40 + 80 - 8).
assert.strictEqual(await pts(A), 420 + 950);
assert.strictEqual(await pts(B), winner === B ? 500 : 800);
assert.strictEqual(await pts(C), 1000 - (winner === C ? 300 : 0) - 40 + 112);
const slips = (await rpc(A, 'calls_home')).slips;
assert.deepStrictEqual(slips.map((s) => [s.n, s.status, s.got]), [[3, 'back', 0], [2, 'lost', 0], [5, 'back', 0], [1, 'won', 950]]);
assert.strictEqual(slips[3].score, '2 · 5 · 1');
assert.deepStrictEqual([slips[3].rno, slips[3].arr.length, slips[3].arr[1]], [8, 5, { n: 5, h: 'Horse 5', j: 'J5' }], 'the whole arrival is on the receipt');
assert((await rpc(B, 'calls_home')).slips.every((s) => s.status === 'lost' && s.no.startsWith(slips[3].no)));
ok('settled from the order of arrival, once, with a receipt for everyone');

const off = (await rpc(T, 'admin_race_save', { name: 'Prix Annule', ts: now() + 600, runners })).race;
const before = [await pts(A), await pts(B)];
const four = (await rpc(A, 'call_create', { race: off.id, horse: 4, kind: 'win', yes: true, price: 4, points: 50 })).call;
await rpc(B, 'call_take', { id: four.id, points: 75 });
await rpc(T, 'admin_race_result', { id: off.id, cancel: true });
assert.deepStrictEqual([await pts(A), await pts(B)], before);
assert.strictEqual((await rpc(A, 'profile_get')).coins, 0, 'no dinars here');
assert((await rpc(A, 'arena_alerts', { on: false })).ok);
ok('a cancelled race gives everyone their points back');
passed('calls');
process.exit(0);
