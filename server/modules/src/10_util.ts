// Small helpers shared by every module.

// gRPC status codes used for errors returned to the app.
var ERR = {
  INVALID: 3,
  NOT_FOUND: 5,
  ALREADY_EXISTS: 6,
  PERMISSION: 7,
  FAILED_PRECONDITION: 9,
  ABORTED: 10,
  INTERNAL: 13,
  UNAUTHENTICATED: 16,
};

function rxError(code: number, message: string): nkruntime.Error {
  return { message: message, code: code } as nkruntime.Error;
}

function rxParse(payload: string): { [key: string]: any } {
  if (!payload || payload === '') return {};
  try {
    var v = JSON.parse(payload);
    if (v === null || typeof v !== 'object') throw new Error('not an object');
    return v;
  } catch (e) {
    throw rxError(ERR.INVALID, 'invalid JSON payload');
  }
}

function rxRequireUser(ctx: nkruntime.Context): string {
  if (!ctx.userId) throw rxError(ERR.UNAUTHENTICATED, 'sign in required');
  return ctx.userId;
}

function rxIndexOf(list: any[], value: any): number {
  for (var i = 0; i < list.length; i++) if (list[i] === value) return i;
  return -1;
}

function rxIsAdmin(ctx: nkruntime.Context, nk: nkruntime.Nakama, userId: string): boolean {
  return rxInEnvList(ctx, nk, 'RIVALX_ADMINS', userId);
}

function rxIsTreasurer(ctx: nkruntime.Context, nk: nkruntime.Nakama, userId: string): boolean {
  return rxInEnvList(ctx, nk, 'RIVALX_TREASURERS', userId);
}

// Entries are user IDs or emails. An email counts only once that account has verified it.
function rxInEnvList(ctx: nkruntime.Context, nk: nkruntime.Nakama, name: string, userId: string): boolean {
  var raw = (ctx.env && ctx.env[name]) || '';
  var ids = raw.split(',');
  var email: string | null = null;
  for (var i = 0; i < ids.length; i++) {
    var entry = ids[i].replace(/\s/g, '').toLowerCase();
    if (!entry) continue;
    if (entry === userId) return true;
    if (entry.indexOf('@') > 0) {
      if (email === null) {
        try {
          email = String(nk.accountGetId(userId).email || '').toLowerCase();
        } catch (e) {
          email = '';
        }
      }
      if (email && entry === email && axIsVerified(nk, userId)) return true;
    }
  }
  return false;
}

// Cryptographically random integer in [min, max], built from the server's UUIDv4 generator
// (crypto/rand under the hood). Rejection sampling keeps every value equally likely.
function rxRandomInt(nk: nkruntime.Nakama, min: number, max: number): number {
  var range = max - min + 1;
  var limit = 256 - (256 % range);
  for (;;) {
    var hex = nk.uuidv4().replace(/-/g, '');
    for (var i = 0; i < hex.length - 1; i += 2) {
      if (i === 12 || i === 16) continue; // skip the UUID version/variant bytes
      var b = parseInt(hex.substr(i, 2), 16);
      if (b < limit) return min + (b % range);
    }
  }
}

function rxUsername(nk: nkruntime.Nakama, userId: string): string {
  try {
    var users = nk.usersGetId([userId]);
    if (users.length > 0) return users[0].username;
  } catch (e) {}
  return 'player';
}
