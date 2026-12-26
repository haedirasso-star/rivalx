// Real football prices for the free predictions: 1xBet's own numbers, read from The Odds API
// (a licensed data service), never from the bookmaker's pages. Off until ODDS_API_KEY is set.
//   - match result and the main goals line are shown exactly as 1xBet has them,
//   - the other markets come from the same model as before, fitted to those two,
//   - with "exact" on (the dashboard's switch, on by default) only 1xBet's own numbers are used:
//     a market it does not give is closed, and so is one whose price could not be renewed,
//   - the service renews its prices every 60 seconds; how often we ask follows what is left of
//     the plan's monthly credits, so the key never runs dry before the month ends.

var RO = {
  BASE: 'https://api.the-odds-api.com/v4',
  BOOK: 'onexbet',
  COST: 2, // two markets, one group of bookmakers
  RENEW: 60, // seconds: a player who opens or presses a price gets one no older than this...
  FRESH: 120, // ...and nothing is accepted on a price older than this
  GONE: 300, // a market the service has not seen at the bookmaker for this long is suspended
  RICH: 1000, // credits left before the other markets of a match are asked for
  MORE: 'alternate_totals,btts,draw_no_bet,double_chance,h2h_3_way_h1,h2h_3_way_h2,alternate_totals_h1,alternate_totals_h2,alternate_team_totals,alternate_spreads',
  SPORTS: {
    '2': 'soccer_uefa_champs_league', '3': 'soccer_uefa_europa_league', '848': 'soccer_uefa_europa_conference_league',
    '5': 'soccer_uefa_nations_league', '15': 'soccer_fifa_club_world_cup', '39': 'soccer_epl', '45': 'soccer_fa_cup', '48': 'soccer_england_efl_cup',
    '61': 'soccer_france_ligue_one', '66': 'soccer_france_coupe_de_france', '78': 'soccer_germany_bundesliga', '81': 'soccer_germany_dfb_pokal',
    '135': 'soccer_italy_serie_a', '137': 'soccer_italy_coppa_italia', '140': 'soccer_spain_la_liga', '143': 'soccer_spain_copa_del_rey',
    '307': 'soccer_saudi_arabia_pro_league',
  } as { [lg: string]: string },
};

interface RealOdds {
  id: string; // the service's name for the match
  t: number; // kick-off, seconds
  h: string;
  a: string;
  s: number[]; // expected goals that give these prices
  x: { [market: string]: { [pick: string]: number } }; // prices taken as they are
}

function roWords(name: string): string[] {
  var plain: { [c: string]: string } = { á: 'a', à: 'a', â: 'a', ã: 'a', ä: 'a', å: 'a', ç: 'c', é: 'e', è: 'e', ê: 'e', ë: 'e', í: 'i', î: 'i', ï: 'i', ñ: 'n', ó: 'o', ô: 'o', õ: 'o', ö: 'o', ø: 'o', ú: 'u', ü: 'u', ş: 's', š: 's', ž: 'z', ć: 'c', č: 'c', ğ: 'g', ı: 'i', ß: 's' };
  var out = '';
  var low = name.toLowerCase();
  for (var i = 0; i < low.length; i++) out += plain[low[i]] || low[i];
  return out.replace(/[^a-z0-9]+/g, ' ').split(' ').filter(function (w) { return w.length > 1 && !/^(fc|afc|cf|ac|sc|as|ss|cd|ud|rc|sv|vfb|vfl|tsg|bsc|club|and|de|the|calcio|\d+)$/.test(w); });
}
// 0..1: how much of two names is the same
function roSame(a: string, b: string): number {
  var x = roWords(a), y = roWords(b);
  if (!x.length || !y.length) return 0;
  var hit = 0;
  for (var i = 0; i < x.length; i++)
    for (var j = 0; j < y.length; j++)
      if (x[i] === y[j] || (Math.min(x[i].length, y[j].length) >= 4 && (x[i].indexOf(y[j]) === 0 || y[j].indexOf(x[i]) === 0))) {
        hit++;
        break;
      }
  return hit / Math.max(x.length, y.length);
}
function roFind(list: RealOdds[], m: any): RealOdds | null {
  var best: RealOdds | null = null, top = 0;
  for (var i = 0; i < list.length; i++) {
    if (Math.abs(list[i].t - m.ts) > 3 * 3600) continue;
    var h = roSame(list[i].h, m.h.e || m.h.n), a = roSame(list[i].a, m.a.e || m.a.n);
    if (h > 0 && a > 0 && h + a > top) {
      top = h + a;
      best = list[i];
    }
  }
  return best;
}

