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

function rxIsAdmin(ctx: nkruntime.Context, userId: string): boolean {
  return rxInEnvList(ctx, 'RIVALX_ADMINS', userId);
}

function rxIsTreasurer(ctx: nkruntime.Context, userId: string): boolean {
  return rxInEnvList(ctx, 'RIVALX_TREASURERS', userId);
}

function rxInEnvList(ctx: nkruntime.Context, name: string, userId: string): boolean {
  var raw = (ctx.env && ctx.env[name]) || '';
  var ids = raw.split(',');
  for (var i = 0; i < ids.length; i++) {
    if (ids[i].replace(/\s/g, '') === userId) return true;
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
