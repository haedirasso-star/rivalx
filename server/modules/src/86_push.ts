// Phone notifications (Firebase Cloud Messaging), so a player hears about an invite, an opponent,
// dinars or a withdrawal while the app is closed. The in-app notification is always sent; the
// push is a best-effort copy of it.
//
// Runtime variable FIREBASE_SERVICE_ACCOUNT: the Firebase service-account JSON (kept as a secret
// on the server host). Without it nothing is pushed and everything else works.

var PUSH_COLLECTION = 'rx_push';
var PUSH_MAX_TOKENS = 5;

function pushInit(ctx: nkruntime.Context, nk: nkruntime.Nakama, logger: nkruntime.Logger): void {
  var raw = String((ctx.env && ctx.env['FIREBASE_SERVICE_ACCOUNT']) || '').trim();
  if (!raw) {
    logger.info('push: FIREBASE_SERVICE_ACCOUNT not set, phone notifications are off');
    return;
  }
  try {
    var sa = JSON.parse(raw);
    if (!sa.client_email || !sa.private_key || !sa.project_id) throw new Error('missing fields');
    nk.localcachePut('rx_fcm_sa', JSON.stringify({ email: sa.client_email, key: sa.private_key, project: sa.project_id }));
    logger.info('push: on for project %s', sa.project_id);
  } catch (e) {
    logger.error('push: FIREBASE_SERVICE_ACCOUNT is not valid JSON (%s)', String(e));
  }
}

// Google access token for FCM, kept ~50 minutes.
function pushAccessToken(nk: nkruntime.Nakama, sa: { email: string; key: string }): string {
  var cached = String(nk.localcacheGet('rx_fcm_token', '') || '');
  if (cached) return cached;
  var now = Math.floor(Date.now() / 1000);
  var jwt = nk.jwtGenerate('RS256', sa.key, {
    iss: sa.email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  });
  var res = nk.httpRequest(
    'https://oauth2.googleapis.com/token',
    'post',
    { 'Content-Type': 'application/x-www-form-urlencoded' },
    'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + encodeURIComponent(jwt),
    5000
  );
  if (res.code !== 200) throw new Error('token ' + res.code + ' ' + res.body);
  var token = String(JSON.parse(res.body).access_token || '');
  nk.localcachePut('rx_fcm_token', token, 3000);
  return token;
}

function pushTokens(nk: nkruntime.Nakama, userId: string): { tokens: string[]; version: string } {
  var objs = nk.storageRead([{ collection: PUSH_COLLECTION, key: 'tokens', userId: userId }]);
  if (!objs.length) return { tokens: [], version: '*' };
  return { tokens: (objs[0].value['tokens'] as string[]) || [], version: objs[0].version };
}

function pushSaveTokens(nk: nkruntime.Nakama, userId: string, tokens: string[], version: string): void {
  nk.storageWrite([{ collection: PUSH_COLLECTION, key: 'tokens', userId: userId, value: { tokens: tokens }, version: version, permissionRead: 0, permissionWrite: 0 }]);
}

// The app tells the server its notification token after sign-in.
function rpcPushRegister(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var token = String(rxParse(payload || '{}').token || '').trim();
  // (the server regex engine allows repeats up to 1000)
  if (token.length < 20 || token.length > 4096 || !/^[A-Za-z0-9_:\-]+$/.test(token)) throw rxError(ERR.INVALID, 'bad token');
  for (var a = 0; a < 3; a++) {
    var cur = pushTokens(nk, userId);
    var list = cur.tokens.filter(function (t) {
      return t !== token;
    });
    list.unshift(token);
    try {
      pushSaveTokens(nk, userId, list.slice(0, PUSH_MAX_TOKENS), cur.version);
      break;
    } catch (e) {}
  }
  try {
    // news of the arena, unless this player turned it off
    var wants = nk.storageRead([{ collection: PUSH_COLLECTION, key: 'arena', userId: userId }]);
    pushJoin(nk, [token], 'arena', !wants.length || wants[0].value['on'] !== false);
  } catch (e) {
    logger.warn('push topic: %s', String((e as any).message || e));
  }
  return JSON.stringify({ ok: true, push: !!nk.localcacheGet('rx_fcm_sa', '') });
}

// Puts phones on a topic, or takes them off it.
function pushJoin(nk: nkruntime.Nakama, tokens: string[], topic: string, on: boolean): void {
  var saRaw = String(nk.localcacheGet('rx_fcm_sa', '') || '');
  if (!saRaw || !tokens.length) return;
  var res = nk.httpRequest('https://iid.googleapis.com/iid/v1:' + (on ? 'batchAdd' : 'batchRemove'), 'post', { 'Content-Type': 'application/json', Authorization: 'Bearer ' + pushAccessToken(nk, JSON.parse(saRaw)), access_token_auth: 'true' }, JSON.stringify({ to: '/topics/' + topic, registration_tokens: tokens }), 5000);
  if (res.code !== 200) throw new Error('topic ' + res.code + ' ' + res.body);
}

