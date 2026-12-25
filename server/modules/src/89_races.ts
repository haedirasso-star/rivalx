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
  no?: number; // its number in the day's programme
  land?: string; // country, two letters
  px?: string; // whose market the typed prices come from
  feed?: boolean; // from the races file and not edited by the staff
}
// One horse of the arrival, as a receipt shows it.
interface Arrived { n: number; h: string; j: string }

function rcNo(race: Race): number {
  var m = /^fr-\d+-r\d+c(\d+)$/.exec(race.id);
  return race.no || (m ? Number(m[1]) : 0);
}
function rcArrival(race: Race | null): Arrived[] {
  if (!race || race.st !== 'done') return [];
  return race.order.map(function (n) { var r = rcRunner(race, n); return { n: n, h: r ? r.h : '', j: r ? r.j : '' }; });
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
  var out: Race[] = [], cursor: string | undefined = undefined;
  for (var page = 0; page < 8; page++) {
    var r: any = nk.storageList(RX.SYSTEM_USER, RC.LIST, 100, cursor);
    var objs = r.objects || [];
    for (var i = 0; i < objs.length; i++) out.push(objs[i].value as any as Race);
    cursor = r.cursor;
    if (!cursor) break;
  }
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
function rcPrices(race: Race): { [n: string]: { win: number; place: number; top2: number; top3: number } } {
  var out: { [n: string]: { win: number; place: number; top2: number; top3: number } } = {};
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
    // among the first [t]
    var top = function (t: number): number { return Math.min(win, fit(typed ? 1 + (run[m].p - 1) / (t + 1) : 0.9 / Math.min(0.85, (t * Math.pow(share, 0.8)) / soft))); };
    var five = run.length >= 5;
    out[run[m].n] = { win: win, place: k ? top(k) : 0, top2: five ? top(2) : 0, top3: five ? Math.min(top(2), top(3)) : 0 };
  }
  return out;
}
// The bets of the world's racecourses, for free points. k = horses to choose, top = how many
// arrivals decide it, ord = the exact order counts, min = runners the race needs, back = the
// part of the fair price that is paid.
interface RcMarket { k: number; top: number; ord: boolean; min: number; back: number }
var RC_MARKETS: { [id: string]: RcMarket } = {
  race_win: { k: 1, top: 1, ord: true, min: 2, back: 0.9 },
  race_place: { k: 1, top: 3, ord: false, min: 4, back: 0.9 },
  race_top2: { k: 1, top: 2, ord: false, min: 5, back: 0.9 },
  race_top3: { k: 1, top: 3, ord: false, min: 5, back: 0.9 },
  race_exacta: { k: 2, top: 2, ord: true, min: 3, back: 0.85 },
  race_quinella: { k: 2, top: 2, ord: false, min: 4, back: 0.85 },
  race_couplace: { k: 2, top: 3, ord: false, min: 8, back: 0.85 },
  race_2of4: { k: 2, top: 4, ord: false, min: 10, back: 0.85 },
  race_tierce: { k: 3, top: 3, ord: true, min: 5, back: 0.8 },
  race_trio: { k: 3, top: 3, ord: false, min: 5, back: 0.8 },
  race_superfecta: { k: 4, top: 4, ord: true, min: 8, back: 0.75 },
  race_quarte: { k: 4, top: 4, ord: false, min: 8, back: 0.75 },
  race_quinte: { k: 5, top: 5, ord: false, min: 10, back: 0.75 },
  race_duel: { k: 2, top: 0, ord: true, min: 2, back: 0.9 }, // the first chosen arrives before the second
  race_parity: { k: 0, top: 1, ord: false, min: 4, back: 0.9 }, // the winner's number: odd | even
};
var RC_CAP = 1000; // the highest price of a combination

function rcOpenMarkets(race: Race): string[] {
  var n = rcRunning(race), out: string[] = [];
  for (var id in RC_MARKETS) if (n >= RC_MARKETS[id].min) out.push(id);
  return out;
}

