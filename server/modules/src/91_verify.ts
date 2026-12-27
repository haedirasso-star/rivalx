// Account verification, like the check mark on TikTok. A signed-in player asks for it from their
// account page with their platform, link and followers; the owner looks at it in the dashboard
// and approves or rejects. A verified account shows the check next to its name and is a
// celebrity: it can buy points in the app and give them to players.

var VF_REQ = 'rx_verify';
var VF_PLATFORMS = ['tiktok', 'youtube', 'instagram', 'snapchat', 'facebook', 'x', 'twitch', 'kick', 'other'];

function vfState(nk: nkruntime.Nakama, userId: string): { [k: string]: any } {
  var m = wlMeta(nk, userId).value;
  return { status: m['creator'] === true ? 'approved' : (m['verifyStatus'] as string) || 'none', note: m['verifyNote'] || '' };
}

function vfSetMeta(nk: nkruntime.Nakama, userId: string, fields: { [k: string]: any }): void {
  for (var attempt = 0; attempt < 5; attempt++) {
    var meta = wlMeta(nk, userId);
    for (var k in fields) meta.value[k] = fields[k];
    try {
      wlWriteMeta(nk, userId, meta.value, meta.version);
      return;
    } catch (e) {}
  }
  throw rxError(ERR.ABORTED, 'busy, try again');
}

function rpcVerifyStatus(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  return JSON.stringify(vfState(nk, userId));
}

function rpcVerifyRequest(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  rxRequireVerified(nk, userId);
  var st = vfState(nk, userId);
  if (st['status'] === 'approved') throw rxError(ERR.FAILED_PRECONDITION, 'already verified');
  if (st['status'] === 'pending') throw rxError(ERR.FAILED_PRECONDITION, 'your request is being reviewed');
  var req = rxParse(payload);
  var platform = String(req.platform || '');
  if (rxIndexOf(VF_PLATFORMS, platform) === -1) throw rxError(ERR.INVALID, 'choose a platform');
  var link = String(req.link || '').replace(/^\s+|\s+$/g, '');
  if (!/^https?:\/\/[^\s<>"]{4,200}$/.test(link) && !/^@?[A-Za-z0-9_.]{2,40}$/.test(link)) throw rxError(ERR.INVALID, 'write your account link or @name');
  var followers = Math.floor(Number(req.followers) || 0);
  if (followers < 0 || followers > 2000000000) throw rxError(ERR.INVALID, 'followers');
  var name = String(req.name || '').replace(/[\u0000-\u001f<>]/g, '').substr(0, 60);
  var note = String(req.note || '').replace(/[\u0000-\u001f<>]/g, ' ').substr(0, 300);
  var at = Date.now();
  var acc = nk.accountGetId(userId);
  var request = {
    userId: userId,
    username: acc.user.username,
    email: acc.email || '',
    walletId: wlEnsureId(nk, userId),
    platform: platform,
    link: link,
    followers: followers,
    name: name,
    note: note,
    at: at,
    status: 'pending',
  };
  nk.storageWrite([{ collection: VF_REQ, key: String(9999999999999 - at) + '_' + userId, userId: RX.SYSTEM_USER, value: request, permissionRead: 0, permissionWrite: 0 }]);
  vfSetMeta(nk, userId, { verifyStatus: 'pending', verifyNote: '' });
  alTell(ctx, nk, logger, 'verify', 'طلب توثيق', request.username + ' طلب علامة التوثيق');
  return JSON.stringify({ status: 'pending' });
}

function rpcAdminVerifyList(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  wlRequireMoneyStaff(ctx, nk);
  var req = rxParse(payload);
  var status = String(req.status || '');
  var out: any[] = [];
  var pending = 0;
  var cursor: string | undefined = undefined;
  for (var page = 0; page < 10; page++) {
    var res = nk.storageList(RX.SYSTEM_USER, VF_REQ, 100, cursor);
    var objs = res.objects || [];
    for (var i = 0; i < objs.length; i++) {
      var v = objs[i].value;
      if (v['status'] === 'pending') pending++;
      if (status && v['status'] !== status) continue;
      if (out.length < 80) {
        var row: { [k: string]: any } = {};
        for (var k in v) row[k] = v[k];
        row['key'] = objs[i].key;
        out.push(row);
      }
    }
    cursor = res.cursor || undefined;
    if (!cursor) break;
  }
  return JSON.stringify({ requests: out, pending: pending });
}

function rpcAdminVerifyResolve(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  wlRequireMoneyStaff(ctx, nk);
  var req = rxParse(payload);
  var key = String(req.key || '');
  var objs = nk.storageRead([{ collection: VF_REQ, key: key, userId: RX.SYSTEM_USER }]);
  if (objs.length === 0) throw rxError(ERR.NOT_FOUND, 'no such request');
  var v = objs[0].value;
  if (v['status'] !== 'pending') throw rxError(ERR.FAILED_PRECONDITION, 'this request was already handled');
  var approve = req.approve === true;
  var note = String(req.note || '').replace(/[\u0000-\u001f<>]/g, ' ').substr(0, 200);
  if (!approve && note.replace(/\s/g, '').length < 3) throw rxError(ERR.INVALID, 'write why it is rejected');
  v['status'] = approve ? 'approved' : 'rejected';
  v['resolvedBy'] = ctx.username || '';
  v['resolvedAt'] = Date.now();
  v['resolveNote'] = note;
  try {
    nk.storageWrite([{ collection: VF_REQ, key: key, userId: RX.SYSTEM_USER, value: v, version: objs[0].version, permissionRead: 0, permissionWrite: 0 }]);
  } catch (e) {
    throw rxError(ERR.ABORTED, 'someone else is handling this request');
  }
  var userId = v['userId'] as string;
  vfSetMeta(nk, userId, approve ? { creator: true, verifyStatus: 'approved', verifyNote: '' } : { verifyStatus: 'rejected', verifyNote: note });
  adAudit(nk, ctx, approve ? 'creator_on' : 'verify_reject', { userId: userId, username: v['username'], note: approve ? v['platform'] + ' ' + v['link'] : note });
  try {
    rxNotify(nk, userId, 'verify', { status: v['status'], note: note }, 102, null, true);
  } catch (e) {}
  return JSON.stringify({ ok: true, status: v['status'] });
}
