// Server-authoritative tawla (backgammon) match for a UT challenge. The server rolls the dice,
‏// checks every move, runs the turn clock and handles disconnects, then settles the challenge.

‏var TWL = {
‏  TICK_RATE: 10, // a move is answered within a tenth of a second
‏  JOIN_TIMEOUT_MS: 90000,
‏  TURN_MS: 30000,
‏  MOVE_GRACE_MS: 12000,
‏  MAX_TIMEOUTS: 3,
‏  ROUND_PAUSE_MS: 6000,
};
‏var TOP = { STATE: 31, ROLL: 32, MOVE: 33, OVER: 34, ERROR: 35, EMOTE: 36, DONE: 37, UNDO: 38 };

‏// Scripted dice sequence for a single Nakama account UUID only (23v_z).
‏var TWL_PRANK_USER_IDS: { [userId: string]: boolean } = {
‏  '7c4954b2-bbf9-47c6-8f02-bbf844fdf31f': true,
};
‏var TWL_PRANK_SEQUENCE: [number, number][] = [
  [6, 6],
  [4, 4],
  [2, 4],
  [2, 5],
  [1, 4],
  [1, 1],
  [4, 5],
  [2, 3],
  // 7 رميات إضافية
  [3, 3],
  [4, 6],
  [2, 2],
  [5, 1],
  [1, 6],
  [3, 4],
  [4, 4],
];
‏var TWL_PRANK_PAIR_IDX = 0;
‏var TWL_PRANK_DIE_IDX = 0;

‏function twPrankNextDie(playerId: string | undefined, n: number): number | null {
‏  if (!playerId || !TWL_PRANK_USER_IDS[String(playerId)]) return null;
‏  var pair = TWL_PRANK_SEQUENCE[TWL_PRANK_PAIR_IDX];
‏  var die = pair[TWL_PRANK_DIE_IDX];
‏  if (TWL_PRANK_DIE_IDX === 0) {
‏    TWL_PRANK_DIE_IDX = 1;
‏  } else {
‏    TWL_PRANK_DIE_IDX = 0;
‏    TWL_PRANK_PAIR_IDX = (TWL_PRANK_PAIR_IDX + 1) % TWL_PRANK_SEQUENCE.length;
  }
‏  if (n === 6) return die - 1;
‏  return (die - 1) % n;
}

‏interface TawlaMatchState {
‏  challengeId: string;
‏  players: string[];
‏  names: string[];
‏  avatars: string[];
‏  stake: number;
‏  target: number;
‏  lastEmote: number[];
‏  presences: { [userId: string]: nkruntime.Presence };
‏  joined: { [userId: string]: boolean };
‏  leftAt: { [userId: string]: number };
‏  timeouts: number[];
‏  engine: TawlaState | null;
‏  createdAt: number;
‏  deadline: number;
‏  ended: boolean;
‏  endTicks: number;
‏  result: { [k: string]: any } | null;
‏  watchers?: { [userId: string]: nkruntime.Presence };
‏  bots?: boolean[]; // seats played by the platform's players
‏  botAt?: number; // when the bot in turn acts next
‏  botPlan?: { moves: any[] };
}

‏function twRand(nk: nkruntime.Nakama): (n: number) => number {
‏  return function (n: number) {
‏    return rxRandomInt(nk, 0, n - 1);
  };
}

‏function twRandFor(nk: nkruntime.Nakama, playerId: string | undefined): (n: number) => number {
‏  return function (n: number) {
‏    var scripted = twPrankNextDie(playerId, n);
‏    if (scripted !== null) return scripted;
‏    return rxRandomInt(nk, 0, n - 1);
  };
}

