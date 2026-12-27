// Predictions that wait for a look by the team before they count, and the list of all of them
// for the dashboard.
//   - one that could bring the review amount or more is taken "in review": its points and its
//     reserve are held like any other, and the team accepts it or gives the points back,
//   - what nobody looked at by the kick-off is given back: nothing is ever accepted after it.

var RV = { WAIT: 'pred_reviews', FROM: 10000, NOTES: ['price', 'limit', 'match', 'other'] };

// The accounts of the owner and the content team that may have the app on a phone: by the
// verified email of their dashboard account.
function rvTeam(ctx: nkruntime.Context, nk: nkruntime.Nakama): string[] {
  var kept = nk.localcacheGet('rv_team', null);
  if (kept) return JSON.parse(String(kept));
  var mails: string[] = [ST_OWNER_EMAIL], out: string[] = [];
  stAll(nk).forEach(function (s) {
    var roles: string[] = s.roles || [];
    if (!s.disabled && s.email && (rxIndexOf(roles, 'owner') !== -1 || rxIndexOf(roles, 'content') !== -1) && rxIndexOf(mails, s.email) === -1) mails.push(String(s.email).toLowerCase());
  });
  mails.slice(0, 10).forEach(function (m) {
    nk.sqlQuery('SELECT id::text AS id FROM users WHERE lower(email) = $1 LIMIT 3', [m]).forEach(function (r) { if (axIsVerified(nk, String(r['id']))) out.push(String(r['id'])); });
  });
  nk.localcachePut('rv_team', JSON.stringify(out), 600);
  return out;
}
// A message on the team's phones that one waits, at most one in half a minute. Never in the way
// of the prediction, which is already written.
function rvTell(ctx: nkruntime.Context, nk: nkruntime.Nakama, logger: nkruntime.Logger, p: Prediction): void {
  try {
    var said = rxNum(p.points) + ' نقطة بسعر ' + p.price;
    alTell(ctx, nk, logger, 'bet', 'بطاقة تنتظر قرارك', (p.legs ? 'قسيمة من ' + p.legs.length + ' مباريات' : p.h + ' × ' + p.a) + '، ' + said, p.points);
    if (alMembers(nk).ids.length) return; // the dashboard's own notifications are on
    if (nk.localcacheGet('rv_told', 0) || !nk.localcacheGet('rx_fcm_sa', '')) return;
    nk.localcachePut('rv_told', 1, 30);
    var what = p.legs ? 'قسيمة من ' + p.legs.length + ' مباريات' : p.h + ' × ' + p.a;
    rvTeam(ctx, nk).forEach(function (id) { pushSend(nk, id, 'توقع جديد ينتظر قرارك', what + '، ' + rxNum(p.points) + ' نقطة بسعر ' + p.price, { kind: 'review' }); });
  } catch (e) {}
}
// And to the player, once it is decided.
function rvAnswer(nk: nkruntime.Nakama, userId: string, p: Prediction): void {
  try {
    var what = p.legs ? 'قسيمتك من ' + p.legs.length + ' مباريات' : p.h + ' × ' + p.a, why: { [k: string]: string } = { price: 'تغيّر السعر', limit: 'تجاوز الحد المسموح', match: 'خطأ في المباراة أو وقتها' };
    if (p.status === 'open') pushSend(nk, userId, 'توقعك مقبول', what + '، بانتظار النتيجة', { kind: 'pred' });
    else pushSend(nk, userId, 'رجعت نقاطك', what + ': ' + (why[p.note || ''] || (p.why === 'late' ? 'لم تُراجع قبل البداية' : 'لم تقبلها الإدارة')), { kind: 'pred' });
  } catch (e) {}
}

