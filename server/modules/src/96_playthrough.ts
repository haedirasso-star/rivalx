// Play-through rule (against money laundering): dinars that reach a player from outside a match
// (a deposit, a transfer from another player, a gift or a grant) must be played in matches 1.1
// times before that player may withdraw or send dinars to anyone. Each settled match lowers what
// is left by the player's stake. Celebrities who buy to give to fans, staff and the platform's
// players are not held. The owner can see and clear it from the dashboard.

var PT_COLLECTION = 'rx_playthrough';
var PT_KEY = 'main';
var PT_FACTOR = 1.1;

function ptRead(nk: nkruntime.Nakama, userId: string): { need: number; total: number; version: string } {
  var objs = nk.storageRead([{ collection: PT_COLLECTION, key: PT_KEY, userId: userId }]);
  if (!objs.length) return { need: 0, total: 0, version: '*' };
  var v = objs[0].value || {};
  return { need: Number(v['need']) || 0, total: Number(v['total']) || 0, version: objs[0].version };
}

function ptChange(nk: nkruntime.Nakama, userId: string, fn: (cur: { need: number; total: number }) => { need: number; total: number } | null): void {
  for (var attempt = 0; attempt < 4; attempt++) {
    var cur = ptRead(nk, userId);
    var next = fn(cur);
    if (!next) return;
    try {
      nk.storageWrite([
        {
          collection: PT_COLLECTION,
          key: PT_KEY,
          userId: userId,
          value: { need: Math.max(0, Math.ceil(next.need)), total: Math.max(0, Math.ceil(next.total)), at: Date.now() },
          version: cur.version,
          permissionRead: 1,
          permissionWrite: 0,
        },
      ]);
      return;
    } catch (e) {
      // changed at the same moment: read again
    }
  }
}

function ptExempt(nk: nkruntime.Nakama, userId: string): boolean {
  if (userId === RX.SYSTEM_USER) return true;
  try {
    if (botIsBot(nk, userId)) return true;
    if (wlIsCreator(nk, userId)) return true;
    if (stIsStaff(nk, userId)) return true;
  } catch (e) {}
  return false;
}

// Dinars came in from outside a match.
function ptAdd(nk: nkruntime.Nakama, logger: nkruntime.Logger | null, userId: string, amount: number): void {
  if (!(amount > 0) || ptExempt(nk, userId)) return;
  try {
    ptChange(nk, userId, function (c) {
      return { need: c.need + amount * PT_FACTOR, total: c.total + amount * PT_FACTOR };
    });
  } catch (e) {
    if (logger) logger.error('play-through add failed for %s: %s', userId, String(e));
  }
}

// A match was settled: each player played their stake.
function ptPlayed(nk: nkruntime.Nakama, logger: nkruntime.Logger | null, userIds: string[], stake: number): void {
  if (!(stake > 0)) return;
  for (var i = 0; i < userIds.length; i++) {
    if (!userIds[i]) continue;
    try {
      ptChange(nk, userIds[i], function (c) {
        if (c.need <= 0) return null;
        return { need: c.need - stake, total: c.total };
      });
    } catch (e) {
      if (logger) logger.error('play-through update failed for %s: %s', userIds[i], String(e));
    }
  }
}

// Withdrawals and transfers stop here while something is left to play.
function ptRequireClear(nk: nkruntime.Nakama, userId: string): void {
  if (ptExempt(nk, userId)) return;
  var need = ptRead(nk, userId).need;
  if (need > 0) throw rxError(ERR.FAILED_PRECONDITION, 'pt_need:' + need);
}

function ptView(nk: nkruntime.Nakama, userId: string): { [k: string]: any } {
  var r = ptRead(nk, userId);
  return { need: ptExempt(nk, userId) ? 0 : r.need, total: r.total, factor: PT_FACTOR };
}

// Treasurer/owner: see or clear one player's play-through.
function rpcAdminPlaythrough(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'treasurer');
  var req = rxParse(payload || '{}');
  var userId = String(req.userId || '');
  if (!userId) throw rxError(ERR.INVALID, 'userId required');
  if (req.reset === true) {
    ptChange(nk, userId, function (c) {
      return { need: 0, total: c.total };
    });
    logger.info('play-through cleared for %s by %s', userId, ctx.userId || '');
  }
  return JSON.stringify(ptView(nk, userId));
}