// Each running horse's chance to win. A typed price counts as the staff's view of it.
function rcShares(race: Race): { [n: string]: number } {
  var run = race.runners.filter(function (r) { return !r.out; });
  var str = run.map(function (r) { return rcStrength(r.f || ''); });
  var all = 0, typed = 0, rest = 0;
  for (var i = 0; i < str.length; i++) all += str[i];
  var raw = run.map(function (r, k) { return r.p > 1 ? 0.9 / r.p : str[k] / all; });
  for (var j = 0; j < raw.length; j++) if (run[j].p > 1) typed += raw[j]; else rest += raw[j];
  // the typed chances stay, the others share what is left of the whole
  var left = rest ? Math.max(0.05, 1 - typed) / rest : 1, sum = 0;
  for (var k = 0; k < raw.length; k++) {
    if (!(run[k].p > 1)) raw[k] *= left;
    sum += raw[k];
  }
  var out: { [n: string]: number } = {};
  for (var m = 0; m < raw.length; m++) out[run[m].n] = raw[m] / sum;
  return out;
}

// The chance that exactly these horses arrive first, in this order.
function rcOrder(p: number[]): number {
  var c = 1, left = 1;
  for (var i = 0; i < p.length; i++) {
    c *= p[i] / Math.max(1e-9, left);
    left -= p[i];
  }
  return c;
}
// The same in any order.
function rcAnyOrder(p: number[]): number {
  if (p.length < 2) return rcOrder(p);
  var sum = 0;
  var walk = function (chance: number, left: number, rest: number[]): void {
    if (!rest.length) {
      sum += chance;
      return;
    }
    for (var i = 0; i < rest.length; i++) walk((chance * rest[i]) / Math.max(1e-9, left), left - rest[i], rest.slice(0, i).concat(rest.slice(i + 1)));
  };
  walk(1, 1, p);
  return sum;
}

// Reads a choice: the horses as the market keeps them ("7-3-1", smallest first when the order
// does not count), or 'odd' / 'even'. Empty when it is not a choice of this market.
function rcPick(race: Race, market: string, pick: any): string {
  var m = RC_MARKETS[market];
  if (!m || rcRunning(race) < m.min) return '';
  if (!m.k) return pick === 'odd' || pick === 'even' ? pick : '';
  var l = String(pick).split('-').map(Number);
  if (l.length !== m.k) return '';
  for (var i = 0; i < l.length; i++) {
    var r = rcRunner(race, l[i]);
    if (!r || r.out || l.indexOf(l[i]) !== i) return '';
  }
  if (!m.ord) l.sort(function (a, b) { return a - b; });
  return l.join('-');
}

// The price of a choice already read by rcPick; 0 when there is none.
function rcPrice(race: Race, market: string, pick: string): number {
  var m = RC_MARKETS[market];
  if (!m || !pick) return 0;
  if (market === 'race_win' || market === 'race_place' || market === 'race_top2' || market === 'race_top3') {
    var one = rcPrices(race)[pick];
    return !one ? 0 : market === 'race_win' ? one.win : market === 'race_place' ? one.place : market === 'race_top2' ? one.top2 : one.top3;
  }
  var share = rcShares(race), c = 0;
  if (!m.k) {
    for (var n in share) if ((Number(n) % 2 === 1) === (pick === 'odd')) c += share[n];
  } else {
    var ns = pick.split('-');
    var p = ns.map(function (x) { return share[x]; });
    if (market === 'race_duel') c = p[0] / (p[0] + p[1]);
    else if (m.ord) c = rcOrder(p);
    else if (m.k === m.top) c = rcAnyOrder(p);
    else {
      // two horses among the first three or four: every company they can have
      var others: number[] = [];
      for (var o in share) if (ns.indexOf(o) < 0) others.push(share[o]);
      for (var i = 0; i < others.length; i++) {
        if (m.top === 3) c += rcAnyOrder([p[0], p[1], others[i]]);
        else for (var j = i + 1; j < others.length; j++) c += rcAnyOrder([p[0], p[1], others[i], others[j]]);
      }
    }
  }
  if (!(c > 0)) return 0;
  return Math.min(RC_CAP, Math.max(1.05, Math.round((m.back / Math.min(1, c)) * 100) / 100));
}

