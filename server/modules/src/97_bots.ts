// The platform's own players ("لاعبو المنصة"), so a player who finds nobody still gets a game.
//
// - They play on the server with the same fair dice and the same rules as everyone; their only
//   edge is skill (they look ahead and avoid blunders), never luck.
// - Free games: they fill in when no person is found. Dinar games: only when the player chose to
//   play the platform, and the app shows them as the platform's players.
// - Their dinars come from the reserve (the owner's budget), within limits the owner sets: largest
//   stake, a daily loss cap per player and in total, and a cap on all dinars they may hold. Over a
//   limit they stop by themselves. The owner turns them on/off and can take their dinars back.

var BOT_COLLECTION = 'rx_bots';
var BOT_PREFIX = 'rxbot_';
var BOT_GAMES = ['tawla', 'domino', 'cards51', 'discs3'];
// pure luck: the platform's players never play these for dinars (only free)
var BOT_FREE_ONLY = ['discs3'];

function botMoneyGames(): string[] {
  var out: string[] = [];
  for (var i = 0; i < BOT_GAMES.length; i++) if (rxIndexOf(BOT_FREE_ONLY, BOT_GAMES[i]) === -1) out.push(BOT_GAMES[i]);
  return out;
}
var BOT_WAIT_MS = 15000; // how long a player waits for a person before a bot may come

var BOT_NAMES = [
  'حيدر_البصري', 'علي_الكربلائي', 'مصطفى_بغداد', 'أبو_زينب', 'سجاد_النجفي', 'حسين_الحلي', 'محمد_الموصلي', 'كرار_الكوت',
  'أحمد_العمارة', 'ياسر_الديواني', 'عباس_السماوة', 'منتظر_الناصرية', 'زيد_الرمادي', 'عمر_الأعظمية', 'أبو_مهدي', 'رضا_الكاظمية',
  'جعفر_بابل', 'سيف_الزبير', 'حمزة_كركوك', 'باقر_الشعلة', 'أنس_الفلوجة', 'هادي_المنصور', 'نور_الكرادة', 'أبو_علي_77',
  'تقي_الحرية', 'مرتضى_الشعب', 'علاوي_الجادرية', 'سلام_أبو_الخصيب', 'ليث_ديالى', 'قاسم_واسط', 'فراس_تكريت', 'وسام_زاخو',
];

interface BotConfig {
  enabled: boolean; // master switch
  free: boolean; // free games
  money: boolean; // dinar games (labelled)
  maxStake: number;
  dailyLossPerBot: number;
  dailyLossTotal: number;
  liquidity: number; // most dinars all bots may hold together
  level: number; // 1..3
  count: number; // how many bot accounts exist
}

function botDefaults(): BotConfig {
  return { enabled: true, free: true, money: false, maxStake: 5000, dailyLossPerBot: 50000, dailyLossTotal: 300000, liquidity: 500000, level: 3, count: 12 };
}

function botConfig(nk: nkruntime.Nakama): BotConfig {
  var objs = nk.storageRead([{ collection: BOT_COLLECTION, key: 'config', userId: RX.SYSTEM_USER }]);
  var d = botDefaults();
  if (!objs.length) return d;
  var v = objs[0].value || {};
  for (var k in d) if (v[k] !== undefined) (d as any)[k] = v[k];
  return d;
}

// How well a platform player thinks in this game. In free games the top level plays with everything it
// learned (97_brain_*). Where a person's dinars are on the table it stays at the level of a good
// player: the platform must not sit a machine nobody can beat across from paying people.
function botLevel(nk: nkruntime.Nakama, stake: number): number {
  var level = botConfig(nk).level;
  return stake === 0 && level >= 3 ? 4 : Math.min(3, level);
}

function botList(nk: nkruntime.Nakama): { id: string; name: string }[] {
  var objs = nk.storageRead([{ collection: BOT_COLLECTION, key: 'list', userId: RX.SYSTEM_USER }]);
  return objs.length ? ((objs[0].value['bots'] as any[]) || []) : [];
}

