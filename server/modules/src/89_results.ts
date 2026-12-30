// The results: every slip is judged by the server's own clock, also while its player is away,
// and the player hears what came of it, with the number of the slip. The page of results and
// winners is read from the same slips; nothing is written twice.

var RS = { CLOCK: 'rx_clock', DAYS: 3, NOTE_SLIP: 140, NOTE_PRIZE: 141, SEEN: 'news' };

// The number printed on a slip: the same one the app draws.
function rsNo(p: { id: string; at: number }): string {
  var at = String(Math.floor(p.at)), sum = 0;
  while (at.length < 10) at = '0' + at;
  for (var i = 0; i < p.id.length; i++) sum += p.id.charCodeAt(i);
  return at.slice(-10) + (sum % 10);
}
function rsWhat(p: { legs?: any[]; h: string; a: string; market: string; score?: string }): string {
  if (p.legs) return 'قسيمة من ' + p.legs.length + ' مباريات';
  if (p.market.indexOf('race_') === 0) return (p.h ? p.h + '، ' : '') + p.a;
  return p.score ? p.h + ' ' + p.score + ' ' + p.a : p.h + ' × ' + p.a;
}

// What a slip's player reads, on the phone and in the list of notices. s: status, points, pays, no, what.
function rsText(c: { [k: string]: any }): { title: string; body: string } {
  var on = 'بطاقة رقم ' + c.no, what = c.what ? '\n' + c.what : '';
  switch (c.status) {
    case 'won':
      return { title: 'مبروك، بطاقتك ربحت', body: 'أضفنا ' + rxNum(c.pays) + ' نقطة إلى رصيدك من ' + on + what };
    case 'lost':
      return { title: 'ظهرت نتيجة بطاقتك', body: on + ' لم تربح هذه المرة' + what };
    case 'open':
      return { title: 'بطاقتك مقبولة', body: on + ' بانتظار النتيجة' + what };
  }
  var why: { [k: string]: string } = { price: 'تغيّر السعر', limit: 'تجاوزت الحد المسموح', match: 'خطأ في بيانات المباراة', late: 'لم تُراجع قبل البداية', refused: 'لم تقبلها الإدارة', nobody: 'لم يقبل أحد تحديك' };
  return { title: 'رجعت نقاطك', body: 'أعدنا ' + rxNum(c.points) + ' نقطة إلى رصيدك من ' + on + (why[c.why] ? '، ' + why[c.why] : '') + what };
}

// Never in the way of the verdict, which is already written.
function rsTell(nk: nkruntime.Nakama, userId: string, c: { [k: string]: any }): void {
  try {
    var t = rsText(c);
    c['title'] = t.title;
    c['body'] = t.body;
    rxNotify(nk, userId, 'slip', c, RS.NOTE_SLIP, null, true);
  } catch (e) {}
}
function rsSlip(nk: nkruntime.Nakama, userId: string, p: Prediction): void {
  rsTell(nk, userId, { id: p.id, no: rsNo(p), status: p.status, points: p.points, pays: p.status === 'won' ? p.pays : p.status === 'back' ? p.points : 0, what: rsWhat(p), why: p.note || p.why || '' });
}
// Both sides of a horse call, once it is judged.
function rsCall(nk: nkruntime.Nakama, c: Call, verdict: string, race: Race | null): void {
  clSlips(c, verdict, race).forEach(function (x) {
    var s = x.slip as any, asked = Number(s.asked) || 0;
    if (['won', 'lost', 'back'].indexOf(s.status) < 0) return;
    var alone = s.mine && !s.points;
    rsTell(nk, x.u, { id: s.id, no: s.no, status: s.status, points: s.points || asked, pays: s.status === 'won' ? s.pays : s.status === 'back' ? s.points || asked : 0, what: (c.h ? c.h + '، ' : '') + c.rname, why: alone ? 'nobody' : '' });
  });
}
// A game for dinars: the prize, or the stake that came back.
function rsGame(nk: nkruntime.Nakama, ch: Challenge, winnerId: string): void {
  if (!(ch.stake > 0)) return;
  try {
    var game = String(ch.game), no = String(ch.id).replace(/-/g, '').substr(0, 8).toUpperCase();
    ((ctLoad(nk).value['games'] as any[]) || []).forEach(function (g: any) { if (g.id === ch.game && g.name_ar) game = String(g.name_ar); });
    [ch.creatorId, ch.opponentId].forEach(function (u) {
      if (!u || (winnerId && u !== winnerId) || botIsBot(nk, u)) return;
      var rival = u === ch.creatorId ? ch.opponentName : ch.creatorName, amount = winnerId ? rxPrize(ch.stake, 2) : ch.stake;
      rxNotify(nk, u, 'prize', {
        id: ch.id, no: no, amount: amount, status: winnerId ? 'won' : 'back',
        title: winnerId ? 'مبروك، ربحت ' + game : 'رجع مبلغك',
        body: (winnerId ? 'أضفنا ' : 'أعدنا ') + rxNum(amount) + ' د.ع إلى رصيدك من ' + game + (rival ? ' ضد ' + rival : '') + '، بطاقة رقم ' + no,
      }, RS.NOTE_PRIZE, null, true);
    });
  } catch (e) {}
}

