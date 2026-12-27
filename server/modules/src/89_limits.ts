// The prize budget of the free football predictions, and the switches of both sports.
// Points only, like everything in 89_predict: no wallet and no dinar is touched.
//   - a switch per sport: it takes predictions or it does not,
//   - a cap: the most points one match may cost, whatever its result,
//   - a budget: the worst result of every open match together stays inside it.
// The worst result is reserved with the prediction itself, in one write, and is replaced by the
// real one when the match is over. The horse races need no budget: there the players take each
// other's calls in the arena (89_calls) and the house has no side.

var LM = { CUT: 3, SET: 'limits', BOOK: 'limit_books', SPORTS: ['football', 'race'], BUDGET: 1000000, CAP: 100000, MOST: 1000000000 };

interface LmSet { on: boolean; budget: number; cap: number }
interface LmHeld { w: number; ts: number; name: string; n: number; put: number } // worst cost, start, name, predictions, points put
// net: points kept (+) or paid out (-) so far. The coupons (89_coupons) are held apart: cw, cn, cp are
// their whole cost, count and points; on, what they could cost on each match and choice.
interface LmState { held: { [ev: string]: LmHeld }; net: number; cw: number; cn: number; cp: number; on: { [match: string]: { w: number; k: { [key: string]: number } } } }
interface LmPos { s: number; p: number } // points put, points paid when right
interface LmBook { [marketPick: string]: LmPos }