// The expected goals whose result and goals chances are closest to the real ones.
function roFit(res: number[], line: number, over: number): number[] {
  function miss(lh: number, la: number): number {
    var ph: number[] = [], pa: number[] = [];
    for (var i = 0; i <= 9; i++) {
      ph.push(omPois(lh, i));
      pa.push(omPois(la, i));
    }
    var w = 0, d = 0, l = 0;
    var tot: number[] = [];
    for (var t = 0; t <= 18; t++) tot.push(0);
    for (var h = 0; h <= 9; h++)
      for (var a = 0; a <= 9; a++) {
        var p = ph[h] * pa[a];
        if (h > a) w += p;
        else if (h === a) d += p;
        else l += p;
        tot[h + a] += p;
      }
    var e = (w - res[0]) * (w - res[0]) + 0.5 * (d - res[1]) * (d - res[1]) + (l - res[2]) * (l - res[2]);
    if (line > 0) {
      var up = function (L: number): number { // chance of "over", a drawn line left out
        var o = 0, same = 0;
        for (var k = 0; k <= 18; k++) {
          if (k > L) o += tot[k];
          else if (k === L) same += tot[k];
        }
        return o / (1 - same);
      };
      var q = line * 2 === Math.floor(line * 2) ? up(line) : (up(line - 0.25) + up(line + 0.25)) / 2;
      e += (q - over) * (q - over);
    }
    return e;
  }
  var lh = 1.4, la = 1.2, step = 0.6, now = miss(lh, la);
  while (step > 0.0015) {
    var moved = false;
    var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];
    for (var i = 0; i < dirs.length; i++) {
      var x = omClamp(lh + dirs[i][0] * step, 0.08, 5), y = omClamp(la + dirs[i][1] * step, 0.08, 5), v = miss(x, y);
      if (v < now) {
        lh = x;
        la = y;
        now = v;
        moved = true;
      }
    }
    if (!moved) step /= 2;
  }
  return [Math.round(lh * 1000) / 1000, Math.round(la * 1000) / 1000];
}

// Puts one market of the service under the names the app has for it. What has no exact twin
// among our markets is left out.
function roPut(x: { [market: string]: { [pick: string]: number } }, mk: any, home: string, away: string): void {
  var key = String(mk.key);
  function set(market: string, pick: string, v: number): void {
    if (!omPicks(market).some(function (p) { return p.k === pick; })) return;
    if (!x[market]) x[market] = {};
    x[market][pick] = v;
  }
  (mk.outcomes || []).forEach(function (o: any) {
    var v = Number(o.price), name = String(o.name || ''), low = name.toLowerCase(), l = Number(o.point);
    if (!(v > 1)) return;
    var side = name === home ? 'Home' : name === away ? 'Away' : low === 'draw' ? 'Draw' : '';
    var line = (low === 'over' ? 'Over ' : low === 'under' ? 'Under ' : '') + l;
    if (key === 'h2h') { if (side) set('1x2', side, v); }
    else if (key === 'h2h_3_way_h1') { if (side) set('h1_1x2', side, v); }
    else if (key === 'h2h_3_way_h2') { if (side) set('h2_1x2', side, v); }
    else if (key === 'draw_no_bet') { if (side) set('dnb', side, v); }
    else if (key === 'btts') set('btts', low === 'yes' ? 'Yes' : low === 'no' ? 'No' : '', v);
    else if (key === 'double_chance') {
      var h = low.indexOf(home.toLowerCase()) !== -1 || /\bhome\b/.test(low) || low === '1x' || low === '12';
      var a = low.indexOf(away.toLowerCase()) !== -1 || /\baway\b/.test(low) || low === 'x2' || low === '12';
      var d = /\bdraw\b/.test(low) || low === '1x' || low === 'x2';
      if ((h ? 1 : 0) + (a ? 1 : 0) + (d ? 1 : 0) === 2) set('dc', !a ? '1X' : !h ? 'X2' : '12', v);
    } else if (key === 'alternate_spreads') {
      if (side && side !== 'Draw') set('hcp', (side === 'Home' ? '1' : '2') + ' (' + (l > 0 ? '+' : '') + l + ')', v);
    } else if (key === 'totals' || key === 'alternate_totals') set(l % 1 === 0 ? 'atotal' : 'total', line, v);
    else if (key === 'alternate_totals_h1') set('h1_total', line, v);
    else if (key === 'alternate_totals_h2') set('h2_total', line, v);
    else if (key === 'alternate_team_totals') {
      var n = String(o.description || '') === home ? '1' : String(o.description || '') === away ? '2' : '';
      if (n) set((l % 1 === 0 ? 'atotal' : 'total') + n, line, v);
    }
  });
}
// The bookmaker still offers it, as far as the service says.
function roAlive(mk: any): boolean {
  var seen = typeof mk.last_update === 'number' ? mk.last_update : mk.last_update ? Math.floor(Date.parse(mk.last_update) / 1000) : 0;
  return !seen || Date.now() / 1000 - seen < RO.GONE;
}

