// RPCs for external-game challenges. Challenges are owned by the system user and are not
// readable by clients directly, so room passwords and reports stay private.

var CH_COLLECTION = 'challenges';

function chLoad(nk: nkruntime.Nakama, id: string): { ch: Challenge; version: string } {
  var objs = nk.storageRead([{ collection: CH_COLLECTION, key: id, userId: RX.SYSTEM_USER }]);
  if (objs.length === 0) throw rxError(ERR.NOT_FOUND, 'challenge not found');
  return { ch: objs[0].value as Challenge, version: objs[0].version };
}

// Optimistic write: fails if someone else changed the challenge since we read it.
function chSave(nk: nkruntime.Nakama, ch: Challenge, version: string): void {
  try {
    nk.storageWrite([
      { collection: CH_COLLECTION, key: ch.id, userId: RX.SYSTEM_USER, value: ch, version: version, permissionRead: 0, permissionWrite: 0 },
    ]);
  } catch (e) {
    throw rxError(ERR.ABORTED, 'challenge changed, try again');
  }
}

// The challenge as a storage write, to be saved in the same transaction as the money it moves.
function chWrite(ch: Challenge, version: string): nkruntime.StorageWriteRequest {
  return { collection: CH_COLLECTION, key: ch.id, userId: RX.SYSTEM_USER, value: ch, version: version, permissionRead: 0, permissionWrite: 0 };
}

// Saves the challenge and moves the money in one transaction. If someone else changed the
// challenge first, nothing happens at all.
function chSettleAtomic(nk: nkruntime.Nakama, logger: nkruntime.Logger, ch: Challenge, version: string, winnerId: string, refundReason: string): void {
  try {
    if (winnerId) rxSettle(nk, logger, 'ch:' + ch.id, ch.game, ch.stake, [ch.creatorId, ch.opponentId], winnerId, [chWrite(ch, version)]);
    else rxRefundAll(nk, 'ch:' + ch.id, ch.stake, [ch.creatorId, ch.opponentId], refundReason, [chWrite(ch, version)]);
    // a played match counts toward each player's play-through; the platform's players are freed
    if (winnerId) ptPlayed(nk, logger, [ch.creatorId, ch.opponentId], ch.stake);
    botAfterSettle(nk, logger, ch, winnerId);
  } catch (e) {
    var cur = nk.storageRead([{ collection: CH_COLLECTION, key: ch.id, userId: RX.SYSTEM_USER }]);
    if (cur.length && cur[0].version !== version) throw rxError(ERR.ABORTED, 'challenge changed, try again');
    throw e;
  }
  rsGame(nk, ch, winnerId);
}

// Apply any decision that is due (agreement, timeout). Saves first, then moves coins,
// so a challenge can never be paid twice.
function chApply(nk: nkruntime.Nakama, logger: nkruntime.Logger, ch: Challenge, version: string): Challenge {
  var d = challengeEvaluate(ch, Date.now());
  if (d.action === 'none' && chOrphan(nk, ch)) d = { action: 'void', winnerId: '', by: 'server:match_lost' };
  if (d.action === 'none') return ch;
  if (d.action === 'dispute') {
    ch.status = 'disputed';
    chSave(nk, ch, version);
    return ch;
  }
  if (d.action === 'resolve') {
    ch.status = 'resolved';
    ch.winnerId = d.winnerId;
    ch.resolvedBy = d.by;
    ch.resolvedAt = Date.now();
    chSettleAtomic(nk, logger, ch, version, ch.winnerId, '');
    return ch;
  }
  if (d.action === 'void') {
    ch.status = 'void';
    ch.resolvedBy = d.by;
    ch.resolvedAt = Date.now();
    chSettleAtomic(nk, logger, ch, version, '', 'refund_void');
  }
  return ch;
}

