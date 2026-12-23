// Voice between the players of a match.
//
// The sound itself goes phone to phone (WebRTC): our server never carries it. The server only
//   1. passes the call setup messages between the players of the same match (op code 90), so
//      nobody outside the match can join, and
//   2. hands out relay settings: Cloudflare's free STUN always, and short-lived TURN passwords
//      (for the networks that cannot connect directly) when RIVALX_CF_TURN_KEY_ID and
//      RIVALX_CF_TURN_TOKEN are set. Cloudflare gives 1,000 GB of relay a month for free.

var VOICE_OP = 90;

function rxVoiceRelay(nk: nkruntime.Nakama, dispatcher: nkruntime.MatchDispatcher, m: nkruntime.MatchMessage, players: { [userId: string]: nkruntime.Presence }): void {
  var raw = nk.binaryToString(m.data);
  if (raw.length > 16000) return; // call setup is a few kilobytes
  var body = rxParse(raw);
  var t = String(body.t || '');
  if (t !== 'hello' && t !== 'offer' && t !== 'answer' && t !== 'ice') return;
  body.from = m.sender.userId; // a player cannot pretend to be someone else
  // only to the other players: the setup holds network addresses, which watchers must not see
  var to: nkruntime.Presence[] = [];
  for (var id in players) if (id !== m.sender.userId) to.push(players[id]);
  if (to.length) dispatcher.broadcastMessage(VOICE_OP, JSON.stringify(body), to, m.sender);
}

function rpcVoiceIce(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireUser(ctx);
  var servers: any[] = [{ urls: ['stun:stun.cloudflare.com:3478'] }];
  var keyId = (ctx.env && ctx.env['RIVALX_CF_TURN_KEY_ID']) || '';
  var token = (ctx.env && ctx.env['RIVALX_CF_TURN_TOKEN']) || '';
  if (keyId && token) {
    try {
      var res = nk.httpRequest(
        'https://rtc.live.cloudflare.com/v1/turn/keys/' + keyId + '/credentials/generate-ice-servers',
        'post',
        { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        JSON.stringify({ ttl: 7200 }),
        5000
      );
      if (res.code >= 200 && res.code < 300) {
        var got = JSON.parse(res.body);
        if (got && got.iceServers) {
          var list = Array.isArray(got.iceServers) ? got.iceServers : [got.iceServers];
          if (list.length) servers = list;
        }
      } else {
        logger.warn('voice: TURN credentials failed: %d', res.code);
      }
    } catch (e) {
      logger.warn('voice: TURN credentials error');
    }
  }
  return JSON.stringify({ iceServers: servers });
}