function botIsBot(nk: nkruntime.Nakama, userId: string): boolean {
  var cached = String(nk.localcacheGet('rx_bot_ids', '') || '');
  if (!cached) {
    var ids: string[] = [];
    var l = botList(nk);
    for (var i = 0; i < l.length; i++) ids.push(l[i].id);
    cached = '|' + ids.join('|') + '|';
    nk.localcachePut('rx_bot_ids', cached, 300);
  }
  return cached.indexOf('|' + userId + '|') !== -1;
}

// Makes sure the bot accounts exist (verified, with an Iraqi name).
function botEnsure(nk: nkruntime.Nakama, logger: nkruntime.Logger, count: number): { id: string; name: string }[] {
  var list = botList(nk);
  var n = Math.max(1, Math.min(BOT_NAMES.length, count));
  for (var i = list.length; i < n; i++) {
    var name = BOT_NAMES[i];
    var auth = nk.authenticateCustom(BOT_PREFIX + i + '_' + nk.uuidv4().substr(0, 8), name, true);
    var acc = axAccount(nk, auth.userId);
    acc.value['emailVerified'] = true;
    acc.value['bot'] = true;
    axSaveAccount(nk, auth.userId, acc.value, acc.version);
    list.push({ id: auth.userId, name: auth.username || name });
  }
  nk.storageWrite([{ collection: BOT_COLLECTION, key: 'list', userId: RX.SYSTEM_USER, value: { bots: list }, permissionRead: 0, permissionWrite: 0 }]);
  nk.localcachePut('rx_bot_ids', '', 1);
  logger.info('bots ready: %d', list.length);
  return list;
}

function botDay(): string {
  return new Date(Date.now() + 3 * 3600 * 1000).toISOString().substr(0, 10); // Baghdad day
}

function botStats(nk: nkruntime.Nakama): { value: { [k: string]: any }; version: string } {
  var objs = nk.storageRead([{ collection: BOT_COLLECTION, key: 'day_' + botDay(), userId: RX.SYSTEM_USER }]);
  if (!objs.length) return { value: { won: 0, lost: 0, games: 0, per: {}, busy: {} }, version: '*' };
  var v = objs[0].value;
  if (!v['per']) v['per'] = {};
  if (!v['busy']) v['busy'] = {};
  return { value: v, version: objs[0].version };
}

function botStatsChange(nk: nkruntime.Nakama, fn: (v: { [k: string]: any }) => void): void {
  for (var a = 0; a < 4; a++) {
    var s = botStats(nk);
    fn(s.value);
    try {
      nk.storageWrite([{ collection: BOT_COLLECTION, key: 'day_' + botDay(), userId: RX.SYSTEM_USER, value: s.value, version: s.version, permissionRead: 0, permissionWrite: 0 }]);
      return;
    } catch (e) {}
  }
}

// After a challenge is settled: count the bots' wins and losses, free them.
function botAfterSettle(nk: nkruntime.Nakama, logger: nkruntime.Logger, ch: Challenge, winnerId: string): void {
  var seats = [ch.creatorId, ch.opponentId];
  var any = false;
  for (var i = 0; i < seats.length; i++) if (seats[i] && botIsBot(nk, seats[i])) any = true;
  if (!any) return;
  try {
    botStatsChange(nk, function (v) {
      for (var j = 0; j < seats.length; j++) {
        var b = seats[j];
        if (!b || !botIsBot(nk, b)) continue;
        delete v['busy'][b];
        var p = v['per'][b] || { won: 0, lost: 0, games: 0 };
        p.games++;
        v['games']++;
        if (winnerId && ch.stake > 0) {
          if (winnerId === b) {
            var gain = rxPrize(ch.stake, 2) - ch.stake;
            p.won += gain;
            v['won'] += gain;
          } else {
            p.lost += ch.stake;
            v['lost'] += ch.stake;
          }
        }
        v['per'][b] = p;
      }
    });
  } catch (e) {
    logger.error('bot stats: %s', String(e));
  }
}

// ── playing ──────────────────────────────────────────────────────────────────────────────

function botFlags(nk: nkruntime.Nakama, players: string[]): boolean[] {
  var out: boolean[] = [];
  for (var i = 0; i < players.length; i++) out.push(botIsBot(nk, players[i]));
  return out;
}

