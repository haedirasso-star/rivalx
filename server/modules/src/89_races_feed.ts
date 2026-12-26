// The day's races from a file outside the app and the server, so races, horses taken out,
// prices and results reach every phone without a new version or a restart. Whoever provides
// the data only has to write this file; the app never knows where it comes from.
//   { races: [{ id, no, name, land, track, kind, surf, rope, purse, dist, ts, px, order,
//               runners: ["number|horse|jockey|last results|win price|out"] }] }
// A race the staff edited by hand is theirs: the file then only brings its result.

var RCF = { URL: 'https://raw.githubusercontent.com/haedirasso-star/rivalx/config/races.json', EVERY: 90 };

function rcFeed(ctx: nkruntime.Context, nk: nkruntime.Nakama, logger: nkruntime.Logger): void {
  psFeed(ctx, nk, logger);
  if (nk.localcacheGet('rc_feed', 0)) return;
  var env = ctx.env || {}, dev = env['RIVALX_DEV'] === '1' && env['RIVALX_FEED_BASE'];
  nk.localcachePut('rc_feed', 1, dev ? 1 : RCF.EVERY);
  try {
    var res = nk.httpRequest(dev ? env['RIVALX_FEED_BASE'] + '/races.json' : RCF.URL + '?b=' + Math.floor(Date.now() / 60000), 'get', {}, '', 5000);
    if (res.code !== 200) return;
    var rows: any[] = JSON.parse(res.body).races || [];
  } catch (e) {
    logger.warn('races file: %s', String((e as any).message || e));
    return;
  }
  for (var i = 0; i < rows.length && i < 300; i++) {
    try {
      rcFeedOne(nk, logger, rows[i]);
    } catch (e) {
      logger.warn('race %s: %s', String(rows[i] && rows[i].id), String((e as any).message || e));
    }
  }
}

function rcFeedOne(nk: nkruntime.Nakama, logger: nkruntime.Logger, q: any, live?: boolean): void {
  var id = String(q.id || ''), ts = Math.floor(Number(q.ts)), now = Date.now();
  if (!/^[a-z0-9-]{8,40}$/.test(id) || !(ts > 0)) throw new Error('bad id or time');
  var text = function (v: any, most: number): string { return String(v || '').replace(/[<>]/g, '').trim().substr(0, most); };
  var had = rcRead(nk, id);
  if (had && had.race.st !== 'open') return;
  var order: number[] = (Array.isArray(q.order) ? q.order : []).map(Number);
  if (!had && (ts * 1000 <= now - 6 * 3600000 || (ts * 1000 <= now && !order.length))) return;
  // the first card of the app has no prices of anybody: the real ones take its place
  var plain = live && had && !had.race.runners.some(function (r) { return r.p > 0; });
  if ((!had || had.race.feed || plain) && !(had && had.race.ts * 1000 <= now)) {
    var seen: { [n: string]: boolean } = {};
    var runners: Runner[] = (q.runners || []).map(function (l: string) {
      var f = String(l).split('|'), n = Number(f[0]);
      if (!(n >= 1 && n <= 40) || seen[n] || !f[1]) throw new Error('bad runner ' + l);
      seen[n] = true;
      var p = Number(f[4]) || 0;
      return { n: n, h: text(f[1], 40), j: text(f[2], 40), f: text(f[3], 60), p: p > 1 && p <= 1000 ? p : 0, out: f[5] === 'out' };
    });
    if (had) had.race.runners.forEach(function (r) { if (!seen[r.n]) runners.push({ n: r.n, h: r.h, j: r.j, p: r.p, f: r.f, out: true }); });
    var race: Race = {
      id: id, no: Math.floor(Number(q.no)) || 0, name: text(q.name, 60), land: text(q.land, 2), track: text(q.track, 40), kind: ['trot', 'mount', 'jump'].indexOf(q.kind) >= 0 ? q.kind : 'flat',
      surf: ['grass', 'sand', 'fiber', 'cinder'].indexOf(q.surf) >= 0 ? q.surf : '', rope: q.rope === 'left' || q.rope === 'right' ? q.rope : '', purse: Math.floor(Number(q.purse)) || 0, dist: Math.floor(Number(q.dist)) || 0,
      ts: ts, runners: runners, st: 'open', order: [], px: text(q.px, 20), feed: true,
    };
    if (!race.name || rcRunning(race) < 2) throw new Error('needs a name and two runners');
    if (!had || JSON.stringify(had.race) !== JSON.stringify(race)) {
      rcWrite(nk, race, had ? had.version : '*');
      had = rcRead(nk, id);
    }
  }
  if (had && order.length && had.race.ts * 1000 <= now) rcFinish(nk, logger, had.race, had.version, order);
}
