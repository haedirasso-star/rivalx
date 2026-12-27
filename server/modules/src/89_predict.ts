// Free football predictions, for fun. Points are given, never sold; they cannot be sent,
// withdrawn or turned into dinars, and nothing in this file touches a wallet.
//   - 1,000 points every day (Baghdad day), added the first time the player looks,
//   - only before kick-off, at the price the server works out itself,
//   - judged from the real result after the match; a match that was not played gives them back.

var PR = {
  DAILY: 1000,
  MIN: 10,
  MAX_OPEN: 30,
  FEED: 'https://cdn.totv.app',
  // the feed's own backup: the match list only
  FEED_BACKUP: 'https://haedirasso-star.github.io/totv-sports',
  LIST: 'predictions',
  PTS: 'pred_points',
  FEED_CACHE: 'pred_feed',
  BOARD: 'weekly_points',
};

interface Prediction {
  id: string;
  match: string;
  ts: number; // kick-off, seconds
  lg: string;
  h: string;
  a: string;
  market: string;
  pick: string;
  points: number;
  price: number;
  pays: number;
  status: string; // review | open | won | lost | back
  why?: string; // given back before it counted: refused | late
  note?: string; // why the team refused it: price | limit | match | other
  score?: string;
  rno?: number; // a race: its number, course, the horse's jockey and the arrival
  track?: string;
  j?: string;
  arr?: Arrived[];
  legs?: CpLeg[]; // a coupon: its matches
  at: number;
}

function prDay(): number {
  return Math.floor((Date.now() + 3 * 3600000) / 86400000);
}

function prPoints(nk: nkruntime.Nakama, userId: string): { points: number; day: number; version: string } {
  var r = nk.storageRead([{ collection: PR.PTS, key: 'main', userId: userId }]);
  if (!r.length) return { points: 0, day: 0, version: '*' };
  return { points: Number(r[0].value['points']) || 0, day: Number(r[0].value['day']) || 0, version: r[0].version };
}
function prPointsWrite(userId: string, points: number, day: number, version: string): nkruntime.StorageWriteRequest {
  return { collection: PR.PTS, key: 'main', userId: userId, value: { points: Math.max(0, Math.round(points)), day: day }, version: version, permissionRead: 1, permissionWrite: 0 };
}

// The football feed, kept for a short while so a busy evening asks for it once a minute.
function prFeed(ctx: nkruntime.Context, nk: nkruntime.Nakama, path: string, keepSec: number, trim: (d: any) => any, as?: string): any {
  var key = (as || '') + path.replace(/\W/g, '_');
  var had = nk.storageRead([{ collection: PR.FEED_CACHE, key: key, userId: RX.SYSTEM_USER }]);
  if (had.length && Date.now() - Number(had[0].value['at']) < keepSec * 1000) return had[0].value['d'];
  var env = ctx.env || {};
  var base = env['RIVALX_DEV'] === '1' && env['RIVALX_FEED_BASE'] ? env['RIVALX_FEED_BASE'] : PR.FEED;
  var bases = base === PR.FEED && path === 'matches.json' ? [base, PR.FEED_BACKUP] : [base];
  for (var i = 0; i < bases.length; i++) {
    try {
      var res = nk.httpRequest(bases[i] + '/' + path + '?b=' + Math.floor(Date.now() / 60000), 'get', {}, '', 7000);
      if (res.code === 200) {
        var d = trim(JSON.parse(res.body));
        nk.storageWrite([{ collection: PR.FEED_CACHE, key: key, userId: RX.SYSTEM_USER, value: { at: Date.now(), d: d }, permissionRead: 0, permissionWrite: 0 }]);
        return d;
      }
      if (res.code === 404 && bases.length === 1) break;
    } catch (e) {}
  }
  // a match page the feed does not give to servers is read where the feed itself reads it
  var one = /^m\/(\d+)\.json$/.exec(path), page = one ? rsSource(ctx, nk, one[1]) : null;
  if (page) {
    var told = trim(page);
    nk.storageWrite([{ collection: PR.FEED_CACHE, key: key, userId: RX.SYSTEM_USER, value: { at: Date.now(), d: told }, permissionRead: 0, permissionWrite: 0 }]);
    return told;
  }
  // a result read once stays known after its page is taken down: a lost prediction cannot wait it out
  return had.length ? had[0].value['d'] : null;
}

