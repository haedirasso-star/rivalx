// Lost connections: nobody loses money because the network blinked. The server runs with
// RIVALX_AWAY_MS (the 3-minute wait, shortened for the test).
import assert from 'node:assert';
import { BASE, rpc, call, player, treasurer, fund, ok, passed } from './lib.mjs';

const AWAY = Number(process.env.RX_AWAY || 6000);
const WS = BASE.replace(/^http/, 'ws');
const tag = Date.now().toString(36);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
const unb64 = (s) => JSON.parse(Buffer.from(s, 'base64').toString());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function socket(session) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS}/ws?lang=en&status=true&token=${session.token}`);
    const waiters = {}, listeners = [];
    let cid = 0;
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.cid && waiters[msg.cid]) return waiters[msg.cid](msg), delete waiters[msg.cid];
      listeners.forEach((l) => l(msg));
    };
    ws.onerror = reject;
    ws.onopen = () =>
      resolve({
        send(obj) { const id = String(++cid); ws.send(JSON.stringify({ cid: id, ...obj })); return new Promise((res) => (waiters[id] = res)); },
        raw(obj) { ws.send(JSON.stringify(obj)); },
        on(fn) { listeners.push(fn); },
        close() { ws.close(); },
      });
  });
}
const T = await treasurer();
const A = await player(`sa_${tag}@rivalx.test`, 'sa_' + tag);
const B = await player(`sb_${tag}@rivalx.test`, 'sb_' + tag);
await fund(T, A, 1000);
await fund(T, B, 1000);
const GAMES = { discs3: { mode: 'single', state: 51, over: 54, act: 52 }, domino: { mode: undefined, state: 21, over: 24 }, tawla: { state: 31, over: null }, cards51: {} };

async function start(game, mode) {
  const qa = await rpc(A, 'challenge_quick', { game, mode, stake: 50 });
  const qb = await rpc(B, 'challenge_quick', { game, mode, stake: 50 });
  assert(qb.matched);
  return rpc(A, 'challenge_get', { id: qa.challenge.id });
}
// Sits down at the table; `play` keeps throwing the dice when it is this player's turn.
async function sit(S, matchId, play = false) {
  const s = await socket(S);
  const st = { last: null, over: null, acted: -1 };
  s.on((m) => {
    const d = m.match_data;
    if (!d || !d.data) return;
    const body = unb64(d.data);
    if ('winnerSeat' in body && 'reason' in body) st.over = body;
    if (!('waits' in body)) return;
    st.last = body;
    if (play && body.myTurn && st.acted !== body.moves) {
      st.acted = body.moves;
      s.raw({ match_data_send: { match_id: matchId, op_code: '52', data: b64({}) } });
    }
  });
  const r = await s.send({ match_join: { match_id: matchId } });
  st.error = r.error;
  const say = (op, data = {}) => s.raw({ match_data_send: { match_id: matchId, op_code: String(op), data: b64(data) } });
  return { s, st, say };
}
const until = async (f, ms, why) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) assert.fail(why); await sleep(100); } };
const coins = async (S) => (await rpc(S, 'profile_get')).coins;

for (const game of ['discs3', 'domino', 'tawla', 'cards51']) {
  const modes = { discs3: 'single' };
  const before = [await coins(A), await coins(B)];
  const ch = await start(game, modes[game]);
  let a = await sit(A, ch.matchId), b = await sit(B, ch.matchId);
  await until(() => b.st.last?.started, 5000, 'started');

  // a phone that comes back on a new line before the old one is noticed dead
  const a2 = await sit(A, ch.matchId);
  a.s.close();
  await sleep(1500);
  assert.deepStrictEqual(b.st.last.connected, [true, true], game + ': the new connection counts');
  assert.deepStrictEqual(b.st.last.waits, [-1, -1]);

  // the line drops: the clock stops, and coming back in time goes on with the same game
  a2.s.close();
  await until(() => b.st.last.waits.some((w) => w >= 0), 3000, 'the other one sees the wait');
  assert((await rpc(A, 'active_match')).match.matchId === ch.matchId, 'the app can find the game again');
  await sleep(AWAY / 3);
  const a3 = await sit(A, ch.matchId);
  await until(() => a3.st.last?.started && b.st.last.waits.every((w) => w === -1), 3000, 'back in the game');
  assert(!b.st.over);

  // back in the menu for a moment (a call), then again
  a3.say(92, { away: true });
  await until(() => b.st.last.waits.some((w) => w >= 0), 3000, 'phone in the background');
  a3.say(92, { away: false });
  await until(() => b.st.last.waits.every((w) => w === -1), 3000, 'phone is back');

  // giving up is a button
  a3.say(91);
  await until(() => b.st.over && a3.st.over, 3000, 'resigned');
  assert.strictEqual(b.st.over.reason, 'opponent_resigned');
  const prize = b.st.over.prize;
  assert.deepStrictEqual([await coins(A), await coins(B)], [before[0] - 50, before[1] - 50 + prize]);
  const res = await rpc(A, 'match_result', { matchId: ch.matchId });
  assert.deepStrictEqual([res.over, res.won, res.reason], [true, false, 'opponent_resigned']);
  assert.strictEqual((await rpc(A, 'active_match')).match, null);
  a3.s.close(); b.s.close();
  ok(game + ': reconnecting, waiting, the background and giving up');
}

{
  const before = [await coins(A), await coins(B)];
  const ch = await start('discs3', 'single');
  const a = await sit(A, ch.matchId), b = await sit(B, ch.matchId);
  await until(() => b.st.last?.started, 5000, 'started');
  a.s.close();
  await until(() => b.st.over, AWAY + 6000, 'the wait has an end');
  assert.strictEqual(b.st.over.reason, 'opponent_left');
  assert.strictEqual((await coins(B)) > before[1], true);
  b.s.close();
  ok('not coming back at all: the one who stayed wins');
}
{
  const before = [await coins(A), await coins(B)];
  const ch = await start('discs3', 'single');
  const a = await sit(A, ch.matchId), b = await sit(B, ch.matchId);
  await until(() => b.st.last?.started, 5000, 'started');
  a.s.close(); b.s.close();
  let c;
  const t = Date.now();
  do { await sleep(1000); c = await rpc(A, 'challenge_get', { id: ch.id }); } while (c.status === 'live' && Date.now() - t < AWAY * 2 + 8000);
  assert.strictEqual(c.status, 'void');
  assert.strictEqual(c.resolvedBy, 'server:both_left');
  assert.deepStrictEqual([await coins(A), await coins(B)], before);
  ok('both phones gone: both entries come back');
}
{
  // a search still waiting is found again when the app opens
  const q = await rpc(A, 'challenge_quick', { game: 'domino', stake: 50 });
  assert.strictEqual((await rpc(A, 'active_match')).search.id, q.challenge.id);
  await rpc(A, 'challenge_cancel', { id: q.challenge.id });
  assert.strictEqual((await rpc(A, 'active_match')).search, null);
  assert.notStrictEqual((await call(B, 'match_result', { matchId: 'nope' })).status, 200);
  ok('a waiting search is found again');
}
assert((await rpc(T, 'bank_status')).balanced);
if (process.env.RX_RESTART) {
  const before = [await coins(A), await coins(B)];
  const ch = await start('discs3', 'single');
  const a = await sit(A, ch.matchId), b = await sit(B, ch.matchId);
  await until(() => b.st.last?.started, 5000, 'started');
  const { execSync } = await import('node:child_process');
  execSync(process.env.RX_RESTART); // killed, not asked nicely
  await sleep(20000);
  // wait for the server to be back WITHOUT opening the app (no active_match), so only the
  // dashboard/clock sweep can free the held money
  for (let i = 0; ; i++) { try { await rpc(T, 'bank_status'); break; } catch (e) { if (i > 40) throw e; await sleep(1000); } }
  const stillLive = (await rpc(A, 'challenge_get', { id: ch.id })).status === 'live';
  const r = await rpc(T, 'admin_release_stuck');
  if (stillLive) assert(r.freed >= 1 && r.returned >= 100, 'the sweep frees the stuck match: ' + JSON.stringify(r));
  assert.strictEqual((await rpc(A, 'challenge_get', { id: ch.id })).status, 'void');
  assert.deepStrictEqual([await coins(A), await coins(B)], before);
  assert((await rpc(T, 'bank_status')).balanced);
  ok('the server dies mid-game: the stuck-money sweep returns both entries, with no app reopened');
}
passed('lost connections');
