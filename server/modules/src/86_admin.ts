// Control panel API (used by the admin dashboard, never by the player app).
// Every call checks the caller's role on the server; the dashboard only hides what you cannot use.

function adAudit(nk: nkruntime.Nakama, ctx: nkruntime.Context, kind: string, fields: { [k: string]: any }): void {
  var at = Date.now();
  var entry: { [k: string]: any } = {
    id: nk.uuidv4(),
    kind: kind,
    amount: 0,
    userId: '',
    username: '',
    by: ctx.userId || '',
    byName: ctx.username || '',
    note: '',
    at: at,
  };
  for (var k in fields) entry[k] = fields[k];
  auWrite(nk, entry, []);
}

// Claims a request id once; returns the earlier result if it was already done.
function adClaim(nk: nkruntime.Nakama, requestId: string, by: string): { [k: string]: any } | null {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(requestId)) throw rxError(ERR.INVALID, 'requestId (8-64 letters/digits) required');
  try {
    nk.storageWrite([{ collection: TR_REQUESTS, key: requestId, userId: RX.SYSTEM_USER, value: { by: by, at: Date.now(), state: 'pending' }, version: '*', permissionRead: 0, permissionWrite: 0 }]);
    return null;
  } catch (e) {
    var prev = nk.storageRead([{ collection: TR_REQUESTS, key: requestId, userId: RX.SYSTEM_USER }]);
    if (prev.length > 0 && prev[0].value['result']) return prev[0].value['result'];
    throw rxError(ERR.ALREADY_EXISTS, 'this request is already being processed');
  }
}

function adDone(nk: nkruntime.Nakama, requestId: string, by: string, result: { [k: string]: any }): void {
  nk.storageWrite([{ collection: TR_REQUESTS, key: requestId, userId: RX.SYSTEM_USER, value: { by: by, at: Date.now(), state: 'done', result: result }, permissionRead: 0, permissionWrite: 0 }]);
}

function adFree(nk: nkruntime.Nakama, requestId: string): void {
  nk.storageDelete([{ collection: TR_REQUESTS, key: requestId, userId: RX.SYSTEM_USER }]);
}

function adStaff(ctx: nkruntime.Context, nk: nkruntime.Nakama): { userId: string; roles: string[] } {
  var userId = rxRequireUser(ctx);
  var roles = rxRolesOf(ctx, nk, userId);
  if (roles.length === 0) throw rxError(ERR.PERMISSION, 'staff only');
  return { userId: userId, roles: roles };
}

function rpcAdminMe(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var roles = rxRolesOf(ctx, nk, userId);
  var acc = nk.accountGetId(userId);
  var customId = String(acc.customId || '');
  var staff = customId.indexOf('staff:') === 0 ? stRead(nk, customId.slice(6)) : null;
  return JSON.stringify({
    userId: userId, username: acc.user.username, email: staff ? staff.value.email : acc.email, name: staff ? staff.value.name || '' : '',
    staff: !!staff, roles: roles, coins: rxBalance(nk, userId),
  });
}

// Who is in the users table: a person who signed up (with email or Google), a visitor who only
// opened the app, or an account our own checks made.
var AD_KIND: { [k: string]: string } = {
  real: "email IS NOT NULL AND email <> '' AND email NOT LIKE '%@rivalx.test'",
  guest: "(email IS NULL OR email = '') AND username LIKE 'guest\\_%'",
  test: "email LIKE '%@rivalx.test'",
  all: 'TRUE',
};

