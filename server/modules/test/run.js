// Unit tests for the pure game logic. Run: npm test
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const code = fs.readFileSync(path.join(__dirname, '..', 'build', 'index.js'), 'utf8');
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(code, sandbox);
const S = sandbox;

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('  ok  ' + name);
}

console.log('Ludo rules');
test('a token needs a 6 to leave the yard', () => {
  const st = S.ludoNew(2);
  S.ludoApplyRoll(st, 3);
  assert.strictEqual(st.turn, 1, 'no move possible, turn passes');
  assert.strictEqual(st.lastEvent, 'no_moves');
  S.ludoApplyRoll(st, 6);
  assert.strictEqual(st.phase, 'move');
  S.ludoApplyMove(st, 0);
  assert.strictEqual(st.tokens[1][0], 0);
  assert.strictEqual(st.phase, 'roll', 'a six gives another roll');
  assert.strictEqual(st.turn, 1);
});

test('two-player game uses opposite colours red and yellow', () => {
  const st = S.ludoNew(2);
  assert.deepStrictEqual(Array.from(st.colors), [0, 2]);
  assert.strictEqual(S.ludoAbs(0, 0), 0);
  assert.strictEqual(S.ludoAbs(2, 0), 26);
  assert.strictEqual(S.ludoAbs(2, 30), 4);
  assert.strictEqual(S.ludoAbs(0, 51), -1, 'home column is off the shared track');
});

test('landing on an opponent captures it and earns a bonus roll', () => {
  const st = S.ludoNew(2);
  st.tokens[0][0] = 2; // red at square 2
  st.tokens[1][0] = 30; // yellow at square (26 + 30) % 52 = 4, not a safe square
  S.ludoApplyRoll(st, 2);
  S.ludoApplyMove(st, 0); // red 2 -> 4
  assert.strictEqual(st.tokens[1][0], -1, 'yellow token sent back to the yard');
  assert.strictEqual(st.turn, 0, 'capturer rolls again');
  assert.strictEqual(st.lastEvent, 'captured');
});

test('no capture on a safe star square', () => {
  const st = S.ludoNew(2);
  st.tokens[0][0] = 5; // red square 5
  st.tokens[1][0] = 34; // yellow square (26+34)%52 = 8, a star
  S.ludoApplyRoll(st, 3);
  S.ludoApplyMove(st, 0); // red 5 -> 8
  assert.strictEqual(st.tokens[1][0], 34, 'yellow is safe');
  assert.strictEqual(st.turn, 1);
});

test('home must be reached with an exact roll', () => {
  const st = S.ludoNew(2);
  st.tokens[0] = [54, 56, 56, 56];
  S.ludoApplyRoll(st, 4);
  assert.strictEqual(st.turn, 1, '54 + 4 overshoots, no legal move');
  st.turn = 0;
  st.phase = 'roll';
  S.ludoApplyRoll(st, 2);
  S.ludoApplyMove(st, 0);
  assert.strictEqual(st.winner, 0);
  assert.strictEqual(st.phase, 'over');
});

test('three sixes in a row lose the turn', () => {
  const st = S.ludoNew(2);
  st.tokens[0][0] = 10;
  S.ludoApplyRoll(st, 6);
  S.ludoApplyMove(st, 0);
  S.ludoApplyRoll(st, 6);
  S.ludoApplyMove(st, 0);
  S.ludoApplyRoll(st, 6);
  assert.strictEqual(st.turn, 1);
  assert.strictEqual(st.lastEvent, 'three_sixes');
  assert.strictEqual(st.tokens[0][0], 22, 'the third six is not played');
});

test('illegal moves are refused', () => {
  const st = S.ludoNew(2);
  S.ludoApplyRoll(st, 6);
  assert.throws(() => S.ludoApplyRoll(st, 4), /not roll phase/);
  st.tokens[0][0] = -1;
  st.dice = 5;
  assert.throws(() => S.ludoApplyMove(st, 0), /illegal/);
});

test('auto-move prefers a capture', () => {
  const st = S.ludoNew(2);
  st.tokens[0] = [10, 40, -1, -1];
  st.tokens[1][0] = 38; // yellow square (26+38)%52 = 12
  S.ludoApplyRoll(st, 2);
  assert.strictEqual(S.ludoAutoMove(st), 0, 'token 0 moves 10 -> 12 and captures');
});

test('10,000 random games always finish with one winner and valid tokens', () => {
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) % 6) + 1;
  for (let g = 0; g < 10000; g++) {
    const players = g % 3 === 0 ? 4 : 2;
    const st = S.ludoNew(players);
    let steps = 0;
    while (st.winner < 0) {
      if (st.phase === 'roll') S.ludoApplyRoll(st, rnd());
      if (st.phase === 'move') {
        const legal = S.ludoLegalMoves(st, st.turn, st.dice);
        S.ludoApplyMove(st, g % 2 ? S.ludoAutoMove(st) : legal[steps % legal.length]);
      }
      for (const toks of st.tokens) for (const t of toks) assert(t >= -1 && t <= 56);
      if (++steps > 20000) throw new Error('game did not end');
    }
  }
});

console.log('Ratings and coins');
test('equal players: winner +20, loser -20 for new accounts', () => {
  const r = S.eloUpdate(1000, 0, 1000, 0, 1);
  assert.strictEqual(r.a, 1020);
  assert.strictEqual(r.b, 980);
});
test('beating a stronger player is worth more', () => {
  const upset = S.eloUpdate(1000, 50, 1400, 50, 1);
  const expected = S.eloUpdate(1400, 50, 1000, 50, 1);
  assert(upset.a - 1000 > expected.a - 1400);
});
test('tiers', () => {
  assert.strictEqual(S.eloTier(1000), 'bronze');
  assert.strictEqual(S.eloTier(1500), 'platinum');
  assert.strictEqual(S.eloTier(2100), 'legend');
});
test('prize is the pot minus 5%', () => {
  assert.strictEqual(S.rxPrize(100, 2), 190);
  assert.strictEqual(S.rxPrize(50, 4), 190);
  assert.strictEqual(S.rxPrize(0, 2), 0);
});

