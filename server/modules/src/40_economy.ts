// The bank. UT has a fixed supply: the owner mints an amount once into the RESERVE, and from then on
// every unit only moves between accounts, never appears or disappears:
//
//   RESERVE  (platform)  --grant/award-->  players / streamers  --entry-->  ESCROW  --prize-->  winner
//                         <--correction--                                   ESCROW  --fee-->   RESERVE
//                                                                           ESCROW  --refund-> player
//
// RESERVE and ESCROW are keys of the system account's wallet; players hold "coins" in their own.
// Every movement is one atomic multi-wallet update with a ledger entry on each side, so at any moment:
//
//   supply = reserve + escrow + payout + profit + (sum of every player's balance)
//
// The budget is real money: the owner mints what they hold (supply), sells it to players
// (reserve -> player, real dinars received) and pays withdrawals (player -> reserve, real
// dinars sent). Games only move stakes between players through escrow; the commission of
// every pot goes to PROFIT, the owner's own money. Taking profit out removes it from the
// supply, so what remains always equals the real money behind the app.
//
// bankStatus() checks that equation; the dashboard shows it.

var BANK_RESERVE = 'reserve';
var BANK_ESCROW = 'escrow';
var BANK_PROFIT = 'profit'; // the platform's commissions: the owner's own money, kept apart from the budget
var BANK_PAYOUT = 'payout'; // dinars held for withdrawal requests that wait for a treasurer

interface BankMove {
  from: string; // 'reserve' | 'escrow' | a user id
  to: string;
  amount: number;
}

function bankKey(endpoint: string): { userId: string; key: string } {
  if (endpoint === BANK_RESERVE || endpoint === BANK_ESCROW || endpoint === BANK_PAYOUT || endpoint === BANK_PROFIT) return { userId: RX.SYSTEM_USER, key: endpoint };
  return { userId: endpoint, key: RX.CURRENCY };
}

// Applies all moves at once. Throws (and changes nothing) if any balance would go below zero.
// `writes` are storage objects saved in the SAME transaction (e.g. the challenge whose status
// pays these coins, or a match's escrow record): either everything happens, or nothing does.
// Every ledger entry carries a signature (HMAC with the server's secret), so a balance or a
// ledger row edited directly in the database is caught by the integrity check.
function bankMove(nk: nkruntime.Nakama, moves: BankMove[], meta: { [k: string]: any }, counters?: { [k: string]: number }, writes?: nkruntime.StorageWriteRequest[]): void {
  var wallets: { [userId: string]: { [key: string]: number } } = {};
  function add(userId: string, key: string, delta: number) {
    if (!wallets[userId]) wallets[userId] = {};
    wallets[userId][key] = (wallets[userId][key] || 0) + delta;
  }
  for (var i = 0; i < moves.length; i++) {
    var m = moves[i];
    if (!(m.amount > 0) || m.amount !== Math.floor(m.amount)) continue;
    var f = bankKey(m.from);
    var t = bankKey(m.to);
    add(f.userId, f.key, -m.amount);
    add(t.userId, t.key, m.amount);
  }
  if (counters) for (var c in counters) add(RX.SYSTEM_USER, c, counters[c]);
  var updates: nkruntime.WalletUpdate[] = [];
  var at = Date.now();
  for (var uid in wallets) {
    var cs: { [k: string]: number } = {};
    var any = false;
    for (var k in wallets[uid]) {
      if (wallets[uid][k] !== 0) {
        cs[k] = wallets[uid][k];
        any = true;
      }
    }
    if (!any) continue;
    var md: { [k: string]: any } = {};
    for (var mk in meta) md[mk] = meta[mk];
    md['at'] = at;
    md['n'] = nk.uuidv4();
    md['sig'] = bankSign(nk, uid, cs, md);
    updates.push({ userId: uid, changeset: cs, metadata: md });
  }
  if (updates.length === 0 && !(writes && writes.length)) return;
  nk.multiUpdate(null, writes && writes.length ? writes : null, null, updates.length ? updates : null, true);
}

