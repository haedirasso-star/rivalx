// Horse races for the free predictions. The staff enter a race and its runners from the public
// programme, and the finishing order after it is run. Points only: the same free points as
// football, never bought, sent or turned into dinars; no wallet is touched here.

var RC = { LIST: 'races', KEEP_DAYS: 14 };

interface Runner {
  n: number;
  h: string; // horse
  j: string; // jockey
  p: number; // win price typed by the staff, 0 = the app's own
  f?: string; // last results, newest first
  out?: boolean; // does not run
}
interface Race {
  id: string;
  name: string;
  track: string;
  kind: string; // flat | trot (sulky) | mount (trot, ridden) | jump
  surf?: string; // grass | sand | fiber | cinder
  rope?: string; // left | right
  purse?: number; // euros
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
// How strong a horse looks from its last results, newest first, as the French programme writes
// them: 1a = first, 0a = tenth or later, Da = disqualified, (25) = the year before.
function rcStrength(form: string): number {
  var t = String(form || '').replace(/\(\d+\)/g, ' ').match(/(\d+|[A-Z])[a-z]/g) || [];
  var worth = [0.8, 5, 3.6, 3, 2.4, 2, 1.6, 1.3, 1.1, 1];
  var sum = 1.8, w = 1, k = 1;
  for (var i = 0; i < t.length && i < 7; i++) {
    var x = t[i].substr(0, t[i].length - 1), n = Number(x);
    sum += k * (x === '' || isNaN(n) ? 0.9 : n >= 10 ? 0.8 : worth[n]);
    w += k;
    k *= 0.78;
  }
  return Math.pow(sum / w, 1.7);
}

// Every running horse's win and place price. A price typed by the staff is used as it is; the
// others are the app's own, from the last results. Nine tenths of the chance is paid.
function rcPrices(race: Race): { [n: string]: { win: number; place: number } } {
  var out: { [n: string]: { win: number; place: number } } = {};
  var k = rcPlaces(race), run = race.runners.filter(function (r) { return !r.out; });
  if (run.length < 2) return out;
  var fit = function (v: number): number { return Math.min(100, Math.max(1.05, Math.round(v * 100) / 100)); };
  var str = run.map(function (r) { return rcStrength(r.f || ''); });
  var sum = 0, soft = 0;
  for (var i = 0; i < str.length; i++) sum += str[i];
  for (var j = 0; j < str.length; j++) soft += Math.pow(str[j] / sum, 0.8);
  for (var m = 0; m < run.length; m++) {
    var typed = run[m].p > 1, share = str[m] / sum;
    var win = fit(typed ? run[m].p : 0.9 / share);
    var place = !k ? 0 : fit(typed ? 1 + (run[m].p - 1) / (k + 1) : 0.9 / Math.min(0.85, (k * Math.pow(share, 0.8)) / soft));
    out[run[m].n] = { win: win, place: Math.min(win, place) };
  }
  return out;
}
function rcPrice(race: Race, market: string, n: number): number {
  var p = rcPrices(race)[n];
  return !p ? 0 : market === 'race_win' ? p.win : market === 'race_place' ? p.place : 0;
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
  var price = rcPrices(race);
  return {
    id: race.id, name: race.name, track: race.track, kind: race.kind, dist: race.dist, ts: race.ts, st: race.st, order: race.order, places: rcPlaces(race),
    surf: race.surf || '', rope: race.rope || '', purse: race.purse || 0,
    runners: race.runners.map(function (r) { var x = price[r.n]; return { n: r.n, h: r.h, j: r.j, f: r.f || '', out: !!r.out, win: x ? x.win : 0, place: x ? x.place : 0 }; }),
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
    runners.push({ n: n, h: h, j: text(rows[i].j, 40), p: p, f: text(rows[i].f, 40), out: !!rows[i].out });
  }
  // a horse someone may have picked never vanishes: it is marked as not running
  if (had) for (var k = 0; k < had.race.runners.length; k++) {
    var was = had.race.runners[k];
    if (!seen[was.n]) runners.push({ n: was.n, h: was.h, j: was.j, p: was.p, f: was.f, out: true });
  }
  runners.sort(function (a, b) { return a.n - b.n; });
  var race: Race = { id: had ? had.race.id : nk.uuidv4(), name: name, track: text(q.track, 40), kind: ['trot', 'mount', 'jump'].indexOf(q.kind) >= 0 ? q.kind : 'flat', surf: ['grass', 'sand', 'fiber', 'cinder'].indexOf(q.surf) >= 0 ? q.surf : '', rope: q.rope === 'left' || q.rope === 'right' ? q.rope : '', purse: Math.max(0, Math.min(99999999, Math.floor(Number(q.purse) || 0))), dist: Math.max(0, Math.min(10000, Math.floor(Number(q.dist) || 0))), ts: ts, runners: runners, st: 'open', order: [] };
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

// The first races, from the official French programme of 26 December 2026. Written once; the
// staff change them and enter their results like any other race.
function rcSeed(nk: nkruntime.Nakama): void {
  var row = function (l: string): Runner { var f = l.split('|'); return { n: Number(f[0]), h: f[1], j: f[2], p: 0, f: f[3], out: false }; };
  var seeds: Race[] = [
    { id: 'fr-20261226-r3c1', name: 'Prix du Bois de la Coharde', track: 'Chantilly', kind: 'flat', surf: 'fiber', rope: 'right', purse: 31100, dist: 1400, ts: Date.UTC(2026, 11, 26, 10, 53) / 1000, st: 'open', order: [], runners: [
      '1|Takavor|D. Provost|7p1p1p1p2p', '2|Suleo|T. Bachelot|4p3p2p1p', '3|Persian Mirage|L. Roussel|1p', '4|Alpsee|A. Lemaitre|1p1p5p3p7p',
      '5|Petite Vagabonde|P. Bazire|1p2p5p3p', '6|Szechuan|C. Belmont|5p', '7|Hombre Vertical|A. Crastus|4p5p5p5p5p'].map(row) },
    { id: 'fr-20261226-r1c4', name: 'Prix de Strasbourg', track: 'Vincennes', kind: 'trot', surf: 'cinder', rope: 'left', purse: 75000, dist: 2700, ts: Date.UTC(2026, 11, 26, 14, 15) / 1000, st: 'open', order: [], runners: [
      '1|Ioupy Tolleville|F. Ouvrie|8a4a6a7a8a', '2|I Still Loving You|A. Abrivard|3a6a3aDa1a', '3|Heureux de Fleur|Y. Lebourgeois|5a2a6a0a1a', '4|Guerrier Castelets|L. Guénet|8a1a9a5a3a',
      "5|Imperator d'Ela|R. Vilault|5a5a1a4a0a", '6|Gino Viva|J. Rijn|2a3a7aDa0a', '7|Illusion Jipad|P.-P. Ploquin|Da6a0aDa0a', '8|Iléo Pierji|A. Barrier|2a1aDa3a2a',
      '9|In Red|G. Gelormini|0a9a4a3a7a', '10|Headscott|E. Raffin|0a0a3a2aDa', '11|Hannah|J. Raffestin|8m6m0a6a9a', '12|Iron du Gers|J.-M. Bazire|0a0a1a0a6a',
      '13|Gala de Crennes|F. Nivard|6a4a0a9a0a', '14|Hamilton du Ham|C. Martens|1a0a4aDaDa'].map(row) },
    { id: 'fr-20261226-r1c6', name: 'Prix Jules Lemonnier', track: 'Vincennes', kind: 'mount', surf: 'cinder', rope: 'left', purse: 120000, dist: 2175, ts: Date.UTC(2026, 11, 26, 15, 25) / 1000, st: 'open', order: [], runners: [
      '1|Joshua Peji|D. Bonne|1m8aDa7aDm', '2|Idylle Express|M. Mottier|1a6a9a6a1a', '3|Invictus Madiba|A. Collette|0a5a0a2a3a', "4|Horatius d'Ela|P.-Y. Verva|7aDaDa6a0a",
      '5|Jango Vici|F. Desmigneux|0a7a1a9a7a', "6|Kapaula de l'Epine|A. Lamy|4m4m0a6m5m", '7|Horchestro|B. Chauve-Laffay|Dm9a5a4a2a', '8|Jean Balthazar|V. Saussaye|0m0a0a8m8m',
      '9|Impala de Val|B. Rochard|1m2m1m1m1m', '10|Ina du Rib|J.-L. Dersoir|6m0a0a0a0a', '11|Idéale du Chêne|P.-P. Ploquin|2m5m0m2m3m'].map(row) },
  ];
  for (var i = 0; i < seeds.length; i++) {
    if (seeds[i].ts * 1000 <= Date.now()) continue;
    try {
      // '*' = only when it is not there yet
      nk.storageWrite([{ collection: RC.LIST, key: seeds[i].id, userId: RX.SYSTEM_USER, value: seeds[i] as any, version: '*', permissionRead: 0, permissionWrite: 0 }]);
    } catch (e) {}
  }
}
