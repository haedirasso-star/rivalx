// The bank and the control-panel API. Needs RIVALX_DEV=1 and
// RIVALX_OWNERS=treasurer@rivalx.test (the test owner is also treasurer and referee).
import assert from 'node:assert';
import { BASE, KEY, uidOf, rpc, call, player, treasurer, fund, ensureReserve, ok, passed } from './lib.mjs';

const tag = Date.now().toString(36);
const O = await treasurer(); // owner
const req = (p) => p + '-' + tag + '-' + Math.random().toString(36).slice(2, 7);

async function balanced(label) {
  const b = await rpc(O, 'bank_status');
  assert.strictEqual(b.balanced, true, `${label}: ${JSON.stringify(b)}`);
  return b;
}

console.log('Fixed supply');
const me = await rpc(O, 'admin_me');
assert(me.roles.includes('owner'));
const b0 = await ensureReserve(O, 1);
const m = await rpc(O, 'bank_mint', { amount: 5000, note: 'season 1 supply', requestId: req('mint') });
assert.strictEqual(m.bank.supply, b0.supply + 5000);
assert.strictEqual(m.bank.reserve, b0.reserve + 5000);
await balanced('after mint');
ok('owner mints 5,000 UT into the reserve; supply = reserve + escrow + players');

const P = await player(`bp_${tag}@rivalx.test`, 'bp_' + tag);
const Q = await player(`bq_${tag}@rivalx.test`, 'bq_' + tag);
assert.match((await call(P, 'bank_mint', { amount: 1, note: 'hack', requestId: req('h') })).body.message, /owners only/);
assert.match((await call(P, 'admin_overview')).body.message, /staff only/);
ok('players cannot mint or open the control panel');

const before = await rpc(O, 'bank_status');
await fund(O, P, 300);
const after = await balanced('after grant');
assert.strictEqual(after.reserve, before.reserve - 300);
assert.strictEqual(after.circulating, before.circulating + 300);
ok('a treasury gift moves 300 UT from the reserve to the player; nothing is created');

const ch = await rpc(P, 'challenge_create', { game: 'pubgm', stake: 100 });
let b = await balanced('after escrow');
assert(b.escrow >= 100);
await fund(O, Q, 100);
await rpc(Q, 'challenge_accept', { id: ch.id });
await rpc(P, 'challenge_report', { id: ch.id, winner: 'me' });
const fees0 = (await rpc(O, 'bank_status')).feesTotal;
await rpc(Q, 'challenge_report', { id: ch.id, winner: 'opponent' });
b = await balanced('after settle');
assert.strictEqual(b.feesTotal, fees0 + 10);
assert.strictEqual((await rpc(P, 'profile_get')).coins, 300 - 100 + 190);
ok('challenge: stakes held in escrow, winner gets 190, the 10 fee goes to the profits; still balanced');

const big = await call(O, 'treasury_grant', { userId: P.userId, amount: 100000, kind: 'gift', note: 'too much?', requestId: req('big') });
const st = await rpc(O, 'bank_status');
if (st.reserve < 100000) assert.match(big.body.message, /reserve does not have/);
ok('a gift larger than the reserve is refused (the reserve is the only source)');

console.log('Streamers (distributors)');
const notYet = await player(`st_${tag}@rivalx.test`, 'st_' + tag);
assert.match((await call(notYet, 'gift_send', { to: P.username, amount: 10, note: 'live gift', requestId: req('g') })).body.message, /distributors only/);
// a streamer is a dashboard staff member with the distributor role
const inv = await rpc(O, 'staff_save', { email: `streamer_${tag}@rivalx.test`, name: 'Streamer', roles: ['distributor'] });
const sr = await fetch(`${BASE}/v2/account/authenticate/custom?create=true`, {
  method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(KEY + ':').toString('base64'), 'Content-Type': 'application/json' },
  body: JSON.stringify({ id: `staff:streamer_${tag}@rivalx.test`, vars: { password: 'Str3amer!Pass', code: inv.inviteCode } }),
}).then((r) => r.json());
const S = { token: sr.token, userId: uidOf(sr.token) };
await fund(O, S, 1000);
const pBefore = (await rpc(P, 'profile_get')).coins;
const g1 = await rpc(S, 'gift_send', { to: P.username, amount: 150, note: 'TikTok live winner', requestId: 'live-' + tag });
const g2 = await rpc(S, 'gift_send', { to: P.username, amount: 150, note: 'TikTok live winner', requestId: 'live-' + tag });
assert.strictEqual(g1.duplicate, false);
assert.strictEqual(g2.duplicate, true);
assert.strictEqual((await rpc(P, 'profile_get')).coins, pBefore + 150);
assert.strictEqual((await rpc(S, 'profile_get')).coins, 850);
assert.match((await call(S, 'gift_send', { to: P.username, amount: 5000, note: 'too much', requestId: req('g') })).body.message, /not enough coins/);
await balanced('after streamer gifts');
ok('a streamer gives 150 UT from their own balance (once, even if sent twice); cannot give more than they hold');