// What a given user may see of a challenge.
function chView(ch: Challenge, viewerId: string, admin: boolean): { [k: string]: any } {
  var isPlayer = viewerId === ch.creatorId || viewerId === ch.opponentId;
  var reported: { [k: string]: boolean } = {};
  reported[ch.creatorId] = !!ch.reports[ch.creatorId];
  if (ch.opponentId) reported[ch.opponentId] = !!ch.reports[ch.opponentId];
  var showReports = admin || ch.status === 'disputed' || ch.status === 'resolved';
  return {
    id: ch.id,
    game: ch.game,
    mode: ch.mode || '',
    stake: ch.stake,
    prize: rxPrize(ch.stake, 2),
    status: ch.status,
    creator: { userId: ch.creatorId, username: ch.creatorName },
    opponent: ch.opponentId ? { userId: ch.opponentId, username: ch.opponentName } : null,
    invite: ch.inviteId ? { userId: ch.inviteId, username: ch.inviteName || '' } : null,
    room: isPlayer && ch.status === 'live' && !ch.matchId ? { name: ch.roomName, password: ch.roomPassword } : null,
    matchId: isPlayer && ch.status === 'live' && ch.matchId ? ch.matchId : '',
    inApp: !!ch.matchId || rxIndexOf(CT_ENGINES, ch.game) !== -1,
    createdAt: ch.createdAt,
    reportDeadline: ch.reportDeadline,
    reported: reported,
    myReport: ch.reports[viewerId] || null,
    reports: showReports && (isPlayer || admin) ? ch.reports : null,
    winnerId: ch.winnerId || null,
    resolvedBy: ch.resolvedBy || null,
    isMine: isPlayer,
  };
}

function rxTrust(nk: nkruntime.Nakama, userId: string): { trust: number; version: string } {
  var objs = nk.storageRead([{ collection: 'profile', key: 'main', userId: userId }]);
  if (objs.length === 0) return { trust: RX.TRUST_START, version: '*' };
  var t = objs[0].value['trust'];
  return { trust: typeof t === 'number' ? t : RX.TRUST_START, version: objs[0].version };
}

function rxAdjustTrust(nk: nkruntime.Nakama, userId: string, delta: number): void {
  for (var attempt = 0; attempt < 3; attempt++) {
    var cur = rxTrust(nk, userId);
    var next = Math.max(0, Math.min(100, cur.trust + delta));
    try {
      nk.storageWrite([
        { collection: 'profile', key: 'main', userId: userId, value: { trust: next }, version: cur.version, permissionRead: 2, permissionWrite: 0 },
      ]);
      return;
    } catch (e) {}
  }
}

