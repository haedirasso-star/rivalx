function dsRand(nk: nkruntime.Nakama): (n: number) => number {
  return function (n: number) {
    return rxRandomInt(nk, 0, n - 1);
  };
}

// Server-authoritative dice game (النرد) between two players, free games only. The server throws
// the dice, runs the turn clock and handles disconnects, then settles the (free) challenge.

var DSL = {
  TICK_RATE: 5,
  JOIN_TIMEOUT_MS: 60000,
  TURN_MS: 20000,
  DISCONNECT_GRACE_MS: 45000,
  MAX_TIMEOUTS: 3,
  ROUND_PAUSE_MS: 4000,
};
var DSOP = { STATE: 51, ROLL: 52, OVER: 54, ERROR: 55, EMOTE: 56 };

interface DiscsMatchState {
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
  engine: DiscsState | null;
  createdAt: number;
  deadline: number;
  ended: boolean;
  endTicks: number;
  result: { [k: string]: any } | null;
  watchers?: { [userId: string]: nkruntime.Presence };
  bots?: boolean[]; // seats played by the platform's players
  botAt?: number; // when the bot in turn acts next
}


function discsMatchInit(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, params: { [key: string]: string }) {
  var players: string[] = JSON.parse(params['players'] || '[]');
  var state: DiscsMatchState = {
    challengeId: params['challengeId'] || '',
    players: players,
    names: [],
    avatars: [],
    stake: parseInt(params['stake'] || '0', 10),
    target: parseInt(params['need'] || '1', 10),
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
  var label = JSON.stringify({ game: 'discs3', challenge: state.challengeId });
  return { state: state, tickRate: DSL.TICK_RATE, label: label };
}

function discsMatchJoinAttempt(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: DiscsMatchState, presence: nkruntime.Presence, metadata: { [key: string]: any }) {
  if (state.ended) return { state: state, accept: false, rejectMessage: 'match ended' };
  if (rxIndexOf(state.players, presence.userId) === -1) {
    // anyone may watch a match being played (read only)
    return lvCanWatch(state) ? { state: state, accept: true } : { state: state, accept: false, rejectMessage: 'not a player in this match' };
  }
  return { state: state, accept: true };
}

function discsMatchJoin(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: DiscsMatchState, presences: nkruntime.Presence[]) {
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
    state.engine = dsNew(state.target, dsRand(nk));
    state.deadline = Date.now() + DSL.TURN_MS;
    logger.info('discs %s started (challenge %s, stake %d)', ctx.matchId, state.challengeId, state.stake);
    dispatcher.matchLabelUpdate(lvLabel('discs3', state, state.challengeId, true));
  }
  dsBroadcast(dispatcher, state);
  return { state: state };
}

function discsMatchLeave(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: DiscsMatchState, presences: nkruntime.Presence[]) {
  presences = lvLeave(state, presences);
  for (var i = 0; i < presences.length; i++) {
    state.leftAt[presences[i].userId] = Date.now();
    delete state.presences[presences[i].userId];
  }
  if (!state.ended) dsBroadcast(dispatcher, state);
  return { state: state };
}

