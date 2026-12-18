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
//   supply = reserve + escrow + (sum of every player's balance)
//
// bankStatus() checks that equation; the dashboard shows it.

var BANK_RESERVE = 'reserve';
var BANK_ESCROW = 'escrow';

interface BankMove {
  from: string; // 'reserve' | 'escrow' | a user id
  to: string;
  amount: number;
}

function bankKey(endpoint: string): { userId: string; key: string } {
  if (endpoint === BANK_RESERVE || endpoint === BANK_ESCROW) return { userId: RX.SYSTEM_USER, key: endpoint };
  return { userId: endpoint, key: RX.CURRENCY };
}

// Applies all moves at once. Throws (and changes nothing) if any balance would go below zero.
function bankMove(nk: nkruntime.Nakama, moves: BankMove[], meta: { [k: string]: any }, counters?: { [k: string]: number }): void {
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
  for (var uid in wallets) {
    var cs: { [k: string]: number } = {};
    var any = false;
    for (var k in wallets[uid]) {
      if (wallets[uid][k] !== 0) {
        cs[k] = wallets[uid][k];
        any = true;
      }
    }
    if (any) updates.push({ userId: uid, changeset: cs, metadata: meta });
  }
  if (updates.length === 0) return;
  nk.multiUpdate(null, null, null, updates, true);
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
  return {
    supply: supply,
    reserve: reserve,
    escrow: escrow,
    circulating: circulating,
    balanced: supply === reserve + escrow + circulating,
    difference: supply - (reserve + escrow + circulating),
    feesTotal: w['feesTotal'] || 0,
    grantedTotal: w['grantedTotal'] || 0,
    returnedTotal: w['returnedTotal'] || 0,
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
function rxEscrow(nk: nkruntime.Nakama, userId: string, amount: number, meta: { [k: string]: any }): void {
  if (amount <= 0) return;
  meta.reason = meta.reason || 'escrow';
  bankMove(nk, [{ from: userId, to: BANK_ESCROW, amount: amount }], meta);
}

// Escrow -> player (refund of a stake).
function rxRelease(nk: nkruntime.Nakama, userId: string, amount: number, meta: { [k: string]: any }): void {
  if (amount <= 0) return;
  bankMove(nk, [{ from: BANK_ESCROW, to: userId, amount: amount }], meta);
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
  winnerId: string
): number {
  var pot = stake * players.length;
  var prize = rxPrize(stake, players.length);
  if (stake > 0) {
    bankMove(
      nk,
      [
        { from: BANK_ESCROW, to: winnerId, amount: prize },
        { from: BANK_ESCROW, to: BANK_RESERVE, amount: pot - prize },
      ],
      { reason: 'prize', ref: ref, game: game },
      { feesTotal: pot - prize }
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

function rxRefundAll(nk: nkruntime.Nakama, ref: string, stake: number, paid: string[], reason: string): void {
  var moves: BankMove[] = [];
  for (var i = 0; i < paid.length; i++) moves.push({ from: BANK_ESCROW, to: paid[i], amount: stake });
  if (moves.length) bankMove(nk, moves, { reason: reason, ref: ref });
}
