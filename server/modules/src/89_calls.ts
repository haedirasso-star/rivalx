// Horse calls between players, in the arena: one player says a horse will (or will not) win or
// arrive in the first two or three, or that a combined bet will come in, at a price; the others take the opposite side, all of it or a part.
// Free points only, the same as the predictions: never bought, sent or turned into dinars, and
// no wallet is touched here. The house takes no side: what nobody took goes back to its owner.

var CL = { LIST: 'race_calls', SLIPS: 'call_slips', MAX_OPEN: 10, MAX_TAKES: 40, FEE: 0.1, LOW: 1.1, HIGH: 100, NOTE: 130, HIDDEN: 'call_hidden' };

interface CallTake {
  id: string;
  u: string;
  name: string;
  put: number; // the taker's points
  held: number; // the caller's points that stand against them
  at: number;
}
interface Call {
  id: string;
  no: string;
  by: string;
  name: string;
  race: string;
  rname: string;
  rno: number;
  track: string;
  ts: number;
  n: number;
  h: string;
  j: string;
  kind: string; // win | top2 | top3, or a combined market: race_trio, race_duel...
  pick?: string; // of a combined market: its horses, 7-3-1, or odd | even
  yes: boolean; // the caller's side
  price: number; // the caller's price
  pts: number; // what the caller put up
  left: number; // of it, not taken yet
  cover: number; // what is still needed to take all that is left
  takes: CallTake[];
  st: string; // open | done
  at: number;
}
// What a player keeps of a call: the receipt.
interface Slip {
  id: string;
  no: string;
  call: string;
  mine: boolean; // I made the call
  rname: string;
  rno: number;
  track: string;
  ts: number;
  n: number;
  h: string;
  j: string;
  kind: string;
  pick: string;
  yes: boolean; // my side
  price: number; // my price
  asked: number; // what I put up
  points: number; // of it, taken by others
  pays: number; // what comes back when I am right
  got: number; // what came back in the end
  rivals: string[];
  status: string; // wait | open | won | lost | back
  score: string;
  arr: Arrived[];
  at: number;
}

// The market of the race a call is about, as rcJudge knows it.
function clMarket(kind: string): string {
  return kind === 'win' ? 'race_win' : kind === 'top2' ? 'race_place2' : kind === 'top3' ? 'race_place3' : kind;
}
function clPick(c: Call): string {
  return c.pick || String(c.n);
}
// Reads what a new call is about; null when the race has no such choice.
function clChoice(race: Race, kind: string, q: { [k: string]: any }): { n: number; h: string; j: string; pick: string } | null {
  var tops: { [k: string]: number } = { win: 2, top2: 4, top3: 5 }; // runners each needs
  if (kind in tops) {
    var one = rcRunner(race, Number(q.horse));
    return one && !one.out && rcRunning(race) >= tops[kind] ? { n: one.n, h: one.h, j: one.j, pick: '' } : null;
  }
  var m = RC_MARKETS.hasOwnProperty(kind) ? RC_MARKETS[kind] : null;
  var pick = m && m.k !== 1 ? rcPick(race, kind, q.pick) : '';
  if (!m || !pick) return null;
  var names = m.k ? pick.split('-').map(function (x) { return (rcRunner(race, Number(x)) as Runner).h; }) : [];
  return { n: m.k ? Number(pick.split('-')[0]) : 0, h: names.join(kind === 'race_duel' ? ' > ' : ', '), j: '', pick: pick };
}
// Every horse of the call still runs.
function clRuns(race: Race, c: Call): boolean {
  var pick = clPick(c);
  if (pick === 'odd' || pick === 'even') return true;
  return pick.split('-').every(function (x) { var r = rcRunner(race, Number(x)); return !!r && !r.out; });
}
function clNo(nk: nkruntime.Nakama): string {
  return String(Date.now()).slice(-10) + String(rxRandomInt(nk, 0, 9));
}
function clFee(profit: number): number {
  return Math.floor(profit * CL.FEE + 1e-6);
}
function clRead(nk: nkruntime.Nakama, id: string): { call: Call; version: string } | null {
  if (!/^[a-z0-9-]{8,40}$/.test(id)) return null;
  var r = nk.storageRead([{ collection: CL.LIST, key: id, userId: RX.SYSTEM_USER }]);
  return r.length ? { call: r[0].value as any as Call, version: r[0].version } : null;
}
function clAll(nk: nkruntime.Nakama): Call[] {
  var out: Call[] = [], cursor: string | undefined = undefined;
  for (var page = 0; page < 6; page++) {
    var r: any = nk.storageList(RX.SYSTEM_USER, CL.LIST, 100, cursor);
    var objs = r.objects || [];
    for (var i = 0; i < objs.length; i++) out.push(objs[i].value as any as Call);
    cursor = r.cursor;
    if (!cursor) break;
  }
  return out;
}

