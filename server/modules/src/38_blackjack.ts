// Blackjack tables (بلاك جاك): free, for fun points only (see 37_roulette.ts), never dinars.
// A table has 5 seats. Anyone can open a table and watch, sit in a free seat, bet, and stand up
// at any time (a hand already dealt is then played out as "stand"). The server deals from a
// 6-deck shoe, runs the turn clock and the dealer, and pays: win 1:1, blackjack 3:2, push back.
// Dealer stands on all 17s. Double down on the first two cards.

var BJ_SEATS = 5;
var BJ_TICK = 2; // ticks a second
var BJ_BET_MS = 12000;
var BJ_TURN_MS = 20000;
var BJ_RESULT_MS = 5000;
var BJ_EMPTY_MS = 60000;
var BJ_DECKS = 6;
var BJ_BETS = [10, 100, 500]; // the chip pictures in the app

var BJOP = { SIT: 61, LEAVE_SEAT: 62, BET: 63, HIT: 64, STAND: 65, DOUBLE: 66, STATE: 70, ERROR: 71 };

interface BjSeat {
  userId: string;
  name: string;
  bet: number;
  cards: string[];
  doubled: boolean;
  done: boolean;
  away: boolean; // stood up during the hand: it plays out as stand
  result: string; // '', 'win', 'blackjack', 'push', 'lose', 'bust'
  payout: number;
}

interface BjState {
  seats: (BjSeat | null)[];
  dealer: string[];
  reveal: boolean;
  shoe: string[];
  phase: string; // waiting, betting, playing, dealer, result
  turn: number;
  deadline: number;
  presences: { [userId: string]: nkruntime.Presence };
  points: { [userId: string]: number };
  emptySince: number;
  round: number;
}

// ───────── rules (pure, tested offline) ─────────

function bjNewShoe(rand: (max: number) => number): string[] {
  var ranks = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  var suits = ['S', 'H', 'D', 'C'];
  var shoe: string[] = [];
  for (var d = 0; d < BJ_DECKS; d++) for (var r = 0; r < ranks.length; r++) for (var s = 0; s < suits.length; s++) shoe.push(ranks[r] + suits[s]);
  for (var i = shoe.length - 1; i > 0; i--) {
    var j = rand(i + 1);
    var t = shoe[i];
    shoe[i] = shoe[j];
    shoe[j] = t;
  }
  return shoe;
}

function bjValue(card: string): number {
  var r = card.substr(0, card.length - 1);
  if (r === 'A') return 11;
  if (r === 'J' || r === 'Q' || r === 'K') return 10;
  return parseInt(r, 10);
}

// best total of a hand and whether an ace still counts 11
function bjTotal(cards: string[]): { total: number; soft: boolean } {
  var total = 0;
  var aces = 0;
  for (var i = 0; i < cards.length; i++) {
    var v = bjValue(cards[i]);
    if (v === 11) aces++;
    total += v;
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }
  return { total: total, soft: aces > 0 };
}

function bjIsBlackjack(cards: string[]): boolean {
  return cards.length === 2 && bjTotal(cards).total === 21;
}

// what a hand gets back (stake included) against the dealer's final cards
function bjSettleHand(cards: string[], bet: number, dealer: string[]): { result: string; payout: number } {
  var me = bjTotal(cards).total;
  var dl = bjTotal(dealer).total;
  var myBj = bjIsBlackjack(cards);
  var dlBj = bjIsBlackjack(dealer);
  if (me > 21) return { result: 'bust', payout: 0 };
  if (myBj && !dlBj) return { result: 'blackjack', payout: bet + Math.floor((bet * 3) / 2) };
  if (dlBj && !myBj) return { result: 'lose', payout: 0 };
  if (myBj && dlBj) return { result: 'push', payout: bet };
  if (dl > 21 || me > dl) return { result: 'win', payout: bet * 2 };
  if (me === dl) return { result: 'push', payout: bet };
  return { result: 'lose', payout: 0 };
}

// the dealer draws to 17 and stands on all 17s
function bjDealerPlay(dealer: string[], draw: () => string): string[] {
  var out = dealer.slice();
  while (bjTotal(out).total < 17) out.push(draw());
  return out;
}

// ───────── table ─────────

function bjRandom(nk: nkruntime.Nakama): (max: number) => number {
  return function (max: number) {
    // two random bytes: fair for any shoe size up to 65536
    for (;;) {
      var hex = nk.uuidv4().replace(/-/g, '');
      var v = parseInt(hex.substr(0, 4), 16);
      var limit = 65536 - (65536 % max);
      if (v < limit) return v % max;
    }
  };
}