// ---------------------------------------------------------------- the clock

// The next moment something can be judged is kept in memory: while nothing waits, the clock does
// not touch the database at all.
function rsSoon(nk: nkruntime.Nakama, at: number): void {
  var due = Number(nk.localcacheGet('rs_due', 0)) || 0;
  if (due && at < due) nk.localcachePut('rs_due', at);
}
// Every two minutes, from the reset of an empty board: the runtime has no other timer.
// Challenges judged by the players' own reports: time decides even when nobody opens them, and
// the team hears of the ones that need a referee.
function rsLate(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama): void {
  var due = chFind(nk, "value->>'status' = 'live' AND COALESCE(value->>'matchId', '') = '' AND (value->>'reportDeadline')::bigint < $1", [Date.now()], 50);
  for (var i = 0; i < due.length; i++) {
    try {
      var ch = chApply(nk, logger, due[i].ch, due[i].version);
      if (ch.status === 'disputed') alTell(ctx, nk, logger, 'dispute', 'نتيجة تحتاج قرارك', ch.creatorName + ' و ' + ch.opponentName + ': واحد فقط كتب النتيجة، مباراة بـ ' + alMoney(ch.stake), ch.stake);
    } catch (e) {
      logger.warn('late challenge %s: %s', due[i].ch.id, String((e as any).message || e));
    }
  }
}

// In-app matches (dice, domino, tawla, cards) hold both stakes in escrow while they run. A server
// restart or a wedged match can leave a challenge 'live' with the money held and nobody to finish
// it. rpcActiveMatch frees these when a player opens the app; this frees them on the clock too, so
// the money never stays held just because no one reopened.
// Challenges nobody joined are the other half: the player closed the app or the invited friend
// never answered, and the entry stayed held for ever.
function rsStuck(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, awayMs: number): { freed: number; returned: number } {
  var freed = 0;
  var returned = 0;
  var live = chFind(nk, "value->>'status' = 'live' AND COALESCE(value->>'matchId', '') <> ''", [], 200);
  for (var i = 0; i < live.length; i++) {
    try {
      var stake = Number(live[i].ch.stake) || 0;
      var ch = chApply(nk, logger, live[i].ch, live[i].version);
      if (ch.status !== 'live') {
        freed++;
        returned += stake * 2;
      }
    } catch (e) {
      logger.warn('stuck match %s: %s', live[i].ch.id, String((e as any).message || e));
    }
  }
  var open = chFind(nk, "value->>'status' = 'open' AND (value->>'createdAt')::bigint < $1", [Date.now() - awayMs], 200);
  for (var o = 0; o < open.length; o++) {
    var c = open[o].ch;
    try {
      if (chAway(nk, c.id) < awayMs) continue;
      chCancel(nk, c, open[o].version, 'server:left_waiting');
      freed++;
      returned += Number(c.stake) || 0;
      if (c.stake > 0) rxNotify(nk, c.creatorId, 'unjoined', { id: c.id, amount: c.stake }, 104, null, true);
    } catch (e) {
      logger.warn('waiting challenge %s: %s', c.id, String((e as any).message || e));
    }
  }
  if (freed) logger.info('freed %d held entr(ies), returned %d', freed, returned);
  return { freed: freed, returned: returned };
}

