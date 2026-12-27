// Selling balance to streamers and celebrities: players the owner marked as celebrities buy in
// the app (the owner can also buy from the dashboard).
// Players never buy: they get balance only as gifts and prizes.
//
// The streamer pays by Zain Cash, FIB, SuperQi or an Asiacell card outside the app, then sends an
// order from the dashboard with the transfer number (or the card number) and a photo of the
// receipt. A treasurer checks the money arrived and approves: the coins move from the reserve to
// the streamer, once. The owner sets the payment numbers, the rate and the minimum.

var SL_ORDERS = 'rx_orders';
var SL_REFS = 'rx_pay_refs';
var SL_MAX_PENDING = 5;
var SL_IMG_MAX = 320000;

interface PayMethod {
  id: string;
  label: string;
  kind: string; // 'transfer' (send to a number, give the transfer number) | 'card' (top-up card number)
  number: string;
  name: string;
  note: string;
  enabled: boolean;
}

interface SalesSettings {
  rate: number; // coins for every 1000 IQD
  minIqd: number;
  maxIqd: number;
  methods: PayMethod[];
}

var SL_ALLOWED = ['zaincash', 'superqi', 'fib'];

var SL_DEFAULT: SalesSettings = {
  rate: 1000,
  minIqd: 10000,
  maxIqd: 5000000,
  methods: [
    { id: 'zaincash', label: 'زين كاش', kind: 'transfer', number: '', name: '', note: '', enabled: true },
    { id: 'superqi', label: 'سوبر كي', kind: 'transfer', number: '', name: '', note: '', enabled: true },
    { id: 'fib', label: 'FIB المصرف الأول', kind: 'transfer', number: '', name: '', note: '', enabled: true },
  ],
};

function slSettings(nk: nkruntime.Nakama): SalesSettings {
  var v: { [k: string]: any } = {};
  try {
    var objs = nk.storageRead([{ collection: 'admin', key: 'sales', userId: RX.SYSTEM_USER }]);
    if (objs.length > 0) v = objs[0].value;
  } catch (e) {}
  var methods: PayMethod[] = [];
  var given = (v['methods'] || SL_DEFAULT.methods) as any[];
  // deposits use the same three wallets as withdrawals: Zain Cash, SuperQi, FIB (no top-up cards)
  for (var i = 0; i < given.length && i < 12; i++) {
    var cm = slCleanMethod(given[i]);
    if (SL_ALLOWED.indexOf(cm.id) === -1 || cm.kind === 'card') continue;
    methods.push(cm);
  }
  for (var d = 0; d < SL_DEFAULT.methods.length; d++) {
    var seen = false;
    for (var k = 0; k < methods.length; k++) if (methods[k].id === SL_DEFAULT.methods[d].id) seen = true;
    if (!seen) methods.push(SL_DEFAULT.methods[d]);
  }
  methods.sort(function (a, b) {
    return SL_ALLOWED.indexOf(a.id) - SL_ALLOWED.indexOf(b.id);
  });
  return {
    rate: v['rate'] > 0 ? Math.floor(v['rate']) : SL_DEFAULT.rate,
    minIqd: v['minIqd'] > 0 ? Math.floor(v['minIqd']) : SL_DEFAULT.minIqd,
    maxIqd: v['maxIqd'] > 0 ? Math.floor(v['maxIqd']) : SL_DEFAULT.maxIqd,
    methods: methods,
  };
}

function slCleanMethod(m: any): PayMethod {
  var s = function (x: any, n: number) {
    return String(x === undefined || x === null ? '' : x).replace(/[\u0000-\u001f<>]/g, '').substr(0, n);
  };
  var id = s(m && m.id, 24).toLowerCase().replace(/[^a-z0-9_]/g, '') || 'method';
  return {
    id: id,
    label: s(m.label, 40) || id,
    kind: m.kind === 'card' ? 'card' : 'transfer',
    number: s(m.number, 40),
    name: s(m.name, 60),
    note: s(m.note, 200),
    enabled: m.enabled !== false,
  };
}

function slCoinsFor(iqd: number, rate: number): number {
  return Math.floor((iqd * rate) / 1000);
}

function slOrderKey(at: number, id: string): string {
  return String(9999999999999 - at) + '_' + id;
}

function slFind(nk: nkruntime.Nakama, id: string): { key: string; value: { [k: string]: any }; version: string } | null {
  if (!/^PO[0-9]{9}$/.test(id)) return null;
  var idx = nk.storageRead([{ collection: SL_ORDERS + '_idx', key: id, userId: RX.SYSTEM_USER }]);
  if (idx.length === 0) return null;
  var key = idx[0].value['key'] as string;
  var objs = nk.storageRead([{ collection: SL_ORDERS, key: key, userId: RX.SYSTEM_USER }]);
  if (objs.length === 0) return null;
  return { key: key, value: objs[0].value, version: objs[0].version };
}

