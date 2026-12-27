// Withdrawals: any verified player can cash out dinars to Zain Cash, SuperQi, FIB or another
// method the owner switches on.
//
//   1. The player asks: amount, method, their account number and name, and their wallet PIN.
//      The dinars leave their balance at once into the PAYOUT hold (so they cannot be staked or
//      sent while the request waits), in one transaction with the request itself.
//   2. A treasurer pays the player outside the app, writes the transfer number, and marks it
//      paid: the held dinars go back to the RESERVE (they were cashed out).
//   3. Or the treasurer rejects it (with a reason), or the player cancels while it is still
//      waiting: the held dinars go back to the player.
//
// The money equation stays exact: supply = reserve + escrow + payout + players.

var WD_COLLECTION = 'rx_withdrawals';

interface WithdrawSettings {
  enabled: boolean;
  minIqd: number;
  maxIqd: number; // per request
  dailyMax: number; // per player per Baghdad day
  minAccountDays: number;
  methods: { id: string; label: string; enabled: boolean }[];
}

var WD_DEFAULT: WithdrawSettings = {
  enabled: true,
  minIqd: 5000,
  maxIqd: 1000000,
  dailyMax: 2000000,
  minAccountDays: 0,
  methods: [
    { id: 'zaincash', label: 'زين كاش', enabled: true },
    { id: 'superqi', label: 'سوبر كي', enabled: true },
    { id: 'fib', label: 'FIB المصرف الأول', enabled: true },
  ],
};

function wdSettings(nk: nkruntime.Nakama): WithdrawSettings {
  var v: { [k: string]: any } = {};
  try {
    var objs = nk.storageRead([{ collection: 'admin', key: 'withdraw', userId: RX.SYSTEM_USER }]);
    if (objs.length > 0) v = objs[0].value;
  } catch (e) {}
  var methods: { id: string; label: string; enabled: boolean }[] = [];
  var given = (v['methods'] || WD_DEFAULT.methods) as any[];
  for (var i = 0; i < given.length && i < 12; i++) {
    var id = String((given[i] && given[i].id) || '').toLowerCase().replace(/[^a-z0-9_]/g, '').substr(0, 24);
    if (!id) continue;
    methods.push({ id: id, label: String(given[i].label || id).replace(/[\u0000-\u001f<>]/g, '').substr(0, 40), enabled: given[i].enabled !== false });
  }
  function n(k: string, d: number) {
    return v[k] >= 0 && v[k] !== null && v[k] !== undefined && v[k] !== '' ? Math.floor(Number(v[k])) : d;
  }
  return {
    enabled: v['enabled'] !== false,
    minIqd: Math.max(250, n('minIqd', WD_DEFAULT.minIqd)),
    maxIqd: Math.max(250, n('maxIqd', WD_DEFAULT.maxIqd)),
    dailyMax: Math.max(250, n('dailyMax', WD_DEFAULT.dailyMax)),
    minAccountDays: n('minAccountDays', WD_DEFAULT.minAccountDays),
    methods: methods,
  };
}

function wdDay(): string {
  return new Date(Date.now() + 3 * 3600 * 1000).toISOString().substr(0, 10); // Baghdad
}

function wdKey(at: number, id: string): string {
  return String(9999999999999 - at) + '_' + id;
}

function wdFind(nk: nkruntime.Nakama, id: string): { key: string; value: { [k: string]: any }; version: string } | null {
  if (!/^WD[0-9]{9}$/.test(id)) return null;
  var idx = nk.storageRead([{ collection: WD_COLLECTION + '_idx', key: id, userId: RX.SYSTEM_USER }]);
  if (idx.length === 0) return null;
  var key = idx[0].value['key'] as string;
  var objs = nk.storageRead([{ collection: WD_COLLECTION, key: key, userId: RX.SYSTEM_USER }]);
  if (objs.length === 0) return null;
  return { key: key, value: objs[0].value, version: objs[0].version };
}

function wdMine(nk: nkruntime.Nakama, userId: string): { [k: string]: any }[] {
  var res = nk.storageList(userId, WD_COLLECTION + '_by', 30);
  var objs = res.objects || [];
  var reads: nkruntime.StorageReadRequest[] = [];
  for (var i = 0; i < objs.length; i++) reads.push({ collection: WD_COLLECTION, key: objs[i].key, userId: RX.SYSTEM_USER });
  if (reads.length === 0) return [];
  var got = nk.storageRead(reads);
  var out: { [k: string]: any }[] = [];
  for (var j = 0; j < got.length; j++) out.push(got[j].value);
  out.sort(function (a, b) {
    return b['at'] - a['at'];
  });
  return out;
}

