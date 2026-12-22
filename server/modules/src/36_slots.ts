// Fruit slots (سلوت الفواكه): free to play, for fun only.
// It uses its own fun points, kept apart from the dinar wallet: they are never bought, never
// withdrawn and never turn into dinars or UT. Every player gets SL_START points and a free daily
// top-up back to SL_START. The server draws every spin; the app only shows the result.
//
// 5 reels x 3 rows, 5 lines. A line pays for the same symbol from the left reel (2 or more).
// The paytable is tuned so that about 97% of what is played comes back (test/slots.mjs checks it).

var SL_COLLECTION = 'slots';
var SL_START = 1000;
var SL_BETS = [10, 20, 50, 100];
var SL_REELS = 5;
var SL_ROWS = 3;

// symbol, weight (how often it lands), pay for 2 / 3 / 4 / 5 in a line from the left (times the line bet).
// Only cherries pay for 2. About 97% comes back; about one spin in three wins something.
var SL_SYMBOLS: { id: string; w: number; pay: number[] }[] = [
  { id: 'cherry', w: 28, pay: [4, 12, 40, 130] },
  { id: 'lemon', w: 26, pay: [0, 12, 40, 130] },
  { id: 'orange', w: 22, pay: [0, 16, 50, 160] },
  { id: 'grapes', w: 16, pay: [0, 25, 80, 250] },
  { id: 'melon', w: 12, pay: [0, 40, 130, 400] },
  { id: 'bell', w: 8, pay: [0, 65, 200, 650] },
  { id: 'star', w: 5, pay: [0, 100, 400, 1300] },
  { id: 'gem', w: 3, pay: [0, 200, 800, 2500] },
  { id: 'seven', w: 2, pay: [0, 400, 1500, 6000] },
];

// rows of each line, reel by reel
var SL_LINES: number[][] = [
  [1, 1, 1, 1, 1],
  [0, 0, 0, 0, 0],
  [2, 2, 2, 2, 2],
  [0, 1, 2, 1, 0],
  [2, 1, 0, 1, 2],
];

function slWeightTotal(): number {
  var t = 0;
  for (var i = 0; i < SL_SYMBOLS.length; i++) t += SL_SYMBOLS[i].w;
  return t;
}

// A full grid [reel][row] from a source of whole numbers in [0, max).
function slDraw(rand: (max: number) => number): string[][] {
  var total = slWeightTotal();
  var grid: string[][] = [];
  for (var r = 0; r < SL_REELS; r++) {
    var col: string[] = [];
    for (var y = 0; y < SL_ROWS; y++) {
      var x = rand(total);
      var k = 0;
      while (x >= SL_SYMBOLS[k].w) {
        x -= SL_SYMBOLS[k].w;
        k++;
      }
      col.push(SL_SYMBOLS[k].id);
    }
    grid.push(col);
  }
  return grid;
}

// The winning lines of a grid for a total bet (split equally over the lines).
function slEvaluate(grid: string[][], bet: number): { wins: { line: number; symbol: string; count: number; pay: number }[]; win: number } {
  var lineBet = bet / SL_LINES.length;
  var wins: { line: number; symbol: string; count: number; pay: number }[] = [];
  var win = 0;
  for (var l = 0; l < SL_LINES.length; l++) {
    var rows = SL_LINES[l];
    var first = grid[0][rows[0]];
    var count = 1;
    while (count < SL_REELS && grid[count][rows[count]] === first) count++;
    if (count < 2) continue;
    var sym: { id: string; w: number; pay: number[] } | null = null;
    for (var i = 0; i < SL_SYMBOLS.length; i++) if (SL_SYMBOLS[i].id === first) sym = SL_SYMBOLS[i];
    if (!sym) continue;
    var pay = Math.floor(sym.pay[count - 2] * lineBet);
    if (pay <= 0) continue;
    wins.push({ line: l, symbol: first, count: count, pay: pay });
    win += pay;
  }
  return { wins: wins, win: win };
}

function slToday(): string {
  // Baghdad day (UTC+3)
  return new Date(Date.now() + 3 * 3600 * 1000).toISOString().substr(0, 10);
}

function slWallet(nk: nkruntime.Nakama, userId: string): { value: { [k: string]: any }; version: string } {
  var objs = nk.storageRead([{ collection: SL_COLLECTION, key: 'wallet', userId: userId }]);
  if (objs.length) return { value: objs[0].value, version: objs[0].version };
  return { value: { points: SL_START, day: slToday(), spins: 0, best: 0 }, version: '*' };
}

function slSave(nk: nkruntime.Nakama, userId: string, w: { value: { [k: string]: any }; version: string }): void {
  // the player can read their fun points, only the server writes them
  nk.storageWrite([{ collection: SL_COLLECTION, key: 'wallet', userId: userId, value: w.value, version: w.version, permissionRead: 1, permissionWrite: 0 }]);
}

// the free daily top-up back to SL_START
function slTopUp(w: { value: { [k: string]: any }; version: string }): boolean {
  var today = slToday();
  if (w.value.day === today) return false;
  w.value.day = today;
  if ((w.value.points || 0) < SL_START) {
    w.value.points = SL_START;
    return true;
  }
  return false;
}

function slInfo(w: { value: { [k: string]: any } }, toppedUp: boolean): { [k: string]: any } {
  var table: { [k: string]: number[] } = {};
  for (var i = 0; i < SL_SYMBOLS.length; i++) table[SL_SYMBOLS[i].id] = SL_SYMBOLS[i].pay;
  return { points: w.value.points, bets: SL_BETS, lines: SL_LINES, paytable: table, start: SL_START, toppedUp: toppedUp, best: w.value.best || 0 };
}

function rpcSlotsState(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var w = slWallet(nk, userId);
  var topped = slTopUp(w) || w.version === '*';
  if (topped) slSave(nk, userId, w);
  return JSON.stringify(slInfo(w, topped && w.value.points === SL_START));
}

function rpcSlotsSpin(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var bet = Number(rxParse(payload).bet);
  if (rxIndexOf(SL_BETS, bet) === -1) throw rxError(ERR.INVALID, 'bad bet');
  for (var attempt = 0; attempt < 3; attempt++) {
    var w = slWallet(nk, userId);
    slTopUp(w);
    if ((w.value.points || 0) < bet) throw rxError(ERR.FAILED_PRECONDITION, 'not enough fun points');
    var grid = slDraw(function (max: number) {
      return rxRandomInt(nk, 0, max - 1);
    });
    var res = slEvaluate(grid, bet);
    w.value.points = w.value.points - bet + res.win;
    w.value.spins = (w.value.spins || 0) + 1;
    if (res.win > (w.value.best || 0)) w.value.best = res.win;
    try {
      slSave(nk, userId, w);
    } catch (e) {
      continue; // another spin saved at the same moment: draw again on the fresh wallet
    }
    return JSON.stringify({ grid: grid, wins: res.wins, win: res.win, bet: bet, points: w.value.points, best: w.value.best });
  }
  throw rxError(ERR.FAILED_PRECONDITION, 'busy, try again');
}
