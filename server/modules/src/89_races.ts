// Horse races for the free predictions. The staff enter a race and its runners from the public
// programme, and the finishing order after it is run. Points only: the same free points as
// football, never bought, sent or turned into dinars; no wallet is touched here.

var RC = { LIST: 'races', KEEP_DAYS: 14 };

interface Runner {
  n: number;
  h: string; // horse
  j: string; // jockey
  p: number; // win price typed by the staff, 0 = even chances
  out?: boolean; // does not run
}
interface Race {
  id: string;
  name: string;
  track: string;
  kind: string; // flat | trot | jump
  dist: number;
  ts: number; // start, seconds
  runners: Runner[];
  st: string; // open | done | void
  order: number[];
  hidden?: boolean;
}

function rcRead(nk: nkruntime.Nakama, id: string): { race: Race; version: string } | null {
  if (!/^[a-z0-9-]{8,40}$/.test(id)) return null;
  var r = nk.storageRead([{ collection: RC.LIST, key: id, userId: RX.SYSTEM_USER }]);
  return r.length ? { race: r[0].value as any as Race, version: r[0].version } : null;
}
function rcWrite(nk: nkruntime.Nakama, race: Race, version: string): void {
  try {
    nk.storageWrite([{ collection: RC.LIST, key: race.id, userId: RX.SYSTEM_USER, value: race as any, version: version, permissionRead: 0, permissionWrite: 0 }]);
  } catch (e) {
    throw rxError(ERR.ABORTED, 'the race changed meanwhile, open it again');
  }
}
function rcAll(nk: nkruntime.Nakama): Race[] {
  var objs = nk.storageList(RX.SYSTEM_USER, RC.LIST, 100).objects || [];
  var out: Race[] = [];
  for (var i = 0; i < objs.length; i++) out.push(objs[i].value as any as Race);
  return out;
}

function rcRunner(race: Race, n: number): Runner | null {
  for (var i = 0; i < race.runners.length; i++) if (race.runners[i].n === n) return race.runners[i];
  return null;
}
function rcRunning(race: Race): number {
  var c = 0;
  for (var i = 0; i < race.runners.length; i++) if (!race.runners[i].out) c++;
  return c;
}
// How many places count, as at the French tote: three from eight runners, two from four.
function rcPlaces(race: Race): number {
  var n = rcRunning(race);
  return n >= 8 ? 3 : n >= 4 ? 2 : 0;
}
function rcPrice(race: Race, market: string, n: number): number {
  var r = rcRunner(race, n), k = rcPlaces(race), all = rcRunning(race);
  if (!r || r.out || all < 2) return 0;
  var v = 0;
  if (market === 'race_win') v = r.p > 1 ? r.p : all * 0.9;
  else if (market === 'race_place' && k) v = r.p > 1 ? 1 + (r.p - 1) / (k + 1) : (all / k) * 0.9;
  return v ? Math.min(100, Math.max(1.05, Math.round(v * 100) / 100)) : 0;
}

// won | lost | back, or '' while the race has no result.
function rcJudge(race: Race | null, market: string, pick: string, ts: number): string {
  var late = Date.now() > ts * 1000 + 3 * 86400000;
  if (!race) return late ? 'back' : '';
  var n = Number(pick), r = rcRunner(race, n);
  if (race.st === 'void' || !r || r.out) return 'back';
  if (race.st !== 'done') return late ? 'back' : '';
  var at = race.order.indexOf(n);
  if (market === 'race_win') return at === 0 ? 'won' : 'lost';
  return at >= 0 && at < Number(market.replace('race_place', '')) ? 'won' : 'lost';
}

function rcPublic(race: Race): { [k: string]: any } {
  return {
    id: race.id, name: race.name, track: race.track, kind: race.kind, dist: race.dist, ts: race.ts, st: race.st, order: race.order, places: rcPlaces(race),
    runners: race.runners.map(function (r) { return { n: r.n, h: r.h, j: r.j, out: !!r.out, win: rcPrice(race, 'race_win', r.n), place: rcPrice(race, 'race_place', r.n) }; }),
  };
}

function rpcRacesHome(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireUser(ctx);
  var since = Math.floor(Date.now() / 1000) - 2 * 86400;
  var list = rcAll(nk).filter(function (r) { return !r.hidden && r.ts > since; });
  list.sort(function (a, b) { return a.ts - b.ts; });
  return JSON.stringify({ races: list.map(rcPublic) });
}

function rpcRacePlace(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var points = Number(req.points);
  if (!(points >= PR.MIN) || points !== Math.floor(points)) throw rxError(ERR.INVALID, 'the least is 10 points');
  var got = rcRead(nk, String(req.race || ''));
  if (!got || got.race.hidden) throw rxError(ERR.NOT_FOUND, 'race not found');
  var race = got.race;
  if (race.st !== 'open' || race.ts * 1000 <= Date.now()) throw rxError(ERR.FAILED_PRECONDITION, 'the race has started');
  var market = String(req.market || ''), n = Number(req.horse);
  var price = rcPrice(race, market, n);
  if (!price) throw rxError(ERR.INVALID, 'no such pick');
  if (Math.abs(price - Number(req.price)) > 0.0001) return JSON.stringify({ changed: true, price: price });
  var c = prCatchUp(ctx, logger, nk, userId);
  if (c.list.filter(function (x) { return x.status === 'open'; }).length >= PR.MAX_OPEN) throw rxError(ERR.FAILED_PRECONDITION, 'too many open predictions');
  var cur = prPoints(nk, userId);
  if (cur.points < points) throw rxError(ERR.FAILED_PRECONDITION, 'not enough points');
  var p: Prediction = {
    id: nk.uuidv4(), match: race.id, ts: race.ts, lg: 'race', h: (rcRunner(race, n) as Runner).h, a: race.name,
    market: market === 'race_place' ? 'race_place' + rcPlaces(race) : market, pick: String(n), points: points, price: price, pays: Math.floor(points * price + 1e-6), status: 'open', at: Date.now(),
  };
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

// ---------------------------------------------------------------- the staff's side

function rpcAdminRaces(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'content');
  var list = rcAll(nk).filter(function (r) { return !r.hidden; });
  list.sort(function (a, b) { return b.ts - a.ts; });
  return JSON.stringify({ races: list });
}