// What the player sees (the account number is shown masked).
function wdView(o: { [k: string]: any }, full: boolean): { [k: string]: any } {
  var out: { [k: string]: any } = {};
  for (var k in o) out[k] = o[k];
  if (!full) {
    var acc = String(o['account'] || '');
    out['account'] = acc.length > 4 ? '••••' + acc.substr(acc.length - 4) : acc;
    delete out['email'];
  }
  return out;
}

function wdUsedToday(nk: nkruntime.Nakama, userId: string): number {
  var day = wdDay();
  var sum = 0;
  var list = wdMine(nk, userId);
  for (var i = 0; i < list.length; i++) {
    var o = list[i];
    if (o['day'] === day && (o['status'] === 'pending' || o['status'] === 'paid')) sum += Number(o['amount']) || 0;
  }
  return sum;
}

function wdRequirePlayer(ctx: nkruntime.Context, nk: nkruntime.Nakama): string {
  var userId = rxRequireUser(ctx);
  if (rxIsGuest(nk, userId)) throw rxError(ERR.PERMISSION, 'sign in first');
  rxRequireVerified(nk, userId);
  return userId;
}

// ---- players ----

function rpcWithdrawInfo(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = wdRequirePlayer(ctx, nk);
  var st = wdSettings(nk);
  var methods: any[] = [];
  for (var i = 0; i < st.methods.length; i++) if (st.methods[i].enabled) methods.push({ id: st.methods[i].id, label: st.methods[i].label });
  var used = wdUsedToday(nk, userId);
  return JSON.stringify({
    enabled: st.enabled,
    minIqd: st.minIqd,
    maxIqd: st.maxIqd,
    dailyMax: st.dailyMax,
    usedToday: used,
    leftToday: Math.max(0, st.dailyMax - used),
    balance: rxBalance(nk, userId),
    methods: methods,
    playThrough: ptView(nk, userId),
  });
}

