// Real football prices for the free predictions: 1xBet's own numbers, read from The Odds API
// (a licensed data service), never from the bookmaker's pages. Off until ODDS_API_KEY is set.
//   - match result and the main goals line are shown exactly as 1xBet has them,
//   - the other markets come from the same model as before, fitted to those two,
//   - the service renews its prices every 60 seconds; how often we ask follows what is left of
//     the plan's monthly credits, so the key never runs dry before the month ends.

var RO = {
  BASE: 'https://api.the-odds-api.com/v4',
  BOOK: 'onexbet',
  COST: 2, // two markets, one group of bookmakers
  SPORTS: {
    '2': 'soccer_uefa_champs_league', '3': 'soccer_uefa_europa_league', '848': 'soccer_uefa_europa_conference_league',
    '5': 'soccer_uefa_nations_league', '15': 'soccer_fifa_club_world_cup', '39': 'soccer_epl', '45': 'soccer_fa_cup', '48': 'soccer_england_efl_cup',
    '61': 'soccer_france_ligue_one', '66': 'soccer_france_coupe_de_france', '78': 'soccer_germany_bundesliga', '81': 'soccer_germany_dfb_pokal',
    '135': 'soccer_italy_serie_a', '137': 'soccer_italy_coppa_italia', '140': 'soccer_spain_la_liga', '143': 'soccer_spain_copa_del_rey',
    '307': 'soccer_saudi_arabia_pro_league',
  } as { [lg: string]: string },
};

interface RealOdds {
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

// The service's answer for one league, made small.
function roRead(events: any[]): RealOdds[] {
  var out: RealOdds[] = [];
  for (var i = 0; i < (events || []).length; i++) {
    var ev = events[i];
    var books = (ev.bookmakers || []).filter(function (b: any) { return b.key === RO.BOOK; });
    if (!books.length) continue;
    var p: { [k: string]: number } = {};
    var over = 0, under = 0, line = 0;
    (books[0].markets || []).forEach(function (mk: any) {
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
    var x: { [market: string]: { [pick: string]: number } } = { '1x2': { Home: p['Home'], Draw: p['Draw'], Away: p['Away'] } };
    if (goals && line % 1 === 0.5) {
      x['total'] = {};
      x['total']['Over ' + line] = over;
      x['total']['Under ' + line] = under;
    }
    out.push({
      t: typeof ev.commence_time === 'number' ? ev.commence_time : Math.floor(Date.parse(ev.commence_time) / 1000),
      h: String(ev.home_team), a: String(ev.away_team), x: x,
      s: roFit([1 / p['Home'] / sum, 1 / p['Draw'] / sum, 1 / p['Away'] / sum], goals ? line : 0, goals ? 1 / over / (1 / over + 1 / under) : 0),
    });
  }
  return out;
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

function roLeague(ctx: nkruntime.Context, nk: nkruntime.Nakama, lg: string, leagues: number): { got: number; d: RealOdds[] } {
  var none = { got: 0, d: [] as RealOdds[] };
  var sport = RO.SPORTS[lg];
  if (!roOn(ctx) || !sport) return none;
  var now = Date.now();
  var read = nk.storageRead([
    { collection: PR.FEED_CACHE, key: 'ro_' + lg, userId: RX.SYSTEM_USER },
    { collection: PR.FEED_CACHE, key: 'ro_quota', userId: RX.SYSTEM_USER },
  ]);
  var had: any = null, version = '*', left = 500;
  for (var i = 0; i < read.length; i++) {
    if (read[i].key === 'ro_quota') {
      if (new Date(Number(read[i].value['at'])).getUTCMonth() === new Date(now).getUTCMonth()) left = Number(read[i].value['left']);
    } else {
      had = read[i].value;
      version = read[i].version;
    }
  }
  // prices nobody could renew for half a day are not real any more
  var old = had && now - Number(had.got) < 12 * 3600000 ? { got: Number(had.got), d: had.d as RealOdds[] } : none;
  if (had && now < Number(had.next)) return old;
  function keep(next: number, got: number, d: RealOdds[], v?: string): void {
    var w: any = { collection: PR.FEED_CACHE, key: 'ro_' + lg, userId: RX.SYSTEM_USER, value: { next: next, got: got, d: d }, permissionRead: 0, permissionWrite: 0 };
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
        nk.storageWrite([{ collection: PR.FEED_CACHE, key: 'ro_quota', userId: RX.SYSTEM_USER, value: { left: left, at: now }, permissionRead: 0, permissionWrite: 0 }]);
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
  return JSON.stringify({ on: roOn(ctx), at: at, items: items });
}
