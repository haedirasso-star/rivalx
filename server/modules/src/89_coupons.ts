// Coupons: several football matches in one prediction, with the same free points.
//   - 2 to 10 choices, one per match, every match before its kick-off,
//   - a choice at 1.099 or less is a single: it never enters a coupon,
//   - every price is the server's own at that moment; another one needs a new yes,
//   - what a coupon could cost is reserved in full with it, in one write: it counts in the budget
//     and in the cap of each of its matches,
//   - the phone names each coupon once (rid): sent twice, it is still one coupon,
//   - one wrong choice loses it; a match that was not played leaves it, at the price of the rest.

var CP = { MARKET: 'combo', LEAST: 2, MOST: 10, SINGLE: 1.099, TOP: 1000, BOOK: 'coupon_books' };

interface CpLeg {
  match: string;
  ts: number;
  lg: string;
  h: string;
  a: string;
  market: string;
  pick: string;
  price: number;
  st?: string; // won | lost | back, once known
  score?: string;
}

// The price of all together, cut (never rounded up) to three digits.
function cpPrice(legs: { price: number }[]): number {
  var v = 1;
  for (var i = 0; i < legs.length; i++) v *= legs[i].price;
  return Math.floor(v * 1000 + 1e-6) / 1000;
}
function cpPays(points: number, price: number): number {
  return Math.floor(points * price + 1e-6);
}
// '' while it is not decided.
function cpJudge(legs: CpLeg[], points: number): { out: string; price: number; pays: number } {
  var good: CpLeg[] = [], known = 0;
  for (var i = 0; i < legs.length; i++) {
    if (legs[i].st === 'lost') return { out: 'lost', price: 0, pays: 0 };
    if (legs[i].st) known++;
    if (legs[i].st === 'won') good.push(legs[i]);
  }
  if (known < legs.length) return { out: '', price: 0, pays: 0 };
  if (!good.length) return { out: 'back', price: 1, pays: points };
  var price = cpPrice(good);
  return { out: 'won', price: price, pays: cpPays(points, price) };
}
// Fills in the choices that can be judged now. true when one of them was.
function cpLook(legs: CpLeg[], result: (match: string) => OmResult | null | undefined, over: number): boolean {
  var now = Date.now(), some = false;
  for (var i = 0; i < legs.length; i++) {
    var l = legs[i];
    if (l.st || now < l.ts * 1000 + over) continue;
    var r = result(l.match);
    var st = r ? omJudge(l.market, l.pick, r) : r === null && now > l.ts * 1000 + 3 * 86400000 ? 'back' : '';
    if (!st) continue;
    l.st = st;
    if (r && r.h >= 0) l.score = r.h + ' - ' + r.a;
    some = true;
  }
  return some;
}

// The choices as the phone sent them; throws on anything a real phone would not send.
function cpRead(q: any): { match: string; market: string; pick: string; price: number }[] {
  var list = q.legs, out: { match: string; market: string; pick: string; price: number }[] = [], seen: { [m: string]: boolean } = {};
  if (!list || typeof list.length !== 'number' || list.length < 1 || list.length > CP.MOST) throw rxError(ERR.INVALID, 'a coupon has 2 to ' + CP.MOST + ' matches');
  for (var i = 0; i < list.length; i++) {
    var l = list[i] || {}, id = String(l.match || '');
    if (!/^\d{1,12}$/.test(id)) throw rxError(ERR.INVALID, 'match not found');
    if (seen['m' + id]) throw rxError(ERR.INVALID, 'one choice for each match');
    seen['m' + id] = true;
    out.push({ match: id, market: String(l.market || ''), pick: String(l.pick || ''), price: Number(l.price) });
  }
  return out;
}

// Every choice at its price now, or why it cannot be taken: started | none | stale | single.
function cpNow(ctx: nkruntime.Context, nk: nkruntime.Nakama, asked: { match: string; market: string; pick: string }[]): { legs: CpLeg[]; view: { match: string; price: number; why: string }[]; good: boolean } {
  var all = prMatches(ctx, nk), legs: CpLeg[] = [], view: { match: string; price: number; why: string }[] = [], good = true;
  for (var i = 0; i < asked.length; i++) {
    var q = asked[i], m: any = null, price = 0, why = '';
    for (var j = 0; j < all.length; j++) if (all[j].id === q.match) m = all[j];
    if (!m || prStarted(ctx, nk, m)) why = 'started';
    else
      try {
        price = prPriceNow(ctx, nk, m, q.market, q.pick);
        if (price <= CP.SINGLE) why = 'single';
      } catch (e) {
        why = String((e as any).message || e).indexOf('not fresh') !== -1 ? 'stale' : 'none';
      }
    view.push({ match: q.match, price: price, why: why });
    if (why) good = false;
    else legs.push({ match: m.id, ts: m.ts, lg: m.lg, h: m.h.n, a: m.a.n, market: q.market, pick: q.pick, price: price });
  }
  return { legs: legs, view: view, good: good };
}