function rpcChallengeCreate(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var game = String(req.game || '');
  var stake = parseInt(req.stake, 10);
  rxRequireVerified(nk, userId);
  if (!rxStakeAllowed(stake)) throw rxError(ERR.INVALID, 'stake not allowed');
  var picked = ctCheckChallenge(nk, game, String(req.mode || ''), stake);
  if (rxTrust(nk, userId).trust < RX.TRUST_MIN_FOR_CHALLENGES) throw rxError(ERR.PERMISSION, 'trust score too low');

  var open = 0;
  var mineNow = chFind(nk, "value->>'creatorId' = $1 AND value->>'status' IN ('open', 'live')", [userId], 10);
  for (var i = 0; i < mineNow.length; i++) {
    var c = mineNow[i].ch;
    try {
      c = chApply(nk, logger, c, mineNow[i].version);
    } catch (e) {}
    if (c.status === 'open' || c.status === 'live') open++;
  }
  if (open >= 3) throw rxError(ERR.FAILED_PRECONDITION, 'you already have 3 active challenges');

  // a private match for one player (picked by name or ID): only they see it and can accept
  var inviteId = '';
  var inviteName = '';
  if (req.invite) {
    var who = plFind(nk, String(req.invite));
    if (!who) throw rxError(ERR.NOT_FOUND, 'player not found');
    if (who.userId === userId) throw rxError(ERR.INVALID, 'you cannot challenge yourself');
    inviteId = who.userId;
    inviteName = who.username;
  }

  var id = nk.uuidv4();
  var ch: Challenge = {
    id: id,
    game: game,
    inviteId: inviteId,
    inviteName: inviteName,
    mode: picked.mode ? picked.mode.id : '',
    stake: stake,
    status: 'open',
    creatorId: userId,
    creatorName: ctx.username || rxUsername(nk, userId),
    opponentId: '',
    opponentName: '',
    roomName: '',
    roomPassword: '',
    createdAt: Date.now(),
    acceptedAt: 0,
    reportDeadline: 0,
    reports: {},
    winnerId: '',
    resolvedBy: '',
    resolvedAt: 0,
  };
  // the stake and the new challenge are saved together: no stake without a challenge
  if (rxBalance(nk, userId) < stake) throw rxError(ERR.FAILED_PRECONDITION, 'not enough coins');
  try {
    rxEscrow(nk, userId, stake, { reason: 'escrow', ref: 'ch:' + id, game: game, open: true }, [chWrite(ch, '*')]);
  } catch (e) {
    throw rxError(ERR.FAILED_PRECONDITION, 'not enough coins');
  }
  if (inviteId) {
    try {
      rxNotify(nk, inviteId, 'challenge', { id: id, game: game, stake: stake, from: ch.creatorName, invite: true }, 110, userId, true);
    } catch (e) {}
  } else arAnnounce(nk, logger, userId, { kind: 'game', id: id, from: ch.creatorName, game: game, title: String((picked.game as any).name_ar || (picked.game as any).nameAr || ''), stake: stake });
  // the owner hears that a player wants to play this game for this much (at most one a minute from
  // the same player); a private match and a free one are nobody else's news
  if (!inviteId && stake > 0 && !nk.localcacheGet('al_game_' + userId, 0)) {
    nk.localcachePut('al_game_' + userId, 1, 60);
    var gameAr = String((picked.game as any).name_ar || game);
    alTell(ctx, nk, logger, 'game', 'لاعب يريد يلعب ' + gameAr + ' بمبلغ ' + alMoney(stake), ch.creatorName + ' ينتظر خصماً الآن', stake);
  }
  return JSON.stringify(chView(ch, userId, false));
}

function rpcChallengeList(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var filter = String(req.filter || 'open'); // open | mine
  var game = String(req.game || '');
  var out: any[] = [];
  var objs =
    filter === 'open'
      ? chFind(nk, "value->>'status' = 'open'", [], 100)
      : filter === 'mine'
        ? chFind(nk, "value->>'creatorId' = $1 OR value->>'opponentId' = $1 OR (value->>'inviteId' = $1 AND value->>'status' = 'open')", [userId], 100)
        : chFind(nk, 'true', [], 100);
  for (var i = 0; i < objs.length; i++) {
    var ch = objs[i].ch;
    try {
      ch = chApply(nk, logger, ch, objs[i].version);
    } catch (e) {}
    var mine = ch.creatorId === userId || ch.opponentId === userId || ch.inviteId === userId;
    if (game && ch.game !== game) continue;
    // private matches are shown only to the two players
    if (ch.inviteId && ch.inviteId !== userId && ch.creatorId !== userId) continue;
    if (filter === 'open' && ch.status !== 'open') continue;
    if (filter === 'mine' && !mine) continue;
    out.push(chView(ch, userId, false));
  }
  out.sort(function (a, b) {
    return b.createdAt - a.createdAt;
  });
  return JSON.stringify({ challenges: out });
}

function rpcChallengeGet(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var loaded = chLoad(nk, String(req.id || ''));
  var ch = chApply(nk, logger, loaded.ch, loaded.version);
  if (ch.status === 'open' && ch.creatorId === userId) chSeen(nk, ch.id);
  return JSON.stringify(chView(ch, userId, rxIsAdmin(ctx, nk, userId)));
}

