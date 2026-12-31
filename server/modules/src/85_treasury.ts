// Treasury: the only way coins are created by people. Treasurers can
//  - look up any account and see whether it really holds coins on our servers (balance + full ledger check)
//  - send coins as a gift, award a winner, or correct a mistake
// Every action is idempotent (a retried request is never paid twice), capped, written to an
// append-only audit log that clients cannot read or write, and visible in the player's wallet history.

var TR_AUDIT = 'treasury_audit';
var TR_REQUESTS = 'treasury_requests';
var TR_STATS = 'treasury_stats';

interface TreasuryEntry {
  id: string;
  requestId: string;
  kind: string; // gift | award | correction
  amount: number; // positive = credit, negative = deduction
  userId: string;
  username: string;
  by: string;
  byName: string;
  note: string;
  at: number;
  balanceAfter: number;
}

function trRequireTreasurer(ctx: nkruntime.Context, nk: nkruntime.Nakama): string {
  var userId = rxRequireUser(ctx);
  if (!rxIsTreasurer(ctx, nk, userId)) throw rxError(ERR.PERMISSION, 'treasurers only');
  return userId;
}

function trFindUser(nk: nkruntime.Nakama, query: string): nkruntime.User {
  var q = String(query || '').replace(/^\s+|\s+$/g, '').replace(/([^\d\s-])\s+/g, '$1_');
  if (!q) throw rxError(ERR.INVALID, 'username or user id required');
  var users: nkruntime.User[] = [];
  if (/^[0-9 ]{9,11}$/.test(q)) {
    var byWallet = wlUserOfId(nk, q);
    if (byWallet) {
      try {
        users = nk.usersGetId([byWallet]);
      } catch (e) {}
    }
  }
  if (users.length === 0 && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q)) {
    try {
      users = nk.usersGetId([q]);
    } catch (e) {}
  }
  if (users.length === 0) {
    try {
      users = nk.usersGetUsername([q]);
    } catch (e) {}
  }
  if (users.length === 0) throw rxError(ERR.NOT_FOUND, 'no account with that name or id');
  return users[0];
}

// Recomputes the balance from every ledger entry. A wallet that does not match its own
// history means someone changed it outside the rules.
function trVerifyWallet(nk: nkruntime.Nakama, userId: string): { balance: number; ledgerSum: number; entries: number; ok: boolean } {
  var balance = rxBalance(nk, userId);
  var sum = 0;
  var count = 0;
  var cursor: string | undefined = undefined;
  for (var page = 0; page < 200; page++) {
    var res = nk.walletLedgerList(userId, 100, cursor);
    var items = res.items || [];
    for (var i = 0; i < items.length; i++) {
      sum += items[i].changeset[RX.CURRENCY] || 0;
      count++;
    }
    if (!res.cursor) break;
    cursor = res.cursor;
  }
  return { balance: balance, ledgerSum: sum, entries: count, ok: balance === sum };
}

function trDayKey(treasurerId: string): string {
  return treasurerId + ':' + new Date().toISOString().substr(0, 10);
}

// Adds to the treasurer's total for today, refusing anything above the daily cap.
function trReserveDaily(nk: nkruntime.Nakama, treasurerId: string, amount: number): void {
  var key = trDayKey(treasurerId);
  for (var attempt = 0; attempt < 5; attempt++) {
    var objs = nk.storageRead([{ collection: TR_STATS, key: key, userId: RX.SYSTEM_USER }]);
    var used = objs.length > 0 ? (objs[0].value['granted'] as number) : 0;
    if (used + amount > RX.TREASURY_DAILY_CAP) throw rxError(ERR.FAILED_PRECONDITION, 'daily treasury limit reached');
    try {
      nk.storageWrite([
        {
          collection: TR_STATS,
          key: key,
          userId: RX.SYSTEM_USER,
          value: { granted: used + amount },
          version: objs.length > 0 ? objs[0].version : '*',
          permissionRead: 0,
          permissionWrite: 0,
        },
      ]);
      return;
    } catch (e) {}
  }
  throw rxError(ERR.ABORTED, 'busy, try again');
}

