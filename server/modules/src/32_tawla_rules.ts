// Tawla (backgammon), 2 players, no doubling cube. Pure rules shared in spirit with the app
// (app/lib/tawla/engine.dart). Points are counted from the mover's side: 24 -> 1, home 1-6,
// 25 = the bar, 0 = borne off. The board is stored once, absolute from seat 0:
// board[i] > 0 = seat 0 checkers on point i, < 0 = seat 1 checkers (seat 1 sees i as 25 - i).
//
// A turn: roll two dice (a double gives four moves). The player must use as many dice as
// possible, and if only one die can be used, the larger one. Checkers on the bar enter first.
// A single opposing checker (a blot) is hit to the bar. Once all 15 are home they bear off.
// A win counts 1, a "mars" (the loser bore off none) 2, a double mars (also a loser checker
// on the bar or in the winner's home) 3. The match ends at the target (1 = one game, 2 = best
// of three where a mars ends it at once).

interface TawlaMove {
  from: number;
  to: number;
  die: number;
}

interface TawlaState {
  board: number[]; // 26 entries, 1..24 used
  bar: number[];
  off: number[];
  turn: number;
  phase: string; // roll | move | round_over | game_over
  dice: number[]; // dice still to play this turn
  rolled: number[]; // the two dice as rolled
  scores: number[];
  target: number;
  gameNo: number;
  roundWinner: number;
  roundPoints: number;
  winner: number;
  last: { seat: number; kind: string; from: number; to: number; hit: boolean; dice: number[] } | null;
  moves: number;
  turnMoves: TawlaMove[];
  turnStart: { board: number[]; bar: number[]; off: number[]; dice: number[] } | null; // for undo
}

function twAbs(p: number, r: number): number {
  return p === 0 ? r : 25 - r;
}

function twOwn(st: TawlaState, p: number, r: number): number {
  var v = st.board[twAbs(p, r)];
  return p === 0 ? Math.max(v, 0) : Math.max(-v, 0);
}

function twOpp(st: TawlaState, p: number, r: number): number {
  var v = st.board[twAbs(p, r)];
  return p === 0 ? Math.max(-v, 0) : Math.max(v, 0);
}

function twNewBoard(): number[] {
  var b: number[] = [];
  for (var i = 0; i < 26; i++) b.push(0);
  // seat 0: 24:2 13:5 8:3 6:5 ; seat 1 mirrored
  b[24] = 2;
  b[13] = 5;
  b[8] = 3;
  b[6] = 5;
  b[1] = -2;
  b[12] = -5;
  b[17] = -3;
  b[19] = -5;
  return b;
}

function twNew(rand: (n: number) => number, target: number): TawlaState {
  var st: TawlaState = {
    board: twNewBoard(),
    bar: [0, 0],
    off: [0, 0],
    turn: rand(2),
    phase: 'roll',
    dice: [],
    rolled: [],
    scores: [0, 0],
    target: target > 0 ? target : 1,
    gameNo: 1,
    roundWinner: -1,
    roundPoints: 0,
    winner: -1,
    last: null,
    moves: 0,
    turnMoves: [],
    turnStart: null,
  };
  return st;
}

function twClone(st: TawlaState): TawlaState {
  return {
    board: st.board.slice(),
    bar: st.bar.slice(),
    off: st.off.slice(),
    turn: st.turn,
    phase: st.phase,
    dice: st.dice.slice(),
    rolled: st.rolled.slice(),
    scores: st.scores.slice(),
    target: st.target,
    gameNo: st.gameNo,
    roundWinner: st.roundWinner,
    roundPoints: st.roundPoints,
    winner: st.winner,
    last: st.last,
    moves: st.moves,
    turnMoves: st.turnMoves.slice(),
    turnStart: st.turnStart,
  };
}

function twAllHome(st: TawlaState, p: number): boolean {
  if (st.bar[p] > 0) return false;
  for (var r = 7; r <= 24; r++) if (twOwn(st, p, r) > 0) return false;
  return true;
}

// Moves with one die, ignoring the "use all dice" rule.
function twSteps(st: TawlaState, p: number, d: number): TawlaMove[] {
  var out: TawlaMove[] = [];
  if (st.bar[p] > 0) {
    var e = 25 - d;
    if (twOpp(st, p, e) < 2) out.push({ from: 25, to: e, die: d });
    return out;
  }
  var home = twAllHome(st, p);
  for (var r = 24; r >= 1; r--) {
    if (twOwn(st, p, r) === 0) continue;
    var t = r - d;
    if (t >= 1) {
      if (twOpp(st, p, t) < 2) out.push({ from: r, to: t, die: d });
    } else if (home) {
      var higher = false;
      for (var h = r + 1; h <= 6; h++) if (twOwn(st, p, h) > 0) higher = true;
      if (t === 0 || !higher) out.push({ from: r, to: 0, die: d });
    }
  }
  return out;
}