// Bots are "in the room" from the start; the game begins when the person joins.
function botPreJoin(state: { players: string[]; joined: { [k: string]: boolean }; bots?: boolean[] }): void {
  if (!state.bots) return;
  for (var i = 0; i < state.players.length; i++) if (state.bots[i]) state.joined[state.players[i]] = true;
}

// Is it time for the bot in this seat to act? A short, human-looking pause before each action.
function botDue(nk: nkruntime.Nakama, state: { bots?: boolean[]; botAt?: number }, seat: number, now: number, kind: string): boolean {
  if (!state.bots || !state.bots[seat]) {
    state.botAt = 0;
    return false;
  }
  if (!state.botAt) {
    var lo = 600, hi = 1500;
    if (kind === 'think') {
      lo = 1300;
      hi = 3800;
    } else if (kind === 'roll') {
      lo = 700;
      hi = 1900;
    } else if (kind === 'done') {
      lo = 350;
      hi = 900;
    }
    // rxRandomInt draws from one random byte (ranges up to 256): scale a 0..200 draw
    state.botAt = now + lo + Math.round(((hi - lo) * rxRandomInt(nk, 0, 200)) / 200);
    return false;
  }
  if (now < state.botAt) return false;
  state.botAt = 0;
  return true;
}

// A person never joined a game with a bot: nobody wins, both are refunded.
function botOnlyPresent(state: { bots?: boolean[]; players: string[] }, present: string[]): boolean {
  if (!state.bots || present.length !== 1) return false;
  var s = rxIndexOf(state.players, present[0]);
  return s !== -1 && !!state.bots[s];
}

// Tawla: looks at every way to play the whole roll and keeps the best position; then plays it
// one checker at a time.
function twBotEval(st: TawlaState, p: number): number {
  var o = 1 - p;
  var score = (twPips(st, o) - twPips(st, p)) * 1.0;
  score += st.off[p] * 6 - st.off[o] * 6;
  score += st.bar[o] * 22 - st.bar[p] * 22;
  var run = 0;
  for (var r = 1; r <= 24; r++) {
    var own = twOwn(st, p, r);
    if (own >= 2) {
      score += r <= 6 ? 9 : r <= 9 ? 5 : 2.5;
      run++;
      if (run >= 3) score += run * 2.5; // a prime blocks the other side
    } else run = 0;
    if (own === 1) {
      // a blot: how many of the other side's checkers can reach it (they move up from my 1 to 24)
      var shooters = st.bar[o] > 0 && r <= 12 ? 2 : 0;
      for (var q = 1; q < r; q++) if (r - q <= 12 && twOpp(st, p, q) > 0) shooters += r - q <= 6 ? 2 : 1;
      if (shooters > 0) score -= (7 + (25 - r) * 0.45) * Math.min(1, shooters / 4) + 3;
    }
  }
  // far behind in the race: keep anchors back; far ahead: run
  return score;
}

function twBotPlan(st: TawlaState, p: number, level: number, rand: (n: number) => number): TawlaMove[] {
  var best: TawlaMove[] = [];
  var bestScore = -1e9;
  var scores: { seq: TawlaMove[]; s: number }[] = [];
  var seen: { [k: string]: boolean } = {};
  var budget = 4000;
  function walk(s: TawlaState, seq: TawlaMove[]): void {
    if (budget-- <= 0) return;
    var legal = s.phase === 'move' && s.turn === p ? twLegal(s, p) : [];
    if (!legal.length || s.off[p] === 15) {
      var key = twKey(s);
      if (seen[key]) return;
      seen[key] = true;
      var sc = level >= 4 ? tbValue(s, p) : twBotEval(s, p);
      scores.push({ seq: seq.slice(), s: sc });
      if (sc > bestScore) {
        bestScore = sc;
        best = seq.slice();
      }
      return;
    }
    for (var i = 0; i < legal.length; i++) {
      var n = twClone(s);
      twApply(n, p, legal[i]);
      if (n.off[p] === 15) n.phase = 'game_over';
      seq.push(legal[i]);
      walk(n, seq);
      seq.pop();
    }
  }
  var start = twClone(st);
  walk(start, []);
  // a person sometimes picks the second-best play
  var slip = level >= 4 ? 0 : level === 3 ? 6 : level === 2 ? 15 : 30;
  if (scores.length > 1 && rand(100) < slip) {
    scores.sort(function (a, b) {
      return b.s - a.s;
    });
    return scores[1].seq;
  }
  return best;
}

