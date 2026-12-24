// The platform's players: off by default; free games after a short wait; dinar games only when the
// player chooses, within the owner's limits; they play by the same rules and the same dice.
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
const A = await player(`ba_${tag}@rivalx.test`, 'ba_' + tag);
await fund(T, A, 1000);

// on by default for free games only (so a lone player still gets a game); the owner can switch off
let cfg = await rpc(T, 'admin_bots', {});
assert.strictEqual(cfg.config.enabled, true);
assert.strictEqual(cfg.config.free, true);
assert.strictEqual(cfg.config.money, false);
await rpc(T, 'admin_bots', { set: { enabled: false } });
const free = await rpc(A, 'challenge_quick', { game: 'domino', mode: 'round_1', stake: 0 });
assert.strictEqual(free.matched, false);
assert.strictEqual((await rpc(A, 'profile_get')).coins, 1000, 'a free game takes no dinars');
assert.match((await call(A, 'quick_bot', { id: free.challenge.id })).body.message, /bot_off/);
cfg = await rpc(T, 'admin_bots', { set: { enabled: true, free: true, money: false, maxStake: 300, liquidity: 2000, count: 4 } });
assert(cfg.bots.length >= 4);
assert(cfg.bots.every((b) => /_/.test(b.name)), 'Iraqi names');
assert.match((await call(A, 'quick_bot', { id: free.challenge.id })).body.message, /bot_wait/);
ok('on by default for free games; the owner can switch it off; a free game waits for a person first');

await sleep(15500);
const fb = await rpc(A, 'quick_bot', { id: free.challenge.id });
assert.strictEqual(fb.matched, true);
assert.strictEqual(fb.platform, false);
await rpc(A, 'challenge_cancel', { id: free.challenge.id }).catch(() => {});
ok('after the wait a platform player took the free game');

// dinar games: only when switched on, only when the player chooses, within the largest stake
const q = await rpc(A, 'challenge_quick', { game: 'domino', mode: 'round_1', stake: 200 });
assert.match((await call(A, 'quick_bot', { id: q.challenge.id, platform: true })).body.message, /bot_off/);
await rpc(T, 'admin_bots', { set: { money: true } });
assert.match((await call(A, 'quick_bot', { id: q.challenge.id })).body.message, /bot_choose/);
const big = await rpc(A, 'challenge_quick', { game: 'tawla', mode: 'single', stake: 500 });
assert.match((await call(A, 'quick_bot', { id: big.challenge.id, platform: true })).body.message, /bot_max:300/);
await rpc(A, 'challenge_cancel', { id: big.challenge.id });
// the dice game is pure luck: the platform's players never play it for dinars
const dice = await rpc(A, 'challenge_quick', { game: 'discs3', mode: 'single', stake: 100 });
assert.match((await call(A, 'quick_bot', { id: dice.challenge.id, platform: true })).body.message, /bot_game/);
const offer = await rpc(A, 'bot_offer', {});
assert(offer.games.includes('discs3') && !offer.moneyGames.includes('discs3'), 'dice: platform players for free games only');
await rpc(A, 'challenge_cancel', { id: dice.challenge.id });
const bankBefore = await rpc(T, 'bank_status');
const mb = await rpc(A, 'quick_bot', { id: q.challenge.id, platform: true });
assert.strictEqual(mb.matched, true);
assert.strictEqual(mb.platform, true);
const ch = await rpc(A, 'challenge_get', { id: q.challenge.id });
assert.strictEqual(ch.status, 'live');
ok('dinar games only when on and chosen, up to the largest stake; the bot is funded from the reserve');

// the dashboard sees the match with the bot marked, and looks inside it
let live = { matches: [] };
for (let i = 0; i < 10 && !live.matches.some((m) => m.matchId === ch.matchId); i++) {
  await sleep(500);
  live = await rpc(T, 'admin_live', { q: `ba_${tag}@rivalx.test` });
}
const row = live.matches.find((m) => m.matchId === ch.matchId);
assert(row, 'found by email');
assert.deepStrictEqual(row.bots, [false, true]);
assert.strictEqual(live.player.username, 'ba_' + tag);

// A plays; the bot answers by itself
const sa = await socket(A);
let over = null;
let view = null;
let acted = -1;
sa.on((m) => {
  const d = m.match_data;
  if (!d) return;
  const op = Number(d.op_code);
  const body = unb64(d.data);
  if (op === 24) over = body;
  if (op !== 21) return;
  view = body;
  if (!body.started || body.phase !== 'play' || body.turn !== body.seat || acted === body.moveNo) return;
  acted = body.moveNo;
  if (body.legal.length) sa.raw({ match_data_send: { match_id: ch.matchId, op_code: '22', data: b64(body.legal[0]) } });
  else if (body.canDraw) sa.raw({ match_data_send: { match_id: ch.matchId, op_code: '23', data: b64({}) } });
});
await sa.send({ match_join: { match_id: ch.matchId } });
const t0 = Date.now();
while (!view && Date.now() - t0 < 8000) await sleep(100);
assert(view && view.started, 'the game starts when the person joins');
assert.deepStrictEqual(view.bots, [false, true], 'the app is told this is the platform player');
const peek = await rpc(T, 'admin_match_view', { matchId: ch.matchId });
assert.strictEqual(peek.game, 'domino');
assert.strictEqual(peek.hands.length, 2, 'the referee sees both hands');
assert(peek.hands[0].length && peek.hands[1].length);
assert(!('trail' in view) && !('hands' in view) && !view.otherHand, 'the player gets nothing of it');
assert.strictEqual(view.watchers || 0, 0);
await assert.rejects(rpc(A, 'admin_match_view', { matchId: ch.matchId }), 'a player cannot use the referee view');
await sleep(4000);
const later = await rpc(T, 'admin_match_view', { matchId: ch.matchId, open: true });
assert(later.trail.length && later.pair, 'moves are written down with their time');
const looks = (await rpc(T, 'treasury_audit', {})).entries.filter((e) => e.kind === 'watch' && e.note.includes(ch.matchId.split('.')[0]));
assert.strictEqual(looks.length, 1, 'the look is in the audit log, once');
ok('the dashboard finds the match by email and watches both hands and every move; the players are not told and get none of it; the look is logged');

while (!over && Date.now() - t0 < 200000) await sleep(250);
assert(over, 'the game finished');
assert.strictEqual(over.reason, 'finished');
await sleep(400);
const coins = (await rpc(A, 'profile_get')).coins;
assert(coins === 800 || coins === 1180, 'won 380 or lost 200: ' + coins);
const bankAfter = await rpc(T, 'bank_status');
assert(bankAfter.balanced, 'the money equation holds');
assert.strictEqual(bankAfter.profit - bankBefore.profit, 20, 'the 5% fee on a 400 pot');
cfg = await rpc(T, 'admin_bots', {});
assert.strictEqual(cfg.today.games >= 1, true);
// take the bots' dinars back
cfg = await rpc(T, 'admin_bots', { reclaim: true, set: { enabled: false } });
assert.strictEqual(cfg.held, 0);
assert((await rpc(T, 'bank_status')).balanced);
sa.close();
ok(`a full dinar game against the platform player, fair dice, settled (${coins > 900 ? 'person won' : 'bot won'}); bots' dinars returned`);

passed('bots');
