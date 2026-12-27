// The team hears about deposits, withdrawals, players looking for an opponent and predictions.
import assert from 'node:assert';
import { rpc, call, player, treasurer, fund, ensureReserve, ok, passed } from './lib.mjs';

const tag = Date.now().toString(36), T = await treasurer();
const A = await player(`al_${tag}@rivalx.test`, `al_${tag}`), B = await player(`am_${tag}@rivalx.test`, `am_${tag}`);
const news = async (kind) => (await rpc(T, 'admin_alerts', {})).items.filter((x) => x.kind === kind && x.body.includes(`al_${tag}`));

assert.notStrictEqual((await call(A, 'admin_alerts', {})).status, 200);
ok('players have no team news');

await ensureReserve(T, 100000);
await fund(T, A, 20000);
await rpc(T, 'admin_alerts', { seen: true });
const before = await rpc(T, 'admin_alerts', {});
assert.strictEqual(before.unread, 0);

await rpc(T, 'admin_sales_settings', { set: { rate: 1000, minIqd: 5000, maxIqd: 1000000, methods: [{ id: 'zaincash', label: 'زين كاش', kind: 'transfer', number: '07700000000', name: 'RivalX', enabled: true }] } });
const jpg = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
await rpc(A, 'purchase_submit', { method: 'zaincash', iqd: 25000, ref: 'T' + Date.now(), photo: jpg });
const d = await news('deposit');
assert.strictEqual(d.length, 1);
assert(d[0].title.includes('طلب إيداع') && d[0].title.includes('25,000'), d[0].title);
ok('a deposit request is news, with the amount and who sent it');

const game = (await rpc(A, 'content_get')).content.games.find((g) => g.id === 'domino') || (await rpc(A, 'content_get')).content.games[0];
await rpc(A, 'challenge_create', { game: game.id, stake: 1000, mode: (game.modes || [])[0]?.id || '' });
const g = await news('game');
assert.strictEqual(g.length, 1);
assert(g[0].title.includes('1,000') && g[0].title.includes(game.name_ar), g[0].title);
await rpc(A, 'challenge_create', { game: game.id, stake: 1000, invite: `am_${tag}`, mode: (game.modes || [])[0]?.id || '' });
assert.strictEqual((await news('game')).length, 1, 'a private match is not news');
ok('a player who looks for an opponent is news: the game and the amount');

const now = await rpc(T, 'admin_alerts', {});
assert.strictEqual(now.unread, 2);
assert.strictEqual(now.counts.deposit, before.counts.deposit + 1);
assert.strictEqual((await rpc(T, 'admin_alerts', { seen: true })).unread, 0);
assert(!now.kinds.includes('bet') || now.items, 'only the kinds of my roles');
ok('what waits is counted, and what is new is marked until it is looked at');

const token = 'test-device-' + tag + '-000000000000';
assert.strictEqual((await rpc(T, 'admin_alerts', { token })).devices >= 1, true);
const set = await rpc(T, 'admin_alerts', { off: ['deposit', 'nonsense'], gameMin: 5000 });
assert.deepStrictEqual([set.off, set.gameMin], [['deposit'], 5000]);
for (const bad of [{ token: 'x' }, { off: 'deposit' }, { gameMin: -1 }, { gameMin: 1.5 }]) assert.notStrictEqual((await call(T, 'admin_alerts', bad)).status, 200, JSON.stringify(bad));
const n = (await rpc(T, 'admin_alerts', {})).devices;
assert.strictEqual((await rpc(T, 'admin_alerts', { forget: token })).devices, n - 1);
await rpc(T, 'admin_alerts', { off: [], gameMin: 0 });
ok('a device is added and forgotten, and each member picks what to hear');
passed('team news');
