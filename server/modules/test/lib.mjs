// Shared helpers for tests against a running server started with RIVALX_DEV=1
// (robot check skipped, email codes returned in replies) and RIVALX_TREASURERS=treasurer@rivalx.test.
import assert from 'node:assert';

export const BASE = process.env.RX_URL || 'http://127.0.0.1:7350';
export const KEY = process.env.RX_KEY || 'defaultkey';
export const PASSWORD = 'Str0ng!Pass';
const basic = 'Basic ' + Buffer.from(KEY + ':').toString('base64');

export function uidOf(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).uid;
}

// Raw email auth call: returns {status, body}.
export async function emailAuth({ email, password, username, create = false, vars }) {
  const q = new URLSearchParams({ create: String(create) });
  if (username) q.set('username', username);
  const r = await fetch(`${BASE}/v2/account/authenticate/email?${q}`, {
    method: 'POST',
    headers: { Authorization: basic, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, vars: vars || {} }),
  });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : {} };
}

export async function call(session, id, body) {
  const r = await fetch(`${BASE}/v2/rpc/${id}?unwrap`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : {} };
}

export async function rpc(session, id, body) {
  const r = await call(session, id, body);
  if (r.status !== 200) {
    const e = new Error(`${id} -> ${r.status} ${JSON.stringify(r.body)}`);
    e.status = r.status;
    throw e;
  }
  return r.body;
}

// Sign up (or sign in if it already exists) and verify the email.
export async function player(email, username) {
  let r = await emailAuth({ email, password: PASSWORD, username, create: true, vars: { captcha: 'dev' } });
  if (r.status !== 200) r = await emailAuth({ email, password: PASSWORD });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const s = { token: r.body.token, userId: uidOf(r.body.token), username, email };
  const st = await rpc(s, 'account_status');
  if (!st.emailVerified) {
    const sent = await rpc(s, 'email_resend');
    await rpc(s, 'email_verify', { code: sent.devCode });
  }
  return s;
}

export async function treasurer() {
  return player('treasurer@rivalx.test', 'treasurer1');
}

// Makes sure the reserve can cover `amount` (mints a test supply if needed). The test
// treasurer is also owner (RIVALX_OWNERS=treasurer@rivalx.test).
export async function ensureReserve(t, amount) {
  const bank = await rpc(t, 'bank_status');
  if (bank.reserve >= amount) return bank;
  return (await rpc(t, 'bank_mint', { amount: 1000000, note: 'test supply', requestId: 'mint-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) })).bank;
}

// Test funds; the play-through rule is cleared unless keepPlayThrough (its own test checks it).
export async function fund(t, s, amount, keepPlayThrough = false) {
  await ensureReserve(t, amount);
  const r = await rpc(t, 'treasury_grant', {
    userId: s.userId,
    amount,
    kind: 'gift',
    note: 'test funds',
    requestId: 'fund-' + s.userId.slice(0, 8) + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
  });
  if (!keepPlayThrough) await rpc(t, 'admin_playthrough', { userId: s.userId, reset: true });
  return r;
}

let count = 0;
export function ok(name) {
  count++;
  console.log('  ok  ' + name);
}
export function passed(label) {
  console.log(`\n${count} ${label} passed`);
}
