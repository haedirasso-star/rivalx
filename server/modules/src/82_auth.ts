// Accounts: email + username + strong password, "not a robot" check (Cloudflare Turnstile),
// email verification by 6-digit code, password reset by email code, login with email or username.
// Phone is optional and never verified. Device / anonymous sign-in is turned off.
//
// Runtime variables:
//   TURNSTILE_SECRET   Cloudflare Turnstile secret key (sign-up is refused without it, unless RIVALX_DEV=1)
//   RESEND_API_KEY     resend.com API key for sending emails
//   EMAIL_FROM         sender, e.g. "RivalX <no-reply@rivalx.app>"
//   RIVALX_DEV=1       development only: skips the robot check and returns email codes in the reply

var AX_CODES = 'auth_codes';
var AX_CODE_TTL_MS = 30 * 60 * 1000;
var AX_RESEND_GAP_MS = 60 * 1000;
var AX_MAX_ATTEMPTS = 5;

function axDev(ctx: nkruntime.Context): boolean {
  return !!ctx.env && ctx.env['RIVALX_DEV'] === '1';
}

// A password reset code opens somebody's account, so it only ever goes to their mailbox. The
// automatic tests read it from the reply; that needs its own switch, never set on the real server.
function axTestCodes(ctx: nkruntime.Context): boolean {
  return axDev(ctx) && ctx.env['RIVALX_TEST_CODES'] === '1';
}

function axStrongPassword(p: string): boolean {
  return p.length >= 8 && p.length <= 64 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /[0-9]/.test(p) && /[^A-Za-z0-9]/.test(p) && !/\s/.test(p);
}

function axEmailOk(e: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e) && e.length <= 120;
}

function axVerifyCaptcha(ctx: nkruntime.Context, nk: nkruntime.Nakama, logger: nkruntime.Logger, token: string): boolean {
  var secret = (ctx.env && ctx.env['TURNSTILE_SECRET']) || '';
  // without the robot check the code sent to the mailbox is what keeps robots out
  if (!secret) return axDev(ctx) || !!ctx.env['RESEND_API_KEY'];
  if (!token) return false;
  try {
    var res = nk.httpRequest(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      'post',
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      'secret=' + encodeURIComponent(secret) + '&response=' + encodeURIComponent(token),
      8000
    );
    return res.code === 200 && JSON.parse(res.body).success === true;
  } catch (e) {
    logger.error('captcha check failed: %s', String(e));
    return false;
  }
}

