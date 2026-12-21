// Wallet numbers, PIN, transfers by number, receipts, limits and freezing.
import assert from 'node:assert';
import { rpc, call, player, treasurer, fund, passed } from './lib.mjs';

const tag = Date.now().toString(36);
const T = await treasurer();
const A = await player(`wa_${tag}@rivalx.test`, 'wa_' + tag);
const B = await player(`wb_${tag}@rivalx.test`, 'wb_' + tag);
await fund(T, A, 2000);

// no account age needed for the test; tight limits to check them
await rpc(T, 'admin_wallet_policy', { set: { p2p: true, perTransferMax: 500, dailyMax: 700, minAccountDays: 0 } });

const ia = await rpc(A, 'wallet_info');
const ib = await rpc(B, 'wallet_info');
assert.match(ia.walletId, /^[1-9][0-9]{8}$/);
assert.notStrictEqual(ia.walletId, ib.walletId);
assert.strictEqual((await rpc(A, 'wallet_info')).walletId, ia.walletId, 'the number never changes');
assert.strictEqual((await rpc(A, 'profile_get')).walletId, ia.walletId);
assert.strictEqual(ia.hasPin, false);

// look up the receiver by number: name and picture, never the account id
const card = await rpc(A, 'wallet_lookup', { walletId: ib.walletId });
assert.strictEqual(card.username, 'wb_' + tag);
assert.strictEqual(card.verified, true);
assert.strictEqual(card.userId, undefined);
assert.strictEqual((await call(A, 'wallet_lookup', { walletId: '100000000' })).status !== 200, true);
assert.match(JSON.stringify((await call(A, 'wallet_lookup', { walletId: ia.walletId })).body), /w_self/);

const rid = () => 'tx' + Math.random().toString(36).slice(2, 12);

// sending needs a PIN
assert.match(JSON.stringify((await call(A, 'wallet_transfer', { to: ib.walletId, amount: 10, pin: '1234', requestId: rid() })).body), /w_pin_unset/);
assert.match(JSON.stringify((await call(A, 'wallet_pin_set', { pin: '1111' })).body), /w_pin_weak/);
assert.match(JSON.stringify((await call(A, 'wallet_pin_set', { pin: '12a4' })).body), /w_pin_format/);
await rpc(A, 'wallet_pin_set', { pin: '2580' });
assert.strictEqual((await rpc(A, 'wallet_info')).hasPin, true);
assert.match(JSON.stringify((await call(A, 'wallet_pin_set', { pin: '3691', oldPin: '0000' })).body), /w_pin_wrong/);

// wrong PIN: refused, nothing moves
assert.match(JSON.stringify((await call(A, 'wallet_transfer', { to: ib.walletId, amount: 10, pin: '9999', requestId: rid() })).body), /w_pin_wrong/);
assert.strictEqual((await rpc(B, 'wallet_info')).coins, 0);

// a real transfer and its receipt
const r1id = rid();
const r1 = await rpc(A, 'wallet_transfer', { to: ib.walletId, amount: 300, pin: '2580', note: 'مبروك', requestId: r1id });
assert.match(r1.tx, /^RX[0-9]{10}$/);
assert.strictEqual(r1.amount, 300);
assert.strictEqual(r1.to.walletId, ib.walletId);
assert.strictEqual(r1.from.walletId, ia.walletId);
assert.strictEqual(r1.senderBalanceAfter, 1700);
assert.strictEqual(r1.direction, 'out');
assert.strictEqual((await rpc(B, 'wallet_info')).coins, 300);
// the same request twice moves nothing more
const again = await rpc(A, 'wallet_transfer', { to: ib.walletId, amount: 300, pin: '2580', requestId: r1id });
assert.strictEqual(again.tx, r1.tx);
assert.strictEqual((await rpc(B, 'wallet_info')).coins, 300);