// Applies one move (no checks). Returns true when it hit a blot.
function twApply(st: TawlaState, p: number, m: TawlaMove): boolean {
  var sign = p === 0 ? 1 : -1;
  if (m.from === 25) st.bar[p]--;
  else st.board[twAbs(p, m.from)] -= sign;
  var hit = false;
  if (m.to <= 0) {
    st.off[p]++;
  } else {
    var a = twAbs(p, m.to);
    if (twOpp(st, p, m.to) === 1) {
      st.board[a] = 0;
      st.bar[1 - p]++;
      hit = true;
    }
    st.board[a] += sign;
  }
  var i = rxIndexOf(st.dice, m.die);
  if (i !== -1) st.dice.splice(i, 1);
  return hit;
}

function twKey(st: TawlaState): string {
  return st.board.join(',') + '|' + st.bar.join(',') + '|' + st.off.join(',') + '|' + st.dice.slice().sort().join('');
}

// Most dice that can still be used from here.
function twDepth(st: TawlaState, p: number, memo: { [k: string]: number }): number {
  if (st.dice.length === 0 || st.off[p] === 15) return 0;
  var k = twKey(st);
  if (memo[k] !== undefined) return memo[k];
  var best = 0;
  var tried: number[] = [];
  for (var i = 0; i < st.dice.length; i++) {
    var d = st.dice[i];
    if (rxIndexOf(tried, d) !== -1) continue;
    tried.push(d);
    var steps = twSteps(st, p, d);
    for (var j = 0; j < steps.length; j++) {
      var n = twClone(st);
      twApply(n, p, steps[j]);
      var v = 1 + twDepth(n, p, memo);
      if (v > best) best = v;
      if (best === st.dice.length) break;
    }
    if (best === st.dice.length) break;
  }
  memo[k] = best;
  return best;
}

// The moves the player may make now (each keeps the most dice playable).
function twLegal(st: TawlaState, p: number): TawlaMove[] {
  if (st.phase !== 'move' || st.turn !== p || st.dice.length === 0) return [];
  var memo: { [k: string]: number } = {};
  var cands: { m: TawlaMove; depth: number }[] = [];
  var best = 0;
  var tried: number[] = [];
  for (var i = 0; i < st.dice.length; i++) {
    var d = st.dice[i];
    if (rxIndexOf(tried, d) !== -1) continue;
    tried.push(d);
    var steps = twSteps(st, p, d);
    for (var j = 0; j < steps.length; j++) {
      var n = twClone(st);
      twApply(n, p, steps[j]);
      var depth = 1 + twDepth(n, p, memo);
      cands.push({ m: steps[j], depth: depth });
      if (depth > best) best = depth;
    }
  }
  var out: TawlaMove[] = [];
  for (var c = 0; c < cands.length; c++) if (cands[c].depth === best) out.push(cands[c].m);
  // only one die can be used (two different dice): it must be the larger if possible
  if (best === 1 && st.dice.length === 2 && st.dice[0] !== st.dice[1]) {
    var big = Math.max(st.dice[0], st.dice[1]);
    var withBig: TawlaMove[] = [];
    for (var b = 0; b < out.length; b++) if (out[b].die === big) withBig.push(out[b]);
    if (withBig.length) out = withBig;
  }
  return out;
}

function twRoll(st: TawlaState, p: number, rand: (n: number) => number): string {
  if (st.phase !== 'roll') return 'not_roll_time';
  if (st.turn !== p) return 'not_your_turn';
  var a = rand(6) + 1;
  var b = rand(6) + 1;
  st.rolled = [a, b];
  st.dice = a === b ? [a, a, a, a] : [a, b];
  st.phase = 'move';
  st.turnMoves = [];
  st.turnStart = { board: st.board.slice(), bar: st.bar.slice(), off: st.off.slice(), dice: st.dice.slice() };
  st.moves++;
  st.last = { seat: p, kind: 'roll', from: 0, to: 0, hit: false, dice: [a, b] };
  if (twLegal(st, p).length === 0) {
    st.last = { seat: p, kind: 'blocked', from: 0, to: 0, hit: false, dice: [a, b] };
    twEndTurn(st);
  }
  return '';
}

function twMove(st: TawlaState, p: number, from: number, to: number): string {
  if (st.phase !== 'move') return 'not_move_time';
  if (st.turn !== p) return 'not_your_turn';
  var legal = twLegal(st, p);
  var pick: TawlaMove | null = null;
  for (var i = 0; i < legal.length; i++) {
    if (legal[i].from === from && legal[i].to === to) {
      // prefer the exact die when several fit (bearing off)
      if (!pick || legal[i].die < pick.die) pick = legal[i];
    }
  }
  if (!pick) return 'illegal_move';
  var hit = twApply(st, p, pick);
  st.turnMoves.push(pick);
  st.moves++;
  st.last = { seat: p, kind: 'move', from: from, to: to, hit: hit, dice: st.rolled };
  if (st.off[p] === 15) {
    twEndGame(st, p);
    return '';
  }
  // every die used (or no more moves): the player confirms with "done" or takes it back
  if (st.dice.length === 0 || twLegal(st, p).length === 0) st.phase = 'confirm';
  return '';
}