function bjDraw(nk: nkruntime.Nakama, state: BjState): string {
  // arrays inside the match state are assigned fresh, never changed in place (the runtime may
  // hand back a copy of a nested array, so push/pop on it would be lost)
  if (state.shoe.length < 20) state.shoe = bjNewShoe(bjRandom(nk));
  var shoe = state.shoe.slice();
  var card = shoe.pop() as string;
  state.shoe = shoe;
  return card;
}

function bjLabel(state: BjState): string {
  var free = 0;
  for (var i = 0; i < BJ_SEATS; i++) if (!state.seats[i]) free++;
  return JSON.stringify({ game: 'blackjack', free: free });
}

function blackjackMatchInit(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, params: { [key: string]: string }) {
  var seats: (BjSeat | null)[] = [];
  for (var i = 0; i < BJ_SEATS; i++) seats.push(null);
  var state: BjState = {
    seats: seats,
    dealer: [],
    reveal: false,
    shoe: bjNewShoe(bjRandom(nk)),
    phase: 'waiting',
    turn: -1,
    deadline: 0,
    presences: {},
    points: {},
    emptySince: Date.now(),
    round: 0,
  };
  return { state: state, tickRate: BJ_TICK, label: bjLabel(state) };
}

function blackjackMatchJoinAttempt(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: BjState, presence: nkruntime.Presence, metadata: { [key: string]: any }) {
  var n = 0;
  for (var k in state.presences) n++;
  if (n >= 30) return { state: state, accept: false, rejectMessage: 'table full' };
  return { state: state, accept: true };
}

function blackjackMatchJoin(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: BjState, presences: nkruntime.Presence[]) {
  for (var i = 0; i < presences.length; i++) {
    state.presences[presences[i].userId] = presences[i];
    state.points[presences[i].userId] = funPoints(nk, presences[i].userId);
  }
  bjBroadcast(dispatcher, state);
  return { state: state };
}

function blackjackMatchLeave(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: BjState, presences: nkruntime.Presence[]) {
  for (var i = 0; i < presences.length; i++) {
    delete state.presences[presences[i].userId];
    bjStandUp(nk, state, presences[i].userId);
  }
  dispatcher.matchLabelUpdate(bjLabel(state));
  bjBroadcast(dispatcher, state);
  return { state: state };
}

function bjSeatOf(state: BjState, userId: string): number {
  for (var i = 0; i < BJ_SEATS; i++) {
    var s = state.seats[i];
    if (s && s.userId === userId && !s.away) return i;
  }
  return -1;
}

// a player leaves their seat: a bet not dealt yet comes back, a dealt hand plays out as stand
function bjStandUp(nk: nkruntime.Nakama, state: BjState, userId: string): void {
  var i = bjSeatOf(state, userId);
  if (i < 0) return;
  var s = state.seats[i] as BjSeat;
  if (state.phase === 'waiting' || state.phase === 'betting' || s.cards.length === 0) {
    if (s.bet > 0) state.points[userId] = funAdjust(nk, userId, s.bet);
    state.seats[i] = null;
  } else {
    s.away = true;
  }
}

function bjInHand(s: BjSeat | null): boolean {
  return !!s && s.bet > 0 && s.cards.length > 0;
}

function bjNextTurn(state: BjState): void {
  for (var i = 0; i < BJ_SEATS; i++) {
    var s = state.seats[i];
    if (bjInHand(s) && !(s as BjSeat).done) {
      state.turn = i;
      state.deadline = Date.now() + BJ_TURN_MS;
      return;
    }
  }
  state.turn = -1;
  state.phase = 'dealer';
}

function bjDeal(nk: nkruntime.Nakama, state: BjState): void {
  state.round++;
  state.dealer = [];
  state.reveal = false;
  var any = false;
  for (var i = 0; i < BJ_SEATS; i++) {
    var s = state.seats[i];
    if (s && s.bet > 0) {
      s.cards = [];
      s.done = false;
      s.doubled = false;
      s.result = '';
      s.payout = 0;
      any = true;
    }
  }
  if (!any) {
    state.phase = 'waiting';
    return;
  }
  for (var round = 0; round < 2; round++) {
    for (var j = 0; j < BJ_SEATS; j++) {
      var p = state.seats[j];
      if (p && p.bet > 0) p.cards = p.cards.concat([bjDraw(nk, state)]);
    }
    state.dealer = state.dealer.concat([bjDraw(nk, state)]);
  }
  // dealer blackjack ends the round at once; a player blackjack waits for the settle
  if (bjIsBlackjack(state.dealer)) {
    for (var d = 0; d < BJ_SEATS; d++) {
      var q = state.seats[d];
      if (bjInHand(q)) (q as BjSeat).done = true;
    }
  } else {
    for (var b = 0; b < BJ_SEATS; b++) {
      var r = state.seats[b];
      if (bjInHand(r) && bjIsBlackjack((r as BjSeat).cards)) (r as BjSeat).done = true;
    }
  }
  state.phase = 'playing';
  bjNextTurn(state);
}

