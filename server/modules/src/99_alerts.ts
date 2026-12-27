// News for the team: a deposit or a withdrawal is asked for, a player looks for an opponent, a
// prediction waits. Each is kept in one short list the dashboard shows, and sent to the phones and
// computers where a member of the team turned notifications on in the dashboard.
//
// A phone's address is kept with the push tokens of the staff account (86_push); what each member
// wants to hear, and the last time they looked, is in 'staff_push'.

var AL = {
  FEED: 'staff_feed', PREFS: 'staff_push', KEEP: 80,
  // who hears what; the owner hears everything
  ROLE: { deposit: 'treasurer', withdraw: 'treasurer', verify: 'treasurer', game: 'referee', support: 'referee', dispute: 'referee', bet: 'content' } as { [k: string]: string },
};
interface StaffPrefs { off: string[]; gameMin: number; seen: number; version: string }

function alPrefs(nk: nkruntime.Nakama, userId: string): StaffPrefs {
  var o = nk.storageRead([{ collection: AL.PREFS, key: 'prefs', userId: userId }]);
  var v: any = o.length ? o[0].value : {};
  return { off: (v.off as string[]) || [], gameMin: Number(v.gameMin) || 0, seen: Number(v.seen) || 0, version: o.length ? o[0].version : '*' };
}
function alSavePrefs(nk: nkruntime.Nakama, userId: string, p: StaffPrefs): void {
  nk.storageWrite([{ collection: AL.PREFS, key: 'prefs', userId: userId, value: { off: p.off, gameMin: p.gameMin, seen: p.seen }, permissionRead: 0, permissionWrite: 0 }]);
}

// The accounts that turned notifications on somewhere.
function alMembers(nk: nkruntime.Nakama): { ids: string[]; version: string } {
  var o = nk.storageRead([{ collection: AL.PREFS, key: 'members', userId: RX.SYSTEM_USER }]);
  return { ids: o.length ? (o[0].value['ids'] as string[]) || [] : [], version: o.length ? o[0].version : '*' };
}
function alMember(nk: nkruntime.Nakama, userId: string, on: boolean): void {
  for (var a = 0; a < 4; a++) {
    var cur = alMembers(nk), has = rxIndexOf(cur.ids, userId) !== -1;
    if (has === on) return;
    var ids = cur.ids.filter(function (x) { return x !== userId; });
    if (on) ids.push(userId);
    try {
      nk.storageWrite([{ collection: AL.PREFS, key: 'members', userId: RX.SYSTEM_USER, value: { ids: ids.slice(-60) }, version: cur.version, permissionRead: 0, permissionWrite: 0 }]);
      return;
    } catch (e) {}
  }
}

function alHears(roles: string[], kind: string): boolean {
  return rxIndexOf(roles, 'owner') !== -1 || rxIndexOf(roles, AL.ROLE[kind]) !== -1;
}

function alFeed(nk: nkruntime.Nakama): { items: any[]; version: string } {
  var o = nk.storageRead([{ collection: AL.FEED, key: 'list', userId: RX.SYSTEM_USER }]);
  return { items: o.length ? (o[0].value['items'] as any[]) || [] : [], version: o.length ? o[0].version : '*' };
}

function alMoney(n: number): string {
  return rxNum(n || 0) + ' د.ع';
}

// Tells the team. It never gets in the way of what the player did, which is already saved.
function alTell(ctx: nkruntime.Context, nk: nkruntime.Nakama, logger: nkruntime.Logger, kind: string, title: string, body: string, amount?: number): void {
  try {
    var item = { id: nk.uuidv4().slice(0, 8), at: Date.now(), kind: kind, title: title, body: String(body).substr(0, 180), amount: Number(amount) || 0 };
    for (var a = 0; a < 5; a++) {
      var f = alFeed(nk);
      try {
        nk.storageWrite([{ collection: AL.FEED, key: 'list', userId: RX.SYSTEM_USER, value: { items: [item].concat(f.items).slice(0, AL.KEEP) }, version: f.version, permissionRead: 0, permissionWrite: 0 }]);
        break;
      } catch (e) {}
    }
    if (!nk.localcacheGet('rx_fcm_sa', '')) return;
    alMembers(nk).ids.forEach(function (id) {
      try {
        var p = alPrefs(nk, id);
        if (rxIndexOf(p.off, kind) !== -1 || (kind === 'game' && item.amount < p.gameMin)) return;
        if (!alHears(rxRolesOf(ctx, nk, id), kind)) return;
        pushSend(nk, id, title, item.body, { kind: kind, id: item.id });
      } catch (e) {
        logger.warn('team news: %s', String((e as any).message || e));
      }
    });
  } catch (e) {
    logger.warn('team news: %s', String((e as any).message || e));
  }
}

