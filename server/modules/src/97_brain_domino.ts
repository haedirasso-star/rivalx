// The strong domino player, for free games only (see botLevel). It knows what a careful person at the table knows and nothing more: its
// own hand, the tiles on the table, how many tiles the rival holds, and which numbers the rival
// showed they do not have (by drawing or passing). It never reads the rival's hand or the boneyard:
// it deals the unseen tiles out again many times in ways that fit, plays each game to the end, and
// keeps the move that wins most often.

// What seat p's play has given away: numbers p surely does not hold.
interface DomMemory {
  round: number;
  no: boolean[][]; // [seat][number]
  before: boolean[]; // of the seat drawing now: what was known before the first draw
  draws: number;
  moves: number;
}

function dbNew(): DomMemory {
  return { round: 0, no: [[], []], before: [], draws: 0, moves: -1 };
}

// Called after every change of the table (each move is announced to both players anyway).
function dbWatch(m: DomMemory, st: DominoState): void {
  if (m.round !== st.round || m.moves > st.moves) {
    m.round = st.round;
    m.no = [[], []];
    m.before = [];
    m.draws = 0;
    m.moves = st.moves;
    if (!st.last) return;
  } else if (m.moves === st.moves || !st.last) return;
  if (st.moves - m.moves > 1) {
    // moves went by unseen (the clock played for somebody): forget rather than guess
    m.no = [[], []];
    m.before = [];
    m.draws = 0;
    m.moves = st.moves;
    return;
  }
  m.moves = st.moves;
  var s = st.last.seat;
  if (st.last.kind === 'draw') {
    // everything held before this draw misses both ends; the new tile can be anything
    if (m.draws === 0) m.before = m.no[s].slice();
    m.draws++;
    m.no[s] = [];
  } else if (st.last.kind === 'pass') {
    m.no[s] = m.draws ? [] : m.no[s];
    var e = domEnds(st);
    m.no[s][e[0]] = true;
    m.no[s][e[1]] = true;
    m.draws = 0;
  } else if (st.last.kind === 'play') {
    if (m.draws > 0) {
      // the last tile drawn was the only one that fitted, and it is on the table now
      m.no[s] = m.draws === 1 ? m.before.slice() : [];
      var old = dbEndsBefore(st);
      m.no[s][old[0]] = true;
      m.no[s][old[1]] = true;
    }
    m.draws = 0;
  }
}

function dbEndsBefore(st: DominoState): number[] {
  var e = domEnds(st);
  var l = st.last;
  if (!l || !st.first) return e;
  if (l.side === 'L' && st.armL.length) e[0] = st.armL[st.armL.length - 1][0];
  if (l.side === 'R' && st.armR.length) e[1] = st.armR[st.armR.length - 1][0];
  return e;
}

// The tiles nobody has shown: neither in my hand nor on the table.
function dbUnseen(st: DominoState, seat: number): number[][] {
  var seen: { [k: number]: boolean } = {};
  var mark = function (a: number, b: number) {
    seen[Math.min(a, b) * 7 + Math.max(a, b)] = true;
  };
  for (var i = 0; i < st.hands[seat].length; i++) mark(st.hands[seat][i][0], st.hands[seat][i][1]);
  if (st.first) mark(st.first[0], st.first[1]);
  for (var l = 0; l < st.armL.length; l++) mark(st.armL[l][0], st.armL[l][1]);
  for (var r = 0; r < st.armR.length; r++) mark(st.armR[r][0], st.armR[r][1]);
  var out: number[][] = [];
  for (var a = 0; a <= 6; a++) for (var b = a; b <= 6; b++) if (!seen[a * 7 + b]) out.push([a, b]);
  return out;
}

