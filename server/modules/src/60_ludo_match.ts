// Server-authoritative Ludo match. The server rolls the dice, checks every move,
// runs the turn timer, handles disconnects and pays the winner.

interface LudoMatchState {
  stake: number;
  players: string[]; // userIds by seat, fixed by the matchmaker
  names: string[];
  presences: { [userId: string]: nkruntime.Presence };
  paid: string[];
  connected: { [userId: string]: boolean };
  leftAt: { [userId: string]: number };
  timeouts: number[];
  engine: LudoState | null;
  createdAt: number;
  deadline: number; // ms epoch when the current turn action expires
  ended: boolean;
  endTicks: number; // ticks left before the match closes after it ended
  result: { [k: string]: any } | null;
}

function ludoMatchInit(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, params: { [key: string]: string }) {
  var players: string[] = JSON.parse(params['players'] || '[]');
  var stake = parseInt(params['stake'] || '0', 10);
  var state: LudoMatchState = {
    stake: stake,
    players: players,
    names: [],
    presences: {},
    paid: [],
    connected: {},
    leftAt: {},
    timeouts: [],
    engine: null,
    createdAt: Date.now(),
    deadline: 0,
    ended: false,
    endTicks: 0,
    result: null,
  };
  for (var i = 0; i < players.length; i++) {
    state.names.push(rxUsername(nk, players[i]));
    state.timeouts.push(0);
  }
  var label = JSON.stringify({ game: 'ludo', stake: stake, players: players.length });
  return { state: state, tickRate: RX.LUDO_TICK_RATE, label: label };
}

function ludoMatchJoinAttempt(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: LudoMatchState,
  presence: nkruntime.Presence,
  metadata: { [key: string]: any }
) {
  if (state.ended) return { state: state, accept: false, rejectMessage: 'match ended' };
  if (rxIndexOf(state.players, presence.userId) === -1) return { state: state, accept: false, rejectMessage: 'not a player in this match' };
  if (!axIsVerified(nk, presence.userId)) return { state: state, accept: false, rejectMessage: 'verify your email first' };
  if (rxIndexOf(state.paid, presence.userId) === -1 && rxBalance(nk, presence.userId) < state.stake) {
    return { state: state, accept: false, rejectMessage: 'not enough coins' };
  }
  return { state: state, accept: true };
}

function ludoMatchJoin(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: LudoMatchState,
  presences: nkruntime.Presence[]
) {
  var matchId = ctx.matchId || '';
  for (var i = 0; i < presences.length; i++) {
    var p = presences[i];
    state.presences[p.userId] = p;
    state.connected[p.userId] = true;
    delete state.leftAt[p.userId];
    if (rxIndexOf(state.paid, p.userId) === -1) {
      try {
        // Entry fee goes into escrow: it leaves the wallet now and comes back only as a prize or refund.
        rxEscrow(nk, p.userId, state.stake, { reason: 'escrow', ref: matchId, game: 'ludo', open: true });
        state.paid.push(p.userId);
      } catch (e) {
        dispatcher.broadcastMessage(OP.ERROR, JSON.stringify({ code: 'insufficient_coins' }), [p]);
        dispatcher.matchKick([p]);
        continue;
      }
    }
  }
  if (!state.engine && state.paid.length === state.players.length) {
    state.engine = ludoNew(state.players.length);
    state.deadline = Date.now() + RX.LUDO_TURN_MS;
    logger.info('ludo %s started stake=%d', matchId, state.stake);
  }
  if (state.engine) ludoBroadcastState(dispatcher, state, null);
  return { state: state };
}

function ludoMatchLeave(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: LudoMatchState,
  presences: nkruntime.Presence[]
) {
  for (var i = 0; i < presences.length; i++) {
    // the old connection of a phone that is already back
    var here = state.presences[presences[i].userId];
    if (here && here.sessionId !== presences[i].sessionId) continue;
    state.connected[presences[i].userId] = false;
    state.leftAt[presences[i].userId] = Date.now();
    delete state.presences[presences[i].userId];
  }
  if (state.engine && !state.ended) ludoBroadcastState(dispatcher, state, null);
  return { state: state };
}

