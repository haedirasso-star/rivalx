// Selling balance to streamers: payment numbers from the dashboard, an order with the transfer
// number and receipt, approval pays once from the reserve, rejection frees the number.
import assert from 'node:assert';
import { rpc, call, player, treasurer, ensureReserve, passed } from './lib.mjs';

const tag = Date.now().toString(36);
const T = await treasurer(); // owner: has every role, including distributor
const P = await player(`sp_${tag}@rivalx.test`, 'sp_' + tag);
await ensureReserve(T, 200000);

// a 1x1 JPEG is enough for a receipt photo
const jpg = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

const settings = await rpc(T, 'admin_sales_settings', {
  set: {
    rate: 1000,
    minIqd: 5000,
    maxIqd: 1000000,
    methods: [
      { id: 'zaincash', label: 'زين كاش', kind: 'transfer', number: '07700000000', name: 'RivalX', enabled: true },
      { id: 'fib', label: 'FIB', kind: 'transfer', number: '7000000000', name: 'RivalX', enabled: true },
      { id: 'superqi', label: 'سوبر كي', kind: 'transfer', number: '', enabled: true },
      { id: 'asiacell', label: 'آسيا سيل', kind: 'card', enabled: true },
      { id: 'old', label: 'Old', kind: 'transfer', number: '1', enabled: false },
    ],
  },
});
assert.strictEqual(settings.rate, 1000);

// deposits are open to every verified player
const pinfo = await rpc(P, 'sales_info', {});
assert(pinfo.methods.some((m) => m.id === 'zaincash'), 'a player sees the payment numbers');
const pref = 'PZ' + Date.now();
const pord = await rpc(P, 'purchase_submit', { method: 'zaincash', iqd: 10000, ref: pref, photo: jpg });
assert.strictEqual(pord.status, 'pending');
await rpc(T, 'admin_sale_resolve', { id: pord.id, approve: false, note: 'test cleanup' });

const info = await rpc(T, 'sales_info', {});
const ids = info.methods.map((m) => m.id);
assert(ids.includes('zaincash') && ids.includes('asiacell'), 'enabled methods are listed');
assert(!ids.includes('old') && !ids.includes('superqi'), 'off or without a number: hidden');

// checks on the order
const ref = 'ZC' + Date.now();
assert.match((await call(T, 'purchase_submit', { method: 'zaincash', iqd: 1000, ref, photo: jpg })).body.message, /minimum/);
assert.match((await call(T, 'purchase_submit', { method: 'zaincash', iqd: 25000, ref })).body.message, /photo/);
assert.match((await call(T, 'purchase_submit', { method: 'asiacell', iqd: 25000, ref: '12ab' })).body.message, /card number/);

const before = (await rpc(T, 'profile_get')).coins;
const o = await rpc(T, 'purchase_submit', { method: 'zaincash', iqd: 25000, ref, photo: jpg, phone: '07701234567', payer: 'Abbas' });
assert.match(o.id, /^PO[0-9]{9}$/);
assert.strictEqual(o.coins, 25000);
assert.strictEqual(o.status, 'pending');
assert.strictEqual(o.photo, undefined, 'lists never carry the photo');
// the same transfer twice is refused
assert.match((await call(T, 'purchase_submit', { method: 'zaincash', iqd: 25000, ref, photo: jpg })).body.message, /already/);

const list = await rpc(T, 'admin_sales', { status: 'pending' });
assert(list.orders.some((x) => x.id === o.id) && list.pending >= 1);
const full = await rpc(T, 'admin_sale_get', { id: o.id });
assert.strictEqual(full.photo, jpg);

// approve: paid once
const ok = await rpc(T, 'admin_sale_resolve', { id: o.id, approve: true });
assert.strictEqual(ok.status, 'approved');
assert.strictEqual((await rpc(T, 'profile_get')).coins, before + 25000);
assert.match((await call(T, 'admin_sale_resolve', { id: o.id, approve: true })).body.message, /already/);
assert.strictEqual((await rpc(T, 'profile_get')).coins, before + 25000);

// reject: the card number can be sent again
const card = String(Date.now()).padEnd(14, '7');
const o2 = await rpc(T, 'purchase_submit', { method: 'asiacell', iqd: 10000, ref: card });
assert.match((await call(T, 'admin_sale_resolve', { id: o2.id, approve: false })).body.message, /why/);
const no = await rpc(T, 'admin_sale_resolve', { id: o2.id, approve: false, note: 'card already used' });
assert.strictEqual(no.status, 'rejected');
const o3 = await rpc(T, 'purchase_submit', { method: 'asiacell', iqd: 10000, ref: card });
await rpc(T, 'admin_sale_resolve', { id: o3.id, approve: false, note: 'test cleanup' });