// What a list shows: everything but the receipt photo.
function slView(o: { [k: string]: any }, withPhoto: boolean): { [k: string]: any } {
  var out: { [k: string]: any } = {};
  for (var k in o) if (k !== 'photo') out[k] = o[k];
  out['hasPhoto'] = !!o['photo'];
  if (withPhoto) out['photo'] = o['photo'] || '';
  return out;
}

// ---- streamers ----

// Deposits are open to every player with a verified account (and to distributors).
function slRequireBuyer(ctx: nkruntime.Context, nk: nkruntime.Nakama): string {
  var userId = rxRequireUser(ctx);
  if (rxHasRole(ctx, nk, userId, 'distributor')) return userId;
  if (rxIsGuest(nk, userId)) throw rxError(ERR.PERMISSION, 'sign in first');
  rxRequireVerified(nk, userId);
  return userId;
}

function rpcSalesInfo(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  slRequireBuyer(ctx, nk);
  var st = slSettings(nk);
  var methods: PayMethod[] = [];
  for (var i = 0; i < st.methods.length; i++) if (st.methods[i].enabled && (st.methods[i].number || st.methods[i].kind === 'card')) methods.push(st.methods[i]);
  return JSON.stringify({ rate: st.rate, minIqd: st.minIqd, maxIqd: st.maxIqd, methods: methods });
}

function rpcPurchaseSubmit(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var by = slRequireBuyer(ctx, nk);
  var req = rxParse(payload);
  var st = slSettings(nk);
  var method: PayMethod | null = null;
  for (var i = 0; i < st.methods.length; i++) if (st.methods[i].id === String(req.method || '') && st.methods[i].enabled) method = st.methods[i];
  if (!method) throw rxError(ERR.INVALID, 'choose a payment method');
  var iqd = Number(req.iqd);
  if (!(iqd > 0) || iqd !== Math.floor(iqd)) throw rxError(ERR.INVALID, 'write the amount you paid in dinars');
  if (iqd < st.minIqd) throw rxError(ERR.INVALID, 'below the minimum purchase');
  if (iqd > st.maxIqd) throw rxError(ERR.INVALID, 'above the maximum purchase');
  var ref = String(req.ref || '').replace(/\s/g, '');
  if (method.kind === 'card') {
    if (!/^[0-9]{10,20}$/.test(ref)) throw rxError(ERR.INVALID, 'write the card number (digits only)');
  } else if (!/^[A-Za-z0-9-]{4,40}$/.test(ref)) {
    throw rxError(ERR.INVALID, 'write the transfer (transaction) number from the receipt');
  }
  var photo = String(req.photo || '');
  if (method.kind !== 'card' && !photo) throw rxError(ERR.INVALID, 'attach a photo of the receipt');
  if (photo) {
    if (!/^(\/9j\/|iVBOR)[A-Za-z0-9+\/=]+$/.test(photo)) throw rxError(ERR.INVALID, 'send a JPEG or PNG image');
    if (photo.length > SL_IMG_MAX) throw rxError(ERR.INVALID, 'image too large');
  }
  var phone = String(req.phone || '').replace(/[^0-9+]/g, '').substr(0, 16);
  var payer = String(req.payer || '').replace(/[\u0000-\u001f<>]/g, '').substr(0, 60);

  // the same transfer or card is accepted once (unless it was rejected)
  var refKey = method.id + ':' + ref.toUpperCase();
  try {
    nk.storageWrite([{ collection: SL_REFS, key: refKey, userId: RX.SYSTEM_USER, value: { by: by, at: Date.now() }, version: '*', permissionRead: 0, permissionWrite: 0 }]);
  } catch (e) {
    throw rxError(ERR.ALREADY_EXISTS, 'this transfer or card was already sent');
  }

  var mine = slMine(nk, by);
  var pending = 0;
  for (var j = 0; j < mine.length; j++) if (mine[j]['status'] === 'pending') pending++;
  if (pending >= SL_MAX_PENDING) {
    nk.storageDelete([{ collection: SL_REFS, key: refKey, userId: RX.SYSTEM_USER }]);
    throw rxError(ERR.FAILED_PRECONDITION, 'too many orders waiting; wait for them to be checked');
  }

  var at = Date.now();
  var id = 'PO';
  for (var d = 0; d < 9; d++) id += String(rxRandomInt(nk, 0, 9));
  var key = slOrderKey(at, id);
  var order = {
    id: id,
    at: at,
    by: by,
    byName: ctx.username || '',
    email: (nk.accountGetId(by).email || ''),
    method: method.id,
    methodLabel: method.label,
    kind: method.kind,
    payTo: method.number,
    iqd: iqd,
    rate: st.rate,
    coins: slCoinsFor(iqd, st.rate),
    ref: ref,
    refKey: refKey,
    phone: phone,
    payer: payer,
    photo: photo,
    status: 'pending',
    note: '',
    resolvedBy: '',
    resolvedAt: 0,
  };
  nk.storageWrite([
    { collection: SL_ORDERS, key: key, userId: RX.SYSTEM_USER, value: order, permissionRead: 0, permissionWrite: 0 },
    { collection: SL_ORDERS + '_idx', key: id, userId: RX.SYSTEM_USER, value: { key: key }, permissionRead: 0, permissionWrite: 0 },
    { collection: SL_ORDERS + '_by', key: key, userId: by, value: { id: id }, permissionRead: 0, permissionWrite: 0 },
  ]);
  adAudit(nk, ctx, 'purchase_order', { userId: by, username: ctx.username || '', amount: order.coins, note: id + ' · ' + iqd + ' IQD · ' + method.label });
  alTell(ctx, nk, logger, 'deposit', 'طلب إيداع: ' + alMoney(iqd), order.byName + ' حوّل عبر ' + method.label, iqd);
  return JSON.stringify(slView(order, false));
}

