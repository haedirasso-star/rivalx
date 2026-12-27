// Updates of the Android app: every build waits on the site, and reaches the players only once
// the owner sends it from the dashboard. The app asks here when it opens.

var UP = { KEY: 'update', SITES: ['https://totv.online/download/', 'https://cdn.totv.app/rivalx/'] };

function upRead(nk: nkruntime.Nakama): { now: any; version: string } {
  var r = nk.storageRead([{ collection: 'content', key: UP.KEY, userId: RX.SYSTEM_USER }]);
  return r.length ? { now: (r[0].value as any).now || null, version: r[0].version } : { now: null, version: '*' };
}

// {now: null | {code, name, notes, force, files: {arm64: {file, size}, all: {file, size}}, sites}}
function rpcAppUpdate(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireUser(ctx);
  var kept = String(nk.localcacheGet('app_update', '') || '');
  if (!kept) {
    var now = upRead(nk).now;
    kept = JSON.stringify({ now: now, sites: UP.SITES });
    nk.localcachePut('app_update', kept, 300);
  }
  return kept;
}

// {} what the players are offered; {send: {code, name, notes, force, files}} offers a build;
// {stop: true} offers nothing any more.
function rpcAdminUpdate(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'owner');
  var q = rxParse(payload || '{}'), cur = upRead(nk), now = cur.now;
  if (q.send || q.stop === true) {
    now = null;
    if (q.send) {
      var s = q.send, code = Number(s.code), files: any = {};
      if (!(code > 0) || code !== Math.floor(code) || code > 100000000) throw rxError(ERR.INVALID, 'which build?');
      if (cur.now && code < Number(cur.now.code)) throw rxError(ERR.INVALID, 'an older build cannot replace a newer one');
      ['arm64', 'all'].forEach(function (k) {
        var f = (s.files || {})[k] || {}, size = Number(f.size);
        // a name only, from the two sites of the app: nothing sent here can point anywhere else
        if (!/^RivalX[A-Za-z0-9_.-]{0,40}\.apk$/.test(String(f.file)) || !(size > 1000000) || size > 300000000 || size !== Math.floor(size)) throw rxError(ERR.INVALID, 'the files of this build are not right');
        files[k] = { file: String(f.file), size: size };
      });
      now = { code: code, name: String(s.name || '').substr(0, 20), notes: String(s.notes || '').trim().substr(0, 600), force: s.force === true, files: files, at: Date.now() };
    }
    try {
      nk.storageWrite([{ collection: 'content', key: UP.KEY, userId: RX.SYSTEM_USER, value: { now: now }, version: cur.version, permissionRead: 0, permissionWrite: 0 }]);
    } catch (e) {
      throw rxError(ERR.ABORTED, 'try again');
    }
    nk.localcacheDelete('app_update');
    adAudit(nk, ctx, 'content', { note: now ? 'app update ' + now.name + ' (' + now.code + ')' + (now.force ? ' required' : '') : 'app update stopped' });
  }
  return JSON.stringify({ now: now });
}