// Takes a prediction that never counted out of the reserve: the writes for the same storageWrite.
function rvRelease(nk: nkruntime.Nakama, p: Prediction): nkruntime.StorageWriteRequest[] {
  var cur = lmState(nk, 'football'), st = cur.st, writes: nkruntime.StorageWriteRequest[] = [];
  if (p.legs) {
    var had = nk.storageRead([{ collection: CP.BOOK, key: p.id, userId: RX.SYSTEM_USER }]);
    if (!had.length || (had[0].value as any).done) return [];
    var w = Number((had[0].value as any).w);
    st.cw = Math.max(0, st.cw - w);
    st.cn = Math.max(0, st.cn - 1);
    st.cp = Math.max(0, st.cp - p.points);
    cpWeigh(st, p.legs, w, -1);
    writes.push({ collection: CP.BOOK, key: p.id, userId: RX.SYSTEM_USER, value: { done: true }, version: had[0].version, permissionRead: 0, permissionWrite: 0 });
  } else {
    var r = nk.storageRead([{ collection: LM.BOOK, key: 'football_' + p.match, userId: RX.SYSTEM_USER }]), held = st.held[p.match];
    if (!r.length || !held) return [];
    var book = JSON.parse(JSON.stringify((r[0].value as any).b)) as LmBook, key = p.market + '|' + p.pick;
    if (!book[key]) return [];
    book[key].s -= p.points;
    book[key].p -= p.pays;
    if (book[key].s <= 0) delete book[key];
    held.w = lmWorstMatch(book);
    held.n = Math.max(0, held.n - 1);
    held.put = Math.max(0, held.put - p.points);
    if (!held.n) delete st.held[p.match];
    writes.push({ collection: LM.BOOK, key: 'football_' + p.match, userId: RX.SYSTEM_USER, value: { b: book }, version: r[0].version, permissionRead: 0, permissionWrite: 0 });
  }
  writes.push(lmStateWrite('football', st, cur.version));
  return writes;
}

// Accepts one or gives its points back, once, whoever asks and however often.
function rvDecide(nk: nkruntime.Nakama, userId: string, id: string, ok: boolean, why: string, note?: string): Prediction | null {
  for (var go = 0; go < 6; go++) {
    var r = nk.storageRead([{ collection: PR.LIST, key: id, userId: userId }]);
    if (!r.length) return null;
    var p = JSON.parse(JSON.stringify(r[0].value)) as Prediction;
    if (p.status !== 'review') return null;
    var writes: nkruntime.StorageWriteRequest[] = [];
    if (ok && p.ts * 1000 > Date.now()) p.status = 'open';
    else {
      var pts = prPoints(nk, userId);
      p.status = 'back';
      p.why = ok ? 'late' : why;
      if (note && !ok) p.note = note;
      writes = rvRelease(nk, p).concat([prPointsWrite(userId, pts.points + p.points, pts.day, pts.version)]);
    }
    writes.push({ collection: PR.LIST, key: id, userId: userId, value: p as any, version: r[0].version, permissionRead: 1, permissionWrite: 0 });
    try {
      nk.storageWrite(writes);
    } catch (e) {
      continue; // changed at the same moment: read again
    }
    try {
      nk.storageDelete([{ collection: RV.WAIT, key: id, userId: RX.SYSTEM_USER }]);
    } catch (e) {}
    return p;
  }
  throw rxError(ERR.ABORTED, 'try again');
}

// Gives back what was still waiting when its first match began. false when one of them could not
// be written now: then the results wait too, so a prediction that never counted is not judged.
function rvSweep(nk: nkruntime.Nakama): boolean {
  var cursor: string | undefined = undefined, clean = true;
  for (var page = 0; page < 10; page++) {
    var got: nkruntime.StorageObjectList = nk.storageList(RX.SYSTEM_USER, RV.WAIT, 100, cursor), list = got.objects || [];
    for (var i = 0; i < list.length; i++) {
      var v = list[i].value as any;
      if (Number(v.ts) * 1000 > Date.now()) continue;
      try {
        if (!rvDecide(nk, String(v.u), list[i].key, false, 'late')) nk.storageDelete([{ collection: RV.WAIT, key: list[i].key, userId: RX.SYSTEM_USER }]);
      } catch (e) {
        clean = false;
      }
    }
    cursor = got.cursor;
    if (!cursor) break;
  }
  return clean;
}

// ---------------------------------------------------------------- the dashboard