function rpcWithdrawSubmit(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = wdRequirePlayer(ctx, nk);
  var req = rxParse(payload);
  var st = wdSettings(nk);
  if (!st.enabled) throw rxError(ERR.FAILED_PRECONDITION, 'wd_off');
  var method: { id: string; label: string; enabled: boolean } | null = null;
  for (var i = 0; i < st.methods.length; i++) if (st.methods[i].id === String(req.method || '') && st.methods[i].enabled) method = st.methods[i];
  if (!method) throw rxError(ERR.INVALID, 'wd_method');
  var amount = Number(req.amount);
  if (!(amount > 0) || amount !== Math.floor(amount)) throw rxError(ERR.INVALID, 'wd_amount');
  if (amount < st.minIqd) throw rxError(ERR.FAILED_PRECONDITION, 'wd_below_min');
  if (amount > st.maxIqd) throw rxError(ERR.FAILED_PRECONDITION, 'wd_above_max');
  var account = String(req.account || '').replace(/[\s-]/g, '');
  if (!/^\+?[0-9]{6,24}$/.test(account)) throw rxError(ERR.INVALID, 'wd_account');
  var name = String(req.name || '').replace(/[\u0000-\u001f<>]/g, '').trim().substr(0, 60);
  if (name.length < 3) throw rxError(ERR.INVALID, 'wd_name');
  if (wlFrozen(nk, userId)) throw rxError(ERR.FAILED_PRECONDITION, 'w_frozen');
  ptRequireClear(nk, userId);
  var acc = nk.accountGetId(userId);
  var ageDays = (Date.now() - acc.user.createTime * (acc.user.createTime < 1e12 ? 1000 : 1)) / 86400000;
  if (ageDays < st.minAccountDays) throw rxError(ERR.FAILED_PRECONDITION, 'w_too_new');
  wlCheckPin(nk, userId, String(req.pin || ''));

  // one open request per player, enforced by a small record saved with the request (two requests
  // sent at the same moment: the second fails)
  var lock = nk.storageRead([{ collection: WD_COLLECTION + '_open', key: 'open', userId: userId }]);
  if (lock.length && lock[0].value['id']) throw rxError(ERR.FAILED_PRECONDITION, 'wd_pending');
  if (wdUsedToday(nk, userId) + amount > st.dailyMax) throw rxError(ERR.FAILED_PRECONDITION, 'wd_daily');
  if (rxBalance(nk, userId) < amount) throw rxError(ERR.FAILED_PRECONDITION, 'wd_balance');

  var at = Date.now();
  var id = 'WD';
  for (var d = 0; d < 9; d++) id += String(rxRandomInt(nk, 0, 9));
  var key = wdKey(at, id);
  var order = {
    id: id,
    at: at,
    day: wdDay(),
    by: userId,
    byName: ctx.username || rxUsername(nk, userId),
    email: acc.email || '',
    amount: amount,
    method: method.id,
    methodLabel: method.label,
    account: account,
    name: name,
    status: 'pending',
    note: '',
    payRef: '',
    resolvedBy: '',
    resolvedAt: 0,
  };
  var writes: nkruntime.StorageWriteRequest[] = [
    { collection: WD_COLLECTION, key: key, userId: RX.SYSTEM_USER, value: order, version: '*', permissionRead: 0, permissionWrite: 0 },
    { collection: WD_COLLECTION + '_idx', key: id, userId: RX.SYSTEM_USER, value: { key: key }, version: '*', permissionRead: 0, permissionWrite: 0 },
    { collection: WD_COLLECTION + '_by', key: key, userId: userId, value: { id: id }, version: '*', permissionRead: 0, permissionWrite: 0 },
    { collection: WD_COLLECTION + '_open', key: 'open', userId: userId, value: { id: id }, version: lock.length ? lock[0].version : '*', permissionRead: 0, permissionWrite: 0 },
  ];
  try {
    // the request and the hold in one transaction
    bankMove(nk, [{ from: userId, to: BANK_PAYOUT, amount: amount }], { reason: 'withdraw_hold', ref: 'wd:' + id, method: method.id }, undefined, writes);
  } catch (e) {
    if (rxBalance(nk, userId) < amount) throw rxError(ERR.FAILED_PRECONDITION, 'wd_balance');
    throw rxError(ERR.FAILED_PRECONDITION, 'wd_pending');
  }
  adAudit(nk, ctx, 'withdraw_request', { userId: userId, username: order.byName, amount: amount, note: id + ' · ' + method.label });
  alTell(ctx, nk, logger, 'withdraw', 'طلب سحب: ' + alMoney(amount), order.byName + ' ينتظر التحويل عبر ' + method.label, amount);
  return JSON.stringify(wdView(order, false));
}

function rpcWithdrawMine(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = wdRequirePlayer(ctx, nk);
  var list = wdMine(nk, userId);
  var out: any[] = [];
  for (var i = 0; i < list.length; i++) out.push(wdView(list[i], false));
  return JSON.stringify({ orders: out });
}

// Moves the request out of "pending" and the held dinars to `to`, together.
function wdClose(nk: nkruntime.Nakama, f: { key: string; value: { [k: string]: any }; version: string }, status: string, to: string, reason: string, counters?: { [k: string]: number }): void {
  var o = f.value;
  o['status'] = status;
  try {
    bankMove(
      nk,
      [{ from: BANK_PAYOUT, to: to, amount: Number(o['amount']) }],
      { reason: reason, ref: 'wd:' + o['id'], method: o['method'] },
      counters,
      [
        { collection: WD_COLLECTION, key: f.key, userId: RX.SYSTEM_USER, value: o, version: f.version, permissionRead: 0, permissionWrite: 0 },
        { collection: WD_COLLECTION + '_open', key: 'open', userId: o['by'], value: { id: '' }, permissionRead: 0, permissionWrite: 0 },
      ]
    );
  } catch (e) {
    throw rxError(ERR.ABORTED, 'this request was already handled');
  }
}

function rpcWithdrawCancel(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = wdRequirePlayer(ctx, nk);
  var f = wdFind(nk, String(rxParse(payload).id || ''));
  if (!f || f.value['by'] !== userId) throw rxError(ERR.NOT_FOUND, 'no such request');
  if (f.value['status'] !== 'pending') throw rxError(ERR.FAILED_PRECONDITION, 'wd_handled');
  f.value['resolvedAt'] = Date.now();
  f.value['resolvedBy'] = 'player';
  wdClose(nk, f, 'cancelled', userId, 'withdraw_cancel');
  adAudit(nk, ctx, 'withdraw_cancel', { userId: userId, username: f.value['byName'], amount: f.value['amount'], note: f.value['id'] });
  return JSON.stringify(wdView(f.value, false));
}