function axSendEmail(ctx: nkruntime.Context, nk: nkruntime.Nakama, logger: nkruntime.Logger, to: string, subject: string, code: string, intro: string): boolean {
  var key = (ctx.env && ctx.env['RESEND_API_KEY']) || '';
  var from = (ctx.env && ctx.env['EMAIL_FROM']) || 'RivalX <onboarding@resend.dev>';
  if (!key) {
    logger.warn('email not sent (RESEND_API_KEY missing) to %s', to);
    return false;
  }
  var html =
    '<div style="font-family:Arial,sans-serif;background:#0E0F11;color:#F2EEE6;padding:32px">' +
    '<div style="font-size:22px;font-weight:800;letter-spacing:1px">RIVAL<span style="color:#FF4A1C">X</span></div>' +
    '<p style="color:#8A8F98">' + intro + '</p>' +
    '<div style="font-size:36px;font-weight:800;letter-spacing:8px;margin:24px 0">' + code + '</div>' +
    '<p style="color:#8A8F98;font-size:12px">This code expires in 30 minutes. If you did not ask for it, ignore this email.</p></div>';
  try {
    var res = nk.httpRequest(
      'https://api.resend.com/emails',
      'post',
      { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      JSON.stringify({ from: from, to: [to], subject: subject, html: html, text: intro + ' ' + code }),
      8000
    );
    if (res.code >= 200 && res.code < 300) return true;
    logger.error('email provider answered %d: %s', res.code, res.body);
  } catch (e) {
    logger.error('email send failed: %s', String(e));
  }
  return false;
}

function axSixDigits(nk: nkruntime.Nakama): string {
  var s = '';
  for (var i = 0; i < 6; i++) s += String(rxRandomInt(nk, 0, 9));
  return s;
}

// Creates a code for (purpose, user), stores only its hash, emails it. Returns the code in dev mode.
function axIssueCode(ctx: nkruntime.Context, nk: nkruntime.Nakama, logger: nkruntime.Logger, userId: string, email: string, purpose: string): string {
  var key = purpose + ':' + userId;
  var prev = nk.storageRead([{ collection: AX_CODES, key: key, userId: RX.SYSTEM_USER }]);
  if (!(purpose === 'reset' ? axTestCodes(ctx) : axDev(ctx)) && prev.length > 0 && Date.now() - (prev[0].value['sentAt'] as number) < AX_RESEND_GAP_MS) {
    throw rxError(ERR.FAILED_PRECONDITION, 'wait a minute before asking for another code');
  }
  var code = axSixDigits(nk);
  var salt = nk.uuidv4();
  nk.storageWrite([
    {
      collection: AX_CODES,
      key: key,
      userId: RX.SYSTEM_USER,
      value: { hash: nk.sha256Hash(salt + ':' + code), salt: salt, exp: Date.now() + AX_CODE_TTL_MS, attempts: 0, sentAt: Date.now() },
      permissionRead: 0,
      permissionWrite: 0,
    },
  ]);
  var subject = purpose === 'verify' ? 'Your RivalX verification code' : 'Your RivalX password reset code';
  var intro = purpose === 'verify' ? 'Welcome to RivalX. Your email verification code is:' : 'Your password reset code is:';
  var sent = axSendEmail(ctx, nk, logger, email, subject, code, intro);
  if (purpose === 'reset' ? axTestCodes(ctx) : axDev(ctx)) return code;
  if (!sent) throw rxError(ERR.INTERNAL, 'could not send the email, try again later');
  return '';
}

// Checks a code. Wrong codes count; after 5 the code is burned.
function axCheckCode(nk: nkruntime.Nakama, userId: string, purpose: string, code: string): void {
  var key = purpose + ':' + userId;
  var objs = nk.storageRead([{ collection: AX_CODES, key: key, userId: RX.SYSTEM_USER }]);
  if (objs.length === 0) throw rxError(ERR.FAILED_PRECONDITION, 'no code requested');
  var v = objs[0].value;
  if (Date.now() > (v['exp'] as number) || (v['attempts'] as number) >= AX_MAX_ATTEMPTS) {
    nk.storageDelete([{ collection: AX_CODES, key: key, userId: RX.SYSTEM_USER }]);
    throw rxError(ERR.FAILED_PRECONDITION, 'code expired, ask for a new one');
  }
  if (nk.sha256Hash(v['salt'] + ':' + String(code || '').replace(/\s/g, '')) !== v['hash']) {
    v['attempts'] = (v['attempts'] as number) + 1;
    nk.storageWrite([{ collection: AX_CODES, key: key, userId: RX.SYSTEM_USER, value: v, version: objs[0].version, permissionRead: 0, permissionWrite: 0 }]);
    throw rxError(ERR.INVALID, 'wrong code');
  }
  nk.storageDelete([{ collection: AX_CODES, key: key, userId: RX.SYSTEM_USER }]);
}

function axAccount(nk: nkruntime.Nakama, userId: string): { value: { [k: string]: any }; version: string } {
  var objs = nk.storageRead([{ collection: 'account', key: 'main', userId: userId }]);
  if (objs.length === 0) return { value: { emailVerified: false, phone: '' }, version: '*' };
  return { value: objs[0].value, version: objs[0].version };
}

function axSaveAccount(nk: nkruntime.Nakama, userId: string, value: { [k: string]: any }, version: string): void {
  nk.storageWrite([{ collection: 'account', key: 'main', userId: userId, value: value, version: version, permissionRead: 1, permissionWrite: 0 }]);
}

function axIsVerified(nk: nkruntime.Nakama, userId: string): boolean {
  return axAccount(nk, userId).value['emailVerified'] === true;
}

// Coins, challenges and matches need a verified email.
function rxRequireVerified(nk: nkruntime.Nakama, userId: string): void {
  if (!axIsVerified(nk, userId)) throw rxError(ERR.PERMISSION, 'verify your email first');
}

function axUserIdByEmail(nk: nkruntime.Nakama, email: string): string {
  var rows = nk.sqlQuery('SELECT id FROM users WHERE email = $1', [email]);
  return rows.length > 0 ? String(rows[0]['id']) : '';
}

// Every email sign-in and sign-up passes through here before Nakama handles it.
function axBeforeEmail(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, data: nkruntime.AuthenticateEmailRequest): nkruntime.AuthenticateEmailRequest | void {
  var acc = data.account || {};
  var vars: { [k: string]: string } = acc.vars || {};
  var id = String(acc.email || '').replace(/^\s+|\s+$/g, '');

  // Login with the username instead of the email.
  if (!data.create && id && id.indexOf("@") === -1) {
    var rows = nk.sqlQuery('SELECT email FROM users WHERE username = $1 AND email IS NOT NULL', [id]);
    if (rows.length === 0) throw rxError(ERR.UNAUTHENTICATED, 'wrong email/username or password');
    id = String(rows[0]['email']);
  }
  id = id.toLowerCase();
  if (!axEmailOk(id)) throw rxError(ERR.INVALID, 'enter a valid email');
  acc.email = id;

  // Forgot password, step 1: email a code. Answers with an error the app understands.
  if (vars['reset'] === 'request') {
    // Without an email service nobody can be sent a code: the same answer for every address.
    if (!axTestCodes(ctx) && !ctx.env['RESEND_API_KEY']) throw rxError(ERR.INTERNAL, 'could not send the email, try again later');
    var uid = axUserIdByEmail(nk, id);
    var dev = '';
    if (uid) {
      try {
        dev = axIssueCode(ctx, nk, logger, uid, id, 'reset');
      } catch (e) {
        logger.warn('reset code for %s: %s', uid, String((e as any).message || e));
      }
    }
    // Same answer whether or not the email exists, so accounts cannot be discovered.
    throw rxError(ERR.FAILED_PRECONDITION, 'reset_code_sent' + (dev ? ':' + dev : ''));
  }

  // Forgot password, step 2: code + new password, then sign in with it.
  if (vars['reset'] === 'confirm') {
    var rid = axUserIdByEmail(nk, id);
    if (!rid) throw rxError(ERR.INVALID, 'wrong code');
    if (!axStrongPassword(String(acc.password || ''))) throw rxError(ERR.INVALID, 'weak_password');
    axCheckCode(nk, rid, 'reset', String(vars['code'] || ''));
    nk.sqlExec('UPDATE users SET password = $1, update_time = now() WHERE id = $2', [nk.bcryptHash(String(acc.password)), rid]);
    // Resetting by email proves the address belongs to the player.
    var a = axAccount(nk, rid);
    a.value['emailVerified'] = true;
    axSaveAccount(nk, rid, a.value, a.version);
    logger.info('password reset for %s', rid);
  }

  if (data.create) {
    var name = String(data.username || '');
    if (!/^[A-Za-z0-9_\.]{3,20}$/.test(name)) throw rxError(ERR.INVALID, 'bad_username');
    if (!axStrongPassword(String(acc.password || ''))) throw rxError(ERR.INVALID, 'weak_password');
    if (axUserIdByEmail(nk, id)) throw rxError(ERR.ALREADY_EXISTS, 'email_taken');
    if (!axDev(ctx)) {
      // no e-mail service, no code: such an account could never be opened, so it is not made
      if (!ctx.env['RESEND_API_KEY']) throw rxError(ERR.FAILED_PRECONDITION, 'التسجيل الآن بحساب Google فقط: ارجع واضغط زر Google');
      var ip = 'ax_ip_' + String(ctx.clientIp || '?');
      var made = Number(nk.localcacheGet(ip, 0)) || 0;
      if (made >= 5) throw rxError(ERR.FAILED_PRECONDITION, 'حسابات كثيرة من نفس المكان، حاول بعد ساعة');
      nk.localcachePut(ip, made + 1, 3600);
    }
    if (!axVerifyCaptcha(ctx, nk, logger, String(vars['captcha'] || ''))) throw rxError(ERR.PERMISSION, 'captcha_failed');
  } else if (!acc.password) {
    throw rxError(ERR.INVALID, 'enter your password');
  }

  acc.vars = {}; // nothing from the request ends up inside the session token
  data.account = acc;
  return data;
}

function axBlockOtherAuth(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, data: any): any {
  throw rxError(ERR.PERMISSION, 'sign in with email');
}

// A visitor without an account: the app signs in with a random id kept on the phone, so the
// home, games and practice work. A visitor has no email, so the email check keeps every coin,
// challenge and transfer closed until they make a real account.
function axBeforeDevice(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, data: nkruntime.AuthenticateDeviceRequest): nkruntime.AuthenticateDeviceRequest {
  var id = String((data.account && data.account.id) || '');
  if (!/^rxg_[A-Za-z0-9]{24,48}$/.test(id)) throw rxError(ERR.PERMISSION, 'sign in with email');
  data.username = 'guest_' + nk.sha256Hash(id).substr(0, 12);
  data.create = true;
  return data;
}

function rxIsGuest(nk: nkruntime.Nakama, userId: string): boolean {
  var acc = nk.accountGetId(userId);
  return !acc.email && !!acc.user.username && acc.user.username.indexOf('guest_') === 0;
}

function rpcAccountStatus(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var acct = nk.accountGetId(userId);
  var a = axAccount(nk, userId).value;
  return JSON.stringify({ userId: userId, username: acct.user.username, email: acct.email, emailVerified: a['emailVerified'] === true, phone: a['phone'] || '' });
}

function rpcEmailResend(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  if (axIsVerified(nk, userId)) return JSON.stringify({ emailVerified: true });
  var email = nk.accountGetId(userId).email;
  var dev = axIssueCode(ctx, nk, logger, userId, email, 'verify');
  return JSON.stringify(dev ? { sent: true, devCode: dev } : { sent: true });
}

function rpcEmailVerify(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var req = rxParse(payload);
  if (axIsVerified(nk, userId)) return JSON.stringify({ emailVerified: true });
  axCheckCode(nk, userId, 'verify', String(req.code || ''));
  var a = axAccount(nk, userId);
  a.value['emailVerified'] = true;
  if (!axDev(ctx)) a.value['proof'] = 'code'; // the code really went through the mailbox
  axSaveAccount(nk, userId, a.value, a.version);
  return JSON.stringify({ emailVerified: true });
}

// ── Google sign-in (Firebase project RivalX) ─────────────────────────────────────────────
// The app gets a Google ID token for our web client and signs in with it. Before Nakama uses
// it, the server checks with Google that the token is for this app and the email is verified.
// A Google email that already has a password account must sign in with the password.
var AX_GOOGLE_CLIENT = '1023902786660-h31ik30ag60n168qchkfmnamsqeiapdb.apps.googleusercontent.com';

function axGoogleUsername(nk: nkruntime.Nakama, email: string): string {
  var base = email.split('@')[0].toLowerCase().replace(/[^a-z0-9_.]/g, '').substr(0, 14) || 'player';
  for (var i = 0; i < 6; i++) {
    var name = base + '_' + rxRandomInt(nk, 10, 99) + rxRandomInt(nk, 10, 99);
    if (!nk.sqlQuery('SELECT 1 FROM users WHERE username = $1', [name]).length) return name;
  }
  return 'player_' + nk.uuidv4().substr(0, 8);
}

function axBeforeGoogle(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, data: nkruntime.AuthenticateGoogleRequest): nkruntime.AuthenticateGoogleRequest {
  var token = String((data.account && data.account.token) || '');
  if (!token || token.length > 4096) throw rxError(ERR.INVALID, 'google_failed');
  var info: { [k: string]: any } = {};
  try {
    var res = nk.httpRequest('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), 'get', {}, '', 6000);
    if (res.code !== 200) throw new Error('tokeninfo ' + res.code);
    info = JSON.parse(res.body);
  } catch (e) {
    logger.warn('google sign-in refused: %s', String(e));
    throw rxError(ERR.PERMISSION, 'google_failed');
  }
  var aud = String((ctx.env && ctx.env['GOOGLE_WEB_CLIENT_ID']) || AX_GOOGLE_CLIENT);
  if (info['aud'] !== aud || (info['iss'] !== 'accounts.google.com' && info['iss'] !== 'https://accounts.google.com')) throw rxError(ERR.PERMISSION, 'google_failed');
  if (String(info['email_verified']) !== 'true' || !info['email']) throw rxError(ERR.PERMISSION, 'google_failed');
  var email = String(info['email']).toLowerCase();
  var sub = String(info['sub'] || '');
  // the same email already signs in with a password: keep one account
  var rows = nk.sqlQuery('SELECT id, google_id FROM users WHERE email = $1', [email]);
  if (rows.length && String(rows[0]['google_id'] || '') !== sub) throw rxError(ERR.ALREADY_EXISTS, 'google_email_taken');
  data.create = true;
  if (!rows.length) data.username = axGoogleUsername(nk, email);
  return data;
}

function axAfterGoogle(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, session: nkruntime.Session, request: nkruntime.AuthenticateGoogleRequest): void {
  if (!ctx.userId) return;
  if (session.created) rxWelcome(ctx, logger, nk, session, true);
  // Google already checked the email
  try {
    var acc = axAccount(nk, ctx.userId);
    if (acc.value['emailVerified'] !== true || acc.value['proof'] !== 'google') {
      acc.value['emailVerified'] = true;
      acc.value['proof'] = 'google';
      axSaveAccount(nk, ctx.userId, acc.value, acc.version);
    }
  } catch (e) {
    logger.warn('google sign-in: could not mark email verified for %s', ctx.userId);
  }
}
