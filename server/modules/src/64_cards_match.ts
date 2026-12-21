// Server-authoritative card match (51 or Konkan) for a UT challenge. The server shuffles and
// deals, keeps every hand secret, checks each action, runs the turn clock and handles
// disconnects, then settles the challenge.

var CDL = {
  TICK_RATE: 5,
  JOIN_TIMEOUT_MS: 60000,
  TURN_MS: 45000,
  MOVE_GRACE_MS: 15000,
  DISCONNECT_GRACE_MS: 45000,
  MAX_TIMEOUTS: 3,
  ROUND_PAUSE_MS: 8000,
};
var COP = { STATE: 41, ACT: 42, OVER: 44, ERROR: 45, EMOTE: 46 };

interface CardMatchState {
  challengeId: string;
  players: string[];
  names: string[];
  avatars: string[];
  stake: number;
  variant: string;
  need: number;
  lastEmote: number[];
  presences: { [userId: string]: nkruntime.Presence };
  joined: { [userId: string]: boolean };
  leftAt: { [userId: string]: number };
  timeouts: number[];
  engine: CardState | null;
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

function cdRandFn(nk: nkruntime.Nakama): (n: number) => number {
  return function (n: number) {
    return rxRandomInt(nk, 0, n - 1);
  };
}

function cardsMatchInit(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, params: { [key: string]: string }) {
  var players: string[] = JSON.parse(params['players'] || '[]');
  var state: CardMatchState = {
    challengeId: params['challengeId'] || '',
    players: players,
    names: [],
    avatars: [],
    stake: parseInt(params['stake'] || '0', 10),
    variant: /^kon/.test(params['mode'] || '') ? 'kon' : 'c51',
    need: parseInt(params['need'] || '1', 10) === 2 ? 2 : 1,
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
  var label = JSON.stringify({ game: 'cards51', challenge: state.challengeId });
  return { state: state, tickRate: CDL.TICK_RATE, label: label };
}

function cardsMatchJoinAttempt(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: CardMatchState, presence: nkruntime.Presence, metadata: { [key: string]: any }) {
  if (state.ended) return { state: state, accept: false, rejectMessage: 'match ended' };
  if (rxIndexOf(state.players, presence.userId) === -1) {
    // anyone may watch a match being played (read only)
    return lvCanWatch(state) ? { state: state, accept: true } : { state: state, accept: false, rejectMessage: 'not a player in this match' };
  }
  return { state: state, accept: true };
}

function cardsMatchJoin(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: CardMatchState, presences: nkruntime.Presence[]) {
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
    state.engine = cdNew(cdRandFn(nk), state.variant, state.need);
    state.deadline = Date.now() + CDL.TURN_MS;
    logger.info('cards %s started (challenge %s, stake %d)', ctx.matchId, state.challengeId, state.stake);
    dispatcher.matchLabelUpdate(lvLabel('cards51', state, state.challengeId, true));
  }
  cdBroadcast(dispatcher, state);
  return { state: state };
}

function cardsMatchLeave(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: CardMatchState, presences: nkruntime.Presence[]) {
  presences = lvLeave(state, presences);
  for (var i = 0; i < presences.length; i++) {
    state.leftAt[presences[i].userId] = Date.now();
    delete state.presences[presences[i].userId];
  }
  if (!state.ended) cdBroadcast(dispatcher, state);
  return { state: state };
}

function cardsMatchLoop(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: CardMatchState, messages: nkruntime.MatchMessage[]) {
  var now = Date.now();
  if (state.ended) {
    state.endTicks--;
    return state.endTicks <= 0 ? null : { state: state };
  }
  // nobody / only one player came
  if (!state.engine) {
    if (now - state.createdAt > CDL.JOIN_TIMEOUT_MS) {
      var present: string[] = [];
      for (var j = 0; j < state.players.length; j++) if (state.joined[state.players[j]]) present.push(state.players[j]);
      if (present.length === 1 && !botOnlyPresent(state, present)) cdFinish(nk, logger, dispatcher, state, present[0], 'opponent_did_not_join');
      else cdFinish(nk, logger, dispatcher, state, '', 'nobody_joined');
      return { state: state };
    }
    return { state: state };
  }
  var eng = state.engine;
  // a player who left and did not come back loses
  for (var s = 0; s < state.players.length; s++) {
    var left = state.leftAt[state.players[s]];
    if (left && now - left > CDL.DISCONNECT_GRACE_MS) {
      cdFinish(nk, logger, dispatcher, state, state.players[1 - s], 'opponent_left');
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
    if (m.opCode === COP.EMOTE) {
      var em = rxParse(nk.binaryToString(m.data));
      var id = String(em.id || '');
      // reactions only (no text), at most one every 2 seconds per player
      if (/^[a-z_]{2,16}$/.test(id) && now - state.lastEmote[seat] > 2000) {
        state.lastEmote[seat] = now;
        dispatcher.broadcastMessage(COP.EMOTE, JSON.stringify({ seat: seat, id: id }));
      }
      continue;
    }
    if (eng.phase !== 'draw' && eng.phase !== 'play') continue;
    var err = '';
    if (m.opCode === COP.ACT) {
      var req = rxParse(nk.binaryToString(m.data));
      var turnBefore = eng.turnNo;
      err = cdAct(eng, seat, req, cdRandFn(nk));
      if (!err) state.deadline = eng.turnNo !== turnBefore ? now + CDL.TURN_MS : Math.max(state.deadline, now + CDL.MOVE_GRACE_MS);
    } else err = 'unknown';
    if (err) {
      dispatcher.broadcastMessage(COP.ERROR, JSON.stringify({ code: err }), [m.sender]);
      continue;
    }
    state.timeouts[seat] = 0;
    changed = true;
  }
  // the platform's player in turn: draws, thinks, then plays its turn
  if (eng.phase === 'draw' || eng.phase === 'play') {
    var bs = eng.turn;
    if (botDue(nk, state, bs, now, eng.phase === 'draw' ? 'move' : 'think')) {
      cdBotStep(eng, bs, cdRandFn(nk), botConfig(nk).level);
      state.timeouts[bs] = 0;
      state.deadline = now + CDL.TURN_MS;
      changed = true;
    }
  }
  if ((eng.phase === 'draw' || eng.phase === 'play') && now > state.deadline) {
    var who = eng.turn;
    state.timeouts[who]++;
    if (state.timeouts[who] >= CDL.MAX_TIMEOUTS) {
      cdFinish(nk, logger, dispatcher, state, state.players[1 - who], 'opponent_timed_out');
      return { state: state };
    }
    // the clock ran out: the server finishes the turn for the player
    var guard = 0;
    while ((eng.phase === 'draw' || eng.phase === 'play') && eng.turn === who && guard++ < 10) cdBotStep(eng, who, cdRandFn(nk), 1);
    state.deadline = now + CDL.TURN_MS;
    changed = true;
  }
  if (eng.phase === 'round_over' || eng.phase === 'game_over' || eng.phase === 'match_over') {
    if (changed) state.deadline = now + CDL.ROUND_PAUSE_MS;
    if (eng.phase === 'match_over' && now >= state.deadline) {
      cdFinish(nk, logger, dispatcher, state, state.players[eng.winner], 'finished');
      return { state: state };
    }
    if (eng.phase !== 'match_over' && now >= state.deadline) {
      cdNextRound(eng, cdRandFn(nk));
      state.deadline = now + CDL.TURN_MS;
      changed = true;
    }
  }
  if (changed || tick % (CDL.TICK_RATE * 5) === 0) cdBroadcast(dispatcher, state);
  return { state: state };
}

function cdBroadcast(dispatcher: nkruntime.MatchDispatcher, state: CardMatchState): void {
  var base = {
    names: state.names,
    avatars: state.avatars,
    stake: state.stake,
    prize: rxPrize(state.stake, 2),
    started: !!state.engine,
    waitingFor: [] as string[],
    deadlineIn: Math.max(0, state.deadline - Date.now()),
    turnMs: CDL.TURN_MS,
    // dinar games show the platform's players as such
    bots: state.stake > 0 && state.bots ? state.bots : [false, false],
    connected: [!state.leftAt[state.players[0]] && !!state.joined[state.players[0]], !state.leftAt[state.players[1]] && !!state.joined[state.players[1]]],
  };
  for (var s = 0; s < state.players.length; s++) {
    var p = state.presences[state.players[s]];
    if (!p) continue;
    var view: { [k: string]: any } = state.engine ? cdView(state.engine, s) : { seat: s };
    for (var k in base) view[k] = (base as any)[k];
    dispatcher.broadcastMessage(COP.STATE, JSON.stringify(view), [p]);
  }
  if (state.engine) {
    var pub: { [k: string]: any } = cdView(state.engine, 0);
    for (var b in base) pub[b] = (base as any)[b];
    lvSendWatchers(dispatcher, state, COP.STATE, pub);
  }
}

// Settles the challenge once. winnerId '' = refund both.
function cdFinish(nk: nkruntime.Nakama, logger: nkruntime.Logger, dispatcher: nkruntime.MatchDispatcher, state: CardMatchState, winnerId: string, reason: string): void {
  if (state.ended) return;
  state.ended = true;
  try {
    dispatcher.matchLabelUpdate(lvLabel('cards51', state, state.challengeId, false));
  } catch (e) {
    logger.warn('label: %s', String(e));
  }
  state.endTicks = CDL.TICK_RATE * 10;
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
    logger.error('cards settle failed for %s: %s', state.challengeId, String(e));
  }
  var eng = state.engine;
  state.result = {
    winnerSeat: winnerId ? rxIndexOf(state.players, winnerId) : -1,
    reason: reason,
    prize: rxPrize(state.stake, 2),
    stake: state.stake,
    scores: eng ? eng.scores : [0, 0],
    games: eng ? eng.gameNo : 0,
    wins: eng ? eng.wins : [0, 0],
  };
  dispatcher.broadcastMessage(COP.OVER, JSON.stringify(state.result));
  logger.info('cards %s over: %s (%s)', state.challengeId, winnerId || 'void', reason);
}

function cardsMatchTerminate(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: CardMatchState, graceSeconds: number) {
  if (!state.ended) cdFinish(nk, logger, dispatcher, state, '', 'server_restart');
  return { state: state };
}

function cardsMatchSignal(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: CardMatchState, data: string) {
  if (data === 'admin_view') return { state: state, data: alSignalView(state, state.engine ? cdView(state.engine, 0) : null, 'cards51') };
  return { state: state, data: '' };
}

// One player action from the app: {a: draw | take | open | meld | add | swap | discard | declare}.
function cdAct(st: CardState, seat: number, req: { [k: string]: any }, rand: (n: number) => number): string {
  var a = String(req.a || '');
  var card = parseInt(req.card, 10);
  var list = function (v: any): number[] {
    var out: number[] = [];
    if (!v || !v.length || v.length > 14) return out;
    for (var i = 0; i < v.length; i++) {
      var n = parseInt(v[i], 10);
      if (n >= 0 && n < 108) out.push(n);
    }
    return out;
  };
  if (a === 'draw') return cdDraw(st, seat, rand);
  if (a === 'take') return cdTakeDiscard(st, seat);
  if (a === 'open') {
    var groups: number[][] = [];
    var raw = req.melds || [];
    for (var g = 0; g < raw.length && g < 6; g++) groups.push(list(raw[g]));
    return cdOpen(st, seat, groups);
  }
  if (a === 'meld') return cdMeld(st, seat, list(req.cards));
  if (a === 'add') return cdAdd(st, seat, parseInt(req.meld, 10), list(req.cards));
  if (a === 'swap') return cdSwap(st, seat, parseInt(req.meld, 10), card);
  if (a === 'discard') return cdDiscard(st, seat, card);
  if (a === 'declare') return cdDeclare(st, seat, card);
  return 'unknown';
}
