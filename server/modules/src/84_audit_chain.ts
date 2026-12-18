// Tamper-evident audit log. Every entry carries the hash of the entry before it, so
// changing or deleting any past entry (even directly in the database) breaks the chain,
// and the integrity check in the dashboard shows exactly where.

function auStable(v: any): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Object.prototype.toString.call(v) === '[object Array]') {
    var parts: string[] = [];
    for (var i = 0; i < v.length; i++) parts.push(auStable(v[i]));
    return '[' + parts.join(',') + ']';
  }
  var keys = Object.keys(v).sort();
  var out: string[] = [];
  for (var k = 0; k < keys.length; k++) if (keys[k] !== 'hash') out.push(JSON.stringify(keys[k]) + ':' + auStable(v[keys[k]]));
  return '{' + out.join(',') + '}';
}

function auHash(nk: nkruntime.Nakama, entry: { [k: string]: any }): string {
  return nk.sha256Hash(String(entry['prev'] || '') + '|' + auStable(entry));
}

// Writes the audit entry chained to the previous one, together with any extra objects,
// in one transaction. Retries if another entry was written at the same moment.
function auWrite(nk: nkruntime.Nakama, entry: { [k: string]: any }, extra: any[]): void {
  for (var attempt = 0; attempt < 8; attempt++) {
    var head = nk.storageRead([{ collection: 'admin', key: 'audit_head', userId: RX.SYSTEM_USER }]);
    var prev = head.length ? String(head[0].value['hash'] || '') : 'genesis';
    var seq = head.length ? Number(head[0].value['seq'] || 0) + 1 : 1;
    entry['prev'] = prev;
    entry['seq'] = seq;
    entry['hash'] = auHash(nk, entry);
    var key = String(9999999999999 - entry['at']) + '-' + String(entry['id']).substr(0, 8);
    var writes: any[] = [
      { collection: TR_AUDIT, key: key, userId: RX.SYSTEM_USER, value: entry, version: '*', permissionRead: 0, permissionWrite: 0 },
      { collection: 'admin', key: 'audit_head', userId: RX.SYSTEM_USER, value: { hash: entry['hash'], seq: seq, at: entry['at'] }, version: head.length ? head[0].version : '*', permissionRead: 0, permissionWrite: 0 },
    ].concat(extra);
    try {
      nk.storageWrite(writes);
      return;
    } catch (e) {
      if (attempt === 7) throw e;
    }
  }
}

// Full check: the money equation, every account's balance against its own ledger, and
// the unbroken audit chain.
function rpcBankIntegrity(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  adStaff(ctx, nk);
  var started = Date.now();
  var bank = bankStatus(nk);
  var cur = RX.CURRENCY;
  var rows = nk.sqlQuery(
    "SELECT u.id, u.username, COALESCE((u.wallet::jsonb->>'" + cur + "')::bigint,0) AS bal, " +
      "COALESCE((SELECT SUM((l.changeset::jsonb->>'" + cur + "')::bigint) FROM wallet_ledger l WHERE l.user_id = u.id),0) AS led " +
      'FROM users u WHERE u.id <> $1',
    [RX.SYSTEM_USER]
  );
  var badWallets: { [k: string]: any }[] = [];
  for (var i = 0; i < rows.length; i++) {
    if (Number(rows[i].bal) !== Number(rows[i].led)) badWallets.push({ userId: String(rows[i].id), username: String(rows[i].username), balance: Number(rows[i].bal), ledger: Number(rows[i].led) });
  }
  // walk the chain from the newest entry back
  var head = nk.storageRead([{ collection: 'admin', key: 'audit_head', userId: RX.SYSTEM_USER }]);
  var expect = head.length ? String(head[0].value['hash']) : '';
  var checked = 0;
  var broken: { [k: string]: any } | null = null;
  var cursor: string | undefined = undefined;
  var legacy = 0;
  outer: for (var page = 0; page < 100; page++) {
    var res = nk.storageList(RX.SYSTEM_USER, TR_AUDIT, 100, cursor);
    var objs = res.objects || [];
    for (var j = 0; j < objs.length; j++) {
      var e = objs[j].value;
      if (!e['hash']) {
        legacy++; // written before the chain existed
        continue;
      }
      if (e['hash'] !== expect || auHash(nk, e) !== e['hash']) {
        broken = { seq: e['seq'], at: e['at'], kind: e['kind'], note: e['note'] || '' };
        break outer;
      }
      expect = String(e['prev']);
      checked++;
      if (expect === 'genesis') break outer;
    }
    if (!res.cursor) break;
    cursor = res.cursor;
  }
  if (!broken && expect !== 'genesis' && head.length && checked > 0) broken = { seq: 0, note: 'older entries are missing' };

  // every signed ledger entry (the newest 20,000) must still match its signature
  var sig = { keySet: !!bankKeyValue(nk), checked: 0, unsigned: 0, bad: [] as { [k: string]: any }[] };
  if (sig.keySet) {
    // jsonb read as text: the runtime returns raw jsonb columns as bytes
    var led = nk.sqlQuery('SELECT id::text AS id, user_id::text AS user_id, changeset::text AS changeset, metadata::text AS metadata FROM wallet_ledger ORDER BY create_time DESC LIMIT 20000', []);
    for (var r = 0; r < led.length; r++) {
      var cs: any = led[r]['changeset'];
      var md: any = led[r]['metadata'];
      try {
        if (typeof cs === 'string') cs = JSON.parse(cs);
        if (typeof md === 'string') md = JSON.parse(md);
      } catch (x) {}
      if (!md || !md['sig']) {
        sig.unsigned++;
        continue;
      }
      sig.checked++;
      if (!bankVerify(nk, String(led[r]['user_id']), cs || {}, md)) {
        if (sig.bad.length < 50) sig.bad.push({ id: String(led[r]['id']), userId: String(led[r]['user_id']), reason: md['reason'] || '', at: md['at'] || 0 });
      }
    }
  }
  var ok = bank.balanced && badWallets.length === 0 && !broken && sig.bad.length === 0;
  if (!ok) logger.error('RivalX integrity check FAILED: balanced=%s wallets=%d chain=%s', String(bank.balanced), badWallets.length, broken ? 'broken' : 'ok');
  return JSON.stringify({
    ok: ok,
    bank: bank,
    accountsChecked: rows.length,
    badWallets: badWallets.slice(0, 50),
    chain: { entries: checked, legacy: legacy, intact: !broken, broken: broken },
    signatures: { keySet: sig.keySet, checked: sig.checked, unsigned: sig.unsigned, intact: sig.bad.length === 0, bad: sig.bad },
    ms: Date.now() - started,
  });
}