// One action for a tawla bot. Returns true when it did something.
function twBotAct(st: TawlaState, p: number, plan: { moves: TawlaMove[] }, level: number, rand: (n: number) => number): boolean {
  if (st.turn !== p) return false;
  if (st.phase === 'roll') {
    plan.moves = [];
    return !twRoll(st, p, rand);
  }
  if (st.phase === 'confirm') return !twDone(st, p);
  if (st.phase !== 'move') return false;
  if (!plan.moves.length) plan.moves = twBotPlan(st, p, level, rand);
  var m = plan.moves.shift();
  if (m && !twMove(st, p, m.from, m.to)) return true;
  // the plan no longer fits (should not happen): fall back to a sensible move
  plan.moves = [];
  return !twAutoStep(st, p, rand);
}

// Domino: plays the tile that keeps the most options and sheds the most pips; draws or passes
// by the rules.
function domBotAct(st: DominoState, seat: number, level: number, rand: (n: number) => number, mem?: DomMemory): boolean {
  var legal = domLegal(st, seat);
  if (!legal.length) {
    if (domCanDraw(st, seat)) return !domDraw(st, seat);
    if (domCanPass(st, seat)) return !domPass(st, seat);
    return false;
  }
  if (level >= 4) {
    var mv = dbPick(st, seat, mem || null, 150, rand);
    if (!domPlay(st, seat, mv.a, mv.b, mv.side)) return true;
  }
  var hand = st.hands[seat];
  var other = st.hands[1 - seat].length;
  var scored: { m: DominoMove; s: number }[] = [];
  for (var i = 0; i < legal.length; i++) {
    var m = legal[i];
    var ends = domEnds(st);
    var newEnd = m.side === 'C' ? -1 : (m.side === 'L' ? ends[0] : ends[1]) === m.a ? m.b : m.a;
    var keepEnds = m.side === 'C' ? [m.a, m.b] : m.side === 'L' ? [newEnd, ends[1]] : [ends[0], newEnd];
    var options = 0;
    var counts: { [k: number]: number } = {};
    for (var h = 0; h < hand.length; h++) {
      var t = hand[h];
      if ((t[0] === m.a && t[1] === m.b) || (t[0] === m.b && t[1] === m.a)) continue;
      counts[t[0]] = (counts[t[0]] || 0) + 1;
      if (t[1] !== t[0]) counts[t[1]] = (counts[t[1]] || 0) + 1;
      if (t[0] === keepEnds[0] || t[1] === keepEnds[0] || t[0] === keepEnds[1] || t[1] === keepEnds[1]) options++;
    }
    var s = (m.a + m.b) * (other <= 2 ? 2 : 1) + options * 4 + (m.a === m.b ? 6 : 0);
    // keep ends on numbers I hold a lot of
    s += ((counts[keepEnds[0]] || 0) + (counts[keepEnds[1]] || 0)) * 2;
    scored.push({ m: m, s: s });
  }
  scored.sort(function (a, b) {
    return b.s - a.s;
  });
  var slip = level >= 3 ? 5 : level === 2 ? 15 : 30;
  var pick = scored.length > 1 && rand(100) < slip ? scored[1].m : scored[0].m;
  return !domPlay(st, seat, pick.a, pick.b, pick.side);
}

// ── finding a game with a bot ────────────────────────────────────────────────────────────

function botPick(nk: nkruntime.Nakama, logger: nkruntime.Logger, cfg: BotConfig, stake: number, notIds: string[]): string {
  var list = botList(nk);
  if (list.length < cfg.count) list = botEnsure(nk, logger, cfg.count);
  var stats = botStats(nk).value;
  var now = Date.now();
  var free: string[] = [];
  for (var i = 0; i < list.length; i++) {
    var id = list[i].id;
    if (rxIndexOf(notIds, id) !== -1) continue;
    if (stats['busy'][id] && stats['busy'][id] > now) continue;
    var per = stats['per'][id] || { lost: 0, won: 0 };
    if (stake > 0 && per.lost - per.won >= cfg.dailyLossPerBot) continue;
    free.push(id);
  }
  if (!free.length) return '';
  return free[rxRandomInt(nk, 0, free.length - 1)];
}

