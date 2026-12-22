// RivalX staff accounts: the people who run the platform from the dashboard.
// They are separate from player accounts: they sign in only through the dashboard
// (custom id "staff:<email>"), cannot play, and never appear among players.
//
// The first owner is activated once with a setup code whose SHA-256 is in the server
// setting RIVALX_SETUP_HASH (optionally only for RIVALX_OWNER_EMAIL). After an owner
// exists, setup is closed for good. The owner adds staff from the dashboard; each new
// person gets a one-time invite code and chooses their own password.

var ST_COLLECTION = 'staff';
var ST_INVITE_MS = 7 * 24 * 3600 * 1000;
var ST_MAX_FAILS = 5;
var ST_LOCK_MS = 15 * 60 * 1000;
// Owner recovery: a one-time code (only its SHA-256 is here, of the code without dashes, upper case)
// gives the owner's email a new password and the owner role, even when an owner already exists.
// RIVALX_RECOVERY_HASH in the server settings replaces the built-in one.
var ST_RECOVERY_HASH = '3b81da5f19e85c12d502d06cdd091785556020fbf1a373722a09448a9a0662f3';
var ST_OWNER_EMAIL = 'haedirasso@gmail.com';

// Dashboard passwords: 8 to 64 characters, no spaces (kept simple; 5 wrong tries lock for 15 minutes)
function stPasswordOk(p: string): boolean {
  return p.length >= 8 && p.length <= 64 && !/\s/.test(p);
}

// The owner's email: the server setting RIVALX_OWNER_EMAIL, and always the built-in one.
function stIsOwnerEmail(ctx: nkruntime.Context, email: string): boolean {
  var env = String((ctx.env && ctx.env['RIVALX_OWNER_EMAIL']) || '').replace(/\s/g, '').toLowerCase();
  return email === ST_OWNER_EMAIL || (!!env && email === env);
}

function stEmail(raw: string): string {
  var e = String(raw || '').replace(/\s/g, '').toLowerCase();
  if (!axEmailOk(e)) throw rxError(ERR.INVALID, 'bad email');
  return e;
}

function stRead(nk: nkruntime.Nakama, email: string): { value: { [k: string]: any }; version: string } | null {
  var objs = nk.storageRead([{ collection: ST_COLLECTION, key: email, userId: RX.SYSTEM_USER }]);
  return objs.length ? { value: objs[0].value, version: objs[0].version } : null;
}

function stWrite(nk: nkruntime.Nakama, email: string, value: { [k: string]: any }, version: string): void {
  nk.storageWrite([{ collection: ST_COLLECTION, key: email, userId: RX.SYSTEM_USER, value: value, version: version, permissionRead: 0, permissionWrite: 0 }]);
}

function stAll(nk: nkruntime.Nakama): { [k: string]: any }[] {
  var out: { [k: string]: any }[] = [];
  var cursor: string | undefined = undefined;
  do {
    var page = nk.storageList(RX.SYSTEM_USER, ST_COLLECTION, 100, cursor);
    var objs = page.objects || [];
    for (var i = 0; i < objs.length; i++) if (objs[i].key !== '_recovery') out.push(objs[i].value);
    cursor = page.cursor || undefined;
  } while (cursor);
  return out;
}

function stOwnerExists(nk: nkruntime.Nakama): boolean {
  var all = stAll(nk);
  for (var i = 0; i < all.length; i++) if (!all[i].disabled && all[i].hash && rxIndexOf(all[i].roles || [], 'owner') !== -1) return true;
  return false;
}

function stCleanRoles(roles: any): string[] {
  var out: string[] = [];
  var list = roles || [];
  for (var i = 0; i < list.length; i++) if (rxIndexOf(ROLE_NAMES, list[i]) !== -1 && rxIndexOf(out, list[i]) === -1) out.push(list[i]);
  return out;
}

function stCode(nk: nkruntime.Nakama): string {
  var a = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  var s = '';
  for (var i = 0; i < 8; i++) s += a.charAt(rxRandomInt(nk, 0, a.length - 1));
  return s.slice(0, 4) + '-' + s.slice(4);
}

function stCodeHash(nk: nkruntime.Nakama, email: string, code: string): string {
  return nk.sha256Hash(email + ':' + String(code || '').replace(/[\s-]/g, '').toUpperCase());
}

function stUsername(nk: nkruntime.Nakama, email: string): string {
  var local = email.split('@')[0].replace(/[^a-z0-9_]/g, '').slice(0, 10) || 'team';
  return 'staff_' + local + '_' + nk.uuidv4().slice(0, 4);
}