// The receipts that follow from a call as it stands. verdict: '' while the race is not judged.
function clSlips(c: Call, verdict: string, race: Race | null): { u: string; slip: Slip }[] {
  var out: { u: string; slip: Slip }[] = [], arr = rcArrival(race);
  var order = arr.slice(0, 3).map(function (x) { return x.n; }).join(' · ');
  var make = function (id: string, no: string, u: string, mine: boolean, asked: number, points: number, pays: number, rivals: string[], at: number): void {
    var yes = mine ? c.yes : !c.yes;
    var right = verdict === '' || verdict === 'back' ? null : (verdict === 'won') === yes;
    var closed = c.st === 'done';
    var status = points === 0 ? (closed ? 'back' : 'wait') : verdict === '' ? 'open' : right === null ? 'back' : right ? 'won' : 'lost';
    var got = status === 'won' ? pays : status === 'back' ? points : 0;
    out.push({ u: u, slip: { id: id, no: no, call: c.id, mine: mine, rname: c.rname, rno: c.rno || 0, track: c.track, ts: c.ts, n: c.n, h: c.h, j: c.j, kind: c.kind, pick: c.pick || '', yes: yes, price: c.price, asked: asked, points: points, pays: pays, got: got, rivals: rivals, status: status, score: order, arr: arr, at: at } });
  };
  var held = 0, back = 0, names: string[] = [];
  for (var i = 0; i < c.takes.length; i++) {
    var t = c.takes[i];
    held += t.held;
    back += t.held + t.put - clFee(t.put);
    if (names.indexOf(t.name) < 0) names.push(t.name);
    make(t.id, c.no + '-' + (i + 1), t.u, false, t.put, t.put, t.put + t.held - clFee(t.held), [c.name], t.at);
    out[out.length - 1].slip.price = Math.round((1 + t.held / t.put) * 100) / 100;
  }
  make(c.id, c.no, c.by, true, c.pts, held, back, names, c.at);
  return out;
}

// Changes one call: the call, everybody's points and their receipts in one write, or nothing.
// Another player may get there first, then it is read and tried again.
function clChange(nk: nkruntime.Nakama, id: string, change: (c: Call) => { add: { [u: string]: number }; verdict: string; race: Race | null } | null): Call {
  for (var turn = 0; turn < 6; turn++) {
    var got = clRead(nk, id);
    if (!got) throw rxError(ERR.NOT_FOUND, 'call not found');
    var c = got.call;
    var r = change(c);
    if (!r) return c;
    if (clCommit(nk, c, got.version, r.add, r.verdict, r.race)) return c;
  }
  throw rxError(ERR.ABORTED, 'try again');
}
function clCommit(nk: nkruntime.Nakama, c: Call, version: string, add: { [u: string]: number }, verdict: string, race: Race | null): boolean {
  var writes: nkruntime.StorageWriteRequest[] = [{ collection: CL.LIST, key: c.id, userId: RX.SYSTEM_USER, value: c as any, version: version, permissionRead: 0, permissionWrite: 0 }];
  for (var u in add) {
    if (!add[u]) continue;
    var p = prPoints(nk, u);
    if (p.points + add[u] < 0) throw rxError(ERR.FAILED_PRECONDITION, 'not enough points');
    writes.push(prPointsWrite(u, p.points + add[u], p.day, p.version));
  }
  var slips = clSlips(c, verdict, race);
  for (var i = 0; i < slips.length; i++) writes.push({ collection: CL.SLIPS, key: slips[i].slip.id, userId: slips[i].u, value: slips[i].slip as any, permissionRead: 1, permissionWrite: 0 });
  try {
    nk.storageWrite(writes);
    return true;
  } catch (e) {
    return false;
  }
}