// Gives a bot enough dinars for a stake, from the reserve, within the owner's cap.
function botFund(nk: nkruntime.Nakama, cfg: BotConfig, botId: string, stake: number): void {
  if (stake <= 0) return;
  var have = rxBalance(nk, botId);
  if (have >= stake) return;
  var list = botList(nk);
  var ids: string[] = [];
  for (var i = 0; i < list.length; i++) ids.push(list[i].id);
  var held = 0;
  var accs = nk.accountsGetId(ids);
  for (var a = 0; a < accs.length; a++) {
    var w: any = accs[a].wallet || {};
    held += typeof w[RX.CURRENCY] === 'number' ? w[RX.CURRENCY] : 0;
  }
  var need = stake - have;
  if (held + need > cfg.liquidity) throw rxError(ERR.FAILED_PRECONDITION, 'bot_no_liquidity');
  try {
    bankMove(nk, [{ from: BANK_RESERVE, to: botId, amount: need }], { reason: 'bot_float', bot: botId }, { botFloat: need });
  } catch (e) {
    throw rxError(ERR.FAILED_PRECONDITION, 'bot_no_liquidity');
  }
}

// The waiting player asks for a platform player: free games after waiting a little, dinar games
// only when they chose it (platform: true). The bot accepts the player's open challenge.
function rpcQuickBot(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload || '{}');
  var loaded = chLoad(nk, String(req.id || ''));
  var ch = loaded.ch;
  if (ch.creatorId !== userId) throw rxError(ERR.PERMISSION, 'not your challenge');
  if (ch.status !== 'open') throw rxError(ERR.FAILED_PRECONDITION, 'challenge is no longer open');
  if (ch.inviteId) throw rxError(ERR.FAILED_PRECONDITION, 'this match is for a friend');
  if (rxIndexOf(BOT_GAMES, ch.game) === -1) throw rxError(ERR.FAILED_PRECONDITION, 'bot_game');
  var cfg = botConfig(nk);
  if (!cfg.enabled) throw rxError(ERR.FAILED_PRECONDITION, 'bot_off');
  if (ch.stake === 0 && !cfg.free) throw rxError(ERR.FAILED_PRECONDITION, 'bot_off');
  if (ch.stake > 0) {
    if (rxIndexOf(BOT_FREE_ONLY, ch.game) !== -1) throw rxError(ERR.FAILED_PRECONDITION, 'bot_game');
    if (!cfg.money) throw rxError(ERR.FAILED_PRECONDITION, 'bot_off');
    if (req.platform !== true) throw rxError(ERR.FAILED_PRECONDITION, 'bot_choose');
    if (ch.stake > cfg.maxStake) throw rxError(ERR.FAILED_PRECONDITION, 'bot_max:' + cfg.maxStake);
    var day = botStats(nk).value;
    if (day['lost'] - day['won'] >= cfg.dailyLossTotal) throw rxError(ERR.FAILED_PRECONDITION, 'bot_rest');
  } else if (Date.now() - ch.createdAt < BOT_WAIT_MS) {
    throw rxError(ERR.FAILED_PRECONDITION, 'bot_wait');
  }
  var botId = botPick(nk, logger, cfg, ch.stake, [userId]);
  if (!botId) throw rxError(ERR.FAILED_PRECONDITION, 'bot_rest');
  botFund(nk, cfg, botId, ch.stake);
  var name = rxUsername(nk, botId);
  botStatsChange(nk, function (v) {
    v['busy'][botId] = Date.now() + 90 * 60 * 1000;
  });
  var botCtx: any = {};
  for (var k in ctx) botCtx[k] = (ctx as any)[k];
  botCtx.userId = botId;
  botCtx.username = name;
  var view;
  try {
    view = JSON.parse(rpcChallengeAccept(botCtx as nkruntime.Context, logger, nk, JSON.stringify({ id: ch.id })));
  } catch (e) {
    botStatsChange(nk, function (v) {
      delete v['busy'][botId];
    });
    throw e;
  }
  logger.info('bot %s took challenge %s (%s, stake %d)', name, ch.id, ch.game, ch.stake);
  return JSON.stringify({ matched: true, challenge: view, platform: ch.stake > 0 });
}