// The football pages of the web app: a browser may not read the feed itself, so it comes
// through here. Only these four kinds of page, kept for a moment for everybody.
function rpcFeedGet(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireUser(ctx);
  var path = String(rxParse(payload).path || '');
  var keep = path === 'matches.json' ? 60 : path === 'live/live.json' ? 10 : /^m\/\d{1,12}\.json$/.test(path) ? 20 : /^standings\/\d{1,6}\.json$/.test(path) ? 600 : 0;
  if (!keep) throw rxError(ERR.INVALID, 'no such page');
  var d = prFeed(ctx, nk, path, keep, function (x) { return x; }, 'raw_');
  if (!d) throw rxError(ERR.NOT_FOUND, 'not found');
  return JSON.stringify({ d: d });
}

function prMatches(ctx: nkruntime.Context, nk: nkruntime.Nakama): any[] {
  var list = prFeed(ctx, nk, 'matches.json', 60, function (d) {
    return (d.matches || []).map(function (m: any) {
      return { id: String(m.id), lg: String(m.lg), ts: Number(m.ts) || 0, st: String(m.st || ''), h: { id: String(m.h.id || ''), n: m.h.ar || m.h.n || '', e: m.h.n || '' }, a: { id: String(m.a.id || ''), n: m.a.ar || m.a.n || '', e: m.a.n || '' } };
    });
  });
  if (!list) throw rxError(ERR.INTERNAL, 'matches are not available now');
  return list;
}

// The whistle closes a match: at its time in the list, or before it when the live scores already
// have it on.
function prStarted(ctx: nkruntime.Context, nk: nkruntime.Nakama, m: any): boolean {
  if (m.st !== 'NS' || m.ts * 1000 <= Date.now()) return true;
  if (m.ts * 1000 - Date.now() > 3 * 3600000) return false;
  var live = prFeed(ctx, nk, 'live/live.json', 10, function (d) {
    return { g: (d.games || d.matches || []).map(function (g: any) { return { ts: Number(g.ts) || 0, st: String(g.st || ''), h: String((g.h || {}).n || ''), a: String((g.a || {}).n || '') }; }) };
  }, 'on_');
  return !!live && live.g.some(function (g: any) {
    return (g.st === 'in' || g.st === 'post') && Math.abs(g.ts - m.ts) < 3 * 3600 && roSame(g.h, m.h.e) >= 0.5 && roSame(g.a, m.a.e) >= 0.5;
  });
}

function prMatch(ctx: nkruntime.Context, nk: nkruntime.Nakama, id: string): any {
  var list = prMatches(ctx, nk);
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  throw rxError(ERR.NOT_FOUND, 'match not found');
}

// The phone's own name for one press: the same press sent twice is one prediction.
function prRid(q: any, must: boolean): string {
  var rid = String(q.rid || '');
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(rid)) return rid;
  if (must || rid) throw rxError(ERR.INVALID, 'bad request number');
  return '';
}
function prAgain(nk: nkruntime.Nakama, userId: string, id: string): string {
  var had = nk.storageRead([{ collection: PR.LIST, key: id, userId: userId }]);
  return had.length ? JSON.stringify({ ok: true, again: true, points: prPoints(nk, userId).points, item: had[0].value }) : '';
}
// A match is looked up once it can be over (a development server may look at once).
function prOver(ctx: nkruntime.Context): number {
  return ctx.env && ctx.env['RIVALX_DEV'] === '1' && ctx.env['RIVALX_FEED_BASE'] ? 0 : 100 * 60000;
}
function prResult(ctx: nkruntime.Context, nk: nkruntime.Nakama, match: string): OmResult | null {
  var page = prFeed(ctx, nk, 'm/' + match + '.json', 120, function (d) { return { r: omResult(d) }; });
  return page ? page.r : null;
}

