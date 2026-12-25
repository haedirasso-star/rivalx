// Long channel videos (up to 2 GB). The dashboard sends the file straight from the browser to the
// Cloudflare R2 bucket with addresses this server signs; the "Channel video" workflow then makes
// 1080p, 720p and 480p from it and tells the server, which puts the link into channel_video/meta.
// Runtime variables (secrets, Render > Environment): R2_ACCOUNT_ID, R2_ACCESS_KEY_ID,
// R2_SECRET_ACCESS_KEY, R2_BUCKET, R2_PUBLIC_URL. The workflow proves itself with the same
// R2_SECRET_ACCESS_KEY, which it never sends.

var CB_PART = 16 * 1024 * 1024;
var CB_MAX = 2 * 1024 * 1024 * 1024;
var CB_DIR = 'rivalx/channel/';
var CB_SIZES = ['1080', '720', '480'];

interface CbBucket { host: string; base: string; id: string; secret: string; bucket: string; pub: string; }
interface CbJob {
  id: string;
  title: string;
  size: number;
  parts: number;
  upload: string;
  st: string; // up, wait, work, done, failed
  at: number;
}

// SHA-256 over bytes: the runtime's own HMAC takes the key as text only, and the signature needs
// each result as the key of the next.
var CB_K: number[] = [];
function cbSha(bytes: number[]): number[] {
  if (!CB_K.length) {
    var k: number[] = [];
    for (var c = 2; k.length < 64; c++) {
      var prime = true;
      for (var d = 2; d * d <= c; d++) if (c % d === 0) prime = false;
      if (prime) k.push(Math.floor((Math.pow(c, 1 / 3) % 1) * 4294967296) | 0);
    }
    CB_K = k;
  }
  var h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  var m = bytes.slice(0), len = bytes.length;
  m.push(128);
  while (m.length % 64 !== 56) m.push(0);
  m.push(0, 0, 0, 0, (len * 8) >>> 24, ((len * 8) >>> 16) & 255, ((len * 8) >>> 8) & 255, (len * 8) & 255);
  var w: number[] = [];
  function r(x: number, n: number): number { return (x >>> n) | (x << (32 - n)); }
  for (var at = 0; at < m.length; at += 64) {
    for (var i = 0; i < 64; i++) {
      if (i < 16) w[i] = (m[at + i * 4] << 24) | (m[at + i * 4 + 1] << 16) | (m[at + i * 4 + 2] << 8) | m[at + i * 4 + 3];
      else {
        var x = w[i - 15], y = w[i - 2];
        w[i] = (w[i - 16] + (r(x, 7) ^ r(x, 18) ^ (x >>> 3)) + w[i - 7] + (r(y, 17) ^ r(y, 19) ^ (y >>> 10))) | 0;
      }
    }
    var v = h.slice(0);
    for (var j = 0; j < 64; j++) {
      var t1 = (v[7] + (r(v[4], 6) ^ r(v[4], 11) ^ r(v[4], 25)) + ((v[4] & v[5]) ^ (~v[4] & v[6])) + CB_K[j] + w[j]) | 0;
      var t2 = ((r(v[0], 2) ^ r(v[0], 13) ^ r(v[0], 22)) + ((v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]))) | 0;
      v = [(t1 + t2) | 0, v[0], v[1], v[2], (v[3] + t1) | 0, v[4], v[5], v[6]];
    }
    for (var q = 0; q < 8; q++) h[q] = (h[q] + v[q]) | 0;
  }
  var out: number[] = [];
  for (var o = 0; o < 8; o++) out.push((h[o] >>> 24) & 255, (h[o] >>> 16) & 255, (h[o] >>> 8) & 255, h[o] & 255);
  return out;
}
function cbBytes(s: string): number[] {
  var out: number[] = [];
  for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 255);
  return out;
}
function cbHex(b: number[]): string {
  var s = '';
  for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
  return s;
}
function cbHmac(key: number[], text: string): number[] {
  var k = key.length > 64 ? cbSha(key) : key.slice(0), a: number[] = [], b: number[] = [];
  for (var i = 0; i < 64; i++) {
    a.push((k[i] || 0) ^ 0x36);
    b.push((k[i] || 0) ^ 0x5c);
  }
  return cbSha(b.concat(cbSha(a.concat(cbBytes(text)))));
}
function cbEnc(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, function (c) { return '%' + c.charCodeAt(0).toString(16).toUpperCase(); });
}

