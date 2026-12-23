// Football prices and results for the free predictions. The same model the app shows
// (app/lib/sports/odds.dart, checked against each other by a test): goals follow a Poisson
// law, 45% of them in the first half, and a price is 1 / (chance x 1.065).
// Every outcome is one rule used twice: before the match to find its chance, after it to judge.

interface OmScore {
  h1: number;
  a1: number;
  h2: number;
  a2: number;
}
interface OmPick {
  k: string; // the outcome's name, as in the app (English)
  w: (s: OmScore) => boolean; // wins
  b?: (s: OmScore) => boolean; // counts for nothing: the points come back
}

function omPois(l: number, k: number): number {
  var p = Math.exp(-l);
  for (var i = 1; i <= k; i++) p *= l / i;
  return p;
}
function omClamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

// Expected goals of both sides, from the league table when there is one.
function omStrength(id: string, homeId: string, awayId: string, std: any): number[] {
  var rows: any[] = [];
  var groups = (std && std.groups) || [];
  for (var g = 0; g < groups.length; g++) for (var r = 0; r < (groups[g].rows || []).length; r++) rows.push(groups[g].rows[r]);
  function ends(a: string, b: string): boolean {
    return a.length >= b.length && a.substr(a.length - b.length) === b;
  }
  function find(tid: string): any {
    if (!tid) return null;
    for (var i = 0; i < rows.length; i++) {
      var k = String(rows[i].id);
      if (ends(tid, k) || ends(k, tid)) return rows[i];
    }
    return null;
  }
  function n(v: any): number | null {
    if (v === null || v === undefined || v === '') return null;
    var x = typeof v === 'number' ? v : Number(String(v).replace(/\+/g, ''));
    return isNaN(x) ? null : x;
  }
  function per(row: any, k: string, d: number): number {
    var p = row ? n(row.p) || 0 : 0;
    if (p < 3) return d;
    var v = n(row[k]);
    if (v !== null) return v / p;
    var pts = n(row.pts);
    var gd = (n(row.gd) || 0) / p, ppg = (pts === null ? p * 1.35 : pts) / p;
    var side = k === 'gf' ? 1 : -1;
    return omClamp(1.35 + side * gd * 0.45 + side * (ppg - 1.35) * 0.25, 0.4, 3.2);
  }
  var h = find(homeId), a = find(awayId);
  if (h || a) {
    return [
      omClamp(Math.sqrt(per(h, 'gf', 1.35) * per(a, 'ga', 1.35)) * 1.12, 0.35, 3.6),
      omClamp(Math.sqrt(per(a, 'gf', 1.35) * per(h, 'ga', 1.35)) * 0.9, 0.3, 3.2),
    ];
  }
  var seed = 7;
  for (var c = 0; c < id.length; c++) seed = (seed * 31 + id.charCodeAt(c)) & 0x7fffffff;
  var tilt = ((seed % 100) / 100 - 0.5) * 0.8;
  return [omClamp(1.4 + tilt, 0.6, 2.4), omClamp(1.15 - tilt * 0.8, 0.5, 2.2)];
}

