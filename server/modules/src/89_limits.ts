// The prize budget of the free predictions, one for football and one for the horse races.
// Points only, like everything in 89_predict and 89_races: no wallet and no dinar is touched.
//   - a switch per sport: it takes predictions or it does not,
//   - a cap: the most points one match or race may cost, whatever its result,
//   - a budget: the worst result of every open match and race together stays inside it.
// The worst result is reserved with the prediction itself, in one write, and is replaced by the
// real one when the match or race is over.

var LM = { SET: 'limits', BOOK: 'limit_books', SPORTS: ['football', 'race'], BUDGET: 1000000, CAP: 100000, MOST: 1000000000, WORK: 60000 };

interface LmSet { on: boolean; budget: number; cap: number }
interface LmHeld { w: number; ts: number; name: string; n: number; put: number } // worst cost, start, name, predictions, points put
interface LmState { held: { [ev: string]: LmHeld }; net: number } // net: points kept (+) or paid out (-) so far
interface LmPos { s: number; p: number } // points put, points paid when right
interface LmBook { [marketPick: string]: LmPos }

function lmSettings(nk: nkruntime.Nakama): { all: { [sport: string]: LmSet }; version: string } {
  var r = nk.storageRead([{ collection: LM.SET, key: 'main', userId: RX.SYSTEM_USER }]);
  var v: any = r.length ? r[0].value : {}, all: { [sport: string]: LmSet } = {};
  for (var i = 0; i < LM.SPORTS.length; i++) {
    var x = v[LM.SPORTS[i]] || {};
    all[LM.SPORTS[i]] = { on: x.on !== false, budget: x.budget >= 0 ? Number(x.budget) : LM.BUDGET, cap: x.cap >= 0 ? Number(x.cap) : LM.CAP };
  }
  return { all: all, version: r.length ? r[0].version : '*' };
}
function lmState(nk: nkruntime.Nakama, sport: string): { st: LmState; version: string } {
  var r = nk.storageRead([{ collection: LM.SET, key: 'state_' + sport, userId: RX.SYSTEM_USER }]);
  return r.length ? { st: { held: (r[0].value as any).held || {}, net: Number((r[0].value as any).net) || 0 }, version: r[0].version } : { st: { held: {}, net: 0 }, version: '*' };
}
function lmStateWrite(sport: string, st: LmState, version: string): nkruntime.StorageWriteRequest {
  return { collection: LM.SET, key: 'state_' + sport, userId: RX.SYSTEM_USER, value: st as any, version: version, permissionRead: 0, permissionWrite: 0 };
}
function lmHeldSum(st: LmState, but: string): number {
  var sum = 0;
  for (var id in st.held) if (id !== but) sum += st.held[id].w;
  return sum;
}
// What the app shows: which sports take predictions now.
function lmOpen(nk: nkruntime.Nakama): { [sport: string]: boolean } {
  var all = lmSettings(nk).all;
  return { football: all['football'].on, race: all['race'].on };
}
function lmRequireOpen(nk: nkruntime.Nakama, sport: string): void {
  if (!lmSettings(nk).all[sport].on) throw rxError(ERR.FAILED_PRECONDITION, 'predictions are closed for now');
}

// ---------------------------------------------------------------- the worst result