console.log('External-game judging');
function live(extra) {
  return Object.assign(
    { status: 'live', creatorId: 'A', opponentId: 'B', reports: {}, reportDeadline: 1000 },
    extra || {}
  );
}
test('both players agree: resolved by agreement', () => {
  const d = S.challengeEvaluate(live({ reports: { A: { winnerId: 'B' }, B: { winnerId: 'B' } } }), 10);
  assert.strictEqual(d.action, 'resolve');
  assert.strictEqual(d.winnerId, 'B');
  assert.strictEqual(d.by, 'agreement');
});
test('both claim the win: dispute for a referee', () => {
  const d = S.challengeEvaluate(live({ reports: { A: { winnerId: 'A' }, B: { winnerId: 'B' } } }), 10);
  assert.strictEqual(d.action, 'dispute');
});
test('one report before the deadline: wait', () => {
  const d = S.challengeEvaluate(live({ reports: { A: { winnerId: 'A' } } }), 500);
  assert.strictEqual(d.action, 'none');
});
test('one report "I won" after the deadline: a referee looks, nobody is paid for being first', () => {
  assert.strictEqual(S.challengeEvaluate(live({ reports: { B: { winnerId: 'B' } } }), 1001).action, 'dispute');
});
test('one report "I lost" after the deadline: it is believed', () => {
  const d = S.challengeEvaluate(live({ reports: { A: { winnerId: 'B' } } }), 1001);
  assert.strictEqual(d.winnerId, 'B');
  assert.strictEqual(d.action, 'resolve');
  assert.strictEqual(d.by, 'single_report');
});
test('no reports at all for a day after the window: void and refund', () => {
  assert.strictEqual(S.challengeEvaluate(live(), 1001).action, 'none');
  assert.strictEqual(S.challengeEvaluate(live(), 1000 + 24 * 3600 * 1000 + 1).action, 'void');
});
test('false reporter is identified after a referee decision', () => {
  const ch = live({ reports: { A: { winnerId: 'A' }, B: { winnerId: 'B' } } });
  assert.deepStrictEqual(Array.from(S.challengeFalseReporters(ch, 'B')), ['A']);
});

console.log('Domino rules');
const rnd = (seed) => { let x = seed; return (n) => { x = (x * 1103515245 + 12345) % 2147483648; return x % n; }; };
const tilesOf = (st) => st.hands[0].length + st.hands[1].length + st.boneyard.length + (st.first ? 1 : 0) + st.armL.length + st.armR.length;

test('a round deals 7 + 7 with 14 in the boneyard; the highest double starts', () => {
  const st = S.domNew(rnd(7), 1);
  assert.strictEqual(st.hands[0].length, 7); assert.strictEqual(st.hands[1].length, 7); assert.strictEqual(st.boneyard.length, 14);
  let best = -1, seat = -1;
  for (let s = 0; s < 2; s++) for (const t of st.hands[s]) { const v = t[0] === t[1] ? 100 + t[0] : t[0] + t[1]; if (v > best) { best = v; seat = s; } }
  assert.strictEqual(st.turn, seat);
});

test('tiles must match an open end; wrong tile, wrong turn and foreign tiles are refused', () => {
  const st = S.domNew(rnd(3), 1);
  const me = st.turn, t = st.hands[me][0];
  assert.strictEqual(S.domPlay(st, 1 - me, t[0], t[1], 'L'), 'not_your_turn');
  assert.strictEqual(S.domPlay(st, me, t[0], t[1], 'C'), '');
  const e = S.domEnds(st);
  const other = 1 - me;
  const bad = st.hands[other].find((x) => x[0] !== e[0] && x[1] !== e[0] && x[0] !== e[1] && x[1] !== e[1]);
  if (bad) assert.strictEqual(S.domPlay(st, other, bad[0], bad[1], 'L'), 'does_not_fit');
  assert.strictEqual(S.domPlay(st, other, t[0], t[1], 'L'), 'not_in_hand');
});

test('you may draw only with no move, and pass only with an empty boneyard', () => {
  const st = S.domNew(rnd(11), 1);
  const me = st.turn;
  assert.strictEqual(S.domDraw(st, me), 'cannot_draw', 'the starter always has a move');
  assert.strictEqual(S.domPass(st, me), 'cannot_pass');
});

test('1000 full games played by the auto player always finish correctly with all 28 tiles', () => {
  for (let g = 0; g < 1000; g++) {
    const st = S.domNew(rnd(g + 1), g % 2 ? 101 : 1);
    let guard = 0;
    while (st.phase !== 'game_over' && guard++ < 5000) {
      if (st.phase === 'round_over') { S.domNextRound(st, rnd(g * 7 + guard)); continue; }
      assert.strictEqual(S.domAutoStep(st, st.turn), '');
      assert.strictEqual(tilesOf(st), 28);
      const e = S.domEnds(st);
      if (st.armL.length) assert.strictEqual(st.armL[st.armL.length - 1][1], e[0]);
    }
    assert.strictEqual(st.phase, 'game_over');
    assert(st.scores[st.winner] >= st.target);
  }
});

test('a blocked round goes to the lower hand, which scores the other hand', () => {
  const st = S.domNew(rnd(5), 1);
  st.hands = [[[0, 1]], [[5, 5], [6, 6]]]; st.boneyard = []; st.first = [3, 4]; st.armL = []; st.armR = []; st.turn = 0;
  assert.strictEqual(S.domPass(st, 0), ''); assert.strictEqual(S.domPass(st, 1), '');
  assert.strictEqual(st.roundWinner, 0); assert.strictEqual(st.roundPoints, 22); assert.strictEqual(st.phase, 'game_over');
});

