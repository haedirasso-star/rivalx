// Integrity check: catches a wallet changed outside the bank, and any edited audit entry.
// Tampers with the database directly (as an attacker with DB access would), then restores it.
// RX_DB: postgres URL of the server's database.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { rpc, player, treasurer, fund, ok, passed } from './lib.mjs';

const DB = process.env.RX_DB || 'postgresql://postgres@127.0.0.1:5432/nk7';
const sql = (q) => execFileSync('psql', [DB, '-tAc', q]).toString().trim();

const O = await treasurer();
const tag = Date.now().toString(36);
const P = await player(`ig_${tag}@rivalx.test`, 'ig_' + tag);
await fund(O, P, 200);
let r = await rpc(O, 'bank_integrity');
assert.strictEqual(r.ok, true, JSON.stringify(r));
assert(r.chain.entries > 0 && r.chain.intact);
ok(`clean: equation balanced, ${r.accountsChecked} accounts match their ledgers, ${r.chain.entries} chained audit entries`);

// someone edits a balance directly in the database
sql(`UPDATE users SET wallet = jsonb_set(wallet::jsonb, '{coins}', '999999') WHERE id = '${P.userId}'`);
r = await rpc(O, 'bank_integrity');
assert.strictEqual(r.ok, false);
assert(r.badWallets.some((w) => w.userId === P.userId && w.balance === 999999 && w.ledger === 200));
assert.strictEqual(r.bank.balanced, false);
sql(`UPDATE users SET wallet = jsonb_set(wallet::jsonb, '{coins}', '200') WHERE id = '${P.userId}'`);
ok('a balance edited behind the bank is caught (equation + that account against its ledger)');

// someone rewrites an audit entry
const key = sql(`SELECT key FROM storage WHERE collection='treasury_audit' AND value->>'hash' IS NOT NULL ORDER BY key LIMIT 1 OFFSET 2`);
const before = sql(`SELECT value->>'note' FROM storage WHERE collection='treasury_audit' AND key='${key}'`);
sql(`UPDATE storage SET value = jsonb_set(value, '{note}', '"edited"') WHERE collection='treasury_audit' AND key='${key}'`);
r = await rpc(O, 'bank_integrity');
assert.strictEqual(r.ok, false);
assert.strictEqual(r.chain.intact, false);
sql(`UPDATE storage SET value = jsonb_set(value, '{note}', '${JSON.stringify(before).replace(/'/g, "''")}') WHERE collection='treasury_audit' AND key='${key}'`);
r = await rpc(O, 'bank_integrity');
assert.strictEqual(r.ok, true, JSON.stringify(r.chain));
ok('an edited audit entry breaks the chain and is shown; restoring it makes the check pass again');

passed('integrity checks');