function rpcChallengeAccept(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var loaded = chLoad(nk, String(req.id || ''));
  var ch = loaded.ch;
  if (ch.status !== 'open') throw rxError(ERR.FAILED_PRECONDITION, 'challenge is no longer open');
  if (ch.creatorId === userId) throw rxError(ERR.INVALID, 'you cannot accept your own challenge');
  if (ch.inviteId && ch.inviteId !== userId) throw rxError(ERR.PERMISSION, 'this match is for another player');
  rxRequireVerified(nk, userId);
  if (rxTrust(nk, userId).trust < RX.TRUST_MIN_FOR_CHALLENGES) throw rxError(ERR.PERMISSION, 'trust score too low');

  // no money, no match: checked before the table is opened
  if (rxBalance(nk, userId) < ch.stake) throw rxError(ERR.FAILED_PRECONDITION, 'not enough coins');

  var room = challengeRoomCode(nk);
  ch.status = 'live';
  ch.opponentId = userId;
  ch.opponentName = ctx.username || rxUsername(nk, userId);
  ch.roomName = room.name;
  ch.roomPassword = room.password;
  ch.acceptedAt = Date.now();
  ch.reportDeadline = ch.acceptedAt + RX.REPORT_WINDOW_MS;
  if (rxIndexOf(CT_ENGINES, ch.game) !== -1) {
    // played inside RivalX: the server match decides, nobody reports a result
    ch.matchId = nk.matchCreate(ch.game, {
      challengeId: ch.id,
      players: JSON.stringify([ch.creatorId, userId]),
      stake: String(ch.stake),
      target: String(ctTarget(ch.mode || '')),
      need: String(ctNeed(ch.mode || '')),
      mode: String(ch.mode || ''),
    });
    ch.reportDeadline = ch.acceptedAt + 6 * 3600 * 1000;
  }
  try {
    // the stake and the accepted challenge in one transaction: if two people accept at the
    // same moment, the second one fails and pays nothing
    rxEscrow(nk, userId, ch.stake, { reason: 'escrow', ref: 'ch:' + ch.id, game: ch.game }, [chWrite(ch, loaded.version)]);
  } catch (e) {
    if (rxBalance(nk, userId) < ch.stake) throw rxError(ERR.FAILED_PRECONDITION, 'not enough coins');
    throw rxError(ERR.ABORTED, 'challenge changed, try again');
  }
  if (ch.matchId) {
    // remembered so "play again" can find the challenge after the match is gone
    try {
      nk.storageWrite([{ collection: 'rx_match_ch', key: ch.matchId.substr(0, 120), userId: RX.SYSTEM_USER, value: { id: ch.id }, permissionRead: 0, permissionWrite: 0 }]);
    } catch (e) {}
  }
  try {
    // tell the waiting player their opponent is here
    rxNotify(nk, ch.creatorId, 'opponent_found', { id: ch.id, opponent: ch.opponentName, game: ch.game, stake: ch.stake, matchId: ch.matchId || '' }, 120, null, true);
  } catch (e) {}
  return JSON.stringify(chView(ch, userId, false));
}

// Are two stakes close enough for the server to pair them (at the lower one)?
function chNearStake(a: number, b: number): boolean {
  var tol = Math.max(5, Math.round((Math.max(a, b) * RX.NEAR_STAKE_PERCENT) / 100));
  return Math.abs(a - b) <= tol;
}

// Lowers an open challenge to a stake the creator agreed was close enough; the difference
// goes back to the creator at once. Saved first, so it can only happen once.
function chLowerStake(nk: nkruntime.Nakama, id: string, stake: number): void {
  var loaded = chLoad(nk, id);
  var ch = loaded.ch;
  if (ch.status !== 'open') throw rxError(ERR.FAILED_PRECONDITION, 'challenge is no longer open');
  if (stake >= ch.stake) return;
  var diff = ch.stake - stake;
  ch.stake = stake;
  try {
    rxRelease(nk, ch.creatorId, diff, { reason: 'stake_adjust', ref: 'ch:' + ch.id, game: ch.game }, [chWrite(ch, loaded.version)]);
  } catch (e) {
    throw rxError(ERR.ABORTED, 'challenge changed, try again');
  }
}

