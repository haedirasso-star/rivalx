// Treasury test. Needs a server started with RIVALX_DEV=1 and RIVALX_TREASURERS=treasurer@rivalx.test.
// Usage: node test/treasury.mjs [url]
import assert from 'node:assert';

if (process.argv[2]) process.env.RX_URL = process.argv[2];
const { BASE, call, player, treasurer, ensureReserve } = await import('./lib.mjs');
const tag = Date.now().toString(36);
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

const T = await treasurer();
await ensureReserve(T, 10000);
const P = await player(`pl_${tag}@rivalx.test`, 'pl_' + tag);
const X = await player(`ot_${tag}@rivalx.test`, 'ot_' + tag);

assert((await ok(T, 'admin_me')).roles.includes('owner'), 'treasurer has a dashboard role (is RIVALX_OWNERS set?)');
await fails(X, 'treasury_lookup', { query: P.username }, /treasurers only/);
await fails(X, 'treasury_grant', { userId: P.userId, amount: 1000, note: 'hack', requestId: 'hack' + tag }, /treasurers only/);
pass('players cannot look up accounts or create coins');

const look = await ok(T, 'treasury_lookup', { query: P.username });
assert.strictEqual(look.userId, P.userId);
assert.strictEqual(look.coins, 0);
assert.strictEqual(look.verified, true);
await ok(T, 'treasury_grant', { userId: P.userId, amount: 500, kind: 'gift', note: 'starting balance', requestId: 'start-' + tag });
pass('lookup by username: a new account has 0 coins on our server until the treasury sends some');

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
assert.strictEqual(mine.length, 5);
assert(mine.every((e) => e.by === T.userId && e.note.length >= 3));
assert(audit.myGrantedToday >= 1750);
pass('audit log: 5 entries for this player, each with who, why and balance after');

const after = await ok(T, 'treasury_lookup', { query: P.userId });
assert.strictEqual(after.coins, 1250);
assert.strictEqual(after.verified, true);
assert.strictEqual(after.ledgerSum, 1250);
pass('lookup by user id after all changes: 1250 coins, ledger sum 1250, verified');

// taking dinars back: to the budget, or out of the currency
const b0 = await ok(T, 'bank_status');
await fails(X, 'treasury_take', { userId: P.userId, amount: 100, to: 'bank', note: 'hack', requestId: 'take0-' + tag }, /treasurers only/);
await fails(T, 'treasury_take', { userId: P.userId, amount: 100, to: 'me', note: 'nowhere', requestId: 'take1-' + tag }, /bank or mint/);
await fails(T, 'treasury_take', { userId: P.userId, amount: 100, to: 'bank', note: '', requestId: 'take2-' + tag }, /note/);
await fails(T, 'treasury_take', { userId: P.userId, amount: -100, to: 'bank', note: 'negative', requestId: 'take3-' + tag }, /whole number/);
await fails(T, 'treasury_take', { userId: P.userId, amount: 1251, to: 'bank', note: 'more than he has', requestId: 'take4-' + tag }, /does not have/);
const t1 = await ok(T, 'treasury_take', { userId: P.userId, amount: 200, to: 'bank', note: 'sent by mistake', requestId: 'take4-' + tag });
const t2 = await ok(T, 'treasury_take', { userId: P.userId, amount: 200, to: 'bank', note: 'sent by mistake', requestId: 'take4-' + tag });
assert(!t1.duplicate && t2.duplicate && t1.entry.balanceAfter === 1050);
const b1 = await ok(T, 'bank_status');
assert.deepStrictEqual([b1.reserve - b0.reserve, b1.supply - b0.supply, b1.balanced], [200, 0, true], 'to the bank: the budget grows, the supply stays');
await ok(T, 'treasury_take', { userId: P.userId, amount: 1050, to: 'mint', note: 'season over', requestId: 'take5-' + tag });
const b2 = await ok(T, 'bank_status');
assert.deepStrictEqual([b2.reserve - b1.reserve, b2.supply - b1.supply, b2.balanced, b2.burnedTotal - b1.burnedTotal], [0, -1050, true, 1050], 'to the mint: the supply shrinks');
assert.strictEqual((await ok(P, 'profile_get')).coins, 0);
assert.strictEqual((await ok(T, 'admin_playthrough', { userId: P.userId })).need, 0, 'nothing left to play');
assert.strictEqual((await ok(T, 'treasury_lookup', { query: P.userId })).verified, true);
const told = (await ok(P, 'my_news')).items.filter((i) => i.kind === 'taken');
assert(told.some((i) => i.body.includes('sent by mistake')) && told.some((i) => i.body.includes('season over')), 'the player is told why');
const taken = (await ok(T, 'treasury_audit')).entries.filter((e) => e.userId === P.userId && /^take_/.test(e.kind));
assert.deepStrictEqual(taken.map((e) => e.amount).sort((a, b) => a - b), [-1050, -200]);
pass('taking from a player: to the bank or out of the currency, once, never below zero, with a reason he is told; the bank stays balanced');

// the owner can take back out what was minted too much; only from the budget
await fails(X, 'bank_burn', { amount: 10, note: 'hack', requestId: 'burn0-' + tag }, /owner/);
await fails(T, 'bank_burn', { amount: b2.reserve + 1, note: 'too much', requestId: 'burn1-' + tag }, /does not have/);
await fails(T, 'bank_burn', { amount: -5, note: 'negative', requestId: 'burn2-' + tag }, /whole number/);
const u1 = await ok(T, 'bank_burn', { amount: 300, note: 'minted too much', requestId: 'burn3-' + tag });
const u2 = await ok(T, 'bank_burn', { amount: 300, note: 'minted too much', requestId: 'burn3-' + tag });
const b3 = await ok(T, 'bank_status');
assert(!u1.duplicate && u2.duplicate);
assert.deepStrictEqual([b3.reserve - b2.reserve, b3.supply - b2.supply, b3.circulating - b2.circulating, b3.balanced], [-300, -300, 0, true], 'only the budget shrinks');
await fails(X, 'bank_holders', {}, /treasurer/);
const who = await ok(T, 'bank_holders');
assert.strictEqual(who.sums.player + who.sums.bot + who.sums.staff, b3.circulating, 'the holders add up to what is out');
pass('the owner takes surplus coins out of the budget, once; the list of holders adds up to what the players hold');

const w = await fetch(`${BASE}/v2/storage`, {
  method: 'PUT',
  headers: { Authorization: 'Bearer ' + X.token },
  body: JSON.stringify({ objects: [{ collection: 'treasury_audit', key: 'fake', value: '{}' }] }),
});
assert.strictEqual(w.status, 403);
pass('nobody can write to the audit log from outside the server');

console.log(`\n${n} treasury checks passed`);