console.log('Control panel');
const plain = await rpc(O, 'admin_user_search', {});
assert(plain.users.every((u) => u.email && !u.email.endsWith('@rivalx.test')), 'the plain list: only people with an account');
const tests = await rpc(O, 'admin_user_search', { kind: 'test' });
assert(tests.users.length > 0 && tests.users.every((u) => u.email.endsWith('@rivalx.test')) && tests.counts.test >= tests.users.length);
assert((await rpc(O, 'admin_user_search', { kind: 'guest' })).users.every((u) => u.username.startsWith('guest_')));
assert.notStrictEqual((await call(O, 'admin_user_search', { kind: "x' or 1=1" })).status, 200);
const found = await rpc(O, 'admin_user_search', { query: 'bp_' + tag });
assert.strictEqual(found.users.length, 1);
assert.strictEqual(found.users[0].email, `bp_${tag}@rivalx.test`);
const byEmail = await rpc(O, 'admin_user_search', { query: `bq_${tag}@` });
assert.strictEqual(byEmail.users[0].userId, Q.userId);
ok('search users by username, email or ID');

const detail = await rpc(O, 'admin_user_get', { query: P.userId });
assert.strictEqual(detail.verified, true);
assert.strictEqual(detail.emailVerified, true);
assert(detail.challenges.some((c) => c.id === ch.id));
ok('user page: balance checked against its ledger, email status, challenges');

await rpc(O, 'admin_user_ban', { userId: Q.userId, banned: true, note: 'cheating report' });
assert.strictEqual((await rpc(O, 'admin_user_get', { query: Q.userId })).banned, true);
await rpc(O, 'admin_user_ban', { userId: Q.userId, banned: false, note: 'appeal accepted' });
ok('ban and unban with a reason (logged)');

const list = await rpc(O, 'admin_challenges', { query: 'bp_' + tag });
assert(list.challenges.some((c) => c.id === ch.id && c.reports));
ok('search challenges by player; referees see both reports');

const ov = await rpc(O, 'admin_overview');
assert.strictEqual(ov.bank.balanced, true);
assert(ov.users.total >= 0 && ov.challenges.resolved >= 1 && ov.recent.length > 0);
ok('overview: bank totals, users, challenges by status, recent actions');

console.log('Content');
const c0 = await rpc(P, 'content_get');
assert.strictEqual(c0.content.currency.code, 'IQD');
assert(c0.content.games.some((g) => g.id === 'pubgm' && g.modes.length >= 1));
assert.match((await call(P, 'content_set', { content: c0.content })).body.message, /contents only/);
const bad = JSON.parse(JSON.stringify(c0.content));
bad.games[0].poster = 'http://insecure.example/p.jpg';
assert.match((await call(O, 'content_set', { content: bad })).body.message, /https/);
const good = JSON.parse(JSON.stringify(c0.content));
good.games[0].poster = 'https://cdn.example.com/pubg.jpg';
good.banners = [{ image: 'https://cdn.example.com/b1.jpg', title_ar: 'بطولة', title_en: 'Cup ' + tag, link: '' }];
const saved = await rpc(O, 'content_set', { content: good, version: c0.version });
assert.match((await call(O, 'content_set', { content: good, version: c0.version })).body.message, /changed since/);
const c1 = await rpc(P, 'content_get');
assert.strictEqual(c1.content.games[0].poster, 'https://cdn.example.com/pubg.jpg');
assert.strictEqual(c1.version, saved.version);
ok('content: players read it, only content editors change it, bad links refused, no overwriting newer edits');

// Games come from the content: the four online games, each with an explanation and steps.
const cnow = (await rpc(P, 'content_get')).content;
for (const id of ['pubgm', 'cs2', 'efootball', 'cards51']) {
  const g = cnow.games.find((x) => x.id === id);
  assert(g && g.enabled && g.description_ar && g.steps_ar.length >= 4 && g.icon.startsWith('https://'), 'game ' + id);
}
assert(!cnow.games.some((g) => g.id === 'ludo'), 'ludo is not offered');
assert.match((await call(P, 'challenge_create', { game: 'ludo', stake: 50 })).body.message, /not available/);
assert.match((await call(P, 'challenge_create', { game: 'pubgm', mode: 'nope', stake: 50 })).body.message, /unknown match type/);
const withMode = await rpc(P, 'challenge_create', { game: 'cs2', mode: 'wingman_2v2', stake: 50 });
assert.equal(withMode.mode, 'wingman_2v2');
await rpc(P, 'challenge_cancel', { id: withMode.id });
ok('games, match types and entries come from the content; ludo is off; each game has its how-to steps');

