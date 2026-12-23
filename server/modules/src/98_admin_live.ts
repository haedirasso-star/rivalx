// Dashboard: every match being played now, search by match id / email / wallet number / name,
// and a live, read-only look inside a match (what a spectator sees: never a player's hand).

function alUserIds(nk: nkruntime.Nakama, q: string): string[] {
  var t = String(q || '').trim();
  if (!t) return [];
  if (t.indexOf('@') > 0) {
    var byMail = axUserIdByEmail(nk, t.toLowerCase());
    return byMail ? [byMail] : [];
  }
  var one = plFind(nk, t);
  return one ? [one.userId] : [];
}

function alMatchRow(nk: nkruntime.Nakama, m: nkruntime.Match): { [k: string]: any } | null {
  var lab = rxParse(m.label || '{}');
  if (!lab || !lab.game) return null;
  var ch: Challenge | null = null;
  if (lab.challenge) {
    try {
      ch = chLoad(nk, String(lab.challenge)).ch;
    } catch (e) {}
  }
  var ids = ch ? [ch.creatorId, ch.opponentId] : [];
  return {
    matchId: m.matchId,
    game: lab.game,
    live: lab.live === 1,
    challengeId: lab.challenge || '',
    names: lab.names || [],
    players: ids,
    bots: botFlags(nk, ids),
    stake: lab.stake || 0,
    prize: rxPrize(lab.stake || 0, 2),
    startedAt: ch ? ch.acceptedAt || 0 : 0,
    online: m.size,
  };
}

function rpcAdminLive(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'referee');
  var req = rxParse(payload || '{}');
  var q = String(req.q || '').trim();
  var list = nk.matchList(300, true, null, 0, 1000, null) || [];
  var rows: { [k: string]: any }[] = [];
  for (var i = 0; i < list.length; i++) {
    var r = alMatchRow(nk, list[i]);
    if (r) rows.push(r);
  }
  var who: string[] = [];
  var found: { [k: string]: any } | null = null;
  if (q) {
    who = alUserIds(nk, q);
    var keep: { [k: string]: any }[] = [];
    for (var k = 0; k < rows.length; k++) {
      var row = rows[k];
      var hit = row.matchId === q || row.matchId.split('.')[0] === q || row.challengeId === q;
      for (var w = 0; w < who.length; w++) if (rxIndexOf(row.players, who[w]) !== -1) hit = true;
      if (hit) keep.push(row);
    }
    rows = keep;
    if (who.length) {
      // the player's last games, when they are not playing now
      var recent: { [k: string]: any }[] = [];
      var objs = chFind(nk, "value->>'creatorId' = $1 OR value->>'opponentId' = $1", [who[0]], 100);
      for (var o = 0; o < objs.length; o++) {
        var c = objs[o].ch;
        if (c.creatorId !== who[0] && c.opponentId !== who[0]) continue;
        recent.push({ id: c.id, game: c.game, stake: c.stake, status: c.status, winner: c.winnerId === who[0] ? 'me' : c.winnerId ? 'other' : '', vs: c.creatorId === who[0] ? c.opponentName || '' : c.creatorName || '', at: c.resolvedAt || c.acceptedAt || c.createdAt, matchId: c.matchId || '' });
      }
      recent.sort(function (a, b) {
        return b.at - a.at;
      });
      found = { userId: who[0], username: rxUsername(nk, who[0]), playing: rows.length > 0, recent: recent.slice(0, 15) };
    }
  }
  rows.sort(function (a, b) {
    return (b.live ? 1 : 0) - (a.live ? 1 : 0) || b.stake - a.stake;
  });
  return JSON.stringify({ matches: rows.slice(0, 200), total: rows.length, player: found });
}

// The public view of one match, asked from the match itself (match signal).
function rpcAdminMatchView(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'referee');
  var id = String(rxParse(payload || '{}').matchId || '');
  if (!id) throw rxError(ERR.INVALID, 'matchId required');
  var data = '';
  try {
    data = nk.matchSignal(id, 'admin_view');
  } catch (e) {
    throw rxError(ERR.NOT_FOUND, 'match ended');
  }
  return data || '{}';
}

// Shared by the three games' match signal handlers: the spectator view, hands hidden.
function alSignalView(state: { engine: any; players: string[]; names: string[]; stake: number; ended: boolean; result?: any; bots?: boolean[]; deadline?: number }, view: { [k: string]: any } | null, game: string): string {
  var out: { [k: string]: any } = {};
  if (view) for (var f in view) out[f] = view[f];
  var eng = state.engine;
  if (eng && eng.hands) {
    out.handCounts = [eng.hands[0].length, eng.hands[1].length];
    out.hand = [];
  }
  out.legal = [];
  out.game = game;
  out.names = state.names;
  out.stake = state.stake;
  out.bots = state.bots || [false, false];
  out.started = !!eng;
  out.ended = state.ended;
  out.result = state.result || null;
  out.deadlineIn = Math.max(0, (state.deadline || 0) - Date.now());
  return JSON.stringify(out);
}