test('best of three to 101: the match ends 2-0 or 2-1 and scores restart for each game', () => {
  for (let g = 0; g < 200; g++) {
    const st = S.domNew(rnd(g + 77), 101, 2);
    let guard = 0, games = 1;
    while (st.phase !== 'game_over' && guard++ < 20000) {
      if (st.phase === 'round_over') {
        const ended = st.gameEnded;
        S.domNextRound(st, rnd(g * 13 + guard));
        if (ended) { games++; assert.deepStrictEqual(Array.from(st.scores), [0, 0]); }
        continue;
      }
      S.domAutoStep(st, st.turn);
    }
    assert.strictEqual(st.wins[st.winner], 2);
    assert(st.wins[1 - st.winner] <= 1);
    assert.strictEqual(games, st.wins[0] + st.wins[1]);
    assert(st.scores[st.winner] >= 101);
  }
});

test('a player sees their own hand and only the size of the other', () => {
  const st = S.domNew(rnd(9), 1);
  const v = S.domView(st, 0);
  assert.strictEqual(v.hand.length, 7); assert.strictEqual(v.otherCount, 7); assert.strictEqual(v.otherHand, null);
  assert.strictEqual(JSON.stringify(v).includes(JSON.stringify(st.hands[1])), false);
});

console.log('Tawla rules');
const count = (st, p) => { let n = st.bar[p] + st.off[p]; for (let r = 1; r <= 24; r++) n += S.twOwn(st, p, r); return n; };
const empty = (st) => { for (let i = 0; i < 26; i++) st.board[i] = 0; st.bar = [0, 0]; st.off = [0, 0]; };

test('the board starts 15 + 15 in the standard places', () => {
  const st = S.twNew(rnd(1), 1);
  assert.strictEqual(count(st, 0), 15); assert.strictEqual(count(st, 1), 15);
  assert.strictEqual(S.twOwn(st, 0, 6), 5); assert.strictEqual(S.twOwn(st, 1, 6), 5); assert.strictEqual(S.twOwn(st, 1, 24), 2);
});

test('a checker on the bar must enter first, and cannot land on two of the opponent', () => {
  const st = S.twNew(rnd(2), 1); empty(st);
  st.turn = 0; st.phase = 'move'; st.dice = [3, 5]; st.bar[0] = 1;
  st.board[6] = 3; st.board[22] = -2; // seat 0 enters on 25-3 = 22 (blocked) or 25-5 = 20
  const legal = S.twLegal(st, 0);
  assert(legal.length > 0 && legal.every((m) => m.from === 25 || st.bar[0] === 0));
  assert(!legal.some((m) => m.to === 22), 'blocked point refused');
  assert.strictEqual(S.twMove(st, 0, 25, 22), 'illegal_move');
  assert.strictEqual(S.twMove(st, 0, 25, 20), '');
});

test('a single opposing checker is hit to the bar', () => {
  const st = S.twNew(rnd(3), 1); empty(st);
  st.turn = 0; st.phase = 'move'; st.dice = [2, 6]; st.board[10] = 2; st.board[8] = -1; st.board[1] = -14;
  assert.strictEqual(S.twMove(st, 0, 10, 8), '');
  assert.strictEqual(st.bar[1], 1); assert.strictEqual(st.last.hit, true);
});

test('when only one die can be used it must be the larger', () => {
  const st = S.twNew(rnd(4), 1); empty(st);
  // seat 0 has one checker on 13; 13-2=11 is open but then 11-6=5 is blocked; 13-6=7 open but 7-2=5 blocked
  st.turn = 0; st.phase = 'move'; st.dice = [2, 6]; st.board[13] = 1; st.board[5] = -2; st.board[1] = -13;
  const legal = S.twLegal(st, 0);
  assert.deepStrictEqual(Array.from(legal.map((m) => m.die)), [6]);
});

test('bearing off: exact die, or a higher die from the highest point', () => {
  const st = S.twNew(rnd(5), 1); empty(st);
  st.turn = 0; st.phase = 'move'; st.dice = [6, 1]; st.board[3] = 1; st.board[2] = 1; st.off[0] = 13; st.board[20] = -15;
  const legal = S.twLegal(st, 0);
  assert(legal.some((m) => m.from === 3 && m.to === 0 && m.die === 6), 'the 6 bears off the 3 (nothing higher)');
  assert(!legal.some((m) => m.from === 2 && m.to === 0 && m.die === 6), 'not from 2 while 3 is occupied');
});

test('after the last die the turn waits for "done"; undo takes the whole turn back', () => {
  const st = S.twNew(rnd(12), 1);
  st.turn = 0; st.phase = 'roll';
  S.twRoll(st, 0, (() => { const q = [2, 0]; return () => q.shift(); })()); // dice 3 and 1
  const before = Array.from(st.board);
  const l1 = S.twLegal(st, 0)[0];
  assert.strictEqual(S.twMove(st, 0, l1.from, l1.to), '');
  const l2 = S.twLegal(st, 0)[0];
  assert.strictEqual(S.twMove(st, 0, l2.from, l2.to), '');
  assert.strictEqual(st.phase, 'confirm'); assert.strictEqual(st.turn, 0);
  assert.strictEqual(S.twDone(st, 1), 'not_your_turn');
  assert.strictEqual(S.twUndo(st, 0), '');
  assert.deepStrictEqual(Array.from(st.board), before); assert.strictEqual(st.dice.length, 2); assert.strictEqual(st.phase, 'move');
  S.twMove(st, 0, l1.from, l1.to); const l3 = S.twLegal(st, 0)[0]; S.twMove(st, 0, l3.from, l3.to);
  assert.strictEqual(S.twDone(st, 0), ''); assert.strictEqual(st.turn, 1); assert.strictEqual(st.phase, 'roll');
});

test('a mars counts 2 and ends a best-of-three at once', () => {
  const st = S.twNew(rnd(6), 2); empty(st);
  st.turn = 0; st.phase = 'move'; st.dice = [1, 2]; st.board[1] = 1; st.off[0] = 14; st.board[12] = -15;
  assert.strictEqual(S.twMove(st, 0, 1, 0), '');
  assert.strictEqual(st.roundPoints, 2); assert.strictEqual(st.phase, 'game_over'); assert.strictEqual(st.winner, 0);
});

