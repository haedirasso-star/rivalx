// Wallets: a 9-digit wallet number for every player, a PIN that guards sending, transfers between
// wallets by number, and a receipt for every transfer.
//
// The owner sells balance to streamers and celebrities (outside the app); they give it to their
// followers from the dashboard. Players can also send to each other, within the limits the owner
// sets in the dashboard (on/off, per transfer, per day, account age). Nothing is ever paid out.
//
// Errors carry short codes (w_...) the app turns into words.

var WL_META = 'rx_wallet';
var WL_IDS = 'rx_wallet_ids';
var WL_TX = 'rx_tx';
var WL_TX_LOG = 'rx_tx_log';
var WL_DAY = 'rx_wallet_day';
var WL_PIN_TRIES = 5;
var WL_PIN_LOCK_MS = 15 * 60 * 1000;
var WL_LOOKUPS_PER_DAY = 300;

interface WalletPolicy {
  p2p: boolean; // players may send to each other
  perTransferMax: number;
  dailyMax: number; // per sender per UTC day
  minAccountDays: number; // sender's account age
}

var WL_POLICY_DEFAULT: WalletPolicy = { p2p: true, perTransferMax: 1000, dailyMax: 3000, minAccountDays: 1 };

function wlPolicy(nk: nkruntime.Nakama): WalletPolicy {
  var p: { [k: string]: any } = {};
  try {
    var objs = nk.storageRead([{ collection: 'admin', key: 'wallet_policy', userId: RX.SYSTEM_USER }]);
    if (objs.length > 0) p = objs[0].value;
  } catch (e) {}
  return {
    p2p: p['p2p'] === undefined ? WL_POLICY_DEFAULT.p2p : p['p2p'] === true,
    perTransferMax: p['perTransferMax'] > 0 ? Math.floor(p['perTransferMax']) : WL_POLICY_DEFAULT.perTransferMax,
    dailyMax: p['dailyMax'] > 0 ? Math.floor(p['dailyMax']) : WL_POLICY_DEFAULT.dailyMax,
    minAccountDays: p['minAccountDays'] >= 0 ? Math.floor(p['minAccountDays']) : WL_POLICY_DEFAULT.minAccountDays,
  };
}

function wlMeta(nk: nkruntime.Nakama, userId: string): { value: { [k: string]: any }; version: string } {
  var objs = nk.storageRead([{ collection: WL_META, key: 'meta', userId: userId }]);
  if (objs.length > 0) return { value: objs[0].value, version: objs[0].version };
  return { value: {}, version: '*' };
}

function wlWriteMeta(nk: nkruntime.Nakama, userId: string, value: { [k: string]: any }, version: string): void {
  nk.storageWrite([{ collection: WL_META, key: 'meta', userId: userId, value: value, version: version, permissionRead: 0, permissionWrite: 0 }]);
}

function wlDigit(nk: nkruntime.Nakama, min: number): number {
  return rxRandomInt(nk, min, 9);
}

// The player's wallet number, made on first use. Unique: the number is claimed in an index
// first, so two players can never hold the same one.
function wlEnsureId(nk: nkruntime.Nakama, userId: string): string {
  var meta = wlMeta(nk, userId);
  if (meta.value['walletId']) return meta.value['walletId'];
  for (var attempt = 0; attempt < 8; attempt++) {
    var id = String(wlDigit(nk, 1));
    for (var i = 0; i < 8; i++) id += String(wlDigit(nk, 0));
    try {
      nk.storageWrite([{ collection: WL_IDS, key: id, userId: RX.SYSTEM_USER, value: { userId: userId }, version: '*', permissionRead: 0, permissionWrite: 0 }]);
    } catch (e) {
      continue; // taken
    }
    meta.value['walletId'] = id;
    try {
      wlWriteMeta(nk, userId, meta.value, meta.version);
      return id;
    } catch (e) {
      // someone else just gave this player a number: keep theirs, free ours
      nk.storageDelete([{ collection: WL_IDS, key: id, userId: RX.SYSTEM_USER }]);
      var again = wlMeta(nk, userId);
      if (again.value['walletId']) return again.value['walletId'];
    }
  }
  throw rxError(ERR.ABORTED, 'busy, try again');
}