// The most points a race can cost. A choice that may come back instead of losing (it needs more
// than three written arrivals, or is a duel) is not counted on as an income. The orders of
// arrival are searched with a bound; when the search grows too long the bound itself is the
// answer, so the result may be too high but never too low.
function lmWorstRace(race: Race, book: LmBook): number {
  interface P { m: string; ns: number[]; ord: boolean; top: number; w: number }
  var pos: P[] = [], income = 0, base = 0, duels: { [pair: string]: number } = {}, named: { [n: string]: boolean } = {}, depth = 1, most: { [m: string]: number } = {};
  for (var key in book) {
    var cut = key.indexOf('|'), market = key.substr(0, cut), pick = key.substr(cut + 1), b = book[key];
    var ns = pick === 'odd' || pick === 'even' ? [] : pick.split('-').map(Number), gone = false;
    for (var i = 0; i < ns.length; i++) { var r = rcRunner(race, ns[i]); if (!r || r.out) gone = true; }
    if (gone) continue; // comes back
    if (market === 'race_duel') {
      var pair = ns.slice().sort(function (x, y) { return x - y; }).join('-');
      duels[pair] = Math.max(duels[pair] || 0, b.p - b.s);
      continue;
    }
    var placed = /^race_place(\d)$/.exec(market);
    var m = placed ? { k: 1, top: Number(placed[1]), ord: false } : RC_MARKETS[market];
    if (!m) continue;
    var soft = m.top > 3;
    if (!soft) income += b.s;
    pos.push({ m: market, ns: ns.length ? ns : [pick === 'odd' ? -1 : -2], ord: m.ord, top: m.top, w: soft ? b.p - b.s : b.p });
    for (var j = 0; j < ns.length; j++) named[ns[j]] = true;
    depth = Math.max(depth, m.top);
    // how many choices of one market can be right together
    most[market] = market === 'race_couplace' ? 3 : market === 'race_2of4' ? 6 : m.k === 1 ? m.top : 1;
  }
  for (var d in duels) base += duels[d];
  pos.sort(function (x, y) { return y.w - x.w; });
  // horses nobody chose are all alike, but for being odd or even: -1 and -2 stand for them
  var horses: number[] = [], spare = 0, odd = false, even = false;
  for (var h = 0; h < race.runners.length; h++) {
    var run = race.runners[h];
    if (run.out) continue;
    if (named[run.n]) horses.push(run.n);
    else { spare++; if (run.n % 2 === 1) odd = true; else even = true; }
  }
  depth = Math.min(depth, horses.length + spare);

  // which choices are still possible after these arrivals, and the most they can pay together
  var alive = function (list: P[], arr: number[]): { left: P[]; bound: number } {
    var left: P[] = [], used: { [m: string]: number } = {}, bound = 0;
    for (var i = 0; i < list.length; i++) {
      var p = list[i], ok = true;
      if (p.ns[0] < 0) ok = !arr.length || (arr[0] === -1 || (arr[0] > 0 && arr[0] % 2 === 1)) === (p.ns[0] === -1);
      else if (p.ord) for (var j = 0; ok && j < arr.length && j < p.ns.length; j++) ok = arr[j] === p.ns[j];
      else {
        var miss = 0;
        for (var k = 0; k < p.ns.length; k++) { var at = arr.indexOf(p.ns[k]); if (at < 0 || at >= p.top) miss++; }
        ok = miss <= Math.max(0, p.top - arr.length);
      }
      if (!ok) continue;
      left.push(p);
      if ((used[p.m] = (used[p.m] || 0) + 1) <= most[p.m]) bound += p.w; // the list is sorted, the dearest first
    }
    return { left: left, bound: bound };
  };
  var best = 0, work = 0;
  var walk = function (list: P[], arr: number[], bound: number, blanks: number): void {
    if (bound <= best) return;
    if (arr.length >= depth || work > LM.WORK) { best = bound; return; }
    var next: { arr: number[]; left: P[]; bound: number; blanks: number }[] = [];
    var add = function (n: number): void {
      var a = arr.concat([n]), x = alive(list, a);
      work += list.length + 1;
      if (x.bound > best) next.push({ arr: a, left: x.left, bound: x.bound, blanks: blanks - (n < 0 ? 1 : 0) });
    };
    for (var i = 0; i < horses.length; i++) if (arr.indexOf(horses[i]) < 0) add(horses[i]);
    if (blanks > 0) {
      if (arr.length) add(-3);
      else { if (odd) add(-1); if (even) add(-2); }
    }
    next.sort(function (x, y) { return y.bound - x.bound; });
    for (var j = 0; j < next.length; j++) walk(next[j].left, next[j].arr, next[j].bound, next[j].blanks);
  };
  var first = alive(pos, []);
  walk(first.left, [], first.bound, spare);
  return Math.max(0, base, base + best - income);
}