function rpcAdminOverview(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  adStaff(ctx, nk);
  var bank = bankStatus(nk);
  var users = nk.sqlQuery(
    "SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE create_time > now() - interval '1 day') AS today, COUNT(*) FILTER (WHERE disable_time > '1970-01-02') AS banned FROM users WHERE id <> $1 AND (custom_id IS NULL OR custom_id NOT LIKE 'staff:%') AND " + AD_KIND['real'],
    [RX.SYSTEM_USER]
  )[0];
  var counts: { [k: string]: number } = { open: 0, live: 0, disputed: 0, resolved: 0, cancelled: 0, void: 0 };
  var held = 0;
  var cursor: string | undefined = undefined;
  for (var page = 0; page < 20; page++) {
    var res = nk.storageList(RX.SYSTEM_USER, CH_COLLECTION, 100, cursor);
    var objs = res.objects || [];
    for (var i = 0; i < objs.length; i++) {
      var ch = objs[i].value as Challenge;
      counts[ch.status] = (counts[ch.status] || 0) + 1;
      if (ch.status === 'open') held += ch.stake;
      if (ch.status === 'live' || ch.status === 'disputed') held += ch.stake * 2;
    }
    if (!res.cursor) break;
    cursor = res.cursor;
  }
  var matches = nk.matchList(100, true, null, null, null, '');
  var recent = nk.storageList(RX.SYSTEM_USER, TR_AUDIT, 10).objects || [];
  var recentOut: any[] = [];
  for (var r = 0; r < recent.length; r++) recentOut.push(recent[r].value);
  return JSON.stringify({
    bank: bank,
    users: { total: Number(users['total']), today: Number(users['today']), banned: Number(users['banned']) },
    challenges: counts,
    challengeEscrow: held,
    liveMatches: matches.length,
    recent: recentOut,
  });
}

function rpcBankMint(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var by = rxRequireRole(ctx, nk, 'owner');
  var req = rxParse(payload);
  var amount = Number(req.amount);
  if (!(amount > 0) || amount !== Math.floor(amount) || amount > 100000000) throw rxError(ERR.INVALID, 'amount must be a whole number from 1 to 100,000,000');
  var note = String(req.note || '').substr(0, 200);
  if (note.replace(/\s/g, '').length < 3) throw rxError(ERR.INVALID, 'a note explaining the reason is required');
  var requestId = String(req.requestId || '');
  var prev = adClaim(nk, requestId, by);
  if (prev) return JSON.stringify({ duplicate: true, bank: prev });
  try {
    bankMove(nk, [], { reason: 'mint', by: by, note: note, requestId: requestId }, { supply: amount, reserve: amount });
  } catch (e) {
    adFree(nk, requestId);
    throw e;
  }
  var bank = bankStatus(nk);
  adAudit(nk, ctx, 'mint', { amount: amount, note: note, requestId: requestId, balanceAfter: bank.reserve });
  adDone(nk, requestId, by, bank);
  logger.info('mint %d by %s (%s)', amount, by, note);
  return JSON.stringify({ duplicate: false, bank: bank });
}

// Takes coins nobody holds out of the currency: the budget and the supply go down together. Players'
// money is never touched here; to take that, treasury_take names one player and tells him why.
function rpcBankBurn(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var by = rxRequireRole(ctx, nk, 'owner');
  var req = rxParse(payload);
  var amount = Number(req.amount);
  if (!(amount > 0) || amount !== Math.floor(amount)) throw rxError(ERR.INVALID, 'amount must be a whole number');
  var note = String(req.note || '').replace(/[\u0000-\u001f<>]/g, '').substr(0, 200);
  if (note.replace(/\s/g, '').length < 3) throw rxError(ERR.INVALID, 'a note explaining the reason is required');
  if (bankStatus(nk).reserve < amount) throw rxError(ERR.FAILED_PRECONDITION, 'the budget does not have that many coins');
  var requestId = String(req.requestId || '');
  var prev = adClaim(nk, requestId, by);
  if (prev) return JSON.stringify({ duplicate: true, bank: prev });
  try {
    bankMove(nk, [], { reason: 'burn', by: by, note: note, requestId: requestId }, { supply: -amount, reserve: -amount, burnedTotal: amount });
  } catch (e) {
    adFree(nk, requestId);
    throw e;
  }
  var bank = bankStatus(nk);
  adAudit(nk, ctx, 'burn', { amount: -amount, note: note, requestId: requestId, balanceAfter: bank.reserve });
  adDone(nk, requestId, by, bank);
  logger.info('burn %d by %s (%s)', amount, by, note);
  return JSON.stringify({ duplicate: false, bank: bank });
}