function wlUserOfId(nk: nkruntime.Nakama, walletId: string): string | null {
  var id = String(walletId || '').replace(/\D/g, '');
  if (!/^[1-9][0-9]{8}$/.test(id)) return null;
  var objs = nk.storageRead([{ collection: WL_IDS, key: id, userId: RX.SYSTEM_USER }]);
  return objs.length > 0 ? (objs[0].value['userId'] as string) : null;
}

// What the sender sees about the person they are sending to.
function wlCard(nk: nkruntime.Nakama, userId: string): { [k: string]: any } {
  var acc = nk.accountGetId(userId);
  return {
    userId: userId,
    walletId: wlEnsureId(nk, userId),
    username: acc.user.username,
    avatar: acc.user.avatarUrl || '',
    verified: axIsVerified(nk, userId),
    creator: wlIsCreator(nk, userId),
    since: acc.user.createTime,
  };
}

function wlDayKey(): string {
  return new Date().toISOString().substr(0, 10);
}

// Adds to a per-user counter for today, refusing past `cap`.
function wlCount(nk: nkruntime.Nakama, userId: string, field: string, amount: number, cap: number, code: string): number {
  var key = wlDayKey();
  for (var attempt = 0; attempt < 5; attempt++) {
    var objs = nk.storageRead([{ collection: WL_DAY, key: key, userId: userId }]);
    var v: { [k: string]: any } = objs.length > 0 ? objs[0].value : {};
    var used = (v[field] as number) || 0;
    if (used + amount > cap) throw rxError(ERR.FAILED_PRECONDITION, code);
    v[field] = used + amount;
    try {
      nk.storageWrite([{ collection: WL_DAY, key: key, userId: userId, value: v, version: objs.length > 0 ? objs[0].version : '*', permissionRead: 0, permissionWrite: 0 }]);
      return used + amount;
    } catch (e) {}
  }
  throw rxError(ERR.ABORTED, 'busy, try again');
}

function wlSentToday(nk: nkruntime.Nakama, userId: string): number {
  var objs = nk.storageRead([{ collection: WL_DAY, key: wlDayKey(), userId: userId }]);
  return objs.length > 0 ? (objs[0].value['sent'] as number) || 0 : 0;
}

// v2: HMAC with the server's secret key (RIVALX_LEDGER_KEY, kept outside the database), so a
// leaked database alone is not enough to guess PINs by trying all 4-6 digit numbers.
function wlPinHash(nk: nkruntime.Nakama, salt: string, pin: string, v?: number): string {
  var key = bankKeyValue(nk);
  if (v === 1 || !key) return nk.sha256Hash(salt + ':' + pin);
  return 'v2:' + nk.base16Encode(nk.hmacSha256Hash(salt + ':' + pin, key));
}

function wlPinMatches(nk: nkruntime.Nakama, v: { [k: string]: any }, pin: string): boolean {
  var stored = String(v['pinHash'] || '');
  if (stored.indexOf('v2:') === 0) return wlPinHash(nk, v['pinSalt'], pin) === stored;
  return wlPinHash(nk, v['pinSalt'], pin, 1) === stored;
}

