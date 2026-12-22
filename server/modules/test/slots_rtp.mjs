// Fruit slots, offline: the paytable pays back about 97% and lines are read correctly.
// Runs the built server code (build/index.js) with a plain random source, no server needed.
import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';

const ctx = vm.createContext({ console });
vm.runInContext(fs.readFileSync(new URL('../build/index.js', import.meta.url), 'utf8') + '\n;globalThis.__sl = { slDraw, slEvaluate, SL_SYMBOLS };', ctx);
const { slDraw, slEvaluate } = ctx.__sl;

// one line of five sevens on the middle row pays 6000 x the line bet
const g = [0, 1, 2, 3, 4].map(() => ['lemon', 'seven', 'cherry']);
const r = slEvaluate(g, 50);
assert.deepStrictEqual(JSON.parse(JSON.stringify(r.wins.find((w) => w.line === 0))), { line: 0, symbol: 'seven', count: 5, pay: 60000 });
// two cherries from the left pay, two lemons do not
const g2 = [['cherry', 'lemon', 'gem'], ['cherry', 'lemon', 'star'], ['bell', 'orange', 'grapes'], ['gem', 'gem', 'bell'], ['star', 'melon', 'orange']];
const r2 = slEvaluate(g2, 10);
assert.deepStrictEqual(JSON.parse(JSON.stringify(r2.wins)), [{ line: 1, symbol: 'cherry', count: 2, pay: 8 }]);
console.log('  ok  lines and pays are read from the left reel');

const rand = (max) => Math.floor(Math.random() * max);
let bet = 0, won = 0, hits = 0;
const N = 400000;
for (let i = 0; i < N; i++) {
  const grid = slDraw(rand);
  assert.strictEqual(grid.length, 5);
  const res = slEvaluate(grid, 10);
  bet += 10;
  won += res.win;
  if (res.win > 0) hits++;
}
const rtp = won / bet;
console.log(`  ok  payback ${(rtp * 100).toFixed(1)}%, a win in ${((hits / N) * 100).toFixed(0)}% of spins`);
assert(rtp > 0.93 && rtp < 1.01, 'payback about 97%');
assert(hits / N > 0.25, 'wins often enough');
console.log('slots payout checks passed');