// One message to every phone on a topic.
function pushTopic(nk: nkruntime.Nakama, topic: string, title: string, body: string, data: { [k: string]: string }): void {
  var saRaw = String(nk.localcacheGet('rx_fcm_sa', '') || '');
  if (!saRaw) return;
  var sa = JSON.parse(saRaw);
  var res = nk.httpRequest(
    'https://fcm.googleapis.com/v1/projects/' + sa.project + '/messages:send',
    'post',
    { 'Content-Type': 'application/json', Authorization: 'Bearer ' + pushAccessToken(nk, sa) },
    JSON.stringify({ message: { topic: topic, notification: { title: title, body: body }, data: data, android: { priority: 'high', ttl: '900s', notification: { channel_id: 'rivalx', sound: 'default', tag: 'arena' } }, webpush: { headers: { TTL: '900', Urgency: 'high' } } } }),
    5000
  );
  if (res.code !== 200) throw new Error('topic message ' + res.code + ' ' + res.body);
}

// Arabic text of the phone notification for each kind of in-app notification.
function pushText(subject: string, content: { [k: string]: any }): { title: string; body: string } | null {
  var amount = content.amount ? rxNum(content.amount) + ' د.ع' : '';
  if ((subject === 'slip' || subject === 'prize') && content.title) return { title: String(content.title), body: String(content.body || '') };
  switch (subject) {
    case 'challenge':
      return { title: 'دعوة لمباراة', body: (content.from || 'لاعب') + ' يدعوك لمباراة' + (content.stake ? ' بـ ' + rxNum(content.stake) + ' د.ع' : ' مجانية') };
    case 'opponent_found':
      return { title: 'لقينا لك خصم!', body: (content.opponent || 'خصمك') + ' جاهز، ادخل للمباراة الآن' };
    case 'call_taken':
      return { title: 'قبلوا تحديك', body: content.from + ' قبل ' + rxNum(content.points) + ' نقطة على ' + content.h };
    case 'coins':
      return { title: 'وصلك رصيد', body: 'وصلك ' + amount + (content.from ? ' من ' + content.from : '') };
    case 'unjoined':
      return { title: 'رجع مبلغ التحدي', body: 'ما دخل خصم، فرجع ' + amount + ' إلى رصيدك' };
    case 'taken':
      return { title: 'سُحب من رصيدك', body: 'سحبت الإدارة ' + amount + (content.note ? '. السبب: ' + content.note : '') };
    case 'order':
      return { title: 'طلب الإيداع', body: content.status === 'rejected' ? 'تم رفض طلب الإيداع' : 'تم تحديث طلب الإيداع' };
    case 'withdraw':
      return { title: 'طلب السحب', body: content.status === 'paid' ? 'تم دفع سحبك ' + amount : content.status === 'rejected' ? 'تم رفض طلب السحب' : 'تم تحديث طلب السحب' };
    case 'verify':
      return { title: 'التوثيق', body: content.status === 'approved' ? 'تم توثيق حسابك' : 'تم تحديث طلب التوثيق' };
  }
  return null;
}

function pushSend(nk: nkruntime.Nakama, userId: string, title: string, body: string, data: { [k: string]: string }): number {
  var saRaw = String(nk.localcacheGet('rx_fcm_sa', '') || '');
  if (!saRaw || !userId) return 0;
  var sa = JSON.parse(saRaw);
  var cur = pushTokens(nk, userId);
  if (!cur.tokens.length) return 0;
  var access = pushAccessToken(nk, sa);
  var sent = 0;
  var dead: string[] = [];
  for (var i = 0; i < cur.tokens.length; i++) {
    var res = nk.httpRequest(
      'https://fcm.googleapis.com/v1/projects/' + sa.project + '/messages:send',
      'post',
      { 'Content-Type': 'application/json', Authorization: 'Bearer ' + access },
      JSON.stringify({
        message: {
          token: cur.tokens[i],
          notification: { title: title, body: body },
          data: data,
          android: { priority: 'high', notification: { channel_id: 'rivalx', sound: 'default' } },
          webpush: { headers: { TTL: '86400', Urgency: 'high' } },
        },
      }),
      5000
    );
    if (res.code === 200) sent++;
    else if (res.code === 404 || /UNREGISTERED|INVALID_ARGUMENT/.test(res.body)) dead.push(cur.tokens[i]);
    else if (res.code === 401) nk.localcachePut('rx_fcm_token', '', 1);
  }
  if (dead.length) {
    try {
      pushSaveTokens(
        nk,
        userId,
        cur.tokens.filter(function (t) {
          return rxIndexOf(dead, t) === -1;
        }),
        cur.version
      );
    } catch (e) {}
  }
  return sent;
}

// In-app notification + phone notification. Never throws because of the push.
function rxNotify(nk: nkruntime.Nakama, userId: string, subject: string, content: { [k: string]: any }, code: number, sender: string | null, persistent: boolean): void {
  nk.notificationSend(userId, subject, content, code, sender || undefined, persistent);
  try {
    var t = pushText(subject, content);
    if (!t) return;
    var data: { [k: string]: string } = { kind: subject };
    for (var k in content) if (content[k] !== undefined && content[k] !== null) data[k] = String(content[k]);
    pushSend(nk, userId, t.title, t.body, data);
  } catch (e) {
    // the in-app notification already went out
  }
}
