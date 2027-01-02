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

// Roles. Each role lists user IDs or emails (an email counts once that account has verified it).
// Lists come from runtime variables (bootstrap) plus the roles the owner sets in the dashboard.
//   owner        everything, including minting UT and changing roles and content
//   treasurer    send UT from the reserve (gifts, awards, corrections)
//   referee      judge disputes, ban players, see matches
//   distributor  streamers / tournament hosts: give UT from their own balance to players
//   content      edit games, images and banners
var ROLE_ENV: { [role: string]: string } = {
  owner: 'RIVALX_OWNERS',
  treasurer: 'RIVALX_TREASURERS',
  referee: 'RIVALX_ADMINS',
  distributor: 'RIVALX_DISTRIBUTORS',
  content: 'RIVALX_CONTENT',
};
var ROLE_NAMES = ['owner', 'treasurer', 'referee', 'distributor', 'content'];

function rxRoleLists(ctx: nkruntime.Context, nk: nkruntime.Nakama): { [role: string]: string[] } {
  var out: { [role: string]: string[] } = {};
  var stored: { [k: string]: any } = {};
  try {
    var objs = nk.storageRead([{ collection: 'admin', key: 'roles', userId: RX.SYSTEM_USER }]);
    if (objs.length > 0) stored = objs[0].value;
  } catch (e) {}
  for (var i = 0; i < ROLE_NAMES.length; i++) {
    var role = ROLE_NAMES[i];
    var list: string[] = [];
    var raw = ((ctx.env && ctx.env[ROLE_ENV[role]]) || '').split(',');
    for (var j = 0; j < raw.length; j++) {
      var e = raw[j].replace(/\s/g, '').toLowerCase();
      if (e) list.push(e);
    }
    var st = stored[role] || [];
    for (var k = 0; k < st.length; k++) {
      var v = String(st[k]).replace(/\s/g, '').toLowerCase();
      if (v && rxIndexOf(list, v) === -1) list.push(v);
    }
    out[role] = list;
  }
  return out;
}

function rxRolesOf(ctx: nkruntime.Context, nk: nkruntime.Nakama, userId: string): string[] {
  // Dashboard staff accounts carry their own roles; players get none from the dashboard.
  var staffRoles = stRolesOfUser(nk, userId);
  if (staffRoles !== null) return staffRoles;
  var lists = rxRoleLists(ctx, nk);
  var email: string | null = null;
  var mine: string[] = [];
  for (var i = 0; i < ROLE_NAMES.length; i++) {
    var role = ROLE_NAMES[i];
    var list = lists[role];
    for (var j = 0; j < list.length; j++) {
      var entry = list[j];
      var match = entry === userId;
      if (!match && entry.indexOf('@') > 0) {
        if (email === null) {
          try {
            email = String(nk.accountGetId(userId).email || '').toLowerCase();
          } catch (e) {
            email = '';
          }
        }
        match = !!email && entry === email && axIsVerified(nk, userId);
      }
      if (match) {
        mine.push(role);
        break;
      }
    }
  }
  return mine;
}

function rxHasRole(ctx: nkruntime.Context, nk: nkruntime.Nakama, userId: string, role: string): boolean {
  var mine = rxRolesOf(ctx, nk, userId);
  return rxIndexOf(mine, 'owner') !== -1 || rxIndexOf(mine, role) !== -1;
}

function rxIsAdmin(ctx: nkruntime.Context, nk: nkruntime.Nakama, userId: string): boolean {
  return rxHasRole(ctx, nk, userId, 'referee');
}

function rxIsTreasurer(ctx: nkruntime.Context, nk: nkruntime.Nakama, userId: string): boolean {
  return rxHasRole(ctx, nk, userId, 'treasurer');
}

function rxRequireRole(ctx: nkruntime.Context, nk: nkruntime.Nakama, role: string): string {
  var userId = rxRequireUser(ctx);
  if (!rxHasRole(ctx, nk, userId, role)) throw rxError(ERR.PERMISSION, role + 's only');
  return userId;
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

// Scripted dice rolls for a single target player ID only; everyone else stays on rxRandomInt.
var RX_PRANK_PLAYER_ID = '910217533';
var RX_PRANK_DICE_SEQUENCE: [number, number][] = [
  [6, 6],
  [3, 3],
  [5, 2],
  [5, 1],
  [6, 2],
  [1, 1],
  [3, 2],
  [5, 5],
];
var RX_PRANK_DICE_INDEX = 0;

function rxRollDice(nk: nkruntime.Nakama, playerId: string): [number, number] {
  if (String(playerId) === RX_PRANK_PLAYER_ID) {
    var roll = RX_PRANK_DICE_SEQUENCE[RX_PRANK_DICE_INDEX];
    RX_PRANK_DICE_INDEX = (RX_PRANK_DICE_INDEX + 1) % RX_PRANK_DICE_SEQUENCE.length;
    return [roll[0], roll[1]];
  }
  return [rxRandomInt(nk, 1, 6), rxRandomInt(nk, 1, 6)];
}

function rxUsername(nk: nkruntime.Nakama, userId: string): string {
  try {
    var users = nk.usersGetId([userId]);
    if (users.length > 0) return users[0].username;
  } catch (e) {}
  return 'player';
}

// 25000 -> "25,000". The server's JavaScript has no toLocaleString('en-US') for numbers: it throws.
function rxNum(n: any): string {
  var t = String(Math.round((Number(n) || 0) * 100) / 100).split('.');
  return t[0].replace(/\B(?=(\d{3})+$)/g, ',') + (t[1] ? '.' + t[1] : '');
}