// The most points a match can cost, over every score up to 4 goals a side in each half. What
// needs the order or the minutes of the goals may come back, so it is not counted as an income.
function lmWorstMatch(book: LmBook): number {
  interface P { w: (s: OmScore) => boolean; b?: (s: OmScore) => boolean; s: number; p: number }
  var full: P[] = [], halves: P[] = [], order: { k: string; g: string; v: number }[] = [], income = 0, picks: { [m: string]: OmPick[] } = {};
  for (var key in book) {
    var cut = key.indexOf('|'), market = key.substr(0, cut), pick = key.substr(cut + 1), b = book[key];
    if (rxIndexOf(OM_ORDER, market) !== -1) { order.push({ k: pick, g: market + (market === 'race' ? pick.slice(-1) : ''), v: b.p - b.s }); continue; }
    if (!picks[market]) picks[market] = omPicks(market);
    for (var i = 0; i < picks[market].length; i++) {
      if (picks[market][i].k !== pick) continue;
      var half = rxIndexOf(OM_HALVES, market) !== -1;
      (half ? halves : full).push({ w: picks[market][i].w, b: picks[market][i].b, s: half ? 0 : b.s, p: half ? b.p - b.s : b.p });
      if (!half) income += b.s;
    }
  }
  var pay = function (list: P[], s: OmScore): number {
    var sum = 0;
    for (var i = 0; i < list.length; i++) sum += list[i].b && (list[i].b as any)(s) ? list[i].s : list[i].w(s) ? list[i].p : 0;
    return sum;
  };
  var goals = function (h: number, a: number): number {
    var most: { [g: string]: number } = {}, sum = 0;
    for (var i = 0; i < order.length; i++) {
      var o = order[i], m = /^(Home|Away|Neither) to ([23])$/.exec(o.k), k = m ? Number(m[2]) : 1, who = m ? m[1] : o.k;
      if (who === 'Home' ? h >= k : who === 'Away' ? a >= k : h < k && a < k) most[o.g] = Math.max(most[o.g] || 0, o.v);
    }
    for (var g in most) sum += most[g];
    return sum;
  };
  var worst = 0;
  for (var h = 0; h <= 8; h++)
    for (var a = 0; a <= 8; a++) {
      var most = 0;
      if (halves.length)
        for (var h1 = Math.max(0, h - 4); h1 <= Math.min(4, h); h1++)
          for (var a1 = Math.max(0, a - 4); a1 <= Math.min(4, a); a1++) most = Math.max(most, pay(halves, { h1: h1, a1: a1, h2: h - h1, a2: a - a1 }));
      var firm = pay(full, { h1: 0, a1: 0, h2: h, a2: a }) - income, rest = most + goals(h, a);
      worst = Math.max(worst, rest, firm + rest);
    }
  return worst;
}

// ---------------------------------------------------------------- one more prediction

// The writes that reserve one more prediction, to go into the same storageWrite as it. Throws
// when it would pass the cap or the budget, and says how many points still fit.
function lmReserve(ctx: nkruntime.Context, nk: nkruntime.Nakama, sport: string, race: Race | null, ev: { id: string; ts: number; name: string }, market: string, pick: string, points: number, price: number): nkruntime.StorageWriteRequest[] {
  var set = lmSettings(nk).all[sport];
  if (!set.on) throw rxError(ERR.FAILED_PRECONDITION, 'predictions are closed for now');
  var cur = lmState(nk, sport), key = sport + '_' + ev.id;
  var had = nk.storageRead([{ collection: LM.BOOK, key: key, userId: RX.SYSTEM_USER }]);
  var book: LmBook = had.length ? ((had[0].value as any).b as LmBook) : {};
  var id = market + '|' + pick, old = book[id];
  var cost = function (n: number): number {
    book[id] = { s: (old ? old.s : 0) + n, p: (old ? old.p : 0) + Math.floor(n * price + 1e-6) };
    return race ? lmWorstRace(race, book) : lmWorstMatch(book);
  };
  var room = Math.min(set.cap, set.budget + cur.st.net - lmHeldSum(cur.st, ev.id));
  var worst = cost(points);
  // one that costs nothing more is always welcome: it only makes the worst result better
  if (worst > room && !(cur.st.held[ev.id] && worst <= cur.st.held[ev.id].w)) {
    // finished matches and races may still hold a part of the budget
    if (room < set.cap && lmSettle(ctx, nk, sport, 2)) return lmReserve(ctx, nk, sport, race, ev, market, pick, points, price);
    var lo = 0, hi = points;
    while (hi - lo > 1) { var mid = Math.floor((lo + hi) / 2); if (cost(mid) <= room) lo = mid; else hi = mid; }
    throw rxError(ERR.FAILED_PRECONDITION, 'over the limit, at most ' + (lo >= PR.MIN ? lo : 0));
  }
  var was = cur.st.held[ev.id];
  cur.st.held[ev.id] = { w: worst, ts: ev.ts, name: ev.name, n: (was ? was.n : 0) + 1, put: (was ? was.put : 0) + points };
  return [
    { collection: LM.BOOK, key: key, userId: RX.SYSTEM_USER, value: { b: book }, version: had.length ? had[0].version : '*', permissionRead: 0, permissionWrite: 0 },
    lmStateWrite(sport, cur.st, cur.version),
  ];
}