function omPicks(id: string): OmPick[] {
  var out: OmPick[] = [];
  function add(k: string, w: (s: OmScore) => boolean, b?: (s: OmScore) => boolean): void {
    out.push({ k: k, w: w, b: b });
  }
  function H(s: OmScore): number { return s.h1 + s.h2; }
  function A(s: OmScore): number { return s.a1 + s.a2; }
  function T(s: OmScore): number { return H(s) + A(s); }
  function half1(s: OmScore): number { return s.h1 > s.a1 ? 0 : s.h1 === s.a1 ? 1 : 2; }
  function half2(s: OmScore): number { return s.h2 > s.a2 ? 0 : s.h2 === s.a2 ? 1 : 2; }
  function full(s: OmScore): number { return H(s) > A(s) ? 0 : H(s) === A(s) ? 1 : 2; }
  function both(s: OmScore): boolean { return H(s) > 0 && A(s) > 0; }
  var RES = ['Home', 'Draw', 'Away'];
  var DC: [string, (s: OmScore) => boolean][] = [['1X', function (s) { return H(s) >= A(s); }], ['12', function (s) { return H(s) !== A(s); }], ['X2', function (s) { return H(s) <= A(s); }]];
  function sg(v: number): string { return v > 0 ? '+' + v : String(v); }
  function yesNo(f: (s: OmScore) => boolean): void {
    add('Yes', f);
    add('No', function (s) { return !f(s); });
  }
  function lines(g: (s: OmScore) => number, ls: number[], back?: boolean): void {
    ls.forEach(function (l) {
      var b = back ? function (s: OmScore) { return g(s) === l; } : undefined;
      add('Over ' + l, function (s) { return g(s) > l; }, b);
      add('Under ' + l, function (s) { return g(s) < l; }, b);
    });
  }
  function inHalves(f: (s: OmScore) => boolean, g: (s: OmScore) => boolean): void {
    add('1st half', f);
    add('2nd half', g);
    add('Both halves', function (s) { return f(s) && g(s); });
  }
  function three(f: (s: OmScore) => number): void {
    RES.forEach(function (r, i) { add(r, function (s) { return f(s) === i; }); });
  }
  switch (id) {
    case '1x2': three(full); break;
    case 'h1_1x2': three(half1); break;
    case 'h2_1x2': three(half2); break;
    case 'dc': DC.forEach(function (d) { add(d[0], d[1]); }); break;
    case 'dnb':
      add('Home', function (s) { return full(s) === 0; }, function (s) { return full(s) === 1; });
      add('Away', function (s) { return full(s) === 2; }, function (s) { return full(s) === 1; });
      break;
    case 'btts': yesNo(both); break;
    case 'btts_1x2':
      RES.forEach(function (r, i) { add(r + ' + Yes', function (s) { return full(s) === i && both(s); }); });
      RES.forEach(function (r, i) { add(r + ' + No', function (s) { return full(s) === i && !both(s); }); });
      break;
    case 'dc_btts':
      DC.forEach(function (d) { add(d[0] + ' + Yes', function (s) { return d[1](s) && both(s); }); });
      DC.forEach(function (d) { add(d[0] + ' + No', function (s) { return d[1](s) && !both(s); }); });
      break;
    case 'total': lines(T, [0.5, 1.5, 2.5, 3.5, 4.5, 5.5]); break;
    case 'total1': lines(H, [0.5, 1.5, 2.5, 3.5]); break;
    case 'total2': lines(A, [0.5, 1.5, 2.5, 3.5]); break;
    case 'h1_total': lines(function (s) { return s.h1 + s.a1; }, [0.5, 1.5, 2.5]); break;
    case 'h2_total': lines(function (s) { return s.h2 + s.a2; }, [0.5, 1.5, 2.5]); break;
    case 'atotal': lines(T, [1, 2, 3, 4], true); break;
    case 'atotal1': lines(H, [1, 2], true); break;
    case 'atotal2': lines(A, [1, 2], true); break;
    case 'hcp':
      [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5].forEach(function (l) {
        add('1 (' + sg(l) + ')', function (s) { return H(s) + l > A(s); });
        add('2 (' + sg(-l) + ')', function (s) { return H(s) + l < A(s); });
      });
      break;
    case 'ahcp':
      [-2, -1, 0, 1, 2].forEach(function (l) {
        var b = function (s: OmScore) { return H(s) + l === A(s); };
        add('1 (' + sg(l) + ')', function (s) { return H(s) + l > A(s); }, b);
        add('2 (' + sg(l === 0 ? 0 : -l) + ')', function (s) { return H(s) + l < A(s); }, b);
      });
      break;
    case 'ehcp':
      [-2, -1, 1, 2].forEach(function (l) {
        add('1 (' + sg(l) + ')', function (s) { return H(s) + l > A(s); });
        add('X (' + sg(l) + ')', function (s) { return H(s) + l === A(s); });
        add('2 (' + sg(-l) + ')', function (s) { return H(s) + l < A(s); });
      });
      break;
    case 'htft':
      ['1', 'X', '2'].forEach(function (x, i) {
        ['1', 'X', '2'].forEach(function (y, j) { add(x + ' / ' + y, function (s) { return half1(s) === i && full(s) === j; }); });
      });
      break;
    case 'more_half':
      add('1st half', function (s) { return s.h1 + s.a1 > s.h2 + s.a2; });
      add('Equal', function (s) { return s.h1 + s.a1 === s.h2 + s.a2; });
      add('2nd half', function (s) { return s.h1 + s.a1 < s.h2 + s.a2; });
      break;
    case 't1_halves': inHalves(function (s) { return s.h1 > 0; }, function (s) { return s.h2 > 0; }); break;
    case 't2_halves': inHalves(function (s) { return s.a1 > 0; }, function (s) { return s.a2 > 0; }); break;
    case 'goal_both_halves': yesNo(function (s) { return s.h1 + s.a1 > 0 && s.h2 + s.a2 > 0; }); break;
    case 't1_any_half': yesNo(function (s) { return half1(s) === 0 || half2(s) === 0; }); break;
    case 't2_any_half': yesNo(function (s) { return half1(s) === 2 || half2(s) === 2; }); break;
    case 'draw_any_half': yesNo(function (s) { return half1(s) === 1 || half2(s) === 1; }); break;
    case 'res_total1':
    case 'res_total2':
      var side = id === 'res_total1' ? 0 : 2;
      [1.5, 2.5, 3.5, 4.5].forEach(function (l) {
        add(RES[side] + ' + Over ' + l, function (s) { return full(s) === side && T(s) > l; });
        add(RES[side] + ' + Under ' + l, function (s) { return full(s) === side && T(s) < l; });
      });
      break;
    case 'margin':
      [1, 2].forEach(function (k) {
        add('Home by ' + k, function (s) { return H(s) - A(s) === k; });
        add('Away by ' + k, function (s) { return A(s) - H(s) === k; });
      });
      add('Home by 3+', function (s) { return H(s) - A(s) >= 3; });
      add('Away by 3+', function (s) { return A(s) - H(s) >= 3; });
      break;
    case 'exact_goals':
      [0, 1, 2, 3, 4, 5].forEach(function (k) { add(String(k), function (s) { return T(s) === k; }); });
      add('6 or more', function (s) { return T(s) >= 6; });
      break;
    case 'odd_even':
      add('Odd', function (s) { return T(s) % 2 === 1; });
      add('Even', function (s) { return T(s) % 2 === 0; });
      break;
    case 'clean1': yesNo(function (s) { return A(s) === 0; }); break;
    case 'clean2': yesNo(function (s) { return H(s) === 0; }); break;
    case 'nil':
      add('Home to nil', function (s) { return full(s) === 0 && A(s) === 0; });
      add('Away to nil', function (s) { return full(s) === 2 && H(s) === 0; });
      break;
    case 'score':
    case 'h1_score':
      var first = id === 'h1_score', most = first ? 3 : 5;
      for (var t = 0; t <= (first ? 4 : 8); t++)
        for (var h = t; h >= 0; h--)
          if (h <= most && t - h <= most)
            (function (x: number, y: number) {
              add(x + ' - ' + y, function (s) { return first ? s.h1 === x && s.a1 === y : H(s) === x && A(s) === y; });
            })(h, t - h);
      break;
  }
  return out;
}

