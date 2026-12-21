// Server-authoritative tawla (backgammon) match for a UT challenge. The server rolls the dice,
// checks every move, runs the turn clock and handles disconnects, then settles the challenge.

var TWL = {
  TICK_RATE: 5,
  JOIN_TIMEOUT_MS: 60000,
  TURN_MS: 30000,
  MOVE_GRACE_MS: 12000,
  DISCONNECT_GRACE_MS: 45000,
  MAX_TIMEOUTS: 3,
  ROUND_PAUSE_MS: 6000,
};
var TOP = { STATE: 31, ROLL: 32, MOVE: 33, OVER: 34, ERROR: 35, EMOTE: 36, DONE: 37, UNDO: 38 };

interface TawlaMatchState {
  challengeId: string;
  players: string[];
  names: string[];
  avatars: string[];
  stake: number;
  target: number;
  lastEmote: number[];
  presences: { [userId: string]: nkruntime.Presence };
  joined: { [userId: string]: boolean };
  leftAt: { [userId: string]: number };
  timeouts: number[];
  engine: TawlaState | null;
  createdAt: number;
  deadline: number;
  ended: boolean;
  endTicks: number;
  result: { [k: string]: any } | null;
  watchers?: { [userId: string]: nkruntime.Presence };
  bots?: boolean[]; // seats played by the platform's players
  botAt?: number; // when the bot in turn acts next
  botPlan?: { moves: any[] };
}

function twRand(nk: nkruntime.Nakama): (n: number) => number {
  return function (n: number) {
    return rxRandomInt(nk, 0, n - 1);
  };
}

function tawlaMatchInit(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, params: { [key: string]: string }) {
  var players: string[] = JSON.parse(params['players'] || '[]');
  var state: TawlaMatchState = {
    challengeId: params['challengeId'] || '',
    players: players,
    names: [],
    avatars: [],
    stake: parseInt(params['stake'] || '0', 10),
    target: parseInt(params['target'] || '1', 10),
    lastEmote: [0, 0],
    presences: {},
    joined: {},
    leftAt: {},
    timeouts: [0, 0],
    engine: null,
    createdAt: Date.now(),
    deadline: 0,
    ended: false,
    endTicks: 0,
    result: null,
  };
  var users = nk.usersGetId(players);
  for (var i = 0; i < players.length; i++) {
    var name = '';
    var avatar = '';
    for (var u = 0; u < users.length; u++) {
      if (users[u].userId === players[i]) {
        name = users[u].username;
        avatar = users[u].avatarUrl || '';
      }
    }
    state.names.push(name);
    state.avatars.push(avatar);
  }
  state.bots = botFlags(nk, players);
  botPreJoin(state);
  var label = JSON.stringify({ game: 'tawla', challenge: state.challengeId });
  return { state: state, tickRate: TWL.TICK_RATE, label: label };
}

function tawlaMatchJoinAttempt(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: TawlaMatchState, presence: nkruntime.Presence, metadata: { [key: string]: any }) {
  if (state.ended) return { state: state, accept: false, rejectMessage: 'match ended' };
  if (rxIndexOf(state.players, presence.userId) === -1) {
    // anyone may watch a match being played (read only)
    return lvCanWatch(state) ? { state: state, accept: true } : { state: state, accept: false, rejectMessage: 'not a player in this match' };
  }
  return { state: state, accept: true };
}

function tawlaMatchJoin(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: TawlaMatchState, presences: nkruntime.Presence[]) {
  presences = lvJoin(state, presences);
  for (var i = 0; i < presences.length; i++) {
    var p = presences[i];
    state.presences[p.userId] = p;
    state.joined[p.userId] = true;
    delete state.leftAt[p.userId];
  }
  var all = true;
  for (var k = 0; k < state.players.length; k++) if (!state.joined[state.players[k]]) all = false;
  if (!state.engine && all) {
    state.engine = twNew(twRand(nk), state.target);
    state.deadline = Date.now() + TWL.TURN_MS;
    logger.info('tawla %s started (challenge %s, stake %d)', ctx.matchId, state.challengeId, state.stake);
    dispatcher.matchLabelUpdate(lvLabel('tawla', state, state.challengeId, true));
  }
  twBroadcast(dispatcher, state);
  return { state: state };
}

function tawlaMatchLeave(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: TawlaMatchState, presences: nkruntime.Presence[]) {
  presences = lvLeave(state, presences);
  for (var i = 0; i < presences.length; i++) {
    state.leftAt[presences[i].userId] = Date.now();
    delete state.presences[presences[i].userId];
  }
  if (!state.ended) twBroadcast(dispatcher, state);
  return { state: state };
}