// Writes a prediction, its points and its reserve together. Another player's prediction at the
// same moment only means trying again; the same player pressing twice does not.
function lmPlace(ctx: nkruntime.Context, nk: nkruntime.Nakama, userId: string, p: Prediction, sport: string, race: Race | null): string {
  var seen = '';
  for (var go = 0; go < 6; go++) {
    var cur = prPoints(nk, userId);
    if (seen && cur.version !== seen) break;
    seen = cur.version;
    if (cur.points < p.points) throw rxError(ERR.FAILED_PRECONDITION, 'not enough points');
    var ev = { id: p.match, ts: p.ts, name: race ? race.name : p.h + ' - ' + p.a };
    var hold = lmReserve(ctx, nk, sport, race, ev, p.market, p.pick, p.points, p.price);
    try {
      nk.storageWrite([
        { collection: PR.LIST, key: p.id, userId: userId, value: p as any, version: '*', permissionRead: 1, permissionWrite: 0 },
        prPointsWrite(userId, cur.points - p.points, cur.day, cur.version),
      ].concat(hold as any) as nkruntime.StorageWriteRequest[]);
      return JSON.stringify({ ok: true, points: cur.points - p.points, item: p });
    } catch (e) {}
  }
  throw rxError(ERR.ABORTED, 'try again');
}

// Gives back what finished matches and races reserved and counts what they really cost, with the
// same judges as the players' predictions. At most [ask] match pages are asked for.
function lmSettle(ctx: nkruntime.Context, nk: nkruntime.Nakama, sport: string, ask: number): boolean {
  var cur = lmState(nk, sport), now = Date.now(), done: string[] = [];
  var over = ctx.env && ctx.env['RIVALX_DEV'] === '1' && ctx.env['RIVALX_FEED_BASE'] ? 0 : 100 * 60000;
  for (var id in cur.st.held) {
    var h = cur.st.held[id], race: Race | null = null, r: OmResult | null = null;
    if (sport === 'race') {
      var found = rcRead(nk, id);
      race = found ? found.race : null;
      if (race && race.st === 'open' && now < h.ts * 1000 + 3 * 86400000) continue;
    } else {
      if (now < h.ts * 1000 + over || ask-- <= 0) continue;
      var page = prFeed(ctx, nk, 'm/' + id + '.json', 120, function (d) { return { r: omResult(d) }; });
      r = page ? page.r : null;
      if (!r && now < h.ts * 1000 + 3 * 86400000) continue;
    }
    var had = nk.storageRead([{ collection: LM.BOOK, key: sport + '_' + id, userId: RX.SYSTEM_USER }]);
    var book: LmBook = had.length ? ((had[0].value as any).b as LmBook) : {}, net = 0, open = false;
    for (var key in book) {
      var cut = key.indexOf('|'), market = key.substr(0, cut), pick = key.substr(cut + 1);
      var out = sport === 'race' ? rcJudge(race, market, pick, h.ts) : r ? omJudge(market, pick, r) : 'back';
      if (!out) open = true;
      net += out === 'won' ? book[key].s - book[key].p : out === 'lost' ? book[key].s : 0;
    }
    if (open) continue;
    cur.st.net += net;
    delete cur.st.held[id];
    done.push(id);
  }
  if (!done.length) return false;
  try {
    nk.storageWrite([lmStateWrite(sport, cur.st, cur.version)]);
  } catch (e) {
    return false; // someone else changed it: the next look settles it
  }
  try {
    nk.storageDelete(done.map(function (id) { return { collection: LM.BOOK, key: sport + '_' + id, userId: RX.SYSTEM_USER }; }));
  } catch (e) {}
  return true;
}