// Closes what has to be closed: what nobody took goes back when the race starts, and the
// result pays the right side. Returns the calls that are still open.
function clSweep(nk: nkruntime.Nakama, logger: nkruntime.Logger): Call[] {
  var all = clAll(nk), now = Date.now(), open: Call[] = [];
  var races: { [id: string]: Race | null } = {};
  for (var i = 0; i < all.length; i++) {
    var c = all[i];
    if (c.st === 'done') {
      if (c.ts * 1000 < now - 4 * 86400000) {
        try { nk.storageDelete([{ collection: CL.LIST, key: c.id, userId: RX.SYSTEM_USER }]); } catch (e) {}
      }
      continue;
    }
    if (!(c.race in races)) {
      var found = rcRead(nk, c.race);
      races[c.race] = found ? found.race : null;
    }
    var race = races[c.race];
    // the staff may have moved the start
    var ts = race ? race.ts : c.ts;
    var verdict = rcJudge(race, clMarket(c.kind), clPick(c), ts);
    var begun = ts * 1000 <= now || (race !== null && race.st !== 'open');
    if (!verdict && !(begun && c.left > 0) && ts === c.ts) {
      open.push(c);
      continue;
    }
    var judged = false;
    try {
      c = clChange(nk, c.id, function (x: Call) {
        judged = false;
        if (x.st === 'done') return null;
        x.ts = ts;
        var add: { [u: string]: number } = {};
        if (verdict || begun) {
          if (x.left > 0) add[x.by] = x.left;
          x.left = 0;
          x.cover = 0;
        }
        if (verdict || (begun && !x.takes.length)) x.st = 'done';
        if (verdict) for (var k = 0; k < x.takes.length; k++) {
          var t = x.takes[k];
          var up = function (u: string, v: number): void { add[u] = (add[u] || 0) + v; };
          if (verdict === 'back') { up(x.by, t.held); up(t.u, t.put); }
          else if ((verdict === 'won') === x.yes) up(x.by, t.held + t.put - clFee(t.put));
          else up(t.u, t.put + t.held - clFee(t.held));
        }
        judged = x.st === 'done';
        return { add: add, verdict: verdict, race: race };
      });
      if (c.st !== 'done') open.push(c);
      else if (judged) rsCall(nk, c, verdict, race);
    } catch (e) {
      logger.warn('call %s: %s', all[i].id, String((e as any).message || e));
    }
  }
  return open;
}

function clView(c: Call, me: string): { [k: string]: any } {
  var mine = 0;
  for (var i = 0; i < c.takes.length; i++) if (c.takes[i].u === me) mine += c.takes[i].put;
  return { id: c.id, no: c.no, name: c.name, isMine: c.by === me, race: c.race, rname: c.rname, track: c.track, ts: c.ts, n: c.n, h: c.h, j: c.j, kind: c.kind, pick: c.pick || '', yes: c.yes, price: c.price, pts: c.pts, left: c.left, cover: c.cover, took: mine, takers: c.takes.length, at: c.at };
}

// The calls a player refused: they leave that player's arena, the others still see them.
function clHidden(nk: nkruntime.Nakama, me: string): { ids: string[]; version: string } {
  var r = nk.storageRead([{ collection: CL.HIDDEN, key: 'main', userId: me }]);
  return r.length ? { ids: (r[0].value as any).ids || [], version: r[0].version } : { ids: [], version: '*' };
}
// {id} refuses a call, {id, undo: true} brings it back.
function rpcCallRefuse(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var me = rxRequireUser(ctx);
  var q = rxParse(payload), id = String(q.id || '');
  var got = clRead(nk, id);
  if (!got) throw rxError(ERR.NOT_FOUND, 'call not found');
  if (got.call.by === me) throw rxError(ERR.INVALID, 'this call is yours');
  for (var go = 0; go < 4; go++) {
    var had = clHidden(nk, me), ids = had.ids.filter(function (x) { return x !== id; });
    if (!q.undo) ids.push(id);
    try {
      nk.storageWrite([{ collection: CL.HIDDEN, key: 'main', userId: me, value: { ids: ids.slice(-300) }, version: had.version, permissionRead: 0, permissionWrite: 0 }]);
      return JSON.stringify({ ok: true });
    } catch (e) {}
  }
  throw rxError(ERR.ABORTED, 'try again');
}

function rpcCallsHome(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var me = rxRequireUser(ctx);
  var no = clHidden(nk, me).ids;
  var open = clSweep(nk, logger).filter(function (c) { return c.left > 0 && c.ts * 1000 > Date.now() && no.indexOf(c.id) < 0; });
  open.sort(function (a, b) { return b.at - a.at; });
  var objs = nk.storageList(me, CL.SLIPS, 100).objects || [];
  var slips = objs.map(function (o) { return o.value as any as Slip; });
  slips.sort(function (a, b) { return b.at - a.at; });
  var old = slips.filter(function (s) { return s.status !== 'open' && s.status !== 'wait'; }).slice(60);
  if (old.length) try { nk.storageDelete(old.map(function (s) { return { collection: CL.SLIPS, key: s.id, userId: me }; })); } catch (e) {}
  return JSON.stringify({ calls: open.slice(0, 100).map(function (c) { return clView(c, me); }), slips: slips.slice(0, 60), points: prPoints(nk, me).points, min: PR.MIN, push: !!nk.localcacheGet('rx_fcm_sa', '') });
}

