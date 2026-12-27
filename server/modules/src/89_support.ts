// Customer support: a player asks to be called back (phone number and the problem in a few
// words); the team sees the requests in the dashboard and marks them done.

var SP_COLLECTION = 'support';
var SP_MAX_OPEN = 3;

function rpcSupportCallback(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  if (rxIsGuest(nk, userId)) throw rxError(ERR.PERMISSION, 'verify your email first');
  var req = rxParse(payload);
  var phone = String(req.phone || '').replace(/[\s\-()]/g, '');
  if (!/^\+?[0-9]{7,15}$/.test(phone)) throw rxError(ERR.INVALID, 'phone number looks wrong');
  var problem = String(req.problem || '').replace(/\s+/g, ' ').trim();
  if (problem.length < 5 || problem.length > 500) throw rxError(ERR.INVALID, 'describe the problem in 5 to 500 letters');
  // a player can have only a few requests waiting
  var open = 0;
  var mine = nk.storageList(RX.SYSTEM_USER, SP_COLLECTION, 100, undefined);
  var objs = mine.objects || [];
  for (var i = 0; i < objs.length; i++) if (objs[i].value['userId'] === userId && objs[i].value['status'] === 'open') open++;
  if (open >= SP_MAX_OPEN) throw rxError(ERR.FAILED_PRECONDITION, 'you already have requests waiting; the team will call you');
  var id = nk.uuidv4();
  var acc = nk.accountGetId(userId);
  nk.storageWrite([
    {
      collection: SP_COLLECTION,
      key: Date.now() + '_' + id.slice(0, 8),
      userId: RX.SYSTEM_USER,
      value: { id: id, userId: userId, username: acc.user.username, phone: phone, problem: problem, status: 'open', at: Date.now() },
      permissionRead: 0,
      permissionWrite: 0,
    },
  ]);
  logger.info('support callback requested by %s', userId);
  alTell(ctx, nk, logger, 'support', 'طلب اتصال', acc.user.username + ': ' + problem);
  return JSON.stringify({ ok: true, id: id });
}

function spAll(nk: nkruntime.Nakama): { key: string; value: { [k: string]: any }; version: string }[] {
  var out: { key: string; value: { [k: string]: any }; version: string }[] = [];
  var cursor: string | undefined = undefined;
  do {
    var page = nk.storageList(RX.SYSTEM_USER, SP_COLLECTION, 100, cursor);
    var objs = page.objects || [];
    for (var i = 0; i < objs.length; i++) out.push({ key: objs[i].key, value: objs[i].value, version: objs[i].version });
    cursor = page.cursor || undefined;
  } while (cursor && out.length < 1000);
  return out;
}

function rpcAdminSupportList(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'referee');
  var all = spAll(nk);
  all.sort(function (a, b) {
    return (b.value['at'] || 0) - (a.value['at'] || 0);
  });
  var list: { [k: string]: any }[] = [];
  for (var i = 0; i < all.length && list.length < 200; i++) {
    var v = all[i].value;
    list.push({ key: all[i].key, username: v['username'], phone: v['phone'], problem: v['problem'], status: v['status'], at: v['at'], doneBy: v['doneBy'] || '' });
  }
  return JSON.stringify({ requests: list });
}

function rpcAdminSupportDone(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var staffId = rxRequireRole(ctx, nk, 'referee');
  var req = rxParse(payload);
  var key = String(req.key || '');
  var r = nk.storageRead([{ collection: SP_COLLECTION, key: key, userId: RX.SYSTEM_USER }]);
  if (!r.length) throw rxError(ERR.NOT_FOUND, 'request not found');
  var v = r[0].value;
  v['status'] = 'done';
  v['doneBy'] = nk.accountGetId(staffId).user.username;
  v['doneAt'] = Date.now();
  nk.storageWrite([{ collection: SP_COLLECTION, key: key, userId: RX.SYSTEM_USER, value: v, version: r[0].version, permissionRead: 0, permissionWrite: 0 }]);
  return JSON.stringify({ ok: true });
}