// "Start a challenge": joins the oldest waiting player with the same game, match type and
// entry; if nobody waits on that exact entry, a close one (within 25%) at the lower amount;
// otherwise opens a challenge and the player waits to be found.
function rpcChallengeQuick(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var game = String(req.game || '');
  var stake = parseInt(req.stake, 10);
  rxRequireVerified(nk, userId);
  if (!rxStakeAllowed(stake)) throw rxError(ERR.INVALID, 'stake not allowed');
  var picked = ctCheckChallenge(nk, game, String(req.mode || ''), stake);
  var mode = picked.mode ? String(picked.mode.id) : '';
  var exactOnly = req.exact === true;
  var far: Challenge[] = []; // any other dinar amount: real people come first, at the lower amount
  var objs = chFind(nk, "value->>'status' = 'open' AND value->>'game' = $1", [game], 300);
  var exact: Challenge[] = [];
  var near: Challenge[] = [];
  for (var i = 0; i < objs.length; i++) {
    var c = objs[i].ch;
    if (c.status !== 'open' || c.game !== game || (c.mode || '') !== mode) continue;
    if (c.inviteId && c.inviteId !== userId) continue; // private match for someone else
    if (c.creatorId === userId) {
      if (c.stake === stake) return JSON.stringify({ matched: false, challenge: chView(c, userId, false) }); // already searching
      continue;
    }
    if (c.stake !== 0 && c.stake < ctMinStake(picked.game)) continue; // opened before the lowest entry went up
    if (c.stake === stake) exact.push(c);
    else if (stake === 0 || c.stake === 0) continue; // free games never meet dinar games
    else if (!exactOnly && chNearStake(c.stake, stake)) near.push(c);
    else if (!exactOnly) far.push(c);
  }
  // somebody who cannot pay (or may not play) must not touch the others' challenges
  if (rxBalance(nk, userId) < stake) throw rxError(ERR.FAILED_PRECONDITION, 'not enough coins');
  if (rxTrust(nk, userId).trust < RX.TRUST_MIN_FOR_CHALLENGES) throw rxError(ERR.PERMISSION, 'trust score too low');
  far.sort(function (a, b) {
    var d = Math.abs(a.stake - stake) - Math.abs(b.stake - stake);
    return d !== 0 ? d : a.createdAt - b.createdAt;
  });
  exact.sort(function (a, b) {
    return a.createdAt - b.createdAt;
  });
  near.sort(function (a, b) {
    var d = Math.abs(a.stake - stake) - Math.abs(b.stake - stake);
    return d !== 0 ? d : a.createdAt - b.createdAt;
  });
  var candidates = exact.concat(near).concat(far);
  for (var w = 0; w < candidates.length; w++) {
    var cand = candidates[w];
    var agreed = Math.min(cand.stake, stake);
    try {
      if (cand.stake > agreed) chLowerStake(nk, cand.id, agreed);
      var accepted = JSON.parse(rpcChallengeAccept(ctx, logger, nk, JSON.stringify({ id: cand.id })));
      return JSON.stringify({ matched: true, challenge: accepted, stake: agreed, adjusted: agreed !== stake || cand.stake !== stake });
    } catch (e) {
      if (String((e as any).message || e).indexOf('not enough coins') !== -1) throw e;
      // someone else took it a moment earlier: try the next one
    }
  }
  var created = JSON.parse(rpcChallengeCreate(ctx, logger, nk, JSON.stringify({ game: game, mode: mode, stake: stake })));
  return JSON.stringify({ matched: false, challenge: created });
}

// Closes a challenge nobody joined and gives the entry back, together. If somebody accepts at the
// same moment the version differs and nothing happens.
function chCancel(nk: nkruntime.Nakama, ch: Challenge, version: string, by: string): void {
  ch.status = 'cancelled';
  if (by) ch.resolvedBy = by;
  ch.resolvedAt = Date.now();
  try {
    rxRelease(nk, ch.creatorId, ch.stake, { reason: 'refund_cancel', ref: 'ch:' + ch.id }, [chWrite(ch, version)]);
  } catch (e) {
    throw rxError(ERR.ABORTED, 'challenge changed, try again');
  }
}