// What the app shows on the "find a rival" screen: may a platform player come, and for how much.
function rpcBotOffer(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireUser(ctx);
  var cfg = botConfig(nk);
  return JSON.stringify({ free: cfg.enabled && cfg.free, money: cfg.enabled && cfg.money, maxStake: cfg.maxStake, waitMs: BOT_WAIT_MS, games: BOT_GAMES, moneyGames: botMoneyGames() });
}

// Owner: settings, the bots and today's results; take their dinars back to the reserve.
function rpcAdminBots(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'owner');
  var req = rxParse(payload || '{}');
  var cfg = botConfig(nk);
  if (req.set && typeof req.set === 'object') {
    var s = req.set;
    var num = function (v: any, lo: number, hi: number, d: number) {
      var n = Math.floor(Number(v));
      return n >= lo && n <= hi ? n : d;
    };
    if (s.enabled !== undefined) cfg.enabled = s.enabled === true;
    if (s.free !== undefined) cfg.free = s.free === true;
    if (s.money !== undefined) cfg.money = s.money === true;
    cfg.maxStake = num(s.maxStake, 0, RX.STAKE_MAX, cfg.maxStake);
    cfg.dailyLossPerBot = num(s.dailyLossPerBot, 0, 1e9, cfg.dailyLossPerBot);
    cfg.dailyLossTotal = num(s.dailyLossTotal, 0, 1e10, cfg.dailyLossTotal);
    cfg.liquidity = num(s.liquidity, 0, 1e10, cfg.liquidity);
    cfg.level = num(s.level, 1, 3, cfg.level);
    cfg.count = num(s.count, 1, BOT_NAMES.length, cfg.count);
    nk.storageWrite([{ collection: BOT_COLLECTION, key: 'config', userId: RX.SYSTEM_USER, value: cfg, permissionRead: 0, permissionWrite: 0 }]);
    logger.info('bot settings changed by %s: %s', ctx.userId || '', JSON.stringify(cfg));
  }
  var list = botList(nk);
  if (list.length < cfg.count) list = botEnsure(nk, logger, cfg.count);
  if (req.reclaim === true) {
    for (var r = 0; r < list.length; r++) {
      var bal = rxBalance(nk, list[r].id);
      var busy = botStats(nk).value['busy'][list[r].id];
      if (bal > 0 && !(busy && busy > Date.now())) {
        bankMove(nk, [{ from: list[r].id, to: BANK_RESERVE, amount: bal }], { reason: 'bot_return', bot: list[r].id }, { botReturned: bal }); // counters only grow (a bot that won returns more than it got)
      }
    }
  }
  var stats = botStats(nk).value;
  var ids: string[] = [];
  for (var i = 0; i < list.length; i++) ids.push(list[i].id);
  var accs = ids.length ? nk.accountsGetId(ids) : [];
  var bots: { [k: string]: any }[] = [];
  var held = 0;
  for (var b = 0; b < list.length; b++) {
    var coins = 0;
    for (var a = 0; a < accs.length; a++) {
      if (accs[a].user.userId === list[b].id) {
        var w: any = accs[a].wallet || {};
        coins = typeof w[RX.CURRENCY] === 'number' ? w[RX.CURRENCY] : 0;
      }
    }
    held += coins;
    var per = stats['per'][list[b].id] || { won: 0, lost: 0, games: 0 };
    var bz = stats['busy'][list[b].id];
    bots.push({ id: list[b].id, name: list[b].name, coins: coins, today: per, playing: !!(bz && bz > Date.now()) });
  }
  return JSON.stringify({ config: cfg, bots: bots, held: held, today: { won: stats['won'], lost: stats['lost'], games: stats['games'] }, day: botDay() });
}