// The price a player gets: ours, a little lower where too many went the same way.
function prPriceNow(ctx: nkruntime.Context, nk: nkruntime.Nakama, m: any, market: string, pick: string, plain?: boolean): number {
  // names every object has ("constructor") are not markets, whatever a changed app sends
  if (!/^[a-z0-9_]{2,20}$/.test(market) || pick.length > 40 || (({} as any)[market]) !== undefined || (({} as any)[pick]) !== undefined) throw rxError(ERR.INVALID, 'no such pick');
  var price = prPriceBase(ctx, nk, m, market, pick);
  if (typeof price !== 'number' || !isFinite(price) || price <= 1) throw rxError(ERR.INVALID, 'no such pick');
  if (roOn(ctx) && roLeagueOf(ctx, nk, m)) price = lmCut(price, lmSettings(nk).cut);
  if (!price) throw rxError(ERR.FAILED_PRECONDITION, 'no price from the bookmaker');
  if (plain) return price;
  var l = lmLoads(nk, [m.id]);
  return l.of[m.id] ? lmShade(price, l.of[m.id][market + '|' + pick] || 0, l.cap) : price;
}
function prPriceBase(ctx: nkruntime.Context, nk: nkruntime.Nakama, m: any, market: string, pick: string): number {
  if (!/^\w+$/.test(m.lg)) throw rxError(ERR.INVALID, 'bad league');
  if (roExactOn(ctx, nk)) return roExact(ctx, nk, m, market, pick);
  var real = roOn(ctx) ? roMatch(ctx, nk, m, roLeagues(prMatches(ctx, nk)).length) : null;
  if (real) {
    var exact = real.x[market] && real.x[market][pick];
    var fitted = omPrice(omChance(market, pick, real.s[0], real.s[1]));
    if (exact || fitted) return exact || fitted;
    throw rxError(ERR.INVALID, 'no such pick');
  }
  var std = prFeed(ctx, nk, 'standings/' + m.lg + '.json', 1800, function (d) {
    return { groups: (d.groups || []).map(function (g: any) {
      return { rows: (g.rows || []).map(function (r: any) { return { id: r.id, p: r.p, gf: r.gf, ga: r.ga, gd: r.gd, pts: r.pts }; }) };
    }) };
  });
  var l = omStrength(m.id, m.h.id, m.a.id, std);
  var price = omPrice(omChance(market, pick, l[0], l[1]));
  if (!price) throw rxError(ERR.INVALID, 'no such pick');
  return price;
}

// Judges what can be judged for one player, and gives today's points.
function prCatchUp(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, userId: string, away?: boolean): { list: Prediction[]; points: number; gave: number } {
  var objs = nk.storageList(userId, PR.LIST, 100).objects || [];
  var now = Date.now();
  // still in review at the kick-off: it does not count, the points come back
  var late = objs.filter(function (o) { return (o.value as any).status === 'review' && Number((o.value as any).ts) * 1000 <= now; });
  if (late.length) {
    late.forEach(function (o) { rvDecide(nk, userId, o.key, false, 'late'); });
    objs = nk.storageList(userId, PR.LIST, 100).objects || [];
  }
  var over = prOver(ctx);
  var asked: { [id: string]: OmResult | null } = {};
  var fetched = 0;
  var result = function (match: string): OmResult | null | undefined {
    if (!(match in asked)) {
      if (fetched++ >= 8) return undefined; // the rest next time
      asked[match] = prResult(ctx, nk, match);
    }
    return asked[match];
  };
  var races: { [id: string]: Race | null } = {};
  for (var i = 0; i < objs.length; i++) {
    var p = objs[i].value as any as Prediction;
    var isRace = p.market.indexOf('race_') === 0;
    if (p.status !== 'open' || (!isRace && now < p.ts * 1000 + over)) continue;
    if (isRace) {
      if (!(p.match in races)) {
        var found = rcRead(nk, p.match);
        races[p.match] = found ? found.race : null;
      }
    }
    var race = isRace ? races[p.match] : null;
    var r = isRace || p.legs ? null : result(p.match);
    if (r === undefined) continue;
    var slip = p.legs ? cpLook(p.legs, result, over) : false;
    var sum = p.legs ? cpJudge(p.legs, p.points) : null;
    if (sum && !sum.out && slip) {
      // some of its matches are over: shown so, nothing is paid yet
      try {
        nk.storageWrite([{ collection: PR.LIST, key: objs[i].key, userId: userId, value: p as any, version: objs[i].version, permissionRead: 1, permissionWrite: 0 }]);
      } catch (e) {}
      continue;
    }
    if (sum && sum.out === 'won') {
      p.price = sum.price; // without the matches that were not played
      p.pays = sum.pays;
    }
    var out = sum ? sum.out : isRace ? rcJudge(race, p.market, p.pick, p.ts) : r ? omJudge(p.market, p.pick, r) : now > p.ts * 1000 + 3 * 86400000 ? 'back' : '';
    if (!out) continue;
    p.status = out;
    if (r && r.h >= 0) p.score = r.h + ' - ' + r.a;
    if (race && race.st === 'done') {
      p.score = race.order.slice(0, 3).join(' · ');
      p.arr = rcArrival(race);
      if (!p.rno) p.rno = rcNo(race); // made before the receipts had it
      if (!p.track) p.track = race.track;
    }
    var pts = prPoints(nk, userId);
    var gain = out === 'won' ? p.pays : out === 'back' ? p.points : 0;
    try {
      // the verdict and its points in one write: never paid twice
      nk.storageWrite([
        { collection: PR.LIST, key: objs[i].key, userId: userId, value: p as any, version: objs[i].version, permissionRead: 1, permissionWrite: 0 },
        prPointsWrite(userId, pts.points + gain, pts.day, pts.version),
      ]);
    } catch (e) {
      p.status = 'open'; // another phone of the same player got there first
      continue;
    }
    rsSlip(nk, userId, p);
    if (out === 'won') {
      try {
        nk.leaderboardRecordWrite(PR.BOARD, userId, rxUsername(nk, userId), p.pays - p.points, 1);
      } catch (e) {
        logger.warn('points board: %s', String(e));
      }
    }
  }
  var gave = 0;
  var cur = prPoints(nk, userId);
  if (cur.day < prDay() && !away) { // the day's present waits for the player
    try {
      nk.storageWrite([prPointsWrite(userId, cur.points + PR.DAILY, prDay(), cur.version)]);
      gave = PR.DAILY;
      cur.points += PR.DAILY;
    } catch (e) {
      cur = prPoints(nk, userId);
    }
  }
  var list: Prediction[] = [];
  for (var k = 0; k < objs.length; k++) list.push(objs[k].value as any as Prediction);
  list.sort(function (x, y) { return y.at - x.at; });
  // only the newest are kept
  var old = objs.filter(function (o) { return (o.value as any).status !== 'open' && (o.value as any).status !== 'review'; }).sort(function (x, y) { return (y.value as any).at - (x.value as any).at; }).slice(60);
  if (old.length) {
    try {
      nk.storageDelete(old.map(function (o) { return { collection: PR.LIST, key: o.key, userId: userId }; }));
    } catch (e) {}
  }
  return { list: list, points: cur.points, gave: gave };
}