// The treasurer's button: the same sweep at once (a player away for a minute counts as gone), and
// what is still held afterwards with the reason, so nobody pays back money that was simply lost.
function rpcAdminReleaseStuck(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'treasurer');
  var r = rsStuck(ctx, logger, nk, 60000);
  adAudit(nk, ctx, 'release_stuck', { amount: r.returned, note: 'freed ' + r.freed + ' · returned ' + r.returned });
  var left = chFind(nk, "value->>'status' IN ('open', 'live', 'disputed') AND (value->>'stake')::bigint > 0", [], 100);
  return JSON.stringify({ freed: r.freed, returned: r.returned, held: left.map(function (x) { return chHeld(x.ch); }) });
}

function chHeld(c: Challenge): { [k: string]: any } {
  return { id: c.id, game: c.game, status: c.status, stake: c.stake, held: c.status === 'open' ? c.stake : c.stake * 2, names: [c.creatorName, c.opponentName || c.inviteName || ''], at: c.acceptedAt || c.createdAt };
}

function rsClock(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, board: nkruntime.Leaderboard, reset: number): void {
  if (board.id !== RS.CLOCK) return;
  try {
    rsLate(ctx, logger, nk);
  } catch (e) {
    logger.warn('late challenges: %s', String((e as any).message || e));
  }
  try {
    rsStuck(ctx, logger, nk, RX.OPEN_AWAY_MS);
  } catch (e) {
    logger.warn('stuck matches: %s', String((e as any).message || e));
  }
  try {
    if (Number(nk.localcacheGet('rs_due', 0)) > Date.now() || nk.localcacheGet('rs_busy', 0)) return;
    nk.localcachePut('rs_busy', 1, 110);
    rsJudge(ctx, logger, nk);
  } catch (e) {
    logger.warn('results clock: %s', String((e as any).message || e));
  }
  nk.localcacheDelete('rs_busy');
}

function rsOpen(nk: nkruntime.Nakama): { u: string; p: Prediction }[] {
  return nk
    .sqlQuery("SELECT user_id::text AS u, value::text AS v FROM storage WHERE collection = '" + PR.LIST + "' AND value->>'status' IN ('open', 'review') ORDER BY (value->>'ts')::float8 LIMIT 3000", [])
    .map(function (r) { return { u: String(r['u']), p: JSON.parse(String(r['v'])) as Prediction }; });
}
function rsJudge(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama): void {
  var began = Date.now(), over = prOver(ctx), run = over ? 22 * 60000 : 0;
  nk.localcachePut('rs_due', began + 6 * 3600000); // what is placed from here on moves it earlier
  // when one is worth a look: at its time, then every turn for four hours, then twice an hour
  var look = function (at: number): number { return at > began ? at : began - at < 4 * 3600000 ? began : began - (began % 1800000) + 1800000; };
  var dueOf = function (p: Prediction): number {
    if (p.status === 'review') return look(p.ts * 1000);
    if (p.market.indexOf('race_') === 0) return look(p.ts * 1000 + run);
    var next = 0;
    (p.legs || [{ ts: p.ts } as any]).forEach(function (l: any) { if (l.st) return; var at = look(l.ts * 1000 + over); if (!next || at < next) next = at; });
    return next || began;
  };
  var calls = clAll(nk).filter(function (c) { return c.st !== 'done'; });
  if (calls.some(function (c) { return c.ts * 1000 <= began; })) {
    rcFeed(ctx, nk, logger); // asks for the official arrivals, as often as its own budget allows
    calls = clSweep(nk, logger);
  }
  var done: { [u: string]: boolean } = {}, turn = false;
  rsOpen(nk).forEach(function (x) {
    var first = x.p.status === 'review' ? x.p.ts * 1000 : x.p.ts * 1000 + (x.p.market.indexOf('race_') === 0 ? run : over);
    if (done[x.u] || first > began || Date.now() - began > 45000) return;
    done[x.u] = turn = true;
    try {
      prCatchUp(ctx, logger, nk, x.u, true);
    } catch (e) {
      logger.warn('results of %s: %s', x.u, String((e as any).message || e));
    }
  });
  if (turn) lmSettle(ctx, nk, 'football', 8);
  rsOpen(nk).forEach(function (x) { rsSoon(nk, dueOf(x.p)); });
  calls.forEach(function (c) { rsSoon(nk, c.ts * 1000 > began ? c.ts * 1000 : look(c.ts * 1000 + run)); });
}

