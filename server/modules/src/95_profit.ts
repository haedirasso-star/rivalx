// The owner's profits: every commission lands in the PROFIT bucket of the system wallet, apart
// from the budget (the reserve) and the players' money. The owner sees what came in today and
// each of the last days, and records taking it out: what is taken leaves the supply, because
// that money is no longer behind the app.

function rpcAdminProfit(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var by = rxRequireRole(ctx, nk, 'owner');
  var req = rxParse(payload);
  if (req.take) {
    var amount = Math.floor(Number(req.take));
    if (!(amount > 0)) throw rxError(ERR.INVALID, 'amount');
    var have = bankStatus(nk).profit;
    if (amount > have) throw rxError(ERR.FAILED_PRECONDITION, 'the profits wallet holds only ' + have);
    var note = String(req.note || '').replace(/[\u0000-\u001f<>]/g, '').substr(0, 200);
    // profit and supply go down together: the equation stays exact
    bankMove(nk, [], { reason: 'profit_taken', note: note, by: ctx.username || by }, { profit: -amount, supply: -amount, profitTakenTotal: amount });
    adAudit(nk, ctx, 'profit_taken', { amount: amount, note: note });
  }
  var b = bankStatus(nk);
  var days = nk.sqlQuery(
    "SELECT to_char(date_trunc('day', create_time AT TIME ZONE 'Asia/Baghdad'), 'YYYY-MM-DD') AS d, " +
      "COALESCE(SUM((changeset->>'profit')::bigint), 0) AS s, COUNT(*) AS n FROM wallet_ledger " +
      "WHERE user_id = $1 AND changeset->>'profit' IS NOT NULL AND (changeset->>'profit')::bigint > 0 AND create_time > now() - interval '14 days' " +
      'GROUP BY 1 ORDER BY 1 DESC',
    [RX.SYSTEM_USER]
  );
  var today = new Date(Date.now() + 3 * 3600 * 1000).toISOString().substr(0, 10);
  var list: { day: string; amount: number; matches: number }[] = [];
  var todayAmount = 0;
  for (var i = 0; i < days.length; i++) {
    var row = { day: String(days[i]['d']), amount: Number(days[i]['s']) || 0, matches: Number(days[i]['n']) || 0 };
    list.push(row);
    if (row.day === today) todayAmount = row.amount;
  }
  return JSON.stringify({
    profit: b.profit, // in the profits wallet now
    today: todayAmount,
    days: list,
    feesTotal: b.feesTotal,
    takenTotal: b.profitTakenTotal,
    feePercent: RX.RAKE_PERCENT,
    budget: b.reserve, // the budget not sold yet
    inPlayers: b.circulating,
    supply: b.supply,
    balanced: b.balanced,
  });
}
