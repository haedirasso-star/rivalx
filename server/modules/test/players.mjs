// Finding a rival by name or ID, and a private match only that player can take.
import assert from 'node:assert';
import { rpc, call, player, treasurer, fund, ok, passed } from './lib.mjs';

const tag = Date.now().toString(36);
const T = await treasurer();
const A = await player(`pa_${tag}@rivalx.test`, 'pa_' + tag);
const B = await player(`pb_${tag}@rivalx.test`, 'pb_' + tag);
const C = await player(`pc_${tag}@rivalx.test`, 'pc_' + tag);
for (const p of [A, B, C]) await fund(T, p, 20000);

const bWallet = (await rpc(B, 'wallet_info')).walletId;
let r = await rpc(A, 'player_search', { q: 'pb_' + tag.slice(0, 3) });
assert(r.players.some((x) => x.username === 'pb_' + tag), JSON.stringify(r));
r = await rpc(A, 'player_search', { q: bWallet });
assert.strictEqual(r.players[0].username, 'pb_' + tag);
assert(!('email' in r.players[0]), 'no private fields');
ok('a player is found by name or by wallet ID');

// any typed amount, private for B
const ch = await rpc(A, 'challenge_create', { game: 'cs2', mode: 'duel_1v1', stake: 7350, invite: bWallet });
assert.strictEqual(ch.stake, 7350);
assert.strictEqual(ch.invite.username, 'pb_' + tag);
const seenByC = (await rpc(C, 'challenge_list', { filter: 'open', game: 'cs2' })).challenges.some((x) => x.id === ch.id);
assert.strictEqual(seenByC, false, 'others do not see a private match');
assert.match(JSON.stringify((await call(C, 'challenge_accept', { id: ch.id })).body), /another player/);
const seenByB = (await rpc(B, 'challenge_list', { filter: 'mine' })).challenges.some((x) => x.id === ch.id);
assert(seenByB, 'the invited player sees it');
await rpc(B, 'challenge_accept', { id: ch.id });
assert.strictEqual((await rpc(B, 'profile_get')).coins, 20000 - 7350);
ok('a private match by ID: only the invited player sees and accepts it, any amount');

// an Arabic name: written with a space, kept once whatever letters people mix up, found again
const word = 'أسد ' + [...tag.slice(-6)].map((c) => 'ابتجحدرزسشصطعفقكلمنهوي'[c.charCodeAt(0) % 22]).join('');
assert.strictEqual((await rpc(B, 'profile_update', { username: word })).username, word.replace(' ', '_'));
assert.strictEqual((await rpc(B, 'profile_get')).username, word.replace(' ', '_'));
assert((await rpc(A, 'player_search', { q: word })).players.some((p) => p.username === word.replace(' ', '_')), 'found with a space');
assert.match(JSON.stringify((await call(C, 'profile_update', { username: word.replace('أ', 'ا') })).body), /username taken/);
assert.match(JSON.stringify((await call(C, 'profile_update', { username: 'الإدارة' })).body), /bad_username/);
ok('an Arabic name: saved, found, and not taken twice with a different alef');

passed('player search and private matches');
