// Accounts, profile, daily reward, wallet history and leaderboards.

function rxAfterAuthDevice(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, data: nkruntime.Session, request: any): void {
  rxWelcome(ctx, logger, nk, data);
}

function rxAfterAuthCustom(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, data: nkruntime.Session, request: any): void {
  rxWelcome(ctx, logger, nk, data);
}

function rxAfterAuthEmail(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, data: nkruntime.Session, request: any): void {
  rxWelcome(ctx, logger, nk, data);
}

// The app may never write or delete storage directly: ratings, trust, rewards and challenges
// are written by the server only. (Without this, a client could create a record before the
// server does, e.g. a fake rating before its first game.)
function rxBlockClientStorageWrite(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, data: nkruntime.WriteStorageObjectsRequest): nkruntime.WriteStorageObjectsRequest | void {
  logger.warn('blocked client storage write from %s', ctx.userId || '?');
  throw rxError(ERR.PERMISSION, 'storage is server-only');
}

function rxBlockClientStorageDelete(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, data: nkruntime.DeleteStorageObjectsRequest): nkruntime.DeleteStorageObjectsRequest | void {
  throw rxError(ERR.PERMISSION, 'storage is server-only');
}

// New accounts get starter coins and a trust score, once.
function rxWelcome(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, data: nkruntime.Session): void {
  if (!data.created || !ctx.userId) return;
  try {
    nk.storageWrite([
      { collection: 'profile', key: 'main', userId: ctx.userId, value: { trust: RX.TRUST_START }, version: '*', permissionRead: 2, permissionWrite: 0 },
    ]);
    rxCredit(nk, ctx.userId, RX.WELCOME_COINS, { reason: 'welcome' });
  } catch (e) {
    logger.warn('welcome skipped for %s: %s', ctx.userId, String(e));
  }
}

function rpcProfileGet(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var target = String(req.userId || userId);
  var acc = nk.accountGetId(target);
  var reads: nkruntime.StorageReadRequest[] = [];
  for (var g in RX_GAMES) reads.push({ collection: 'ratings', key: g, userId: target });
  var objs = nk.storageRead(reads);
  var ratings: { [g: string]: any } = {};
  for (var game in RX_GAMES) ratings[game] = { rating: RX.RATING_START, games: 0, wins: 0, losses: 0, tier: eloTier(RX.RATING_START) };
  for (var i = 0; i < objs.length; i++) {
    var v = objs[i].value as RatingRecord;
    ratings[objs[i].key] = { rating: v.rating, games: v.games, wins: v.wins, losses: v.losses, tier: eloTier(v.rating) };
  }
  var out: { [k: string]: any } = {
    userId: target,
    username: acc.user.username,
    createdAt: acc.user.createTime,
    trust: rxTrust(nk, target).trust,
    ratings: ratings,
    isReferee: target === userId && rxIsAdmin(ctx, userId),
    isTreasurer: target === userId && rxIsTreasurer(ctx, userId),
  };
  if (target === userId) {
    out.coins = rxBalance(nk, userId);
    out.daily = rxDailyStatus(nk, userId);
  }
  return JSON.stringify(out);
}

function rpcProfileUpdate(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var name = String(req.username || '').replace(/^\s+|\s+$/g, '');
  if (!/^[A-Za-z0-9_\.]{3,20}$/.test(name)) throw rxError(ERR.INVALID, 'username must be 3-20 letters, digits, _ or .');
  try {
    nk.accountUpdateId(userId, name, null, null, null, null, null, null);
  } catch (e) {
    throw rxError(ERR.ALREADY_EXISTS, 'username taken');
  }
  return JSON.stringify({ username: name });
}

function rxToday(): string {
  return new Date().toISOString().substr(0, 10);
}

function rxDailyStatus(nk: nkruntime.Nakama, userId: string): { available: boolean; amount: number } {
  var objs = nk.storageRead([{ collection: 'economy', key: 'daily', userId: userId }]);
  var last = objs.length > 0 ? objs[0].value['lastDay'] : '';
  return { available: last !== rxToday(), amount: RX.DAILY_COINS };
}

function rpcDailyClaim(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var objs = nk.storageRead([{ collection: 'economy', key: 'daily', userId: userId }]);
  var version = objs.length > 0 ? objs[0].version : '*';
  var today = rxToday();
  if (objs.length > 0 && objs[0].value['lastDay'] === today) throw rxError(ERR.FAILED_PRECONDITION, 'already claimed today');
  try {
    nk.storageWrite([
      { collection: 'economy', key: 'daily', userId: userId, value: { lastDay: today }, version: version, permissionRead: 1, permissionWrite: 0 },
    ]);
  } catch (e) {
    throw rxError(ERR.FAILED_PRECONDITION, 'already claimed today');
  }
  rxCredit(nk, userId, RX.DAILY_COINS, { reason: 'daily', day: today });
  return JSON.stringify({ claimed: RX.DAILY_COINS, coins: rxBalance(nk, userId) });
}

function rpcWalletLedger(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var res = nk.walletLedgerList(userId, 50, req.cursor ? String(req.cursor) : undefined);
  var items: any[] = [];
  var list = res.items || [];
  for (var i = 0; i < list.length; i++) {
    items.push({
      id: list[i].id,
      amount: list[i].changeset[RX.CURRENCY] || 0,
      reason: list[i].metadata['reason'] || '',
      game: list[i].metadata['game'] || '',
      ref: list[i].metadata['ref'] || '',
      note: list[i].metadata['note'] || '',
      at: list[i].createTime,
    });
  }
  return JSON.stringify({ items: items, cursor: res.cursor || null, coins: rxBalance(nk, userId) });
}

function rpcLeaderboard(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var game = String(req.game || 'ludo');
  if (!RX_GAMES[game]) throw rxError(ERR.INVALID, 'unknown game');
  var res = nk.leaderboardRecordsList(rxLeaderboardId(game), [userId], 50);
  var map = function (r: nkruntime.LeaderboardRecord) {
    return { userId: r.ownerId, username: r.username, rating: r.score, wins: r.subscore, rank: r.rank, tier: eloTier(r.score) };
  };
  var top: any[] = [];
  var recs = res.records || [];
  for (var i = 0; i < recs.length; i++) top.push(map(recs[i]));
  var mine = res.ownerRecords && res.ownerRecords.length > 0 ? map(res.ownerRecords[0]) : null;
  return JSON.stringify({ game: game, top: top, me: mine });
}

function rpcGames(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var games: any[] = [];
  for (var id in RX_GAMES) {
    var g = RX_GAMES[id];
    games.push({ id: id, name: g.name, level: g.level, mode: g.mode, players: g.players });
  }
  return JSON.stringify({ games: games, stakes: RX.ALLOWED_STAKES, rakePercent: RX.RAKE_PERCENT });
}