// Checks the PIN, counting wrong tries; five wrong tries lock sending for 15 minutes.
function wlCheckPin(nk: nkruntime.Nakama, userId: string, pin: string): void {
  var meta = wlMeta(nk, userId);
  var v = meta.value;
  if (!v['pinHash']) throw rxError(ERR.FAILED_PRECONDITION, 'w_pin_unset');
  var now = Date.now();
  if (v['pinLockUntil'] && v['pinLockUntil'] > now) throw rxError(ERR.PERMISSION, 'w_pin_locked');
  if (wlPinMatches(nk, v, String(pin || ''))) {
    // an old-style PIN is upgraded to the keyed form the first time it is used
    if (String(v['pinHash']).indexOf('v2:') !== 0 && bankKeyValue(nk)) {
      v['pinHash'] = wlPinHash(nk, v['pinSalt'], String(pin || ''));
      v['pinFails'] = 0;
      v['pinLockUntil'] = 0;
      try {
        wlWriteMeta(nk, userId, v, meta.version);
      } catch (e) {}
      return;
    }
    if (v['pinFails']) {
      v['pinFails'] = 0;
      v['pinLockUntil'] = 0;
      try {
        wlWriteMeta(nk, userId, v, meta.version);
      } catch (e) {}
    }
    return;
  }
  v['pinFails'] = ((v['pinFails'] as number) || 0) + 1;
  if (v['pinFails'] >= WL_PIN_TRIES) {
    v['pinFails'] = 0;
    v['pinLockUntil'] = now + WL_PIN_LOCK_MS;
  }
  try {
    wlWriteMeta(nk, userId, v, meta.version);
  } catch (e) {}
  throw rxError(ERR.PERMISSION, v['pinLockUntil'] > now ? 'w_pin_locked' : 'w_pin_wrong');
}

function wlTxId(nk: nkruntime.Nakama): string {
  var id = 'RX';
  for (var i = 0; i < 10; i++) id += String(rxRandomInt(nk, 0, 9));
  return id;
}

// Moves the coins, writes the receipt and tells the receiver. Shared by player transfers and
// streamer gifts from the dashboard.
function wlMove(nk: nkruntime.Nakama, fromId: string, toId: string, amount: number, note: string, kind: string, requestId: string): { [k: string]: any } {
  var from = wlCard(nk, fromId);
  var to = wlCard(nk, toId);
  var txId = wlTxId(nk);
  var at = Date.now();
  var meta = { reason: kind, tx: txId, note: note, fromName: from.username, toName: to.username, fromWallet: from.walletId, toWallet: to.walletId, requestId: requestId };
  try {
    bankMove(nk, [{ from: fromId, to: toId, amount: amount }], meta);
  } catch (e) {
    throw rxError(ERR.FAILED_PRECONDITION, 'w_not_enough');
  }
  // received from someone: must be played 1.1x before it can leave again
  ptAdd(nk, null, toId, amount);
  var receipt: { [k: string]: any } = {
    tx: txId,
    kind: kind,
    at: at,
    amount: amount,
    note: note,
    from: { userId: from.userId, walletId: from.walletId, username: from.username, avatar: from.avatar, creator: from.creator },
    to: { userId: to.userId, walletId: to.walletId, username: to.username, avatar: to.avatar, verified: to.verified, creator: to.creator },
    senderBalanceAfter: rxBalance(nk, fromId),
  };
  var logKey = String(9999999999999 - at) + '_' + txId;
  nk.storageWrite([
    { collection: WL_TX, key: txId, userId: RX.SYSTEM_USER, value: receipt, permissionRead: 0, permissionWrite: 0 },
    { collection: WL_TX_LOG, key: logKey, userId: RX.SYSTEM_USER, value: receipt, permissionRead: 0, permissionWrite: 0 },
  ]);
  try {
    nk.notificationSend(toId, 'coins', { amount: amount, kind: kind, note: note, from: from.username, tx: txId }, RX.NOTIFY_COINS_RECEIVED, null, true);
  } catch (e) {}
  return receipt;
}

// What a reader may see of a receipt: the sender's balance stays the sender's.
function wlReceiptFor(receipt: { [k: string]: any }, viewer: string, staff: boolean): { [k: string]: any } {
  var out: { [k: string]: any } = {};
  for (var k in receipt) out[k] = receipt[k];
  if (!staff && receipt['from']['userId'] !== viewer) delete out['senderBalanceAfter'];
  out['direction'] = receipt['from']['userId'] === viewer ? 'out' : receipt['to']['userId'] === viewer ? 'in' : '';
  return out;
}