function trRecent(nk: nkruntime.Nakama, userId: string, limit: number): any[] {
  var res = nk.walletLedgerList(userId, limit);
  var out: any[] = [];
  var items = res.items || [];
  for (var i = 0; i < items.length; i++) {
    out.push({
      amount: items[i].changeset[RX.CURRENCY] || 0,
      reason: items[i].metadata['reason'] || '',
      note: items[i].metadata['note'] || '',
      by: items[i].metadata['byName'] || '',
      at: items[i].createTime,
      ref: String(items[i].metadata['ref'] || ''),
      end: '',
    });
  }
  // what became of each entry: a lost match leaves only its "held" line in the ledger, which looks
  // like money that never came back
  var reads: nkruntime.StorageReadRequest[] = [];
  for (var r = 0; r < out.length; r++) if (out[r].reason === 'escrow' && out[r].ref.indexOf('ch:') === 0) reads.push({ collection: CH_COLLECTION, key: out[r].ref.substr(3), userId: RX.SYSTEM_USER });
  var got = reads.length ? nk.storageRead(reads) : [];
  var end: { [ref: string]: string } = {};
  for (var g = 0; g < got.length; g++) {
    var ch = got[g].value as Challenge;
    end['ch:' + ch.id] = ch.status === 'resolved' ? (ch.winnerId === userId ? 'won' : 'lost') : ch.status;
  }
  for (var x = 0; x < out.length; x++) if (out[x].reason === 'escrow') out[x].end = end[out[x].ref] || '';
  return out;
}

function rpcTreasuryLookup(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  trRequireTreasurer(ctx, nk);
  var req = rxParse(payload);
  var user = trFindUser(nk, String(req.query || ''));
  var check = trVerifyWallet(nk, user.userId);
  return JSON.stringify({
    userId: user.userId,
    username: user.username,
    createdAt: user.createTime,
    coins: check.balance,
    verified: check.ok,
    ledgerSum: check.ledgerSum,
    ledgerEntries: check.entries,
    trust: rxTrust(nk, user.userId).trust,
    recent: trRecent(nk, user.userId, 20),
  });
}

function rpcTreasuryGrant(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var by = trRequireTreasurer(ctx, nk);
  var req = rxParse(payload);
  var kind = String(req.kind || 'gift');
  if (kind !== 'gift' && kind !== 'award' && kind !== 'correction') throw rxError(ERR.INVALID, 'kind must be gift, award or correction');
  var amount = Number(req.amount);
  if (!(amount === Math.floor(amount)) || amount === 0) throw rxError(ERR.INVALID, 'amount must be a whole number');
  if (amount < 0 && kind !== 'correction') throw rxError(ERR.INVALID, 'only a correction can remove coins');
  if (Math.abs(amount) > RX.TREASURY_MAX_PER_GRANT) throw rxError(ERR.INVALID, 'amount above the per-grant limit');
  var requestId = String(req.requestId || '');
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(requestId)) throw rxError(ERR.INVALID, 'requestId (8-64 letters/digits) required');
  var note = String(req.note || '').substr(0, 200);
  if (note.replace(/\s/g, '').length < 3) throw rxError(ERR.INVALID, 'a note explaining the reason is required');
  var target = trFindUser(nk, String(req.userId || req.username || ''));

  // Idempotency: the request id is claimed once. A retry returns the original result.
  var claim = { collection: TR_REQUESTS, key: requestId, userId: RX.SYSTEM_USER };
  try {
    nk.storageWrite([{ collection: TR_REQUESTS, key: requestId, userId: RX.SYSTEM_USER, value: { by: by, at: Date.now(), state: 'pending' }, version: '*', permissionRead: 0, permissionWrite: 0 }]);
  } catch (e) {
    var prev = nk.storageRead([claim]);
    if (prev.length > 0 && prev[0].value['entry']) return JSON.stringify({ duplicate: true, entry: prev[0].value['entry'] });
    throw rxError(ERR.ALREADY_EXISTS, 'this request is already being processed');
  }

  try {
    if (amount > 0) trReserveDaily(nk, by, amount);
    var meta = { reason: kind, by: by, byName: ctx.username || '', note: note, requestId: requestId };
    if (amount > 0) {
      try {
        bankMove(nk, [{ from: BANK_RESERVE, to: target.userId, amount: amount }], meta, { grantedTotal: amount });
      } catch (e) {
        throw rxError(ERR.FAILED_PRECONDITION, 'the reserve does not have that many coins (mint more first)');
      }
      ptAdd(nk, logger, target.userId, amount);
    } else {
      try {
        bankMove(nk, [{ from: target.userId, to: BANK_RESERVE, amount: -amount }], meta, { returnedTotal: -amount });
      } catch (e) {
        throw rxError(ERR.FAILED_PRECONDITION, 'the account does not have that many coins');
      }
    }
  } catch (e) {
    nk.storageDelete([claim]); // nothing was paid: free the request id so it can be retried
    throw e;
  }

  var entry: TreasuryEntry = {
    id: nk.uuidv4(),
    requestId: requestId,
    kind: kind,
    amount: amount,
    userId: target.userId,
    username: target.username,
    by: by,
    byName: ctx.username || '',
    note: note,
    at: Date.now(),
    balanceAfter: rxBalance(nk, target.userId),
  };
  // Audit keys sort by time; entries are written once, chained, and never updated.
  auWrite(nk, entry as any, [
    { collection: TR_REQUESTS, key: requestId, userId: RX.SYSTEM_USER, value: { by: by, at: entry.at, state: 'done', entry: entry }, permissionRead: 0, permissionWrite: 0 },
  ]);
  if (amount < 0) trTellTaken(nk, target.userId, -amount, note);
  if (amount > 0) {
    try {
      rxNotify(nk, target.userId, 'coins', { amount: amount, kind: kind, note: note }, RX.NOTIFY_COINS_RECEIVED, null, true);
    } catch (e) {}
  }
  logger.info('treasury %s %s %d -> %s (%s) req=%s', by, kind, amount, target.userId, note, requestId);
  return JSON.stringify({ duplicate: false, entry: entry });
}