// ---- signatures ----
// The key comes from RIVALX_LEDGER_KEY (a long random value in the server's environment, never in
// the database). Without it, signatures are skipped and the dashboard says so.
// InitModule puts it in Nakama's node-wide cache, which every handler can read.
function bankSetKey(nk: nkruntime.Nakama, env: { [k: string]: string } | undefined) {
  nk.localcachePut('rx_ledger_key', (env && env['RIVALX_LEDGER_KEY']) || '', 0);
}
function bankKeyValue(nk: nkruntime.Nakama): string {
  try {
    return String(nk.localcacheGet('rx_ledger_key', '') || '');
  } catch (e) {
    return '';
  }
}
function bankSign(nk: nkruntime.Nakama, userId: string, changeset: { [k: string]: number }, md: { [k: string]: any }): string {
  var BANK_SIG_KEY = bankKeyValue(nk);
  if (!BANK_SIG_KEY) return '';
  var keys = Object.keys(changeset).sort();
  var cs: string[] = [];
  for (var i = 0; i < keys.length; i++) cs.push(keys[i] + '=' + changeset[keys[i]]);
  var body = [userId, cs.join(','), String(md['reason'] || ''), String(md['ref'] || md['order'] || ''), String(md['at']), String(md['n'])].join('|');
  return nk.base16Encode(nk.hmacSha256Hash(body, BANK_SIG_KEY));
}
function bankVerify(nk: nkruntime.Nakama, userId: string, changeset: { [k: string]: number }, md: { [k: string]: any }): boolean {
  if (!bankKeyValue(nk) || !md || !md['sig']) return false;
  return bankSign(nk, userId, changeset, md) === md['sig'];
}

// ---- escrow per match ----
// The escrow is one bucket, but each match or challenge keeps its own record of what was put in
// and what came out, saved in the same transaction as the money. A match can never pay out more
// than its own players paid in.
var BANK_ESCROW_REFS = 'rx_escrow';

function bankRefKey(ref: string): string {
  return nk_safeKey(ref);
}
function nk_safeKey(ref: string): string {
  return String(ref).replace(/[^A-Za-z0-9:_-]/g, '_').substr(0, 120);
}

// Reads the record and returns a write that adds `put` in and `take` out, or throws if `take`
// would exceed what is left. Old matches from before the records existed have none: allowed.
// `open` = the first stake of a new match or challenge creates its record.
function bankRefWrite(nk: nkruntime.Nakama, ref: string, put: number, take: number, open?: boolean): nkruntime.StorageWriteRequest | null {
  if (!ref) return null;
  var key = bankRefKey(ref);
  var objs = nk.storageRead([{ collection: BANK_ESCROW_REFS, key: key, userId: RX.SYSTEM_USER }]);
  if (objs.length === 0 && !open) return null; // started before records existed: not tracked
  var v = objs.length ? objs[0].value : { ref: ref, in: 0, out: 0, at: Date.now() };
  var inn = Number(v['in']) || 0;
  var out = Number(v['out']) || 0;
  if (out + take > inn + put) throw rxError(ERR.FAILED_PRECONDITION, 'escrow: this match does not hold that much');
  return {
    collection: BANK_ESCROW_REFS,
    key: key,
    userId: RX.SYSTEM_USER,
    value: { ref: ref, in: inn + put, out: out + take, at: v['at'] || Date.now(), last: Date.now() },
    version: objs.length ? objs[0].version : '*',
    permissionRead: 0,
    permissionWrite: 0,
  };
}

function bankWithRef(nk: nkruntime.Nakama, ref: string, put: number, take: number, extra?: nkruntime.StorageWriteRequest[], open?: boolean): nkruntime.StorageWriteRequest[] {
  var out: nkruntime.StorageWriteRequest[] = [];
  var w = bankRefWrite(nk, ref, put, take, open);
  if (w) out.push(w);
  if (extra) for (var i = 0; i < extra.length; i++) out.push(extra[i]);
  return out;
}

function bankSystemWallet(nk: nkruntime.Nakama): { [k: string]: number } {
  var w: any = nk.accountGetId(RX.SYSTEM_USER).wallet || {};
  return w;
}

function bankStatus(nk: nkruntime.Nakama): { [k: string]: any } {
  var w = bankSystemWallet(nk);
  var rows = nk.sqlQuery("SELECT COALESCE(SUM((wallet::jsonb->>'" + RX.CURRENCY + "')::bigint),0) AS s, COUNT(*) AS n FROM users WHERE id <> $1", [RX.SYSTEM_USER]);
  var circulating = Number(rows[0]['s']) || 0;
  var supply = w['supply'] || 0;
  var reserve = w[BANK_RESERVE] || 0;
  var escrow = w[BANK_ESCROW] || 0;
  var payout = w[BANK_PAYOUT] || 0;
  var profit = w[BANK_PROFIT] || 0;
  return {
    supply: supply,
    reserve: reserve,
    escrow: escrow,
    circulating: circulating,
    payout: payout, // waiting withdrawals
    profit: profit, // the owner's commissions not taken out yet
    profitTakenTotal: w['profitTakenTotal'] || 0,
    balanced: supply === reserve + escrow + payout + profit + circulating,
    difference: supply - (reserve + escrow + payout + profit + circulating),
    paidOutTotal: w['paidOutTotal'] || 0, // dinars paid out to players
    feesTotal: w['feesTotal'] || 0,
    grantedTotal: w['grantedTotal'] || 0,
    returnedTotal: w['returnedTotal'] || 0,
    burnedTotal: w['burnedTotal'] || 0, // taken from players out of the currency
    soldTotal: w['soldTotal'] || 0, // coins sold to streamers
    soldIqd: w['soldIqd'] || 0, // dinars received for them
    accounts: Number(rows[0]['n']) || 0,
  };
}

