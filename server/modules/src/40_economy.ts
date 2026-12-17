// Coins. Every change goes through nk.walletUpdate, which is atomic, refuses a negative
// balance and writes a ledger entry. The app can read balances but can never write them.

function rxBalance(nk: nkruntime.Nakama, userId: string): number {
  var acc = nk.accountGetId(userId);
  var w: any = acc.wallet || {};
  return typeof w[RX.CURRENCY] === 'number' ? w[RX.CURRENCY] : 0;
}

function rxCredit(nk: nkruntime.Nakama, userId: string, amount: number, meta: { [k: string]: any }): void {
  if (amount <= 0) return;
  var cs: { [k: string]: number } = {};
  cs[RX.CURRENCY] = amount;
  nk.walletUpdate(userId, cs, meta, true);
}

// Throws when the balance is too low (Nakama rejects a negative result).
function rxDebit(nk: nkruntime.Nakama, userId: string, amount: number, meta: { [k: string]: any }): void {
  if (amount <= 0) return;
  var cs: { [k: string]: number } = {};
  cs[RX.CURRENCY] = -amount;
  nk.walletUpdate(userId, cs, meta, true);
}

function rxStakeAllowed(stake: number): boolean {
  return rxIndexOf(RX.ALLOWED_STAKES, stake) !== -1;
}

// Prize for the winner: the pot minus the platform fee.
function rxPrize(stake: number, players: number): number {
  var pot = stake * players;
  return pot - Math.floor((pot * RX.RAKE_PERCENT) / 100);
}

// Pay the winner of a finished game and update everyone's rating.
function rxSettle(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  ref: string,
  game: string,
  stake: number,
  players: string[],
  winnerId: string
): number {
  var prize = rxPrize(stake, players.length);
  if (stake > 0) rxCredit(nk, winnerId, prize, { reason: 'prize', ref: ref, game: game });
  for (var i = 0; i < players.length; i++) {
    if (players[i] === winnerId) continue;
    try {
      rxRecordResult(nk, game, winnerId, players[i]);
    } catch (e) {
      logger.error('rating update failed for %s: %s', ref, String(e));
    }
  }
  logger.info('settled %s game=%s stake=%d winner=%s prize=%d', ref, game, stake, winnerId, prize);
  return prize;
}

function rxRefundAll(nk: nkruntime.Nakama, ref: string, stake: number, paid: string[], reason: string): void {
  for (var i = 0; i < paid.length; i++) rxCredit(nk, paid[i], stake, { reason: reason, ref: ref });
}