// ---------------------------------------------------------------- the page

// The last three days: every match somebody predicted, every race that finished, and who won.
function rsPage(ctx: nkruntime.Context, nk: nkruntime.Nakama): any {
  var kept = nk.localcacheGet('rs_page', '');
  if (kept) return JSON.parse(String(kept));
  var dev = !!ctx.env && ctx.env['RIVALX_DEV'] === '1', since = Math.floor(Date.now() / 1000) - RS.DAYS * 86400;
  // the accounts of the live check are nobody's winners
  var ask = function (collection: string): { u: string; name: string; v: any }[] {
    return nk
      .sqlQuery(
        "SELECT s.user_id::text AS u, u.username AS name, s.value::text AS v FROM storage s JOIN users u ON u.id = s.user_id WHERE s.collection = $1 AND s.value->>'status' IN ('won', 'lost', 'back') AND (s.value->>'ts')::float8 > $2" +
          (dev ? '' : " AND COALESCE(u.email, '') NOT LIKE '%@rivalx.test'") + " ORDER BY (s.value->>'ts')::float8 DESC LIMIT 600",
        [collection, since]
      )
      .map(function (r) { return { u: String(r['u']), name: String(r['name']), v: JSON.parse(String(r['v'])) }; });
  };
  var games: { [id: string]: any } = {}, winners: any[] = [];
  var game = function (m: any, id: string): any {
    if (!games[id]) games[id] = { id: id, ts: m.ts, lg: m.lg, h: m.h, a: m.a, score: '', slips: 0, won: 0, paid: 0, top: [] };
    if (m.score) games[id].score = m.score;
    return games[id];
  };
  var count = function (g: any, status: string, w: any): void {
    g.slips++;
    if (status !== 'won') return;
    g.won++;
    g.paid += w.pays;
    g.top.push(w);
  };
  ask(PR.LIST).forEach(function (r) {
    var p = r.v as Prediction, w = { u: r.u, name: r.name, no: rsNo(p), points: p.points, pays: p.pays, price: p.price, what: rsWhat(p), kind: p.legs ? 'combo' : p.market.indexOf('race_') === 0 ? 'race' : 'single', ts: p.ts };
    if (p.legs) p.legs.forEach(function (l) { if (l.score) game(l, l.match); });
    else if (w.kind === 'single' && p.score) count(game(p, p.match), p.status, w);
    if (p.status === 'won') winners.push(w);
  });
  // finished matches nobody predicted, each checked: the list also calls a cancelled one finished
  try {
    prMatches(ctx, nk).filter(function (m) { return ['FT', 'AET', 'PEN'].indexOf(m.st) >= 0 && m.ts > since && !games[m.id]; }).slice(0, 15).forEach(function (m) {
      var known = String(nk.localcacheGet('rs_score_' + m.id, '')), r = known ? null : prResult(ctx, nk, m.id);
      if (!known) {
        known = r && r.h >= 0 ? r.h + ' - ' + r.a : '-';
        nk.localcachePut('rs_score_' + m.id, known, r ? 6 * 3600 : 600);
      }
      if (known !== '-') game({ ts: m.ts, lg: m.lg, h: m.h.n, a: m.a.n, score: known }, m.id);
    });
  } catch (e) {}
  var races: { [id: string]: any } = {}, byName: { [k: string]: any } = {};
  rcAll(nk).forEach(function (r) {
    if (r.hidden || r.st !== 'done' || r.ts <= since) return;
    byName[r.name + '|' + r.ts] = races[r.id] = { id: r.id, ts: r.ts, name: r.name, no: rcNo(r), track: r.track, arr: rcArrival(r).slice(0, 5), slips: 0, won: 0, paid: 0, top: [] };
  });
  ask(CL.SLIPS).forEach(function (r) {
    var s = r.v, w = { u: r.u, name: r.name, no: s.no, points: s.points, pays: s.pays, price: s.price, what: (s.h ? s.h + '، ' : '') + s.rname, kind: 'race', ts: s.ts }, g = byName[s.rname + '|' + s.ts];
    if (!(s.points > 0)) return;
    if (g) count(g, s.status, w);
    if (s.status === 'won') winners.push(w);
  });
  var rows = function (o: { [k: string]: any }): any[] {
    return Object.keys(o).map(function (k) { o[k].top.sort(function (a: any, b: any) { return b.pays - a.pays; }); o[k].top = o[k].top.slice(0, 5); return o[k]; }).sort(function (a, b) { return b.ts - a.ts; }).slice(0, 60);
  };
  winners.sort(function (a, b) { return b.ts - a.ts || b.pays - a.pays; });
  var page = { football: rows(games), races: rows(races), winners: winners.slice(0, 50) };
  nk.localcachePut('rs_page', JSON.stringify(page), dev ? 1 : 45);
  return page;
}
// Marks what is mine; nobody gets anybody's account id.
function rsFor(page: any, me: string): any {
  var mark = function (l: any[]): any[] { return l.map(function (w) { var o: any = { me: w.u === me }; for (var k in w) if (k !== 'u') o[k] = w[k]; return o; }); };
  var games = function (l: any[]): any[] { return l.map(function (g) { g.top = mark(g.top); return g; }); };
  return { days: RS.DAYS, football: games(page.football), races: games(page.races), winners: mark(page.winners) };
}
function rpcResultsHome(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  return JSON.stringify(rsFor(rsPage(ctx, nk), rxRequireUser(ctx)));
}
// For the dashboard, with how many slips still wait for their result.
function rpcAdminResults(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'content');
  if (rxParse(payload || '{}').now === true) rsJudge(ctx, logger, nk);
  var out = rsFor(rsPage(ctx, nk), ''), now = Date.now(), open = rsOpen(nk);
  out.waiting = open.filter(function (x) { return x.p.status === 'open'; }).length;
  out.late = open.filter(function (x) { return x.p.status === 'open' && !x.p.legs && x.p.ts * 1000 + 4 * 3600000 < now; }).length;
  out.push = !!nk.localcacheGet('rx_fcm_sa', '');
  return JSON.stringify(out);
}