// Celebrities and streamers are players with this mark (set by the owner in the dashboard):
// they buy balance in the app and give it to players without the player limits.
function wlIsCreator(nk: nkruntime.Nakama, userId: string): boolean {
  return wlMeta(nk, userId).value['creator'] === true;
}

function wlFrozen(nk: nkruntime.Nakama, userId: string): boolean {
  return wlMeta(nk, userId).value['frozen'] === true;
}

// ---- player RPCs ----

// My wallet: number, whether a PIN is set, today's sending room and the rules.
function rpcWalletInfo(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  if (rxIsGuest(nk, userId)) throw rxError(ERR.PERMISSION, 'verify your email first');
  var meta = wlMeta(nk, userId).value;
  var p = wlPolicy(nk);
  if (meta['creator'] === true) {
    // a celebrity: no player limits, only their own balance
    return JSON.stringify({
      walletId: wlEnsureId(nk, userId),
      hasPin: !!meta['pinHash'],
      pinLocked: meta['pinLockUntil'] > Date.now(),
      frozen: meta['frozen'] === true,
      coins: rxBalance(nk, userId),
      creator: true,
      p2p: true,
      perTransferMax: RX.TREASURY_MAX_PER_GRANT,
      dailyMax: 1e12,
      sentToday: wlSentToday(nk, userId),
    });
  }
  return JSON.stringify({
    creator: false,
    walletId: wlEnsureId(nk, userId),
    hasPin: !!meta['pinHash'],
    pinLocked: meta['pinLockUntil'] > Date.now(),
    frozen: meta['frozen'] === true,
    coins: rxBalance(nk, userId),
    p2p: p.p2p,
    perTransferMax: p.perTransferMax,
    dailyMax: p.dailyMax,
    sentToday: wlSentToday(nk, userId),
    playThrough: ptView(nk, userId),
  });
}

function rpcWalletLookup(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  // streamers look players up from the dashboard before a gift
  if (!stIsStaff(nk, userId)) rxRequireVerified(nk, userId);
  var req = rxParse(payload);
  wlCount(nk, userId, 'lookups', 1, WL_LOOKUPS_PER_DAY, 'w_too_many');
  var target = wlUserOfId(nk, String(req.walletId || ''));
  if (!target || stIsStaff(nk, target)) throw rxError(ERR.NOT_FOUND, 'w_not_found');
  if (target === userId) throw rxError(ERR.INVALID, 'w_self');
  var card = wlCard(nk, target);
  delete card['userId'];
  return JSON.stringify(card);
}

// Sets the PIN (4 to 6 digits). Changing it needs the old one.
function rpcWalletPinSet(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var pin = String(req.pin || '');
  if (!/^[0-9]{4,6}$/.test(pin)) throw rxError(ERR.INVALID, 'w_pin_format');
  if (/^(\d)\1+$/.test(pin) || '0123456789'.indexOf(pin) !== -1 || '9876543210'.indexOf(pin) !== -1) throw rxError(ERR.INVALID, 'w_pin_weak');
  wlEnsureId(nk, userId); // a new wallet gets its number first (that write changes the record)
  var meta = wlMeta(nk, userId);
  if (meta.value['pinHash']) wlCheckPin(nk, userId, String(req.oldPin || ''));
  meta = wlMeta(nk, userId);
  var salt = nk.uuidv4();
  meta.value['pinSalt'] = salt;
  meta.value['pinHash'] = wlPinHash(nk, salt, pin);
  meta.value['pinFails'] = 0;
  meta.value['pinLockUntil'] = 0;
  meta.value['pinSetAt'] = Date.now();
  if (!meta.value['walletId']) meta.value['walletId'] = wlEnsureId(nk, userId);
  try {
    wlWriteMeta(nk, userId, meta.value, meta.version);
  } catch (e) {
    throw rxError(ERR.ABORTED, 'busy, try again');
  }
  return JSON.stringify({ ok: true });
}

