// Shared fun points for the free casino-style games (fruit slots, roulette, blackjack).
// They live in the slots wallet (see 36_slots.ts): never bought, never withdrawn, never dinars.

// Adds delta (negative to take) to a player's fun points. Returns the new balance, or -1 when a
// take would go below zero. Retries when another write saved first.
function funAdjust(nk: nkruntime.Nakama, userId: string, delta: number): number {
  for (var attempt = 0; attempt < 5; attempt++) {
    var w = slWallet(nk, userId);
    slTopUp(w);
    var next = (w.value.points || 0) + delta;
    if (next < 0) return -1;
    w.value.points = next;
    if (delta > 0 && delta > (w.value.best || 0)) w.value.best = delta;
    try {
      slSave(nk, userId, w);
      return next;
    } catch (e) {
      // version clash: read again
    }
  }
  throw rxError(ERR.FAILED_PRECONDITION, 'busy, try again');
}

function funPoints(nk: nkruntime.Nakama, userId: string): number {
  var w = slWallet(nk, userId);
  return w.value.points || 0;
}

// ───────────────────────── European roulette (single zero) ─────────────────────────
// The server spins: the app only turns the wheel to the number it is given.
// Pays: number 35:1, dozen and column 2:1, red/black, odd/even, 1-18/19-36 1:1.
// With one zero about 97.3% of what is played comes back.

var RL_RED = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36];
var RL_CHIPS = [10, 100, 500]; // the chip pictures in the app
var RL_MAX_BETS = 40;
var RL_MAX_ON_ONE = 1000;

function rlColor(n: number): string {
  if (n === 0) return 'green';
  return rxIndexOf(RL_RED, n) !== -1 ? 'red' : 'black';
}

// how many times the stake comes back on top of it, or -1 if the bet loses
function rlPays(type: string, value: number, n: number): number {
  switch (type) {
    case 'n':
      return n === value ? 35 : -1;
    case 'red':
      return n !== 0 && rlColor(n) === 'red' ? 1 : -1;
    case 'black':
      return n !== 0 && rlColor(n) === 'black' ? 1 : -1;
    case 'odd':
      return n !== 0 && n % 2 === 1 ? 1 : -1;
    case 'even':
      return n !== 0 && n % 2 === 0 ? 1 : -1;
    case 'low':
      return n >= 1 && n <= 18 ? 1 : -1;
    case 'high':
      return n >= 19 && n <= 36 ? 1 : -1;
    case 'dozen':
      return n !== 0 && Math.ceil(n / 12) === value ? 2 : -1;
    case 'col':
      return n !== 0 && ((n - 1) % 3) + 1 === value ? 2 : -1;
  }
  return -1;
}

function rlCheckBets(raw: any): { type: string; value: number; amount: number }[] {
  if (!raw || !raw.length || raw.length > RL_MAX_BETS) throw rxError(ERR.INVALID, 'bad bets');
  var out: { type: string; value: number; amount: number }[] = [];
  for (var i = 0; i < raw.length; i++) {
    var b = raw[i] || {};
    var type = String(b.type || '');
    var value = Math.floor(Number(b.value || 0));
    var amount = Math.floor(Number(b.amount));
    if (!(amount > 0) || amount > RL_MAX_ON_ONE || amount % 5 !== 0) throw rxError(ERR.INVALID, 'bad bets');
    if (type === 'n') {
      if (!(value >= 0 && value <= 36)) throw rxError(ERR.INVALID, 'bad bets');
    } else if (type === 'dozen' || type === 'col') {
      if (!(value >= 1 && value <= 3)) throw rxError(ERR.INVALID, 'bad bets');
    } else if (rxIndexOf(['red', 'black', 'odd', 'even', 'low', 'high'], type) === -1) {
      throw rxError(ERR.INVALID, 'bad bets');
    } else value = 0;
    out.push({ type: type, value: value, amount: amount });
  }
  return out;
}

// The result of bets on a number: what each bet returns (stake included) and the total.
function rlSettle(bets: { type: string; value: number; amount: number }[], n: number): { wins: { type: string; value: number; amount: number; back: number }[]; back: number } {
  var wins: { type: string; value: number; amount: number; back: number }[] = [];
  var back = 0;
  for (var i = 0; i < bets.length; i++) {
    var p = rlPays(bets[i].type, bets[i].value, n);
    if (p < 0) continue;
    var r = bets[i].amount * (p + 1);
    wins.push({ type: bets[i].type, value: bets[i].value, amount: bets[i].amount, back: r });
    back += r;
  }
  return { wins: wins, back: back };
}

function rpcRouletteSpin(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var bets = rlCheckBets(rxParse(payload).bets);
  var total = 0;
  for (var i = 0; i < bets.length; i++) total += bets[i].amount;
  if (funAdjust(nk, userId, -total) < 0) throw rxError(ERR.FAILED_PRECONDITION, 'not enough fun points');
  var n = rxRandomInt(nk, 0, 36);
  var res = rlSettle(bets, n);
  var points = res.back > 0 ? funAdjust(nk, userId, res.back) : funPoints(nk, userId);
  return JSON.stringify({ number: n, color: rlColor(n), bet: total, wins: res.wins, back: res.back, points: points });
}

function rpcRouletteInfo(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var w = slWallet(nk, userId);
  if (slTopUp(w) || w.version === '*') slSave(nk, userId, w);
  return JSON.stringify({ points: w.value.points, chips: RL_CHIPS, red: RL_RED, maxOnOne: RL_MAX_ON_ONE });
}