// An address that allows one thing, on one file, until it runs out (AWS signature 4, as R2 wants).
function cbSign(b: CbBucket, method: string, key: string, query: { [k: string]: string }, seconds: number, nowMs: number): string {
  var stamp = new Date(nowMs).toISOString().replace(/[-:]|\.\d+/g, ''), day = stamp.substr(0, 8), scope = day + '/auto/s3/aws4_request';
  var q: { [k: string]: string } = { 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': b.id + '/' + scope, 'X-Amz-Date': stamp, 'X-Amz-Expires': String(seconds), 'X-Amz-SignedHeaders': 'host' };
  for (var k in query) q[k] = query[k];
  var line = Object.keys(q).sort().map(function (n) { return cbEnc(n) + '=' + cbEnc(q[n]); }).join('&');
  var path = '/' + b.bucket + '/' + key;
  var asked = [method, path, line, 'host:' + b.host, '', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  var text = ['AWS4-HMAC-SHA256', stamp, scope, cbHex(cbSha(cbBytes(asked)))].join('\n');
  var sk = cbHmac(cbHmac(cbHmac(cbHmac(cbBytes('AWS4' + b.secret), day), 'auto'), 's3'), 'aws4_request');
  return b.base + path + '?' + line + '&X-Amz-Signature=' + cbHex(cbHmac(sk, text));
}

function cbBucket(ctx: nkruntime.Context): CbBucket | null {
  function get(n: string): string { return String((ctx.env && ctx.env[n]) || '').trim(); }
  var acc = get('R2_ACCOUNT_ID'), base = get('RIVALX_R2_BASE') || 'https://' + acc + '.r2.cloudflarestorage.com';
  var b: CbBucket = { base: base, host: base.replace(/^https?:\/\//, ''), id: get('R2_ACCESS_KEY_ID'), secret: get('R2_SECRET_ACCESS_KEY'), bucket: get('R2_BUCKET'), pub: get('R2_PUBLIC_URL').replace(/\/+$/, '') };
  return acc && b.id && b.secret && /^[a-z0-9.-]+$/.test(b.bucket) && /^https:\/\/[^\s?#]+$/.test(b.pub) ? b : null;
}
function cbNeed(ctx: nkruntime.Context): CbBucket {
  var b = cbBucket(ctx);
  if (!b) throw rxError(ERR.FAILED_PRECONDITION, 'the video storage is not set up');
  return b;
}
function cbAsk(nk: nkruntime.Nakama, logger: nkruntime.Logger, b: CbBucket, method: string, key: string, query: { [k: string]: string }, body: string): string {
  var res: nkruntime.HttpResponse;
  try {
    res = nk.httpRequest(cbSign(b, method.toUpperCase(), key, query, 600, Date.now()), method as nkruntime.RequestMethod, {}, body, 30000);
  } catch (e) {
    logger.error('channel storage: %s does not answer', method);
    throw rxError(ERR.FAILED_PRECONDITION, 'the video storage refused (no answer)');
  }
  // completing an upload can answer 200 with an error inside
  if (res.code >= 300 || res.body.indexOf('<Error>') >= 0) {
    var why = (/<Code>([A-Za-z]+)<\/Code>/.exec(res.body) || ['', String(res.code)])[1];
    logger.error('channel storage: %s answered %d %s', method, res.code, why);
    throw rxError(ERR.FAILED_PRECONDITION, 'the video storage refused (' + why + ')');
  }
  return res.body;
}
function cbTry(nk: nkruntime.Nakama, logger: nkruntime.Logger, b: CbBucket, key: string, query: { [k: string]: string }): void {
  try {
    cbAsk(nk, logger, b, 'delete', key, query, '');
  } catch (e) {
    // a file left behind does no harm
  }
}
// The three files behind a link this server made; other links are left alone.
function cbDropUrl(ctx: nkruntime.Context, nk: nkruntime.Nakama, logger: nkruntime.Logger, url: string): void {
  var b = cbBucket(ctx);
  if (!b || !url || url.indexOf(b.pub + '/' + CB_DIR) !== 0) return;
  var id = url.substr((b.pub + '/' + CB_DIR).length).split('/')[0];
  if (!/^[a-f0-9]{32}$/.test(id)) return;
  for (var i = 0; i < CB_SIZES.length; i++) cbTry(nk, logger, b, CB_DIR + id + '/' + CB_SIZES[i] + '.mp4', {});
}
function cbSource(id: string): string {
  return CB_DIR + id + '/source';
}
function cbPublic(j: CbJob | null): any {
  return j ? { st: j.st, title: j.title, size: j.size, at: j.at } : null;
}

// What the dashboard shows: is the storage there, and how far the last long video is.
function rpcChannelBig(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'content');
  return JSON.stringify({ ready: !!cbBucket(ctx), max: CB_MAX, job: cbPublic(cvRead(nk, 'big')) });
}

function rpcChannelBigStart(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'content');
  var b = cbNeed(ctx), req = rxParse(payload), size = Number(req.size), title = String(req.title || '').trim();
  if (!(size > 0) || size !== Math.floor(size) || size > CB_MAX) throw rxError(ERR.INVALID, 'the video is over 2 GB');
  if (title.length > 80) throw rxError(ERR.INVALID, 'the title is up to 80 letters');
  var id = nk.uuidv4().replace(/-/g, '');
  var got = /<UploadId>([^<]+)<\/UploadId>/.exec(cbAsk(nk, logger, b, 'post', cbSource(id), { uploads: '' }, ''));
  if (!got) throw rxError(ERR.FAILED_PRECONDITION, 'the video storage refused (no upload id)');
  var old: CbJob | null = cvRead(nk, 'big');
  if (old && old.st === 'up') cbTry(nk, logger, b, cbSource(old.id), { uploadId: old.upload });
  else if (old && old.st !== 'done') cbTry(nk, logger, b, cbSource(old.id), {});
  var job: CbJob = { id: id, title: title, size: size, parts: Math.ceil(size / CB_PART), upload: got[1], st: 'up', at: Date.now() };
  cvWrite(nk, 'big', job);
  var urls: string[] = [];
  for (var n = 1; n <= job.parts; n++) urls.push(cbSign(b, 'PUT', cbSource(id), { partNumber: String(n), uploadId: job.upload }, 86400, Date.now()));
  return JSON.stringify({ id: id, part: CB_PART, urls: urls });
}

// Every part is there: the bucket joins them, and the video waits for the three qualities.
function rpcChannelBigDone(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'content');
  var b = cbNeed(ctx), req = rxParse(payload);
  var job: CbJob | null = cvRead(nk, 'big');
  if (!job || job.id !== String(req.id || '')) throw rxError(ERR.FAILED_PRECONDITION, 'the video did not finish uploading');
  if (job.st !== 'up') return JSON.stringify({ job: cbPublic(job) });
  var list = cbAsk(nk, logger, b, 'get', cbSource(job.id), { uploadId: job.upload }, ''), size = 0, xml = '', n = 0;
  var parts = list.match(/<Part>[\s\S]*?<\/Part>/g) || [];
  for (var i = 0; i < parts.length; i++) {
    var no = /<PartNumber>(\d+)</.exec(parts[i]), tag = /<ETag>([^<]+)</.exec(parts[i]), sz = /<Size>(\d+)</.exec(parts[i]);
    if (!no || !tag || !sz || Number(no[1]) !== i + 1) break;
    n++;
    size += Number(sz[1]);
    xml += '<Part><PartNumber>' + no[1] + '</PartNumber><ETag>' + tag[1] + '</ETag></Part>';
  }
  if (n !== job.parts || size !== job.size) throw rxError(ERR.FAILED_PRECONDITION, 'the video did not finish uploading');
  cbAsk(nk, logger, b, 'post', cbSource(job.id), { uploadId: job.upload }, '<CompleteMultipartUpload>' + xml + '</CompleteMultipartUpload>');
  job.st = 'wait';
  job.at = Date.now();
  cvWrite(nk, 'big', job);
  adAudit(nk, ctx, 'content', { note: 'long channel video uploaded' + (job.title ? ': ' + job.title : '') });
  return JSON.stringify({ job: cbPublic(job) });
}

// The workflow signs "<what>:<id>:<unix seconds>" with the secret both sides know.
function cbWorker(ctx: nkruntime.Context, nk: nkruntime.Nakama, req: any, what: string): CbBucket {
  rxRequireUser(ctx);
  var b = cbNeed(ctx), t = Number(req.t);
  if (!(Math.abs(Date.now() / 1000 - t) < 300) || cbHex(cbHmac(cbBytes(b.secret), what + ':' + String(req.id || '') + ':' + t)) !== String(req.sig || '')) throw rxError(ERR.PERMISSION, 'the workflow key does not match');
  return b;
}
function rpcChannelJob(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var b = cbWorker(ctx, nk, rxParse(payload), 'job');
  var job: CbJob | null = cvRead(nk, 'big');
  // one that was started long ago and never answered is given out again
  if (!job || !(job.st === 'wait' || (job.st === 'work' && Date.now() - job.at > 4 * 3600000))) return '{}';
  job.st = 'work';
  job.at = Date.now();
  cvWrite(nk, 'big', job);
  var put: { [k: string]: string } = {};
  for (var i = 0; i < CB_SIZES.length; i++) put[CB_SIZES[i]] = cbSign(b, 'PUT', CB_DIR + job.id + '/' + CB_SIZES[i] + '.mp4', {}, 6 * 3600, Date.now());
  return JSON.stringify({ id: job.id, get: cbSign(b, 'GET', cbSource(job.id), {}, 6 * 3600, Date.now()), put: put });
}
function rpcChannelJobDone(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var req = rxParse(payload), ok = req.ok === true;
  var b = cbWorker(ctx, nk, req, ok ? 'done' : 'failed');
  var job: CbJob | null = cvRead(nk, 'big');
  if (!job || job.id !== req.id || job.st !== 'work') return '{}'; // another video was sent meanwhile
  job.st = ok ? 'done' : 'failed';
  job.at = Date.now();
  cvWrite(nk, 'big', job);
  cbTry(nk, logger, b, cbSource(job.id), {});
  if (ok) {
    var cur = cvMeta(nk);
    cvWrite(nk, 'meta', { on: true, title: job.title, id: '', parts: 0, size: 0, url: b.pub + '/' + CB_DIR + job.id + '/1080.mp4' });
    if (cur.id) cvDrop(nk, cur.id, cur.parts);
    cbDropUrl(ctx, nk, logger, cur.url);
  }
  return '{}';
}
