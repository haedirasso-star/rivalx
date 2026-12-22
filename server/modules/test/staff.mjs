// Dashboard staff accounts: separate from players, first owner by setup code only,
// staff added by invite, players can never sign in to the dashboard.
// Server needs RIVALX_SETUP_HASH = sha256("TEST-SETUP-CODE-0001").
import assert from 'node:assert';
import { BASE, KEY, rpc, call, player, ok, passed } from './lib.mjs';

const basic = 'Basic ' + Buffer.from(KEY + ':').toString('base64');
async function staff(email, password, code) {
  const r = await fetch(`${BASE}/v2/account/authenticate/custom?create=true`, {
    method: 'POST',
    headers: { Authorization: basic, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'staff:' + email, vars: code ? { password, code } : { password } }),
  });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : {}, token: text ? JSON.parse(text).token : '' };
}
const S = (r) => ({ token: r.token });
const PASS = 'Own3r!Strong';
const tag = Date.now().toString(36);

// The owner may already exist from an earlier run on the same database.
let owner = await staff('owner@rivalx.test', PASS);
if (owner.status !== 200) {
  assert.match((await staff('owner@rivalx.test', PASS, 'WRONG-CODE')).body.message, /wrong code/);
  assert.match((await staff('owner@rivalx.test', 'weak', 'TEST-SETUP-CODE-0001')).body.message, /weak_password/);
  owner = await staff('owner@rivalx.test', PASS, 'TEST-SETUP-CODE-0001');
  assert.strictEqual(owner.status, 200, JSON.stringify(owner.body));
}
const O = S(owner);
assert.deepStrictEqual((await rpc(O, 'admin_me')).roles, ['owner']);
ok('first owner is activated only with the setup code and a strong password');

const again = await staff(`thief_${tag}@rivalx.test`, PASS, 'TEST-SETUP-CODE-0001');
assert.match(again.body.message, /wrong code/);
ok('the setup code never works again once an owner exists');

assert.match((await staff('owner@rivalx.test', 'Wrong!Pass1')).body.message, /wrong email or password/);
assert.match((await staff(`nobody_${tag}@rivalx.test`, PASS)).body.message, /wrong email or password/);
ok('wrong password or unknown email is refused');

// Players cannot reach the dashboard in any way.
const P = await player(`sp_${tag}@rivalx.test`, 'sp_' + tag);
assert.deepStrictEqual((await rpc(P, 'admin_me')).roles, []);
assert.match((await call(P, 'admin_overview')).body.message, /only/);
const fake = await fetch(`${BASE}/v2/account/authenticate/custom?create=true`, {
  method: 'POST', headers: { Authorization: basic, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'player-device-123456' }),
});
assert.strictEqual(fake.status !== 200, true);
ok('players have no dashboard roles and cannot use the staff sign-in');

// Owner invites a referee; the referee sets their own password with the one-time code.
const refEmail = `ref_${tag}@rivalx.test`;
const inv = await rpc(O, 'staff_save', { email: refEmail, name: 'Referee', roles: ['referee'] });
assert.match(inv.inviteCode, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
assert.match((await staff(refEmail, PASS)).body.message, /wrong email or password/);
const ref = await staff(refEmail, 'Ref3ree!Pass', inv.inviteCode);
assert.strictEqual(ref.status, 200, JSON.stringify(ref.body));
assert.match((await staff(refEmail, 'Other!Pass9', inv.inviteCode)).body.message, /wrong code/);
const R = S(await staff(refEmail, 'Ref3ree!Pass'));
assert.deepStrictEqual((await rpc(R, 'admin_me')).roles, ['referee']);
assert.match((await call(R, 'bank_mint', { amount: 5, note: 'nope', requestId: 'x' + tag })).body.message, /owners only/);
assert.match((await call(R, 'staff_save', { email: 'x@y.com', roles: ['owner'] })).body.message, /owners only/);
ok('invited staff choose their own password; the code works once; roles are enforced');

// Staff are not players.
assert.match((await call(R, 'challenge_create', { game: 'pubgm', stake: 50 })).body.message, /verify/);
const found = await rpc(O, 'admin_user_search', { query: 'staff_' });
assert(!found.users.some((u) => u.username.startsWith('staff_')), 'staff hidden from players');
ok('staff accounts cannot play and do not appear among players');

// Lost password: new code, old password stops working. Disable removes all access.
const reset = await rpc(O, 'staff_invite', { email: refEmail });
assert.match((await staff(refEmail, 'Ref3ree!Pass')).body.message, /wrong email or password/);
assert.strictEqual((await staff(refEmail, 'New!Pass123', reset.inviteCode)).status, 200);
await rpc(O, 'staff_disable', { email: refEmail, disabled: true });
assert.deepStrictEqual((await rpc(R, 'admin_me')).roles, []);
assert.match((await staff(refEmail, 'New!Pass123')).body.message, /wrong email or password/);
ok('reset gives a new one-time code; a disabled member loses access at once');

assert.match((await call(O, 'staff_disable', { email: 'owner@rivalx.test', disabled: true })).body.message, /last owner/);
const list = await rpc(O, 'staff_list');
assert(list.staff.some((s) => s.email === refEmail && s.disabled));
ok('the last owner cannot be removed; the owner sees the whole team');

// Five wrong passwords lock the account for 15 minutes.
const lockEmail = `lock_${tag}@rivalx.test`;
const li = await rpc(O, 'staff_save', { email: lockEmail, roles: ['content'] });
await staff(lockEmail, 'Lock!Pass123', li.inviteCode);
for (let i = 0; i < 5; i++) await staff(lockEmail, 'Bad!Guess' + i);
assert.match((await staff(lockEmail, 'Lock!Pass123')).body.message, /too many attempts/);
ok('five wrong passwords lock the account for 15 minutes');

// Owner recovery: a one-time code for the owner's email gives a new password, even with an owner already there.
assert.match((await staff(`thief_${tag}@rivalx.test`, PASS, 'TEST-RECO-VERY-0001')).body.message, /wrong code/);
assert.match((await staff('owner@rivalx.test', 'weak', 'TEST-RECO-VERY-0001')).body.message, /weak_password/);
const NEW = 'N3w!Owner' + tag;
const rec = await staff('owner@rivalx.test', NEW, 'test-reco-very-0001');
assert.strictEqual(rec.status, 200, JSON.stringify(rec.body));
assert.deepStrictEqual((await rpc(S(rec), 'admin_me')).roles, ['owner']);
assert.match((await staff('owner@rivalx.test', PASS)).body.message, /wrong email or password/);
assert.strictEqual((await staff('owner@rivalx.test', NEW)).status, 200);
assert.match((await staff('owner@rivalx.test', 'An0ther!Pass', 'TEST-RECO-VERY-0001')).body.message, /wrong code/);
const team = await rpc(S(rec), 'staff_list');
assert(!JSON.stringify(team).includes('_recovery'), 'the recovery record is not a staff member');
ok('owner recovery code: new password once, only for the owner email, never again');

passed('staff checks');
