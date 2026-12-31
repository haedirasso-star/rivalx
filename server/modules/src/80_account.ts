// Accounts, profile, daily reward, wallet history and leaderboards.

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
function rxWelcome(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, data: nkruntime.Session, verified?: boolean): void {
  if (!data.created || !ctx.userId) return;
  try {
    axSaveAccount(nk, ctx.userId, { emailVerified: verified === true, phone: '' }, '*');
    var email = nk.accountGetId(ctx.userId).email;
    if (email && verified !== true) {
      try {
        axIssueCode(ctx, nk, logger, ctx.userId, email, 'verify');
      } catch (e) {
        logger.warn('verification email for %s: %s', ctx.userId, String(e));
      }
    }
    nk.storageWrite([
      { collection: 'profile', key: 'main', userId: ctx.userId, value: { trust: RX.TRUST_START }, version: '*', permissionRead: 2, permissionWrite: 0 },
    ]);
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
    avatar: acc.user.avatarUrl || '',
  };
  if (target === userId && rxIsGuest(nk, userId)) {
    out.guest = true;
    out.coins = 0;
    return JSON.stringify(out);
  }
  if (target === userId) {
    out.coins = rxBalance(nk, userId);
    var priv = axAccount(nk, userId).value;
    out.email = acc.email;
    out.emailVerified = priv['emailVerified'] === true;
    out.phone = priv['phone'] || '';
    out.walletId = wlEnsureId(nk, userId);
    out.creator = wlIsCreator(nk, userId);
  }
  return JSON.stringify(out);
}

// A player's name: 3 to 20 letters, Arabic (and Kurdish) or English, digits, _ and . A space becomes _,
// which the app shows as a space again. Marks that cannot be seen or only stretch a word are dropped,
// so two names never look the same and differ.
function acName(raw: any): string {
  var name = String(raw || '')
    .replace(/[\u0610-\u061A\u0640\u064B-\u065F\u0670\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x660); })
    .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x6f0); })
    .replace(/^\s+|\s+$/g, '')
    .replace(/\s+/g, '_');
  if (!/^[A-Za-z0-9_.\u0621-\u063A\u0641-\u064A\u067E\u0686\u0695\u0698\u06A4\u06A9\u06AF\u06B5\u06C6\u06CC\u06CE\u06D5]{3,20}$/.test(name)) throw rxError(ERR.INVALID, 'bad_username');
  // nobody passes for the platform
  var plain = name.toLowerCase().replace(/[_.]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
  if (/rivalx|^admin|^support$|^الاداره|^اداره|^الدعم|^دعم|^لاعبالمنصه|^المنصه/.test(plain)) throw rxError(ERR.INVALID, 'bad_username');
  return name;
}
// Taken also when only the letters people mix up differ: أحمد and احمد are one name.
function acNameFree(nk: nkruntime.Nakama, name: string, but: string): void {
  var same = "translate(lower(username), 'أإآىةکی', 'ااايهكي')";
  if (nk.sqlQuery('SELECT 1 FROM users WHERE ' + same + ' = ' + same.replace('username', '$1') + ' AND id::text <> $2 LIMIT 1', [name, but]).length) throw rxError(ERR.ALREADY_EXISTS, 'username taken');
}

function rpcProfileUpdate(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  if (rxIsGuest(nk, userId)) throw rxError(ERR.PERMISSION, 'verify your email first');
  var req = rxParse(payload);
  var out: { [k: string]: any } = {};
  if (req.username !== undefined) {
    var name = acName(req.username);
    acNameFree(nk, name, userId);
    try {
      nk.accountUpdateId(userId, name, null, null, null, null, null, null);
    } catch (e) {
      throw rxError(ERR.ALREADY_EXISTS, 'username taken');
    }
    out.username = name;
  }
  if (req.avatar !== undefined) {
    var avatar = String(req.avatar || '');
    var allowed = ctLoad(nk).value.avatars || [];
    var known = avatar === '';
    for (var k = 0; k < allowed.length; k++) if (allowed[k].id === avatar) known = true;
    if (!known) throw rxError(ERR.INVALID, 'unknown avatar');
    nk.accountUpdateId(userId, null, null, null, null, null, avatar, null);
    out.avatar = avatar;
  }
  if (req.phone !== undefined) {
    var phone = String(req.phone || '').replace(/[\s-]/g, '');
    if (phone && !/^\+?[0-9]{8,15}$/.test(phone)) throw rxError(ERR.INVALID, 'bad_phone');
    var a = axAccount(nk, userId);
    a.value['phone'] = phone;
    axSaveAccount(nk, userId, a.value, a.version);
    out.phone = phone;
  }
  return JSON.stringify(out);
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
      tx: list[i].metadata['tx'] || '',
      with: (list[i].changeset[RX.CURRENCY] || 0) < 0 ? list[i].metadata['toName'] || '' : list[i].metadata['fromName'] || '',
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