function rpcAdminRaceSave(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'content');
  var q = rxParse(payload);
  var text = function (v: any, most: number): string { return String(v || '').replace(/[<>]/g, '').trim().substr(0, most); };
  var had = q.id ? rcRead(nk, String(q.id)) : null;
  if (q.id && !had) throw rxError(ERR.NOT_FOUND, 'race not found');
  if (had && (had.race.st !== 'open' || had.race.ts * 1000 <= Date.now())) throw rxError(ERR.FAILED_PRECONDITION, 'the race has started');
  var name = text(q.name, 60), ts = Math.floor(Number(q.ts));
  if (name.length < 2) throw rxError(ERR.INVALID, 'race needs a name');
  if (!(ts * 1000 > Date.now()) || ts * 1000 > Date.now() + 60 * 86400000) throw rxError(ERR.INVALID, 'race time must be ahead');
  var runners: Runner[] = [];
  var seen: { [n: string]: boolean } = {};
  var rows: any[] = Array.isArray(q.runners) ? q.runners : [];
  for (var i = 0; i < rows.length; i++) {
    var n = Number(rows[i].n), h = text(rows[i].h, 40), p = Number(rows[i].p) || 0;
    if (!(n >= 1 && n <= 40) || n !== Math.floor(n) || seen[n] || !h) throw rxError(ERR.INVALID, 'race runner ' + (i + 1) + ' is not right');
    if (p && !(p > 1 && p <= 1000)) throw rxError(ERR.INVALID, 'race runner ' + (i + 1) + ' is not right');
    seen[n] = true;
    runners.push({ n: n, h: h, j: text(rows[i].j, 40), p: p, out: !!rows[i].out });
  }
  // a horse someone may have picked never vanishes: it is marked as not running
  if (had) for (var k = 0; k < had.race.runners.length; k++) {
    var was = had.race.runners[k];
    if (!seen[was.n]) runners.push({ n: was.n, h: was.h, j: was.j, p: was.p, out: true });
  }
  runners.sort(function (a, b) { return a.n - b.n; });
  var race: Race = { id: had ? had.race.id : nk.uuidv4(), name: name, track: text(q.track, 40), kind: q.kind === 'trot' || q.kind === 'jump' ? q.kind : 'flat', dist: Math.max(0, Math.min(10000, Math.floor(Number(q.dist) || 0))), ts: ts, runners: runners, st: 'open', order: [] };
  if (rcRunning(race) < 2 || runners.length > 40) throw rxError(ERR.INVALID, 'race needs two runners');
  rcWrite(nk, race, had ? had.version : '*');
  adAudit(nk, ctx, 'race', { note: (had ? 'edit ' : 'add ') + name });
  var old = Math.floor(Date.now() / 1000) - RC.KEEP_DAYS * 86400;
  var gone = rcAll(nk).filter(function (r) { return r.ts < old; });
  if (gone.length) nk.storageDelete(gone.map(function (r) { return { collection: RC.LIST, key: r.id, userId: RX.SYSTEM_USER }; }));
  return JSON.stringify({ race: race });
}

function rpcAdminRaceResult(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'content');
  var q = rxParse(payload);
  var had = rcRead(nk, String(q.id || ''));
  if (!had) throw rxError(ERR.NOT_FOUND, 'race not found');
  var race = had.race;
  if (q.cancel) {
    if (race.st === 'done') throw rxError(ERR.FAILED_PRECONDITION, 'race result is final');
    race.st = 'void';
    race.hidden = !!q.hide;
  } else {
    if (race.st !== 'open') throw rxError(ERR.FAILED_PRECONDITION, 'race result is final');
    if (race.ts * 1000 > Date.now()) throw rxError(ERR.FAILED_PRECONDITION, 'race has not started yet');
    var order: number[] = [];
    var given: any[] = Array.isArray(q.order) ? q.order : [];
    for (var i = 0; i < given.length; i++) {
      var r = rcRunner(race, Number(given[i]));
      if (!r || r.out || order.indexOf(r.n) >= 0) throw rxError(ERR.INVALID, 'race order is not right');
      order.push(r.n);
    }
    if (order.length < Math.min(3, rcRunning(race))) throw rxError(ERR.INVALID, 'race order is not right');
    race.st = 'done';
    race.order = order;
  }
  rcWrite(nk, race, had.version);
  adAudit(nk, ctx, 'race', { note: (race.st === 'void' ? 'cancel ' : 'result ' + race.order.join('-') + ' ') + race.name });
  return JSON.stringify({ race: race });
}
