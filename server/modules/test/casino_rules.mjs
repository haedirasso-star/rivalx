// Blackjack and roulette rules, offline: runs the built server code with a plain random source.
import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';

const ctx = vm.createContext({ console });
vm.runInContext(
  fs.readFileSync(new URL('../build/index.js', import.meta.url), 'utf8') +
    '\n;globalThis.__c = { bjTotal, bjSettleHand, bjDealerPlay, bjNewShoe, bjIsBlackjack, rlSettle, rlColor, rlCheckBets };',
  ctx
);
const c = ctx.__c;
const J = (x) => JSON.parse(JSON.stringify(x));

assert.deepStrictEqual(J(c.bjTotal(['AS', 'KD'])), { total: 21, soft: true });
assert.deepStrictEqual(J(c.bjTotal(['AS', 'AD', '9C'])), { total: 21, soft: true });
assert.deepStrictEqual(J(c.bjTotal(['AS', '9D', '5C'])), { total: 15, soft: false });
assert.strictEqual(c.bjTotal(['KS', 'QD', '5C']).total, 25);
assert(c.bjIsBlackjack(['AS', 'JD']) && !c.bjIsBlackjack(['AS', '5D', '5C']));
console.log('  ok  hand totals with soft aces');

assert.deepStrictEqual(J(c.bjSettleHand(['AS', 'KD'], 100, ['10S', '9D'])), { result: 'blackjack', payout: 250 });
assert.deepStrictEqual(J(c.bjSettleHand(['10S', '9D'], 100, ['10C', '7D'])), { result: 'win', payout: 200 });
assert.deepStrictEqual(J(c.bjSettleHand(['10S', '7D'], 100, ['10C', '7S'])), { result: 'push', payout: 100 });
assert.deepStrictEqual(J(c.bjSettleHand(['10S', '6D', 'KC'], 100, ['10C', '7S'])), { result: 'bust', payout: 0 });
assert.deepStrictEqual(J(c.bjSettleHand(['10S', '9D'], 100, ['AC', 'KS'])), { result: 'lose', payout: 0 });
assert.deepStrictEqual(J(c.bjSettleHand(['10S', '2D'], 100, ['10C', '6S', '9D'])), { result: 'win', payout: 200 });
console.log('  ok  win 1:1, blackjack 3:2, push, bust and dealer blackjack');

const deck = ['5C', 'KH'];
const dealt = c.bjDealerPlay(['10S', '2D'], () => deck.shift());
assert.deepStrictEqual(J(dealt), ['10S', '2D', '5C']);
assert.deepStrictEqual(J(c.bjDealerPlay(['AS', '6D'], () => 'KC')), ['AS', '6D']);
console.log('  ok  the dealer draws to 17 and stands on all 17s');

const shoe = c.bjNewShoe((n) => Math.floor(Math.random() * n));
assert.strictEqual(shoe.length, 312);
assert.strictEqual(new Set(shoe).size, 52);
console.log('  ok  a 6-deck shoe');

assert.strictEqual(c.rlColor(0), 'green');
assert.strictEqual(c.rlColor(1), 'red');
assert.strictEqual(c.rlColor(2), 'black');
const bets = J(c.rlCheckBets([{ type: 'n', value: 17, amount: 10 }, { type: 'red', amount: 20 }, { type: 'dozen', value: 2, amount: 5 }, { type: 'col', value: 2, amount: 5 }]));
// 17 is black, in the 2nd dozen and the 2nd column
assert.deepStrictEqual(J(c.rlSettle(bets, 17)).back, 10 * 36 + 5 * 3 + 5 * 3);
assert.strictEqual(J(c.rlSettle(bets, 0)).back, 0);
assert.throws(() => c.rlCheckBets([{ type: 'n', value: 40, amount: 10 }]));
assert.throws(() => c.rlCheckBets([{ type: 'red', amount: 7 }]));
// every bet type pays back 36/37 over the 37 numbers
for (const b of [{ type: 'n', value: 7 }, { type: 'red' }, { type: 'odd' }, { type: 'high' }, { type: 'dozen', value: 3 }, { type: 'col', value: 1 }]) {
  let back = 0;
  for (let n = 0; n <= 36; n++) back += c.rlSettle(c.rlCheckBets([{ ...b, amount: 100 }]), n).back;
  assert.strictEqual(back, 3600, JSON.stringify(b));
}
console.log('  ok  roulette pays: number 35:1, dozen/column 2:1, even bets 1:1 (97.3% back)');

// blackjack payback by simulation with basic play (hit below 17)
let bet = 0, back = 0;
let s = c.bjNewShoe((n) => Math.floor(Math.random() * n));
const draw = () => {
  if (s.length < 20) s = c.bjNewShoe((n) => Math.floor(Math.random() * n));
  return s.pop();
};
for (let i = 0; i < 100000; i++) {
  const me = [draw(), draw()];
  const dl = [draw(), draw()];
  if (!c.bjIsBlackjack(dl)) while (c.bjTotal(me).total < 17) me.push(draw());
  const fin = c.bjTotal(me).total <= 21 && !c.bjIsBlackjack(dl) ? c.bjDealerPlay(dl, draw) : dl;
  bet += 10;
  back += c.bjSettleHand(me, 10, fin).payout;
}
console.log(`  ok  blackjack payback with simple play ${((back / bet) * 100).toFixed(1)}%`);
assert(back / bet > 0.9 && back / bet < 1.02);
console.log('casino rules checks passed');