function tawlaMatchLoop(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: TawlaMatchState, messages: nkruntime.MatchMessage[]) {
  var now = Date.now();
  if (state.ended) {
    state.endTicks--;
    return state.endTicks <= 0 ? null : { state: state };
  }
  // nobody / only one player came
  if (!state.engine) {
    if (now - state.createdAt > TWL.JOIN_TIMEOUT_MS) {
      var present: string[] = [];
      for (var j = 0; j < state.players.length; j++) if (state.joined[state.players[j]]) present.push(state.players[j]);
      if (present.length === 1 && !botOnlyPresent(state, present)) twFinish(nk, logger, dispatcher, state, present[0], 'opponent_did_not_join');
      else twFinish(nk, logger, dispatcher, state, '', 'nobody_joined');
      return { state: state };
    }
    return { state: state };
  }
  var eng = state.engine;
  // a player who left and did not come back loses
  for (var s = 0; s < state.players.length; s++) {
    var left = state.leftAt[state.players[s]];
    if (left && now - left > TWL.DISCONNECT_GRACE_MS) {
      twFinish(nk, logger, dispatcher, state, state.players[1 - s], 'opponent_left');
      return { state: state };
    }
  }
  var changed = false;
  for (var i = 0; i < messages.length; i++) {
    var m = messages[i];
    var seat = rxIndexOf(state.players, m.sender.userId);
    if (seat === -1) continue;
    if (m.opCode === VOICE_OP) {
      rxVoiceRelay(nk, dispatcher, m);
      continue;
    }
    if (m.opCode === TOP.EMOTE) {
      var em = rxParse(nk.binaryToString(m.data));
      var id = String(em.id || '');
      // reactions only (no text), at most one every 2 seconds per player
      if (/^[a-z_]{2,16}$/.test(id) && now - state.lastEmote[seat] > 2000) {
        state.lastEmote[seat] = now;
        dispatcher.broadcastMessage(TOP.EMOTE, JSON.stringify({ seat: seat, id: id }));
      }
      continue;
    }
    if (eng.phase !== 'roll' && eng.phase !== 'move' && eng.phase !== 'confirm') continue;
    var err = '';
    if (m.opCode === TOP.ROLL) {
      err = twRoll(eng, seat, twRand(nk));
      if (!err) state.deadline = now + TWL.TURN_MS;
    } else if (m.opCode === TOP.MOVE) {
      var req = rxParse(nk.binaryToString(m.data));
      var turnBefore = eng.turn;
      err = twMove(eng, seat, parseInt(req.from, 10), parseInt(req.to, 10));
      if (!err) state.deadline = eng.turn !== turnBefore ? now + TWL.TURN_MS : Math.max(state.deadline, now + TWL.MOVE_GRACE_MS);
    } else if (m.opCode === TOP.DONE) {
      err = twDone(eng, seat);
      if (!err) state.deadline = now + TWL.TURN_MS;
    } else if (m.opCode === TOP.UNDO) {
      err = twUndo(eng, seat);
      if (!err) state.deadline = Math.max(state.deadline, now + TWL.MOVE_GRACE_MS);
    } else err = 'unknown';
    if (err) {
      dispatcher.broadcastMessage(TOP.ERROR, JSON.stringify({ code: err }), [m.sender]);
      continue;
    }
    state.timeouts[seat] = 0;
    changed = true;
  }
  // the platform's player in turn: a short pause, then one action
  if (eng.phase === 'roll' || eng.phase === 'move' || eng.phase === 'confirm') {
    var bs = eng.turn;
    if (!state.botPlan) state.botPlan = { moves: [] };
    var kind = eng.phase === 'roll' ? 'roll' : eng.phase === 'confirm' ? 'done' : state.botPlan.moves.length ? 'move' : 'think';
    if (botDue(nk, state, bs, now, kind) && twBotAct(eng, bs, state.botPlan as { moves: TawlaMove[] }, botConfig(nk).level, twRand(nk))) {
      state.timeouts[bs] = 0;
      state.deadline = now + TWL.TURN_MS;
      changed = true;
    }
  }
  if ((eng.phase === 'roll' || eng.phase === 'move' || eng.phase === 'confirm') && now > state.deadline) {
    var who = eng.turn;
    state.timeouts[who]++;
    if (state.timeouts[who] >= TWL.MAX_TIMEOUTS) {
      twFinish(nk, logger, dispatcher, state, state.players[1 - who], 'opponent_timed_out');
      return { state: state };
    }
    // the clock ran out: the server finishes the turn for the player
    var guard = 0;
    while ((eng.phase === 'roll' || eng.phase === 'move' || eng.phase === 'confirm') && eng.turn === who && guard++ < 10) twAutoStep(eng, who, twRand(nk));
    state.deadline = now + TWL.TURN_MS;
    changed = true;
  }
  if (eng.phase === 'round_over' || eng.phase === 'game_over') {
    if (changed) state.deadline = now + TWL.ROUND_PAUSE_MS;
    if (eng.phase === 'game_over' && now >= state.deadline) {
      twFinish(nk, logger, dispatcher, state, state.players[eng.winner], 'finished');
      return { state: state };
    }
    if (eng.phase === 'round_over' && now >= state.deadline) {
      twNextGame(eng, twRand(nk));
      state.deadline = now + TWL.TURN_MS;
      changed = true;
    }
  }
  if (changed || tick % (TWL.TICK_RATE * 5) === 0) twBroadcast(dispatcher, state);
  return { state: state };
}