// ---------------------------------------------------------------- the dashboard

function lmView(ctx: nkruntime.Context, nk: nkruntime.Nakama): string {
  var all = lmSettings(nk).all, out: { [sport: string]: any } = {};
  for (var i = 0; i < LM.SPORTS.length; i++) {
    var sport = LM.SPORTS[i], st = lmState(nk, sport).st, held = lmHeldSum(st, ''), list: any[] = [];
    for (var id in st.held) list.push({ id: id, name: st.held[id].name, ts: st.held[id].ts, worst: st.held[id].w, n: st.held[id].n, put: st.held[id].put });
    list.sort(function (a, b) { return b.worst - a.worst; });
    out[sport] = { on: all[sport].on, budget: all[sport].budget, cap: all[sport].cap, net: st.net, held: held, free: Math.max(0, all[sport].budget + st.net - held), count: list.length, events: list.slice(0, 30) };
  }
  return JSON.stringify({ sports: out, canEdit: rxHasRole(ctx, nk, String(ctx.userId), 'owner') });
}

function rpcAdminLimits(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'content');
  lmSettle(ctx, nk, 'football', 8);
  lmSettle(ctx, nk, 'race', 0);
  return lmView(ctx, nk);
}

// {sport, on} for the content team; {sport, budget, cap} and {sport, reset} for the owner.
function rpcAdminLimitsSet(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'content');
  var q = rxParse(payload), sport = String(q.sport || '');
  if (rxIndexOf(LM.SPORTS, sport) === -1) throw rxError(ERR.INVALID, 'no such sport');
  var money = q.budget !== undefined || q.cap !== undefined;
  if (money || q.reset) rxRequireRole(ctx, nk, 'owner');
  var cur = lmSettings(nk), s = cur.all[sport], notes: string[] = [];
  if (q.on !== undefined) {
    if (typeof q.on !== 'boolean') throw rxError(ERR.INVALID, 'on is true or false');
    s.on = q.on;
    notes.push(q.on ? 'open' : 'closed');
  }
  if (money) {
    var budget = q.budget === undefined ? s.budget : q.budget, cap = q.cap === undefined ? s.cap : q.cap;
    var whole = function (v: any): boolean { return typeof v === 'number' && v >= 0 && v <= LM.MOST && v === Math.floor(v); };
    if (!whole(budget) || !whole(cap)) throw rxError(ERR.INVALID, 'a whole number of points');
    if (cap > budget) throw rxError(ERR.INVALID, 'the cap is over the budget');
    s.budget = budget;
    s.cap = cap;
    notes.push('budget ' + budget + ', cap ' + cap);
  }
  try {
    if (q.on !== undefined || money) nk.storageWrite([{ collection: LM.SET, key: 'main', userId: RX.SYSTEM_USER, value: cur.all as any, version: cur.version, permissionRead: 0, permissionWrite: 0 }]);
    if (q.reset) {
      var st = lmState(nk, sport);
      notes.push('results reset from ' + st.st.net);
      st.st.net = 0;
      nk.storageWrite([lmStateWrite(sport, st.st, st.version)]);
    }
  } catch (e) {
    throw rxError(ERR.ABORTED, 'the limits changed meanwhile, try again');
  }
  if (notes.length) adAudit(nk, ctx, 'limits', { note: sport + ': ' + notes.join(', ') });
  return lmView(ctx, nk);
}