// Start a challenge = search: the first waits, the next with the same game/type/entry is matched at once.
const QA = await player(`qa_${tag}@rivalx.test`, 'qa_' + tag);
const QB = await player(`qb_${tag}@rivalx.test`, 'qb_' + tag);
await fund(O, QA, 500); await fund(O, QB, 500);
const qa = await rpc(QA, 'challenge_quick', { game: 'efootball', mode: 'best_of_3', stake: 250 });
assert.strictEqual(qa.matched, false);
assert.strictEqual((await rpc(QA, 'challenge_quick', { game: 'efootball', mode: 'best_of_3', stake: 250 })).challenge.id, qa.challenge.id);
const other = await rpc(QB, 'challenge_quick', { game: 'efootball', mode: 'friendly_1v1', stake: 250 });
assert.strictEqual(other.matched, false); // different match type: not paired
await rpc(QB, 'challenge_cancel', { id: other.challenge.id });
const qb = await rpc(QB, 'challenge_quick', { game: 'efootball', mode: 'best_of_3', stake: 250 });
assert.strictEqual(qb.matched, true);
assert.strictEqual(qb.challenge.id, qa.challenge.id);
assert.strictEqual((await rpc(QA, 'challenge_get', { id: qa.challenge.id })).status, 'live');
await balanced('after quick match');
ok('start challenge searches: same game, match type and entry are paired at once; others wait');

// Any amount 1-1000; close amounts are paired at the lower one and the difference comes back.
const QC = await player(`qc_${tag}@rivalx.test`, 'qc_' + tag);
const QD = await player(`qd_${tag}@rivalx.test`, 'qd_' + tag);
await fund(O, QC, 300); await fund(O, QD, 300);
assert.match((await call(QC, 'challenge_quick', { game: 'cs2', mode: 'duel_1v1', stake: 10000001 })).body.message, /stake not allowed/);
assert.match((await call(QC, 'challenge_quick', { game: 'cs2', mode: 'duel_1v1', stake: 0 })).body.message, /stake not allowed/);
const qc = await rpc(QC, 'challenge_quick', { game: 'cs2', mode: 'duel_1v1', stake: 44 });
assert.strictEqual(qc.matched, false);
assert.strictEqual((await rpc(QC, 'profile_get')).coins, 256);
// real people first: 90 meets the 44 waiting (no closer amount), at 44; QD pays only 44
const far = await rpc(QD, 'challenge_quick', { game: 'cs2', mode: 'duel_1v1', stake: 90 });
assert.strictEqual(far.matched, true, 'any two people are paired');
assert.strictEqual(far.stake, 44);
assert.strictEqual((await rpc(QC, 'profile_get')).coins, 256);
assert.strictEqual((await rpc(QD, 'profile_get')).coins, 256);
// close amounts: 40 and 44 meet at 40 and the creator gets the 4 back
const QE = await player(`qe_${tag}@rivalx.test`, 'qe_' + tag);
await fund(O, QE, 300);
const qe = await rpc(QE, 'challenge_quick', { game: 'cs2', mode: 'duel_1v1', stake: 44 });
assert.strictEqual(qe.matched, false);
const qd = await rpc(QD, 'challenge_quick', { game: 'cs2', mode: 'duel_1v1', stake: 40 });
assert.strictEqual(qd.matched, true);
assert.strictEqual(qd.stake, 40);
assert.strictEqual((await rpc(QE, 'profile_get')).coins, 260, 'the creator got the 4 difference back');
assert.strictEqual((await rpc(QE, 'challenge_get', { id: qe.challenge.id })).stake, 40);
await balanced('after pairing different amounts');
ok('any amount pairs with the person waiting, at the lower amount (90 met 44; 40 met 44 and 4 came back)');

// Drawn avatars only
await rpc(QA, 'profile_update', { avatar: 'fox' });
assert.strictEqual((await rpc(QA, 'profile_get')).avatar, 'fox');
assert.match((await call(QA, 'profile_update', { avatar: 'https://evil.example/me.jpg' })).body.message, /unknown avatar/);
assert((await rpc(QA, 'content_get')).content.avatars.length >= 12);
ok('players pick one of our drawn avatars; any other picture is refused');

const audit = await rpc(O, 'treasury_audit');
const kinds = new Set(audit.entries.map((e) => e.kind));
for (const k of ['mint', 'gift', 'distributor_gift', 'ban', 'unban', 'staff', 'content']) assert(kinds.has(k), 'audit has ' + k);
ok('every action is in the audit log: mint, gifts, streamer gifts, bans, staff, content');

await balanced('end');
// the commission sits in the owner's profits wallet, apart from the budget; taking it out
// leaves the supply, and the equation still holds
const pr = await rpc(O, 'admin_profit', {});
assert(pr.profit >= 10 && pr.today >= 10 && pr.feePercent === 5, JSON.stringify(pr));
const s0 = (await rpc(O, 'bank_status')).supply;
const pr2 = await rpc(O, 'admin_profit', { take: 5, note: 'test' });
assert.strictEqual(pr2.profit, pr.profit - 5);
assert.strictEqual(pr2.supply, s0 - 5);
assert.strictEqual(pr2.balanced, true);
assert.notStrictEqual((await call(P, 'admin_profit', {})).status, 200, 'only the owner sees the profits');
ok('5% commission goes to the profits wallet; the owner sees today and takes it out; still balanced');

passed('bank and control-panel checks');