function rpcWalletTransfer(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  rxRequireVerified(nk, userId);
  var req = rxParse(payload);
  var p = wlPolicy(nk);
  var creator = wlIsCreator(nk, userId);
  if (creator) p = { p2p: true, perTransferMax: RX.TREASURY_MAX_PER_GRANT, dailyMax: 1e12, minAccountDays: 0 };
  if (!p.p2p) throw rxError(ERR.FAILED_PRECONDITION, 'w_off');
  ptRequireClear(nk, userId);
  var amount = Number(req.amount);
  if (!(amount > 0) || amount !== Math.floor(amount)) throw rxError(ERR.INVALID, 'w_amount');
  if (amount > p.perTransferMax) throw rxError(ERR.FAILED_PRECONDITION, 'w_over_max');
  var note = String(req.note || '').replace(/[\u0000-\u001f]/g, ' ').substr(0, 80);
  var target = wlUserOfId(nk, String(req.to || ''));
  if (!target || stIsStaff(nk, target)) throw rxError(ERR.NOT_FOUND, 'w_not_found');
  if (target === userId) throw rxError(ERR.INVALID, 'w_self');
  if (!axIsVerified(nk, target)) throw rxError(ERR.FAILED_PRECONDITION, 'w_unverified');
  if (wlFrozen(nk, userId) || wlFrozen(nk, target)) throw rxError(ERR.FAILED_PRECONDITION, 'w_frozen');
  var acc = nk.accountGetId(userId);
  var ageDays = (Date.now() - acc.user.createTime * (acc.user.createTime < 1e12 ? 1000 : 1)) / 86400000;
  if (ageDays < p.minAccountDays) throw rxError(ERR.FAILED_PRECONDITION, 'w_too_new');
  wlCheckPin(nk, userId, String(req.pin || ''));

  var requestId = String(req.requestId || '');
  var prev = adClaim(nk, requestId, userId);
  if (prev) return JSON.stringify(wlReceiptFor(prev, userId, false));
  try {
    wlCount(nk, userId, 'sent', amount, p.dailyMax, 'w_daily');
  } catch (e) {
    adFree(nk, requestId);
    throw e;
  }
  var receipt: { [k: string]: any };
  try {
    receipt = wlMove(nk, userId, target, amount, note, creator ? 'gift' : 'transfer', requestId);
  } catch (e) {
    adFree(nk, requestId);
    try {
      wlCount(nk, userId, 'sent', -amount, 1e15, 'w_daily');
    } catch (e2) {}
    throw e;
  }
  adDone(nk, requestId, userId, receipt);
  return JSON.stringify(wlReceiptFor(receipt, userId, false));
}

function rpcWalletReceipt(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var tx = String(req.tx || '');
  if (!/^RX[0-9]{10}$/.test(tx)) throw rxError(ERR.NOT_FOUND, 'w_no_receipt');
  var objs = nk.storageRead([{ collection: WL_TX, key: tx, userId: RX.SYSTEM_USER }]);
  if (objs.length === 0) throw rxError(ERR.NOT_FOUND, 'w_no_receipt');
  var r = objs[0].value;
  var staff = stIsStaff(nk, userId);
  if (!staff && r['from']['userId'] !== userId && r['to']['userId'] !== userId) throw rxError(ERR.NOT_FOUND, 'w_no_receipt');
  return JSON.stringify(wlReceiptFor(r, userId, staff));
}

// ---- dashboard RPCs ----

function wlRequireMoneyStaff(ctx: nkruntime.Context, nk: nkruntime.Nakama): string {
  var userId = rxRequireUser(ctx);
  if (!rxHasRole(ctx, nk, userId, 'treasurer')) throw rxError(ERR.PERMISSION, 'treasurers only');
  return userId;
}