// {status: review | open | won | lost | back | '', type: single | combo | race | '', before}
function rpcAdminBets(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'content');
  var q = rxParse(payload), status = String(q.status || ''), type = String(q.type || ''), before = Number(q.before) || 9e15, items: any[] = [];
  if (rxIndexOf(['', 'review', 'open', 'won', 'lost', 'back', 'wait'], status) === -1 || rxIndexOf(['', 'single', 'combo', 'race'], type) === -1) throw rxError(ERR.INVALID, 'no such filter');
  rvSweep(nk);
  var waiting = function (): number { return Number(nk.sqlQuery("SELECT COUNT(*) AS n FROM storage WHERE collection = '" + RV.WAIT + "' AND user_id = $1", [RX.SYSTEM_USER])[0]['n']) || 0; };
  if (q.count === true) return JSON.stringify({ waiting: waiting() });
  if (type !== 'race') {
    var rows = nk.sqlQuery(
      "SELECT s.key AS id, s.user_id::text AS u, u.username AS name, s.value::text AS v FROM storage s JOIN users u ON u.id = s.user_id WHERE s.collection = '" + PR.LIST + "'" +
        " AND s.value->>'market' NOT LIKE 'race%' AND ($1 = '' OR s.value->>'status' = $1) AND ($2 = '' OR ($2 = 'combo') = (s.value->>'market' = '" + CP.MARKET + "')) AND (s.value->>'at')::float8 < $3" +
        " ORDER BY (s.value->>'at')::float8 DESC LIMIT 60",
      [status, type, before]
    );
    for (var i = 0; i < rows.length; i++) {
      var p = JSON.parse(String(rows[i]['v'])) as Prediction;
      items.push({ id: rows[i]['id'], u: rows[i]['u'], name: rows[i]['name'], type: p.legs ? 'combo' : 'single', match: p.match, status: p.status, why: p.why || '', note: p.note || '', h: p.h, a: p.a, market: p.market, pick: p.pick, legs: p.legs || null, points: p.points, price: p.price, pays: p.pays, ts: p.ts, at: p.at, score: p.score || '' });
    }
  }
  if (type === 'race' || type === '') {
    // the horse calls between players, as each of them stands
    clAll(nk).forEach(function (c) {
      var st = c.st === 'done' ? 'done' : c.takes.length ? 'open' : 'wait';
      if (c.at >= before || (status && status !== st)) return;
      items.push({ id: c.id, u: c.by, name: c.name, type: 'race', status: st, why: '', h: c.h, a: c.rname, market: clMarket(c.kind), pick: c.pick || String(c.n), yes: c.yes, legs: null, points: c.pts, price: c.price, pays: 0, ts: c.ts, at: c.at, score: '', takers: c.takes.map(function (t) { return t.name; }) });
    });
  }
  items.sort(function (x, y) { return y.at - x.at; });
  items = items.slice(0, 60);
  rvPricesNow(ctx, nk, items);
  return JSON.stringify({ items: items, more: items.length >= 60, waiting: waiting(), review: lmSettings(nk).review });
}

// What each choice still in review would be sold for now, so the team sees a price that moved.
// 0: closed or without a price.
function rvPricesNow(ctx: nkruntime.Context, nk: nkruntime.Nakama, items: any[]): void {
  var list: any[] | null = null, seen: { [k: string]: number } = {}, left = 30;
  var now = function (match: string, market: string, pick: string): number {
    var key = match + '|' + market + '|' + pick;
    if (key in seen) return seen[key];
    seen[key] = 0;
    try {
      if (!list) list = prMatches(ctx, nk);
      var m = list.filter(function (x) { return x.id === match; })[0];
      if (m && !prStarted(ctx, nk, m)) seen[key] = prPriceNow(ctx, nk, m, market, pick, true);
    } catch (e) {}
    return seen[key];
  };
  for (var i = 0; i < items.length && left > 0; i++) {
    if (items[i].status !== 'review') continue;
    left--;
    if (items[i].legs) items[i].legs.forEach(function (l: any) { l.now = now(l.match, l.market, l.pick); });
    else items[i].now = now(items[i].match, items[i].market, items[i].pick);
  }
}

// {u, id, ok, note}: accepts one in review, or gives its points back. Only before the kick-off.
function rpcAdminBetDecide(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'content');
  var q = rxParse(payload), u = String(q.u || ''), id = String(q.id || '');
  if (!/^[0-9a-f-]{36}$/.test(u) || !/^[0-9a-f-]{36}$/.test(id) || typeof q.ok !== 'boolean') throw rxError(ERR.INVALID, 'which one?');
  if (q.note !== undefined && rxIndexOf(RV.NOTES, String(q.note)) === -1) throw rxError(ERR.INVALID, 'no such reason');
  var p = rvDecide(nk, u, id, q.ok, 'refused', q.note ? String(q.note) : '');
  if (!p) throw rxError(ERR.FAILED_PRECONDITION, 'it was already decided');
  adAudit(nk, ctx, 'limits', { userId: u, username: rxUsername(nk, u), note: 'prediction ' + id.substr(0, 8) + ': ' + (p.status === 'open' ? 'accepted' : 'points returned' + (p.note ? ' (' + p.note + ')' : '')) });
  rvAnswer(nk, u, p);
  return JSON.stringify({ status: p.status, why: p.why || '', note: p.note || '' });
}