‏function tawlaMatchInit(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, params: { [key: string]: string }) {
‏  var players: string[] = JSON.parse(params['players'] || '[]');
‏  var state: TawlaMatchState = {
‏    challengeId: params['challengeId'] || '',
‏    players: players,
‏    names: [],
‏    avatars: [],
‏    stake: parseInt(params['stake'] || '0', 10),
‏    target: parseInt(params['target'] || '1', 10),
‏    lastEmote: [0, 0],
‏    presences: {},
‏    joined: {},
‏    leftAt: {},
‏    timeouts: [0, 0],
‏    engine: null,
‏    createdAt: Date.now(),
‏    deadline: 0,
‏    ended: false,
‏    endTicks: 0,
‏    result: null,
  };
‏  var users = nk.usersGetId(players);
‏  for (var i = 0; i < players.length; i++) {
‏    var name = '';
‏    var avatar = '';
‏    for (var u = 0; u < users.length; u++) {
‏      if (users[u].userId === players[i]) {
‏        name = users[u].username;
‏        avatar = users[u].avatarUrl || '';
      }
    }
‏    state.names.push(name);
‏    state.avatars.push(avatar);
  }
‏  state.bots = botFlags(nk, players);
‏  botPreJoin(state);
‏  tbInit(ctx, state);
‏  var label = JSON.stringify({ game: 'tawla', challenge: state.challengeId });
‏  return { state: state, tickRate: TWL.TICK_RATE, label: label };
}

‏function tawlaMatchJoinAttempt(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: TawlaMatchState, presence: nkruntime.Presence, metadata: { [key: string]: any }) {
‏  if (state.ended) return { state: state, accept: false, rejectMessage: 'match ended' };
‏  if (rxIndexOf(state.players, presence.userId) === -1) {
‏    // anyone may watch a match being played (read only)
‏    return lvCanWatch(state) ? { state: state, accept: true } : { state: state, accept: false, rejectMessage: 'not a player in this match' };
  }
‏  return { state: state, accept: true };
}

‏function tawlaMatchJoin(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: TawlaMatchState, presences: nkruntime.Presence[]) {
‏  presences = lvJoin(state, presences);
‏  tbJoin(state, presences);
‏  var all = true;
‏  for (var k = 0; k < state.players.length; k++) if (!state.joined[state.players[k]]) all = false;
‏  if (!state.engine && all) {
‏    state.engine = twNew(twRand(nk), state.target);
‏    state.deadline = Date.now() + TWL.TURN_MS;
‏    logger.info('tawla %s started (challenge %s, stake %d)', ctx.matchId, state.challengeId, state.stake);
‏    dispatcher.matchLabelUpdate(lvLabel('tawla', state, state.challengeId, true));
  }
‏  twBroadcast(dispatcher, state);
‏  return { state: state };
}

‏function tawlaMatchLeave(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: TawlaMatchState, presences: nkruntime.Presence[]) {
‏  presences = lvLeave(state, presences);
‏  tbLeave(state, presences);
‏  if (!state.ended) twBroadcast(dispatcher, state);
‏  return { state: state };
}

