// The lowest entry: 5,000 for the dice game, 1,000 for the others; the owner can change it per
// game. Runs first: at the end it lowers the limit so the older tests can keep small amounts.
import assert from 'node:assert';
import { rpc, call, player, treasurer, fund, ok, passed } from './lib.mjs';

const T = await treasurer();
const tag = Date.now().toString(36);
const A = await player(`msa_${tag}@rivalx.test`, 'msa_' + tag);
const B = await player(`msb_${tag}@rivalx.test`, 'msb_' + tag);
await fund(T, A, 20000);
await fund(T, B, 20000);

const { content } = await rpc(A, 'content_get');
for (const g of content.games) {
  assert.strictEqual(g.min_stake, g.id === 'discs3' ? 5000 : 1000, g.id);
  assert(g.stakes.length >= 3 && g.stakes.every((s) => s >= g.min_stake), g.id + ' quick amounts');
}
assert.match((await call(A, 'challenge_quick', { game: 'discs3', mode: 'single', stake: 4999 })).body.message, /min_stake:5000/);
assert.match((await call(A, 'challenge_create', { game: 'discs3', mode: 'single', stake: 1000 })).body.message, /min_stake:5000/);
for (const game of ['domino', 'tawla', 'cards51', 'pubgm', 'cs2', 'efootball'])
  assert.match((await call(A, 'challenge_quick', { game, stake: 999 })).body.message, /min_stake:1000/, game);
ok('dice from 5,000, every other game from 1,000; less is refused');

const free = await rpc(A, 'challenge_quick', { game: 'discs3', mode: 'single', stake: 0 });
await rpc(A, 'challenge_cancel', { id: free.challenge.id });
const dice = await rpc(A, 'challenge_quick', { game: 'discs3', mode: 'single', stake: 5000 });
assert.strictEqual(dice.challenge.stake, 5000);
await rpc(A, 'challenge_cancel', { id: dice.challenge.id });
ok('free games still work, and exactly the lowest entry is accepted');

// my bets: one game A wins, one still waiting, two cancelled
const c = await rpc(A, 'challenge_create', { game: 'cs2', mode: 'duel_1v1', stake: 1000 });
await rpc(B, 'challenge_accept', { id: c.id });
await rpc(A, 'challenge_report', { id: c.id, winner: 'me' });
await rpc(B, 'challenge_report', { id: c.id, winner: 'opponent' });
await rpc(A, 'challenge_create', { game: 'pubgm', stake: 2000 });
const mine = await rpc(A, 'my_bets');
assert.deepStrictEqual(mine.summary, { played: 1, won: 1, lost: 0, staked: 1000, net: 900, active: 1 });
assert.deepStrictEqual(mine.items.map((x) => x.result).sort(), ['active', 'refunded', 'refunded', 'won']);
assert.strictEqual(mine.items.find((x) => x.result === 'won').rival, B.username);
const his = await rpc(B, 'my_bets');
assert.deepStrictEqual(his.summary, { played: 1, won: 0, lost: 1, staked: 1000, net: -1000, active: 0 });
assert.strictEqual(his.items.length, 1, 'only his own games');
await rpc(A, 'challenge_cancel', { id: mine.items.find((x) => x.result === 'active').id });
ok('my bets: own games only, won and lost amounts and totals');

const cur = await rpc(T, 'content_get');
const bad = JSON.parse(JSON.stringify(cur.content));
bad.games[0].min_stake = 0;
assert.match((await call(T, 'content_set', { content: bad, version: cur.version })).body.message, /lowest entry/);
cur.content.games.forEach((g) => (g.min_stake = 1));
await rpc(T, 'content_set', { content: cur.content, version: cur.version });
const low = await rpc(A, 'challenge_quick', { game: 'domino', mode: 'round_1', stake: 50 });
await rpc(A, 'challenge_cancel', { id: low.challenge.id });
ok('the owner changes the lowest entry from the dashboard');
passed('Lowest entry and my bets');