function rpcCallCreate(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var me = rxRequireUser(ctx);
  lmRequireOpen(nk, 'race');
  var q = rxParse(payload);
  var points = Number(q.points), price = Math.round(Number(q.price) * 100) / 100, kind = String(q.kind || '');
  if (!(points >= PR.MIN) || points !== Math.floor(points)) throw rxError(ERR.INVALID, 'the least is 10 points');
  if (!(price >= CL.LOW && price <= CL.HIGH)) throw rxError(ERR.INVALID, 'price is not right');
  var got = rcRead(nk, String(q.race || ''));
  if (!got || got.race.hidden) throw rxError(ERR.NOT_FOUND, 'race not found');
  var race = got.race;
  if (race.st !== 'open' || race.ts * 1000 <= Date.now()) throw rxError(ERR.FAILED_PRECONDITION, 'the race has started');
  var what = clChoice(race, kind, q);
  if (!what) throw rxError(ERR.INVALID, 'no such pick');
  var cover = Math.round(points * (price - 1));
  if (cover < PR.MIN) throw rxError(ERR.INVALID, 'the least is 10 points');
  prCatchUp(ctx, logger, nk, me); // today's free points
  var open = clAll(nk).filter(function (c) { return c.by === me && c.st !== 'done'; }).length;
  if (open >= CL.MAX_OPEN) throw rxError(ERR.FAILED_PRECONDITION, 'too many open calls');
  var c: Call = {
    id: nk.uuidv4(), no: clNo(nk), by: me, name: rxUsername(nk, me), race: race.id, rname: race.name, rno: rcNo(race), track: race.track, ts: race.ts,
    n: what.n, h: what.h, j: what.j, kind: kind, pick: what.pick, yes: q.yes !== false, price: price, pts: points, left: points, cover: cover, takes: [], st: 'open', at: Date.now(),
  };
  var add: { [u: string]: number } = {};
  add[me] = -points;
  if (!clCommit(nk, c, '*', add, '', null)) throw rxError(ERR.ABORTED, 'try again');
  rsSoon(nk, c.ts * 1000);
  arAnnounce(nk, logger, me, { kind: 'race', id: c.id, from: c.name, h: c.h, n: c.n, bet: c.kind, pick: c.pick || '', yes: c.yes, price: c.price, points: c.cover });
  return JSON.stringify({ ok: true, call: clView(c, me), points: prPoints(nk, me).points, slip: clSlips(c, '', null)[0].slip });
}

function rpcCallTake(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var me = rxRequireUser(ctx);
  lmRequireOpen(nk, 'race');
  var q = rxParse(payload);
  var put = Number(q.points);
  if (!(put >= 1) || put !== Math.floor(put)) throw rxError(ERR.INVALID, 'the least is 10 points');
  prCatchUp(ctx, logger, nk, me);
  var name = rxUsername(nk, me), takeId = nk.uuidv4();
  var c = clChange(nk, String(q.id || ''), function (x) {
    if (x.by === me) throw rxError(ERR.INVALID, 'this call is yours');
    var race = rcRead(nk, x.race);
    if (x.st !== 'open' || !race || race.race.st !== 'open' || race.race.ts * 1000 <= Date.now()) throw rxError(ERR.FAILED_PRECONDITION, 'the race has started');
    if (!clRuns(race.race, x)) throw rxError(ERR.FAILED_PRECONDITION, 'the horse does not run');
    if (x.left <= 0) throw rxError(ERR.FAILED_PRECONDITION, 'the call is taken');
    if (put > x.cover) throw rxError(ERR.FAILED_PRECONDITION, 'only ' + x.cover + ' left');
    // no crumbs: a part is ten or more and leaves ten or more, and the last place takes the rest
    if (put < x.cover && (put < PR.MIN || x.cover - put < PR.MIN || x.takes.length >= CL.MAX_TAKES - 1)) throw rxError(ERR.INVALID, 'take a part of ten or more, or all of it');
    var held = put === x.cover ? x.left : Math.floor((put * x.left) / x.cover);
    if (held < 1) throw rxError(ERR.INVALID, 'take a bigger part');
    x.takes.push({ id: takeId, u: me, name: name, put: put, held: held, at: Date.now() });
    x.left -= held;
    x.cover -= put;
    var add: { [u: string]: number } = {};
    add[me] = -put;
    return { add: add, verdict: '', race: null };
  });
  try {
    rxNotify(nk, c.by, 'call_taken', { id: c.id, from: name, points: put, left: c.cover, h: c.h }, CL.NOTE + 1, me, true);
  } catch (e) {}
  var slip = clSlips(c, '', null).filter(function (s) { return s.slip.id === takeId; })[0].slip;
  return JSON.stringify({ ok: true, call: clView(c, me), points: prPoints(nk, me).points, slip: slip });
}