// Markets that depend on the order of the goals: { chances, judge }.
var OM_ORDER = ['first', 'race'];
var OM_HALVES = ['htft', 'h1_1x2', 'h2_1x2', 'h1_total', 'h2_total', 'more_half', 't1_halves', 't2_halves', 'goal_both_halves', 't1_any_half', 't2_any_half', 'draw_any_half', 'h1_score'];

function omStates(lh: number, la: number): { s: OmScore; p: number }[] {
  var out: { s: OmScore; p: number }[] = [];
  var sum = 0;
  var ph1: number[] = [], pa1: number[] = [], ph2: number[] = [], pa2: number[] = [];
  for (var i = 0; i <= 5; i++) {
    ph1.push(omPois(lh * 0.45, i));
    pa1.push(omPois(la * 0.45, i));
    ph2.push(omPois(lh * 0.55, i));
    pa2.push(omPois(la * 0.55, i));
  }
  for (var a = 0; a <= 5; a++)
    for (var b = 0; b <= 5; b++)
      for (var c = 0; c <= 5; c++)
        for (var d = 0; d <= 5; d++) {
          var p = ph1[a] * pa1[b] * ph2[c] * pa2[d];
          sum += p;
          out.push({ s: { h1: a, a1: b, h2: c, a2: d }, p: p });
        }
  for (var k = 0; k < out.length; k++) out[k].p /= sum;
  return out;
}

function omRaceShare(h: number, a: number, k: number): number {
  if (a < k) return 1;
  if (h < k) return 0;
  function c(n: number, r: number): number {
    var x = 1;
    for (var i = 1; i <= r; i++) x = (x * (n - r + i)) / i;
    return x;
  }
  var good = 0;
  for (var j = 0; j < k; j++) good += c(k - 1 + j, j) * c(h - k + a - j, h - k);
  return good / c(h + a, h);
}

// The chance of one outcome before the match (0 when there is no such outcome).
function omChance(market: string, pick: string, lh: number, la: number): number {
  var states = omStates(lh, la);
  if (market === 'first') {
    var none = 0;
    for (var i = 0; i < states.length; i++) if (states[i].s.h1 + states[i].s.a1 + states[i].s.h2 + states[i].s.a2 === 0) none += states[i].p;
    return pick === 'No goal' ? none : pick === 'Home' ? ((1 - none) * lh) / (lh + la) : pick === 'Away' ? ((1 - none) * la) / (lh + la) : 0;
  }
  if (market === 'race') {
    var m = /^(Home|Away|Neither) to ([23])$/.exec(pick);
    if (!m) return 0;
    var k = parseInt(m[2], 10), one = 0, two = 0;
    for (var r = 0; r < states.length; r++) {
      var h = states[r].s.h1 + states[r].s.h2, a = states[r].s.a1 + states[r].s.a2;
      if (h < k && a < k) continue;
      var share = omRaceShare(h, a, k);
      one += states[r].p * share;
      two += states[r].p * (1 - share);
    }
    return m[1] === 'Home' ? one : m[1] === 'Away' ? two : 1 - one - two;
  }
  var picks = omPicks(market);
  for (var j = 0; j < picks.length; j++) {
    if (picks[j].k !== pick) continue;
    var win = 0, back = 0;
    for (var t = 0; t < states.length; t++) {
      if (picks[j].w(states[t].s)) win += states[t].p;
      else if (picks[j].b && (picks[j].b as any)(states[t].s)) back += states[t].p;
    }
    return win / (1 - back);
  }
  return 0;
}

