// The channel's own video: uploaded in parts by the content team, read back by any player.
import assert from 'node:assert';
import crypto from 'node:crypto';
import { rpc, call, player, treasurer, ok, passed } from './lib.mjs';

const T = await treasurer();
const tag = Date.now().toString(36);
const P = await player(`chv_${tag}@rivalx.test`, 'chv_' + tag);
const PART = 262144;
const video = (size) => Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypisom'), crypto.randomBytes(size - 12)]);
const id = () => crypto.randomBytes(8).toString('hex');
async function put(vid, buf) {
  let n = 0;
  for (let at = 0; at < buf.length; at += PART) await rpc(T, 'channel_put', { id: vid, n: n++, d: buf.subarray(at, at + PART).toString('base64') });
  return n;
}
async function get(meta) {
  const out = [];
  for (let n = 0; n < meta.parts; n++) out.push(Buffer.from((await rpc(P, 'channel_part', { id: meta.id, n })).d, 'base64'));
  return Buffer.concat(out);
}

const a = video(700000), ida = id();
assert.match((await call(P, 'channel_put', { id: ida, n: 0, d: a.toString('base64', 0, 300) })).body.message, /contents only/);
assert.match((await call(P, 'channel_save', { on: true })).body.message, /contents only/);
assert.match((await call(T, 'channel_put', { id: ida, n: 0, d: Buffer.from('<html>not a video</html>').toString('base64') })).body.message, /MP4/);
assert.match((await call(T, 'channel_put', { id: ida, n: 1, d: 'AAAA' })).body.message, /in order/);
assert.match((await call(T, 'channel_save', { on: true, id: ida, parts: 3 })).body.message, /did not finish/);
ok('only the content team uploads, only an MP4, in order, and only a finished one is saved');

const partsA = await put(ida, a);
await rpc(T, 'channel_save', { on: true, title: 'ملخص', id: ida, parts: partsA, size: a.length });
const m = await rpc(P, 'channel_get');
assert.deepStrictEqual([m.on, m.title, m.id, m.parts, m.size], [true, 'ملخص', ida, 3, a.length]);
assert((await get(m)).equals(a));
ok('a player gets the very same file back');

const b = video(300000), idb = id();
const partsB = await put(idb, b);
assert((await get(m)).equals(a), 'the old one plays until the new one is saved');
await rpc(T, 'channel_save', { on: true, title: 'ثاني', id: idb, parts: partsB, size: b.length });
assert.strictEqual((await call(P, 'channel_part', { id: ida, n: 0 })).status, 404);
assert((await get(await rpc(P, 'channel_get'))).equals(b));
ok('a new video replaces the old one');

await rpc(T, 'channel_save', { on: false, title: 'ثاني', id: idb });
assert.strictEqual((await call(P, 'channel_part', { id: idb, n: 0 })).status, 404);
await rpc(T, 'channel_save', { on: true, title: 'ثاني', id: idb });
assert((await get(await rpc(P, 'channel_get'))).equals(b));
assert.match((await call(T, 'channel_save', { on: true, url: 'http://x.com/a.mp4' })).body.message, /https/);
await rpc(T, 'channel_save', { on: true, title: '', url: 'https://example.com/a.mp4' });
assert.strictEqual((await rpc(P, 'channel_get')).id, '');
await rpc(T, 'channel_save', { on: false });
ok('off and on again, a link instead, and removing it');
passed('channel video');
