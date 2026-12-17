// Ratings per game, stored per player and mirrored to a public leaderboard.

interface RatingRecord {
  rating: number;
  games: number;
  wins: number;
  losses: number;
}

function rxLeaderboardId(game: string): string {
  return 'rating_' + game;
}

function rxReadRating(nk: nkruntime.Nakama, userId: string, game: string): { rec: RatingRecord; version: string } {
  var objs = nk.storageRead([{ collection: 'ratings', key: game, userId: userId }]);
  if (objs.length > 0) return { rec: objs[0].value as RatingRecord, version: objs[0].version };
  return { rec: { rating: RX.RATING_START, games: 0, wins: 0, losses: 0 }, version: '*' };
}

function rxRecordResult(nk: nkruntime.Nakama, game: string, winnerId: string, loserId: string): void {
  var w = rxReadRating(nk, winnerId, game);
  var l = rxReadRating(nk, loserId, game);
  var next = eloUpdate(w.rec.rating, w.rec.games, l.rec.rating, l.rec.games, 1);
  var wr: RatingRecord = { rating: next.a, games: w.rec.games + 1, wins: w.rec.wins + 1, losses: w.rec.losses };
  var lr: RatingRecord = { rating: next.b, games: l.rec.games + 1, wins: l.rec.wins, losses: l.rec.losses + 1 };
  // Versions make the write fail if another game changed the rating in between.
  nk.storageWrite([
    { collection: 'ratings', key: game, userId: winnerId, value: wr, version: w.version, permissionRead: 2, permissionWrite: 0 },
    { collection: 'ratings', key: game, userId: loserId, value: lr, version: l.version, permissionRead: 2, permissionWrite: 0 },
  ]);
  var lb = rxLeaderboardId(game);
  nk.leaderboardRecordWrite(lb, winnerId, rxUsername(nk, winnerId), wr.rating, wr.wins, undefined, 'set' as nkruntime.OverrideOperator);
  nk.leaderboardRecordWrite(lb, loserId, rxUsername(nk, loserId), lr.rating, lr.wins, undefined, 'set' as nkruntime.OverrideOperator);
}

function rxEnsureLeaderboards(nk: nkruntime.Nakama, logger: nkruntime.Logger): void {
  for (var game in RX_GAMES) {
    try {
      nk.leaderboardCreate(rxLeaderboardId(game), true, 'descending' as nkruntime.SortOrder, 'set' as nkruntime.Operator, null, { game: game }, true);
    } catch (e) {
      logger.warn('leaderboard %s: %s', game, String(e));
    }
  }
}