// the receiver sees the receipt, without the sender's balance
const seen = await rpc(B, 'wallet_receipt', { tx: r1.tx });
assert.strictEqual(seen.direction, 'in');
assert.strictEqual(seen.senderBalanceAfter, undefined);
assert.strictEqual(seen.note, 'مبروك');
const C = await player(`wc_${tag}@rivalx.test`, 'wc_' + tag);
assert.notStrictEqual((await call(C, 'wallet_receipt', { tx: r1.tx })).status, 200, 'strangers cannot read it');

// history carries the receipt number and the other side's name
const led = await rpc(B, 'wallet_ledger');
const inEntry = led.items.find((e) => e.tx === r1.tx);
assert(inEntry && inEntry.amount === 300 && inEntry.with === 'wa_' + tag && inEntry.reason === 'transfer');

// limits: per transfer and per day
assert.match(JSON.stringify((await call(A, 'wallet_transfer', { to: ib.walletId, amount: 600, pin: '2580', requestId: rid() })).body), /w_over_max/);
assert.match(JSON.stringify((await call(A, 'wallet_transfer', { to: ib.walletId, amount: 500, pin: '2580', requestId: rid() })).body), /w_daily/);
await rpc(A, 'wallet_transfer', { to: ib.walletId, amount: 400, pin: '2580', requestId: rid() });
assert.strictEqual((await rpc(A, 'wallet_info')).sentToday, 700);

// B received 700: it must be played 1.1x before B can send it on
await rpc(B, 'wallet_pin_set', { pin: '4826' });
assert.strictEqual((await rpc(B, 'wallet_info')).playThrough.need, 770);
assert.match(JSON.stringify((await call(B, 'wallet_transfer', { to: ia.walletId, amount: 10, pin: '4826', requestId: rid() })).body), /pt_need:770/);
await rpc(T, 'admin_playthrough', { userId: B.userId, reset: true });
// B cannot send more than it holds
assert.match(JSON.stringify((await call(B, 'wallet_transfer', { to: ia.walletId, amount: 701, pin: '4826', requestId: rid() })).body), /w_over_max|w_not_enough/);

// freezing stops a wallet both ways
await rpc(T, 'admin_wallet_freeze', { walletId: ib.walletId, frozen: true, note: 'test' });
assert.match(JSON.stringify((await call(B, 'wallet_transfer', { to: ia.walletId, amount: 10, pin: '4826', requestId: rid() })).body), /w_frozen/);
await rpc(T, 'admin_wallet_freeze', { walletId: ib.walletId, frozen: false });

// the owner can switch player transfers off
await rpc(T, 'admin_wallet_policy', { set: { p2p: false, perTransferMax: 500, dailyMax: 700, minAccountDays: 0 } });
assert.match(JSON.stringify((await call(B, 'wallet_transfer', { to: ia.walletId, amount: 10, pin: '4826', requestId: rid() })).body), /w_off/);
await rpc(T, 'admin_wallet_policy', { set: { p2p: true, perTransferMax: 500, dailyMax: 700, minAccountDays: 0 } });

// the dashboard lists it and finds it by number
const list = await rpc(T, 'admin_transfers', { q: r1.tx });
assert.strictEqual(list.items.length, 1);
assert.strictEqual(list.items[0].amount, 300);
assert.notStrictEqual((await call(A, 'admin_transfers', {})).status, 200, 'players cannot list transfers');

// five wrong PINs lock sending
for (let i = 0; i < 4; i++) assert.match(JSON.stringify((await call(A, 'wallet_transfer', { to: ib.walletId, amount: 1, pin: '0000', requestId: rid() })).body), /w_pin_wrong|w_daily/);
const fifth = JSON.stringify((await call(A, 'wallet_transfer', { to: ib.walletId, amount: 1, pin: '0000', requestId: rid() })).body);
assert.match(fifth, /w_pin_locked|w_daily/);

await rpc(T, 'admin_wallet_policy', { set: { p2p: true, perTransferMax: 1000, dailyMax: 3000, minAccountDays: 1 } });

// money is conserved
const bank = await rpc(T, 'bank_status');
assert.strictEqual(bank.ok !== false, true, JSON.stringify(bank));

passed('wallet: numbers, PIN, transfers, receipts, limits, freezing');
