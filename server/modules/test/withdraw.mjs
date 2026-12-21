// Withdrawals: any verified player asks, the dinars are held at once, a treasurer pays (the
// dinars go back to the reserve) or rejects (they go back to the player). The money equation
// holds at every step.
import assert from 'node:assert';
import { rpc, call, player, treasurer, fund, ok, passed } from './lib.mjs';

const tag = Date.now().toString(36);
const T = await treasurer();
const P = await player(`wd_${tag}@rivalx.test`, 'wd_' + tag);
await fund(T, P, 50000);
await rpc(P, 'wallet_pin_set', { pin: '2580' });
await rpc(T, 'admin_withdraw_settings', {
  set: { enabled: true, minIqd: 5000, maxIqd: 40000, dailyMax: 60000, minAccountDays: 0, methods: [{ id: 'zaincash', label: 'زين كاش', enabled: true }, { id: 'superqi', label: 'سوبر كي', enabled: true }] },
});
const err = async (body) => JSON.stringify((await call(P, 'withdraw_submit', body)).body);

const info = await rpc(P, 'withdraw_info', {});
assert.strictEqual(info.balance, 50000);
assert.deepStrictEqual(info.methods.map((m) => m.id), ['zaincash', 'superqi']);

const base = { method: 'zaincash', account: '07701234567', name: 'Ali Hassan', pin: '2580' };
assert.match(await err({ ...base, amount: 1000 }), /wd_below_min/);
assert.match(await err({ ...base, amount: 45000 }), /wd_above_max/);
assert.match(await err({ ...base, amount: 10000, pin: '0000' }), /w_pin_wrong/);
assert.match(await err({ ...base, amount: 10000, method: 'bitcoin' }), /wd_method/);
assert.match(await err({ ...base, amount: 10000, account: 'abc' }), /wd_account/);
ok('limits, PIN, method and account number are checked');

// ask: the dinars are held at once
const w1 = await rpc(P, 'withdraw_submit', { ...base, amount: 20000 });
assert.match(w1.id, /^WD[0-9]{9}$/);
assert.strictEqual(w1.status, 'pending');
assert.strictEqual(w1.account, '••••4567', 'the player sees the account masked');
assert.strictEqual((await rpc(P, 'profile_get')).coins, 30000);
assert.match(await err({ ...base, amount: 5000 }), /wd_pending/);
let bank = await rpc(T, 'bank_status');
assert(bank.payout >= 20000 && bank.balanced, JSON.stringify(bank));
ok('a request holds the dinars at once; one open request per player');

// the treasurer sees the full account number and pays it
const list = await rpc(T, 'admin_withdrawals', { status: 'pending' });
const row = list.orders.find((x) => x.id === w1.id);
assert.strictEqual(row.account, '07701234567');
assert.match(JSON.stringify((await call(T, 'admin_withdraw_resolve', { id: w1.id, paid: true })).body), /transfer number/);
const paid = await rpc(T, 'admin_withdraw_resolve', { id: w1.id, paid: true, payRef: 'ZC998877' });
assert.strictEqual(paid.status, 'paid');
assert.match(JSON.stringify((await call(T, 'admin_withdraw_resolve', { id: w1.id, paid: true, payRef: 'ZC998877' })).body), /already/);
assert.strictEqual((await rpc(P, 'profile_get')).coins, 30000, 'paid once, nothing comes back');
bank = await rpc(T, 'bank_status');
assert(bank.balanced && bank.paidOutTotal >= 20000, JSON.stringify(bank));
ok('paid once: the held dinars go to the reserve and the equation still holds');

// rejected: the dinars come back
const w2 = await rpc(P, 'withdraw_submit', { ...base, method: 'superqi', amount: 10000 });
assert.strictEqual((await rpc(P, 'profile_get')).coins, 20000);
await rpc(T, 'admin_withdraw_resolve', { id: w2.id, paid: false, note: 'wrong name' });
assert.strictEqual((await rpc(P, 'profile_get')).coins, 30000);
// the daily limit counts what was paid and what waits
const w3 = await rpc(P, 'withdraw_submit', { ...base, amount: 30000 });
assert.match(JSON.stringify((await call(P, 'withdraw_cancel', { id: 'WD000000000' })).body), /no such/);
await rpc(P, 'withdraw_cancel', { id: w3.id });
assert.strictEqual((await rpc(P, 'profile_get')).coins, 30000);
assert.match(await err({ ...base, amount: 40001 }), /wd_above_max|wd_daily/);
ok('rejected or cancelled: the dinars return to the player');

const mine = await rpc(P, 'withdraw_mine', {});
assert.deepStrictEqual(mine.orders.slice(0, 3).map((o) => o.status), ['cancelled', 'rejected', 'paid']);
const integ = await rpc(T, 'bank_integrity');
assert.strictEqual(integ.ok, true, JSON.stringify({ bank: integ.bank, sig: integ.signatures, bad: integ.badWallets }));
assert(integ.signatures.keySet && integ.signatures.checked > 0, JSON.stringify(integ.signatures));
ok('every movement is signed and the integrity check passes');

// Play-through: dinars that came in must be played 1.1x before they can leave
const Q = await player(`pt_${tag}@rivalx.test`, 'pt_' + tag);
const R = await player(`pr_${tag}@rivalx.test`, 'pr_' + tag);
await fund(T, Q, 10000, true);
await fund(T, R, 10000);
await rpc(Q, 'wallet_pin_set', { pin: '2580' });
await rpc(T, 'admin_wallet_policy', { set: { p2p: true, perTransferMax: 100000, dailyMax: 1000000, minAccountDays: 0 } });
let qi = await rpc(Q, 'withdraw_info', {});
assert.strictEqual(qi.playThrough.need, 11000);
assert.match(JSON.stringify((await call(Q, 'withdraw_submit', { ...base, amount: 5000 })).body), /pt_need:11000/);
const rw = await rpc(R, 'wallet_info', {});
assert.match(JSON.stringify((await call(Q, 'wallet_transfer', { to: rw.walletId, amount: 100, pin: '2580', requestId: 'pt-' + tag + '-1' })).body), /pt_need/);
// R sends Q 1000: Q now has 12100 to play
await rpc(R, 'wallet_pin_set', { pin: '1357' });
const qw = await rpc(Q, 'wallet_info', {});
await rpc(R, 'wallet_transfer', { to: qw.walletId, amount: 1000, pin: '1357', requestId: 'pt-' + tag + '-2' });
assert.strictEqual((await rpc(Q, 'wallet_info', {})).playThrough.need, 12100);
// a played 5000 match lowers it for both players
const ch = await rpc(Q, 'challenge_create', { game: 'efootball', mode: 'best_of_3', stake: 5000 });
await rpc(R, 'challenge_accept', { id: ch.id });
await rpc(Q, 'challenge_report', { id: ch.id, winner: 'me', evidenceUrl: 'https://example.com/shot.png' });
await rpc(R, 'challenge_report', { id: ch.id, winner: 'opponent' });
assert.strictEqual((await rpc(Q, 'challenge_get', { id: ch.id })).status, 'resolved');
assert.strictEqual((await rpc(Q, 'wallet_info', {})).playThrough.need, 7100);
// the owner can clear it
await rpc(T, 'admin_playthrough', { userId: Q.userId, reset: true });
assert.strictEqual((await rpc(Q, 'withdraw_info', {})).playThrough.need, 0);
ok('play-through: deposits and received dinars must be played 1.1x before withdrawing or sending; matches lower it; the owner can clear it');

passed('withdrawal checks');