// The service's answer for one league, made small.
function roRead(events: any[]): RealOdds[] {
  var out: RealOdds[] = [];
  for (var i = 0; i < (events || []).length; i++) {
    var ev = events[i];
    var books = (ev.bookmakers || []).filter(function (b: any) { return b.key === RO.BOOK; });
    if (!books.length) continue;
    var p: { [k: string]: number } = {};
    var over = 0, under = 0, line = 0;
    var alive = (books[0].markets || []).filter(roAlive);
    alive.forEach(function (mk: any) {
      (mk.outcomes || []).forEach(function (o: any) {
        var v = Number(o.price);
        if (!(v > 1)) return;
        if (mk.key === 'h2h') p[o.name === ev.home_team ? 'Home' : o.name === ev.away_team ? 'Away' : 'Draw'] = v;
        if (mk.key === 'totals') {
          line = Number(o.point) || 0;
          if (o.name === 'Over') over = v;
          else under = v;
        }
      });
    });
    if (!p['Home'] || !p['Draw'] || !p['Away']) continue;
    var sum = 1 / p['Home'] + 1 / p['Draw'] + 1 / p['Away'];
    var goals = line > 0 && over > 1 && under > 1;
    var x: { [market: string]: { [pick: string]: number } } = {};
    alive.forEach(function (mk: any) { roPut(x, mk, String(ev.home_team), String(ev.away_team)); });
    out.push({
      id: String(ev.id || ''),
      t: typeof ev.commence_time === 'number' ? ev.commence_time : Math.floor(Date.parse(ev.commence_time) / 1000),
      h: String(ev.home_team), a: String(ev.away_team), x: x,
      s: roFit([1 / p['Home'] / sum, 1 / p['Draw'] / sum, 1 / p['Away'] / sum], goals ? line : 0, goals ? 1 / over / (1 / over + 1 / under) : 0),
    });
  }
  return out;
}

// What is left of the month and how much today took. A player's press may ask for a new price:
// with few credits a day takes three times its even part at the most, so nobody can use the
// month up in one evening by pressing.
interface RoQuota { left: number; day: number; start: number }
function roQuota(v: any): RoQuota {
  var day = Math.floor(Date.now() / 86400000), q: RoQuota = { left: 500, day: day, start: 500 };
  if (!v || new Date(Number(v.at)).getUTCMonth() !== new Date().getUTCMonth()) return q;
  q.left = Number(v.left);
  q.start = Number(v.day) === day ? Number(v.start) : q.left;
  return q;
}
function roMayPress(q: RoQuota): boolean {
  if (q.left >= RO.RICH) return true;
  var d = new Date(), end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  return q.left >= RO.COST && q.start - q.left < Math.max(10, (3 * q.start) / Math.ceil((end - d.getTime()) / 86400000));
}