// ---------------------------------------------------------------- the player's notices

// {} my last notices and how many are new; {seen: true} I have looked.
function rpcMyNews(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var me = rxRequireUser(ctx), q = rxParse(payload || '{}');
  if (q.seen === true) nk.storageWrite([{ collection: PUSH_COLLECTION, key: RS.SEEN, userId: me, value: { at: Date.now() }, permissionRead: 0, permissionWrite: 0 }]);
  var had = nk.storageRead([{ collection: PUSH_COLLECTION, key: RS.SEEN, userId: me }]), seen = had.length ? Number((had[0].value as any).at) : 0;
  var rows = nk.sqlQuery("SELECT id::text AS id, subject, content::text AS c, (extract(epoch FROM create_time) * 1000)::float8 AS at FROM notification WHERE user_id = $1 ORDER BY create_time DESC LIMIT 60", [me]);
  var items: any[] = [], fresh = 0;
  for (var i = 0; i < rows.length; i++) {
    var c: any = {}, at = Number(rows[i]['at']);
    try { c = JSON.parse(String(rows[i]['c'])); } catch (e) {}
    var t = pushText(String(rows[i]['subject']), c);
    if (!t) continue;
    var isNew = at > seen;
    if (isNew) fresh++;
    items.push({ id: rows[i]['id'], kind: rows[i]['subject'], status: c.status || '', ref: c.id || '', title: t.title, body: t.body, at: at, fresh: isNew });
  }
  return JSON.stringify({ items: items, unread: fresh });
}