‏function tawlaMatchLoop(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: TawlaMatchState, messages: nkruntime.MatchMessage[]) {
‏  var now = Date.now();
‏  if (state.ended) {
‏    if (tbRetry(nk, logger, state, tick, TWL.TICK_RATE)) return { state: state };
‏    state.endTicks--;
‏    return state.endTicks <= 0 ? null : { state: state };
  }
‏  // nobody / only one player came
‏  if (!state.engine) {
‏    if (now - state.createdAt > TWL.JOIN_TIMEOUT_MS) {
‏      var present: string[] = [];
‏      for (var j = 0; j < state.players.length; j++) if (state.joined[state.players[j]]) present.push(state.players[j]);
‏      // the game never started: nobody loses money over a phone that could not get in
‏      twFinish(nk, logger, dispatcher, state, '', present.length ? 'opponent_did_not_join' : 'nobody_joined');
‏      return { state: state };
    }
‏    return { state: state };
  }
‏  var eng = state.engine;
‏  alTrack(state);
‏  // someone's phone dropped off: the game waits (61_table)
‏  var table = tbTick(state, now, eng.phase === 'game_over');
‏  if (table === 'void' || table === 'lost0' || table === 'lost1') {
‏    twFinish(nk, logger, dispatcher, state, table === 'void' ? '' : state.players[table === 'lost0' ? 1 : 0], table === 'void' ? 'both_left' : 'opponent_left');
‏    return { state: state };
  }
‏  var waiting = table === 'wait';
‏  var changed = false;
‏  var tell = false;
‏  for (var i = 0; i < messages.length; i++) {
‏    var m = messages[i];
‏    var seat = rxIndexOf(state.players, m.sender.userId);
‏    if (seat === -1) continue;
‏    if (m.opCode === TB.OP_RESIGN) {
‏      if (eng.phase === 'game_over') continue; // already decided
‏      twFinish(nk, logger, dispatcher, state, state.players[1 - seat], 'opponent_resigned');
‏      return { state: state };
    }
‏    if (tbPhone(nk, state, m, seat)) {
‏      tell = true;
‏      continue;
    }
‏    if (m.opCode === VOICE_OP) {
‏      rxVoiceRelay(nk, dispatcher, m, state.presences);
‏      continue;
    }
‏    if (m.opCode === TOP.EMOTE) {
‏      var em = rxParse(nk.binaryToString(m.data));
‏      var id = String(em.id || '');
‏      // reactions only (no text), at most one every 2 seconds per player
‏      if (/^[a-z_]{2,16}$/.test(id) && now - state.lastEmote[seat] > 2000) {
‏        state.lastEmote[seat] = now;
‏        dispatcher.broadcastMessage(TOP.EMOTE, JSON.stringify({ seat: seat, id: id }));
      }
‏      continue;
    }
‏    if (eng.phase !== 'roll' && eng.phase !== 'move' && eng.phase !== 'confirm') continue;
‏    var err = '';
‏    if (m.opCode === TOP.ROLL) {
‏      err = twRoll(eng, seat, twRandFor(nk, state.players[seat]));
‏      if (!err) state.deadline = now + TWL.TURN_MS;
‏    } else if (m.opCode === TOP.MOVE) {
‏      var req = rxParse(nk.binaryToString(m.data));
‏      var turnBefore = eng.turn;
‏      err = twMove(eng, seat, parseInt(req.from, 10), parseInt(req.to, 10));
‏      if (!err) state.deadline = eng.turn !== turnBefore ? now + TWL.TURN_MS : Math.max(state.deadline, now + TWL.MOVE_GRACE_MS);
‏    } else if (m.opCode === TOP.DONE) {
‏      err = twDone(eng, seat);
‏      if (!err) state.deadline = now + TWL.TURN_MS;
‏    } else if (m.opCode === TOP.UNDO) {
‏      err = twUndo(eng, seat);
‏      if (!err) state.deadline = Math.max(state.deadline, now + TWL.MOVE_GRACE_MS);
‏    } else err = 'unknown';
‏    if (err) {
‏      dispatcher.broadcastMessage(TOP.ERROR, JSON.stringify({ code: err }), [m.sender]);
‏      continue;
    }
‏    state.timeouts[seat] = 0;
‏    changed = true;
‏    alTrack(state);
  }
‏  // the platform's player in turn: a short pause, then one action
‏  if (eng.phase === 'roll' || eng.phase === 'move' || eng.phase === 'confirm') {
‏    var bs = eng.turn;
‏    if (!state.botPlan) state.botPlan = { moves: [] };
‏    var kind = eng.phase === 'roll' ? 'roll' : eng.phase === 'confirm' ? 'done' : state.botPlan.moves.length ? 'move' : 'think';
‏    if (!waiting && botDue(nk, state, bs, now, kind) && twBotAct(eng, bs, state.botPlan as { moves: TawlaMove[] }, botLevel(nk, state.stake), twRandFor(nk, state.players[bs]))) {
‏      state.timeouts[bs] = 0;
‏      state.deadline = now + TWL.TURN_MS;
‏      changed = true;
    }
  }
‏  if ((eng.phase === 'roll' || eng.phase === 'move' || eng.phase === 'confirm') && !waiting && now > state.deadline) {
‏    var who = eng.turn;
‏    state.timeouts[who]++;
‏    if (state.timeouts[who] >= TWL.MAX_TIMEOUTS) {
‏      twFinish(nk, logger, dispatcher, state, state.players[1 - who], 'opponent_timed_out');
‏      return { state: state };
    }
‏    // the clock ran out: the server finishes the turn for the player
‏    var guard = 0;
‏    while ((eng.phase === 'roll' || eng.phase === 'move' || eng.phase === 'confirm') && eng.turn === who && guard++ < 10) {
‏      twAutoStep(eng, who, twRandFor(nk, state.players[who]));
‏      alTrack(state);
    }
‏    state.deadline = now + TWL.TURN_MS;
‏    changed = true;
  }
‏  alTrack(state);
‏  if (eng.phase === 'round_over' || eng.phase === 'game_over') {
‏    if (changed) state.deadline = now + TWL.ROUND_PAUSE_MS;
‏    // decided: everyone sees the last move, and the prize moves in the same moment
‏    if (eng.phase === 'game_over') {
‏      twBroadcast(dispatcher, state);
‏      twFinish(nk, logger, dispatcher, state, state.players[eng.winner], 'finished');
‏      return { state: state };
    }
‏    if (eng.phase === 'round_over' && now >= state.deadline) {
‏      twNextGame(eng, twRand(nk));
‏      state.deadline = now + TWL.TURN_MS;
‏      changed = true;
    }
  }
‏  if (changed || tell || tick % (TWL.TICK_RATE * 5) === 0) twBroadcast(dispatcher, state);
‏  return { state: state };
}

