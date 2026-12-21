// Domino challenge end to end: search pairs two players, the server match deals and
// checks every tile, cheating attempts are refused, and the winner is paid from escrow.
import assert from 'node:assert';
import { BASE, rpc, call, player, treasurer, fund, ok, passed } from './lib.mjs';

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
const A = await player(`da_${tag}@rivalx.test`, 'da_' + tag);
const B = await player(`db_${tag}@rivalx.test`, 'db_' + tag);
await fund(T, A, 500);
await fund(T, B, 500);
const bankBefore = await rpc(T, 'bank_status');

const qa = await rpc(A, 'challenge_quick', { game: 'domino', mode: 'round_1', stake: 100 });
assert.strictEqual(qa.matched, false);
const qb = await rpc(B, 'challenge_quick', { game: 'domino', mode: 'round_1', stake: 100 });
assert.strictEqual(qb.matched, true);
const chA = await rpc(A, 'challenge_get', { id: qa.challenge.id });
assert.strictEqual(chA.status, 'live');
assert(chA.matchId && chA.inApp && !chA.room, 'in-app game: a server match, no room code');
assert.match((await call(A, 'challenge_report', { id: chA.id, winner: 'me' })).body.message, /decided by the server/);
assert.strictEqual((await rpc(A, 'profile_get')).coins, 400);
ok('search paired the two players; 100 UT each locked; players cannot report a result themselves');

const sa = await socket(A);
const sb = await socket(B);
let over = null;
const errs = [];
let moves = 0;
let cheated = false;
let sawOtherHand = false;
function bot(session, sock, seatName) {
  let acted = -1;
  sock.on((m) => {
    const d = m.match_data;
    if (!d) return;
    const op = Number(d.op_code);
    const body = unb64(d.data);
    if (op === 24) over = body;
    if (op === 25) errs.push(seatName + ':' + body.code);
    if (op !== 21 || !body.started || body.phase !== 'play') return;
    if (body.otherHand) sawOtherHand = true;
    if (body.turn !== body.seat) {
      // try to cheat once: out of turn, with a tile that is already on the table
      if (!cheated && body.first) {
        cheated = true;
        sock.raw({ match_data_send: { match_id: chA.matchId, op_code: '22', data: b64({ a: body.first[0], b: body.first[1], side: 'L' }) } });
      }
      return;
    }
    if (acted === body.moveNo) return; // same state re-sent: already answered
    acted = body.moveNo;
    moves++;
    if (body.legal.length) {
      const mv = body.legal[Math.floor(Math.random() * body.legal.length)];
      sock.raw({ match_data_send: { match_id: chA.matchId, op_code: '22', data: b64(mv) } });
    } else if (body.canDraw) sock.raw({ match_data_send: { match_id: chA.matchId, op_code: '23', data: b64({}) } });
  });
}
bot(A, sa, 'A');
bot(B, sb, 'B');
const ja = await sa.send({ match_join: { match_id: chA.matchId } });
const jb = await sb.send({ match_join: { match_id: chA.matchId } });
assert(ja.match && jb.match, 'both joined');
const t0 = Date.now();
while (!over && Date.now() - t0 < 90000) await new Promise((r) => setTimeout(r, 200));
assert(over, 'match finished');
assert.strictEqual(over.reason, 'finished');
assert.strictEqual(over.prize, 190);
assert.strictEqual(errs.length, 1, 'only the cheating move was rejected: ' + errs.join(','));
assert(/not_your_turn|not_in_hand/.test(errs[0]), 'the cheating move was refused: ' + errs[0]);
assert.strictEqual(sawOtherHand, false, 'the other hand is never sent during play');
ok(`a full round played over the network (${moves} turns); cheating move refused; hands kept secret`);

const winner = over.winnerSeat === 0 ? A : B; // seat 0 = challenge creator (A)
const loser = winner === A ? B : A;
await new Promise((r) => setTimeout(r, 300));
assert.strictEqual((await rpc(winner, 'profile_get')).coins, 590);
assert.strictEqual((await rpc(loser, 'profile_get')).coins, 400);
const ch = await rpc(A, 'challenge_get', { id: chA.id });
assert.strictEqual(ch.status, 'resolved');
assert.strictEqual(ch.winnerId, winner.userId);
const bankAfter = await rpc(T, 'bank_status');
assert.strictEqual(bankAfter.balanced, true);
assert.strictEqual(bankAfter.feesTotal - bankBefore.feesTotal, 10);
ok('the winner got 190 from escrow, the 10 fee went to the profits; the bank still balances');
sa.close();
sb.close();

// Nobody shows up for the second player: the one who came wins after the join window.
// play again: the same rival gets a private invite at the amount picked
const again = await rpc(A, 'challenge_rematch', { matchId: chA.matchId, stake: 50 });
assert.strictEqual(again.invited, true);
assert.strictEqual(again.challenge.stake, 50);
assert.strictEqual(again.challenge.invite.username, 'db_' + tag);
assert.match((await call(B, 'challenge_rematch', { matchId: 'nope' })).body.message, /match not found/);
await rpc(A, 'challenge_cancel', { id: again.challenge.id });
ok('play again sends the same rival an invite at the new amount');

passed('domino checks');