// Who holds the coins that are out: everybody with a balance, the largest first.
function rpcBankHolders(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'treasurer');
  var bots = botList(nk), isBot: { [id: string]: boolean } = {};
  for (var b = 0; b < bots.length; b++) isBot[bots[b].id] = true;
  var coins = "COALESCE((wallet::jsonb->>'" + RX.CURRENCY + "')::bigint,0)";
  var rows = nk.sqlQuery('SELECT id, username, custom_id, ' + coins + ' AS coins FROM users WHERE id <> $1 AND ' + coins + ' > 0 ORDER BY coins DESC, id', [RX.SYSTEM_USER]);
  var sums: { [k: string]: number } = { player: 0, bot: 0, staff: 0 };
  var out: any[] = [];
  for (var i = 0; i < rows.length; i++) {
    var id = String(rows[i]['id']), n = Number(rows[i]['coins']) || 0;
    var kind = isBot[id] ? 'bot' : String(rows[i]['custom_id'] || '').indexOf('staff:') === 0 ? 'staff' : 'player';
    sums[kind] += n;
    if (out.length < 100) out.push({ userId: id, username: rows[i]['username'], coins: n, kind: kind });
  }
  return JSON.stringify({ sums: sums, count: rows.length, holders: out });
}

function rpcBankStatus(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  adStaff(ctx, nk);
  return JSON.stringify(bankStatus(nk));
}

function rpcAdminUserSearch(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var me = adStaff(ctx, nk);
  var req = rxParse(payload);
  var q = String(req.query || '').replace(/^\s+|\s+$/g, '');
  // a search looks everywhere; the plain list shows the people who have an account
  var kind = String(req.kind || (q ? 'all' : 'real'));
  if (rxIndexOf(['real', 'guest', 'test', 'all'], kind) === -1) throw rxError(ERR.INVALID, 'no such filter');
  var like = '%' + q.replace(/[%_\\]/g, '\\$&') + '%'; // match _ and % literally
  var rows = nk.sqlQuery(
    "SELECT id, username, email, COALESCE((wallet::jsonb->>'" + RX.CURRENCY + "')::bigint,0) AS coins, disable_time > '1970-01-02' AS banned, create_time " +
      'FROM users WHERE id <> $1 AND (custom_id IS NULL OR custom_id NOT LIKE \'staff:%\') AND ' + AD_KIND[kind] + ' AND ($2 = \'\' OR username ILIKE $3 OR email ILIKE $3 OR id::text = $2) ORDER BY create_time DESC LIMIT 60',
    [RX.SYSTEM_USER, q, like]
  );
  var out: any[] = [];
  var showEmail = rxIndexOf(me.roles, 'distributor') === -1 || me.roles.length > 1;
  for (var i = 0; i < rows.length; i++) {
    out.push({
      userId: String(rows[i]['id']),
      username: rows[i]['username'],
      email: showEmail ? rows[i]['email'] : '',
      coins: Number(rows[i]['coins']),
      banned: rows[i]['banned'] === true,
      verified: !!rows[i]['email'] && axIsVerified(nk, String(rows[i]['id'])),
      createdAt: rows[i]['create_time'],
    });
  }
  var n = nk.sqlQuery(
    'SELECT COUNT(*) FILTER (WHERE ' + AD_KIND['real'] + ') AS a, COUNT(*) FILTER (WHERE ' + AD_KIND['guest'] + ') AS b, COUNT(*) FILTER (WHERE ' + AD_KIND['test'] + ") AS c FROM users WHERE id <> $1 AND (custom_id IS NULL OR custom_id NOT LIKE 'staff:%')",
    [RX.SYSTEM_USER]
  )[0];
  return JSON.stringify({ users: out, counts: { real: Number(n['a']), guest: Number(n['b']), test: Number(n['c']) } });
}

