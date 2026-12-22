// Fruit slots on the server: free fun points apart from the dinar wallet, server-drawn spins.
import assert from 'node:assert';
import { rpc, call, player, ok, passed } from './lib.mjs';

const tag = Date.now().toString(36);
const A = await player(`sl_${tag}@rivalx.test`, 'sl_' + tag);
const coins = (await rpc(A, 'profile_get')).coins;

const st = await rpc(A, 'slots_state');
assert.strictEqual(st.points, 1000);
assert.deepStrictEqual(st.bets, [10, 20, 50, 100]);
ok('every player starts with 1000 free fun points');

assert.match((await call(A, 'slots_spin', { bet: 7 })).body.message, /bad bet/);
let points = st.points;
for (let i = 0; i < 20; i++) {
  const r = await rpc(A, 'slots_spin', { bet: 10 });
  assert.strictEqual(r.grid.length, 5);
  assert.strictEqual(r.grid[0].length, 3);
  assert.strictEqual(r.win, r.wins.reduce((a, w) => a + w.pay, 0));
  assert.strictEqual(r.points, points - 10 + r.win);
  points = r.points;
}
assert.strictEqual((await rpc(A, 'slots_state')).points, points);
ok('the server draws each spin and keeps the fun points');

assert.strictEqual((await rpc(A, 'profile_get')).coins, coins, 'no dinars moved');
ok('fun points never touch the dinar wallet');

passed('slots');