// {legs: [{match, market, pick}]}: what the coupon is worth now.
function rpcCouponQuote(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var now = cpNow(ctx, nk, cpRead(rxParse(payload)));
  var c = prCatchUp(ctx, logger, nk, userId);
  return JSON.stringify({ legs: now.view, price: now.good ? cpPrice(now.legs) : 0, points: c.points, min: PR.MIN, most: CP.MOST, closed: !lmOpen(nk)['football'] });
}

// {rid, points, legs: [{match, market, pick, price}], accept: 'up' takes a better price unasked}
function rpcCouponPlace(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx), q = rxParse(payload), id = prRid(q, true);
  var again = prAgain(nk, userId, id);
  if (again) return again;
  var points = Number(q.points);
  if (!(points >= PR.MIN) || points !== Math.floor(points)) throw rxError(ERR.INVALID, 'the least is 10 points');
  lmRequireOpen(nk, 'football');
  var asked = cpRead(q);
  if (asked.length < CP.LEAST) throw rxError(ERR.INVALID, 'a coupon has 2 to ' + CP.MOST + ' matches');
  var now = cpNow(ctx, nk, asked);
  if (!now.good) return JSON.stringify({ refused: true, legs: now.view });
  for (var i = 0; i < asked.length; i++) {
    var d = now.legs[i].price - asked[i].price;
    if (!(Math.abs(d) <= 0.0001) && !(q.accept === 'up' && d > 0)) return JSON.stringify({ changed: true, legs: now.view, price: cpPrice(now.legs) });
  }
  var price = cpPrice(now.legs);
  if (price > CP.TOP) throw rxError(ERR.FAILED_PRECONDITION, 'the coupon price is over ' + CP.TOP);
  var c = prCatchUp(ctx, logger, nk, userId);
  if (c.list.filter(function (x) { return x.status === 'open' || x.status === 'review'; }).length >= PR.MAX_OPEN) throw rxError(ERR.FAILED_PRECONDITION, 'too many open predictions');
  var first = Math.min.apply(null, now.legs.map(function (l) { return l.ts; }));
  var p: Prediction = { id: id, match: '', ts: first, lg: '', h: 'قسيمة', a: now.legs.length + ' مباريات', market: CP.MARKET, pick: '', points: points, price: price, pays: cpPays(points, price), status: 'open', at: Date.now(), legs: now.legs };
  return lmPlace(ctx, nk, logger, userId, p, 'football');
}

// ---------------------------------------------------------------- the reserve

// Puts w points (or takes them back, sign -1) on every match and choice of a coupon.
function cpWeigh(st: LmState, legs: CpLeg[], w: number, sign: number): void {
  for (var i = 0; i < legs.length; i++) {
    var l = legs[i], on = st.on[l.match] || (st.on[l.match] = { w: 0, k: {} }), key = l.market + '|' + l.pick;
    on.w += sign * w;
    on.k[key] = (on.k[key] || 0) + sign * w;
    if (on.k[key] <= 0) delete on.k[key];
    if (on.w <= 0) delete st.on[l.match];
  }
}

// The writes that reserve the whole cost of a coupon, for the same storageWrite as itself.
function cpReserve(ctx: nkruntime.Context, nk: nkruntime.Nakama, p: Prediction, last?: boolean): nkruntime.StorageWriteRequest[] {
  var set = lmSettings(nk).all['football'];
  if (!set.on) throw rxError(ERR.FAILED_PRECONDITION, 'predictions are closed for now');
  var cur = lmState(nk, 'football'), legs = p.legs as CpLeg[], room = set.budget + cur.st.net - lmHeldSum(cur.st, '');
  for (var i = 0; i < legs.length; i++) {
    var id = legs[i].match;
    room = Math.min(room, set.cap - (cur.st.held[id] ? cur.st.held[id].w : 0) - (cur.st.on[id] ? cur.st.on[id].w : 0));
  }
  var w = p.pays - p.points;
  if (w > room) {
    if (!last && lmSettle(ctx, nk, 'football', 2)) return cpReserve(ctx, nk, p, true);
    var lo = 0, hi = p.points;
    while (hi - lo > 1) { var mid = Math.floor((lo + hi) / 2); if (cpPays(mid, p.price) - mid <= room) lo = mid; else hi = mid; }
    throw rxError(ERR.FAILED_PRECONDITION, 'over the limit, at most ' + (lo >= PR.MIN ? lo : 0));
  }
  cur.st.cw += w;
  cur.st.cn += 1;
  cur.st.cp += p.points;
  cpWeigh(cur.st, legs, w, 1);
  return [
    { collection: CP.BOOK, key: p.id, userId: RX.SYSTEM_USER, value: { legs: legs, points: p.points, w: w } as any, version: '*', permissionRead: 0, permissionWrite: 0 },
    lmStateWrite('football', cur.st, cur.version),
  ];
}