function stFail(nk: nkruntime.Nakama, email: string, rec: { value: { [k: string]: any }; version: string } | null): void {
  if (!rec) return;
  var v = rec.value;
  v.fails = (v.fails || 0) + 1;
  if (v.fails >= ST_MAX_FAILS) {
    v.lockUntil = Date.now() + ST_LOCK_MS;
    v.fails = 0;
  }
  try {
    stWrite(nk, email, v, rec.version);
  } catch (e) {}
}

// Sign-in with Google: the Google account's verified email must be this staff member's
// (or the owner's email). Returns true when it signed in; throws when Google refuses.
function stGoogle(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, email: string, token: string): boolean {
  if (token.length > 4096) throw rxError(ERR.INVALID, 'google_failed');
  var info: { [k: string]: any } = {};
  try {
    var res = nk.httpRequest('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), 'get', {}, '', 6000);
    if (res.code !== 200) throw new Error('tokeninfo ' + res.code);
    info = JSON.parse(res.body);
  } catch (e) {
    logger.warn('dashboard google sign-in refused: %s', String(e));
    throw rxError(ERR.PERMISSION, 'google_failed');
  }
  var aud = String((ctx.env && ctx.env['GOOGLE_WEB_CLIENT_ID']) || AX_GOOGLE_CLIENT);
  if (info['aud'] !== aud || (info['iss'] !== 'accounts.google.com' && info['iss'] !== 'https://accounts.google.com')) throw rxError(ERR.PERMISSION, 'google_failed');
  if (String(info['email_verified']) !== 'true' || String(info['email'] || '').toLowerCase() !== email) throw rxError(ERR.PERMISSION, 'google_failed');
  var rec = stRead(nk, email);
  var isOwner = stIsOwnerEmail(ctx, email);
  if (!isOwner && (!rec || rec.value.disabled || !(rec.value.roles || []).length)) throw rxError(ERR.PERMISSION, 'not staff: ' + email);
  var v = rec ? rec.value : {};
  v.email = email;
  v.name = v.name || (isOwner ? 'Owner' : '');
  var roles: string[] = v.roles || [];
  if (isOwner && rxIndexOf(roles, 'owner') === -1) roles.push('owner');
  v.roles = roles;
  if (isOwner) v.disabled = false;
  v.fails = 0;
  v.lockUntil = 0;
  v.username = v.username || stUsername(nk, email);
  v.createdAt = v.createdAt || Date.now();
  if (!rec) v.by = 'google';
  stWrite(nk, email, v, rec ? rec.version : '*');
  return true;
}

// The owner's one-time recovery code. Returns true when it was used (the owner then has the new password).
function stRecover(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, email: string, code: string, password: string): boolean {
  var want = String((ctx.env && ctx.env['RIVALX_RECOVERY_HASH']) || ST_RECOVERY_HASH).toLowerCase();
  if (!want || !stIsOwnerEmail(ctx, email)) return false;
  var h = nk.sha256Hash(String(code).replace(/[\s-]/g, '').toUpperCase());
  if (h !== want) return false;
  var used = nk.storageRead([{ collection: ST_COLLECTION, key: '_recovery', userId: RX.SYSTEM_USER }]);
  var list: string[] = used.length ? used[0].value.used || [] : [];
  if (rxIndexOf(list, h) !== -1) return false; // each recovery code works once
  if (!stPasswordOk(password)) throw rxError(ERR.INVALID, 'weak_password');
  list.push(h);
  nk.storageWrite([{ collection: ST_COLLECTION, key: '_recovery', userId: RX.SYSTEM_USER, value: { used: list }, version: used.length ? used[0].version : '*', permissionRead: 0, permissionWrite: 0 }]);
  var rec = stRead(nk, email);
  var now = Date.now();
  var v = rec ? rec.value : {};
  v.email = email;
  v.name = v.name || 'Owner';
  var roles: string[] = v.roles || [];
  if (rxIndexOf(roles, 'owner') === -1) roles.push('owner');
  v.roles = roles;
  v.hash = nk.bcryptHash(password);
  v.disabled = false;
  v.inviteHash = '';
  v.inviteExp = 0;
  v.fails = 0;
  v.lockUntil = 0;
  v.username = v.username || stUsername(nk, email);
  v.createdAt = v.createdAt || now;
  v.by = 'recovery';
  v.recoveredAt = now;
  stWrite(nk, email, v, rec ? rec.version : '*');
  logger.warn('RivalX: owner account recovered for %s', email);
  return true;
}

// Dashboard sign-in. Replaces the "custom" authentication players are not allowed to use.
function stBeforeCustom(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, data: nkruntime.AuthenticateCustomRequest): nkruntime.AuthenticateCustomRequest | void {
  var acc: any = data.account || {};
  var id = String(acc.id || '');
  if (id.indexOf('staff:') !== 0) throw rxError(ERR.PERMISSION, 'sign in with email');
  var email = stEmail(id.slice(6));
  var vars = acc.vars || {};
  var password = String(vars['password'] || '');
  var code = String(vars['code'] || '').replace(/\s/g, '');
  acc.vars = {}; // secrets never go into the session token
  acc.id = 'staff:' + email;

  var rec = stRead(nk, email);
  var google = String(vars['google'] || '');
  var byGoogle = !!google && stGoogle(ctx, logger, nk, email, google);
  var recovered = !byGoogle && !!code && stRecover(ctx, logger, nk, email, code, password);
  if (byGoogle || recovered) rec = stRead(nk, email);
  else if (rec && rec.value.lockUntil && rec.value.lockUntil > Date.now()) throw rxError(ERR.PERMISSION, 'too many attempts, try again in 15 minutes');
  var now = Date.now();

  if (byGoogle || recovered) {
    // signed in with Google, or the owner's recovery code set a new password (above)
  } else if (code) {
    if (!stPasswordOk(password)) throw rxError(ERR.INVALID, 'weak_password');
    var setupHash = String((ctx.env && ctx.env['RIVALX_SETUP_HASH']) || '').toLowerCase();
    var ownerEmail = String((ctx.env && ctx.env['RIVALX_OWNER_EMAIL']) || '').replace(/\s/g, '').toLowerCase();
    if (rec && !rec.value.disabled && rec.value.inviteHash && rec.value.inviteExp > now && stCodeHash(nk, email, code) === rec.value.inviteHash) {
      // invited staff member (or a password reset by the owner) sets their password
      rec.value.hash = nk.bcryptHash(password);
      rec.value.inviteHash = '';
      rec.value.inviteExp = 0;
      rec.value.fails = 0;
      if (!rec.value.username) rec.value.username = stUsername(nk, email);
      stWrite(nk, email, rec.value, rec.version);
    } else if (setupHash && nk.sha256Hash(code) === setupHash && (!ownerEmail || ownerEmail === email) && !stOwnerExists(nk)) {
      // first owner, once
      var v = rec ? rec.value : {};
      v.email = email;
      v.name = v.name || 'Owner';
      v.roles = ['owner'];
      v.hash = nk.bcryptHash(password);
      v.disabled = false;
      v.inviteHash = '';
      v.username = v.username || stUsername(nk, email);
      v.createdAt = v.createdAt || now;
      v.by = 'setup';
      stWrite(nk, email, v, rec ? rec.version : '*');
      logger.info('RivalX: first owner activated for %s', email);
    } else {
      stFail(nk, email, rec);
      throw rxError(ERR.PERMISSION, 'wrong code');
    }
    rec = stRead(nk, email);
  } else if (!rec || rec.value.disabled || !rec.value.hash || !nk.bcryptCompare(rec.value.hash, password)) {
    stFail(nk, email, rec);
    throw rxError(ERR.PERMISSION, 'wrong email or password');
  } else if (rec.value.fails) {
    rec.value.fails = 0;
    try {
      stWrite(nk, email, rec.value, rec.version);
    } catch (e) {}
  }

  data.create = true;
  data.username = rec!.value.username;
  return data;
}

// Roles of a staff account (by its Nakama user), or null if the user is not staff.
function stRolesOfUser(nk: nkruntime.Nakama, userId: string): string[] | null {
  var customId = '';
  try {
    customId = String(nk.accountGetId(userId).customId || '');
  } catch (e) {
    return null;
  }
  if (customId.indexOf('staff:') !== 0) return null;
  var rec = stRead(nk, customId.slice(6));
  if (!rec || rec.value.disabled || !rec.value.hash) return [];
  return stCleanRoles(rec.value.roles);
}

function stIsStaff(nk: nkruntime.Nakama, userId: string): boolean {
  return stRolesOfUser(nk, userId) !== null;
}

function stView(v: { [k: string]: any }, ids: { [email: string]: string }, nk: nkruntime.Nakama): { [k: string]: any } {
  var userId = ids[v.email] || '';
  return {
    email: v.email,
    name: v.name || '',
    roles: stCleanRoles(v.roles),
    disabled: !!v.disabled,
    active: !!v.hash,
    invitePending: !!v.inviteHash && v.inviteExp > Date.now(),
    userId: userId,
    username: v.username || '',
    coins: userId ? rxBalance(nk, userId) : 0,
    createdAt: v.createdAt || 0,
  };
}

function stUserIds(nk: nkruntime.Nakama): { [email: string]: string } {
  var rows = nk.sqlQuery("SELECT id, custom_id FROM users WHERE custom_id LIKE 'staff:%'", []);
  var out: { [email: string]: string } = {};
  for (var i = 0; i < rows.length; i++) out[String(rows[i].custom_id).slice(6)] = String(rows[i].id);
  return out;
}

function stNewInvite(nk: nkruntime.Nakama, email: string, v: { [k: string]: any }): string {
  var code = stCode(nk);
  v.inviteHash = stCodeHash(nk, email, code);
  v.inviteExp = Date.now() + ST_INVITE_MS;
  return code;
}

function rpcStaffList(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'owner');
  var ids = stUserIds(nk);
  var all = stAll(nk);
  var out: { [k: string]: any }[] = [];
  for (var i = 0; i < all.length; i++) out.push(stView(all[i], ids, nk));
  return JSON.stringify({ staff: out, roles: ROLE_NAMES });
}