// ---- treasurers ----

function rpcAdminWithdrawals(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  wlRequireMoneyStaff(ctx, nk);
  var req = rxParse(payload);
  var status = String(req.status || '');
  var out: any[] = [];
  var pending = 0;
  var pendingIqd = 0;
  var cursor: string | undefined = undefined;
  for (var page = 0; page < 10; page++) {
    var res = nk.storageList(RX.SYSTEM_USER, WD_COLLECTION, 100, cursor);
    var objs = res.objects || [];
    for (var i = 0; i < objs.length; i++) {
      var o = objs[i].value;
      if (o['status'] === 'pending') {
        pending++;
        pendingIqd += Number(o['amount']) || 0;
      }
      if (status && o['status'] !== status) continue;
      if (out.length < 80) {
        var v = wdView(o, true);
        v['balanceNow'] = rxBalance(nk, o['by']);
        out.push(v);
      }
    }
    cursor = res.cursor || undefined;
    if (!cursor) break;
  }
  return JSON.stringify({ orders: out, pending: pending, pendingIqd: pendingIqd });
}

// paid: true + payRef (the transfer number we sent) | paid: false + note (why it is rejected)
function rpcAdminWithdrawResolve(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var by = wlRequireMoneyStaff(ctx, nk);
  var req = rxParse(payload);
  var f = wdFind(nk, String(req.id || ''));
  if (!f) throw rxError(ERR.NOT_FOUND, 'no such request');
  var o = f.value;
  if (o['status'] !== 'pending') throw rxError(ERR.FAILED_PRECONDITION, 'this request was already handled');
  var paid = req.paid === true;
  var note = String(req.note || '').replace(/[\u0000-\u001f<>]/g, '').substr(0, 200);
  var payRef = String(req.payRef || '').replace(/[^A-Za-z0-9-]/g, '').substr(0, 40);
  if (paid && payRef.length < 4) throw rxError(ERR.INVALID, 'write the transfer number you sent');
  if (!paid && note.replace(/\s/g, '').length < 3) throw rxError(ERR.INVALID, 'write why it is rejected');
  o['resolvedBy'] = ctx.username || by;
  o['resolvedAt'] = Date.now();
  o['note'] = note;
  o['payRef'] = payRef;
  var amount = Number(o['amount']);
  if (paid) {
    wdClose(nk, f, 'paid', BANK_RESERVE, 'withdraw_paid', { paidOutTotal: amount });
    adAudit(nk, ctx, 'withdraw_paid', { userId: o['by'], username: o['byName'], amount: amount, note: o['id'] + ' · ' + o['methodLabel'] + ' · ' + payRef });
  } else {
    wdClose(nk, f, 'rejected', o['by'], 'withdraw_reject');
    adAudit(nk, ctx, 'withdraw_reject', { userId: o['by'], username: o['byName'], amount: 0, note: o['id'] + ' · ' + note });
  }
  try {
    rxNotify(nk, o['by'], 'withdraw', { id: o['id'], status: o['status'], amount: amount, note: note, payRef: payRef }, 102, null, true);
  } catch (e) {}
  return JSON.stringify(wdView(o, true));
}

function rpcAdminWithdrawSettings(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  wlRequireMoneyStaff(ctx, nk);
  var req = rxParse(payload);
  if (req.set) {
    var s = req.set;
    var next = {
      enabled: s.enabled !== false,
      minIqd: Math.max(250, Math.floor(Number(s.minIqd) || 0)),
      maxIqd: Math.max(250, Math.floor(Number(s.maxIqd) || 0)),
      dailyMax: Math.max(250, Math.floor(Number(s.dailyMax) || 0)),
      minAccountDays: Math.max(0, Math.min(365, Math.floor(Number(s.minAccountDays) || 0))),
      methods: (s.methods || []) as any[],
    };
    if (next.maxIqd < next.minIqd) throw rxError(ERR.INVALID, 'the maximum must be above the minimum');
    nk.storageWrite([{ collection: 'admin', key: 'withdraw', userId: RX.SYSTEM_USER, value: next, permissionRead: 0, permissionWrite: 0 }]);
    adAudit(nk, ctx, 'withdraw_settings', { note: (next.enabled ? 'on' : 'off') + ' · ' + next.minIqd + '-' + next.maxIqd + ' IQD · day ' + next.dailyMax });
  }
  return JSON.stringify(wdSettings(nk));
}
