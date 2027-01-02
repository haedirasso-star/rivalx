// Entry point. Nakama calls InitModule once when the server starts.
// Handlers must be top-level functions passed by name (a Nakama JavaScript runtime rule).

function InitModule(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, initializer: nkruntime.Initializer) {
  bankSetKey(nk, ctx.env);
  pushInit(ctx, nk, logger);
  if (!ctx.env || !ctx.env['RIVALX_LEDGER_KEY']) logger.warn('RIVALX_LEDGER_KEY is not set: money movements are not signed');
  rxEnsureLeaderboards(nk, logger);
  lvEnsureBoards(nk, logger);
  rcSeed(nk);

  initializer.registerBeforeAuthenticateEmail(axBeforeEmail);
  initializer.registerAfterAuthenticateEmail(rxAfterAuthEmail);
  initializer.registerBeforeAuthenticateDevice(axBeforeDevice); // visitors only, see 82_auth
  initializer.registerBeforeAuthenticateGoogle(axBeforeGoogle); // Google account (Firebase project RivalX)
  initializer.registerAfterAuthenticateGoogle(axAfterGoogle);
  initializer.registerBeforeAuthenticateCustom(stBeforeCustom); // dashboard staff only
  // the ready-made doors nobody needs (81_doors)
  initializer.registerBeforeLinkApple(drShut);
  initializer.registerBeforeLinkCustom(drShut);
  initializer.registerBeforeLinkDevice(drShut);
  initializer.registerBeforeLinkEmail(drShut);
  initializer.registerBeforeLinkFacebook(drShut);
  initializer.registerBeforeLinkFacebookInstantGame(drShut);
  initializer.registerBeforeLinkGameCenter(drShut);
  initializer.registerBeforeLinkGoogle(drShut);
  initializer.registerBeforeLinkSteam(drShut);
  initializer.registerBeforeUnlinkApple(drShut);
  initializer.registerBeforeUnlinkCustom(drShut);
  initializer.registerBeforeUnlinkDevice(drShut);
  initializer.registerBeforeUnlinkEmail(drShut);
  initializer.registerBeforeUnlinkFacebook(drShut);
  initializer.registerBeforeUnlinkFacebookInstantGame(drShut);
  initializer.registerBeforeUnlinkGameCenter(drShut);
  initializer.registerBeforeUnlinkGoogle(drShut);
  initializer.registerBeforeUnlinkSteam(drShut);
  initializer.registerBeforeAuthenticateApple(drShut);
  initializer.registerBeforeAuthenticateFacebook(drShut);
  initializer.registerBeforeAuthenticateFacebookInstantGame(drShut);
  initializer.registerBeforeAuthenticateGameCenter(drShut);
  initializer.registerBeforeAuthenticateSteam(drShut);
  initializer.registerBeforeUpdateAccount(drShut);
  initializer.registerBeforeListMatches(drShut);
  initializer.registerBeforeDeleteAccount(drBeforeDelete);
  initializer.registerRpc('account_status', rpcAccountStatus);
  initializer.registerRpc('email_resend', rpcEmailResend);
  initializer.registerRpc('email_verify', rpcEmailVerify);
  initializer.registerBeforeWriteStorageObjects(rxBlockClientStorageWrite);
  initializer.registerBeforeDeleteStorageObjects(rxBlockClientStorageDelete);

  initializer.registerRpc('games', rpcGames);
  initializer.registerRpc('profile_get', rpcProfileGet);
  initializer.registerRpc('profile_update', rpcProfileUpdate);
  initializer.registerRpc('wallet_ledger', rpcWalletLedger);
  initializer.registerRpc('wallet_info', rpcWalletInfo);
  initializer.registerRpc('wallet_lookup', rpcWalletLookup);
  initializer.registerRpc('wallet_pin_set', rpcWalletPinSet);
  initializer.registerRpc('wallet_transfer', rpcWalletTransfer);
  initializer.registerRpc('wallet_receipt', rpcWalletReceipt);
  initializer.registerRpc('admin_wallet_policy', rpcAdminWalletPolicy);
  initializer.registerRpc('admin_transfers', rpcAdminTransfers);
  initializer.registerRpc('admin_wallet_freeze', rpcAdminWalletFreeze);
  initializer.registerRpc('admin_creator_set', rpcAdminCreatorSet);
  initializer.registerRpc('verify_status', rpcVerifyStatus);
  initializer.registerRpc('verify_request', rpcVerifyRequest);
  initializer.registerRpc('admin_verify_list', rpcAdminVerifyList);
  initializer.registerRpc('admin_verify_resolve', rpcAdminVerifyResolve);
  initializer.registerRpc('sales_info', rpcSalesInfo);
  initializer.registerRpc('purchase_submit', rpcPurchaseSubmit);
  initializer.registerRpc('purchase_mine', rpcPurchaseMine);
  initializer.registerRpc('admin_sales', rpcAdminSales);
  initializer.registerRpc('admin_sale_get', rpcAdminSaleGet);
  initializer.registerRpc('admin_sale_resolve', rpcAdminSaleResolve);
  initializer.registerRpc('admin_sales_settings', rpcAdminSalesSettings);
  initializer.registerRpc('player_search', rpcPlayerSearch);
  initializer.registerRpc('voice_ice', rpcVoiceIce);
  initializer.registerRpc('admin_profit', rpcAdminProfit);
  initializer.registerRpc('push_register', rpcPushRegister);
  initializer.registerRpc('admin_playthrough', rpcAdminPlaythrough);
  initializer.registerRpc('quick_bot', rpcQuickBot);
  initializer.registerRpc('challenge_rematch', rpcChallengeRematch);
  initializer.registerRpc('my_bets', rpcMyBets);
  initializer.registerRpc('bot_offer', rpcBotOffer);
  initializer.registerRpc('admin_bots', rpcAdminBots);
  initializer.registerRpc('admin_live', rpcAdminLive);
  initializer.registerRpc('admin_match_view', rpcAdminMatchView);
  initializer.registerRpc('set_tawla_dice', rpcSetTawlaDice);
  initializer.registerRpc('withdraw_info', rpcWithdrawInfo);
  initializer.registerRpc('withdraw_submit', rpcWithdrawSubmit);
  initializer.registerRpc('withdraw_mine', rpcWithdrawMine);
  initializer.registerRpc('withdraw_cancel', rpcWithdrawCancel);
  initializer.registerRpc('admin_withdrawals', rpcAdminWithdrawals);
  initializer.registerRpc('admin_withdraw_resolve', rpcAdminWithdrawResolve);
  initializer.registerRpc('admin_withdraw_settings', rpcAdminWithdrawSettings);
  initializer.registerRpc('leaderboard', rpcLeaderboard);
  initializer.registerRpc('matches_live', rpcMatchesLive);
  initializer.registerRpc('support_callback', rpcSupportCallback);
  initializer.registerRpc('admin_support', rpcAdminSupportList);
  initializer.registerRpc('admin_support_done', rpcAdminSupportDone);
  initializer.registerRpc('evidence_upload', rpcEvidenceUpload);
  initializer.registerRpc('evidence_get', rpcEvidenceGet);
  initializer.registerRpc('top_players', rpcTopPlayers);

  initializer.registerRpc('challenge_create', rpcChallengeCreate);
  initializer.registerRpc('challenge_list', rpcChallengeList);
  initializer.registerRpc('challenge_get', rpcChallengeGet);
  initializer.registerRpc('challenge_accept', rpcChallengeAccept);
  initializer.registerRpc('challenge_cancel', rpcChallengeCancel);
  initializer.registerRpc('challenge_quick', rpcChallengeQuick);
  initializer.registerRpc('challenge_report', rpcChallengeReport);
  initializer.registerRpc('admin_disputes', rpcAdminDisputes);
  initializer.registerRpc('admin_resolve', rpcAdminResolve);

  initializer.registerRpc('treasury_lookup', rpcTreasuryLookup);
  initializer.registerRpc('treasury_grant', rpcTreasuryGrant);
  initializer.registerRpc('treasury_take', rpcTreasuryTake);
  initializer.registerRpc('admin_release_stuck', rpcAdminReleaseStuck);
  initializer.registerRpc('treasury_audit', rpcTreasuryAudit);

  initializer.registerRpc('admin_me', rpcAdminMe);
  initializer.registerRpc('admin_overview', rpcAdminOverview);
  initializer.registerRpc('bank_mint', rpcBankMint);
  initializer.registerRpc('bank_burn', rpcBankBurn);
  initializer.registerRpc('bank_holders', rpcBankHolders);
  initializer.registerRpc('bank_status', rpcBankStatus);
  initializer.registerRpc('admin_user_search', rpcAdminUserSearch);
  initializer.registerRpc('admin_user_get', rpcAdminUserGet);
  initializer.registerRpc('admin_user_ban', rpcAdminUserBan);
  initializer.registerRpc('admin_challenges', rpcAdminChallenges);
  initializer.registerRpc('admin_alerts', rpcAdminAlerts);
  initializer.registerRpc('admin_matches', rpcAdminMatches);
  initializer.registerRpc('bank_integrity', rpcBankIntegrity);
  initializer.registerRpc('staff_list', rpcStaffList);
  initializer.registerRpc('staff_save', rpcStaffSave);
  initializer.registerRpc('staff_invite', rpcStaffInvite);
  initializer.registerRpc('staff_disable', rpcStaffDisable);
  initializer.registerRpc('gift_send', rpcGiftSend);
  initializer.registerRpc('content_get', rpcContentGet);
  initializer.registerRpc('content_set', rpcContentSet);
  initializer.registerRpc('channel_get', rpcChannelGet);
  initializer.registerRpc('pred_home', rpcPredHome);
  initializer.registerRpc('pred_quote', rpcPredQuote);
  initializer.registerRpc('odds_live', rpcOddsLive);
  initializer.registerRpc('odds_match', rpcOddsMatch);
  initializer.registerRpc('feed_get', rpcFeedGet);
  initializer.registerRpc('pred_place', rpcPredPlace);
  initializer.registerRpc('coupon_quote', rpcCouponQuote);
  initializer.registerRpc('coupon_place', rpcCouponPlace);
  initializer.registerRpc('admin_bets', rpcAdminBets);
  initializer.registerRpc('admin_bet_decide', rpcAdminBetDecide);
  initializer.registerRpc('app_update', rpcAppUpdate);
  initializer.registerRpc('admin_update', rpcAdminUpdate);
  initializer.registerRpc('results_home', rpcResultsHome);
  initializer.registerRpc('admin_results', rpcAdminResults);
  initializer.registerRpc('my_news', rpcMyNews);
  initializer.registerRpc('races_home', rpcRacesHome);
  initializer.registerRpc('race_place', rpcRacePlace);
  initializer.registerRpc('race_quote', rpcRaceQuote);
  initializer.registerRpc('calls_home', rpcCallsHome);
  initializer.registerRpc('call_create', rpcCallCreate);
  initializer.registerRpc('call_take', rpcCallTake);
  initializer.registerRpc('call_cancel', rpcCallCancel);
  initializer.registerRpc('call_refuse', rpcCallRefuse);
  initializer.registerRpc('arena_alerts', rpcArenaAlerts);
  initializer.registerRpc('admin_races', rpcAdminRaces);
  initializer.registerRpc('admin_limits', rpcAdminLimits);
  initializer.registerRpc('admin_limits_set', rpcAdminLimitsSet);
  initializer.registerRpc('admin_race_save', rpcAdminRaceSave);
  initializer.registerRpc('admin_race_result', rpcAdminRaceResult);
  initializer.registerRpc('active_match', rpcActiveMatch);
  initializer.registerRpc('match_result', rpcMatchResult);
  initializer.registerRpc('channel_part', rpcChannelPart);
  initializer.registerRpc('channel_put', rpcChannelPut);
  initializer.registerRpc('channel_save', rpcChannelSave);
  initializer.registerRpc('channel_big', rpcChannelBig);
  initializer.registerRpc('channel_big_start', rpcChannelBigStart);
  initializer.registerRpc('channel_big_done', rpcChannelBigDone);
  initializer.registerRpc('channel_job', rpcChannelJob);
  initializer.registerRpc('channel_job_done', rpcChannelJobDone);

  initializer.registerMatch('ludo', {
    matchInit: ludoMatchInit,
    matchJoinAttempt: ludoMatchJoinAttempt,
    matchJoin: ludoMatchJoin,
    matchLeave: ludoMatchLeave,
    matchLoop: ludoMatchLoop,
    matchTerminate: ludoMatchTerminate,
    matchSignal: ludoMatchSignal,
  });
  initializer.registerMatch('domino', {
    matchInit: dominoMatchInit,
    matchJoinAttempt: dominoMatchJoinAttempt,
    matchJoin: dominoMatchJoin,
    matchLeave: dominoMatchLeave,
    matchLoop: dominoMatchLoop,
    matchTerminate: dominoMatchTerminate,
    matchSignal: dominoMatchSignal,
  });
  initializer.registerMatch('tawla', {
    matchInit: tawlaMatchInit,
    matchJoinAttempt: tawlaMatchJoinAttempt,
    matchJoin: tawlaMatchJoin,
    matchLeave: tawlaMatchLeave,
    matchLoop: tawlaMatchLoop,
    matchTerminate: tawlaMatchTerminate,
    matchSignal: tawlaMatchSignal,
  });
  initializer.registerMatch('discs3', {
    matchInit: discsMatchInit,
    matchJoinAttempt: discsMatchJoinAttempt,
    matchJoin: discsMatchJoin,
    matchLeave: discsMatchLeave,
    matchLoop: discsMatchLoop,
    matchTerminate: discsMatchTerminate,
    matchSignal: discsMatchSignal,
  });
  initializer.registerMatch('cards51', {
    matchInit: cardsMatchInit,
    matchJoinAttempt: cardsMatchJoinAttempt,
    matchJoin: cardsMatchJoin,
    matchLeave: cardsMatchLeave,
    matchLoop: cardsMatchLoop,
    matchTerminate: cardsMatchTerminate,
    matchSignal: cardsMatchSignal,
  });
  initializer.registerMatchmakerMatched(rxMatchmakerMatched);
  // the clock that judges the slips of players who are away
  try {
    nk.leaderboardCreate(RS.CLOCK, true, 'descending' as nkruntime.SortOrder, 'set' as nkruntime.Operator, '*/2 * * * *', {}, false);
  } catch (e) {
    logger.warn('results clock: %s', String(e));
  }
  initializer.registerLeaderboardReset(rsClock);

  logger.info('RivalX modules loaded');
}
