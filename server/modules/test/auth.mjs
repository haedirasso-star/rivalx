// Accounts: sign-up rules, email verification, login by username, password reset, blocked sign-in types.
// Needs a server started with RIVALX_DEV=1.
import assert from 'node:assert';
import { BASE, KEY, PASSWORD, emailAuth, call, rpc, uidOf, ok, passed, player } from './lib.mjs';

const tag = Date.now().toString(36);
const email = `p_${tag}@rivalx.test`;
const name = `p_${tag}`;

console.log('Sign-up rules');
for (const [pw, why] of [['short1!', 'too short'], ['alllowercase1!', 'no capital'], ['NoDigits!!', 'no digit'], ['NoSymbol123', 'no symbol']]) {
  const r = await emailAuth({ email, password: pw, username: name, create: true, vars: { captcha: 'dev' } });
  assert.notStrictEqual(r.status, 200, why);
  assert.match(r.body.message, /weak_password/);
}
ok('weak passwords are refused (short, no capital, no digit, no symbol)');

let r = await emailAuth({ email, password: PASSWORD, username: 'a b', create: true, vars: { captcha: 'dev' } });
assert.match(r.body.message, /bad_username/);
r = await emailAuth({ email: 'not-an-email', password: PASSWORD, username: name, create: true });
assert.match(r.body.message, /valid email/);
ok('bad username and bad email are refused');

r = await emailAuth({ email, password: PASSWORD, username: name, create: true, vars: { captcha: 'dev', phone: '07700000000' } });
assert.strictEqual(r.status, 200, JSON.stringify(r.body));
const s = { token: r.body.token, userId: uidOf(r.body.token) };
const claims = JSON.parse(Buffer.from(s.token.split('.')[1], 'base64url').toString());
assert(!claims.vrs || Object.keys(claims.vrs).length === 0, 'no request data inside the session token');
ok('strong sign-up works; nothing from the form is stored in the session token');

r = await emailAuth({ email: email.toUpperCase(), password: PASSWORD, username: name + 'x', create: true, vars: { captcha: 'dev' } });
assert.match(r.body.message, /email_taken/);
ok('the same email cannot register twice (case-insensitive)');

let p = await rpc(s, 'profile_get');
assert.strictEqual(p.coins, 0);
assert.strictEqual(p.emailVerified, false);
assert.strictEqual(p.email, email);
ok('a new account starts with 0 coins (no free coins) and an unverified email');

const blocked = await call(s, 'challenge_create', { game: 'pubgm', stake: 50 });
assert.match(blocked.body.message, /verify your email/);
ok('an unverified account cannot use coins or challenges');

const sent = await rpc(s, 'email_resend');
assert(/^\d{6}$/.test(sent.devCode));
const wrong = await call(s, 'email_verify', { code: '000000' === sent.devCode ? '111111' : '000000' });
assert.match(wrong.body.message, /wrong code/);
await rpc(s, 'email_verify', { code: sent.devCode });
assert.strictEqual((await rpc(s, 'account_status')).emailVerified, true);
ok('email verification: wrong code refused, right code verifies');

await rpc(s, 'profile_update', { phone: '+9647700000000' });
assert.strictEqual((await rpc(s, 'profile_get')).phone, '+9647700000000');
assert.match((await call(s, 'profile_update', { phone: 'abc' })).body.message, /bad_phone/);
ok('optional phone number can be saved, not verified, validated');

console.log('Sign-in');
r = await emailAuth({ email: name, password: PASSWORD });
assert.strictEqual(r.status, 200);
assert.strictEqual(uidOf(r.body.token), s.userId);
ok('login with the username instead of the email');

r = await emailAuth({ email, password: 'Wrong!Pass1' });
assert.notStrictEqual(r.status, 200);
ok('wrong password is refused');

console.log('Forgot password');
r = await emailAuth({ email, password: 'x', vars: { reset: 'request' } });
const m = /reset_code_sent:(\d{6})/.exec(r.body.message);
assert(m, JSON.stringify(r.body));
r = await emailAuth({ email: `nobody_${tag}@rivalx.test`, password: 'x', vars: { reset: 'request' } });
assert.match(r.body.message, /^reset_code_sent$/);
ok('reset code is emailed; unknown emails get the same answer (no account discovery)');

r = await emailAuth({ email, password: 'weak', vars: { reset: 'confirm', code: m[1] } });
assert.match(r.body.message, /weak_password/);
r = await emailAuth({ email, password: 'N3w!Password', vars: { reset: 'confirm', code: '999999' === m[1] ? '888888' : '999999' } });
assert.notStrictEqual(r.status, 200);
r = await emailAuth({ email, password: 'N3w!Password', vars: { reset: 'confirm', code: m[1] } });
assert.strictEqual(r.status, 200, JSON.stringify(r.body));
assert.notStrictEqual((await emailAuth({ email, password: PASSWORD })).status, 200);
assert.strictEqual((await emailAuth({ email, password: 'N3w!Password' })).status, 200);
ok('reset: weak new password and wrong code refused; right code sets the new password');

console.log('Other sign-in types');
const dev = await fetch(`${BASE}/v2/account/authenticate/device?create=true`, {
  method: 'POST',
  headers: { Authorization: 'Basic ' + Buffer.from(KEY + ':').toString('base64') },
  body: JSON.stringify({ id: 'device-' + tag + '-xxxxxx' }),
});
assert.notStrictEqual(dev.status, 200);
// a visitor id from the app works, but opens nothing that needs an account
const gid = 'rxg_' + (tag + 'abcdefghijklmnopqrstuvwxyz0123').replace(/[^A-Za-z0-9]/g, '').slice(0, 30);
const gv = await fetch(`${BASE}/v2/account/authenticate/device?create=true`, {
  method: 'POST',
  headers: { Authorization: 'Basic ' + Buffer.from(KEY + ':').toString('base64'), 'Content-Type': 'application/json' },
  body: JSON.stringify({ id: gid }),
});
assert.strictEqual(gv.status, 200);
const G = { token: (await gv.json()).token };
const gp = await rpc(G, 'profile_get');
assert.strictEqual(gp.guest, true);
assert.strictEqual(gp.walletId, undefined);
assert.notStrictEqual((await call(G, 'challenge_create', { game: 'pubgm', stake: 50 })).status, 200);
assert.notStrictEqual((await call(G, 'wallet_lookup', { walletId: '123456789' })).status, 200);
assert.notStrictEqual((await call(G, 'profile_update', { username: 'hacker1' })).status, 200);
ok('other device ids are refused; a visitor browses but cannot touch coins, challenges or names');

// Google sign-in: a token that Google does not vouch for (or not for our app) is refused
{
  const basicAuth = 'Basic ' + Buffer.from(KEY + ':').toString('base64');
  const r = await fetch(`${BASE}/v2/account/authenticate/google?create=true`, { method: 'POST', headers: { Authorization: basicAuth, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'eyJhbGciOiJSUzI1NiJ9.e30.not-a-real-token' }) });
  const body = await r.json();
  assert.notStrictEqual(r.status, 200);
  assert.match(body.message || '', /google_failed/);
  ok('Google sign-in refuses a token that is not a real Google token for this app');
}

// phone notification token: kept per player; without the Firebase key nothing is pushed
{
  const P = await player(`push_${Date.now().toString(36)}@rivalx.test`, 'push_' + Date.now().toString(36));
  const r = await rpc(P, 'push_register', { token: 'fcm_token_' + 'x'.repeat(40) });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.push, false);
  assert.match((await call(P, 'push_register', { token: 'bad token!' })).body.message, /bad token/);
  ok('the app registers its notification token');
}

passed('account checks');
