// Live side of the app: watching matches in progress, the "live now" list, and the weekly
// winners board. Spectators see only what is public (never a player's hand) and cannot act.

var LV_MAX_WATCHERS = 60;
var LV_WEEKLY = 'weekly_wins';

interface LiveMatchState {
  players: string[];
  names: string[];
  avatars: string[];
  stake: number;
  ended: boolean;
  engine: any;
  watchers?: { [userId: string]: nkruntime.Presence };
  shown?: { op: number; view: string };
}

// Join attempt for someone who is not a player: they may watch a match that is being played.
function lvCanWatch(state: LiveMatchState): boolean {
  if (state.ended || !state.engine) return false;
  var n = 0;
  for (var k in state.watchers || {}) n++;
  return n < LV_MAX_WATCHERS;
}

// Adds watchers from a join; returns the presences that are players.
function lvJoin(state: LiveMatchState, presences: nkruntime.Presence[]): nkruntime.Presence[] {
  var players: nkruntime.Presence[] = [];
  if (!state.watchers) state.watchers = {};
  for (var i = 0; i < presences.length; i++) {
    if (rxIndexOf(state.players, presences[i].userId) === -1) state.watchers[presences[i].userId] = presences[i];
    else players.push(presences[i]);
  }
  return players;
}

function lvLeave(state: LiveMatchState, presences: nkruntime.Presence[]): nkruntime.Presence[] {
  var players: nkruntime.Presence[] = [];
  for (var i = 0; i < presences.length; i++) {
    if (state.watchers && state.watchers[presences[i].userId]) delete state.watchers[presences[i].userId];
    else players.push(presences[i]);
  }
  return players;
}

function lvWatcherCount(state: LiveMatchState): number {
  var n = 0;
  for (var k in state.watchers || {}) n++;
  return n;
}

// Sends the public view (seat 0's side, hands hidden) to everyone watching.
function lvSendWatchers(dispatcher: nkruntime.MatchDispatcher, state: LiveMatchState, op: number, view: { [k: string]: any }): void {
  var list: nkruntime.Presence[] = [];
  for (var k in state.watchers || {}) list.push((state.watchers as any)[k]);
  var pub: { [k: string]: any } = {};
  for (var f in view) pub[f] = view[f];
  var eng = state.engine;
  if (eng && eng.hands) {
    pub.handCounts = [eng.hands[0].length, eng.hands[1].length];
    pub.hand = [];
  }
  pub.taken = -1;
  pub.legal = [];
  pub.spectator = true;
  pub.watchers = list.length;
  var text = JSON.stringify(pub);
  state.shown = { op: op, view: text }; // the dashboard draws the same table from this
  if (list.length) dispatcher.broadcastMessage(op, text, list);
}

// The match label: what the "live now" list shows.
function lvLabel(game: string, state: LiveMatchState, challengeId: string, live: boolean): string {
  return JSON.stringify({ game: game, challenge: challengeId, live: live ? 1 : 0, names: state.names, avatars: state.avatars, stake: state.stake });
}

function rpcMatchesLive(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireUser(ctx);
  var req = rxParse(payload || '{}');
  var game = String(req.game || '');
  var out: { [k: string]: any }[] = [];
  var list = nk.matchList(100, true, null, 2, LV_MAX_WATCHERS + 2, null) || [];
  for (var i = 0; i < list.length; i++) {
    var lab = rxParse(list[i].label || '{}');
    if (!lab || lab.live !== 1) continue;
    if (game && lab.game !== game) continue;
    out.push({
      matchId: list[i].matchId,
      game: lab.game,
      names: lab.names || [],
      avatars: lab.avatars || [],
      stake: lab.stake || 0,
      prize: rxPrize(lab.stake || 0, 2),
      watchers: Math.max(0, list[i].size - 2),
    });
    if (out.length >= 30) break;
  }
  return JSON.stringify({ matches: out });
}

// ---------------------------------------------------------------- weekly winners

function lvEnsureBoards(nk: nkruntime.Nakama, logger: nkruntime.Logger): void {
  var ids = [LV_WEEKLY, PR.BOARD];
  for (var g in RX_GAMES) ids.push(LV_WEEKLY + '_' + g);
  for (var i = 0; i < ids.length; i++) {
    try {
      // wins this week; resets every Monday 00:00 UTC
      nk.leaderboardCreate(ids[i], true, 'descending' as nkruntime.SortOrder, 'increment' as nkruntime.Operator, '0 0 * * 1', {}, true);
    } catch (e) {
      logger.warn('leaderboard %s: %s', ids[i], String(e));
    }
  }
}

function lvRecordWin(nk: nkruntime.Nakama, logger: nkruntime.Logger, game: string, winnerId: string, prize: number): void {
  try {
    var name = rxUsername(nk, winnerId);
    nk.leaderboardRecordWrite(LV_WEEKLY, winnerId, name, 1, prize);
    if (RX_GAMES[game]) nk.leaderboardRecordWrite(LV_WEEKLY + '_' + game, winnerId, name, 1, prize);
  } catch (e) {
    logger.warn('weekly board: %s', String(e));
  }
}

function rpcTopPlayers(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireUser(ctx);
  var req = rxParse(payload || '{}');
  var game = String(req.game || '');
  var id = game && RX_GAMES[game] ? LV_WEEKLY + '_' + game : LV_WEEKLY;
  var res = nk.leaderboardRecordsList(id, [], 10);
  var recs = (res && res.records) || [];
  var ids: string[] = [];
  for (var i = 0; i < recs.length; i++) ids.push(recs[i].ownerId);
  var avatars: { [id: string]: string } = {};
  if (ids.length) {
    var users = nk.usersGetId(ids);
    for (var u = 0; u < users.length; u++) avatars[users[u].userId] = users[u].avatarUrl || '';
  }
  var out: { [k: string]: any }[] = [];
  for (var k = 0; k < recs.length; k++) {
    out.push({ rank: recs[k].rank, username: recs[k].username, avatar: avatars[recs[k].ownerId] || '', wins: recs[k].score, won: recs[k].subscore });
  }
  return JSON.stringify({ players: out });
}