// Seconds between two questions about one league, so the credits last until the month ends.
function roEvery(left: number, leagues: number, now: number): number {
  var d = new Date(now);
  var end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  if (left < RO.COST) return 21600;
  return Math.round(omClamp(((end - now) / 1000) * RO.COST * Math.max(1, leagues) / (left * 0.95), 60, 21600));
}

function roOn(ctx: nkruntime.Context): boolean {
  return !!(ctx.env && ctx.env['ODDS_API_KEY']);
}

function roLeague(ctx: nkruntime.Context, nk: nkruntime.Nakama, lg: string, leagues: number, press?: boolean): { got: number; d: RealOdds[] } {
  var none = { got: 0, d: [] as RealOdds[] };
  var sport = RO.SPORTS[lg];
  if (!roOn(ctx) || !sport) return none;
  var now = Date.now();
  var read = nk.storageRead([
    { collection: PR.FEED_CACHE, key: 'ro_' + lg, userId: RX.SYSTEM_USER },
    { collection: PR.FEED_CACHE, key: 'ro_quota', userId: RX.SYSTEM_USER },
  ]);
  var had: any = null, version = '*', quota = roQuota(null);
  for (var i = 0; i < read.length; i++) {
    if (read[i].key === 'ro_quota') {
      quota = roQuota(read[i].value);
    } else {
      had = read[i].value;
      version = read[i].version;
    }
  }
  var left = quota.left;
  // prices nobody could renew for half a day are not real any more
  var old = had && now - Number(had.got) < 12 * 3600000 ? { got: Number(had.got), d: had.d as RealOdds[] } : none;
  // a player at a price gets a new one after a minute, whatever the plan's pace is
  var due = !had || now >= Number(had.next) || (press && now - Number(had.got) >= RO.RENEW * 1000 && now - Number(had.tried || 0) >= 20000 && roMayPress(quota));
  if (!due) return old;
  function keep(next: number, got: number, d: RealOdds[], v?: string): void {
    var w: any = { collection: PR.FEED_CACHE, key: 'ro_' + lg, userId: RX.SYSTEM_USER, value: { next: next, got: got, d: d, tried: now }, permissionRead: 0, permissionWrite: 0 };
    if (v) w.version = v;
    nk.storageWrite([w]);
  }
  try {
    keep(now + 20000, old.got, old.d, version); // one player's visit asks; the others use what is here
  } catch (e) {
    return old;
  }
  var env = ctx.env;
  var base = env['RIVALX_DEV'] === '1' && env['RIVALX_ODDS_BASE'] ? env['RIVALX_ODDS_BASE'] : RO.BASE;
  try {
    var res = nk.httpRequest(base + '/sports/' + sport + '/odds/?bookmakers=' + RO.BOOK + '&markets=h2h,totals&oddsFormat=decimal&dateFormat=unix', 'get', { 'x-api-key': env['ODDS_API_KEY'] }, '', 7000);
    var hs = res.headers as any;
    for (var k in hs) {
      if (k.toLowerCase() !== 'x-requests-remaining') continue;
      var r = Number(typeof hs[k] === 'string' ? hs[k] : hs[k][0]);
      if (!isNaN(r)) {
        left = r;
        nk.storageWrite([{ collection: PR.FEED_CACHE, key: 'ro_quota', userId: RX.SYSTEM_USER, value: { left: left, at: now, day: quota.day, start: Math.max(quota.start, left) }, permissionRead: 0, permissionWrite: 0 }]);
      }
    }
    if (res.code === 200) {
      var d = roRead(JSON.parse(res.body));
      keep(now + roEvery(left, leagues, now) * 1000, now, d);
      return { got: now, d: d };
    }
  } catch (e) {}
  keep(now + 300000, old.got, old.d); // refused or not answered: again in five minutes
  return old;
}

function roLeagues(list: any[]): string[] {
  var out: string[] = [];
  for (var i = 0; i < list.length; i++)
    if (list[i].st === 'NS' && list[i].ts * 1000 > Date.now() && RO.SPORTS[list[i].lg] && rxIndexOf(out, list[i].lg) === -1) out.push(list[i].lg);
  return out;
}

function roMatch(ctx: nkruntime.Context, nk: nkruntime.Nakama, m: any, leagues: number): RealOdds | null {
  return roOn(ctx) ? roFind(roLeague(ctx, nk, m.lg, leagues).d, m) : null;
}