// won | lost | back, or '' while the race has no result.
function rcJudge(race: Race | null, market: string, pick: string, ts: number): string {
  var late = Date.now() > ts * 1000 + 3 * 86400000;
  if (!race) return late ? 'back' : '';
  if (race.st === 'void') return 'back';
  var ns = pick === 'odd' || pick === 'even' ? [] : pick.split('-').map(Number);
  for (var i = 0; i < ns.length; i++) {
    var r = rcRunner(race, ns[i]);
    if (!r || r.out) return 'back';
  }
  if (race.st !== 'done') return late ? 'back' : '';
  var order = race.order;
  if (!ns.length) return (order[0] % 2 === 1) === (pick === 'odd') ? 'won' : 'lost';
  var at = ns.map(function (n) { return order.indexOf(n); });
  if (market === 'race_duel') {
    if (at[0] < 0 && at[1] < 0) return 'back'; // neither is in the written order
    return at[1] < 0 || (at[0] >= 0 && at[0] < at[1]) ? 'won' : 'lost';
  }
  var placed = /^race_place(\d)$/.exec(market);
  var m = placed ? { k: 1, top: Number(placed[1]), ord: false } : RC_MARKETS[market];
  if (!m) return 'back';
  var good = true, short = false;
  for (var j = 0; j < at.length; j++) {
    if (at[j] < 0 && order.length < m.top) short = true; // the written order is too short to say
    else if (m.ord ? at[j] !== j : at[j] < 0 || at[j] >= m.top) good = false;
  }
  return !good ? 'lost' : short ? 'back' : 'won';
}

function rcPublic(race: Race): { [k: string]: any } {
  var price = rcPrices(race);
  return {
    id: race.id, no: rcNo(race), land: race.land || (race.id.indexOf('fr-') === 0 ? 'fr' : ''), px: race.px || '', name: race.name, track: race.track, kind: race.kind, dist: race.dist, ts: race.ts, st: race.st, order: race.order, places: rcPlaces(race),
    surf: race.surf || '', rope: race.rope || '', purse: race.purse || 0, markets: race.st === 'open' ? rcOpenMarkets(race) : [],
    runners: race.runners.map(function (r) { var x = price[r.n]; return { n: r.n, h: r.h, j: r.j, f: r.f || '', out: !!r.out, win: x ? x.win : 0, place: x ? x.place : 0, top2: x ? x.top2 : 0, top3: x ? x.top3 : 0 }; }),
  };
}

function rpcRacesHome(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireUser(ctx);
  rcFeed(ctx, nk, logger);
  var since = Math.floor(Date.now() / 1000) - 2 * 86400;
  var list = rcAll(nk).filter(function (r) { return !r.hidden && r.ts > since; });
  list.sort(function (a, b) { return a.ts - b.ts; });
  return JSON.stringify({ races: list.map(rcPublic) });
}

// The race, market and choice of a request; 'horse' is what the first version of the page sends.
function rcAsked(nk: nkruntime.Nakama, req: { [k: string]: any }): { race: Race; market: string; pick: string; price: number } {
  var got = rcRead(nk, String(req.race || ''));
  if (!got || got.race.hidden) throw rxError(ERR.NOT_FOUND, 'race not found');
  if (got.race.st !== 'open' || got.race.ts * 1000 <= Date.now()) throw rxError(ERR.FAILED_PRECONDITION, 'the race has started');
  var market = String(req.market || '');
  var pick = rcPick(got.race, market, req.pick !== undefined ? req.pick : req.horse);
  var price = rcPrice(got.race, market, pick);
  if (!price) throw rxError(ERR.INVALID, 'no such pick');
  return { race: got.race, market: market, pick: pick, price: price };
}

function rpcRaceQuote(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireUser(ctx);
  var q = rcAsked(nk, rxParse(payload));
  return JSON.stringify({ price: q.price, pick: q.pick });
}