function slMine(nk: nkruntime.Nakama, userId: string): { [k: string]: any }[] {
  var res = nk.storageList(userId, SL_ORDERS + '_by', 30);
  var reads: nkruntime.StorageReadRequest[] = [];
  var objs = res.objects || [];
  for (var i = 0; i < objs.length; i++) reads.push({ collection: SL_ORDERS, key: objs[i].key, userId: RX.SYSTEM_USER });
  if (reads.length === 0) return [];
  var got = nk.storageRead(reads);
  var out: { [k: string]: any }[] = [];
  for (var j = 0; j < got.length; j++) out.push(got[j].value);
  out.sort(function (a, b) {
    return b['at'] - a['at'];
  });
  return out;
}

function rpcPurchaseMine(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var by = slRequireBuyer(ctx, nk);
  var list = slMine(nk, by);
  var out: any[] = [];
  for (var i = 0; i < list.length; i++) out.push(slView(list[i], false));
  return JSON.stringify({ orders: out });
}

// ---- treasurers ----

function rpcAdminSales(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  wlRequireMoneyStaff(ctx, nk);
  var req = rxParse(payload);
  var status = String(req.status || '');
  var out: any[] = [];
  var pending = 0;
  var cursor: string | undefined = undefined;
  for (var page = 0; page < 10; page++) {
    var res = nk.storageList(RX.SYSTEM_USER, SL_ORDERS, 100, cursor);
    var objs = res.objects || [];
    for (var i = 0; i < objs.length; i++) {
      var o = objs[i].value;
      if (o['status'] === 'pending') pending++;
      if (status && o['status'] !== status) continue;
      if (out.length < 60) out.push(slView(o, false));
    }
    cursor = res.cursor || undefined;
    if (!cursor) break;
  }
  return JSON.stringify({ orders: out, pending: pending });
}

function rpcAdminSaleGet(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  wlRequireMoneyStaff(ctx, nk);
  var f = slFind(nk, String(rxParse(payload).id || ''));
  if (!f) throw rxError(ERR.NOT_FOUND, 'no such order');
  return JSON.stringify(slView(f.value, true));
}

