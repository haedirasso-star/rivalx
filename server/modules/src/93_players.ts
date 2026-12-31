// Finding a player to challenge: by name (username, starts with) or by ID (the 9-digit wallet
// number shown in the wallet). Only what a public profile shows comes back.

function plCard(nk: nkruntime.Nakama, userId: string): { [k: string]: any } | null {
  try {
    var acc = nk.accountGetId(userId);
    if (!acc || !acc.user || acc.disableTime) return null;
    if (userId === RX.SYSTEM_USER) return null;
    return {
      userId: userId,
      username: acc.user.username,
      displayName: acc.user.displayName || acc.user.username,
      avatar: acc.user.avatarUrl || '',
      online: !!acc.user.online,
      walletId: wlEnsureId(nk, userId),
      creator: wlIsCreator(nk, userId),
    };
  } catch (e) {
    return null;
  }
}

// One player from a typed name or ID.
function plFind(nk: nkruntime.Nakama, q: string): { userId: string; username: string } | null {
  var t = String(q || '').trim().replace(/^@/, '').replace(/([^\d\s-])\s+/g, '$1_');
  if (!t) return null;
  if (/^[0-9\s-]{9,11}$/.test(t)) {
    var uid = wlUserOfId(nk, t);
    if (uid) {
      var c = plCard(nk, uid);
      if (c) return { userId: uid, username: c.username };
    }
  }
  if (/^[0-9a-f-]{36}$/i.test(t)) {
    var c2 = plCard(nk, t);
    if (c2) return { userId: t, username: c2.username };
  }
  var rows = nk.sqlQuery('SELECT id FROM users WHERE lower(username) = lower($1) AND disable_time = \'1970-01-01 00:00:00+00\' LIMIT 1', [t]);
  if (rows.length) {
    var c3 = plCard(nk, String(rows[0]['id']));
    if (c3) return { userId: c3.userId, username: c3.username };
  }
  return null;
}

function rpcPlayerSearch(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var userId = rxRequireUser(ctx);
  var q = String(rxParse(payload).q || '')
    .trim()
    .replace(/^@/, '')
    .substr(0, 40);
  var out: { [k: string]: any }[] = [];
  var seen: { [k: string]: boolean } = {};
  function add(id: string) {
    if (seen[id] || id === userId || out.length >= 20) return;
    seen[id] = true;
    var c = plCard(nk, id);
    if (c) out.push(c);
  }
  if (q.length < 2) return JSON.stringify({ players: [] });
  var digits = q.replace(/[\s-]/g, '');
  if (/^[0-9]{9}$/.test(digits)) {
    var byId = wlUserOfId(nk, digits);
    if (byId) add(byId);
  }
  q = q.replace(/\s+/g, '_'); // a name shown with a space is kept with _
  var like = q.replace(/([%_\\])/g, '\\$1') + '%'; // a typed _ or % is a letter, not a wildcard
  var rows = nk.sqlQuery(
    "SELECT id FROM users WHERE id <> '00000000-0000-0000-0000-000000000000' AND disable_time = '1970-01-01 00:00:00+00' AND (lower(username) LIKE lower($1) OR lower(display_name) LIKE lower($1)) ORDER BY (lower(username) = lower($2)) DESC, edge_count DESC, username LIMIT 20",
    [like, q]
  );
  for (var i = 0; i < rows.length; i++) add(String(rows[i]['id']));
  return JSON.stringify({ players: out });
}