function rpcPredHome(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var c = prCatchUp(ctx, logger, nk, userId);
  try {
    lmSettle(ctx, nk, 'football', 2); // any visit reads the results, so they are known in time
  } catch (e) {
    logger.warn('settle: %s', String(e));
  }
  var top: any[] = [];
  try {
    var res = nk.leaderboardRecordsList(PR.BOARD, [userId], 10);
    var recs = (res && res.records) || [];
    for (var i = 0; i < recs.length; i++) top.push({ rank: Number(recs[i].rank), username: recs[i].username, points: Number(recs[i].score), hits: Number(recs[i].subscore), me: recs[i].ownerId === userId });
  } catch (e) {}
  return JSON.stringify({ points: c.points, gave: c.gave, daily: PR.DAILY, min: PR.MIN, single: CP.SINGLE, most: CP.MOST, open: lmOpen(nk), items: c.list.slice(0, 60), top: top });
}

function rpcPredQuote(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var m = prMatch(ctx, nk, String(req.match || ''));
  var c = prCatchUp(ctx, logger, nk, userId);
  return JSON.stringify({ price: prPriceNow(ctx, nk, m, String(req.market || ''), String(req.pick || '')), open: !prStarted(ctx, nk, m), points: c.points, min: PR.MIN, closed: !lmOpen(nk)['football'] });
}

function rpcPredPlace(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var rid = prRid(req, false), again = rid ? prAgain(nk, userId, rid) : '';
  if (again) return again;
  var points = Number(req.points);
  if (!(points >= PR.MIN) || points !== Math.floor(points)) throw rxError(ERR.INVALID, 'the least is 10 points');
  lmRequireOpen(nk, 'football');
  var m = prMatch(ctx, nk, String(req.match || ''));
  if (prStarted(ctx, nk, m)) throw rxError(ERR.FAILED_PRECONDITION, 'the match has started');
  var market = String(req.market || ''), pick = String(req.pick || '');
  var price = prPriceNow(ctx, nk, m, market, pick);
  // the player agreed to a price: a different one needs a new yes
  if (!(Math.abs(price - Number(req.price)) <= 0.0001)) return JSON.stringify({ changed: true, price: price });
  var c = prCatchUp(ctx, logger, nk, userId);
  var open = c.list.filter(function (x) { return x.status === 'open' || x.status === 'review'; }).length;
  if (open >= PR.MAX_OPEN) throw rxError(ERR.FAILED_PRECONDITION, 'too many open predictions');
  var p: Prediction = { id: rid || nk.uuidv4(), match: m.id, ts: m.ts, lg: m.lg, h: m.h.n, a: m.a.n, market: market, pick: pick, points: points, price: price, pays: Math.floor(points * price + 1e-6), status: 'open', at: Date.now() };
  return lmPlace(ctx, nk, logger, userId, p, 'football');
}
