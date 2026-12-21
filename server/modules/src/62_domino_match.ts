// Server-authoritative domino match for a UT challenge. The server shuffles, deals, checks
// every move, runs the turn clock and handles disconnects, then settles the challenge
// (the UT was already locked in escrow when the challenge was accepted).

var DOM = {
  TICK_RATE: 5,
  JOIN_TIMEOUT_MS: 60000,
  TURN_MS: 20000,
  DISCONNECT_GRACE_MS: 45000,
  MAX_TIMEOUTS: 3,
  ROUND_PAUSE_MS: 5000,
  AUTO_PASS_MS: 1200,
};
var DOP = { STATE: 21, PLAY: 22, DRAW: 23, OVER: 24, ERROR: 25, EMOTE: 26 };

interface DominoMatchState {
  challengeId: string;
  players: string[];
  names: string[];
  avatars: string[];
  stake: number;
  target: number;
  need: number;
  lastEmote: number[];
  presences: { [userId: string]: nkruntime.Presence };
  joined: { [userId: string]: boolean };
  leftAt: { [userId: string]: number };
  timeouts: number[];
  engine: DominoState | null;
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

function domRand(nk: nkruntime.Nakama): (n: number) => number {
  return function (n: number) {
    return rxRandomInt(nk, 0, n - 1);
  };
}

function dominoMatchInit(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, params: { [key: string]: string }) {
  var players: string[] = JSON.parse(params['players'] || '[]');
  var state: DominoMatchState = {
    challengeId: params['challengeId'] || '',
    players: players,
    names: [],
    avatars: [],
    stake: parseInt(params['stake'] || '0', 10),
    target: parseInt(params['target'] || '1', 10),
    need: parseInt(params['need'] || '1', 10),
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
  var label = JSON.stringify({ game: 'domino', challenge: state.challengeId });
  return { state: state, tickRate: DOM.TICK_RATE, label: label };
}

function dominoMatchJoinAttempt(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: DominoMatchState, presence: nkruntime.Presence, metadata: { [key: string]: any }) {
  if (state.ended) return { state: state, accept: false, rejectMessage: 'match ended' };
  if (rxIndexOf(state.players, presence.userId) === -1) {
    // anyone may watch a match being played (read only)
    return lvCanWatch(state) ? { state: state, accept: true } : { state: state, accept: false, rejectMessage: 'not a player in this match' };
  }
  return { state: state, accept: true };
}

function dominoMatchJoin(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: DominoMatchState, presences: nkruntime.Presence[]) {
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
    state.engine = domNew(domRand(nk), state.target, state.need);
    state.deadline = Date.now() + DOM.TURN_MS;
    logger.info('domino %s started (challenge %s, stake %d)', ctx.matchId, state.challengeId, state.stake);
    dispatcher.matchLabelUpdate(lvLabel('domino', state, state.challengeId, true));
  }
  domBroadcast(dispatcher, state);
  return { state: state };
}

function dominoMatchLeave(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: DominoMatchState, presences: nkruntime.Presence[]) {
  presences = lvLeave(state, presences);
  for (var i = 0; i < presences.length; i++) {
    state.leftAt[presences[i].userId] = Date.now();
    delete state.presences[presences[i].userId];
  }
  if (!state.ended) domBroadcast(dispatcher, state);
  return { state: state };
}

function dominoMatchLoop(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: DominoMatchState, messages: nkruntime.MatchMessage[]) {
  var now = Date.now();
  if (state.ended) {
    state.endTicks--;
    return state.endTicks <= 0 ? null : { state: state };
  }
  // nobody / only one player came
  if (!state.engine) {
    if (now - state.createdAt > DOM.JOIN_TIMEOUT_MS) {
      var present: string[] = [];
      for (var j = 0; j < state.players.length; j++) if (state.joined[state.players[j]]) present.push(state.players[j]);
      if (present.length === 1 && !botOnlyPresent(state, present)) domFinish(nk, logger, dispatcher, state, present[0], 'opponent_did_not_join');
      else domFinish(nk, logger, dispatcher, state, '', 'nobody_joined');
      return { state: state };
    }
    return { state: state };
  }
  var eng = state.engine;
  // a player who left and did not come back loses
  for (var s = 0; s < state.players.length; s++) {
    var left = state.leftAt[state.players[s]];
    if (left && now - left > DOM.DISCONNECT_GRACE_MS) {
      domFinish(nk, logger, dispatcher, state, state.players[1 - s], 'opponent_left');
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
    if (m.opCode === DOP.EMOTE) {
      var em = rxParse(nk.binaryToString(m.data));
      var id = String(em.id || '');
      // reactions only (no text), at most one every 2 seconds per player
      if (/^[a-z_]{2,16}$/.test(id) && now - state.lastEmote[seat] > 2000) {
        state.lastEmote[seat] = now;
        dispatcher.broadcastMessage(DOP.EMOTE, JSON.stringify({ seat: seat, id: id }));
      }
      continue;
    }
    if (eng.phase !== 'play') continue;
    var err = '';
    if (m.opCode === DOP.PLAY) {
      var req = rxParse(nk.binaryToString(m.data));
      err = domPlay(eng, seat, parseInt(req.a, 10), parseInt(req.b, 10), String(req.side || ''));
    } else if (m.opCode === DOP.DRAW) {
      err = domDraw(eng, seat);
    } else err = 'unknown';
    if (err) {
      dispatcher.broadcastMessage(DOP.ERROR, JSON.stringify({ code: err }), [m.sender]);
      continue;
    }
    state.timeouts[seat] = 0;
    changed = true;
    if (eng.last && eng.last.kind === 'play') state.deadline = now + DOM.TURN_MS;
  }
  if (eng.phase === 'play' && !domCanPass(eng, eng.turn)) {
    // the platform's player in turn: thinks, then plays (or draws)
    var bs = eng.turn;
    if (botDue(nk, state, bs, now, domLegal(eng, bs).length ? 'think' : 'move') && domBotAct(eng, bs, botConfig(nk).level, domRand(nk))) {
      state.timeouts[bs] = 0;
      state.deadline = now + DOM.TURN_MS;
      changed = true;
    }
  }
  if (eng.phase === 'play') {
    // nothing to play and nothing to draw: pass after a short beat so both see it
    if (domCanPass(eng, eng.turn) && now >= state.deadline - DOM.TURN_MS + DOM.AUTO_PASS_MS) {
      domPass(eng, eng.turn);
      state.deadline = now + DOM.TURN_MS;
      changed = true;
    } else if (now > state.deadline) {
      var who = eng.turn;
      state.timeouts[who]++;
      if (state.timeouts[who] >= DOM.MAX_TIMEOUTS) {
        domFinish(nk, logger, dispatcher, state, state.players[1 - who], 'opponent_timed_out');
        return { state: state };
      }
      // the clock ran out: the server moves for the player (draws until it can play)
      var guard = 0;
      while (eng.phase === 'play' && eng.turn === who && guard++ < 20) domAutoStep(eng, who);
      state.deadline = now + DOM.TURN_MS;
      changed = true;
    }
  }
  if (eng.phase === 'round_over' || eng.phase === 'game_over') {
    if (changed) state.deadline = now + DOM.ROUND_PAUSE_MS;
    if (eng.phase === 'game_over' && now >= state.deadline) {
      domFinish(nk, logger, dispatcher, state, state.players[eng.winner], 'finished');
      return { state: state };
    }
    if (eng.phase === 'round_over' && now >= state.deadline) {
      domNextRound(eng, domRand(nk));
      state.deadline = now + DOM.TURN_MS;
      changed = true;
    }
  }
  if (changed || tick % (DOM.TICK_RATE * 5) === 0) domBroadcast(dispatcher, state);
  return { state: state };
}

function domBroadcast(dispatcher: nkruntime.MatchDispatcher, state: DominoMatchState): void {
  var base = {
    names: state.names,
    avatars: state.avatars,
    stake: state.stake,
    prize: rxPrize(state.stake, 2),
    started: !!state.engine,
    waitingFor: [] as string[],
    deadlineIn: Math.max(0, state.deadline - Date.now()),
    turnMs: DOM.TURN_MS,
    // dinar games show the platform's players as such
    bots: state.stake > 0 && state.bots ? state.bots : [false, false],
    connected: [!state.leftAt[state.players[0]] && !!state.joined[state.players[0]], !state.leftAt[state.players[1]] && !!state.joined[state.players[1]]],
  };
  for (var s = 0; s < state.players.length; s++) {
    var p = state.presences[state.players[s]];
    if (!p) continue;
    var view: { [k: string]: any } = state.engine ? domView(state.engine, s) : { seat: s };
    for (var k in base) view[k] = (base as any)[k];
    dispatcher.broadcastMessage(DOP.STATE, JSON.stringify(view), [p]);
  }
  if (state.engine) {
    var pub: { [k: string]: any } = domView(state.engine, 0);
    for (var b in base) pub[b] = (base as any)[b];
    lvSendWatchers(dispatcher, state, DOP.STATE, pub);
  }
}

// Settles the challenge once. winnerId '' = refund both.
function domFinish(nk: nkruntime.Nakama, logger: nkruntime.Logger, dispatcher: nkruntime.MatchDispatcher, state: DominoMatchState, winnerId: string, reason: string): void {
  if (state.ended) return;
  state.ended = true;
  try {
    dispatcher.matchLabelUpdate(lvLabel('domino', state, state.challengeId, false));
  } catch (e) {
    logger.warn('label: %s', String(e));
  }
  state.endTicks = DOM.TICK_RATE * 10;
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
    logger.error('domino settle failed for %s: %s', state.challengeId, String(e));
  }
  var eng = state.engine;
  state.result = {
    winnerSeat: winnerId ? rxIndexOf(state.players, winnerId) : -1,
    reason: reason,
    prize: rxPrize(state.stake, 2),
    stake: state.stake,
    scores: eng ? eng.scores : [0, 0],
    wins: eng ? eng.wins : [0, 0],
    rounds: eng ? eng.round : 0,
  };
  dispatcher.broadcastMessage(DOP.OVER, JSON.stringify(state.result));
  logger.info('domino %s over: %s (%s)', state.challengeId, winnerId || 'void', reason);
}

function dominoMatchTerminate(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: DominoMatchState, graceSeconds: number) {
  if (!state.ended) domFinish(nk, logger, dispatcher, state, '', 'server_restart');
  return { state: state };
}

function dominoMatchSignal(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: DominoMatchState, data: string) {
  if (data === 'admin_view') return { state: state, data: alSignalView(state, state.engine ? domView(state.engine, 0) : null, 'domino') };
  return { state: state, data: '' };
}
