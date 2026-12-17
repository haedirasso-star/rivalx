// Ludo rules engine. Pure functions: the dice value is passed in, so the same rules
// run in tests and in the live match. The app never runs these rules; it only draws the state.
//
// Token progress for each token:
//   -1        in the yard (needs a 6 to come out)
//    0..50    on the shared 52-square track, counted from the owner's start square
//   51..55    in the owner's home column
//   56        finished (must be reached with an exact roll)
//
// Colours: 0 red, 1 green, 2 yellow, 3 blue. Their start squares on the shared track
// are 0, 13, 26 and 39. Start squares and star squares are safe: no capture there.

var LUDO_TRACK = 52;
var LUDO_LAST_TRACK = 50;
var LUDO_HOME = 56;
var LUDO_SAFE = [0, 8, 13, 21, 26, 34, 39, 47];

interface LudoState {
  colors: number[]; // seat -> colour
  tokens: number[][]; // seat -> 4 token progresses
  turn: number; // seat whose turn it is
  phase: string; // 'roll' | 'move' | 'over'
  dice: number; // last rolled value (0 before the first roll)
  sixes: number; // consecutive sixes this turn
  winner: number; // seat, or -1
  lastEvent: string; // short code the app turns into a message
}

function ludoNew(seats: number): LudoState {
  var colors = seats === 2 ? [0, 2] : seats === 3 ? [0, 1, 2] : [0, 1, 2, 3];
  var tokens: number[][] = [];
  for (var s = 0; s < seats; s++) tokens.push([-1, -1, -1, -1]);
  return { colors: colors, tokens: tokens, turn: 0, phase: 'roll', dice: 0, sixes: 0, winner: -1, lastEvent: 'start' };
}

// Square on the shared track, or -1 when the token is in the yard, home column or finished.
function ludoAbs(color: number, progress: number): number {
  if (progress < 0 || progress > LUDO_LAST_TRACK) return -1;
  return (color * 13 + progress) % LUDO_TRACK;
}

function ludoTarget(progress: number, dice: number): number {
  if (progress === -1) return dice === 6 ? 0 : -2;
  if (progress >= LUDO_HOME) return -2;
  var t = progress + dice;
  return t > LUDO_HOME ? -2 : t;
}

function ludoLegalMoves(state: LudoState, seat: number, dice: number): number[] {
  var out: number[] = [];
  var toks = state.tokens[seat];
  for (var i = 0; i < 4; i++) if (ludoTarget(toks[i], dice) !== -2) out.push(i);
  return out;
}

function ludoNextSeat(state: LudoState): number {
  return (state.turn + 1) % state.tokens.length;
}

function ludoPassTurn(state: LudoState, event: string): void {
  state.turn = ludoNextSeat(state);
  state.phase = 'roll';
  state.sixes = 0;
  state.lastEvent = event;
}

// Apply a dice roll for the seat whose turn it is.
function ludoApplyRoll(state: LudoState, dice: number): void {
  if (state.phase !== 'roll') throw new Error('not roll phase');
  if (dice < 1 || dice > 6) throw new Error('bad dice');
  state.dice = dice;
  if (dice === 6) {
    state.sixes++;
    if (state.sixes >= 3) {
      ludoPassTurn(state, 'three_sixes');
      return;
    }
  }
  if (ludoLegalMoves(state, state.turn, dice).length === 0) {
    ludoPassTurn(state, 'no_moves');
    return;
  }
  state.phase = 'move';
  state.lastEvent = 'rolled';
}

// Move one token of the current seat by the rolled dice value.
function ludoApplyMove(state: LudoState, token: number): void {
  if (state.phase !== 'move') throw new Error('not move phase');
  var seat = state.turn;
  var from = state.tokens[seat][token];
  var to = ludoTarget(from, state.dice);
  if (to === -2) throw new Error('illegal move');
  state.tokens[seat][token] = to;

  var captured = false;
  var square = ludoAbs(state.colors[seat], to);
  if (square >= 0 && rxIndexOf(LUDO_SAFE, square) === -1) {
    for (var s = 0; s < state.tokens.length; s++) {
      if (s === seat) continue;
      for (var t = 0; t < 4; t++) {
        if (ludoAbs(state.colors[s], state.tokens[s][t]) === square) {
          state.tokens[s][t] = -1;
          captured = true;
        }
      }
    }
  }

  var finished = to === LUDO_HOME;
  var all = true;
  for (var k = 0; k < 4; k++) if (state.tokens[seat][k] !== LUDO_HOME) all = false;
  if (all) {
    state.winner = seat;
    state.phase = 'over';
    state.lastEvent = 'won';
    return;
  }

  // A six, a capture or bringing a token home earns another roll.
  if (state.dice === 6 || captured || finished) {
    state.phase = 'roll';
    state.lastEvent = captured ? 'captured' : finished ? 'home' : 'bonus';
    if (state.dice !== 6) state.sixes = 0;
    return;
  }
  ludoPassTurn(state, 'moved');
}

// Used when a player's turn timer runs out: the server plays for them.
// Preference: capture, then reach home, then leave the yard, then the most advanced token.
function ludoAutoMove(state: LudoState): number {
  var seat = state.turn;
  var moves = ludoLegalMoves(state, seat, state.dice);
  var best = moves[0];
  var bestScore = -1;
  for (var i = 0; i < moves.length; i++) {
    var m = moves[i];
    var from = state.tokens[seat][m];
    var to = ludoTarget(from, state.dice);
    var score = from;
    if (to === LUDO_HOME) score += 1000;
    if (from === -1) score += 500;
    var sq = ludoAbs(state.colors[seat], to);
    if (sq >= 0 && rxIndexOf(LUDO_SAFE, sq) === -1) {
      for (var s = 0; s < state.tokens.length; s++) {
        if (s === seat) continue;
        for (var t = 0; t < 4; t++) if (ludoAbs(state.colors[s], state.tokens[s][t]) === sq) score += 2000;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}