function rpcAdminUserGet(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var me = adStaff(ctx, nk);
  if (!rxHasRole(ctx, nk, me.userId, 'treasurer') && !rxHasRole(ctx, nk, me.userId, 'referee')) throw rxError(ERR.PERMISSION, 'treasurers and referees only');
  var req = rxParse(payload);
  var user = trFindUser(nk, String(req.query || req.userId || ''));
  var acc = nk.accountGetId(user.userId);
  var priv = axAccount(nk, user.userId).value;
  var check = trVerifyWallet(nk, user.userId);
  var mine: any[] = [];
  var objs = chFind(nk, "value->>'creatorId' = $1 OR value->>'opponentId' = $1", [user.userId], 100);
  for (var i = 0; i < objs.length; i++) {
    var ch = objs[i].ch;
    if (ch.creatorId === user.userId || ch.opponentId === user.userId) mine.push(chView(ch, me.userId, true));
  }
  var banned = nk.sqlQuery("SELECT disable_time > '1970-01-02' AS b FROM users WHERE id = $1", [user.userId]);
  var held = 0; // this player's own entries that are in play or waiting right now
  var holding = chFind(nk, "value->>'status' IN ('open', 'live', 'disputed') AND (value->>'creatorId' = $1 OR value->>'opponentId' = $1)", [user.userId], 50);
  for (var h = 0; h < holding.length; h++) held += Number(holding[h].ch.stake) || 0;
  return JSON.stringify({
    held: held,
    userId: user.userId,
    username: user.username,
    email: acc.email,
    emailVerified: priv['emailVerified'] === true,
    emailProof: String(priv['proof'] || ''), // '' = made while the server gave its codes away: never proven
    phone: priv['phone'] || '',
    createdAt: user.createTime,
    banned: banned.length > 0 && banned[0]['b'] === true,
    roles: rxRolesOf(ctx, nk, user.userId),
    creator: wlIsCreator(nk, user.userId),
    walletId: wlEnsureId(nk, user.userId),
    frozen: wlFrozen(nk, user.userId),
    coins: check.balance,
    verified: check.ok,
    ledgerSum: check.ledgerSum,
    ledgerEntries: check.entries,
    trust: rxTrust(nk, user.userId).trust,
    recent: trRecent(nk, user.userId, 30),
    challenges: mine,
  });
}

function rpcAdminUserBan(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var by = rxRequireRole(ctx, nk, 'referee');
  var req = rxParse(payload);
  var user = trFindUser(nk, String(req.userId || ''));
  if (user.userId === by) throw rxError(ERR.INVALID, 'you cannot ban yourself');
  var note = String(req.note || '').substr(0, 200);
  if (note.replace(/\s/g, '').length < 3) throw rxError(ERR.INVALID, 'a note explaining the reason is required');
  if (req.banned === true) nk.usersBanId([user.userId]);
  else nk.usersUnbanId([user.userId]);
  adAudit(nk, ctx, req.banned === true ? 'ban' : 'unban', { userId: user.userId, username: user.username, note: note });
  return JSON.stringify({ userId: user.userId, banned: req.banned === true });
}

function rpcAdminChallenges(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var by = rxRequireRole(ctx, nk, 'referee');
  var req = rxParse(payload);
  var status = String(req.status || '');
  var game = String(req.game || '');
  var q = String(req.query || '').toLowerCase();
  var out: any[] = [];
  var cursor: string | undefined = undefined;
  for (var page = 0; page < 20; page++) {
    var res = nk.storageList(RX.SYSTEM_USER, CH_COLLECTION, 100, cursor);
    var objs = res.objects || [];
    for (var i = 0; i < objs.length; i++) {
      var ch = objs[i].value as Challenge;
      if (status && ch.status !== status) continue;
      if (game && ch.game !== game) continue;
      if (q && ch.id.indexOf(q) !== 0 && ch.creatorName.toLowerCase().indexOf(q) === -1 && String(ch.opponentName || '').toLowerCase().indexOf(q) === -1) continue;
      out.push(chView(ch, by, true));
    }
    if (!res.cursor) break;
    cursor = res.cursor;
  }
  out.sort(function (a, b) {
    return b.createdAt - a.createdAt;
  });
  return JSON.stringify({ challenges: out.slice(0, 200) });
}

