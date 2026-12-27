// A new build of the app reaches the players only when the owner sends it.
import assert from 'node:assert';
import { rpc, call, player, treasurer, ok, passed } from './lib.mjs';
const tag = Date.now().toString(36), T = await treasurer(), A = await player(`up_${tag}@rivalx.test`, `up_${tag}`);
const files = { arm64: { file: 'RivalX-arm64.apk', size: 20571824 }, all: { file: 'RivalX.apk', size: 48679491 } };
await rpc(T, 'admin_update', { stop: true });
assert.strictEqual((await rpc(A, 'app_update')).now, null);
assert.notStrictEqual((await call(A, 'admin_update', { send: { code: 1, files } })).status, 200);
ok('nothing is offered until the owner sends it, and players cannot send');
const code = 10000 + (Date.now() % 100000);
for (const bad of [{ code: 0, files }, { code, files: {} }, { code, files: { ...files, all: { file: 'https://evil.example/x.apk', size: 5000000 } } }, { code, files: { ...files, arm64: { file: '../RivalX.apk', size: 5000000 } } }, { code, files: { ...files, all: { file: 'RivalX.apk', size: 10 } } }])
  assert.notStrictEqual((await call(T, 'admin_update', { send: bad })).status, 200, JSON.stringify(bad));
await rpc(T, 'admin_update', { send: { code, name: '0.2.1', notes: 'جديد', force: false, files } });
const n = await rpc(A, 'app_update');
assert.deepStrictEqual([n.now.code, n.now.force, n.now.files], [code, false, files]);
assert(n.sites.every((s) => /^https:\/\/(totv\.online|cdn\.totv\.app)\//.test(s)));
assert.notStrictEqual((await call(T, 'admin_update', { send: { code: code - 1, files } })).status, 200);
assert.strictEqual((await rpc(T, 'admin_update', { send: { code, name: '0.2.1', force: true, files } })).now.force, true);
await rpc(T, 'admin_update', { stop: true });
assert.strictEqual((await rpc(A, 'app_update')).now, null);
ok('sent, made required and stopped; only the files of our own sites, never an older build');
passed('app update');