function twBroadcast(dispatcher: nkruntime.MatchDispatcher, state: TawlaMatchState): void {
  var base = {
    names: state.names,
    avatars: state.avatars,
    stake: state.stake,
    prize: rxPrize(state.stake, 2),
    started: !!state.engine,
    waitingFor: [] as string[],
    deadlineIn: Math.max(0, state.deadline - Date.now()),
    turnMs: TWL.TURN_MS,
    // dinar games show the platform's players as such
    bots: state.stake > 0 && state.bots ? state.bots : [false, false],
    connected: [!state.leftAt[state.players[0]] && !!state.joined[state.players[0]], !state.leftAt[state.players[1]] && !!state.joined[state.players[1]]],
  };
  for (var s = 0; s < state.players.length; s++) {
    var p = state.presences[state.players[s]];
    if (!p) continue;
    var view: { [k: string]: any } = state.engine ? twView(state.engine, s) : { seat: s };
    for (var k in base) view[k] = (base as any)[k];
    dispatcher.broadcastMessage(TOP.STATE, JSON.stringify(view), [p]);
  }
  if (state.engine) {
    var pub: { [k: string]: any } = twView(state.engine, 0);
    for (var b in base) pub[b] = (base as any)[b];
    lvSendWatchers(dispatcher, state, TOP.STATE, pub);
  }
}

// Settles the challenge once. winnerId '' = refund both.
function twFinish(nk: nkruntime.Nakama, logger: nkruntime.Logger, dispatcher: nkruntime.MatchDispatcher, state: TawlaMatchState, winnerId: string, reason: string): void {
  if (state.ended) return;
  state.ended = true;
  try {
    dispatcher.matchLabelUpdate(lvLabel('tawla', state, state.challengeId, false));
  } catch (e) {
    logger.warn('label: %s', String(e));
  }
  state.endTicks = TWL.TICK_RATE * 10;
  try {
    var loaded = chLoad(nk, state.challengeId);
    var ch = loaded.ch;
    if (ch.status === 'live') {
      if (winnerId) {
        ch.status = 'resolved';
        ch.winnerId = winnerId;
        ch.resolvedBy = 'server:' + reason;
      } else {
        ch.status = 'void';
        ch.resolvedBy = 'server:' + reason;
      }
      ch.resolvedAt = Date.now();
      // the result and the money in one transaction: it can never be paid twice or half-paid
      chSettleAtomic(nk, logger, ch, loaded.version, winnerId || '', 'refund_void');
    }
  } catch (e) {
    logger.error('tawla settle failed for %s: %s', state.challengeId, String(e));
  }
  var eng = state.engine;
  state.result = {
    winnerSeat: winnerId ? rxIndexOf(state.players, winnerId) : -1,
    reason: reason,
    prize: rxPrize(state.stake, 2),
    stake: state.stake,
    scores: eng ? eng.scores : [0, 0],
    games: eng ? eng.gameNo : 0,
  };
  dispatcher.broadcastMessage(TOP.OVER, JSON.stringify(state.result));
  logger.info('tawla %s over: %s (%s)', state.challengeId, winnerId || 'void', reason);
}

function tawlaMatchTerminate(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: TawlaMatchState, graceSeconds: number) {
  if (!state.ended) twFinish(nk, logger, dispatcher, state, '', 'server_restart');
  return { state: state };
}

function tawlaMatchSignal(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: TawlaMatchState, data: string) {
  if (data === 'admin_view') return { state: state, data: alSignalView(state, state.engine ? twView(state.engine, 0) : null, 'tawla') };
  return { state: state, data: '' };
}
