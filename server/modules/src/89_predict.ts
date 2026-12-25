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
  status: string; // open | won | lost | back
  score?: string;
  rno?: number; // a race: its number, course, the horse's jockey and the arrival
  track?: string;
  j?: string;
  arr?: Arrived[];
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
      if (res.code === 404 && bases.length === 1) return null;
    } catch (e) {}
  }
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

function prMatch(ctx: nkruntime.Context, nk: nkruntime.Nakama, id: string): any {
  var list = prMatches(ctx, nk);
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  throw rxError(ERR.NOT_FOUND, 'match not found');
}

function prPriceNow(ctx: nkruntime.Context, nk: nkruntime.Nakama, m: any, market: string, pick: string): number {
  if (!/^\w+$/.test(m.lg)) throw rxError(ERR.INVALID, 'bad league');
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
function prCatchUp(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, userId: string): { list: Prediction[]; points: number; gave: number } {
  var objs = nk.storageList(userId, PR.LIST, 100).objects || [];
  var now = Date.now();
  // a match is looked up once it can be over (a development server may look at once)
  var over = ctx.env && ctx.env['RIVALX_DEV'] === '1' && ctx.env['RIVALX_FEED_BASE'] ? 0 : 100 * 60000;
  var asked: { [id: string]: OmResult | null } = {};
  var fetched = 0;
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
    } else if (!(p.match in asked)) {
      if (fetched++ >= 8) continue; // the rest next time
      asked[p.match] = prFeed(ctx, nk, 'm/' + p.match + '.json', 120, function (d) { return { r: omResult(d) }; });
      asked[p.match] = asked[p.match] ? (asked[p.match] as any).r : null;
    }
    var race = isRace ? races[p.match] : null;
    var r = isRace ? null : asked[p.match];
    var out = isRace ? rcJudge(race, p.market, p.pick, p.ts) : r ? omJudge(p.market, p.pick, r) : now > p.ts * 1000 + 3 * 86400000 ? 'back' : '';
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
  if (cur.day < prDay()) {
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
  var old = objs.filter(function (o) { return (o.value as any).status !== 'open'; }).sort(function (x, y) { return (y.value as any).at - (x.value as any).at; }).slice(60);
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
  var top: any[] = [];
  try {
    var res = nk.leaderboardRecordsList(PR.BOARD, [userId], 10);
    var recs = (res && res.records) || [];
    for (var i = 0; i < recs.length; i++) top.push({ rank: Number(recs[i].rank), username: recs[i].username, points: Number(recs[i].score), hits: Number(recs[i].subscore), me: recs[i].ownerId === userId });
  } catch (e) {}
  return JSON.stringify({ points: c.points, gave: c.gave, daily: PR.DAILY, min: PR.MIN, items: c.list.slice(0, 60), top: top });
}

function rpcPredQuote(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var m = prMatch(ctx, nk, String(req.match || ''));
  var c = prCatchUp(ctx, logger, nk, userId);
  return JSON.stringify({ price: prPriceNow(ctx, nk, m, String(req.market || ''), String(req.pick || '')), open: m.st === 'NS' && m.ts * 1000 > Date.now(), points: c.points, min: PR.MIN });
}

function rpcPredPlace(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var points = Number(req.points);
  if (!(points >= PR.MIN) || points !== Math.floor(points)) throw rxError(ERR.INVALID, 'the least is 10 points');
  var m = prMatch(ctx, nk, String(req.match || ''));
  if (m.st !== 'NS' || m.ts * 1000 <= Date.now()) throw rxError(ERR.FAILED_PRECONDITION, 'the match has started');
  var market = String(req.market || ''), pick = String(req.pick || '');
  var price = prPriceNow(ctx, nk, m, market, pick);
  // the player agreed to a price: a different one needs a new yes
  if (Math.abs(price - Number(req.price)) > 0.0001) return JSON.stringify({ changed: true, price: price });
  var c = prCatchUp(ctx, logger, nk, userId);
  var open = c.list.filter(function (x) { return x.status === 'open'; }).length;
  if (open >= PR.MAX_OPEN) throw rxError(ERR.FAILED_PRECONDITION, 'too many open predictions');
  var cur = prPoints(nk, userId);
  if (cur.points < points) throw rxError(ERR.FAILED_PRECONDITION, 'not enough points');
  var p: Prediction = { id: nk.uuidv4(), match: m.id, ts: m.ts, lg: m.lg, h: m.h.n, a: m.a.n, market: market, pick: pick, points: points, price: price, pays: Math.floor(points * price + 1e-6), status: 'open', at: Date.now() };
  try {
    nk.storageWrite([
      { collection: PR.LIST, key: p.id, userId: userId, value: p as any, version: '*', permissionRead: 1, permissionWrite: 0 },
      prPointsWrite(userId, cur.points - points, cur.day, cur.version),
    ]);
  } catch (e) {
    throw rxError(ERR.ABORTED, 'try again');
  }
  return JSON.stringify({ ok: true, points: cur.points - points, item: p });
}