// Approve (the coins go to the streamer from the reserve) or reject (the transfer number is freed).
function rpcAdminSaleResolve(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var by = wlRequireMoneyStaff(ctx, nk);
  var req = rxParse(payload);
  var f = slFind(nk, String(req.id || ''));
  if (!f) throw rxError(ERR.NOT_FOUND, 'no such order');
  var o = f.value;
  if (o['status'] !== 'pending') throw rxError(ERR.FAILED_PRECONDITION, 'this order was already handled');
  var approve = req.approve === true;
  var note = String(req.note || '').replace(/[\u0000-\u001f<>]/g, '').substr(0, 200);
  if (!approve && note.replace(/\s/g, '').length < 3) throw rxError(ERR.INVALID, 'write why it is rejected');

  // claim the order first so two treasurers can never pay it twice
  o['status'] = approve ? 'approving' : 'rejected';
  o['resolvedBy'] = ctx.username || by;
  o['resolvedAt'] = Date.now();
  o['note'] = note;
  try {
    nk.storageWrite([{ collection: SL_ORDERS, key: f.key, userId: RX.SYSTEM_USER, value: o, version: f.version, permissionRead: 0, permissionWrite: 0 }]);
  } catch (e) {
    throw rxError(ERR.ABORTED, 'someone else is handling this order');
  }
  if (!approve) {
    nk.storageDelete([{ collection: SL_REFS, key: o['refKey'], userId: RX.SYSTEM_USER }]);
    adAudit(nk, ctx, 'purchase_reject', { userId: o['by'], username: o['byName'], amount: 0, note: o['id'] + ' · ' + note });
    try {
      rxNotify(nk, o['by'], 'order', { id: o['id'], status: 'rejected', note: note }, 101, null, true);
    } catch (e) {}
    return JSON.stringify(slView(o, false));
  }

  var coins = o['coins'] as number;
  try {
    trReserveDaily(nk, by, coins);
    try {
      bankMove(nk, [{ from: BANK_RESERVE, to: o['by'], amount: coins }], { reason: 'purchase', order: o['id'], iqd: o['iqd'], method: o['method'], by: by, byName: ctx.username || '' }, { grantedTotal: coins, soldTotal: coins, soldIqd: o['iqd'] });
      ptAdd(nk, logger, o['by'], coins);
    } catch (e) {
      throw rxError(ERR.FAILED_PRECONDITION, 'the reserve does not have that many coins (mint more first)');
    }
  } catch (e) {
    // nothing was paid: put the order back
    var back = nk.storageRead([{ collection: SL_ORDERS, key: f.key, userId: RX.SYSTEM_USER }]);
    if (back.length) {
      var v = back[0].value;
      v['status'] = 'pending';
      v['resolvedBy'] = '';
      v['resolvedAt'] = 0;
      nk.storageWrite([{ collection: SL_ORDERS, key: f.key, userId: RX.SYSTEM_USER, value: v, permissionRead: 0, permissionWrite: 0 }]);
    }
    throw e;
  }
  o['status'] = 'approved';
  nk.storageWrite([{ collection: SL_ORDERS, key: f.key, userId: RX.SYSTEM_USER, value: o, permissionRead: 0, permissionWrite: 0 }]);
  adAudit(nk, ctx, 'purchase_approve', { userId: o['by'], username: o['byName'], amount: coins, note: o['id'] + ' · ' + o['iqd'] + ' IQD · ' + o['methodLabel'] });
  try {
    rxNotify(nk, o['by'], 'coins', { amount: coins, kind: 'purchase', note: o['id'] }, RX.NOTIFY_COINS_RECEIVED, null, true);
  } catch (e) {}
  return JSON.stringify(slView(o, false));
}

function rpcAdminSalesSettings(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  wlRequireMoneyStaff(ctx, nk);
  var req = rxParse(payload);
  if (req.set) {
    var s = req.set;
    var methods: PayMethod[] = [];
    var given = (s.methods || []) as any[];
    // deposits use the same three wallets as withdrawals: Zain Cash, SuperQi, FIB (no top-up cards)
  for (var i = 0; i < given.length && i < 12; i++) {
    var cm = slCleanMethod(given[i]);
    if (SL_ALLOWED.indexOf(cm.id) === -1 || cm.kind === 'card') continue;
    methods.push(cm);
  }
  for (var d = 0; d < SL_DEFAULT.methods.length; d++) {
    var seen = false;
    for (var k = 0; k < methods.length; k++) if (methods[k].id === SL_DEFAULT.methods[d].id) seen = true;
    if (!seen) methods.push(SL_DEFAULT.methods[d]);
  }
  methods.sort(function (a, b) {
    return SL_ALLOWED.indexOf(a.id) - SL_ALLOWED.indexOf(b.id);
  });
    var next: SalesSettings = {
      rate: Math.max(1, Math.min(1000000, Math.floor(Number(s.rate) || 0))),
      minIqd: Math.max(1000, Math.floor(Number(s.minIqd) || 0)),
      maxIqd: Math.max(1000, Math.floor(Number(s.maxIqd) || 0)),
      methods: methods,
    };
    if (next.maxIqd < next.minIqd) throw rxError(ERR.INVALID, 'the maximum must be above the minimum');
    nk.storageWrite([{ collection: 'admin', key: 'sales', userId: RX.SYSTEM_USER, value: next, permissionRead: 0, permissionWrite: 0 }]);
    adAudit(nk, ctx, 'sales_settings', { note: 'rate ' + next.rate + ' / 1000 IQD · ' + methods.length + ' methods' });
  }
  return JSON.stringify(slSettings(nk));
}
