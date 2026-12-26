// The French card with the tote's own prices and the official results, from PulseScore (a data
// service with a key), never from PMU's site. Off until PULSESCORE_KEY is set on the server.
// PMU's win price moves with the money until the off; PulseScore passes it on as EW.decimal and
// the morning reference as markets[0].decimal.

var PS = {
  BASE: 'https://api.pulsescore.net/api/pmu/horse-racing',
  MONTH: 500, // requests of the free plan; PULSESCORE_MONTH on the server says another
  KINDS: { ATTELE: 'trot', MONTE: 'mount', PLAT: 'flat', HAIE: 'jump', HAIES: 'jump', STEEPLECHASE: 'jump', STEEPLE: 'jump', CROSS: 'jump' } as { [k: string]: string },
};

// Seconds between two questions so a month's requests last: a racing day is ten hours, two
// thirds of the questions are for prices and one third for results.
function psEvery(month: number): { card: number; results: number } {
  var day = Math.max(1, month / 31);
  return { card: Math.max(65, Math.round(36000 / (day * 0.65))), results: Math.max(300, Math.round(36000 / (day * 0.35))) };
}

function psTitle(v: any): string {
  var t = String(v || '').replace(/[|<>]/g, ' ').replace(/\s+/g, ' ').trim();
  var up = t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s.'’-])([a-zà-ÿ])/g, function (all, a, b) { return a + b.toUpperCase(); }) : t;
  return up.replace(/ (De|Du|Des|La|Le|Les|Et|En|Aux?|Sur)(?= )/g, function (w) { return w.toLowerCase(); }).replace(/ D(['’])/g, ' d$1');
}

function psId(id: any): string {
  var m = /^(\d\d)(\d\d)(\d{4})-R(\d+)-C(\d+)$/.exec(String(id || ''));
  return m ? 'fr-' + m[3] + m[2] + m[1] + '-r' + m[4] + 'c' + m[5] : '';
}

// Paris wall time as HH:MM (summer time runs between the last Sundays of March and October).
function psParis(now: number): string {
  var y = new Date(now).getUTCFullYear();
  var turn = function (month: number): number { var d = new Date(Date.UTC(y, month, 31, 1)); return d.getTime() - d.getUTCDay() * 86400000; };
  var d = new Date(now + (now >= turn(2) && now < turn(9) ? 2 : 1) * 3600000);
  return ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2);
}

// One race of the service as a row of the races file; null when it is not one we show. What the
// service does not say (last results, distance, ground) stays as it was.
function psRow(r: any, had: Race | null, now: number): any {
  var id = psId(r && r.id), ts = Math.floor(Date.parse(r && r.startDate) / 1000);
  if (!id || String(r.country).toUpperCase() !== 'FR' || !(ts * 1000 > now) || r.settled === true || !Array.isArray(r.horses)) return null;
  var m = /^(?:\d\d?:\d\d\s+)?(.+?)\s+-\s+(.+?)(?:\s*\(([^)]*)\))?$/.exec(String(r.name || ''));
  var kind = m && m[3] ? PS.KINDS[m[3].toUpperCase().split(/[\s_]/).pop() as string] : '', priced = 0;
  var rows = r.horses.map(function (h: any) {
    var n = Number(h.number), was = had ? rcRunner(had, n) : null, name = psTitle(h.name);
    var same = was && was.h.toUpperCase().replace(/[^A-Z]/g, '') === String(h.name || '').toUpperCase().replace(/[^A-Z]/g, '');
    var live = Number(h.EW && h.EW.decimal), ref = Number(h.markets && h.markets[0] && h.markets[0].decimal);
    var out = h.active === false || h.active === 'false';
    var p = live > 1 ? live : ref > 1 ? ref : same && was ? was.p : 0;
    if (p > 1 && !out) priced++;
    return [n, same && was ? was.h : name, psTitle(h.jockey), same && was ? was.f || '' : '', p > 1 ? Math.min(1000, p) : '', out ? 'out' : ''].join('|');
  });
  return {
    id: id, name: had && had.name ? had.name : psTitle(m ? m[2] : r.name), land: 'fr', track: had && had.track ? had.track : psTitle(m ? m[1] : ''),
    kind: kind || (had ? had.kind : 'flat'), surf: had ? had.surf : '', rope: had ? had.rope : '', purse: had ? had.purse : 0, dist: had ? had.dist : 0,
    ts: ts, px: priced ? 'PMU ' + psParis(now) : '', runners: rows,
  };
}

function psAsk(ctx: nkruntime.Context, nk: nkruntime.Nakama, logger: nkruntime.Logger, path: string): any {
  var env = ctx.env || {}, dev = env['RIVALX_DEV'] === '1' && env['RIVALX_FEED_BASE'];
  var res = nk.httpRequest((dev ? env['RIVALX_FEED_BASE'] + '/ps' : PS.BASE) + path, 'get', { 'x-secret': env['PULSESCORE_KEY'] }, '', 8000);
  if (res.code !== 200) throw new Error('PulseScore answered ' + res.code + ' ' + String(res.body || '').substr(0, 160));
  return JSON.parse(res.body);
}

function psFeed(ctx: nkruntime.Context, nk: nkruntime.Nakama, logger: nkruntime.Logger): void {
  var env = ctx.env || {};
  if (!env['PULSESCORE_KEY'] || nk.localcacheGet('ps_feed', 0)) return;
  var dev = env['RIVALX_DEV'] === '1' && env['RIVALX_FEED_BASE'], now = Date.now();
  nk.localcachePut('ps_feed', 1, dev ? 1 : 20);
  var every = dev ? { card: 1, results: 1 } : psEvery(Number(env['PULSESCORE_MONTH']) || PS.MONTH);
  var read = nk.storageRead([{ collection: PR.FEED_CACHE, key: 'ps_state', userId: RX.SYSTEM_USER }]);
  var st: any = read.length ? read[0].value : {}, card = Number(st.card) || 0, results = Number(st.results) || 0;
  var all = rcAll(nk), waits = false, soon = false;
  for (var i = 0; i < all.length; i++) {
    if (all[i].st !== 'open' || all[i].id.indexOf('fr-') !== 0) continue;
    var gone = now - all[i].ts * 1000;
    if (gone < 0 && gone > -4 * 3600000) soon = true;
    if (gone > (dev ? 0 : 22 * 60000) && gone < 2 * 86400000) waits = true;
  }
  // far from any race the card is asked for a few times a day only
  var wantCard = now - card >= (soon ? every.card : Math.max(every.card, dev ? 1 : 4 * 3600)) * 1000;
  var wantResults = waits && now - results >= every.results * 1000;
  if (!wantCard && !wantResults) return;
  try {
    nk.storageWrite([{ collection: PR.FEED_CACHE, key: 'ps_state', userId: RX.SYSTEM_USER, value: { card: wantCard ? now : card, results: wantResults ? now : results }, version: read.length ? read[0].version : '*', permissionRead: 0, permissionWrite: 0 }]);
  } catch (e) {
    return; // another visit is asking
  }
  if (wantCard) {
    try {
      var races: any[] = psAsk(ctx, nk, logger, '/races?page=1&limit=100').races || [], shown = 0, priced = 0;
      for (var j = 0; j < races.length; j++) {
        try {
          var id = psId(races[j].id), was = id ? rcRead(nk, id) : null;
          var row = psRow(races[j], was ? was.race : null, now);
          if (!row) continue;
          rcFeedOne(nk, logger, row, true);
          shown++;
          if (row.px) priced++;
        } catch (e) {
          logger.warn('race %s: %s', String(races[j] && races[j].id), String((e as any).message || e));
        }
      }
      logger.info('PMU card: %d races, %d French ones ahead, %d with prices', races.length, shown, priced);
    } catch (e) {
      logger.warn('PMU card: %s', String((e as any).message || e));
    }
  }
  if (wantResults) {
    try {
      var a = psAsk(ctx, nk, logger, '/results?country=FR&page=1&limit=100'), done: any[] = a.results || a.data || [];
      for (var k = 0; k < done.length; k++) {
        try {
          psResult(nk, logger, done[k]);
        } catch (e) {
          logger.warn('result %s: %s', String(done[k] && done[k].id), String((e as any).message || e));
        }
      }
    } catch (e) {
      logger.warn('PMU results: %s', String((e as any).message || e));
    }
  }
}

function psResult(nk: nkruntime.Nakama, logger: nkruntime.Logger, q: any): void {
  var id = psId(q && q.id), order: number[] = [];
  if (!id || q.definitive !== true || !Array.isArray(q.ordreArrivee)) return;
  q.ordreArrivee.forEach(function (place: any) { (Array.isArray(place) ? place : [place]).forEach(function (n: any) { order.push(Number(n)); }); });
  var had = rcRead(nk, id);
  if (!order.length || !had || had.race.st !== 'open' || had.race.ts * 1000 > Date.now()) return;
  var race: Race = JSON.parse(JSON.stringify(had.race)); // a horse that did not start gives its picks back
  (q.horses || []).forEach(function (h: any) { var r = rcRunner(race, Number(h.number)); if (r && h.nonRunner === true) r.out = true; });
  rcFinish(nk, logger, race, had.version, order);
}
