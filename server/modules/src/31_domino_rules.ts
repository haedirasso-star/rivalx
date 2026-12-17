// Dominoes (double-six, draw game, 2 players). Pure rules: no Nakama calls, so the same
// logic is unit-tested and mirrored by the app's local game (app/lib/domino/engine.dart).
//
// Round: 7 tiles each, 14 in the boneyard. The holder of the highest double starts
// (highest tile if nobody has a double). A tile is played on either open end. A player
// with no move draws from the boneyard until they can play; with the boneyard empty
// they pass. The round ends when a hand is empty (that player scores the pips left in
// the other hand) or the game is blocked (lower hand wins and scores the other's pips).
// A game is won by reaching the target (1 = a single round, or 101 points). A match is one
// game, or the best of three games (first to win two: 2-0 or 2-1).

interface DominoMove {
  a: number;
  b: number;
  side: string; // 'L' | 'R' ('C' for the first tile)
}

interface DominoState {
  hands: number[][][]; // per seat: [[a,b], ...]
  boneyard: number[][];
  first: number[] | null; // the first tile [left, right]
  armL: number[][]; // tiles added to the left: [matching, outer] from the centre outward
  armR: number[][];
  turn: number;
  starter: number;
  passes: number;
  scores: number[];
  target: number;
  round: number;
  phase: string; // play | round_over | game_over
  roundWinner: number; // -1 = tie
  roundPoints: number;
  blocked: boolean;
  winner: number; // match winner seat, -1 until game_over
  wins: number[]; // games won in this match
  need: number; // games needed to win the match (1, or 2 for best of three)
  gameNo: number;
  gameEnded: boolean; // the last round finished a game (scores reset next round)
  last: { seat: number; kind: string; a: number; b: number; side: string } | null;
  moves: number;
}

function domAllTiles(): number[][] {
  var out: number[][] = [];
  for (var a = 0; a <= 6; a++) for (var b = a; b <= 6; b++) out.push([a, b]);
  return out;
}

function domPips(hand: number[][]): number {
  var s = 0;
  for (var i = 0; i < hand.length; i++) s += hand[i][0] + hand[i][1];
  return s;
}

function domSame(t: number[], a: number, b: number): boolean {
  return (t[0] === a && t[1] === b) || (t[0] === b && t[1] === a);
}

function domNew(rand: (n: number) => number, target: number, need?: number): DominoState {
  var st: DominoState = {
    hands: [[], []],
    boneyard: [],
    first: null,
    armL: [],
    armR: [],
    turn: 0,
    starter: 0,
    passes: 0,
    scores: [0, 0],
    target: target > 0 ? target : 1,
    round: 0,
    phase: 'play',
    roundWinner: -1,
    roundPoints: 0,
    blocked: false,
    winner: -1,
    wins: [0, 0],
    need: need && need > 1 ? need : 1,
    gameNo: 1,
    gameEnded: false,
    last: null,
    moves: 0,
  };
  domDeal(st, rand, -1);
  return st;
}

// Shuffle and deal a fresh round. `starter` -1 = by highest double.
function domDeal(st: DominoState, rand: (n: number) => number, starter: number): void {
  var tiles = domAllTiles();
  for (var i = tiles.length - 1; i > 0; i--) {
    var j = rand(i + 1);
    var t = tiles[i];
    tiles[i] = tiles[j];
    tiles[j] = t;
  }
  st.hands = [tiles.slice(0, 7), tiles.slice(7, 14)];
  st.boneyard = tiles.slice(14);
  st.first = null;
  st.armL = [];
  st.armR = [];
  st.passes = 0;
  st.phase = 'play';
  st.roundWinner = -1;
  st.roundPoints = 0;
  st.blocked = false;
  st.last = null;
  st.round++;
  if (starter < 0) {
    var best = -1;
    var bestScore = -1;
    for (var s = 0; s < 2; s++) {
      for (var k = 0; k < 7; k++) {
        var h = st.hands[s][k];
        var score = h[0] === h[1] ? 100 + h[0] : h[0] + h[1];
        if (score > bestScore) {
          bestScore = score;
          best = s;
        }
      }
    }
    starter = best;
  }
  st.starter = starter;
  st.turn = starter;
}

function domEnds(st: DominoState): number[] {
  if (!st.first) return [-1, -1];
  var l = st.armL.length ? st.armL[st.armL.length - 1][1] : st.first[0];
  var r = st.armR.length ? st.armR[st.armR.length - 1][1] : st.first[1];
  return [l, r];
}

function domLegal(st: DominoState, seat: number): DominoMove[] {
  var out: DominoMove[] = [];
  if (st.phase !== 'play' || st.turn !== seat) return out;
  var hand = st.hands[seat];
  if (!st.first) {
    for (var i = 0; i < hand.length; i++) out.push({ a: hand[i][0], b: hand[i][1], side: 'C' });
    return out;
  }
  var e = domEnds(st);
  for (var k = 0; k < hand.length; k++) {
    var t = hand[k];
    if (t[0] === e[0] || t[1] === e[0]) out.push({ a: t[0], b: t[1], side: 'L' });
    if (t[0] === e[1] || t[1] === e[1]) out.push({ a: t[0], b: t[1], side: 'R' });
  }
  return out;
}