// The waiting player's screen asked about this challenge: they are still there.
function chSeen(nk: nkruntime.Nakama, id: string): void {
  nk.localcachePut('ch_seen_' + id, Date.now(), 86400);
}

// How long the waiting player has been away. After a restart nothing is remembered, so the count
// starts at the first look.
function chAway(nk: nkruntime.Nakama, id: string): number {
  var at = Number(nk.localcacheGet('ch_seen_' + id, 0)) || 0;
  if (!at) {
    chSeen(nk, id);
    return 0;
  }
  return Date.now() - at;
}

function rpcChallengeCancel(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var loaded = chLoad(nk, String(req.id || ''));
  var ch = loaded.ch;
  if (ch.creatorId !== userId) throw rxError(ERR.PERMISSION, 'only the creator can cancel');
  if (ch.status !== 'open') throw rxError(ERR.FAILED_PRECONDITION, 'only an open challenge can be cancelled');
  chCancel(nk, ch, loaded.version, '');
  return JSON.stringify(chView(ch, userId, false));
}

function rpcChallengeReport(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var loaded = chLoad(nk, String(req.id || ''));
  var ch = loaded.ch;
  if (ch.status !== 'live') throw rxError(ERR.FAILED_PRECONDITION, 'challenge is not waiting for results');
  if (userId !== ch.creatorId && userId !== ch.opponentId) throw rxError(ERR.PERMISSION, 'not a player in this challenge');
  if (ch.matchId) throw rxError(ERR.FAILED_PRECONDITION, 'this game is decided by the server');
  if (ch.reports[userId]) throw rxError(ERR.ALREADY_EXISTS, 'you already reported');
  var other = userId === ch.creatorId ? ch.opponentId : ch.creatorId;
  var who = String(req.winner || '');
  if (who !== 'me' && who !== 'opponent') throw rxError(ERR.INVALID, "winner must be 'me' or 'opponent'");
  var evidence = String(req.evidenceUrl || '').substr(0, 500);
  // a screenshot uploaded from the phone (evidence_upload) is marked 'rx:shot'
  if (req.evidenceStored === true) evidence = nk.storageRead([{ collection: EV_COLLECTION, key: ch.id + '_' + userId, userId: RX.SYSTEM_USER }]).length ? 'rx:shot' : '';
  if (evidence && evidence !== 'rx:shot' && evidence.indexOf('https://') !== 0) throw rxError(ERR.INVALID, 'evidence must be an https link');
  ch.reports[userId] = {
    winnerId: who === 'me' ? userId : other,
    note: String(req.note || '').substr(0, 280),
    evidenceUrl: evidence,
    at: Date.now(),
  };
  chSave(nk, ch, loaded.version);
  var fresh = chLoad(nk, ch.id);
  ch = chApply(nk, logger, fresh.ch, fresh.version);
  if (ch.status === 'disputed') alTell(ctx, nk, logger, 'dispute', 'نزاع يحتاج قرارك', ch.creatorName + ' و ' + ch.opponentName + ' يختلفان على مباراة بـ ' + alMoney(ch.stake), ch.stake);
  return JSON.stringify(chView(ch, userId, false));
}

// Referee tools. Referees are the user ids listed in the RIVALX_ADMINS runtime variable.
function rpcAdminDisputes(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  if (!rxIsAdmin(ctx, nk, userId)) throw rxError(ERR.PERMISSION, 'referees only');
  var out: any[] = [];
  var objs = chFind(nk, "value->>'status' = 'disputed'", [], 200);
  for (var i = 0; i < objs.length; i++) {
    var ch = objs[i].ch;
    if (ch.status === 'disputed') out.push(chView(ch, userId, true));
  }
  return JSON.stringify({ challenges: out });
}