test('400 full games by the auto player: always 15 checkers each, always a winner', () => {
  for (let g = 0; g < 400; g++) {
    const st = S.twNew(rnd(g + 9), g % 2 ? 2 : 1);
    let guard = 0;
    while (st.phase !== 'game_over' && guard++ < 6000) {
      if (st.phase === 'round_over') { S.twNextGame(st, rnd(g + guard)); continue; }
      assert.strictEqual(S.twAutoStep(st, st.turn, rnd(g * 31 + guard)), '');
      assert.strictEqual(count(st, 0), 15); assert.strictEqual(count(st, 1), 15);
    }
    assert.strictEqual(st.phase, 'game_over');
    assert(st.scores[st.winner] >= st.target);
  }
});

console.log('\nCards (51 and Konkan)');
// card helpers: c('7H') -> an id; suits S H D C = 0..3
const SU = { S: 0, H: 1, D: 2, C: 3 };
const RK = { A: 1, J: 11, Q: 12, K: 13 };
function c(s, deck = 0) {
  if (s === 'JK') return 104 + deck;
  const r = RK[s.slice(0, -1)] || parseInt(s.slice(0, -1), 10);
  return deck * 52 + SU[s.slice(-1)] * 13 + r - 1;
}
const ids = (str) => str.split(' ').map((x) => c(x));
const cardCount = (st) => st.stock.length + st.discard.length + st.hands[0].length + st.hands[1].length + st.melds.reduce((n, m) => n + m.cards.length, 0);

test('melds: sets, runs, aces low and high, one joker', () => {
  assert(S.cdCheck(ids('7H 7S 7D')).kind === 'set');
  assert(!S.cdCheck(ids('7H 7S')), 'two cards are not a meld');
  assert(!S.cdCheck([c('7H'), c('7H', 1), c('7S')]), 'a set needs different suits');
  assert.strictEqual(S.cdCheck(ids('AH 2H 3H')).pts, 6, 'ace low counts 1');
  assert.strictEqual(S.cdCheck(ids('QH KH AH')).pts, 31, 'ace high counts 11');
  assert(!S.cdCheck(ids('KH AH 2H')), 'no wrap round');
  const r = S.cdCheck([c('5S'), c('JK'), c('7S')]);
  assert.strictEqual(r.kind, 'run'); assert.strictEqual(r.cards[1], 104); assert.strictEqual(r.pts, 18);
  assert(!S.cdCheck([c('5S'), c('JK'), c('JK', 1), c('8S')]), 'one joker per meld');
  assert(!S.cdCheck([c('5S'), c('JK'), c('JK', 1)]), 'two natural cards at least');
});

test('51: opening needs 51 points, and the taken discard must be in it', () => {
  const st = S.cdNew(rnd(3), 'c51', 1);
  st.turn = 0; st.phase = 'play'; st.taken = -1;
  st.hands[0] = ids('10H JH QH 4S 4D 4C 9C 2D');
  assert.strictEqual(S.cdOpen(st, 0, [ids('10H JH QH'), ids('4S 4D 4C')]), 'need_51', '30 + 12 = 42');
  st.hands[0] = ids('10H JH QH KH 9S 9D 9C 2D 3S');
  assert.strictEqual(S.cdOpen(st, 0, [ids('10H JH QH KH'), ids('9S 9D 9C')]), '', '40 + 27 = 67');
  assert(st.opened[0]); assert.deepStrictEqual(Array.from(st.hands[0]), ids('2D 3S'));
  assert.strictEqual(S.cdAdd(st, 0, 0, [c('2D')]), 'does_not_fit');
  st.hands[0].push(c('AH'));
  assert.strictEqual(S.cdAdd(st, 0, 0, [c('AH')]), '', 'A after K');
});

test('51: the discard can only be taken to use it at once', () => {
  const st = S.cdNew(rnd(4), 'c51', 1);
  st.turn = 0; st.phase = 'draw';
  st.hands[0] = ids('10H JH 9S 9D 2C 5C 8D 3S 4H 6D JS QD KC 2S');
  st.discard = [c('9C')];
  assert.strictEqual(S.cdTakeDiscard(st, 0), 'need_51', 'a 9 set is 27, not 51');
  st.hands[0] = ids('10H JH KH KS 9S 9D 2C 5C 8D 3S 4H 6D 2S 7C');
  st.discard = [c('QH')];
  // 10H JH QH KH = 40 + 9S 9D? no third 9: 40 only -> still not 51
  assert.strictEqual(S.cdTakeDiscard(st, 0), 'need_51');
  st.hands[0] = ids('10H JH KH KS KD 9S 9D 2C 5C 8D 3S 4H 6D 2S');
  assert.strictEqual(S.cdTakeDiscard(st, 0), '', 'QH makes 10-J-Q-K hearts (40) + K K K? no: KH used; uses 10H JH QH + KH KS KD = 31+30');
  assert.strictEqual(S.cdDiscard(st, 0, c('2C')), 'must_use_taken');
});

test('51: a joker on the table is swapped for its real card', () => {
  const st = S.cdNew(rnd(5), 'c51', 1);
  st.turn = 0; st.phase = 'play'; st.opened[0] = true; st.taken = -1;
  st.melds = [{ owner: 1, kind: 'run', cards: [c('5S'), 104, c('7S')], reps: [5, 6, 7] }];
  st.hands[0] = ids('6S 2D');
  assert.strictEqual(S.cdSwap(st, 0, 0, c('2D')), 'does_not_fit');
  assert.strictEqual(S.cdSwap(st, 0, 0, c('6S')), '');
  assert(st.hands[0].indexOf(104) >= 0, 'the joker came to the hand');
});

