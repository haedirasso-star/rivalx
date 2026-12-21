// The dice game (النرد), same rules as the app's practice table (app/lib/discs/engine.dart):
// three discs pulled between two players; each throw of two dice can win or lose discs.
//   3-3, 5-5, 6-6 +2 · 5-6 +1 · 1-1, 2-2, 4-4 -2 · 1-2 -1 · else nothing.
// A throw that wins discs gives a free throw. Holding all three wins the round.
// Played online for free or for dinars, person vs person (the platform's players only play it free).

interface DiscsState {
  need: number;
  score: number; // -3..3 from seat 0's side
  turn: number;
  phase: string; // roll | round_over | match_over
  dice: number[];
  lastSeat: number;
  lastGain: number;
  moved: number[];
  wins: number[];
  roundNo: number;
  roundWinner: number;
  winner: number;
  moves: number;
  extra: boolean;
}

function dsDiscsFor(a: number, b: number): number {
  var lo = Math.min(a, b), hi = Math.max(a, b);
  if (lo === hi && (lo === 3 || lo === 5 || lo === 6)) return 2;
  if (lo === 5 && hi === 6) return 1;
  if (lo === hi && (lo === 1 || lo === 2 || lo === 4)) return -2;
  if (lo === 1 && hi === 2) return -1;
  return 0;
}

function dsNew(need: number, rand: (n: number) => number): DiscsState {
  return { need: need > 1 ? 2 : 1, score: 0, turn: rand(2), phase: 'roll', dice: [], lastSeat: -1, lastGain: 0, moved: [], wins: [0, 0], roundNo: 1, roundWinner: -1, winner: -1, moves: 0, extra: false };
}

function dsOwner(st: DiscsState): number[] {
  var o = [-1, -1, -1];
  for (var k = 0; k < st.score; k++) o[k] = 0;
  for (var j = 0; j < -st.score; j++) o[2 - j] = 1;
  return o;
}

function dsRoll(st: DiscsState, p: number, rand: (n: number) => number): string {
  if (st.phase !== 'roll') return 'not_now';
  if (st.turn !== p) return 'not_your_turn';
  st.extra = false;
  var a = rand(6) + 1, b = rand(6) + 1;
  st.dice = [a, b];
  st.lastSeat = p;
  var g = dsDiscsFor(a, b);
  st.lastGain = g;
  var before = dsOwner(st);
  st.score = Math.max(-3, Math.min(3, st.score + g * (p === 0 ? 1 : -1)));
  var after = dsOwner(st);
  st.moved = [];
  for (var k = 0; k < 3; k++) if (before[k] !== after[k]) st.moved.push(k);
  st.moves++;
  if (Math.abs(st.score) === 3) {
    var w = st.score > 0 ? 0 : 1;
    st.roundWinner = w;
    st.wins[w]++;
    if (st.wins[w] >= st.need) {
      st.winner = w;
      st.phase = 'match_over';
    } else st.phase = 'round_over';
  } else {
    st.extra = g > 0;
    st.turn = st.extra ? p : 1 - p;
  }
  return '';
}

function dsNextRound(st: DiscsState): void {
  if (st.phase !== 'round_over') return;
  st.score = 0;
  st.turn = 1 - st.roundWinner; // the loser throws first
  st.roundNo++;
  st.roundWinner = -1;
  st.dice = [];
  st.lastSeat = -1;
  st.lastGain = 0;
  st.moved = [];
  st.phase = 'roll';
  st.moves++;
}

function dsView(st: DiscsState, seat: number): { [k: string]: any } {
  return {
    seat: seat,
    need: st.need,
    score: st.score,
    owner: dsOwner(st),
    turn: st.turn,
    phase: st.phase,
    dice: st.dice,
    lastSeat: st.lastSeat,
    lastGain: st.lastGain,
    moved: st.moved,
    wins: st.wins,
    roundNo: st.roundNo,
    roundWinner: st.roundWinner,
    winner: st.winner,
    moves: st.moves,
    extra: st.extra,
    myTurn: st.phase === 'roll' && st.turn === seat,
  };
}