function bjFinishRound(nk: nkruntime.Nakama, state: BjState): void {
  state.reveal = true;
  var live = false;
  for (var i = 0; i < BJ_SEATS; i++) {
    var s = state.seats[i];
    if (bjInHand(s) && bjTotal((s as BjSeat).cards).total <= 21) live = true;
  }
  if (live && !bjIsBlackjack(state.dealer)) {
    state.dealer = bjDealerPlay(state.dealer, function () {
      return bjDraw(nk, state);
    });
  }
  for (var j = 0; j < BJ_SEATS; j++) {
    var p = state.seats[j];
    if (!bjInHand(p)) continue;
    var seat = p as BjSeat;
    var r = bjSettleHand(seat.cards, seat.bet, state.dealer);
    seat.result = r.result;
    seat.payout = r.payout;
    state.points[seat.userId] = r.payout > 0 ? funAdjust(nk, seat.userId, r.payout) : funPoints(nk, seat.userId);
  }
  state.phase = 'result';
  state.deadline = Date.now() + BJ_RESULT_MS;
}

function bjNewRound(state: BjState): void {
  for (var i = 0; i < BJ_SEATS; i++) {
    var s = state.seats[i];
    if (!s) continue;
    if (s.away) {
      state.seats[i] = null;
      continue;
    }
    s.bet = 0;
    s.cards = [];
    s.done = false;
    s.doubled = false;
    s.result = '';
    s.payout = 0;
  }
  state.dealer = [];
  state.reveal = false;
  state.turn = -1;
  state.phase = 'waiting';
}

function blackjackMatchLoop(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: BjState, messages: nkruntime.MatchMessage[]) {
  var changed = false;
  var now = Date.now();
  for (var m = 0; m < messages.length; m++) {
    var msg = messages[m];
    var userId = msg.sender.userId;
    var body: { [k: string]: any } = {};
    try {
      body = JSON.parse(nk.binaryToString(msg.data) || '{}');
    } catch (e) {}
    var err = '';
    try {
      err = bjHandle(nk, state, userId, msg.opCode, body);
    } catch (e) {
      err = String((e && (e as any).message) || e);
    }
    if (err) dispatcher.broadcastMessage(BJOP.ERROR, JSON.stringify({ code: err }), [msg.sender]);
    else changed = true;
  }

  // the clock
  if (state.phase === 'betting' && now >= state.deadline) {
    bjDeal(nk, state);
    changed = true;
  } else if (state.phase === 'playing') {
    var t = state.turn >= 0 ? state.seats[state.turn] : null;
    if (t && (t.away || now >= state.deadline)) {
      t.done = true; // away or out of time: stand
      bjNextTurn(state);
      changed = true;
    }
  }
  if (state.phase === 'dealer') {
    bjFinishRound(nk, state);
    changed = true;
  } else if (state.phase === 'result' && now >= state.deadline) {
    bjNewRound(state);
    changed = true;
  }
  if (changed) {
    dispatcher.matchLabelUpdate(bjLabel(state));
    bjBroadcast(dispatcher, state);
  }

  // close a table nobody watches
  var watchers = 0;
  for (var k in state.presences) watchers++;
  if (watchers > 0) state.emptySince = now;
  else if (now - state.emptySince > BJ_EMPTY_MS && state.phase === 'waiting') return null;
  return { state: state };
}

// One player's action. Returns an error code, or '' when it was applied.
function bjHandle(nk: nkruntime.Nakama, state: BjState, userId: string, op: number, body: { [k: string]: any }): string {
  var mine = bjSeatOf(state, userId);
  if (op === BJOP.SIT) {
    if (mine >= 0) return 'already seated';
    var seat = Math.floor(Number(body.seat));
    if (!(seat >= 0 && seat < BJ_SEATS) || state.seats[seat]) return 'seat taken';
    state.seats[seat] = { userId: userId, name: rxUsername(nk, userId), bet: 0, cards: [], doubled: false, done: false, away: false, result: '', payout: 0 };
    return '';
  }
  if (op === BJOP.LEAVE_SEAT) {
    if (mine < 0) return 'not seated';
    bjStandUp(nk, state, userId);
    return '';
  }
  if (mine < 0) return 'not seated';
  var s = state.seats[mine] as BjSeat;
  if (op === BJOP.BET) {
    if (state.phase !== 'waiting' && state.phase !== 'betting') return 'round in play';
    var amount = Math.floor(Number(body.amount));
    if (rxIndexOf(BJ_BETS, amount) === -1) return 'bad bet';
    if (s.bet + amount > 1000) return 'bad bet';
    var left = funAdjust(nk, userId, -amount);
    if (left < 0) return 'not enough fun points';
    state.points[userId] = left;
    s.bet += amount;
    if (state.phase === 'waiting') {
      state.phase = 'betting';
      state.deadline = Date.now() + BJ_BET_MS;
    }
    return '';
  }
  if (op === 67) {
    // clear my bet before the deal
    if (state.phase !== 'waiting' && state.phase !== 'betting') return 'round in play';
    if (s.bet > 0) state.points[userId] = funAdjust(nk, userId, s.bet);
    s.bet = 0;
    return '';
  }
  if (state.phase !== 'playing' || state.turn !== mine) return 'not your turn';
  if (op === BJOP.HIT) {
    s.cards = s.cards.concat([bjDraw(nk, state)]);
    if (bjTotal(s.cards).total >= 21) {
      s.done = true;
      bjNextTurn(state);
    } else state.deadline = Date.now() + BJ_TURN_MS;
    return '';
  }
  if (op === BJOP.STAND) {
    s.done = true;
    bjNextTurn(state);
    return '';
  }
  if (op === BJOP.DOUBLE) {
    if (s.cards.length !== 2) return 'cannot double';
    var after = funAdjust(nk, userId, -s.bet);
    if (after < 0) return 'not enough fun points';
    state.points[userId] = after;
    s.bet *= 2;
    s.doubled = true;
    s.cards = s.cards.concat([bjDraw(nk, state)]);
    s.done = true;
    bjNextTurn(state);
    return '';
  }
  return 'unknown';
}

