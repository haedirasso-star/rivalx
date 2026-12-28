// Dashboard: every match being played now, search by match id / email / wallet number / name,
// and a referee's live, read-only look inside a match: both hands, every move and its timing.
// Players are not told in the match; every look is written to the audit log, and nobody can look
// into a match he plays in.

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

// ---------------------------------------------------------------- the trail of a match

interface AlTrail {
  n: number;
  at: number;
  moves: number;
  round: number;
  hands: string[][];
  list: { [k: string]: any }[];
  away: number[]; // how many times each player left the app
}

function alHands(eng: any): string[][] {
  var out: string[][] = [[], []];
  if (eng.hands) for (var s = 0; s < 2; s++) for (var i = 0; i < eng.hands[s].length; i++) out[s].push(JSON.stringify(eng.hands[s][i]));
  return out;
}

function alPush(t: AlTrail, item: { [k: string]: any }): void {
  item.n = ++t.n;
  t.list.push(item);
  if (t.list.length > 300) t.list.shift();
}

// Called after every step of a game: writes down what changed, with the time it took. Kept in
// the match's memory only; players never receive it.
function alTrack(state: any): void {
  var e = state.engine;
  if (!e) return;
  var now = Date.now();
  var round = e.roundNo || e.round || e.gameNo || 1;
  var t: AlTrail = state.trail;
  if (!t) {
    state.trail = { n: 0, at: now, moves: e.moves, round: round, hands: alHands(e), list: [], away: [0, 0] };
    return;
  }
  if (e.moves === t.moves && round === t.round) return;
  var hands = alHands(e);
  if (round !== t.round) alPush(t, { at: now, k: 'round', round: round });
  else {
    var l = e.last;
    var item: { [k: string]: any } = { at: now, ms: now - t.at };
    if (l) {
      item.seat = l.seat;
      item.k = l.kind;
      if (l.card >= 0) item.card = l.card;
      if (l.a >= 0) item.tile = [l.a, l.b];
      if (l.kind === 'move') {
        item.from = l.from;
        item.to = l.to;
        item.hit = l.hit;
      }
      if (l.dice) item.dice = l.dice;
      if (l.kind === 'draw') {
        // which card or tile came from the stock
        var before = t.hands[l.seat].slice();
        for (var i = 0; i < hands[l.seat].length; i++) {
          var at = before.indexOf(hands[l.seat][i]);
          if (at >= 0) before.splice(at, 1);
          else item.got = JSON.parse(hands[l.seat][i]);
        }
      }
      if (l.kind === 'open' || l.kind === 'meld' || l.kind === 'add') {
        var gone: any[] = [];
        for (var g = 0; g < t.hands[l.seat].length; g++) if (hands[l.seat].indexOf(t.hands[l.seat][g]) < 0) gone.push(JSON.parse(t.hands[l.seat][g]));
        item.cards = gone;
      }
      alPush(t, item);
    } else if (e.lastSeat >= 0) {
      item.seat = e.lastSeat;
      item.k = 'throw';
      item.dice = e.dice;
      item.gain = e.lastGain;
      alPush(t, item);
    }
  }
  t.at = now;
  t.moves = e.moves;
  t.round = round;
  t.hands = hands;
}

// A player's app went to the background or came back.
function alMark(state: any, seat: number, kind: string): void {
  var t: AlTrail = state.trail;
  if (!t || state.ended) return;
  if (kind === 'away') t.away[seat]++;
  alPush(t, { at: Date.now(), seat: seat, k: kind });
}

// ---------------------------------------------------------------- the referee's look

// What these two have played against each other before: the same two again and again with the
// money always going one way is how balances are passed between accounts.
function alPair(nk: nkruntime.Nakama, a: string, b: string): { [k: string]: any } {
  var rows = chFind(nk, "value->>'status' = 'resolved' AND ((value->>'creatorId' = $1 AND value->>'opponentId' = $2) OR (value->>'creatorId' = $2 AND value->>'opponentId' = $1))", [a, b], 200);
  var out = { games: 0, wins: [0, 0], net: [0, 0] };
  for (var i = 0; i < rows.length; i++) {
    var c = rows[i].ch;
    var w = c.winnerId === a ? 0 : c.winnerId === b ? 1 : -1;
    if (w < 0) continue;
    out.games++;
    out.wins[w]++;
    out.net[w] += rxPrize(c.stake, 2) - c.stake;
    out.net[1 - w] -= c.stake;
  }
  return out;
}

function rpcAdminMatchView(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var me = rxRequireRole(ctx, nk, 'referee');
  var req = rxParse(payload || '{}');
  var id = String(req.matchId || '');
  if (!id) throw rxError(ERR.INVALID, 'matchId required');
  var data = '';
  try {
    data = nk.matchSignal(id, 'admin_view:' + me);
  } catch (e) {
    throw rxError(ERR.NOT_FOUND, 'match ended');
  }
  if (!data) throw rxError(ERR.NOT_FOUND, 'match ended');
  var v = rxParse(data);
  if (rxIndexOf(v.players || [], me) !== -1) throw rxError(ERR.PERMISSION, 'own match');
  if (!v.seen) {
    // written before anything is shown
    adAudit(nk, ctx, 'watch', { username: (v.names || []).join(' / '), note: String(v.game || '') + ' ' + id.split('.')[0] });
    try {
      nk.matchSignal(id, 'admin_seen:' + me);
    } catch (e) {}
  }
  if (req.open && v.players && v.players.length === 2) v.pair = alPair(nk, v.players[0], v.players[1]);
  return JSON.stringify(v);
}

// Shared by the games' match signal handlers.
function alSignal(state: any, view: { [k: string]: any } | null, game: string, data: string): string {
  var cut = data.indexOf(':');
  var what = cut < 0 ? data : data.substr(0, cut);
  var who = cut < 0 ? '' : data.substr(cut + 1);
  if (what === 'admin_seen') {
    if (!state.reviewers) state.reviewers = {};
    state.reviewers[who] = true;
    return 'ok';
  }
  if (what !== 'admin_view' || !who) return '';
  var out: { [k: string]: any } = {};
  if (view) for (var f in view) out[f] = view[f];
  var eng = state.engine;
  delete out.hand;
  delete out.otherHand;
  delete out.oppHand;
  if (eng && eng.hands) out.hands = eng.hands;
  if (eng && eng.taken !== undefined) out.taken = eng.taken;
  out.legal = [];
  out.game = game;
  out.names = state.names;
  out.players = state.players;
  out.challengeId = state.challengeId;
  out.stake = state.stake;
  out.prize = rxPrize(state.stake, 2);
  out.bots = state.bots || [false, false];
  out.started = !!eng;
  out.ended = state.ended;
  out.result = state.result || null;
  out.deadlineIn = Math.max(0, (state.deadline || 0) - Date.now());
  out.now = Date.now();
  out.timeouts = state.timeouts || [0, 0];
  out.gone = [];
  for (var s = 0; s < state.players.length; s++) out.gone.push(!!state.leftAt[state.players[s]]);
  // the table exactly as a spectator's app receives it: the dashboard opens the app's own table
  if (state.shown) {
    out.table = rxParse(state.shown.view);
    out.table.deadlineIn = out.deadlineIn;
    out.tableOp = state.shown.op;
  }
  out.trail = state.trail ? state.trail.list.slice(-120) : [];
  out.away = state.trail ? state.trail.away : [0, 0];
  out.seen = !!(state.reviewers && state.reviewers[who]);
  return JSON.stringify(out);
}
