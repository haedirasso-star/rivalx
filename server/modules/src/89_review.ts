// Predictions that wait for a look by the team before they count, and the list of all of them
// for the dashboard.
//   - one that could bring the review amount or more is taken "in review": its points and its
//     reserve are held like any other, and the team accepts it or gives the points back,
//   - what nobody looked at by the kick-off is given back: nothing is ever accepted after it.

var RV = { WAIT: 'pred_reviews', FROM: 10000 };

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
function rvDecide(nk: nkruntime.Nakama, userId: string, id: string, ok: boolean, why: string): Prediction | null {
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
  if (type !== 'race') {
    var rows = nk.sqlQuery(
      "SELECT s.key AS id, s.user_id::text AS u, u.username AS name, s.value::text AS v FROM storage s JOIN users u ON u.id = s.user_id WHERE s.collection = '" + PR.LIST + "'" +
        " AND s.value->>'market' NOT LIKE 'race%' AND ($1 = '' OR s.value->>'status' = $1) AND ($2 = '' OR ($2 = 'combo') = (s.value->>'market' = '" + CP.MARKET + "')) AND (s.value->>'at')::float8 < $3" +
        " ORDER BY (s.value->>'at')::float8 DESC LIMIT 60",
      [status, type, before]
    );
    for (var i = 0; i < rows.length; i++) {
      var p = JSON.parse(String(rows[i]['v'])) as Prediction;
      items.push({ id: rows[i]['id'], u: rows[i]['u'], name: rows[i]['name'], type: p.legs ? 'combo' : 'single', status: p.status, why: p.why || '', h: p.h, a: p.a, market: p.market, pick: p.pick, legs: p.legs || null, points: p.points, price: p.price, pays: p.pays, ts: p.ts, at: p.at, score: p.score || '' });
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
  var n = nk.sqlQuery("SELECT COUNT(*) AS n FROM storage WHERE collection = '" + RV.WAIT + "' AND user_id = $1", [RX.SYSTEM_USER]);
  return JSON.stringify({ items: items.slice(0, 60), more: items.length >= 60, waiting: Number(n[0]['n']) || 0, review: lmSettings(nk).review });
}

// {u, id, ok}: accepts one in review, or gives its points back. Only before the kick-off.
function rpcAdminBetDecide(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'content');
  var q = rxParse(payload), u = String(q.u || ''), id = String(q.id || '');
  if (!/^[0-9a-f-]{36}$/.test(u) || !/^[0-9a-f-]{36}$/.test(id) || typeof q.ok !== 'boolean') throw rxError(ERR.INVALID, 'which one?');
  var p = rvDecide(nk, u, id, q.ok, 'refused');
  if (!p) throw rxError(ERR.FAILED_PRECONDITION, 'it was already decided');
  adAudit(nk, ctx, 'limits', { userId: u, username: rxUsername(nk, u), note: 'prediction ' + id.substr(0, 8) + ': ' + (p.status === 'open' ? 'accepted' : 'points returned') });
  return JSON.stringify({ status: p.status, why: p.why || '' });
}