function discsMatchLoop(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: DiscsMatchState, messages: nkruntime.MatchMessage[]) {
  var now = Date.now();
  if (state.ended) {
    state.endTicks--;
    return state.endTicks <= 0 ? null : { state: state };
  }
  // nobody / only one player came
  if (!state.engine) {
    if (now - state.createdAt > DSL.JOIN_TIMEOUT_MS) {
      var present: string[] = [];
      for (var j = 0; j < state.players.length; j++) if (state.joined[state.players[j]]) present.push(state.players[j]);
      if (present.length === 1 && !botOnlyPresent(state, present)) dsFinish(nk, logger, dispatcher, state, present[0], 'opponent_did_not_join');
      else dsFinish(nk, logger, dispatcher, state, '', 'nobody_joined');
      return { state: state };
    }
    return { state: state };
  }
  var eng = state.engine;
  // a player who left and did not come back loses
  for (var s = 0; s < state.players.length; s++) {
    var left = state.leftAt[state.players[s]];
    if (left && now - left > DSL.DISCONNECT_GRACE_MS) {
      dsFinish(nk, logger, dispatcher, state, state.players[1 - s], 'opponent_left');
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
    if (m.opCode === DSOP.EMOTE) {
      var em = rxParse(nk.binaryToString(m.data));
      var id = String(em.id || '');
      // reactions only (no text), at most one every 2 seconds per player
      if (/^[a-z_]{2,16}$/.test(id) && now - state.lastEmote[seat] > 2000) {
        state.lastEmote[seat] = now;
        dispatcher.broadcastMessage(DSOP.EMOTE, JSON.stringify({ seat: seat, id: id }));
      }
      continue;
    }
    if (eng.phase !== 'roll') continue;
    var err = m.opCode === DSOP.ROLL ? dsRoll(eng, seat, dsRand(nk)) : 'unknown';
    if (err) {
      dispatcher.broadcastMessage(DSOP.ERROR, JSON.stringify({ code: err }), [m.sender]);
      continue;
    }
    state.deadline = now + DSL.TURN_MS;
    state.timeouts[seat] = 0;
    changed = true;
  }
  // the platform's player throws after a short, human-looking pause
  if (eng.phase === 'roll') {
    var bs = eng.turn;
    if (botDue(nk, state, bs, now, 'roll') && !dsRoll(eng, bs, dsRand(nk))) {
      state.timeouts[bs] = 0;
      state.deadline = now + DSL.TURN_MS;
      changed = true;
    }
  }
  if (eng.phase === 'roll' && now > state.deadline) {
    var who = eng.turn;
    state.timeouts[who]++;
    if (state.timeouts[who] >= DSL.MAX_TIMEOUTS) {
      dsFinish(nk, logger, dispatcher, state, state.players[1 - who], 'opponent_timed_out');
      return { state: state };
    }
    // the clock ran out: the server throws for the player
    dsRoll(eng, who, dsRand(nk));
    state.deadline = now + DSL.TURN_MS;
    changed = true;
  }
  if (eng.phase === 'round_over' || eng.phase === 'match_over') {
    if (changed) state.deadline = now + DSL.ROUND_PAUSE_MS;
    if (eng.phase === 'match_over' && now >= state.deadline) {
      dsFinish(nk, logger, dispatcher, state, state.players[eng.winner], 'finished');
      return { state: state };
    }
    if (eng.phase === 'round_over' && now >= state.deadline) {
      dsNextRound(eng);
      state.deadline = now + DSL.TURN_MS;
      changed = true;
    }
  }
  if (changed || tick % (DSL.TICK_RATE * 5) === 0) dsBroadcast(dispatcher, state);
  return { state: state };
}

function dsBroadcast(dispatcher: nkruntime.MatchDispatcher, state: DiscsMatchState): void {
  var base = {
    names: state.names,
    avatars: state.avatars,
    stake: state.stake,
    prize: rxPrize(state.stake, 2),
    started: !!state.engine,
    waitingFor: [] as string[],
    deadlineIn: Math.max(0, state.deadline - Date.now()),
    turnMs: DSL.TURN_MS,
    // dinar games show the platform's players as such
    bots: state.stake > 0 && state.bots ? state.bots : [false, false],
    connected: [!state.leftAt[state.players[0]] && !!state.joined[state.players[0]], !state.leftAt[state.players[1]] && !!state.joined[state.players[1]]],
  };
  for (var s = 0; s < state.players.length; s++) {
    var p = state.presences[state.players[s]];
    if (!p) continue;
    var view: { [k: string]: any } = state.engine ? dsView(state.engine, s) : { seat: s };
    for (var k in base) view[k] = (base as any)[k];
    dispatcher.broadcastMessage(DSOP.STATE, JSON.stringify(view), [p]);
  }
  if (state.engine) {
    var pub: { [k: string]: any } = dsView(state.engine, 0);
    for (var b in base) pub[b] = (base as any)[b];
    lvSendWatchers(dispatcher, state, DSOP.STATE, pub);
  }
}

// Settles the challenge once. winnerId '' = refund both.
function dsFinish(nk: nkruntime.Nakama, logger: nkruntime.Logger, dispatcher: nkruntime.MatchDispatcher, state: DiscsMatchState, winnerId: string, reason: string): void {
  if (state.ended) return;
  state.ended = true;
  try {
    dispatcher.matchLabelUpdate(lvLabel('discs3', state, state.challengeId, false));
  } catch (e) {
    logger.warn('label: %s', String(e));
  }
  state.endTicks = DSL.TICK_RATE * 10;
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
    logger.error('discs settle failed for %s: %s', state.challengeId, String(e));
  }
  var eng = state.engine;
  state.result = {
    winnerSeat: winnerId ? rxIndexOf(state.players, winnerId) : -1,
    reason: reason,
    prize: rxPrize(state.stake, 2),
    stake: state.stake,
    wins: eng ? eng.wins : [0, 0],
    rounds: eng ? eng.roundNo : 0,
  };
  dispatcher.broadcastMessage(DSOP.OVER, JSON.stringify(state.result));
  logger.info('discs %s over: %s (%s)', state.challengeId, winnerId || 'void', reason);
}

function discsMatchTerminate(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: DiscsMatchState, graceSeconds: number) {
  if (!state.ended) dsFinish(nk, logger, dispatcher, state, '', 'server_restart');
  return { state: state };
}

function discsMatchSignal(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: DiscsMatchState, data: string) {
  if (data === 'admin_view') return { state: state, data: alSignalView(state, state.engine ? dsView(state.engine, 0) : null, 'discs3') };
  return { state: state, data: '' };
}
