// What every table (domino, tawla, dice, cards) does when a phone drops off, comes back, or a
// player gives up. The money rules, in one place:
//   - a player whose connection drops has 3 minutes in all to come back; the game stops and
//     nobody's clock runs while the other one waits,
//   - only after that does the one who stayed win,
//   - both phones gone (usually the network or our server, not the players): the game waits
//     5 minutes, then both get their entry back,
//   - someone who never sat down loses nothing: both get their entry back,
//   - giving up is a button of its own, never a guess from a lost connection.

var TB = { AWAY_MS: 180000, OP_RESIGN: 91, OP_PHONE: 92 };

interface TableState {
  challengeId: string;
  players: string[];
  presences: { [userId: string]: nkruntime.Presence };
  joined: { [userId: string]: boolean };
  leftAt: { [userId: string]: number };
  timeouts: number[];
  deadline: number;
  bots?: boolean[];
  awayMax?: number;
  awayUsed?: number[];
  bothMs?: number;
  lastTick?: number;
  matchId?: string; // this match, as the challenge knows it
  unpaid?: { winnerId: string; reason: string; tries: number };
}

// Tests shorten the wait with RIVALX_AWAY_MS (only on a development server).
function tbInit(ctx: nkruntime.Context, state: TableState): void {
  state.matchId = ctx.matchId || '';
  var env = ctx.env || {};
  var ms = env['RIVALX_DEV'] === '1' ? parseInt(env['RIVALX_AWAY_MS'] || '0', 10) : 0;
  state.awayMax = ms > 0 ? ms : TB.AWAY_MS;
  state.awayUsed = [0, 0];
}

function tbAway(state: TableState, seat: number): void {
  var id = state.players[seat];
  if (state.leftAt[id]) return;
  state.leftAt[id] = Date.now();
  alMark(state, seat, 'away');
  state.timeouts[seat] = 0; // turns missed while the line was dying do not count
}

function tbBack(state: TableState, seat: number): void {
  var id = state.players[seat];
  var left = state.leftAt[id];
  if (!left) return;
  if (state.awayUsed) state.awayUsed[seat] += Math.max(0, Date.now() - left);
  delete state.leftAt[id];
  alMark(state, seat, 'back');
}

function tbJoin(state: TableState, presences: nkruntime.Presence[]): void {
  for (var i = 0; i < presences.length; i++) {
    var p = presences[i];
    state.presences[p.userId] = p;
    state.joined[p.userId] = true;
    tbBack(state, rxIndexOf(state.players, p.userId));
  }
}

// A phone that reconnects sits down again before the server notices that its old connection is
// dead. That late "left" is about the old connection and must not touch the new one.
function tbLeave(state: TableState, presences: nkruntime.Presence[]): void {
  for (var i = 0; i < presences.length; i++) {
    var p = presences[i];
    var now = state.presences[p.userId];
    if (!now || now.sessionId !== p.sessionId) continue;
    delete state.presences[p.userId];
    tbAway(state, rxIndexOf(state.players, p.userId));
  }
}

// Called every tick while the game is on. '' = go on, 'wait' = stopped for someone,
// 'void' = both gone too long, 'lost0'/'lost1' = that seat did not come back in time.
function tbTick(state: TableState, now: number, finished: boolean): string {
  var dt = state.lastTick ? Math.max(0, now - state.lastTick) : 0;
  state.lastTick = now;
  var away: number[] = [];
  var people = 0;
  for (var s = 0; s < state.players.length; s++) {
    if (state.bots && state.bots[s]) continue;
    people++;
    if (state.leftAt[state.players[s]]) away.push(s);
  }
  if (!away.length) {
    state.bothMs = 0;
    return '';
  }
  if (finished) return ''; // the result is known: it is paid whoever is watching
  state.deadline += dt;
  var max = state.awayMax || TB.AWAY_MS;
  if (people > 1 && away.length === people) {
    state.bothMs = (state.bothMs || 0) + dt;
    for (var i = 0; i < away.length; i++) state.leftAt[state.players[away[i]]] += dt; // nobody's time is used up
    return state.bothMs > (max * 5) / 3 ? 'void' : 'wait';
  }
  var seat = away[0];
  return tbWaitLeft(state, seat, now) <= 0 ? 'lost' + seat : 'wait';
}

function tbWaitLeft(state: TableState, seat: number, now: number): number {
  var left = state.leftAt[state.players[seat]];
  var used = (state.awayUsed ? state.awayUsed[seat] : 0) + (left ? now - left : 0);
  return Math.max(0, (state.awayMax || TB.AWAY_MS) - used);
}

// The phone says it went to the background (a call, another app) or came back. Returns true
// when the message was one of these.
function tbPhone(nk: nkruntime.Nakama, state: TableState, m: nkruntime.MatchMessage, seat: number): boolean {
  if (m.opCode !== TB.OP_PHONE) return false;
  if (rxParse(nk.binaryToString(m.data)).away === true) tbAway(state, seat);
  else tbBack(state, seat);
  return true;
}

// Added to every view: for each seat, how long the table still waits (-1 = here).
function tbWaits(state: TableState): number[] {
  var out: number[] = [];
  for (var s = 0; s < state.players.length; s++) out.push(state.leftAt[state.players[s]] ? tbWaitLeft(state, s, Date.now()) : -1);
  return out;
}