test('scoring: penalty in hand, 100 unopened, double for a whole hand in one turn, 101 ends the game', () => {
  const st = S.cdNew(rnd(6), 'c51', 2);
  st.turn = 0; st.phase = 'play'; st.taken = -1; st.turnNo = 7;
  st.hands[0] = ids('10H JH QH KH 9S 9D 9C 2D');
  st.hands[1] = ids('KS 5D');
  assert.strictEqual(S.cdOpen(st, 0, [ids('10H JH QH KH'), ids('9S 9D 9C')]), '');
  assert.strictEqual(S.cdDiscard(st, 0, c('2D')), '');
  assert.strictEqual(st.roundWinner, 0); assert.strictEqual(st.roundPts[1], 200, 'never opened: 100, x2 for one turn');
  assert.strictEqual(st.phase, 'game_over', 'over 101: game to seat 0, best of 3 goes on');
  assert.strictEqual(st.wins[0], 1);
  S.cdNextRound(st, rnd(7));
  assert.deepStrictEqual(Array.from(st.scores), [0, 0]); assert.strictEqual(st.gameNo, 2);
  assert.strictEqual(cardCount(st), 108);
});

test('Konkan: declare only when every card but the discard forms melds', () => {
  const st = S.cdNew(rnd(8), 'kon', 1);
  st.turn = 1; st.phase = 'play';
  st.hands[1] = ids('2H 3H 4H 5H 7S 7D 7C JC QC KC 9D 9S 9H 4S AD');
  st.hands[0] = ids('KS 5D 6C');
  assert.strictEqual(S.cdDeclare(st, 1, c('4S')), 'not_complete', 'AD left over');
  st.hands[1] = ids('2H 3H 4H 5H 7S 7D 7C JC QC KC 9D 9S 9H AD 4S');
  st.hands[1][13] = 104; // a joker for the ace
  st.hands[1].push(c('8D'));
  st.hands[1].splice(14, 1);
  assert.strictEqual(S.cdDeclare(st, 1, c('8D')), '', 'the joker extends a meld');
  assert.strictEqual(st.roundWinner, 1);
  assert.strictEqual(st.roundPts[0], 21, 'K 10 + 5 + 6 left');
});

test('80 full matches between computer players: cards are never lost, always a winner', () => {
  for (let g = 0; g < 80; g++) {
    const variant = g % 2 ? 'kon' : 'c51';
    const st = S.cdNew(rnd(g + 11), variant, g % 3 ? 1 : 2);
    let guard = 0;
    while (st.phase !== 'match_over' && guard++ < 20000) {
      if (st.phase === 'round_over' || st.phase === 'game_over') { S.cdNextRound(st, rnd(g + guard)); continue; }
      const before = st.moves;
      S.cdBotStep(st, st.turn, rnd(g * 7 + guard), 1 + (guard % 3));
      assert(st.moves > before, 'the computer always does something (' + variant + ' ' + st.phase + ')');
      assert.strictEqual(cardCount(st), 108);
      for (const m of st.melds) assert(S.cdCheck(m.cards), 'every meld on the table is valid');
    }
    assert.strictEqual(st.phase, 'match_over', variant + ' match ' + g + ' did not finish');
    assert(st.wins[st.winner] >= st.need);
  }
});

console.log('Football predictions');
const MARKETS = ['1x2','dc','dnb','btts','btts_1x2','dc_btts','total','hcp','total1','total2','first','htft','h1_1x2','h2_1x2','h1_total','h2_total','more_half','t1_halves','t2_halves','goal_both_halves','t1_any_half','t2_any_half','draw_any_half','ehcp','ahcp','atotal','atotal1','atotal2','res_total1','res_total2','margin','exact_goals','odd_even','race','clean1','clean2','nil','score','h1_score'];
const picksOf = (m) => m === 'first' ? ['Home', 'No goal', 'Away'] : m === 'race' ? ['Home to 2', 'Neither to 2', 'Away to 2', 'Home to 3', 'Neither to 3', 'Away to 3'] : S.omPicks(m).map((p) => p.k);
const page = (score, goals, detail = 'FT') => ({ st: 'post', detail, score, ev: goals.map(([s, min, t]) => ({ s, min, t: t || 'goal' })) });