function bjBroadcast(dispatcher: nkruntime.MatchDispatcher, state: BjState): void {
  var seats: any[] = [];
  for (var i = 0; i < BJ_SEATS; i++) {
    var s = state.seats[i];
    if (!s) {
      seats.push(null);
      continue;
    }
    var t = bjTotal(s.cards);
    seats.push({ userId: s.userId, name: s.name, bet: s.bet, cards: s.cards, total: t.total, soft: t.soft, done: s.done, doubled: s.doubled, away: s.away, result: s.result, payout: s.payout });
  }
  var dealer = state.reveal ? state.dealer : state.dealer.length ? [state.dealer[0], '??'] : [];
  var dt = bjTotal(state.reveal ? state.dealer : state.dealer.slice(0, 1));
  var left = state.deadline ? Math.max(0, state.deadline - Date.now()) : 0;
  for (var k in state.presences) {
    var p = state.presences[k];
    var view = {
      seats: seats,
      dealer: dealer,
      dealerTotal: state.dealer.length ? dt.total : 0,
      phase: state.phase,
      turn: state.turn,
      msLeft: state.phase === 'betting' || state.phase === 'playing' || state.phase === 'result' ? left : 0,
      round: state.round,
      bets: BJ_BETS,
      me: p.userId,
      points: state.points[p.userId] || 0,
    };
    dispatcher.broadcastMessage(BJOP.STATE, JSON.stringify(view), [p]);
  }
}

function blackjackMatchTerminate(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: BjState, graceSeconds: number) {
  // bets not dealt yet go back
  for (var i = 0; i < BJ_SEATS; i++) {
    var s = state.seats[i];
    if (s && s.bet > 0 && s.cards.length === 0) {
      try {
        funAdjust(nk, s.userId, s.bet);
      } catch (e) {}
    }
  }
  return { state: state };
}

function blackjackMatchSignal(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, tick: number, state: BjState, data: string) {
  return { state: state, data: '' };
}

// A table with a free seat, or a new one. Open tables are remembered in storage and checked
// directly (a new table can take a moment to show up in the match search).
function rpcBlackjackTable(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireUser(ctx);
  for (var attempt = 0; attempt < 3; attempt++) {
    var objs = nk.storageRead([{ collection: 'blackjack', key: 'tables', userId: RX.SYSTEM_USER }]);
    var ids: string[] = objs.length ? objs[0].value.ids || [] : [];
    var alive: string[] = [];
    for (var i = 0; i < ids.length; i++) {
      var m: nkruntime.Match | null = null;
      try {
        m = nk.matchGet(ids[i]);
      } catch (e) {}
      if (!m) continue;
      alive.push(ids[i]);
      try {
        var l = JSON.parse(m.label || '{}');
        if (l.game === 'blackjack' && l.free > 0) return JSON.stringify({ matchId: ids[i] });
      } catch (e) {}
    }
    var id = nk.matchCreate('blackjack', {});
    alive.push(id);
    try {
      nk.storageWrite([{ collection: 'blackjack', key: 'tables', userId: RX.SYSTEM_USER, value: { ids: alive.slice(-20) }, version: objs.length ? objs[0].version : '*', permissionRead: 0, permissionWrite: 0 }]);
      return JSON.stringify({ matchId: id });
    } catch (e) {
      // another player opened a table at the same moment: look again (this one closes by itself)
    }
  }
  throw rxError(ERR.FAILED_PRECONDITION, 'busy, try again');
}