// Writes the result and moves the money, once. If the database does not answer, the match
// stays and tries again instead of leaving the money held.
function tbSettle(nk: nkruntime.Nakama, logger: nkruntime.Logger, state: TableState, winnerId: string, reason: string): void {
  try {
    var loaded = chLoad(nk, state.challengeId);
    var ch = loaded.ch;
    // Only the match both players paid for decides. A match opened for somebody whose entry was
    // then refused still knows the challenge, and must never touch its money.
    if (ch.status === 'live' && ch.matchId !== state.matchId) logger.warn('match %s is not the match of challenge %s: nothing is paid', state.matchId || '?', ch.id);
    else if (ch.status === 'live') {
      ch.status = winnerId ? 'resolved' : 'void';
      if (winnerId) ch.winnerId = winnerId;
      ch.resolvedBy = 'server:' + reason;
      ch.resolvedAt = Date.now();
      // the result and the money in one transaction: it can never be paid twice or half-paid
      chSettleAtomic(nk, logger, ch, loaded.version, winnerId || '', 'refund_void');
    }
    delete state.unpaid;
  } catch (e) {
    var tries = state.unpaid ? state.unpaid.tries + 1 : 1;
    state.unpaid = { winnerId: winnerId, reason: reason, tries: tries };
    logger.error('settle failed (%d) for %s: %s', tries, state.challengeId, String(e));
  }
}

// While the ended match lingers: true = keep it, the money has not moved yet.
function tbRetry(nk: nkruntime.Nakama, logger: nkruntime.Logger, state: TableState, tick: number, rate: number): boolean {
  if (!state.unpaid) return false;
  if (tick % (rate * 3) === 0) tbSettle(nk, logger, state, state.unpaid.winnerId, state.unpaid.reason);
  return !!state.unpaid && state.unpaid.tries < 200; // ten minutes
}

// ---------------------------------------------------------------- after a restart

// A live game whose match is gone (the server restarted in the middle): nobody can finish it,
// so both entries go back.
function chOrphan(nk: nkruntime.Nakama, ch: Challenge): boolean {
  if (ch.status !== 'live' || !ch.matchId || Date.now() - ch.acceptedAt < 20000) return false;
  // past any real game length the match is wedged: free the money even if it still lingers
  if (ch.acceptedAt && Date.now() - ch.acceptedAt > RX.MATCH_MAX_MS) return true;
  try {
    return !nk.matchGet(ch.matchId);
  } catch (e) {
    return false;
  }
}

// Challenges picked by the database, so the list works however many old ones there are.
function chFind(nk: nkruntime.Nakama, where: string, args: any[], limit: number): { ch: Challenge; version: string }[] {
  var rows = nk.sqlQuery(
    "SELECT value::text AS v, version FROM storage WHERE collection = '" + CH_COLLECTION + "' AND user_id = '" + RX.SYSTEM_USER + "' AND (" + where + ') ORDER BY create_time DESC LIMIT ' + limit,
    args
  );
  var out: { ch: Challenge; version: string }[] = [];
  for (var i = 0; i < rows.length; i++) out.push({ ch: JSON.parse(String(rows[i]['v'])) as Challenge, version: String(rows[i]['version']) });
  return out;
}

// Asked when the app opens or comes back: is a game of mine still going, or a search waiting?
function rpcActiveMatch(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  // give back entries held by games that died with a server restart, whoever they belong to
  var live = chFind(nk, "value->>'status' = 'live' AND value->>'matchId' <> ''", [], 200);
  var match: any = null;
  for (var i = 0; i < live.length; i++) {
    var c = live[i].ch;
    try {
      c = chApply(nk, logger, c, live[i].version);
    } catch (e) {}
    if (!match && c.status === 'live' && (c.creatorId === userId || c.opponentId === userId)) match = c;
  }
  var search = chFind(nk, "value->>'status' = 'open' AND value->>'creatorId' = $1", [userId], 1);
  return JSON.stringify({
    match: match ? { id: match.id, matchId: match.matchId, game: match.game, stake: match.stake, prize: rxPrize(match.stake, 2), rival: match.creatorId === userId ? match.opponentName : match.creatorName } : null,
    search: search.length ? { id: search[0].ch.id, game: search[0].ch.game, stake: search[0].ch.stake, invite: !!search[0].ch.inviteId } : null,
  });
}

// How a game ended, for a phone that was away at that moment.
function rpcMatchResult(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var key = String(rxParse(payload).matchId || '').substr(0, 120);
  var link = key ? nk.storageRead([{ collection: 'rx_match_ch', key: key, userId: RX.SYSTEM_USER }]) : [];
  if (!link.length) throw rxError(ERR.NOT_FOUND, 'match not found');
  var loaded = chLoad(nk, String(link[0].value['id']));
  var ch = loaded.ch;
  if (ch.creatorId !== userId && ch.opponentId !== userId) throw rxError(ERR.PERMISSION, 'not a player in this match');
  ch = chApply(nk, logger, ch, loaded.version);
  return JSON.stringify({
    status: ch.status,
    over: ch.status !== 'live',
    won: ch.winnerId ? ch.winnerId === userId : null,
    reason: String(ch.resolvedBy || '').replace('server:', ''),
    stake: ch.stake,
    prize: rxPrize(ch.stake, 2),
  });
}
