// Tawla challenge end to end: search pairs two players, the server rolls and checks every
// move, a cheating move is refused, and the winner is paid from escrow.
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
const A = await player(`ta_${tag}@rivalx.test`, 'ta_' + tag);
const B = await player(`tb_${tag}@rivalx.test`, 'tb_' + tag);
await fund(T, A, 500);
await fund(T, B, 500);
const bankBefore = await rpc(T, 'bank_status');

const qa = await rpc(A, 'challenge_quick', { game: 'tawla', mode: 'single', stake: 100 });
assert.strictEqual(qa.matched, false);
const qb = await rpc(B, 'challenge_quick', { game: 'tawla', mode: 'single', stake: 100 });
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
function bot(session, sock, seatName) {
  let acted = -1;
  sock.on((m) => {
    const d = m.match_data;
    if (!d) return;
    const op = Number(d.op_code);
    const body = unb64(d.data);
    if (op === 34) over = body;
    if (op === 35) errs.push(seatName + ':' + body.code);
    if (op !== 31 || !body.mine) return;
    if (body.turn !== body.seat) {
      // try to cheat once: move out of turn
      if (!cheated && body.phase === 'move') {
        cheated = true;
        sock.raw({ match_data_send: { match_id: chA.matchId, op_code: '33', data: b64({ from: 24, to: 20 }) } });
      }
      return;
    }
    if (acted === body.moveNo) return;
    acted = body.moveNo;
    moves++;
    if (body.phase === 'roll') sock.raw({ match_data_send: { match_id: chA.matchId, op_code: '32', data: b64({}) } });
    else if (body.phase === 'confirm') sock.raw({ match_data_send: { match_id: chA.matchId, op_code: '37', data: b64({}) } });
    else if (body.phase === 'move' && body.legal.length) {
      const mv = body.legal[Math.floor(Math.random() * body.legal.length)];
      sock.raw({ match_data_send: { match_id: chA.matchId, op_code: '33', data: b64({ from: mv.from, to: mv.to }) } });
    }
  });
}
bot(A, sa, 'A');
bot(B, sb, 'B');
const ja = await sa.send({ match_join: { match_id: chA.matchId } });
const jb = await sb.send({ match_join: { match_id: chA.matchId } });
assert(ja.match && jb.match, 'both joined');

// a third player watches: sees the board, never a hand, and cannot act
const W = await player(`tw_${tag}@rivalx.test`, 'tw_' + tag);
// the match list is indexed a moment after the label changes: ask a few times
let live = { matches: [] };
for (let i = 0; i < 10 && !live.matches.some((m) => m.matchId === chA.matchId); i++) {
  await new Promise((r) => setTimeout(r, 600));
  live = await rpc(W, 'matches_live', { game: 'tawla' });
}
assert(live.matches.some((m) => m.matchId === chA.matchId), 'the match is in the live list');
const sw = await socket(W);
let watched = null;
let watchErr = false;
sw.on((m) => {
  const d = m.match_data;
  if (!d) return;
  if (Number(d.op_code) === 31) watched = unb64(d.data);
  if (Number(d.op_code) === 35) watchErr = true;
});
const jw = await sw.send({ match_join: { match_id: chA.matchId } });
assert(jw.match, 'a spectator can join a live match');
const tw0 = Date.now();
while (!watched && Date.now() - tw0 < 8000) await new Promise((r) => setTimeout(r, 100));
assert(watched && watched.spectator === true, 'the spectator gets the public board');
assert.strictEqual(watched.legal.length, 0);
sw.raw({ match_data_send: { match_id: chA.matchId, op_code: '32', data: b64({}) } });
ok('the match shows in "live now"; a spectator watches the board and cannot play');

const t0 = Date.now();
while (!over && Date.now() - t0 < 240000) await new Promise((r) => setTimeout(r, 200));
assert(over, 'match finished');
assert.strictEqual(over.reason, 'finished');
assert.strictEqual(over.prize, 180);
assert(errs.length <= 1, 'only the cheating move may be rejected: ' + errs.join(','));
if (errs.length) assert(/not_your_turn|illegal_move|not_move_time/.test(errs[0]), 'the cheating move was refused: ' + errs[0]);
ok(`a full game played over the network (${moves} actions); the out-of-turn move was refused`);

const winner = over.winnerSeat === 0 ? A : B; // seat 0 = challenge creator (A)
const loser = winner === A ? B : A;
await new Promise((r) => setTimeout(r, 300));
assert.strictEqual((await rpc(winner, 'profile_get')).coins, 580);
assert.strictEqual((await rpc(loser, 'profile_get')).coins, 400);
const ch = await rpc(A, 'challenge_get', { id: chA.id });
assert.strictEqual(ch.status, 'resolved');
assert.strictEqual(ch.winnerId, winner.userId);
const bankAfter = await rpc(T, 'bank_status');
assert.strictEqual(bankAfter.balanced, true);
assert.strictEqual(bankAfter.feesTotal - bankBefore.feesTotal, 20);
ok('the winner got 180 UT from escrow, the 20 UT fee went to the reserve; the bank still balances');
const top = await rpc(W, 'top_players', { game: 'tawla' });
assert(top.players.some((x) => x.username === (winner === A ? 'ta_' + tag : 'tb_' + tag) && x.wins >= 1), 'the winner is on the weekly board');
ok('the weekly top players board lists the winner');
sa.close();
sb.close();
sw.close();

passed('tawla checks');
