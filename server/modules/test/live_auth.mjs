// Sign-up on a server that is NOT in development mode (RX_URL), without and with an e-mail service.
import assert from 'node:assert';
import { emailAuth, BASE, KEY, call, PASSWORD, ok, passed } from './lib.mjs';
const tag = Date.now().toString(36), mail = process.env.RX_MAIL === '1';
let r;
if (!mail) {
  r = await emailAuth({ email: `la_${tag}@rivalx.test`, password: PASSWORD, username: 'la_' + tag, create: true });
  assert.notStrictEqual(r.status, 200); assert.match(r.body.message, /Google/);
  ok('no e-mail service: no account by e-mail, the player is sent to Google');
}
r = await fetch(`${BASE}/v2/account/authenticate/device?create=true`, { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(KEY + ':').toString('base64'), 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'rxg_' + tag.padEnd(30, 'x') }) });
const guest = { token: (await r.json()).token };
for (const [id, body] of [['email_resend', {}], ['email_verify', { code: '000000' }], ['challenge_quick', { game: 'tawla', stake: 0 }], ['wallet_info', {}]]) {
  const x = await call(guest, id, body);
  assert.notStrictEqual(x.status, 200, id); assert(!JSON.stringify(x.body).includes('devCode'));
}
ok('the code is never in the reply, and a visitor has no wallet and no challenge');
passed('live sign-up checks');