// The other markets of one match, asked for when a player opens it.
function roMore(ctx: nkruntime.Context, nk: nkruntime.Nakama, lg: string, id: string, home: string, away: string): { got: number; x: { [market: string]: { [pick: string]: number } } } {
  var now = Date.now(), key = 'rm_' + id, had: any = null, version = '*', left = 0;
  if (!/^\w+$/.test(id)) return { got: 0, x: {} };
  var read = nk.storageRead([
    { collection: PR.FEED_CACHE, key: key, userId: RX.SYSTEM_USER },
    { collection: PR.FEED_CACHE, key: 'ro_quota', userId: RX.SYSTEM_USER },
  ]);
  for (var i = 0; i < read.length; i++) {
    if (read[i].key === 'ro_quota') left = Number(read[i].value['left']);
    else { had = read[i].value; version = read[i].version; }
  }
  var old = had ? { got: Number(had.got), x: had.x } : { got: 0, x: {} };
  if (left < RO.RICH || (had && (now - old.got < RO.RENEW * 1000 || now - Number(had.tried) < 20000))) return old;
  function keep(got: number, x: any, v?: string): void {
    var w: any = { collection: PR.FEED_CACHE, key: key, userId: RX.SYSTEM_USER, value: { got: got, x: x, tried: now }, permissionRead: 0, permissionWrite: 0 };
    if (v) w.version = v;
    nk.storageWrite([w]);
  }
  try {
    keep(old.got, old.x, version); // one player's visit asks; the others use what is here
  } catch (e) {
    return old;
  }
  var env = ctx.env, base = env['RIVALX_DEV'] === '1' && env['RIVALX_ODDS_BASE'] ? env['RIVALX_ODDS_BASE'] : RO.BASE;
  try {
    var res = nk.httpRequest(base + '/sports/' + RO.SPORTS[lg] + '/events/' + id + '/odds?bookmakers=' + RO.BOOK + '&markets=' + RO.MORE + '&oddsFormat=decimal&dateFormat=unix', 'get', { 'x-api-key': env['ODDS_API_KEY'] }, '', 7000);
    if (res.code !== 200) return old;
    var x: { [market: string]: { [pick: string]: number } } = {};
    (JSON.parse(res.body).bookmakers || []).forEach(function (b: any) {
      if (b.key === RO.BOOK) (b.markets || []).filter(roAlive).forEach(function (mk: any) { roPut(x, mk, home, away); });
    });
    keep(now, x);
    return { got: now, x: x };
  } catch (e) {}
  return old;
}

function roExactOn(ctx: nkruntime.Context, nk: nkruntime.Nakama): boolean {
  return roOn(ctx) && lmSettings(nk).exact;
}

// 1xBet's own price of a choice, no older than two minutes, digit for digit; else nothing is taken.
function roExact(ctx: nkruntime.Context, nk: nkruntime.Nakama, m: any, market: string, pick: string): number {
  var l = roLeague(ctx, nk, m.lg, 1, true), r = roFind(l.d, m), now = Date.now();
  if (!r) throw rxError(ERR.FAILED_PRECONDITION, 'no price from the bookmaker');
  if (r.x[market] && r.x[market][pick]) {
    if (now - l.got > RO.FRESH * 1000) throw rxError(ERR.FAILED_PRECONDITION, 'the price is not fresh');
    return r.x[market][pick];
  }
  var more = roMore(ctx, nk, m.lg, r.id, r.h, r.a);
  if (!more.x[market] || !more.x[market][pick]) throw rxError(ERR.FAILED_PRECONDITION, 'no price from the bookmaker');
  if (now - more.got > RO.FRESH * 1000) throw rxError(ERR.FAILED_PRECONDITION, 'the price is not fresh');
  return more.x[market][pick];
}

function roRich(nk: nkruntime.Nakama): boolean {
  var r = nk.storageRead([{ collection: PR.FEED_CACHE, key: 'ro_quota', userId: RX.SYSTEM_USER }]);
  return roQuota(r.length ? r[0].value : null).left >= RO.RICH;
}

