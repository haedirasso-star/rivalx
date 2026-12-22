// Free roulette and blackjack tables on the server: fun points only, server-run games.
import assert from 'node:assert';
import { BASE, rpc, call, player, ok, passed } from './lib.mjs';

const WS = BASE.replace(/^http/, 'ws');
const tag = Date.now().toString(36);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
const unb64 = (s) => JSON.parse(Buffer.from(s, 'base64').toString());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function socket(session) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS}/ws?lang=en&status=true&token=${session.token}`);
    const waiters = {};
    const listeners = [];
    let cid = 0;
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.cid && waiters[msg.cid]) {
        waiters[msg.cid](msg);
        delete waiters[msg.cid];
        return;
      }
      listeners.forEach((l) => l(msg));
    };
    ws.onerror = reject;
    ws.onopen = () =>
      resolve({
        send(obj) {
          const id = String(++cid);
          ws.send(JSON.stringify({ cid: id, ...obj }));
          return new Promise((res) => (waiters[id] = res));
        },
        raw(obj) {
          ws.send(JSON.stringify(obj));
        },
        on(fn) {
          listeners.push(fn);
        },
        close() {
          ws.close();
        },
      });
  });
}

const A = await player(`ca_${tag}@rivalx.test`, 'ca_' + tag);
const B = await player(`cb_${tag}@rivalx.test`, 'cb_' + tag);
const coins = (await rpc(A, 'profile_get')).coins;

// roulette
const info = await rpc(A, 'roulette_info');
assert.strictEqual(info.points, 1000);
assert.match((await call(A, 'roulette_spin', { bets: [{ type: 'n', value: 99, amount: 10 }] })).body.message, /bad bets/);
assert.match((await call(A, 'roulette_spin', { bets: [{ type: 'red', amount: 5000 }] })).body.message, /bad bets/);
let points = info.points;
for (let i = 0; i < 10; i++) {
  const r = await rpc(A, 'roulette_spin', { bets: [{ type: 'red', amount: 10 }, { type: 'n', value: 7, amount: 5 }] });
  assert(r.number >= 0 && r.number <= 36);
  assert.strictEqual(r.points, points - 15 + r.back);
  if (r.color === 'red') assert(r.wins.some((w) => w.type === 'red' && w.back === 20));
  points = r.points;
}
assert.strictEqual((await rpc(A, 'slots_state')).points, points, 'one fun wallet for all free games');
ok('roulette: the server spins, pays by the table and keeps one fun wallet');

// blackjack: two people at one table
const t1 = await rpc(A, 'blackjack_table');
const t2 = await rpc(B, 'blackjack_table');
assert.strictEqual(t1.matchId, t2.matchId, 'both sit at the table with free seats');
const matchId = t1.matchId;
async function join(S) {
  const s = await socket(S);
  const st = { last: null, errors: [] };
  s.on((m) => {
    const d = m.match_data;
    if (!d) return;
    const body = unb64(d.data);
    if (Number(d.op_code) === 71) st.errors.push(body.code);
    if (Number(d.op_code) !== 70) return;
    st.last = body;
    const t = body.seats[body.turn];
    if (body.phase === 'playing' && t && t.userId === body.me && !t.done) {
      s.raw({ match_data_send: { match_id: matchId, op_code: '65', data: b64({}) } });
    }
  });
  await s.send({ match_join: { match_id: matchId } });
  const send = (op, body) => s.raw({ match_data_send: { match_id: matchId, op_code: String(op), data: b64(body || {}) } });
  return { s, st, send };
}
const pa = await join(A);
const pb = await join(B);
await sleep(600);
pa.send(61, { seat: 0 });
pb.send(61, { seat: 0 });
await sleep(800);
// one of them got seat 0, the other was told it is taken
const uidA = pa.st.last.me;
const aFirst = pa.st.last.seats[0] && pa.st.last.seats[0].userId === uidA;
const late = aFirst ? pb : pa;
assert(late.st.errors.includes('seat taken'), 'one person per seat');
late.send(61, { seat: 1 });
await sleep(800);
const seatA = aFirst ? 0 : 1, seatB = aFirst ? 1 : 0;
const beforeA = pa.st.last.points;
const beforeB = pb.st.last.points;
pa.send(63, { amount: 7 });
await sleep(600);
assert(pa.st.errors.includes('bad bet'));
pa.send(63, { amount: 10 });
pb.send(63, { amount: 100 });
await sleep(800);
assert.strictEqual(pa.st.last.points, beforeA - 10);
assert.strictEqual(pa.st.last.phase, 'betting');
const t0 = Date.now();
while (!(pa.st.last && pa.st.last.phase === 'result') && Date.now() - t0 < 60000) await sleep(300);
const res = pa.st.last;
assert.strictEqual(res.phase, 'result', 'the round was dealt, played and settled');
assert(res.dealer.indexOf('??') === -1, 'the dealer card is shown at the end');
const sa = res.seats[seatA], sb = res.seats[seatB];
if (!sa || !sa.result) console.log('DEBUG', JSON.stringify({ seatA, seatB, aFirst, res, b: pb.st.last }));
assert(['win', 'blackjack', 'push', 'lose', 'bust'].includes(sa.result));
assert.strictEqual(res.points, beforeA - 10 + sa.payout);
assert.strictEqual(pb.st.last.points, beforeB - 100 + sb.payout);
ok('blackjack: seats, bets, the server deals and plays the dealer, pays each seat');

// standing up before a deal gives the bet back
await sleep(5500);
const now = pa.st.last.points;
pa.send(63, { amount: 10 });
await sleep(600);
pa.send(62, {});
await sleep(800);
assert.strictEqual(pa.st.last.points, now, 'a bet not dealt comes back');
assert.strictEqual(pa.st.last.seats[seatA], null);
ok('standing up before the deal returns the bet and frees the seat');
pa.s.close();
pb.s.close();

assert.strictEqual((await rpc(A, 'profile_get')).coins, coins, 'no dinars moved');
ok('fun points never touch the dinar wallet');
passed('casino tables');