test('the app and the server write the same price for every outcome', () => {
  const std = { groups: [{ rows: [{ id: '363', p: 16, gf: 28, ga: 14 }, { id: '362', p: 16, gf: 20, ga: 25 }, { id: '500', p: 10, gd: '+6', pts: 20 }] }] };
  const cases = [['401', '10000363', '10000362', std], ['402', '10000500', '10000363', std], ['403', '1', '2', null], ['401878733', '', '', null]];
  const out = cases.map(([id, h, a, st]) => {
    const [lh, la] = S.omStrength(id, h, a, st);
    const prices = {};
    for (const m of MARKETS) { prices[m] = {}; for (const k of picksOf(m)) { const v = S.omPrice(S.omChance(m, k, lh, la)); if (v) prices[m][k] = v; } }
    return { id, h, a, std: st, lh, la, prices };
  });
  const file = path.join(__dirname, '..', '..', '..', 'app', 'test', 'odds_fixture.json');
  const text = JSON.stringify(out);
  if (process.env.WRITE_FIXTURE) fs.writeFileSync(file, text);
  assert.strictEqual(text, fs.readFileSync(file, 'utf8'), 'prices changed: run WRITE_FIXTURE=1 npm test, and check the app still agrees');
});
test('results are judged from the match page', () => {
  const r = S.omResult(page([1, 2], [['a', "29'"], ['a', "45'+2'"], ['h', "76'", 'pen']]));
  const j = (m, k) => S.omJudge(m, k, r);
  assert.deepStrictEqual(['1x2/Away', '1x2/Home', 'total/Over 2.5', 'btts/Yes', 'score/1 - 2', 'h1_score/0 - 2', 'htft/2 / 2', 'h2_1x2/Home', 'first/Away', 'first/No goal', 'race/Away to 2', 'race/Neither to 3', 'race/Home to 2', 'dnb/Away', 'atotal/Over 3', 'ahcp/1 (+1)', 'hcp/1 (+1.5)', 'more_half/1st half', 'dc/X2']
    .map((x) => { const i = x.indexOf('/'); return j(x.slice(0, i), x.slice(i + 1)); }),
    ['won', 'lost', 'won', 'won', 'won', 'won', 'won', 'won', 'won', 'lost', 'won', 'won', 'lost', 'won', 'back', 'back', 'won', 'won', 'won']);
  // a draw gives "draw no bet" back; goals the feed did not list only spoil markets that need them
  assert.strictEqual(S.omJudge('dnb', 'Home', S.omResult(page([0, 0], []))), 'back');
  const gap = S.omResult(page([2, 0], [['h', "10'"]]));
  assert.strictEqual(S.omJudge('1x2', 'Home', gap), 'won');
  assert.strictEqual(S.omJudge('h1_total', 'Over 0.5', gap), 'back');
  // extra time does not count
  const et = S.omResult(page([2, 1], [['h', "10'"], ['a', "80'"], ['h', "105'"]], 'AET'));
  assert.strictEqual(S.omJudge('1x2', 'Draw', et), 'won');
  assert.strictEqual(S.omJudge('1x2', 'Home', S.omResult(page([0, 0], [], 'Postponed'))), 'back');
  assert.strictEqual(S.omResult({ st: 'in', score: [1, 0] }), null);
});
test('every outcome of a market can win, and exactly one does where they cover everything', () => {
  for (const m of ['1x2', 'htft', 'h1_1x2', 'more_half', 'exact_goals', 'odd_even', 'btts_1x2', 'first'])
    for (const [h, a, g] of [[0, 0, []], [1, 0, [['h', "3'"]]], [2, 3, [['a', "1'"], ['h', "44'"], ['h', "50'"], ['a', "60'"], ['a', "90'+1'"]]]]) {
      const r = S.omResult(page([h, a], g));
      assert.strictEqual(picksOf(m).filter((k) => S.omJudge(m, k, r) === 'won').length, 1, m + ' ' + h + '-' + a);
    }
});

test('real prices: read, matched by name and time, and the model fits them', () => {
  const ev = (home_team, away_team, t, h, d, a, point, o, u) => ({ home_team, away_team, commence_time: t, bookmakers: [{ key: 'pinnacle', markets: [] }, { key: 'onexbet', markets: [
    { key: 'h2h', outcomes: [{ name: home_team, price: h }, { name: away_team, price: a }, { name: 'Draw', price: d }] },
    { key: 'totals', outcomes: [{ name: 'Over', price: o, point }, { name: 'Under', price: u, point }] }] }] });
  const list = S.roRead([ev('Hull City', 'Liverpool', 1000, 5.96, 4.725, 1.572, 2.5, 1.7, 2.2), ev('Manchester United', 'Nottingham Forest', 1000, 1.9, 3.7, 4, 2.75, 1.95, 1.93), ev('Newcastle United', 'Manchester City', 1000, 3.94, 4.155, 1.919, 3, 1.9, 1.98), { home_team: 'x', away_team: 'y', commence_time: 1, bookmakers: [] }]);
  assert.strictEqual(list.length, 3);
  const m = (h, a, ts = 1200) => ({ ts, h: { n: 'ع', e: h }, a: { n: 'ع', e: a } });
  assert.strictEqual(S.roFind(list, m('Hull City', 'Liverpool')), list[0]);
  assert.strictEqual(S.roFind(list, m('Newcastle United', 'Manchester City')), list[2]);
  assert.strictEqual(S.roFind(list, m('Manchester United', 'Nottingham Forest')), list[1]);
  assert.strictEqual(S.roFind(list, m('Hull City', 'Liverpool', 90000)), null, 'another day is another match');
  assert.strictEqual(S.roFind(list, m('Hull City', 'Everton')), null);
  assert(S.roSame('Brighton and Hove Albion', 'Brighton & Hove Albion') === 1 && S.roSame('AFC Bournemouth', 'Bournemouth') === 1 && S.roSame('Atlético Madrid', 'Atletico Madrid') === 1);
  assert.strictEqual(list[0].x['1x2'].Away, 1.572);
  assert.strictEqual(list[0].x.total['Over 2.5'], 1.7);
  assert.strictEqual(list[1].x.total, undefined);
  for (const [r, away] of [[list[0], 0.627], [list[2], 0.513]]) assert(Math.abs(S.omChance('1x2', 'Away', r.s[0], r.s[1]) - away) < 0.02, String(r.s));
  // the credits last until the end of the month
  const t = Date.UTC(2026, 11, 22);
  assert(S.roEvery(500, 1, t) >= 3600 && S.roEvery(5000000, 8, t) === 60 && S.roEvery(0, 1, t) === 21600);
});

test('a password reset code is never in the reply of a real server', () => {
  const ask = (env, email = 'a@b.com') => {
    let mailed = 0, kept = 0;
    const nk = { sqlQuery: (q, [e]) => (e === 'a@b.com' ? [{ id: 'u1' }] : []), storageRead: () => [], storageWrite: () => { kept++; }, uuidv4: () => '6f1c2b1e-8b1d-4c6e-9a51-3f2d7c8b9a10', sha256Hash: (x) => 'h', httpRequest: () => { mailed++; return { code: 200, body: '{}' }; } };
    const log = { warn() {}, info() {}, error() {} };
    let said = '';
    try { S.axBeforeEmail({ env }, log, nk, { account: { email, password: 'x', vars: { reset: 'request' } } }); } catch (e) { said = String(e.message || e); }
    return { said, mailed, kept };
  };
  for (const dev of ['0', '1']) {
    const off = ask({ RIVALX_DEV: dev });
    assert(/could not send the email/.test(off.said) && !/\d{6}/.test(off.said) && off.kept === 0, off.said);
    const on = ask({ RIVALX_DEV: dev, RESEND_API_KEY: 'k' });
    assert(on.said === 'reset_code_sent' && on.mailed === 1, on.said);
    assert.strictEqual(ask({ RIVALX_DEV: dev, RESEND_API_KEY: 'k' }, 'no@b.com').said, 'reset_code_sent');
  }
});

