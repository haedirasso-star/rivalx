// The dice game online: two people, free or for dinars, the server throws for both.
import assert from 'node:assert';
import { BASE, rpc, call, player, treasurer, fund, ok, passed } from './lib.mjs';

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

const T = await treasurer();
const A = await player(`na_${tag}@rivalx.test`, 'na_' + tag);
const B = await player(`nb_${tag}@rivalx.test`, 'nb_' + tag);
await fund(T, A, 500);
await fund(T, B, 500);

// Pairs A and B, plays the whole match through the server and returns the challenge and A's result.
async function game(stake, look) {
  const qa = await rpc(A, 'challenge_quick', { game: 'discs3', mode: 'single', stake });
  assert.strictEqual(qa.matched, false);
  const qb = await rpc(B, 'challenge_quick', { game: 'discs3', mode: 'single', stake });
  assert.strictEqual(qb.matched, true, 'two people are paired for a dice game');
  const ch = await rpc(A, 'challenge_get', { id: qa.challenge.id });
  assert(ch.matchId, 'the server made the match');
  const play = async (S) => {
    const s = await socket(S);
    const st = { over: null, last: null, acted: -1 };
    s.on((m) => {
      const d = m.match_data;
      if (!d) return;
      const op = Number(d.op_code);
      const body = unb64(d.data);
      if (op === 54) st.over = body;
      if (op !== 51) return;
      st.last = body;
      if (body.myTurn && st.acted !== body.moves) {
        st.acted = body.moves;
        setTimeout(() => s.raw({ match_data_send: { match_id: ch.matchId, op_code: '52', data: b64({}) } }), look ? 500 : 0);
      }
    });
    await s.send({ match_join: { match_id: ch.matchId } });
    return { s, st };
  };
  const pa = await play(A);
  const pb = await play(B);
  const t0 = Date.now();
  while (!(pa.st.over && pb.st.over) && Date.now() - t0 < 120000) {
    if (look) await look(ch, pa.st).catch(() => {});
    await sleep(200);
  }
  assert(pa.st.over && pb.st.over, 'the game finished');
  assert.strictEqual(pa.st.over.reason, 'finished');
  assert([0, 1].includes(pa.st.over.winnerSeat));
  assert.strictEqual(Math.max(...pa.st.over.wins), 1);
  await sleep(300);
  assert.strictEqual((await rpc(A, 'challenge_get', { id: ch.id })).status, 'resolved');
  pa.s.close();
  pb.s.close();
  return { ch, over: pa.st.over, seatA: pa.st.last.seat };
}

// the dashboard looks on while they play: it gets the table a spectator's app would draw
const looks = [];
const free = await game(0, async (ch) => looks.push(await rpc(T, 'admin_match_view', { matchId: ch.matchId })));
const seen = looks.filter((v) => v.table);
assert(seen.length > 2, 'the dashboard sees the table');
for (const v of seen) {
  assert.strictEqual(v.tableOp, 51);
  assert(v.table.spectator && v.table.started, 'read only');
  assert.deepStrictEqual(v.table.names, v.names);
  assert(v.table.avatars.length === 2 && v.table.owner.length === 3);
}
const threw = seen.filter((v) => v.table.moves > 0 && v.trail.length);
assert(threw.length, 'throws are seen');
for (const v of threw) if (v.table.moves === v.moves) assert.deepStrictEqual(v.table.dice, v.trail[v.trail.length - 1].dice, 'the dice on the table are the dice in the list');
assert(new Set(threw.map((v) => v.table.moves)).size > 1, 'it follows the game');
assert.strictEqual(looks[0].table?.watchers || 0, 0, 'the players are not told');
ok('the dashboard gets the very table the app draws, throw by throw, without the players being told');
assert.strictEqual(free.over.prize, 0);
assert.strictEqual((await rpc(A, 'profile_get')).coins, 500, 'no dinars moved');
assert.strictEqual((await rpc(B, 'profile_get')).coins, 500, 'no dinars moved');
ok('a full free dice game between two people, thrown by the server, settled with no dinars');

const paid = await game(50);
assert.strictEqual(paid.over.stake, 50);
assert(paid.over.prize > 50 && paid.over.prize <= 100, 'the prize is both entries less the fee');
const aWon = paid.over.winnerSeat === paid.seatA;
const coinsA = (await rpc(A, 'profile_get')).coins;
const coinsB = (await rpc(B, 'profile_get')).coins;
assert.strictEqual(coinsA, aWon ? 450 + paid.over.prize : 450);
assert.strictEqual(coinsB, aWon ? 450 : 450 + paid.over.prize);
const bank = await rpc(T, 'bank_status');
assert(bank.balanced, 'the money equation holds');
ok('a dice game for dinars: the winner takes the prize, the loser loses the entry');

passed('dice game');
