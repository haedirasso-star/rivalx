// What somebody with an empty wallet, or with the ready-made calls of the server, must not manage.
import assert from 'node:assert';
import { BASE, rpc, call, player, treasurer, fund, ok, passed } from './lib.mjs';

const tag = Date.now().toString(36), T = await treasurer(), sleep = (n) => new Promise((r) => setTimeout(r, n));
const P = (n) => player(`${n}_${tag}@rivalx.test`, `${n}_${tag}`);
const [A, B, C, Z] = [await P('ha'), await P('hb'), await P('hc'), await P('hz')];
await fund(T, A, 50000); await fund(T, C, 50000);
const coins = async (x) => (await rpc(x, 'profile_get')).coins;
const no = async (s, id, body, re) => { const r = await call(s, id, body); assert.notStrictEqual(r.status, 200, id); assert.match(r.body.message, re); };
const drift = (await rpc(T, 'bank_status')).difference;

for (const id of ['challenge_create', 'challenge_quick']) await no(Z, id, { game: 'tawla', mode: 'single', stake: 10000 }, /not enough coins/);
assert.strictEqual((await rpc(Z, 'challenge_list', {})).challenges.filter((c) => c.isMine).length, 0);
ok('with 0 dinars nobody opens a 10,000 challenge, and nothing is left behind');

let ch = await rpc(A, 'challenge_create', { game: 'tawla', mode: 'single', stake: 20000 });
await no(Z, 'challenge_quick', { game: 'tawla', mode: 'single', stake: 5000 }, /not enough coins/);
assert.strictEqual((await rpc(A, 'challenge_get', { id: ch.id })).stake, 20000);
await rpc(A, 'challenge_cancel', { id: ch.id });
assert.strictEqual(await coins(A), 50000);
ok("somebody who cannot pay does not lower another player's challenge");

// a friend without money accepts (refused), a stranger pays and plays: only their match counts
ch = await rpc(A, 'challenge_create', { game: 'discs3', stake: 10000 });
await no(B, 'challenge_accept', { id: ch.id }, /not enough coins/);
await rpc(C, 'challenge_accept', { id: ch.id });
await sleep(2500);
const http = async (s, method, path, body) => { const r = await fetch(BASE + path, { method, headers: { Authorization: 'Bearer ' + s.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, text: await r.text() }; };
assert.strictEqual((await http(A, 'GET', '/v2/match?limit=100&authoritative=true&min_size=0&max_size=10')).status, 403);
assert.strictEqual((await rpc(C, 'challenge_get', { id: ch.id })).status, 'live');
assert.deepStrictEqual([await coins(A), await coins(C)], [40000, 40000]);
ok('a refused player opens no table on the challenge; the paid match goes on');

// games judged by reports: the first to write "I won" is not paid for it (its clock is in the unit tests)
ch = await rpc(A, 'challenge_create', { game: 'pubgm', stake: 1000 });
await rpc(C, 'challenge_accept', { id: ch.id });
const said = await rpc(C, 'challenge_report', { id: ch.id, winner: 'me' });
assert.strictEqual(said.status, 'live');
ok('one report moves no money');

const shut = [['POST', '/v2/account/link/custom', { id: `staff:boss_${tag}@x.test` }], ['POST', '/v2/account/link/email', { email: `o_${tag}@x.test`, password: 'Str0ng!Pass' }], ['POST', '/v2/account/link/device', { id: 'rxg_' + 'a'.repeat(30) }], ['POST', '/v2/account/unlink/email', { email: Z.email, password: 'Str0ng!Pass' }], ['PUT', '/v2/account', { username: '<b>' }]];
for (const [m, p, b] of shut) assert.strictEqual((await http(Z, m, p, b)).status, 403, p);
ok('no staff id, no unproven e-mail and no free name through the ready-made calls');

let d = await http(C, 'DELETE', '/v2/account');
assert.notStrictEqual(d.status, 200); assert.match(d.text, /withdraw your balance first/);
d = await http(Z, 'DELETE', '/v2/account');
assert.strictEqual(d.status, 200, d.text);
assert.strictEqual((await rpc(T, 'bank_status')).difference, drift);
ok('an account with money cannot vanish, an empty one can; the bank adds up');
// a challenge nobody joined: held while the player waits, given back once they are gone
const D = await P('hd'); await fund(T, D, 20000);
ch = await rpc(D, 'challenge_create', { game: 'tawla', mode: 'single', stake: 3000, invite: B.userId });
const had = await coins(D);
const looked = await rpc(T, 'admin_user_get', { query: D.userId });
assert(looked.held >= 3000 && looked.recent.some((x) => x.reason === 'escrow' && x.end === 'open'), 'the dashboard shows it waits');
for (let i = 0; i < 13; i++) { await rpc(D, 'challenge_get', { id: ch.id }); await sleep(5000); }
let rel = await rpc(T, 'admin_release_stuck');
assert(rel.held.some((x) => x.id === ch.id && x.held === 3000), 'somebody still waiting is left alone');
assert.strictEqual((await rpc(C, 'challenge_list', {})).challenges.some((x) => x.id === ch.id), false);
await sleep(62000);
rel = await rpc(T, 'admin_release_stuck');
assert(rel.freed >= 1 && !rel.held.some((x) => x.id === ch.id), JSON.stringify(rel).slice(0, 200));
assert.strictEqual(await coins(D), had + 3000);
await rpc(T, 'admin_release_stuck');
assert.strictEqual(await coins(D), had + 3000, 'once only');
assert.strictEqual((await rpc(T, 'admin_user_get', { query: D.userId })).recent.find((x) => x.ref === 'ch:' + ch.id && x.reason === 'escrow').end, 'cancelled');
assert.strictEqual((await rpc(T, 'bank_status')).difference, drift);
ok('an entry nobody joined comes back when its player is gone, once, and never while they wait');
passed('hole checks');
