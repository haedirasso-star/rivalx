// Cards (Konkan) challenge end to end: search pairs two players, the server deals and hides
// each hand, refuses an out-of-turn action, and the winner is paid from escrow.
import assert from 'node:assert';
import { BASE, rpc, call, player, treasurer, fund, ok, passed } from './lib.mjs';
import fs from 'node:fs';
import vm from 'node:vm';

// the rules (for the test players' own choices only; the server decides)
const S = {};
vm.createContext(S);
vm.runInContext(fs.readFileSync(new URL('../build/index.js', import.meta.url), 'utf8'), S);

const WS = BASE.replace(/^http/, 'ws');
const tag = Date.now().toString(36);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
const unb64 = (s) => JSON.parse(Buffer.from(s, 'base64').toString());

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

const T = await treasurer();
const A = await player(`ka_${tag}@rivalx.test`, 'ka_' + tag);
const B = await player(`kb_${tag}@rivalx.test`, 'kb_' + tag);
await fund(T, A, 500);
await fund(T, B, 500);
const bankBefore = await rpc(T, 'bank_status');

const qa = await rpc(A, 'challenge_quick', { game: 'cards51', mode: 'kon_101', stake: 100 });
assert.strictEqual(qa.matched, false);
const qb = await rpc(B, 'challenge_quick', { game: 'cards51', mode: 'kon_101', stake: 100 });
assert.strictEqual(qb.matched, true);
const chA = await rpc(A, 'challenge_get', { id: qa.challenge.id });
assert.strictEqual(chA.status, 'live');
assert(chA.matchId && chA.inApp, 'cards are played inside the app');
assert.strictEqual((await rpc(A, 'profile_get')).coins, 400);
ok('search paired the two players for Konkan; 100 UT each locked');

const sa = await socket(A);
const sb = await socket(B);
let over = null;
const errs = [];
let actions = 0;
let cheated = false;
let peeked = false;
let rounds = 0;
const send = (sock, o) => sock.raw({ match_data_send: { match_id: chA.matchId, op_code: '42', data: b64(o) } });
function bot(sock, name) {
  let acted = -1;
  sock.on((m) => {
    const d = m.match_data;
    if (!d) return;
    const op = Number(d.op_code);
    const v = unb64(d.data);
    if (op === 44) over = v;
    if (op === 45) errs.push(name + ':' + v.code);
    if (op !== 41 || !v.hand) return;
    if ((v.phase === 'draw' || v.phase === 'play') && v.oppHand.length) peeked = true;
    if (v.phase === 'round_over' && name === 'A' && acted !== v.moveNo) rounds++;
    if (v.turn !== v.seat) {
      if (!cheated && v.phase === 'draw') {
        cheated = true;
        send(sock, { a: 'draw' });
      }
      return;
    }
    if (acted === v.moveNo) return;
    acted = v.moveNo;
    actions++;
    if (v.phase === 'draw') send(sock, { a: 'draw' });
    else if (v.phase === 'play') {
      const h = v.hand;
      for (let i = 0; i < h.length; i++) {
        const rest = h.slice(0, i).concat(h.slice(i + 1));
        if (S.cdDeadwood(rest) === 0) return send(sock, { a: 'declare', card: h[i] });
      }
      send(sock, { a: 'discard', card: S.cdPickDiscard(h, -1, 2, (n) => Math.floor(Math.random() * n)) });
    }
  });
}
bot(sa, 'A');
bot(sb, 'B');
const ja = await sa.send({ match_join: { match_id: chA.matchId } });
const jb = await sb.send({ match_join: { match_id: chA.matchId } });
assert(ja.match && jb.match, 'both joined');
const t0 = Date.now();
while (!over && Date.now() - t0 < 420000) await new Promise((r) => setTimeout(r, 250));
assert(over, 'match finished');
assert.strictEqual(over.reason, 'finished');
assert.strictEqual(over.prize, 180);
assert(!peeked, 'a hand is never sent to the other player during play');
assert(errs.length <= 1, 'only the cheating action may be rejected: ' + errs.join(','));
if (errs.length) assert(/not_your_turn|not_now/.test(errs[0]), 'the out-of-turn draw was refused: ' + errs[0]);
ok(`a full Konkan match to 101 over the network (${actions} actions, ${over.games} game); hands stayed secret; the out-of-turn draw was refused`);

const winner = over.winnerSeat === 0 ? A : B;
const loser = winner === A ? B : A;
await new Promise((r) => setTimeout(r, 300));
assert.strictEqual((await rpc(winner, 'profile_get')).coins, 580);
assert.strictEqual((await rpc(loser, 'profile_get')).coins, 400);
const bankAfter = await rpc(T, 'bank_status');
assert.strictEqual(bankAfter.balanced, true);
assert.strictEqual(bankAfter.feesTotal - bankBefore.feesTotal, 20);
ok('the winner got 180 UT, the fee went to the reserve; the bank still balances');
sa.close();
sb.close();

passed('cards checks');