function rpcAdminWalletPolicy(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  wlRequireMoneyStaff(ctx, nk);
  var req = rxParse(payload);
  if (req.set) {
    var s = req.set;
    var next: WalletPolicy = {
      p2p: s.p2p === true,
      perTransferMax: Math.max(1, Math.min(RX.TREASURY_MAX_PER_GRANT, Math.floor(Number(s.perTransferMax) || 0))),
      dailyMax: Math.max(1, Math.min(10 * RX.TREASURY_MAX_PER_GRANT, Math.floor(Number(s.dailyMax) || 0))),
      minAccountDays: Math.max(0, Math.min(365, Math.floor(Number(s.minAccountDays) || 0))),
    };
    nk.storageWrite([{ collection: 'admin', key: 'wallet_policy', userId: RX.SYSTEM_USER, value: next, permissionRead: 0, permissionWrite: 0 }]);
    adAudit(nk, ctx, 'wallet_policy', { note: JSON.stringify(next) });
  }
  return JSON.stringify(wlPolicy(nk));
}

// Newest transfers first; filter by a wallet number or username.
function rpcAdminTransfers(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  wlRequireMoneyStaff(ctx, nk);
  var req = rxParse(payload);
  var q = String(req.q || '').replace(/^\s+|\s+$/g, '').toLowerCase();
  var out: any[] = [];
  var cursor: string | undefined = req.cursor ? String(req.cursor) : undefined;
  for (var page = 0; page < 10 && out.length < 50; page++) {
    var res = nk.storageList(RX.SYSTEM_USER, WL_TX_LOG, 100, cursor);
    var objs = res.objects || [];
    for (var i = 0; i < objs.length && out.length < 50; i++) {
      var r = objs[i].value;
      if (q) {
        var hay = [r['tx'], r['from']['walletId'], r['to']['walletId'], r['from']['username'], r['to']['username']].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) continue;
      }
      out.push(r);
    }
    cursor = res.cursor || undefined;
    if (!cursor) break;
  }
  return JSON.stringify({ items: out, cursor: cursor || null });
}

function rpcAdminWalletFreeze(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  wlRequireMoneyStaff(ctx, nk);
  var req = rxParse(payload);
  var target = wlUserOfId(nk, String(req.walletId || '')) || String(req.userId || '');
  if (!target) throw rxError(ERR.NOT_FOUND, 'w_not_found');
  var frozen = req.frozen === true;
  for (var attempt = 0; attempt < 5; attempt++) {
    var meta = wlMeta(nk, target);
    meta.value['frozen'] = frozen;
    try {
      wlWriteMeta(nk, target, meta.value, meta.version);
      break;
    } catch (e) {}
  }
  var acc = nk.accountGetId(target);
  adAudit(nk, ctx, frozen ? 'wallet_freeze' : 'wallet_unfreeze', { userId: target, username: acc.user.username, note: String(req.note || '').substr(0, 200) });
  return JSON.stringify({ ok: true, frozen: frozen });
}

// The owner marks a player as a celebrity (or removes the mark).
function rpcAdminCreatorSet(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  wlRequireMoneyStaff(ctx, nk);
  var req = rxParse(payload);
  var target = wlUserOfId(nk, String(req.walletId || '')) || String(req.userId || '');
  if (!target) throw rxError(ERR.NOT_FOUND, 'w_not_found');
  if (stIsStaff(nk, target)) throw rxError(ERR.INVALID, 'dashboard accounts cannot be celebrities');
  var on = req.on === true;
  for (var attempt = 0; attempt < 5; attempt++) {
    var meta = wlMeta(nk, target);
    meta.value['creator'] = on;
    meta.value['verifyStatus'] = on ? 'approved' : 'none';
    if (!meta.value['walletId']) meta.value['walletId'] = wlEnsureId(nk, target);
    try {
      wlWriteMeta(nk, target, meta.value, meta.version);
      break;
    } catch (e) {}
  }
  var acc = nk.accountGetId(target);
  adAudit(nk, ctx, on ? 'creator_on' : 'creator_off', { userId: target, username: acc.user.username, note: String(req.note || '').substr(0, 200) });
  return JSON.stringify({ ok: true, creator: on });
}