// Ends the turn after the last move.
function twDone(st: TawlaState, p: number): string {
  if (st.turn !== p) return 'not_your_turn';
  if (st.phase !== 'confirm') return 'not_done_yet';
  st.moves++;
  twEndTurn(st);
  return '';
}

// Takes back every move of this turn (before "done").
function twUndo(st: TawlaState, p: number): string {
  if (st.turn !== p) return 'not_your_turn';
  if ((st.phase !== 'move' && st.phase !== 'confirm') || !st.turnStart || !st.turnMoves.length) return 'nothing_to_undo';
  st.board = st.turnStart.board.slice();
  st.bar = st.turnStart.bar.slice();
  st.off = st.turnStart.off.slice();
  st.dice = st.turnStart.dice.slice();
  st.turnMoves = [];
  st.phase = 'move';
  st.moves++;
  st.last = { seat: p, kind: 'undo', from: 0, to: 0, hit: false, dice: st.rolled };
  return '';
}

function twEndTurn(st: TawlaState): void {
  st.turn = 1 - st.turn;
  st.phase = 'roll';
  st.dice = [];
  st.turnMoves = [];
  st.turnStart = null;
}

function twEndGame(st: TawlaState, w: number): void {
  var l = 1 - w;
  var pts = 1;
  if (st.off[l] === 0) {
    pts = 2;
    var inHome = st.bar[l] > 0;
    for (var r = 19; r <= 24; r++) if (twOwn(st, l, r) > 0) inHome = true; // loser's 19-24 = winner's home
    if (inHome) pts = 3;
  }
  st.roundWinner = w;
  st.roundPoints = pts;
  st.scores[w] += pts;
  st.dice = [];
  if (st.scores[w] >= st.target) {
    st.phase = 'game_over';
    st.winner = w;
  } else st.phase = 'round_over';
}

function twNextGame(st: TawlaState, rand: (n: number) => number): void {
  if (st.phase !== 'round_over') return;
  st.board = twNewBoard();
  st.bar = [0, 0];
  st.off = [0, 0];
  st.turn = 1 - st.roundWinner; // the loser starts the next game
  st.phase = 'roll';
  st.dice = [];
  st.rolled = [];
  st.gameNo++;
  st.roundWinner = -1;
  st.roundPoints = 0;
  st.last = null;
  st.turnMoves = [];
}

function twPips(st: TawlaState, p: number): number {
  var s = st.bar[p] * 25;
  for (var r = 1; r <= 24; r++) s += twOwn(st, p, r) * r;
  return s;
}

// Plays the rest of a turn automatically (timeout): roll if needed, then a sensible move
// each step (hit, make points, run home).
function twAutoStep(st: TawlaState, p: number, rand: (n: number) => number): string {
  if (st.phase === 'roll') return twRoll(st, p, rand);
  if (st.phase === 'confirm') return twDone(st, p);
  var legal = twLegal(st, p);
  if (!legal.length) {
    twEndTurn(st);
    return '';
  }
  var best = legal[0];
  var bestScore = -1e9;
  for (var i = 0; i < legal.length; i++) {
    var m = legal[i];
    var score = 0;
    if (m.to === 0) score += 50;
    else {
      if (twOpp(st, p, m.to) === 1) score += 25;
      if (twOwn(st, p, m.to) === 1) score += 18; // makes a point
      if (twOwn(st, p, m.to) === 0) score -= 6; // leaves a blot
    }
    if (m.from === 25) score += 30;
    score += m.from * 0.6;
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return twMove(st, p, best.from, best.to);
}

// What one player sees, turned to their side: their checkers move 24 -> 1.
function twView(st: TawlaState, seat: number): { [k: string]: any } {
  var mine: number[] = [0];
  var theirs: number[] = [0];
  for (var r = 1; r <= 24; r++) {
    mine.push(twOwn(st, seat, r));
    theirs.push(twOpp(st, seat, r));
  }
  return {
    seat: seat,
    mine: mine,
    theirs: theirs, // the opponent's checkers, by MY point numbers
    bar: [st.bar[seat], st.bar[1 - seat]],
    off: [st.off[seat], st.off[1 - seat]],
    turn: st.turn,
    phase: st.phase,
    dice: st.dice,
    rolled: st.rolled,
    scores: st.scores,
    target: st.target,
    gameNo: st.gameNo,
    roundWinner: st.roundWinner,
    roundPoints: st.roundPoints,
    winner: st.winner,
    pips: [twPips(st, seat), twPips(st, 1 - seat)],
    last: st.last ? { seat: st.last.seat, kind: st.last.kind, from: st.last.seat === seat ? st.last.from : (st.last.from === 25 ? 25 : st.last.from <= 0 ? 0 : 25 - st.last.from), to: st.last.seat === seat ? st.last.to : (st.last.to <= 0 ? 0 : 25 - st.last.to), hit: st.last.hit, dice: st.last.dice } : null,
    legal: twLegal(st, seat),
    canUndo: st.turn === seat && (st.phase === 'move' || st.phase === 'confirm') && st.turnMoves.length > 0,
    moveNo: st.moves,
  };
}