function ludoMatchLoop(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: LudoMatchState,
  messages: nkruntime.MatchMessage[]
) {
  var matchId = ctx.matchId || '';
  var now = Date.now();

  if (state.ended) {
    state.endTicks--;
    return state.endTicks <= 0 ? null : { state: state };
  }

  // Not everyone joined in time: give every paid player their coins back.
  if (!state.engine) {
    if (now - state.createdAt > RX.LUDO_JOIN_TIMEOUT_MS) {
      rxRefundAll(nk, matchId, state.stake, state.paid, 'refund_no_show');
      dispatcher.broadcastMessage(OP.ABORTED, JSON.stringify({ reason: 'opponent_did_not_join' }));
      logger.info('ludo %s aborted: join timeout', matchId);
      return null;
    }
    return { state: state };
  }

  var eng = state.engine;

  for (var i = 0; i < messages.length; i++) {
    var m = messages[i];
    var seat = rxIndexOf(state.players, m.sender.userId);
    if (seat === -1) continue;
    if (seat !== eng.turn) {
      dispatcher.broadcastMessage(OP.ERROR, JSON.stringify({ code: 'not_your_turn' }), [m.sender]);
      continue;
    }
    try {
      if (m.opCode === OP.ROLL && eng.phase === 'roll') {
        ludoApplyRoll(eng, rxRandomInt(nk, 1, 6));
        state.timeouts[seat] = 0;
      } else if (m.opCode === OP.MOVE && eng.phase === 'move') {
        var body = JSON.parse(nk.binaryToString(m.data) || '{}');
        ludoApplyMove(eng, parseInt(body.token, 10));
        state.timeouts[seat] = 0;
      } else {
        dispatcher.broadcastMessage(OP.ERROR, JSON.stringify({ code: 'wrong_action' }), [m.sender]);
        continue;
      }
    } catch (e) {
      dispatcher.broadcastMessage(OP.ERROR, JSON.stringify({ code: 'illegal_move' }), [m.sender]);
      continue;
    }
    state.deadline = now + RX.LUDO_TURN_MS;
    if (eng.winner >= 0) return ludoFinish(nk, logger, dispatcher, matchId, state, state.players[eng.winner], 'won');
    ludoBroadcastState(dispatcher, state, null);
  }

  // A player who left and did not come back within the grace period forfeits.
  for (var p = 0; p < state.players.length; p++) {
    var left = state.leftAt[state.players[p]];
    if (left && now - left > RX.LUDO_DISCONNECT_GRACE_MS) {
      return ludoFinish(nk, logger, dispatcher, matchId, state, ludoOtherWinner(state, p), 'forfeit_disconnect');
    }
  }

  // Turn timer: the server plays for a player who ran out of time.
  if (now >= state.deadline) {
    var s = eng.turn;
    state.timeouts[s]++;
    if (state.timeouts[s] >= RX.LUDO_MAX_TIMEOUTS) {
      return ludoFinish(nk, logger, dispatcher, matchId, state, ludoOtherWinner(state, s), 'forfeit_afk');
    }
    if (eng.phase === 'roll') ludoApplyRoll(eng, rxRandomInt(nk, 1, 6));
    if (eng.phase === 'move' && eng.turn === s) ludoApplyMove(eng, ludoAutoMove(eng));
    state.deadline = now + RX.LUDO_TURN_MS;
    if (eng.winner >= 0) return ludoFinish(nk, logger, dispatcher, matchId, state, state.players[eng.winner], 'won');
    ludoBroadcastState(dispatcher, state, 'auto');
  }

  return { state: state };
}

