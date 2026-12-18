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

// players cannot buy or see the numbers
assert.notStrictEqual((await call(P, 'sales_info', {})).status, 200);
assert.notStrictEqual((await call(P, 'purchase_submit', { method: 'zaincash', iqd: 10000, ref: 'ZC12345', photo: jpg })).status, 200);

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

passed('sales: numbers, orders, approval once, rejection');