function domCanDraw(st: DominoState, seat: number): boolean {
  return st.phase === 'play' && st.turn === seat && st.boneyard.length > 0 && domLegal(st, seat).length === 0;
}

function domCanPass(st: DominoState, seat: number): boolean {
  return st.phase === 'play' && st.turn === seat && st.boneyard.length === 0 && domLegal(st, seat).length === 0;
}

// Returns an error code or '' when the move was made.
function domPlay(st: DominoState, seat: number, a: number, b: number, side: string): string {
  if (st.phase !== 'play') return 'round_over';
  if (st.turn !== seat) return 'not_your_turn';
  var hand = st.hands[seat];
  var idx = -1;
  for (var i = 0; i < hand.length; i++) if (domSame(hand[i], a, b)) idx = i;
  if (idx === -1) return 'not_in_hand';
  var t = hand[idx];
  if (!st.first) {
    st.first = [t[0], t[1]];
    side = 'C';
  } else {
    var e = domEnds(st);
    if (side !== 'L' && side !== 'R') return 'bad_side';
    var end = side === 'L' ? e[0] : e[1];
    if (t[0] !== end && t[1] !== end) return 'does_not_fit';
    var outer = t[0] === end ? t[1] : t[0];
    (side === 'L' ? st.armL : st.armR).push([end, outer]);
  }
  hand.splice(idx, 1);
  st.passes = 0;
  st.moves++;
  st.last = { seat: seat, kind: 'play', a: t[0], b: t[1], side: side };
  if (hand.length === 0) {
    domEndRound(st, seat, false);
    return '';
  }
  st.turn = 1 - seat;
  return '';
}

function domDraw(st: DominoState, seat: number): string {
  if (!domCanDraw(st, seat)) return 'cannot_draw';
  var t = st.boneyard.pop() as number[];
  st.hands[seat].push(t);
  st.moves++;
  st.last = { seat: seat, kind: 'draw', a: -1, b: -1, side: '' };
  return '';
}

function domPass(st: DominoState, seat: number): string {
  if (!domCanPass(st, seat)) return 'cannot_pass';
  st.passes++;
  st.moves++;
  st.last = { seat: seat, kind: 'pass', a: -1, b: -1, side: '' };
  if (st.passes >= 2) {
    var p0 = domPips(st.hands[0]);
    var p1 = domPips(st.hands[1]);
    domEndRound(st, p0 === p1 ? -1 : p0 < p1 ? 0 : 1, true);
    return '';
  }
  st.turn = 1 - seat;
  return '';
}

function domEndRound(st: DominoState, winner: number, blocked: boolean): void {
  st.phase = 'round_over';
  st.blocked = blocked;
  st.roundWinner = winner;
  st.roundPoints = winner < 0 ? 0 : domPips(st.hands[1 - winner]);
  if (winner >= 0) st.scores[winner] += Math.max(1, st.roundPoints);
  if (winner >= 0 && st.scores[winner] >= st.target) {
    st.wins[winner]++;
    st.gameEnded = true;
    if (st.wins[winner] >= st.need) {
      st.phase = 'game_over';
      st.winner = winner;
    }
  }
}

// After a round: deal the next one (the round winner starts; on a tie the same starter).
function domNextRound(st: DominoState, rand: (n: number) => number): void {
  if (st.phase !== 'round_over') return;
  if (st.gameEnded) {
    // a new game of the match: scores start again from zero
    st.scores = [0, 0];
    st.gameNo++;
    st.gameEnded = false;
  }
  domDeal(st, rand, st.roundWinner >= 0 ? st.roundWinner : st.starter);
}

// The move a timed-out player makes: the heaviest playable tile, else draw, else pass.
function domAutoStep(st: DominoState, seat: number): string {
  var legal = domLegal(st, seat);
  if (legal.length) {
    var best = legal[0];
    for (var i = 1; i < legal.length; i++) if (legal[i].a + legal[i].b > best.a + best.b) best = legal[i];
    return domPlay(st, seat, best.a, best.b, best.side);
  }
  if (domCanDraw(st, seat)) return domDraw(st, seat);
  return domPass(st, seat);
}

// What one player may see: their own hand, only the size of the other hand.
function domView(st: DominoState, seat: number): { [k: string]: any } {
  return {
    seat: seat,
    hand: st.hands[seat],
    otherCount: st.hands[1 - seat].length,
    boneyard: st.boneyard.length,
    first: st.first,
    armL: st.armL,
    armR: st.armR,
    ends: domEnds(st),
    turn: st.turn,
    scores: st.scores,
    target: st.target,
    round: st.round,
    phase: st.phase,
    roundWinner: st.roundWinner,
    roundPoints: st.roundPoints,
    blocked: st.blocked,
    winner: st.winner,
    wins: st.wins,
    need: st.need,
    gameNo: st.gameNo,
    gameEnded: st.gameEnded,
    last: st.last,
    moveNo: st.moves, // clients act once per state
    legal: domLegal(st, seat),
    canDraw: domCanDraw(st, seat),
    canPass: domCanPass(st, seat),
    // at the end of a round both hands are shown for the pip count
    otherHand: st.phase === 'play' ? null : st.hands[1 - seat],
  };
}