// Money taken from an account is never taken quietly: the player is told how much and why.
function trTellTaken(nk: nkruntime.Nakama, userId: string, amount: number, note: string): void {
  try {
    rxNotify(nk, userId, 'taken', { amount: amount, note: note }, 103, null, true);
  } catch (e) {}
}

// Takes dinars from a player's free balance, by a treasurer with a written reason:
//   to 'bank' = back to the budget (the reserve), where they can be sent again
//   to 'mint' = out of the currency altogether (the owner only): the supply goes down with them
// What is held in matches or in a waiting withdrawal is not in the balance and is not touched.
function rpcTreasuryTake(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var by = trRequireTreasurer(ctx, nk);
  var req = rxParse(payload);
  var to = String(req.to || '');
  if (to !== 'bank' && to !== 'mint') throw rxError(ERR.INVALID, 'to must be bank or mint');
  if (to === 'mint') rxRequireRole(ctx, nk, 'owner');
  var amount = Number(req.amount);
  if (!(amount > 0) || amount !== Math.floor(amount)) throw rxError(ERR.INVALID, 'amount must be a whole number');
  var note = String(req.note || '').replace(/[\u0000-\u001f<>]/g, '').substr(0, 200);
  if (note.replace(/\s/g, '').length < 3) throw rxError(ERR.INVALID, 'a note explaining the reason is required');
  var target = trFindUser(nk, String(req.userId || ''));
  if (target.userId === RX.SYSTEM_USER) throw rxError(ERR.INVALID, 'not a player');
  var requestId = String(req.requestId || '');
  var prev = adClaim(nk, requestId, by);
  if (prev) return JSON.stringify({ duplicate: true, entry: prev });
  var kind = to === 'bank' ? 'take_bank' : 'take_mint';
  // the reason 'correction' is the one every version of the app can name in the wallet
  var meta = { reason: 'correction', to: to, by: by, byName: ctx.username || '', note: note, requestId: requestId };
  try {
    if (to === 'bank') bankMove(nk, [{ from: target.userId, to: BANK_RESERVE, amount: amount }], meta, { returnedTotal: amount });
    else bankMove(nk, [{ from: target.userId, to: BANK_RESERVE, amount: amount }], meta, { reserve: -amount, supply: -amount, burnedTotal: amount });
  } catch (e) {
    adFree(nk, requestId);
    throw rxError(ERR.FAILED_PRECONDITION, 'the account does not have that many coins');
  }
  var left = rxBalance(nk, target.userId);
  var entry = { kind: kind, amount: -amount, userId: target.userId, username: target.username, note: note, requestId: requestId, balanceAfter: left };
  adAudit(nk, ctx, kind, entry);
  adDone(nk, requestId, by, entry);
  try {
    // money that is gone does not have to be played any more
    ptChange(nk, target.userId, function (c) {
      var most = Math.ceil(left * PT_FACTOR);
      return c.need > most ? { need: most, total: c.total } : null;
    });
  } catch (e) {}
  trTellTaken(nk, target.userId, amount, note);
  logger.info('treasury %s took %d from %s to %s (%s)', by, amount, target.userId, to, note);
  return JSON.stringify({ duplicate: false, entry: entry });
}

function rpcTreasuryAudit(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var by = trRequireTreasurer(ctx, nk);
  var req = rxParse(payload);
  var res = nk.storageList(RX.SYSTEM_USER, TR_AUDIT, 50, req.cursor ? String(req.cursor) : undefined);
  var entries: any[] = [];
  var objs = res.objects || [];
  for (var i = 0; i < objs.length; i++) entries.push(objs[i].value);
  var today = nk.storageRead([{ collection: TR_STATS, key: trDayKey(by), userId: RX.SYSTEM_USER }]);
  return JSON.stringify({
    entries: entries,
    cursor: res.cursor || null,
    myGrantedToday: today.length > 0 ? today[0].value['granted'] : 0,
    dailyCap: RX.TREASURY_DAILY_CAP,
    maxPerGrant: RX.TREASURY_MAX_PER_GRANT,
  });
}