console.log('Budget and caps');
const costOf = (book, judge) => Object.entries(book).reduce((t, [k, b]) => { const [m, p] = k.split('|'); const o = judge(m, p); return t + (o === 'won' ? b.p - b.s : o === 'lost' ? -b.s : 0); }, 0);
test('a call is judged by its market, and nobody can call what the race does not have', () => {
  const race = { id: 'r', st: 'open', ts: 0, order: [], runners: Array.from({ length: 4 }, (_, i) => ({ n: i + 1, h: 'h' + (i + 1), j: '', p: 0 })) };
  const read = (kind, q) => S.clChoice(race, kind, q);
  assert.strictEqual(read('win', { horse: 2 }).h, 'h2');
  assert.strictEqual(read('top2', { horse: 2 }).n, 2);
  for (const [k, q] of [['top3', { horse: 2 }], ['race_win', { pick: '1' }], ['race_trio', { pick: '1-2-3' }], ['constructor', { horse: 1 }], ['toString', { pick: '1-2' }], ['race_exacta', { pick: '1-9' }], ['', { horse: 1 }]]) assert.strictEqual(read(k, q), null, k);
  assert.strictEqual(read('race_quinella', { pick: '3-1' }).pick, '1-3');
  assert.strictEqual(read('race_duel', { pick: '3-1' }).h, 'h3 > h1');
  assert.strictEqual(S.clRuns(race, { n: 0, pick: 'odd' }), true);
  race.runners[0].out = true;
  assert.strictEqual(S.clRuns(race, { n: 3, pick: '3-1' }), false);
  assert.strictEqual(read('win', { horse: 1 }), null);
});
test('no football result ever costs more than the reserve', () => {
  let seed = 11;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const all = [];
  const ids = [...new Set(code.match(/case '[a-z0-9_]+'|id === '[a-z0-9_]+'/g).map((x) => x.split("'")[1]).concat(['1x2', 'total', 'btts', 'dnb', 'htft'], Array.from(S.OM_HALVES)))];
  for (const id of ids) for (const p of S.omPicks(id)) all.push([id, p.k]);
  assert(all.length > 40, 'markets found: ' + all.length);
  for (const p of ['Home', 'Away', 'No goal']) all.push(['first', p]);
  for (const k of [2, 3]) for (const p of ['Home', 'Away', 'Neither']) all.push(['race', `${p} to ${k}`]);
  assert.strictEqual(S.lmWorstMatch({ '1x2|Home': { s: 100, p: 200 }, '1x2|Away': { s: 50, p: 150 } }), 50);
  for (let round = 0; round < 60; round++) {
    const book = {};
    for (let i = 0; i < 1 + rnd(14); i++) { const [m, p] = all[rnd(all.length)], s = 10 + rnd(500); book[m + '|' + p] = { s, p: Math.floor(s * (1.1 + rnd(100) / 10)) }; }
    const hold = S.lmWorstMatch(book);
    for (let g = 0; g < 200; g++) {
      const goals = Array.from({ length: rnd(7) }, () => ({ side: rnd(2) ? 'h' : 'a', min: 1 + rnd(90) })).sort((a, b) => a.min - b.min);
      const r = { h: goals.filter((x) => x.side === 'h').length, a: goals.filter((x) => x.side === 'a').length, goals: rnd(6) ? goals : null };
      const c = costOf(book, (m, p) => S.omJudge(m, p, r));
      assert(c <= hold, JSON.stringify({ r, c, hold, book }));
    }
  }
});

console.log('Coupons');
const leg = (price, st, x) => ({ match: '1', ts: 0, market: '1x2', pick: 'Home', price, st, ...x });
test('a coupon multiplies its prices, one wrong choice loses it, an unplayed match leaves it', () => {
  assert.strictEqual(S.cpPrice([leg(3.47), leg(1.173), leg(1.246)]), 5.071);
  assert.strictEqual(S.cpPays(500, 5.071), 2535);
  assert.strictEqual(S.cpJudge([leg(2, 'won'), leg(3)], 100).out, '');
  assert.strictEqual(S.cpJudge([leg(2), leg(3, 'lost')], 100).out, 'lost');
  const j = S.cpJudge([leg(2, 'won'), leg(3, 'back'), leg(1.5, 'won')], 100);
  assert.deepStrictEqual([j.out, j.price, j.pays], ['won', 3, 300]);
  const b = S.cpJudge([leg(2, 'back'), leg(3, 'back')], 100);
  assert.deepStrictEqual([b.out, b.pays], ['back', 100]);
});
test('a coupon takes one choice a match, ten at the most', () => {
  const l = (n) => ({ match: String(n), market: '1x2', pick: 'Home', price: 2 });
  const no = (legs) => { let bad = false; try { S.cpRead({ legs }); } catch (e) { bad = true; } assert(bad, JSON.stringify(legs)); };
  assert.strictEqual(S.cpRead({ legs: [l(1), l(2)] }).length, 2);
  for (const legs of [undefined, 'x', 5, {}, [], [l(1), l(1)], [l(1), { ...l(1), market: 'dc' }], [l('a')], [null], Array.from({ length: 11 }, (_, i) => l(i + 1))]) no(legs);
});
test('what a coupon weighs on its matches goes away with it', () => {
  const st = { held: {}, net: 0, cw: 0, cn: 0, cp: 0, on: {} };
  const legs = [leg(2, undefined, { match: '1' }), leg(3, undefined, { match: '2' })];
  S.cpWeigh(st, legs, 500, 1); S.cpWeigh(st, legs, 200, 1);
  assert.deepStrictEqual([st.on['1'].w, st.on['2'].k['1x2|Home']], [700, 700]);
  S.cpWeigh(st, legs, 500, -1); S.cpWeigh(st, legs, 200, -1);
  assert.strictEqual(Object.keys(st.on).length, 0);
});
test('a price goes down only where many went, never up, and never under 1.01', () => {
  assert.strictEqual(S.lmShade(2.22, 0, 1000), 2.22);
  assert.strictEqual(S.lmShade(2.22, 300, 1000), 2.22);
  assert.strictEqual(S.lmShade(2.22, 5000, 0), 2.22);
  let last = 2.22;
  for (let w = 300; w <= 1500; w += 50) { const v = S.lmShade(2.22, w, 1000); assert(v <= last && v >= 1.99); last = v; }
  assert.strictEqual(last, 1.998);
  assert.strictEqual(S.lmShade(1.05, 1000, 1000), 1.01);
});
test('every price is under the bookmaker, by the cut the owner chose', () => {
  assert.strictEqual(S.lmCut(2.17, 3), 2.1);
  assert.deepStrictEqual([2.18, 3.65, 3.54, 1.86].map((v) => S.lmCut(v, 3)), [2.11, 3.54, 3.43, 1.8]);
  assert.strictEqual(S.lmCut(2.17, 0), 2.17);
  assert.strictEqual(S.lmCut(1.01, 3), 0);
  for (const cut of [0.1, 1, 3, 7.5, 15]) for (let c = 1015; c <= 60000; c += 7) {
    const v = S.lmCut(c / 1000, cut);
    assert(v < c / 1000 && v >= 1.01 && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, c + ' ' + cut + ' ' + v);
  }
});
test('pressing prices cannot use up a small plan in one day', () => {
  const day = Math.floor(Date.now() / 86400000);
  assert.strictEqual(S.roMayPress({ left: 20000, day, start: 20000 }), true);
  assert.strictEqual(S.roMayPress({ left: 1, day, start: 500 }), false);
  assert.strictEqual(S.roMayPress({ left: 498, day, start: 500 }), true);
  let left = 500; while (S.roMayPress({ left, day, start: 500 })) left -= 2;
  const d = new Date(), days = Math.ceil((Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - d) / 86400000);
  assert(left >= 0 && (days < 4 || left >= 500 - 1500 / days - 2), String(left));
});