// Frees what decided coupons reserved and counts what they cost, whether or not their players
// ever come back. The state and the marks go in one write: nothing is counted twice.
function cpSettle(ctx: nkruntime.Context, nk: nkruntime.Nakama, ask: number): boolean {
  var over = prOver(ctx), seen: { [m: string]: OmResult | null | undefined } = {}, cursor: string | undefined = undefined, rows: nkruntime.StorageObject[] = [];
  var result = function (m: string): OmResult | null | undefined {
    if (!(m in seen)) {
      if (ask-- <= 0) return undefined;
      seen[m] = prResult(ctx, nk, m);
    }
    return seen[m];
  };
  for (var page = 0; page < 20; page++) {
    var got: nkruntime.StorageObjectList = nk.storageList(RX.SYSTEM_USER, CP.BOOK, 100, cursor);
    rows = rows.concat(got.objects || []);
    cursor = got.cursor;
    if (!cursor) break;
  }
  var cur = lmState(nk, 'football'), writes: nkruntime.StorageWriteRequest[] = [], gone: string[] = [];
  for (var i = 0; i < rows.length && writes.length < 60; i++) {
    var v = JSON.parse(JSON.stringify(rows[i].value)), legs = v.legs as CpLeg[];
    if (v.done) { gone.push(rows[i].key); continue; }
    cpLook(legs, result, over);
    var j = cpJudge(legs, v.points);
    if (!j.out) continue;
    cur.st.net += j.out === 'won' ? v.points - j.pays : j.out === 'lost' ? v.points : 0;
    cur.st.cw = Math.max(0, cur.st.cw - v.w);
    cur.st.cn = Math.max(0, cur.st.cn - 1);
    cur.st.cp = Math.max(0, cur.st.cp - v.points);
    cpWeigh(cur.st, legs, v.w, -1);
    writes.push({ collection: CP.BOOK, key: rows[i].key, userId: RX.SYSTEM_USER, value: { done: true }, version: rows[i].version, permissionRead: 0, permissionWrite: 0 });
    gone.push(rows[i].key);
  }
  try {
    if (writes.length) nk.storageWrite(writes.concat([lmStateWrite('football', cur.st, cur.version)]));
  } catch (e) {
    return false; // someone else changed it: the next look settles them
  }
  try {
    if (gone.length) nk.storageDelete(gone.map(function (k) { return { collection: CP.BOOK, key: k, userId: RX.SYSTEM_USER }; }));
  } catch (e) {}
  return writes.length > 0;
}

// ---------------------------------------------------------------- the price where many go

// What each choice of these matches could cost by itself, singles and coupons together.
function lmLoads(nk: nkruntime.Nakama, ids: string[]): { cap: number; of: { [match: string]: { [key: string]: number } } } {
  var set = lmSettings(nk), out: { cap: number; of: { [match: string]: { [key: string]: number } } } = { cap: set.auto ? set.all['football'].cap : 0, of: {} };
  if (!out.cap || !ids.length) return out;
  var st = lmState(nk, 'football').st, want = ids.filter(function (id) { return !!st.held[id] || !!st.on[id]; });
  if (!want.length) return out;
  want.forEach(function (id) {
    out.of[id] = {};
    if (st.on[id]) for (var k in st.on[id].k) out.of[id][k] = st.on[id].k[k];
  });
  nk.storageRead(want.map(function (id) { return { collection: LM.BOOK, key: 'football_' + id, userId: RX.SYSTEM_USER }; })).forEach(function (r) {
    var id = r.key.substr(9), b = (r.value as any).b as LmBook;
    for (var k in b) out.of[id][k] = (out.of[id][k] || 0) + b[k].p - b[k].s;
  });
  return out;
}
// Every price of the bookmaker is sold lower here, by this many percent, cut to two digits and
// never rounded up: 2.17 becomes 2.1. Always under it, whatever the size; 0 when nothing under
// it is left to pay (then the choice is closed).
function lmCut(price: number, cut: number): number {
  if (!(cut > 0) || !(price > 1)) return price;
  var v = Math.min(Math.floor(price * (100 - cut) + 1e-6) / 100, Math.ceil(price * 100 - 1e-6) / 100 - 0.01);
  v = Math.round(Math.max(1.01, v) * 100) / 100;
  return v < price ? v : 0;
}
// Untouched until a choice holds 30% of the cap; then down step by step, 10% at the most.
function lmShade(price: number, load: number, cap: number): number {
  if (!(price > 1) || !(cap > 0) || !(load > cap * 0.3)) return price;
  var step = Math.ceil(Math.min(1, (load / cap - 0.3) / 0.7) * 5) / 5; // five steps, so it does not move with every player
  return Math.max(1.01, Math.floor(price * (1 - 0.1 * step) * 1000 + 1e-6) / 1000);
}