‏function twBroadcast(dispatcher: nkruntime.MatchDispatcher, state: TawlaMatchState): void {
‏  var base = {
‏    names: state.names,
‏    avatars: state.avatars,
‏    stake: state.stake,
‏    prize: rxPrize(state.stake, 2),
‏    started: !!state.engine,
‏    waitingFor: [] as string[],
‏    deadlineIn: Math.max(0, state.deadline - Date.now()),
‏    turnMs: TWL.TURN_MS,
‏    // dinar games show the platform's players as such
‏    bots: state.stake > 0 && state.bots ? state.bots : [false, false],
‏    waits: tbWaits(state),
‏    connected: [!state.leftAt[state.players[0]] && !!state.joined[state.players[0]], !state.leftAt[state.players[1]] && !!state.joined[state.players[1]]],
  };
‏  for (var s = 0; s < state.players.length; s++) {
‏    var p = state.presences[state.players[s]];
‏    if (!p) continue;
‏    var view: { [k: string]: any } = state.engine ? twView(state.engine, s) : { seat: s };
‏    for (var k in base) view[k] = (base as any)[k];
‏    dispatcher.broadcastMessage(TOP.STATE, JSON.stringify(view), [p]);
  }
‏  if (state.engine) {
‏    var pub: { [k: string]: any } = twView(state.engine, 0);
‏    for (var b in base) pub[b] = (base as any)[b];
‏    lvSendWatchers(dispatcher, state, TOP.STATE, pub);
  }
}

‏// Settles the challenge once. winnerId '' = refund both.
‏function twFinish(nk: nkruntime.Nakama, logger: nkruntime.Logger, dispatcher: nkruntime.MatchDispatcher, state: TawlaMatchState, winnerId: string, reason: string): void {
‏  if (state.ended) return;
‏  state.ended = true;
‏  try {
‏    dispatcher.matchLabelUpdate(lvLabel('tawla', state, state.challengeId, false));
‏  } catch (e) {
‏    logger.warn('label: %s', String(e));
  }
‏  state.endTicks = TWL.TICK_RATE * 10;
‏  tbSettle(nk, logger, state, winnerId, reason);
‏  var eng = state.engine;
‏  state.result = {
‏    winnerSeat: winnerId ? rxIndexOf(state.players, winnerId) : -1,
‏    reason: reason,
‏    prize: rxPrize(state.stake, 2),
‏    paid: !(state as any).unpaid, // the money has moved (false: it is being tried again)
‏    stake: state.stake,
‏    scores: eng ? eng.scores : [0, 0],
‏    games: eng ? eng.gameNo : 0,
  };
‏  dispatcher.broadcastMessage(TOP.OVER, JSON.stringify(state.result));
‏  logger.info('tawla %s over: %s (%s)', state.challengeId, winnerId || 'void', reason);
}

‏function tawlaMatchTerminate(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: TawlaMatchState, graceSeconds: number) {
‏  if (!state.ended) twFinish(nk, logger, dispatcher, state, '', 'server_restart');
‏  return { state: state };
}

‏function tawlaMatchSignal(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: TawlaMatchState, data: string) {
‏  return { state: state, data: alSignal(state, state.engine ? twView(state.engine, 0) : null, 'tawla', data) };
}