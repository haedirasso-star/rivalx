// The channel's own video: what the TOTV channel plays in the app while nothing is on air.
// The dashboard uploads it in small base64 parts (or gives an https link); the app fetches the
// parts once, keeps the file on the phone and plays it from there.

var CV_COLLECTION = 'channel_video';
var CV_PART_MAX = 246000; // base64 characters in one part (180 KB of video), under the default request limit
var CV_PARTS_MAX = 171; // 30 MB

interface ChannelVideo {
  on: boolean;
  title: string;
  id: string; // the uploaded file ('' = none)
  parts: number;
  size: number;
  url: string; // or a link
}

function cvRead(nk: nkruntime.Nakama, key: string): any {
  var r = nk.storageRead([{ collection: CV_COLLECTION, key: key, userId: RX.SYSTEM_USER }]);
  return r.length ? r[0].value : null;
}
function cvWrite(nk: nkruntime.Nakama, key: string, value: { [k: string]: any }): void {
  nk.storageWrite([{ collection: CV_COLLECTION, key: key, userId: RX.SYSTEM_USER, value: value, permissionRead: 0, permissionWrite: 0 }]);
}
function cvMeta(nk: nkruntime.Nakama): ChannelVideo {
  return cvRead(nk, 'meta') || { on: false, title: '', id: '', parts: 0, size: 0, url: '' };
}
function cvDrop(nk: nkruntime.Nakama, id: string, parts: number): void {
  for (var i = 0; i < parts; i++) {
    try {
      nk.storageDelete([{ collection: CV_COLLECTION, key: id + '_' + i, userId: RX.SYSTEM_USER }]);
    } catch (e) {
      // already gone
    }
  }
}

function rpcChannelGet(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireUser(ctx);
  return JSON.stringify(cvMeta(nk));
}

// One part of the video that is switched on.
function rpcChannelPart(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireUser(ctx);
  var req = rxParse(payload);
  var m = cvMeta(nk);
  var n = Number(req.n);
  if (!m.on || !m.id || m.id !== String(req.id || '') || !(n >= 0 && n < m.parts) || n !== Math.floor(n)) throw rxError(ERR.NOT_FOUND, 'no such part');
  var p = cvRead(nk, m.id + '_' + n);
  if (!p) throw rxError(ERR.NOT_FOUND, 'no such part');
  return JSON.stringify({ d: p.d });
}

// Parts come one after the other; a new upload replaces one that was left unfinished.
function rpcChannelPut(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'content');
  var req = rxParse(payload);
  var id = String(req.id || ''), n = Number(req.n), d = String(req.d || '');
  if (!/^[a-z0-9]{8,24}$/.test(id)) throw rxError(ERR.INVALID, 'bad upload id');
  if (!(n >= 0 && n < CV_PARTS_MAX) || n !== Math.floor(n)) throw rxError(ERR.INVALID, 'video too large');
  if (!d || d.length > CV_PART_MAX || !/^[A-Za-z0-9+\/]+=*$/.test(d)) throw rxError(ERR.INVALID, 'bad video part');
  var up = cvRead(nk, 'upload');
  if (cvMeta(nk).id === id) throw rxError(ERR.INVALID, 'bad upload id');
  if (n === 0) {
    // an mp4/mov file has "ftyp" at byte 4, which reads like this in base64
    if (!/^.{6}Z0eX[A-D]/.test(d)) throw rxError(ERR.INVALID, 'send an MP4 video');
    if (up && up.id !== id) cvDrop(nk, up.id, up.got);
    up = { id: id, got: 0 };
  }
  if (!up || up.id !== id || n > up.got) throw rxError(ERR.FAILED_PRECONDITION, 'parts must come in order');
  cvWrite(nk, id + '_' + n, { d: d });
  cvWrite(nk, 'upload', { id: id, got: Math.max(up.got, n + 1) });
  return JSON.stringify({ ok: true });
}

// Title, on/off, and which video: a finished upload, a link, or none.
function rpcChannelSave(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'content');
  var req = rxParse(payload);
  var cur = cvMeta(nk);
  var title = String(req.title || '').trim();
  if (title.length > 80) throw rxError(ERR.INVALID, 'the title is up to 80 letters');
  var url = String(req.url || '').trim();
  if (!ctHttpsOrEmpty(url)) throw rxError(ERR.INVALID, 'the video must be an https link');
  var id = url ? '' : String(req.id || '');
  var out: ChannelVideo = { on: req.on === true, title: title, id: id, parts: 0, size: 0, url: url };
  if (id && id === cur.id) {
    out.parts = cur.parts;
    out.size = cur.size;
  } else if (id) {
    var up = cvRead(nk, 'upload');
    if (!up || up.id !== id || up.got !== Number(req.parts)) throw rxError(ERR.FAILED_PRECONDITION, 'the video did not finish uploading');
    out.parts = up.got;
    out.size = Math.max(0, Math.floor(Number(req.size)) || 0);
  }
  if (out.on && !id && !url) throw rxError(ERR.INVALID, 'pick a video first');
  cvWrite(nk, 'meta', out);
  if (id && id !== cur.id) nk.storageDelete([{ collection: CV_COLLECTION, key: 'upload', userId: RX.SYSTEM_USER }]);
  if (cur.id && cur.id !== id) cvDrop(nk, cur.id, cur.parts);
  if (cur.url && cur.url !== url) cbDropUrl(ctx, nk, logger, cur.url);
  adAudit(nk, ctx, 'content', { note: 'channel video ' + (out.on ? 'on' : 'off') + (title ? ': ' + title : '') });
  return JSON.stringify(out);
}