// Add a person or change their name/roles. A new person gets a one-time invite code.
function rpcStaffSave(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var me = rxRequireRole(ctx, nk, 'owner');
  var req = rxParse(payload);
  var email = stEmail(req.email);
  var roles = stCleanRoles(req.roles);
  if (!roles.length) throw rxError(ERR.INVALID, 'choose at least one role');
  var rec = stRead(nk, email);
  var v = rec ? rec.value : { email: email, createdAt: Date.now(), by: ctx.username || me, hash: '', disabled: false };
  // never leave the platform without an owner
  if (rec && rxIndexOf(v.roles || [], 'owner') !== -1 && rxIndexOf(roles, 'owner') === -1 && stOwnerCount(nk) <= 1) throw rxError(ERR.FAILED_PRECONDITION, 'the last owner cannot be removed');
  v.name = String(req.name || v.name || '').slice(0, 40);
  v.roles = roles;
  var code = '';
  if (!rec) code = stNewInvite(nk, email, v);
  stWrite(nk, email, v, rec ? rec.version : '*');
  adAudit(nk, ctx, 'staff', { note: (rec ? 'changed ' : 'added ') + email + ' (' + roles.join(', ') + ')' });
  return JSON.stringify({ email: email, inviteCode: code });
}

function stOwnerCount(nk: nkruntime.Nakama): number {
  var n = 0;
  var all = stAll(nk);
  for (var i = 0; i < all.length; i++) if (!all[i].disabled && rxIndexOf(all[i].roles || [], 'owner') !== -1) n++;
  return n;
}