// ---------------------------------------------------------------- the source of a match page

// The feed takes its match pages from ESPN, under the same id. Its own site refuses servers, so
// the score and the goals are read there, in the shape of the feed's page (scripts/details.mjs).
// Ids of six or nine digits are ESPN's; the seven-digit ones belong to another service.
function rsSource(ctx: nkruntime.Context, nk: nkruntime.Nakama, id: string): any {
  if (!/^(\d{6}|\d{9})$/.test(id)) return null;
  var env = ctx.env || {}, dev = env['RIVALX_DEV'] === '1' && env['RIVALX_FEED_BASE'];
  try {
    var res = nk.httpRequest((dev ? env['RIVALX_FEED_BASE'] + '/espn' : 'https://site.api.espn.com/apis/site/v2/sports/soccer/all') + '/summary?event=' + id, 'get', { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, '', 8000);
    return res.code === 200 ? rsPageOf(id, JSON.parse(res.body)) : null;
  } catch (e) {
    return null;
  }
}
function rsPageOf(id: string, s: any): any {
  var head = (s && s.header) || {}, comp = (head.competitions || [])[0] || {}, status = comp.status || {}, type = status.type || {};
  if (String(head.id || comp.id || '') !== id) return null;
  var side = function (w: string): any { return (comp.competitors || []).filter(function (c: any) { return c.homeAway === w; })[0] || null; };
  var home = side('home'), away = side('away');
  if (!home || !away || !type.state) return null;
  var num = function (v: any): number | null { var n = Number(v !== null && typeof v === 'object' ? v.value : v); return v === undefined || v === null || v === '' || isNaN(n) ? null : n; };
  var hid = String(home.id || (home.team || {}).id || '');
  var ev: any[] = [];
  (s.keyEvents || []).forEach(function (e: any) {
    var t = (String((e.type || {}).type || '') + ' ' + String((e.type || {}).text || '')).toLowerCase();
    var k = /own.?goal/.test(t) ? 'og' : /penalty.*(miss|saved)/.test(t) ? 'pm' : /goal|penalty.*scored/.test(t) ? 'goal' : /red|second yellow/.test(t) ? 'red' : /yellow/.test(t) ? 'yellow' : /substitution/.test(t) ? 'sub' : '';
    if (!k) return;
    var ps = (e.participants || []).map(function (p: any) { return String((p.athlete || {}).displayName || ''); });
    ev.push({ min: String((e.clock || {}).displayValue || ''), t: k, s: e.team && e.team.id ? (String(e.team.id) === hid ? 'h' : 'a') : '', p: ps[0] || '', p2: ps[1] || undefined });
  });
  return { id: Number(id), st: String(type.state), detail: String(type.shortDetail || type.detail || ''), clock: String(status.displayClock || ''), score: [num(home.score), num(away.score)], ev: ev };
}