// The caller takes back what nobody took; what is already taken stands.
function rpcCallCancel(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var me = rxRequireUser(ctx);
  clChange(nk, String(rxParse(payload).id || ''), function (x) {
    if (x.by !== me) throw rxError(ERR.PERMISSION, 'not your call');
    if (x.st !== 'open' || x.left <= 0) throw rxError(ERR.FAILED_PRECONDITION, 'the call is taken');
    var add: { [u: string]: number } = {};
    add[me] = x.left;
    x.left = 0;
    x.cover = 0;
    if (!x.takes.length) x.st = 'done';
    return { add: add, verdict: '', race: null };
  });
  return JSON.stringify({ ok: true, points: prPoints(nk, me).points });
}

// ---------------------------------------------------------------- news of the arena

// Tells every player whose app is open, and the phones that asked for it, that someone put up
// a challenge. One player is announced at most every 20 seconds, and the closed phones hear at
// most one a minute, so nobody can use it to disturb the others.
function arAnnounce(nk: nkruntime.Nakama, logger: nkruntime.Logger, userId: string, content: { [k: string]: any }): void {
  try {
    if (nk.localcacheGet('ar_u_' + userId, 0)) return;
    nk.localcachePut('ar_u_' + userId, 1, 20);
    content.by = userId;
    nk.notificationSendAll('arena', content, CL.NOTE, false);
    if (nk.localcacheGet('ar_phones', 0)) return;
    nk.localcachePut('ar_phones', 1, 60);
    var t = arText(content);
    pushTopic(nk, 'arena', t.title, t.body, { kind: 'arena', what: String(content.kind), id: String(content.id) });
  } catch (e) {
    logger.warn('arena news: %s', String((e as any).message || e));
  }
}
var AR_MARKETS: { [k: string]: string } = {
  race_exacta: 'الأول والثاني بالترتيب', race_quinella: 'أول اثنين', race_couplace: 'اثنان من أول 3', race_2of4: 'اثنان من أول 4', race_tierce: 'تيرسيه بالترتيب', race_trio: 'تريو',
  race_superfecta: 'أول 4 بالترتيب', race_quarte: 'كوارتيه', race_quinte: 'كينتيه', race_duel: 'مواجهة حصانين', race_parity: 'رقم الفائز',
};
function arText(c: { [k: string]: any }): { title: string; body: string } {
  var says: { [k: string]: string } = { win: 'يفوز', top2: 'يصل ضمن أول 2', top3: 'يصل ضمن أول 3' };
  if (c.kind === 'race') return { title: 'تحدي خيل جديد في الساحة', body: c.from + ': ' + (says[c.bet] ? c.h + (c.yes ? ' ' : ' لا ') + says[c.bet] : (c.yes ? 'يتحقق ' : 'لا يتحقق ') + (AR_MARKETS[c.bet] || 'توقّع') + (c.h ? ' (' + c.h + ')' : c.pick === 'odd' ? ' (فردي)' : ' (زوجي)')) + '، السعر ' + Number(c.price).toFixed(2) };
  return { title: 'لاعب يبحث عن خصم', body: c.from + ' يريد لعب ' + (c.title || 'مباراة') + (c.stake ? ' بـ ' + rxNum(c.stake) + ' د.ع' : ' مجاناً') };
}

function rpcArenaAlerts(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var me = rxRequireUser(ctx);
  var on = rxParse(payload).on !== false;
  nk.storageWrite([{ collection: PUSH_COLLECTION, key: 'arena', userId: me, value: { on: on }, permissionRead: 0, permissionWrite: 0 }]);
  try {
    pushJoin(nk, pushTokens(nk, me).tokens, 'arena', on);
  } catch (e) {}
  return JSON.stringify({ ok: true, on: on });
}