function lmSettings(nk: nkruntime.Nakama): { all: { [sport: string]: LmSet }; exact: boolean; auto: boolean; every: boolean; review: number; cut: number; version: string } {
  var r = nk.storageRead([{ collection: LM.SET, key: 'main', userId: RX.SYSTEM_USER }]);
  var v: any = r.length ? r[0].value : {}, all: { [sport: string]: LmSet } = {};
  for (var i = 0; i < LM.SPORTS.length; i++) {
    var x = v[LM.SPORTS[i]] || {};
    all[LM.SPORTS[i]] = { on: x.on !== false, budget: x.budget >= 0 ? Number(x.budget) : LM.BUDGET, cap: x.cap >= 0 ? Number(x.cap) : LM.CAP };
  }
  return { all: all, exact: v.exact !== false, auto: v.auto !== false, every: v.every !== false, review: v.review >= 0 ? Number(v.review) : RV.FROM, cut: v.cut >= 0 ? Number(v.cut) : LM.CUT, version: r.length ? r[0].version : '*' };
}
function lmState(nk: nkruntime.Nakama, sport: string): { st: LmState; version: string } {
  var r = nk.storageRead([{ collection: LM.SET, key: 'state_' + sport, userId: RX.SYSTEM_USER }]);
  // a plain copy: what is added to an object read from the server is stored as a copy of its own,
  // so a later change to it would be lost
  var v: any = r.length ? JSON.parse(JSON.stringify(r[0].value)) : {};
  return { st: { held: v.held || {}, net: Number(v.net) || 0, cw: Number(v.cw) || 0, cn: Number(v.cn) || 0, cp: Number(v.cp) || 0, on: v.on || {} }, version: r.length ? r[0].version : '*' };
}
function lmStateWrite(sport: string, st: LmState, version: string): nkruntime.StorageWriteRequest {
  return { collection: LM.SET, key: 'state_' + sport, userId: RX.SYSTEM_USER, value: st as any, version: version, permissionRead: 0, permissionWrite: 0 };
}
function lmHeldSum(st: LmState, but: string): number {
  var sum = st.cw;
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
function lmReserve(ctx: nkruntime.Context, nk: nkruntime.Nakama, sport: string, ev: { id: string; ts: number; name: string }, market: string, pick: string, points: number, price: number): nkruntime.StorageWriteRequest[] {
  var set = lmSettings(nk).all[sport];
  if (!set.on) throw rxError(ERR.FAILED_PRECONDITION, 'predictions are closed for now');
  var cur = lmState(nk, sport), key = sport + '_' + ev.id;
  var had = nk.storageRead([{ collection: LM.BOOK, key: key, userId: RX.SYSTEM_USER }]);
  var book: LmBook = had.length ? ((had[0].value as any).b as LmBook) : {};
  var id = market + '|' + pick, old = book[id];
  var cost = function (n: number): number {
    book[id] = { s: (old ? old.s : 0) + n, p: (old ? old.p : 0) + Math.floor(n * price + 1e-6) };
    return lmWorstMatch(book);
  };
  var room = Math.min(set.cap - (cur.st.on[ev.id] ? cur.st.on[ev.id].w : 0), set.budget + cur.st.net - lmHeldSum(cur.st, ev.id));
  var worst = cost(points);
  // one that costs nothing more is always welcome: it only makes the worst result better
  if (worst > room && !(cur.st.held[ev.id] && worst <= cur.st.held[ev.id].w)) {
    // finished matches may still hold a part of the budget
    if (room < set.cap && lmSettle(ctx, nk, sport, 2)) return lmReserve(ctx, nk, sport, ev, market, pick, points, price);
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
function lmPlace(ctx: nkruntime.Context, nk: nkruntime.Nakama, logger: nkruntime.Logger, userId: string, p: Prediction, sport: string): string {
  var seen = '';
  for (var go = 0; go < 6; go++) {
    var cur = prPoints(nk, userId);
    if (seen && cur.version !== seen) break;
    seen = cur.version;
    if (cur.points < p.points) throw rxError(ERR.FAILED_PRECONDITION, 'not enough points');
    var ev = { id: p.match, ts: p.ts, name: p.h + ' - ' + p.a };
    // asking for the prices took time: nothing is written once the first match has begun
    if (p.ts * 1000 <= Date.now()) throw rxError(ERR.FAILED_PRECONDITION, 'the match has started');
    // the owner looks at every one, or only at those that could bring the review amount
    var set = lmSettings(nk);
    p.status = set.every || (set.review > 0 && p.pays >= set.review) ? 'review' : 'open';
    var hold = p.legs ? cpReserve(ctx, nk, p) : lmReserve(ctx, nk, sport, ev, p.market, p.pick, p.points, p.price);
    try {
      nk.storageWrite([
        { collection: PR.LIST, key: p.id, userId: userId, value: p as any, version: '*', permissionRead: 1, permissionWrite: 0 },
        prPointsWrite(userId, cur.points - p.points, cur.day, cur.version),
      ].concat(hold as any, (p.status === 'review' ? [{ collection: RV.WAIT, key: p.id, userId: RX.SYSTEM_USER, value: { u: userId, ts: p.ts }, version: '*', permissionRead: 0, permissionWrite: 0 }] : []) as any) as nkruntime.StorageWriteRequest[]);
    } catch (e) {
      continue;
    }
    rsSoon(nk, p.ts * 1000);
    if (p.status === 'review') rvTell(ctx, nk, logger, p);
    return JSON.stringify({ ok: true, points: cur.points - p.points, item: p });
  }
  throw rxError(ERR.ABORTED, 'try again');
}

// Gives back what finished matches reserved and counts what they really cost, with the
// same judges as the players' predictions. At most [ask] match pages are asked for.
function lmSettle(ctx: nkruntime.Context, nk: nkruntime.Nakama, sport: string, ask: number): boolean {
  if (sport === 'football' && !rvSweep(nk)) return false;
  var some = sport === 'football' && cpSettle(ctx, nk, ask * 2);
  return lmSettleMatches(ctx, nk, sport, ask) || some;
}
function lmSettleMatches(ctx: nkruntime.Context, nk: nkruntime.Nakama, sport: string, ask: number): boolean {
  var cur = lmState(nk, sport), now = Date.now(), done: string[] = [];
  var over = prOver(ctx);
  for (var id in cur.st.held) {
    var h = cur.st.held[id];
    if (now < h.ts * 1000 + over || ask-- <= 0) continue;
    var r = prResult(ctx, nk, id);
    if (!r && now < h.ts * 1000 + 3 * 86400000) continue;
    var had = nk.storageRead([{ collection: LM.BOOK, key: sport + '_' + id, userId: RX.SYSTEM_USER }]);
    var book: LmBook = had.length ? ((had[0].value as any).b as LmBook) : {}, net = 0;
    for (var key in book) {
      var cut = key.indexOf('|'), market = key.substr(0, cut), pick = key.substr(cut + 1);
      var out = r ? omJudge(market, pick, r) : 'back';
      net += out === 'won' ? book[key].s - book[key].p : out === 'lost' ? book[key].s : 0;
    }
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
  var set = all['football'], st = lmState(nk, 'football').st, held = lmHeldSum(st, ''), list: any[] = [];
  for (var id in st.held) list.push({ id: id, name: st.held[id].name, ts: st.held[id].ts, worst: st.held[id].w + (st.on[id] ? st.on[id].w : 0), n: st.held[id].n, put: st.held[id].put });
  list.sort(function (a, b) { return b.worst - a.worst; });
  out['football'] = { on: set.on, budget: set.budget, cap: set.cap, net: st.net, held: held, free: Math.max(0, set.budget + st.net - held), count: list.length, coupons: { n: st.cn, put: st.cp, worst: st.cw }, events: list.slice(0, 30) };
  // the arena of the races: calls that wait for a player, and points standing between players
  var calls = clAll(nk), waiting = 0, matched = 0;
  for (var i = 0; i < calls.length; i++) {
    if (calls[i].st === 'done') continue;
    if (calls[i].left > 0 && calls[i].ts * 1000 > Date.now()) waiting++;
    for (var j = 0; j < calls[i].takes.length; j++) matched += calls[i].takes[j].held + calls[i].takes[j].put;
  }
  out['race'] = { on: all['race'].on, waiting: waiting, matched: matched };
  var left = nk.storageRead([{ collection: PR.FEED_CACHE, key: 'ro_quota', userId: RX.SYSTEM_USER }]);
  var odds = { on: roOn(ctx), exact: lmSettings(nk).exact, auto: lmSettings(nk).auto, every: lmSettings(nk).every, review: lmSettings(nk).review, cut: lmSettings(nk).cut, left: left.length ? Number(left[0].value['left']) : null, at: left.length ? Number(left[0].value['at']) : 0 };
  return JSON.stringify({ sports: out, odds: odds, canEdit: rxHasRole(ctx, nk, String(ctx.userId), 'owner') });
}

function rpcAdminLimits(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'content');
  lmSettle(ctx, nk, 'football', 8);
  return lmView(ctx, nk);
}

// {sport, on} for the content team; {sport, budget, cap} and {sport, reset} for the owner.
function rpcAdminLimitsSet(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'content');
  var q = rxParse(payload), sport = String(q.sport || '');
  if (rxIndexOf(LM.SPORTS, sport) === -1) throw rxError(ERR.INVALID, 'no such sport');
  if (q.exact !== undefined && (typeof q.exact !== 'boolean' || sport !== 'football')) throw rxError(ERR.INVALID, 'exact is true or false, for football');
  if (q.auto !== undefined && (typeof q.auto !== 'boolean' || sport !== 'football')) throw rxError(ERR.INVALID, 'auto is true or false, for football');
  if (q.every !== undefined && (typeof q.every !== 'boolean' || sport !== 'football')) throw rxError(ERR.INVALID, 'every is true or false, for football');
  if (q.review !== undefined && (sport !== 'football' || typeof q.review !== 'number' || q.review < 0 || q.review > LM.MOST || q.review !== Math.floor(q.review))) throw rxError(ERR.INVALID, 'a whole number of points');
  if (q.cut !== undefined && (sport !== 'football' || typeof q.cut !== 'number' || !(q.cut >= 0 && q.cut <= 15) || Math.abs(q.cut * 10 - Math.round(q.cut * 10)) > 1e-6)) throw rxError(ERR.INVALID, 'the cut is 0 to 15 percent');
  var money = q.budget !== undefined || q.cap !== undefined;
  if ((money || q.reset) && sport === 'race') throw rxError(ERR.INVALID, 'the races have no budget');
  if (money || q.reset || q.exact !== undefined || q.auto !== undefined || q.every !== undefined || q.review !== undefined || q.cut !== undefined) rxRequireRole(ctx, nk, 'owner');
  var cur = lmSettings(nk), s = cur.all[sport], notes: string[] = [];
  if (q.on !== undefined) {
    if (typeof q.on !== 'boolean') throw rxError(ERR.INVALID, 'on is true or false');
    s.on = q.on;
    notes.push(q.on ? 'open' : 'closed');
  }
  var exact = q.exact === undefined ? cur.exact : q.exact;
  var auto = q.auto === undefined ? cur.auto : q.auto;
  if (q.auto !== undefined) notes.push(auto ? 'prices go down where many go' : 'prices stay');
  var every = q.every === undefined ? cur.every : q.every;
  if (q.every !== undefined) notes.push(every ? 'every prediction is reviewed' : 'small predictions accepted at once');
  var review = q.review === undefined ? cur.review : q.review;
  if (q.review !== undefined) notes.push(review ? 'review from ' + review : 'no review');
  var cut = q.cut === undefined ? cur.cut : q.cut;
  if (q.cut !== undefined) notes.push('prices ' + cut + '% under the bookmaker');
  if (q.exact !== undefined) notes.push(exact ? 'bookmaker prices only' : 'own prices too');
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
    if (q.on !== undefined || money || q.exact !== undefined || q.auto !== undefined || q.every !== undefined || q.review !== undefined || q.cut !== undefined) nk.storageWrite([{ collection: LM.SET, key: 'main', userId: RX.SYSTEM_USER, value: { football: cur.all['football'], race: cur.all['race'], exact: exact, auto: auto, every: every, review: review, cut: cut }, version: cur.version, permissionRead: 0, permissionWrite: 0 }]);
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