// New one-time code: used for a lost password. The old password stops working at once.
function rpcStaffInvite(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'owner');
  var email = stEmail(rxParse(payload).email);
  var rec = stRead(nk, email);
  if (!rec) throw rxError(ERR.NOT_FOUND, 'no staff member with that email');
  rec.value.hash = '';
  rec.value.lockUntil = 0;
  var code = stNewInvite(nk, email, rec.value);
  stWrite(nk, email, rec.value, rec.version);
  adAudit(nk, ctx, 'staff', { note: 'new sign-in code for ' + email });
  return JSON.stringify({ email: email, inviteCode: code });
}

function rpcStaffDisable(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'owner');
  var req = rxParse(payload);
  var email = stEmail(req.email);
  var rec = stRead(nk, email);
  if (!rec) throw rxError(ERR.NOT_FOUND, 'no staff member with that email');
  var off = req.disabled !== false;
  if (off && rxIndexOf(rec.value.roles || [], 'owner') !== -1 && stOwnerCount(nk) <= 1) throw rxError(ERR.FAILED_PRECONDITION, 'the last owner cannot be removed');
  rec.value.disabled = off;
  stWrite(nk, email, rec.value, rec.version);
  adAudit(nk, ctx, 'staff', { note: (off ? 'disabled ' : 'enabled ') + email });
  return JSON.stringify({ email: email, disabled: off });
}
