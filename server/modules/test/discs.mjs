// The dice game online: two people, free only (never dinars), the server throws for both.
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

// never for dinars
assert.match((await call(A, 'challenge_create', { game: 'discs3', mode: 'single', stake: 50 })).body.message, /free_only/);
assert.match((await call(A, 'challenge_quick', { game: 'discs3', mode: 'single', stake: 50 })).body.message, /free_only/);
ok('the dice game is never played for dinars');

const qa = await rpc(A, 'challenge_quick', { game: 'discs3', mode: 'single', stake: 0 });
assert.strictEqual(qa.matched, false);
const qb = await rpc(B, 'challenge_quick', { game: 'discs3', mode: 'single', stake: 0 });
assert.strictEqual(qb.matched, true, 'two people are paired for a free dice game');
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
      s.raw({ match_data_send: { match_id: ch.matchId, op_code: '52', data: b64({}) } });
    }
  });
  await s.send({ match_join: { match_id: ch.matchId } });
  return { s, st };
};
const pa = await play(A);
const pb = await play(B);
const t0 = Date.now();
while (!(pa.st.over && pb.st.over) && Date.now() - t0 < 120000) await sleep(200);
assert(pa.st.over && pb.st.over, 'the game finished');
assert.strictEqual(pa.st.over.reason, 'finished');
assert([0, 1].includes(pa.st.over.winnerSeat));
assert.strictEqual(pa.st.over.prize, 0);
assert.strictEqual(Math.max(...pa.st.over.wins), 1);
assert.strictEqual((await rpc(A, 'profile_get')).coins, 500, 'no dinars moved');
await sleep(300);
assert.strictEqual((await rpc(A, 'challenge_get', { id: ch.id })).status, 'resolved');
pa.s.close();
pb.s.close();
ok('a full free dice game between two people, thrown by the server, settled with no dinars');

passed('dice game');