function rpcAdminResolve(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  if (!rxIsAdmin(ctx, nk, userId)) throw rxError(ERR.PERMISSION, 'referees only');
  var req = rxParse(payload);
  var loaded = chLoad(nk, String(req.id || ''));
  var ch = loaded.ch;
  if (ch.status !== 'disputed' && ch.status !== 'live') throw rxError(ERR.FAILED_PRECONDITION, 'nothing to resolve');
  var winner = String(req.winnerId || '');
  if (winner === 'void') {
    ch.status = 'void';
    ch.resolvedBy = 'referee_void';
    ch.resolvedAt = Date.now();
    chSettleAtomic(nk, logger, ch, loaded.version, '', 'refund_referee');
  } else {
    if (winner !== ch.creatorId && winner !== ch.opponentId) throw rxError(ERR.INVALID, 'winnerId must be a player or void');
    ch.status = 'resolved';
    ch.winnerId = winner;
    ch.resolvedBy = 'referee';
    ch.resolvedAt = Date.now();
    chSettleAtomic(nk, logger, ch, loaded.version, winner, '');
    var liars = challengeFalseReporters(ch, winner);
    for (var i = 0; i < liars.length; i++) rxAdjustTrust(nk, liars[i], -RX.TRUST_FALSE_REPORT_PENALTY);
  }
  logger.info('referee %s resolved %s -> %s', userId, ch.id, winner);
  return JSON.stringify(chView(ch, userId, true));
}

// ---------------------------------------------------------------- screenshots of results

var EV_COLLECTION = 'evidence';
var EV_MAX = 320000; // base64 characters (about 240 KB of image)

// A player uploads the screenshot of the result straight from the phone (JPEG or PNG, base64).
function rpcEvidenceUpload(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var ch = chLoad(nk, String(req.id || '')).ch;
  if (userId !== ch.creatorId && userId !== ch.opponentId) throw rxError(ERR.PERMISSION, 'not a player in this challenge');
  if (ch.status !== 'live' && ch.status !== 'disputed') throw rxError(ERR.FAILED_PRECONDITION, 'this challenge is not waiting for results');
  var data = String(req.data || '');
  if (!/^(\/9j\/|iVBOR)[A-Za-z0-9+\/=]+$/.test(data)) throw rxError(ERR.INVALID, 'send a JPEG or PNG image');
  if (data.length > EV_MAX) throw rxError(ERR.INVALID, 'image too large');
  nk.storageWrite([{ collection: EV_COLLECTION, key: ch.id + '_' + userId, userId: RX.SYSTEM_USER, value: { data: data, at: Date.now() }, permissionRead: 0, permissionWrite: 0 }]);
  return JSON.stringify({ ok: true });
}

// The two players and referees can see the screenshots.
function rpcEvidenceGet(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  var ch = chLoad(nk, String(req.id || '')).ch;
  var isPlayer = userId === ch.creatorId || userId === ch.opponentId;
  if (!isPlayer && !rxIsAdmin(ctx, nk, userId)) throw rxError(ERR.PERMISSION, 'players and referees only');
  var of = String(req.userId || '');
  if (of !== ch.creatorId && of !== ch.opponentId) throw rxError(ERR.INVALID, 'userId must be a player');
  var r = nk.storageRead([{ collection: EV_COLLECTION, key: ch.id + '_' + of, userId: RX.SYSTEM_USER }]);
  return JSON.stringify({ data: r.length ? (r[0].value as any).data : '' });
}