// One imagined game from here to the end of the round, both sides playing sensibly. Tiles are
// numbers a*7+b. Returns my points: + what I would win, - what I would lose.
function dbPlayOut(mine: number[], his: number[], bone: number[], e0: number, e1: number, myTurn: boolean, rand: (n: number) => number): number {
  var hands = [mine, his];
  var who = myTurn ? 0 : 1;
  var passes = 0;
  for (var guard = 0; guard < 80; guard++) {
    var h = hands[who];
    var best = -1, bestS = -1, bestEnd = 0;
    for (var i = 0; i < h.length; i++) {
      var a = Math.floor(h[i] / 7), b = h[i] % 7;
      for (var side = 0; side < 2; side++) {
        var end = side ? e1 : e0;
        if (a !== end && b !== end) continue;
        if (side && e0 === e1) continue;
        var outer = a === end ? b : a;
        var other = side ? e0 : e1;
        var s = a + b + (a === b ? 5 : 0) + rand(4);
        for (var k = 0; k < h.length; k++) {
          if (k === i) continue;
          var ka = Math.floor(h[k] / 7), kb = h[k] % 7;
          if (ka === outer || kb === outer || ka === other || kb === other) s += 3;
        }
        if (s > bestS) {
          bestS = s;
          best = i;
          bestEnd = side;
        }
      }
    }
    if (best >= 0) {
      var ta = Math.floor(h[best] / 7), tb = h[best] % 7;
      if (bestEnd) e1 = ta === e1 ? tb : ta;
      else e0 = ta === e0 ? tb : ta;
      h.splice(best, 1);
      passes = 0;
      if (!h.length) return who === 0 ? Math.max(1, dbPips(his)) : -Math.max(1, dbPips(mine));
      who = 1 - who;
    } else if (bone.length) h.push(bone.pop() as number);
    else {
      if (++passes >= 2) break;
      who = 1 - who;
    }
  }
  var p0 = dbPips(mine), p1 = dbPips(his);
  return p0 === p1 ? 0 : p0 < p1 ? Math.max(1, p1) : -Math.max(1, p0);
}

function dbPips(h: number[]): number {
  var s = 0;
  for (var i = 0; i < h.length; i++) s += Math.floor(h[i] / 7) + (h[i] % 7);
  return s;
}

function dbPick(st: DominoState, seat: number, mem: DomMemory | null, deals: number, rand: (n: number) => number): DominoMove {
  var legal = domLegal(st, seat);
  var moves: DominoMove[] = [];
  var ends = domEnds(st);
  for (var i = 0; i < legal.length; i++) if (!(legal[i].side === 'R' && ends[0] === ends[1])) moves.push(legal[i]);
  if (moves.length === 1) return moves[0];
  var unseen = dbUnseen(st, seat);
  var n = st.hands[1 - seat].length; // only how many: both players see that number
  var no = mem ? mem.no[1 - seat] : [];
  var may: number[] = [], not: number[] = [];
  for (var u = 0; u < unseen.length; u++) (no[unseen[u][0]] || no[unseen[u][1]] ? not : may).push(unseen[u][0] * 7 + unseen[u][1]);
  if (may.length < n) {
    // cannot happen by the rules; play on without the memory
    may = may.concat(not);
    not = [];
  }
  var mine: number[] = [];
  for (var h = 0; h < st.hands[seat].length; h++) mine.push(Math.min(st.hands[seat][h][0], st.hands[seat][h][1]) * 7 + Math.max(st.hands[seat][h][0], st.hands[seat][h][1]));
  var needMe = st.target - st.scores[seat], needHim = st.target - st.scores[1 - seat];
  var total: number[] = [];
  for (var z = 0; z < moves.length; z++) total.push(0);
  var began = Date.now();
  for (var d = 0; d < deals; d++) {
    if (d >= 20 && d % 5 === 0 && Date.now() - began > 70) break; // the other tables wait for this one
    var pool = may.slice();
    for (var x = 0; x < n; x++) {
      var j = x + rand(pool.length - x);
      var t = pool[x];
      pool[x] = pool[j];
      pool[j] = t;
    }
    var his = pool.slice(0, n);
    var bone = pool.slice(n).concat(not);
    for (var y = bone.length - 1; y > 0; y--) {
      var q = rand(y + 1);
      var w = bone[y];
      bone[y] = bone[q];
      bone[q] = w;
    }
    for (var m = 0; m < moves.length; m++) {
      var mv = moves[m];
      var key = Math.min(mv.a, mv.b) * 7 + Math.max(mv.a, mv.b);
      var left = mine.slice();
      left.splice(rxIndexOf(left, key), 1);
      var e0 = ends[0], e1 = ends[1];
      if (mv.side === 'C') {
        e0 = mv.a;
        e1 = mv.b;
      } else if (mv.side === 'L') e0 = mv.a === e0 ? mv.b : mv.a;
      else e1 = mv.a === e1 ? mv.b : mv.a;
      var pts = left.length ? dbPlayOut(left, his.slice(), bone.slice(), e0, e1, false, rand) : Math.max(1, dbPips(his));
      // winning or losing the whole game with this round matters more than its points
      total[m] += pts >= needMe ? 1 : pts <= -needHim ? -1 : pts / 101;
    }
  }
  var best = 0;
  for (var g = 1; g < moves.length; g++) if (total[g] > total[best]) best = g;
  return moves[best];
}
