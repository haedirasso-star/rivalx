// Treasury test against a running server whose RIVALX_TREASURERS contains the user of device
// `treasurer-device-0001`. Usage:
//   node test/treasury.mjs id   [url] [key]   -> prints that device's user id (to put in RIVALX_TREASURERS)
//   node test/treasury.mjs test [url] [key]   -> runs the checks
import assert from 'node:assert';

const [mode = 'test', BASE = 'http://127.0.0.1:7350', KEY = 'defaultkey'] = process.argv.slice(2);
const tag = Date.now().toString(36);

async function auth(device, username) {
  const q = username ? `&username=${username}` : '';
  const r = await fetch(`${BASE}/v2/account/authenticate/device?create=true${q}`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(KEY + ':').toString('base64') },
    body: JSON.stringify({ id: device }),
  });
  const s = await r.json();
  return { token: s.token, userId: JSON.parse(Buffer.from(s.token.split('.')[1], 'base64url').toString()).uid, username };
}
async function call(session, id, body) {
  const r = await fetch(`${BASE}/v2/rpc/${id}?unwrap`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + session.token },
    body: JSON.stringify(body || {}),
  });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : {} };
}
async function ok(session, id, body) {
  const r = await call(session, id, body);
  assert.strictEqual(r.status, 200, `${id}: ${JSON.stringify(r.body)}`);
  return r.body;
}
async function fails(session, id, body, re) {
  const r = await call(session, id, body);
  assert.notStrictEqual(r.status, 200, `${id} should fail`);
  assert.match(r.body.message || '', re);
}
let n = 0;
const pass = (t) => console.log('  ok  ' + t, ++n && '');

if (mode === 'id') {
  console.log((await auth('treasurer-device-0001', 'treasurer1')).userId);
  process.exit(0);
}

const T = await auth('treasurer-device-0001', 'treasurer1');
const P = await auth('player-' + tag + '-xxxxxx', 'pl_' + tag);
const X = await auth('other-' + tag + '-xxxxxxx', 'ot_' + tag);

assert.strictEqual((await ok(T, 'profile_get')).isTreasurer, true, 'treasurer flag (is RIVALX_TREASURERS set?)');
await fails(X, 'treasury_lookup', { query: P.username }, /treasurers only/);
await fails(X, 'treasury_grant', { userId: P.userId, amount: 1000, note: 'hack', requestId: 'hack' + tag }, /treasurers only/);
pass('players cannot look up accounts or create coins');

const look = await ok(T, 'treasury_lookup', { query: P.username });
assert.strictEqual(look.userId, P.userId);
assert.strictEqual(look.coins, 500);
assert.strictEqual(look.verified, true);
pass('lookup by username: 500 coins on our server, balance matches ledger');

const req = 'gift-' + tag;
const g1 = await ok(T, 'treasury_grant', { userId: P.userId, amount: 250, kind: 'gift', note: 'Eid gift', requestId: req });
const g2 = await ok(T, 'treasury_grant', { userId: P.userId, amount: 250, kind: 'gift', note: 'Eid gift', requestId: req });
assert.strictEqual(g1.duplicate, false);
assert.strictEqual(g2.duplicate, true);
assert.strictEqual((await ok(P, 'profile_get')).coins, 750);
pass('gift of 250 paid once even when the request is sent twice (balance 750)');

await ok(T, 'treasury_grant', { username: P.username, amount: 1000, kind: 'award', note: 'Winner, Ludo night cup', requestId: 'award-' + tag });
assert.strictEqual((await ok(P, 'profile_get')).coins, 1750);
const ledger = await ok(P, 'wallet_ledger');
assert(ledger.items.some((i) => i.reason === 'award' && i.note.includes('Ludo night cup')));
pass('award to a winner by username; the player sees it with its note in wallet history');

await fails(T, 'treasury_grant', { userId: P.userId, amount: 100001, kind: 'gift', note: 'too much', requestId: 'big-' + tag }, /per-grant limit/);
await fails(T, 'treasury_grant', { userId: P.userId, amount: -50, kind: 'gift', note: 'neg', requestId: 'neg-' + tag }, /only a correction/);
await fails(T, 'treasury_grant', { userId: P.userId, amount: 10, kind: 'gift', note: '', requestId: 'nonote-' + tag }, /note/);
await fails(T, 'treasury_grant', { userId: P.userId, amount: 1.5, kind: 'gift', note: 'frac', requestId: 'frac-' + tag }, /whole number/);
pass('limits: max per grant, no negative gifts, note required, whole coins only');

await fails(T, 'treasury_grant', { userId: P.userId, amount: -999999, kind: 'correction', note: 'fix', requestId: 'over-' + tag }, /per-grant limit|does not have/);
await fails(T, 'treasury_grant', { userId: P.userId, amount: -5000, kind: 'correction', note: 'fix mistake', requestId: 'over2-' + tag }, /does not have/);
await ok(T, 'treasury_grant', { userId: P.userId, amount: -250, kind: 'correction', note: 'gift sent twice by mistake', requestId: 'fix-' + tag });
assert.strictEqual((await ok(P, 'profile_get')).coins, 1500);
await ok(T, 'treasury_grant', { userId: P.userId, amount: -250, kind: 'correction', note: 'retry after the failed one', requestId: 'over2-' + tag });
assert.strictEqual((await ok(P, 'profile_get')).coins, 1250);
pass('corrections cannot push a balance below zero; a failed request id can be retried');

const audit = await ok(T, 'treasury_audit');
const mine = audit.entries.filter((e) => e.userId === P.userId);
assert.strictEqual(mine.length, 4);
assert(mine.every((e) => e.by === T.userId && e.note.length >= 3));
assert(audit.myGrantedToday >= 1250);
pass('audit log: 4 entries for this player, each with who, why and balance after');

const after = await ok(T, 'treasury_lookup', { query: P.userId });
assert.strictEqual(after.coins, 1250);
assert.strictEqual(after.verified, true);
assert.strictEqual(after.ledgerSum, 1250);
pass('lookup by user id after all changes: 1250 coins, ledger sum 1250, verified');

const w = await fetch(`${BASE}/v2/storage`, {
  method: 'PUT',
  headers: { Authorization: 'Bearer ' + X.token },
  body: JSON.stringify({ objects: [{ collection: 'treasury_audit', key: 'fake', value: '{}' }] }),
});
assert.strictEqual(w.status, 403);
pass('nobody can write to the audit log from outside the server');

console.log(`\n${n} treasury checks passed`);