// How many of each kind wait for somebody.
function alCounts(nk: nkruntime.Nakama, roles: string[]): { [k: string]: number } {
  var ask: { [k: string]: [string, string] } = {
    deposit: [SL_ORDERS, 'pending'], withdraw: [WD_COLLECTION, 'pending'], verify: [VF_REQ, 'pending'],
    support: [SP_COLLECTION, 'open'], dispute: [CH_COLLECTION, 'disputed'], game: [CH_COLLECTION, 'open'], bet: [RV.WAIT, ''],
  };
  var out: { [k: string]: number } = {};
  for (var k in ask) {
    if (!alHears(roles, k)) continue;
    out[k] = Number(nk.sqlQuery("SELECT COUNT(*) AS n FROM storage WHERE collection = $1 AND user_id = $2 AND ($3 = '' OR value->>'status' = $3)", [ask[k][0], RX.SYSTEM_USER, ask[k][1]])[0]['n']) || 0;
  }
  return out;
}

// {} the list, the counts and my choices. With token: this device gets the notifications;
// forget: it does not any more. off, gameMin: what I want to hear. seen: I have looked.
// test: one to my own devices.
function rpcAdminAlerts(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var me = adStaff(ctx, nk), q = rxParse(payload || '{}');
  var tokenOk = function (t: any): boolean { return typeof t === 'string' && t.length >= 20 && t.length <= 4096 && /^[A-Za-z0-9_:\-]+$/.test(t); };
  var p = alPrefs(nk, me.userId), sent: number | undefined = undefined;
  if (q.token !== undefined || q.forget !== undefined) {
    var token = q.token !== undefined ? q.token : q.forget;
    if (!tokenOk(token)) throw rxError(ERR.INVALID, 'bad token');
    for (var a = 0; a < 4; a++) {
      var cur = pushTokens(nk, me.userId), list = cur.tokens.filter(function (t) { return t !== token; });
      if (q.token !== undefined) list.unshift(token);
      try {
        pushSaveTokens(nk, me.userId, list.slice(0, PUSH_MAX_TOKENS), cur.version);
        alMember(nk, me.userId, list.length > 0);
        break;
      } catch (e) {}
    }
  }
  if (q.off !== undefined || q.gameMin !== undefined || q.seen === true) {
    if (q.off !== undefined) {
      if (!Array.isArray(q.off)) throw rxError(ERR.INVALID, 'off is a list');
      p.off = Object.keys(AL.ROLE).filter(function (k) { return rxIndexOf(q.off, k) !== -1; });
    }
    if (q.gameMin !== undefined) {
      var min = Number(q.gameMin);
      if (!(min >= 0) || min !== Math.floor(min) || min > 1000000000) throw rxError(ERR.INVALID, 'the lowest amount is a whole number');
      p.gameMin = min;
    }
    if (q.seen === true) p.seen = Date.now();
    alSavePrefs(nk, me.userId, p);
  }
  if (q.test === true) {
    if (nk.localcacheGet('al_test_' + me.userId, 0)) throw rxError(ERR.FAILED_PRECONDITION, 'wait a few seconds');
    nk.localcachePut('al_test_' + me.userId, 1, 5);
    sent = pushSend(nk, me.userId, 'الإشعارات تعمل', 'هكذا يصلك طلب الإيداع والسحب ومن يبحث عن خصم.', { kind: 'test', id: 'test' });
  }
  var items = alFeed(nk).items.filter(function (x) { return alHears(me.roles, x.kind); });
  return JSON.stringify({
    items: items, unread: items.filter(function (x) { return x.at > p.seen; }).length, seen: p.seen,
    off: p.off, gameMin: p.gameMin, kinds: Object.keys(AL.ROLE).filter(function (k) { return alHears(me.roles, k); }),
    devices: pushTokens(nk, me.userId).tokens.length, push: !!nk.localcacheGet('rx_fcm_sa', ''), counts: alCounts(nk, me.roles), sent: sent,
  });
}