// The price as it is written in the app (so what the player sees is what counts).
function omPrice(chance: number): number {
  if (!(chance > 0.002 && chance < 0.998)) return 0;
  var v = chance <= 0.004 ? 101 : omClamp(1 / (chance * 1.065), 1.01, 101);
  var d = v >= 10 ? 10 : v >= 3 ? 100 : 1000;
  return Math.round(v * d) / d;
}

interface OmResult {
  h: number;
  a: number;
  goals: { side: string; min: number }[] | null; // in order; null when the feed's list does not add up
}

// The 90-minute result of a finished match from the feed's page of it (m/{id}.json);
// null while it is not over. Extra time never counts.
function omResult(d: any): OmResult | null {
  if (!d || d.st !== 'post' || !d.score || d.score.length !== 2) return null;
  var h = Number(d.score[0]), a = Number(d.score[1]);
  if (isNaN(h) || isNaN(a)) return null;
  var goals: { side: string; min: number }[] = [];
  var ev = d.ev || [];
  for (var i = 0; i < ev.length; i++) {
    var t = String(ev[i].t || '');
    if (!/goal|^pen$|^og$/.test(t) || /miss|disallow/.test(t)) continue;
    var min = parseInt(String(ev[i].min || ''), 10); // "45'+2'" is minute 45: the first half
    if (isNaN(min)) return { h: h, a: a, goals: null };
    goals.push({ side: ev[i].s === 'h' ? 'h' : 'a', min: min });
  }
  var gh = 0, ga = 0;
  for (var g = 0; g < goals.length; g++) goals[g].side === 'h' ? gh++ : ga++;
  var fits = gh === h && ga === a;
  var how = String(d.detail || 'FT');
  if (/^(FT|full time)$/i.test(how)) return { h: h, a: a, goals: fits ? goals : null };
  // extra time or penalties: the 90 minutes can only be read from the goals
  // (anything else, such as a match called off, gives the points back)
  if (!fits || !/^(AET|FT-Pens|Pens?)$/i.test(how)) return { h: -1, a: -1, goals: null };
  var in90 = goals.filter(function (x) { return x.min <= 90; });
  return { h: in90.filter(function (x) { return x.side === 'h'; }).length, a: in90.filter(function (x) { return x.side === 'a'; }).length, goals: in90 };
}

// 'won' | 'lost' | 'back' (the points return: it does not count, or it cannot be known).
function omJudge(market: string, pick: string, r: OmResult): string {
  if (r.h < 0) return 'back';
  if (rxIndexOf(OM_ORDER, market) !== -1) {
    if (market === 'first' && r.h + r.a === 0) return pick === 'No goal' ? 'won' : 'lost';
    if (!r.goals) return 'back';
    if (market === 'first') return pick === (r.goals[0].side === 'h' ? 'Home' : 'Away') ? 'won' : 'lost';
    var m = /^(Home|Away|Neither) to ([23])$/.exec(pick);
    if (!m) return 'back';
    var n = { h: 0, a: 0 } as { [k: string]: number };
    for (var i = 0; i < r.goals.length; i++) if (++n[r.goals[i].side] === parseInt(m[2], 10)) return m[1] === (r.goals[i].side === 'h' ? 'Home' : 'Away') ? 'won' : 'lost';
    return m[1] === 'Neither' ? 'won' : 'lost';
  }
  var s: OmScore = { h1: 0, a1: 0, h2: r.h, a2: r.a };
  if (rxIndexOf(OM_HALVES, market) !== -1) {
    if (!r.goals) return 'back';
    for (var g = 0; g < r.goals.length; g++)
      if (r.goals[g].min <= 45) {
        if (r.goals[g].side === 'h') { s.h1++; s.h2--; } else { s.a1++; s.a2--; }
      }
  }
  var picks = omPicks(market);
  for (var j = 0; j < picks.length; j++)
    if (picks[j].k === pick) return picks[j].b && (picks[j].b as any)(s) ? 'back' : picks[j].w(s) ? 'won' : 'lost';
  return 'back';
}