function rpcRacePlace(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var points = Number(req.points);
  if (!(points >= PR.MIN) || points !== Math.floor(points)) throw rxError(ERR.INVALID, 'the least is 10 points');
  var q = rcAsked(nk, req), race = q.race;
  if (Math.abs(q.price - Number(req.price)) > 0.0001) return JSON.stringify({ changed: true, price: q.price });
  var c = prCatchUp(ctx, logger, nk, userId);
  if (c.list.filter(function (x) { return x.status === 'open'; }).length >= PR.MAX_OPEN) throw rxError(ERR.FAILED_PRECONDITION, 'too many open predictions');
  var cur = prPoints(nk, userId);
  if (cur.points < points) throw rxError(ERR.FAILED_PRECONDITION, 'not enough points');
  var names = RC_MARKETS[q.market].k ? q.pick.split('-').map(function (n) { return (rcRunner(race, Number(n)) as Runner).h; }).join(', ') : '';
  var p: Prediction = {
    id: nk.uuidv4(), match: race.id, ts: race.ts, lg: 'race', h: names, a: race.name,
    market: q.market === 'race_place' ? 'race_place' + rcPlaces(race) : q.market.replace('race_top', 'race_place'), pick: q.pick, points: points, price: q.price, pays: Math.floor(points * q.price + 1e-6), status: 'open', at: Date.now(),
    rno: rcNo(race), track: race.track, j: RC_MARKETS[q.market].k === 1 ? (rcRunner(race, Number(q.pick)) as Runner).j : '',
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
  rcFeed(ctx, nk, logger);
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
  var race: Race = { id: had ? had.race.id : nk.uuidv4(), name: name, track: text(q.track, 40), kind: ['trot', 'mount', 'jump'].indexOf(q.kind) >= 0 ? q.kind : 'flat', surf: ['grass', 'sand', 'fiber', 'cinder'].indexOf(q.surf) >= 0 ? q.surf : '', rope: q.rope === 'left' || q.rope === 'right' ? q.rope : '', purse: Math.max(0, Math.min(99999999, Math.floor(Number(q.purse) || 0))), dist: Math.max(0, Math.min(10000, Math.floor(Number(q.dist) || 0))), ts: ts, runners: runners, st: 'open', order: [], no: Math.max(0, Math.min(99, Math.floor(Number(q.no) || (had ? rcNo(had.race) : 0)))) };
  if (rcRunning(race) < 2 || runners.length > 40) throw rxError(ERR.INVALID, 'race needs two runners');
  rcWrite(nk, race, had ? had.version : '*');
  adAudit(nk, ctx, 'race', { note: (had ? 'edit ' : 'add ') + name });
  var old = Math.floor(Date.now() / 1000) - RC.KEEP_DAYS * 86400;
  var gone = rcAll(nk).filter(function (r) { return r.ts < old; });
  if (gone.length) nk.storageDelete(gone.map(function (r) { return { collection: RC.LIST, key: r.id, userId: RX.SYSTEM_USER }; }));
  return JSON.stringify({ race: race });
}

// Writes the order of arrival, which is final, and settles the calls between players at once.
function rcFinish(nk: nkruntime.Nakama, logger: nkruntime.Logger, race: Race, version: string, given: any[]): void {
  var order: number[] = [];
  for (var i = 0; i < given.length; i++) {
    var r = rcRunner(race, Number(given[i]));
    if (!r || r.out || order.indexOf(r.n) >= 0) throw rxError(ERR.INVALID, 'race order is not right');
    order.push(r.n);
  }
  if (order.length < Math.min(3, rcRunning(race))) throw rxError(ERR.INVALID, 'race order is not right');
  race.st = 'done';
  race.order = order;
  rcWrite(nk, race, version);
  clSweep(nk, logger);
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
    rcFinish(nk, logger, race, had.version, Array.isArray(q.order) ? q.order : []);
  }
  if (q.cancel) {
    rcWrite(nk, race, had.version);
    clSweep(nk, logger); // the calls between players are settled at once
  }
  adAudit(nk, ctx, 'race', { note: (race.st === 'void' ? 'cancel ' : 'result ' + race.order.join('-') + ' ') + race.name });
  return JSON.stringify({ race: race });
}