const mine = await rpc(T, 'purchase_mine', {});
assert(mine.orders.some((x) => x.id === o.id && x.status === 'approved'));

const bank = await rpc(T, 'bank_status');
assert.strictEqual(bank.balanced, true, JSON.stringify(bank));
assert(bank.soldIqd >= 25000);

// a celebrity is a player the owner marks: they buy in the app and give without player limits
assert.notStrictEqual((await call(P, 'admin_creator_set', { userId: P.userId, on: true })).status, 200, 'players cannot mark themselves');
await rpc(T, 'admin_creator_set', { userId: P.userId, on: true });
assert.strictEqual((await rpc(P, 'profile_get')).creator, true);
assert((await rpc(P, 'sales_info', {})).methods.length > 0);
const po = await rpc(P, 'purchase_submit', { method: 'fib', iqd: 50000, ref: 'FIB' + Date.now(), photo: jpg });
await rpc(T, 'admin_sale_resolve', { id: po.id, approve: true });
assert.strictEqual((await rpc(P, 'wallet_info')).coins, 50000);
const fan = await player(`sf_${tag}@rivalx.test`, 'sf_' + tag);
const fanId = (await rpc(fan, 'wallet_info')).walletId;
assert.strictEqual((await rpc(P, 'wallet_lookup', { walletId: (await rpc(P, 'wallet_info')).walletId === fanId ? '' : fanId })).username, 'sf_' + tag);
await rpc(P, 'wallet_pin_set', { pin: '583920' });
// even with player transfers off and a small limit, a celebrity can give
await rpc(T, 'admin_wallet_policy', { set: { p2p: false, perTransferMax: 100, dailyMax: 100, minAccountDays: 5 } });
const gift = await rpc(P, 'wallet_transfer', { to: fanId, amount: 20000, pin: '583920', note: 'فائز البطولة', requestId: 'cg' + Date.now().toString(36) });
assert.strictEqual(gift.kind, 'gift');
assert.strictEqual((await rpc(fan, 'wallet_info')).coins, 20000);
// the fan cannot pass it on while transfers are off
await rpc(fan, 'wallet_pin_set', { pin: '583920' });
assert.match(JSON.stringify((await call(fan, 'wallet_transfer', { to: (await rpc(P, 'wallet_info')).walletId, amount: 10, pin: '583920', requestId: 'cf' + Date.now().toString(36) })).body), /w_off/);
await rpc(T, 'admin_wallet_policy', { set: { p2p: true, perTransferMax: 1000, dailyMax: 3000, minAccountDays: 1 } });
await rpc(T, 'admin_creator_set', { userId: P.userId, on: false });
assert.strictEqual((await call(P, 'sales_info', {})).status, 200, 'without the mark a player still deposits like everyone');

// verification: a player asks, the owner rejects then approves; approved = celebrity
const V = await player(`sv_${tag}@rivalx.test`, 'sv_' + tag);
assert.strictEqual((await rpc(V, 'verify_status')).status, 'none');
assert.match((await call(V, 'verify_request', { platform: 'myspace', link: '@me' })).body.message, /platform/);
await rpc(V, 'verify_request', { platform: 'tiktok', link: 'https://www.tiktok.com/@sv_' + tag, followers: 120000, name: 'SV' });
assert.strictEqual((await rpc(V, 'verify_status')).status, 'pending');
assert.match((await call(V, 'verify_request', { platform: 'tiktok', link: '@x' })).body.message, /reviewed/);
assert.notStrictEqual((await call(V, 'admin_verify_list', {})).status, 200);
let vl = await rpc(T, 'admin_verify_list', { status: 'pending' });
let vr = vl.requests.find((x) => x.username === 'sv_' + tag);
assert(vr && vr.followers === 120000 && vl.pending >= 1);
await rpc(T, 'admin_verify_resolve', { key: vr.key, approve: false, note: 'account too small' });
const rej = await rpc(V, 'verify_status');
assert.strictEqual(rej.status, 'rejected');
assert.strictEqual(rej.note, 'account too small');
await rpc(V, 'verify_request', { platform: 'youtube', link: '@sv_' + tag, followers: 500000 });
vl = await rpc(T, 'admin_verify_list', { status: 'pending' });
vr = vl.requests.find((x) => x.username === 'sv_' + tag);
await rpc(T, 'admin_verify_resolve', { key: vr.key, approve: true });
assert.strictEqual((await rpc(V, 'verify_status')).status, 'approved');
assert.strictEqual((await rpc(V, 'profile_get')).creator, true);
assert((await rpc(V, 'sales_info', {})).methods.length > 0, 'verified accounts can buy');

passed('sales: numbers, orders, approval once, rejection, verification');