// Is this match sold at the bookmaker's prices (and not at the app's own)?
function roLeagueOf(ctx: nkruntime.Context, nk: nkruntime.Nakama, m: any): boolean {
  return roExactOn(ctx, nk) || !!roMatch(ctx, nk, m, roLeagues(prMatches(ctx, nk)).length);
}

// The shown prices are cut like the ones that are taken, and go down where many went, exactly as the ones that are taken.
function roShadeAll(nk: nkruntime.Nakama, list: { id: string; s: number[]; x: { [market: string]: { [pick: string]: number } } }[], fitted: boolean): void {
  var l = lmLoads(nk, list.map(function (i) { return i.id; })), less = lmSettings(nk).cut;
  list.forEach(function (it) {
    for (var mk in it.x) for (var pk in it.x[mk]) {
      it.x[mk][pk] = lmCut(it.x[mk][pk], less);
      if (!it.x[mk][pk]) delete it.x[mk][pk];
    }
    for (var key in l.of[it.id] || {}) {
      var cut = key.indexOf('|'), market = key.substr(0, cut), pick = key.substr(cut + 1);
      var was = (it.x[market] && it.x[market][pick]) || (fitted ? lmCut(omPrice(omChance(market, pick, it.s[0], it.s[1])), less) : 0);
      if (!was || lmShade(was, l.of[it.id][key], l.cap) === was) continue;
      it.x[market] = it.x[market] || {};
      it.x[market][pick] = lmShade(was, l.of[it.id][key], l.cap);
    }
  });
}

// {match}: every price of one match, while its page is open. Only what can be played now.
function rpcOddsMatch(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireUser(ctx);
  if (!roOn(ctx)) return JSON.stringify({ on: false, exact: false, at: 0, x: {} });
  var m = prMatch(ctx, nk, String(rxParse(payload).match || '')), exact = roExactOn(ctx, nk), now = Date.now();
  if (m.st !== 'NS' || m.ts * 1000 <= now || !RO.SPORTS[m.lg]) return JSON.stringify({ on: true, exact: exact, at: 0, x: {} });
  // with few credits an open page only shows the last prices; a press on one renews it
  var rich = roRich(nk);
  var l = roLeague(ctx, nk, m.lg, 1, exact && rich), r = roFind(l.d, m), x: { [market: string]: { [pick: string]: number } } = {};
  if (r) {
    var more = roMore(ctx, nk, m.lg, r.id, r.h, r.a), k: string;
    if (now - more.got <= RO.FRESH * 1000) for (k in more.x) x[k] = more.x[k];
    if (!exact || !rich || now - l.got <= RO.FRESH * 1000) for (k in r.x) { x[k] = x[k] || {}; for (var p in r.x[k]) x[k][p] = r.x[k][p]; }
  }
  if (r) roShadeAll(nk, [{ id: m.id, s: r.s, x: x }], !exact);
  return JSON.stringify({ on: true, exact: exact, at: l.got, s: r ? r.s : null, x: x });
}

// Every coming match that has real prices, for the football pages.
function rpcOddsLive(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireUser(ctx);
  var items: { [id: string]: any } = {};
  var at = 0;
  if (roOn(ctx)) {
    var list = prMatches(ctx, nk);
    var lgs = roLeagues(list);
    var by: { [lg: string]: RealOdds[] } = {};
    for (var i = 0; i < lgs.length; i++) {
      var l = roLeague(ctx, nk, lgs[i], lgs.length);
      by[lgs[i]] = l.d;
      at = Math.max(at, l.got);
    }
    for (var j = 0; j < list.length; j++) {
      if (list[j].st !== 'NS' || !by[list[j].lg]) continue;
      var r = roFind(by[list[j].lg], list[j]);
      if (r) items[list[j].id] = { s: r.s, x: r.x };
    }
  }
  var exact = roExactOn(ctx, nk), shown: { id: string; s: number[]; x: any }[] = [];
  for (var id in items) shown.push({ id: id, s: items[id].s, x: items[id].x });
  if (shown.length) roShadeAll(nk, shown, !exact);
  return JSON.stringify({ on: roOn(ctx), exact: exact, cut: lmSettings(nk).cut, at: at, items: items });
}