// "Play again" after a match: the same rival at the amount the player picks. A person gets a
// private invite to accept; the platform's player answers at once (same rules as quick_bot).
function rpcChallengeRematch(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload || '{}');
  var key = String(req.matchId || '').substr(0, 120);
  var link = key ? nk.storageRead([{ collection: 'rx_match_ch', key: key, userId: RX.SYSTEM_USER }]) : [];
  if (!link.length) throw rxError(ERR.NOT_FOUND, 'match not found');
  var old = chLoad(nk, String(link[0].value['id'])).ch;
  if (old.creatorId !== userId && old.opponentId !== userId) throw rxError(ERR.PERMISSION, 'not a player in this match');
  var other = old.creatorId === userId ? old.opponentId : old.creatorId;
  var stake = req.stake === undefined ? old.stake : parseInt(req.stake, 10);
  if (req.fresh === true) {
    // a new rival: the usual search, same game and match type
    return rpcChallengeQuick(ctx, logger, nk, JSON.stringify({ game: old.game, mode: old.mode || '', stake: stake }));
  }
  if (botIsBot(nk, other)) {
    var open = JSON.parse(rpcChallengeCreate(ctx, logger, nk, JSON.stringify({ game: old.game, mode: old.mode || '', stake: stake })));
    var botCh = chLoad(nk, open.id);
    if (stake === 0) {
      // free: no need to wait for a person again
      botCh.ch.createdAt = Date.now() - BOT_WAIT_MS - 1;
      chSave(nk, botCh.ch, botCh.version);
    }
    try {
      return rpcQuickBot(ctx, logger, nk, JSON.stringify({ id: open.id, platform: stake > 0 }));
    } catch (e) {
      // no platform player free now: the challenge stays open for anyone
      return JSON.stringify({ matched: false, challenge: chView(chLoad(nk, open.id).ch, userId, false), botBusy: true });
    }
  }
  var inv = JSON.parse(rpcChallengeCreate(ctx, logger, nk, JSON.stringify({ game: old.game, mode: old.mode || '', stake: stake, invite: other })));
  return JSON.stringify({ matched: false, challenge: inv, invited: true });
}

// "My bets": the player's own games, newest first, with what each one won or lost and the totals.
function chOutcome(ch: Challenge, userId: string): { result: string; net: number } {
  if (ch.status === 'resolved' && ch.winnerId) {
    if (ch.winnerId === userId) return { result: 'won', net: rxPrize(ch.stake, 2) - ch.stake };
    return { result: 'lost', net: -ch.stake };
  }
  if (ch.status === 'void' || ch.status === 'cancelled') return { result: 'refunded', net: 0 };
  return { result: 'active', net: 0 };
}

function rpcMyBets(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var rows = nk.sqlQuery(
    "SELECT value::text AS v, version FROM storage WHERE collection = $1 AND user_id = $2 AND (value->>'creatorId' = $3 OR value->>'opponentId' = $3) ORDER BY create_time DESC LIMIT 500",
    [CH_COLLECTION, RX.SYSTEM_USER, userId]
  );
  var items: any[] = [];
  var sum = { played: 0, won: 0, lost: 0, staked: 0, net: 0, active: 0 };
  for (var i = 0; i < rows.length; i++) {
    var ch = JSON.parse(String(rows[i]['v'])) as Challenge;
    if (ch.status === 'open' || ch.status === 'live') {
      try {
        ch = chApply(nk, logger, ch, String(rows[i]['version']));
      } catch (e) {}
    }
    var o = chOutcome(ch, userId);
    if (o.result === 'won' || o.result === 'lost') {
      sum.played++;
      if (o.result === 'won') sum.won++;
      else sum.lost++;
      sum.staked += ch.stake;
      sum.net += o.net;
    }
    if (o.result === 'active') sum.active++;
    if (items.length < 100) {
      var iMade = ch.creatorId === userId;
      items.push({
        id: ch.id,
        game: ch.game,
        mode: ch.mode || '',
        stake: ch.stake,
        prize: rxPrize(ch.stake, 2),
        status: ch.status,
        result: o.result,
        net: o.net,
        rival: iMade ? ch.opponentName || ch.inviteName || '' : ch.creatorName,
        at: ch.resolvedAt || ch.acceptedAt || ch.createdAt,
      });
    }
  }
  return JSON.stringify({ items: items, summary: sum });
}