function rxBalance(nk: nkruntime.Nakama, userId: string): number {
  var acc = nk.accountGetId(userId);
  var w: any = acc.wallet || {};
  return typeof w[RX.CURRENCY] === 'number' ? w[RX.CURRENCY] : 0;
}

// Entry fee: player -> escrow. Throws when the balance is too low.
function rxEscrow(nk: nkruntime.Nakama, userId: string, amount: number, meta: { [k: string]: any }, extra?: nkruntime.StorageWriteRequest[]): void {
  if (amount <= 0) {
    if (extra && extra.length) nk.storageWrite(extra);
    return;
  }
  meta.reason = meta.reason || 'escrow';
  var open = meta.open === true;
  delete meta.open;
  bankMove(nk, [{ from: userId, to: BANK_ESCROW, amount: amount }], meta, undefined, bankWithRef(nk, String(meta.ref || ''), amount, 0, extra, open));
}

// Escrow -> player (refund of a stake).
function rxRelease(nk: nkruntime.Nakama, userId: string, amount: number, meta: { [k: string]: any }, extra?: nkruntime.StorageWriteRequest[]): void {
  if (amount <= 0) {
    if (extra && extra.length) nk.storageWrite(extra);
    return;
  }
  bankMove(nk, [{ from: BANK_ESCROW, to: userId, amount: amount }], meta, undefined, bankWithRef(nk, String(meta.ref || ''), 0, amount, extra));
}

function rxStakeAllowed(stake: number): boolean {
  if (stake !== Math.floor(stake)) return false;
  return stake === 0 || (stake >= RX.STAKE_MIN && stake <= RX.STAKE_MAX);
}

// Prize for the winner: the pot minus the platform fee.
function rxPrize(stake: number, players: number): number {
  var pot = stake * players;
  return pot - Math.floor((pot * RX.RAKE_PERCENT) / 100);
}

// Pay the winner from escrow, return the fee to the reserve, and update ratings.
function rxSettle(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  ref: string,
  game: string,
  stake: number,
  players: string[],
  winnerId: string,
  extra?: nkruntime.StorageWriteRequest[]
): number {
  var pot = stake * players.length;
  var prize = rxPrize(stake, players.length);
  if (stake <= 0 && extra && extra.length) nk.storageWrite(extra);
  if (stake > 0) {
    bankMove(
      nk,
      [
        { from: BANK_ESCROW, to: winnerId, amount: prize },
        { from: BANK_ESCROW, to: BANK_PROFIT, amount: pot - prize },
      ],
      { reason: 'prize', ref: ref, game: game },
      { feesTotal: pot - prize },
      bankWithRef(nk, ref, 0, pot, extra)
    );
  }
  for (var i = 0; i < players.length; i++) {
    if (players[i] === winnerId) continue;
    try {
      rxRecordResult(nk, game, winnerId, players[i]);
    } catch (e) {
      logger.error('rating update failed for %s: %s', ref, String(e));
    }
  }
  lvRecordWin(nk, logger, game, winnerId, prize);
  logger.info('settled %s game=%s stake=%d winner=%s prize=%d', ref, game, stake, winnerId, prize);
  return prize;
}

function rxRefundAll(nk: nkruntime.Nakama, ref: string, stake: number, paid: string[], reason: string, extra?: nkruntime.StorageWriteRequest[]): void {
  var moves: BankMove[] = [];
  if (stake > 0) for (var i = 0; i < paid.length; i++) moves.push({ from: BANK_ESCROW, to: paid[i], amount: stake });
  if (moves.length) bankMove(nk, moves, { reason: reason, ref: ref }, undefined, bankWithRef(nk, ref, 0, stake * moves.length, extra));
  else if (extra && extra.length) nk.storageWrite(extra);
}
