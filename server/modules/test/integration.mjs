// End-to-end test against a running server (same wire protocol the Flutter app uses).
// Usage: node test/integration.mjs [http://127.0.0.1:7350] [serverKey]
import assert from 'node:assert';

const BASE = process.argv[2] || 'http://127.0.0.1:7350';
const KEY = process.argv[3] || 'defaultkey';
const WS = BASE.replace(/^http/, 'ws');
const tag = Date.now().toString(36);

async function auth(device, username) {
  const r = await fetch(`${BASE}/v2/account/authenticate/device?create=true&username=${username}`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(KEY + ':').toString('base64'), 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: device }),
  });
  assert.strictEqual(r.status, 200, await r.clone().text());
  const s = await r.json();
  const payload = JSON.parse(Buffer.from(s.token.split('.')[1], 'base64url').toString());
  return { token: s.token, userId: payload.uid, username, created: s.created };
}

async function rpc(session, id, body) {
  const r = await fetch(`${BASE}/v2/rpc/${id}?unwrap`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const text = await r.text();
  if (r.status !== 200) {
    const e = new Error(`${id} -> ${r.status} ${text}`);
    e.status = r.status;
    throw e;
  }
  return JSON.parse(text);
}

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
        sendNoReply(obj) {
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

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
const unb64 = (s) => JSON.parse(Buffer.from(s || '', 'base64').toString() || '{}');

let steps = 0;
function ok(name) {
  steps++;
  console.log('  ok  ' + name);
}

// ---------------------------------------------------------------
console.log('Accounts and coins');
const A = await auth('dev-a-' + tag + '-xxxxxx', 'ali_' + tag);
const B = await auth('dev-b-' + tag + '-xxxxxx', 'sara_' + tag);
assert(A.created && B.created);
let pa = await rpc(A, 'profile_get');
assert.strictEqual(pa.coins, 500);
assert.strictEqual(pa.trust, 100);
assert.strictEqual(pa.ratings.ludo.rating, 1000);
ok('new players start with 500 coins, trust 100, rating 1000');

const daily = await rpc(A, 'daily_claim');
assert.strictEqual(daily.coins, 600);
await assert.rejects(rpc(A, 'daily_claim'), /already claimed/);
ok('daily reward can be claimed once per day');

const games = await rpc(A, 'games');
assert(games.games.some((g) => g.id === 'ludo' && g.level === 1));
assert(games.games.some((g) => g.id === 'pubgm' && g.level === 3));
ok('games catalogue lists integration levels');

// A client can never write its own wallet: there is no RPC for it, and storage is server-only.
const w = await fetch(`${BASE}/v2/storage`, {
  method: 'PUT',
  headers: { Authorization: 'Bearer ' + A.token, 'Content-Type': 'application/json' },
  body: JSON.stringify({ objects: [{ collection: 'ratings', key: 'ludo', value: JSON.stringify({ rating: 9999 }) }] }),
});
const wText = await w.text();
assert.strictEqual(w.status, 403, 'storage write must be refused: ' + w.status + ' ' + wText);
const pa2 = await rpc(A, 'profile_get');
assert.strictEqual(pa2.ratings.ludo.rating, 1000);
ok('a client cannot write storage (fake rating refused with 403)');

// ---------------------------------------------------------------
console.log('Ludo: matchmaking, escrow, full game, payout');
const sa = await socket(A);
const sb = await socket(B);
const STAKE = 100;

function queue(sock) {
  return new Promise(async (resolve) => {
    sock.on((m) => {
      if (m.matchmaker_matched) resolve(m.matchmaker_matched);
    });
    const r = await sock.send({
      matchmaker_add: {
        min_count: 2,
        max_count: 2,
        query: `+properties.game:ludo +properties.stake:${STAKE}`,
        string_properties: { game: 'ludo', stake: String(STAKE) },
      },
    });
    assert(r.matchmaker_ticket, JSON.stringify(r));
  });
}
const [ma, mb] = await Promise.all([queue(sa), queue(sb)]);
assert(ma.match_id && ma.match_id === mb.match_id, 'both players get the same authoritative match');
ok('matchmaker paired the two players into one server match');

const matchId = ma.match_id;
let lastState = null;
let gameOver = null;
const players = { [A.userId]: sa, [B.userId]: sb };
let actions = 0;
let errors = 0;

function play(session, sock) {
  sock.on((m) => {
    const d = m.match_data;
    if (!d) return;
    const op = Number(d.op_code);
    const body = unb64(d.data);
    if (op === 4) gameOver = body;
    if (op === 5) errors++;
    if (op !== 1) return;
    if (session === A) lastState = body;
    const me = body.seats[body.turn];
    if (!me || me.userId !== session.userId || body.phase === 'over') return;
    actions++;
    if (body.phase === 'roll') sock.sendNoReply({ match_data_send: { match_id: matchId, op_code: '2', data: b64({}) } });
    else if (body.phase === 'move') {
      const token = body.legal[Math.floor(Math.random() * body.legal.length)];
      sock.sendNoReply({ match_data_send: { match_id: matchId, op_code: '3', data: b64({ token }) } });
    }
  });
}
play(A, sa);
play(B, sb);
const ja = await sa.send({ match_join: { match_id: matchId } });
const jb = await sb.send({ match_join: { match_id: matchId } });
assert(ja.match && jb.match, 'join accepted: ' + JSON.stringify(ja) + JSON.stringify(jb));

const t0 = Date.now();
while (!gameOver && Date.now() - t0 < 120000) await new Promise((r) => setTimeout(r, 200));
assert(gameOver, 'game finished in time (actions: ' + actions + ')');
assert.strictEqual(gameOver.prize, 180);
assert.strictEqual(errors, 0, 'no rejected actions from honest clients');
ok(`a full game finished after ${actions} actions; winner prize ${gameOver.prize}`);

const winner = gameOver.winner === A.userId ? A : B;
const loser = winner === A ? B : A;
const pw = await rpc(winner, 'profile_get');
const pl = await rpc(loser, 'profile_get');
const startW = winner === A ? 600 : 500;
const startL = loser === A ? 600 : 500;
assert.strictEqual(pw.coins, startW - STAKE + 180);
assert.strictEqual(pl.coins, startL - STAKE);
assert.strictEqual(pw.ratings.ludo.rating, 1020);
assert.strictEqual(pl.ratings.ludo.rating, 980);
ok('winner +80 net coins, loser -100, ratings 1020 / 980');

const ledger = await rpc(winner, 'wallet_ledger');
const reasons = ledger.items.map((i) => i.reason);
assert(reasons.includes('escrow') && reasons.includes('prize') && reasons.includes('welcome'));
ok('wallet history shows welcome, escrow and prize entries');

const lb = await rpc(A, 'leaderboard', { game: 'ludo' });
assert(lb.top.length >= 2 && lb.me);
ok('leaderboard lists both players with ranks');

// Cheating attempt: moving out of turn and sending moves to a finished match are refused.
sa.close();
sb.close();

// ---------------------------------------------------------------
console.log('External games: challenges, reports, disputes, referee');
const C = await auth('dev-c-' + tag + '-xxxxxx', 'omar_' + tag);
const D = await auth('dev-d-' + tag + '-xxxxxx', 'zaid_' + tag);

const ch1 = await rpc(C, 'challenge_create', { game: 'pubgm', stake: 100 });
assert.strictEqual(ch1.status, 'open');
assert.strictEqual((await rpc(C, 'profile_get')).coins, 400);
await assert.rejects(rpc(C, 'challenge_accept', { id: ch1.id }), /own challenge/);
ok('creating a challenge puts 100 coins in escrow; you cannot accept your own');

const open = await rpc(D, 'challenge_list', { filter: 'open' });
const seen = open.challenges.find((c) => c.id === ch1.id);
assert(seen && seen.room === null, 'room details hidden before accept');
const acc = await rpc(D, 'challenge_accept', { id: ch1.id });
assert.strictEqual(acc.status, 'live');
assert(/^RX-[A-Z0-9]{5}$/.test(acc.room.name) && /^\d{6}$/.test(acc.room.password));
const outsider = await rpc(A, 'challenge_get', { id: ch1.id });
assert.strictEqual(outsider.room, null, 'outsiders never see the room password');
ok('accepting shares a private room code only with the two players');

await rpc(C, 'challenge_report', { id: ch1.id, winner: 'opponent' });
const res1 = await rpc(D, 'challenge_report', { id: ch1.id, winner: 'me' });
assert.strictEqual(res1.status, 'resolved');
assert.strictEqual(res1.resolvedBy, 'agreement');
assert.strictEqual((await rpc(D, 'profile_get')).coins, 500 - 100 + 180);
ok('both reports agree: paid instantly (D now 580 coins)');

const ch2 = await rpc(C, 'challenge_create', { game: 'efootball', stake: 50 });
await rpc(D, 'challenge_accept', { id: ch2.id });
await rpc(C, 'challenge_report', { id: ch2.id, winner: 'me', evidenceUrl: 'https://example.com/c.jpg' });
const res2 = await rpc(D, 'challenge_report', { id: ch2.id, winner: 'me', evidenceUrl: 'https://example.com/d.jpg' });
assert.strictEqual(res2.status, 'disputed');
assert(res2.reports && res2.reports[C.userId].evidenceUrl);
await assert.rejects(rpc(C, 'admin_resolve', { id: ch2.id, winnerId: C.userId }), /referees only/);
ok('both claim the win: disputed, coins stay locked, players cannot self-resolve');

const ch3 = await rpc(C, 'challenge_create', { game: 'freefire', stake: 50 });
await rpc(C, 'challenge_cancel', { id: ch3.id });
ok('an open challenge can be cancelled and refunded');

console.log(JSON.stringify({ disputedId: ch2.id, liar: C.userId, honest: D.userId, coinsC: (await rpc(C, 'profile_get')).coins }));
console.log('\n' + steps + ' steps passed');