test('the requests of the race service last the month', () => {
  const free = S.psEvery(500), paid = S.psEvery(30000);
  assert(36000 / free.card + 36000 / free.results <= 500 / 31 + 0.1);
  assert(paid.card === 65 && paid.results >= 300);
  assert.strictEqual(S.psParis(Date.UTC(2026, 11, 26, 11, 5)), '12:05');
  assert.strictEqual(S.psParis(Date.UTC(2026, 6, 1, 11, 5)), '13:05');
  assert.strictEqual(S.psId('18092026-R3-C8'), 'fr-20260918-r3c8');
  assert.strictEqual(S.psId('18092026-R3'), '');
});

test('amounts in messages are written without the browser-only number format', () => {
  assert.deepStrictEqual([0, 999, 1000, 25000, 1234567, -4500, 2.5, null].map(S.rxNum), ['0', '999', '1,000', '25,000', '1,234,567', '-4,500', '2.5', '0']);
  const t = S.pushText('coins', { amount: 25000, from: 'x' });
  assert(t.body.includes('25,000'));
  assert(!/toLocaleString/.test(S.pushText.toString() + S.arText.toString()));
});

console.log('Names');
test('Arabic and English names; nothing hidden, nobody passes for the platform', () => {
  assert.strictEqual(S.acName('  حيدر   البصري '), 'حيدر_البصري');
  assert.strictEqual(S.acName('حَيـــدَر٧٧'), 'حيدر77');
  assert.strictEqual(S.acName('Ali_Star.9'), 'Ali_Star.9');
  for (const bad of ['اب', 'a'.repeat(21), 'علي🔥', '<b>x</b>', "a'--", 'RivalX_1', 'الإدارة', 'الدعم الفني', 'لاعب المنصة', 'ad\u200Bmin', '']) assert.throws(() => S.acName(bad), bad);
});

console.log("The platform's players");
test('they think harder only where no dinar is at stake', () => {
  const nk = { storageRead: () => [], localcacheGet: () => null, localcachePut: () => {} };
  const was = S.botConfig;
  for (const level of [1, 2, 3]) {
    S.botConfig = () => ({ level });
    assert.strictEqual(S.botLevel(nk, 1000), level);
    assert.strictEqual(S.botLevel(nk, 0), level === 3 ? 4 : level);
  }
  S.botConfig = was;
});
test('the strong ones play by the rules, and domino memory never goes past what was shown', () => {
  const R = (n) => Math.floor(Math.random() * n);
  let won = 0;
  for (let g = 0; g < 30; g++) {
    const st = S.twNew(R, 1), plan = [{ moves: [] }, { moves: [] }];
    for (let k = 0; st.phase !== 'game_over' && k < 5000; k++) assert(S.twBotAct(st, st.turn, plan[st.turn], st.turn === g % 2 ? 4 : 1, R));
    assert.strictEqual(st.phase, 'game_over');
    won += st.winner === g % 2 ? 1 : 0;
  }
  assert(won >= 18, 'strong tawla won ' + won + ' of 30');
  for (let g = 0; g < 60; g++) {
    const st = S.domNew(R, 30), mem = S.dbNew(), me = g % 2;
    for (let k = 0; st.phase !== 'game_over' && k < 5000; k++) {
      S.dbWatch(mem, st);
      if (st.phase === 'round_over') { S.domNextRound(st, R); continue; }
      const no = mem.no[1 - me] || [];
      for (const t of st.hands[1 - me]) assert(!no[t[0]] && !no[t[1]], 'thought a tile impossible that was there');
      assert(S.domBotAct(st, st.turn, st.turn === me ? 4 : 3, R, mem));
    }
    assert.strictEqual(st.phase, 'game_over');
  }
});

console.log('\n' + passed + ' tests passed');