function rpcAdminMatches(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'referee');
  var list = nk.matchList(100, true, null, null, null, '');
  var out: any[] = [];
  for (var i = 0; i < list.length; i++) {
    var label: any = {};
    try {
      label = JSON.parse(list[i].label || '{}');
    } catch (e) {}
    out.push({ matchId: list[i].matchId, size: list[i].size, game: label.game || '', stake: label.stake || 0 });
  }
  return JSON.stringify({ matches: out });
}

function rpcRolesGet(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'owner');
  var objs = nk.storageRead([{ collection: 'admin', key: 'roles', userId: RX.SYSTEM_USER }]);
  var stored = objs.length > 0 ? objs[0].value : {};
  var fromEnv: { [role: string]: string[] } = {};
  for (var i = 0; i < ROLE_NAMES.length; i++) {
    var r = ROLE_NAMES[i];
    fromEnv[r] = ((ctx.env && ctx.env[ROLE_ENV[r]]) || '').split(',').filter(function (x) {
      return x.replace(/\s/g, '') !== '';
    });
  }
  return JSON.stringify({ roles: ROLE_NAMES, stored: stored, fromServerSettings: fromEnv });
}

function rpcRolesSet(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'owner');
  var req = rxParse(payload);
  var role = String(req.role || '');
  if (rxIndexOf(ROLE_NAMES, role) === -1) throw rxError(ERR.INVALID, 'unknown role');
  var entries: string[] = [];
  var raw = req.entries || [];
  for (var i = 0; i < raw.length && i < 100; i++) {
    var v = String(raw[i]).replace(/\s/g, '').toLowerCase();
    if (v && rxIndexOf(entries, v) === -1) entries.push(v);
  }
  var objs = nk.storageRead([{ collection: 'admin', key: 'roles', userId: RX.SYSTEM_USER }]);
  var stored = objs.length > 0 ? objs[0].value : {};
  stored[role] = entries;
  nk.storageWrite([{ collection: 'admin', key: 'roles', userId: RX.SYSTEM_USER, value: stored, version: objs.length > 0 ? objs[0].version : '*', permissionRead: 0, permissionWrite: 0 }]);
  adAudit(nk, ctx, 'roles', { note: role + ': ' + entries.join(', ') });
  return JSON.stringify({ role: role, entries: entries });
}

// Streamers and tournament hosts: give UT from their own balance (never from the reserve).
function rpcGiftSend(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var by = rxRequireRole(ctx, nk, 'distributor');
  var req = rxParse(payload);
  var amount = Number(req.amount);
  if (!(amount > 0) || amount !== Math.floor(amount) || amount > RX.TREASURY_MAX_PER_GRANT) throw rxError(ERR.INVALID, 'amount must be a whole number within the limit');
  var note = String(req.note || '').substr(0, 200);
  if (note.replace(/\s/g, '').length < 3) throw rxError(ERR.INVALID, 'a note explaining the reason is required');
  var target = trFindUser(nk, String(req.to || ''));
  if (target.userId === by) throw rxError(ERR.INVALID, 'you cannot send to yourself');
  if (!axIsVerified(nk, target.userId)) throw rxError(ERR.FAILED_PRECONDITION, 'that player has not verified their email');
  var requestId = String(req.requestId || '');
  var prev = adClaim(nk, requestId, by);
  if (prev) return JSON.stringify({ duplicate: true, entry: prev });
  var receipt: { [k: string]: any };
  try {
    // a streamer's gift moves like any transfer and gets the same receipt
    receipt = wlMove(nk, by, target.userId, amount, note, 'gift', requestId);
  } catch (e) {
    adFree(nk, requestId);
    throw rxError(ERR.FAILED_PRECONDITION, 'not enough coins in your balance');
  }
  var entry = { kind: 'distributor_gift', amount: amount, userId: target.userId, username: target.username, walletId: receipt['to']['walletId'], tx: receipt['tx'], note: note, requestId: requestId, balanceAfter: rxBalance(nk, by) };
  adAudit(nk, ctx, 'distributor_gift', entry);
  adDone(nk, requestId, by, entry);
  return JSON.stringify({ duplicate: false, entry: entry, receipt: receipt });
}