// In a 2-player game the other player wins; with more players the most advanced other player wins.
function ludoOtherWinner(state: LudoMatchState, loserSeat: number): string {
  var best = -1;
  var bestSum = -9999;
  for (var s = 0; s < state.players.length; s++) {
    if (s === loserSeat) continue;
    var sum = 0;
    var toks = state.engine ? state.engine.tokens[s] : [0];
    for (var t = 0; t < toks.length; t++) sum += toks[t];
    if (sum > bestSum) {
      bestSum = sum;
      best = s;
    }
  }
  return state.players[best];
}

function ludoFinish(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  dispatcher: nkruntime.MatchDispatcher,
  matchId: string,
  state: LudoMatchState,
  winnerId: string,
  reason: string
) {
  if (state.ended) return { state: state };
  state.ended = true;
  state.endTicks = RX.LUDO_TICK_RATE * 5;
  if (state.engine) {
    state.engine.phase = 'over';
    state.engine.winner = rxIndexOf(state.players, winnerId);
  }
  var prize = 0;
  try {
    prize = rxSettle(nk, logger, matchId, 'ludo', state.stake, state.players, winnerId);
  } catch (e) {
    logger.error('ludo %s settle failed: %s', matchId, String(e));
  }
  state.result = { winner: winnerId, reason: reason, prize: prize, stake: state.stake };
  ludoBroadcastState(dispatcher, state, null);
  dispatcher.broadcastMessage(OP.GAME_OVER, JSON.stringify(state.result));
  return { state: state };
}

function ludoBroadcastState(dispatcher: nkruntime.MatchDispatcher, state: LudoMatchState, note: string | null): void {
  var eng = state.engine;
  if (!eng) return;
  var seats: any[] = [];
  for (var s = 0; s < state.players.length; s++) {
    var uid = state.players[s];
    seats.push({
      userId: uid,
      username: state.names[s],
      color: eng.colors[s],
      tokens: eng.tokens[s],
      connected: !!state.connected[uid],
      timeouts: state.timeouts[s],
    });
  }
  var legal = eng.phase === 'move' ? ludoLegalMoves(eng, eng.turn, eng.dice) : [];
  dispatcher.broadcastMessage(
    OP.STATE,
    JSON.stringify({
      seats: seats,
      turn: eng.turn,
      phase: eng.phase,
      dice: eng.dice,
      legal: legal,
      event: note || eng.lastEvent,
      deadline: state.deadline,
      serverNow: Date.now(),
      stake: state.stake,
      prize: rxPrize(state.stake, state.players.length),
      winner: eng.winner >= 0 ? state.players[eng.winner] : null,
    })
  );
}

function ludoMatchTerminate(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: LudoMatchState,
  graceSeconds: number
) {
  // Server shutting down mid-game: nobody loses coins.
  if (!state.ended) rxRefundAll(nk, ctx.matchId || '', state.stake, state.paid, 'refund_server_shutdown');
  return { state: state };
}

function ludoMatchSignal(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: LudoMatchState,
  data: string
) {
  return { state: state, data: JSON.stringify({ ended: state.ended }) };
}

// The matchmaker found players with the same game and stake: open an authoritative match for them.
function rxMatchmakerMatched(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  matches: nkruntime.MatchmakerResult[]
): string | void {
  if (matches.length < 2) return;
  var game = matches[0].properties['game'];
  var stake = parseInt(matches[0].properties['stake'] || '0', 10);
  // the app has no ludo: for dinars the matchmaker is a door around the challenges and their rules
  var dev = !!ctx.env && ctx.env['RIVALX_DEV'] === '1';
  if (game !== 'ludo' || !rxStakeAllowed(stake) || (stake !== 0 && !dev)) {
    logger.warn('matchmaker: unsupported game=%s stake=%d', game, stake);
    return;
  }
  var players: string[] = [];
  for (var i = 0; i < matches.length; i++) players.push(matches[i].presence.userId);
  return nk.matchCreate('ludo', { players: JSON.stringify(players), stake: String(stake) });
}
