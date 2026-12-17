// Entry point. Nakama calls InitModule once when the server starts.
// Handlers must be top-level functions passed by name (a Nakama JavaScript runtime rule).

function InitModule(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, initializer: nkruntime.Initializer) {
  rxEnsureLeaderboards(nk, logger);

  initializer.registerAfterAuthenticateDevice(rxAfterAuthDevice);
  initializer.registerAfterAuthenticateCustom(rxAfterAuthCustom);
  initializer.registerAfterAuthenticateEmail(rxAfterAuthEmail);
  initializer.registerBeforeWriteStorageObjects(rxBlockClientStorageWrite);
  initializer.registerBeforeDeleteStorageObjects(rxBlockClientStorageDelete);

  initializer.registerRpc('games', rpcGames);
  initializer.registerRpc('profile_get', rpcProfileGet);
  initializer.registerRpc('profile_update', rpcProfileUpdate);
  initializer.registerRpc('daily_claim', rpcDailyClaim);
  initializer.registerRpc('wallet_ledger', rpcWalletLedger);
  initializer.registerRpc('leaderboard', rpcLeaderboard);

  initializer.registerRpc('challenge_create', rpcChallengeCreate);
  initializer.registerRpc('challenge_list', rpcChallengeList);
  initializer.registerRpc('challenge_get', rpcChallengeGet);
  initializer.registerRpc('challenge_accept', rpcChallengeAccept);
  initializer.registerRpc('challenge_cancel', rpcChallengeCancel);
  initializer.registerRpc('challenge_report', rpcChallengeReport);
  initializer.registerRpc('admin_disputes', rpcAdminDisputes);
  initializer.registerRpc('admin_resolve', rpcAdminResolve);

  initializer.registerRpc('treasury_lookup', rpcTreasuryLookup);
  initializer.registerRpc('treasury_grant', rpcTreasuryGrant);
  initializer.registerRpc('treasury_audit', rpcTreasuryAudit);

  initializer.registerMatch('ludo', {
    matchInit: ludoMatchInit,
    matchJoinAttempt: ludoMatchJoinAttempt,
    matchJoin: ludoMatchJoin,
    matchLeave: ludoMatchLeave,
    matchLoop: ludoMatchLoop,
    matchTerminate: ludoMatchTerminate,
    matchSignal: ludoMatchSignal,
  });
  initializer.registerMatchmakerMatched(rxMatchmakerMatched);

  logger.info('RivalX modules loaded');
}
