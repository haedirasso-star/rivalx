// Long channel videos: a stand-in bucket that checks every signature with Node's own crypto.
import assert from 'node:assert';
import crypto from 'node:crypto';
import http from 'node:http';
import { rpc, call, player, treasurer, ok, passed } from './lib.mjs';

const SECRET = 'ci-secret-0123456789', files = {}, ups = {};
let refused = 0;
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const mac = (k, s) => crypto.createHmac('sha256', k).update(s).digest();
function signed(req, u) {
  const q = [...u.searchParams].filter(([k]) => k !== 'X-Amz-Signature').sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => enc(k) + '=' + enc(v)).join('&');
  const date = u.searchParams.get('X-Amz-Date'), [id, day, reg, svc, end] = (u.searchParams.get('X-Amz-Credential') || '').split('/');
  const text = ['AWS4-HMAC-SHA256', date, [day, reg, svc, end].join('/'), crypto.createHash('sha256').update([req.method, u.pathname, q, 'host:' + req.headers.host, '', 'host', 'UNSIGNED-PAYLOAD'].join('\n')).digest('hex')].join('\n');
  return id === 'ci-id' && mac(mac(mac(mac(mac('AWS4' + SECRET, day), reg), svc), end), text).toString('hex') === u.searchParams.get('X-Amz-Signature');
}
const srv = http.createServer((req, res) => {
  const body = [];
  req.on('data', (d) => body.push(d)).on('end', () => {
    const u = new URL(req.url, 'http://x'), buf = Buffer.concat(body), key = u.pathname, up = u.searchParams.get('uploadId');
    const say = (c, t = '') => { res.writeHead(c); res.end(t); };
    if (!signed(req, u)) { refused++; return say(403, '<Error><Code>SignatureDoesNotMatch</Code></Error>'); }
    if (req.method === 'POST' && u.searchParams.has('uploads')) { const id = 'Up+/=' + crypto.randomBytes(4).toString('hex'); ups[id] = {}; return say(200, `<R><UploadId>${id}</UploadId></R>`); }
    if (up && !ups[up]) return say(404, '<Error><Code>NoSuchUpload</Code></Error>');
    if (req.method === 'PUT' && up) { ups[up][u.searchParams.get('partNumber')] = buf; return say(200); }
    if (req.method === 'GET' && up) return say(200, '<L>' + Object.entries(ups[up]).map(([n, b]) => `<Part><PartNumber>${n}</PartNumber><ETag>&quot;${n}&quot;</ETag><Size>${b.length}</Size></Part>`).join('') + '</L>');
    if (req.method === 'POST' && up) { const ns = [...buf.toString().matchAll(/<PartNumber>(\d+)</g)].map((m) => m[1]); files[key] = Buffer.concat(ns.map((n) => ups[up][n])); delete ups[up]; return say(200, '<Done/>'); }
    if (req.method === 'DELETE') { if (up) delete ups[up]; else delete files[key]; return say(204); }
    if (req.method === 'PUT') { files[key] = buf; return say(200); }
    return files[key] ? say(200, files[key]) : say(404, '<Error><Code>NoSuchKey</Code></Error>');
  });
}).listen(8897);

const T = await treasurer(), tag = Date.now().toString(36), P = await player(`chb_${tag}@rivalx.test`, 'chb_' + tag);
const work = (what, id = '', key = SECRET, t = Math.floor(Date.now() / 1000)) => ({ id, t, sig: mac(key, `${what}:${id}:${t}`).toString('hex') });
const send = async (file, title) => {
  const s = await rpc(T, 'channel_big_start', { size: file.length, title });
  for (let i = 0; i < s.urls.length; i++) assert.strictEqual((await fetch(s.urls[i], { method: 'PUT', body: file.subarray(i * s.part, (i + 1) * s.part) })).status, 200);
  return s;
};
const convert = async () => {
  const j = await rpc(P, 'channel_job', work('job'));
  for (const u of Object.values(j.put)) assert.strictEqual((await fetch(u, { method: 'PUT', body: 'video' })).status, 200);
  await rpc(P, 'channel_job_done', { ...work('done', j.id), ok: true });
  return j;
};

assert.match((await call(P, 'channel_big_start', { size: 10 })).body.message, /contents only/);
assert.match((await call(P, 'channel_big')).body.message, /contents only/);
assert.match((await call(T, 'channel_big_start', { size: 3 * 1024 ** 3 })).body.message, /over 2 GB/);
assert.strictEqual((await rpc(T, 'channel_big')).ready, true);
const a = crypto.randomBytes(40 * 1024 * 1024 + 7);
const half = await rpc(T, 'channel_big_start', { size: a.length, title: 'x' });
assert.strictEqual((await fetch(half.urls[0], { method: 'PUT', body: a.subarray(0, half.part) })).status, 200);
assert.match((await call(T, 'channel_big_done', { id: half.id })).body.message, /did not finish/);
assert.deepStrictEqual(await rpc(P, 'channel_job', work('job')), {});
ok('only the content team, up to 2 GB, and an unfinished upload is not taken');

const s = await send(a, 'مباراة');
assert.strictEqual(s.urls.length, 3);
assert.strictEqual(Object.keys(ups).length, 1, 'the unfinished one is thrown away');
assert.strictEqual((await rpc(T, 'channel_big_done', { id: s.id })).job.st, 'wait');
assert(files[`/clips/rivalx/channel/${s.id}/source`].equals(a));
assert.strictEqual((await fetch(s.urls[0].replace(s.id, 'other'), { method: 'PUT', body: 'x' })).status, 403);
ok('the file reaches the bucket whole, and an address works for its own file only');

assert.match((await call(P, 'channel_job', work('job', '', 'wrong'))).body.message, /does not match/);
assert.match((await call(P, 'channel_job', work('job', '', SECRET, Math.floor(Date.now() / 1000) - 900))).body.message, /does not match/);
assert.match((await call(P, 'channel_job_done', { ...work('job', s.id), ok: true })).body.message, /does not match/);
const j = await convert();
assert.strictEqual(j.id, s.id);
const m = await rpc(P, 'channel_get');
assert.deepStrictEqual([m.on, m.title, m.url], [true, 'مباراة', `https://cdn.rivalx.test/rivalx/channel/${s.id}/1080.mp4`]);
assert.deepStrictEqual(Object.keys(files).map((f) => f.split('/').pop()).sort(), ['1080.mp4', '480.mp4', '720.mp4']);
assert.strictEqual((await rpc(T, 'channel_big')).job.st, 'done');
ok('the workflow alone takes it, and the app gets the three qualities');

const s2 = await send(a.subarray(0, 1000), 'ثاني');
await rpc(T, 'channel_big_done', { id: s2.id });
await convert();
assert(Object.keys(files).length === 3 && Object.keys(files).every((f) => f.includes(s2.id)), 'the old three are gone');
const s3 = await send(a.subarray(0, 1000), 'تالف');
await rpc(T, 'channel_big_done', { id: s3.id });
const j3 = await rpc(P, 'channel_job', work('job'));
await rpc(P, 'channel_job_done', { ...work('failed', j3.id), ok: false });
assert.strictEqual((await rpc(T, 'channel_big')).job.st, 'failed');
assert((await rpc(P, 'channel_get')).url.includes(s2.id), 'a broken file leaves the old video');
await rpc(T, 'channel_save', { on: false });
assert.strictEqual(Object.keys(files).length, 0);
ok('a new one replaces the old one, a broken one does not, and removing cleans the bucket');
assert.strictEqual(refused, 1);
srv.close();
passed('long channel video');
