// Nakama's own doors. Every account and every dinar goes through our own calls; the ready-made
// ones the app never uses stay shut, because each was a way around a rule:
//   - link:     a player could take a staff id or put any e-mail on the account without a code,
//   - update:   any name or picture, past the rules of profile_update,
//   - delete:   an account with money in it could vanish, and the bank no longer added up,
//   - matches:  the ready-made list shows matches to people who have no business in them,
//   - other sign-ins (Apple, Facebook, Steam...) never prove an e-mail.

function drShut(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, data: any): any {
  throw rxError(ERR.PERMISSION, 'not available');
}

// An account may be removed only when nobody's money hangs on it.
function drBeforeDelete(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama): void {
  var userId = rxRequireUser(ctx);
  if (stIsStaff(nk, userId) || botIsBot(nk, userId)) throw rxError(ERR.PERMISSION, 'not available');
  if (rxBalance(nk, userId) > 0) throw rxError(ERR.FAILED_PRECONDITION, 'withdraw your balance first');
  if (chFind(nk, "value->>'status' IN ('open', 'live', 'disputed') AND (value->>'creatorId' = $1 OR value->>'opponentId' = $1)", [userId], 1).length) throw rxError(ERR.FAILED_PRECONDITION, 'finish your matches first');
  var held = nk.storageRead([{ collection: WD_COLLECTION + '_open', key: 'open', userId: userId }]);
  if (held.length && held[0].value['id']) throw rxError(ERR.FAILED_PRECONDITION, 'a withdrawal is waiting');
}
