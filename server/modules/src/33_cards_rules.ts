// Card games for two (2 decks + 4 jokers = 108 cards), as played in Iraq and the Arab world.
// Pure rules mirrored by the app (app/lib/cards/engine.dart).
//
// Cards: id 0..103 = two decks, key = id % 52, suit = key / 13 (0 spades, 1 hearts, 2 diamonds,
// 3 clubs), rank = key % 13 + 1 (1 = ace .. 13 = king); 104..107 = jokers.
// Melds: a set (3-4 cards of one rank, different suits) or a run (3+ cards of one suit in
// sequence, ace low A-2-3 or high Q-K-A, no wrap). At most one joker in a meld, and a meld
// keeps at least two natural cards.
//
// Each player gets 14 cards, the starter 15; the starter begins by discarding. A turn: draw
// from the stock or take the top discard, play, then discard one card.
//
// 51 (variant "c51"): the first lay-down (opening) must total 51 points or more. Once opened
// a player may lay new melds, add cards to any meld on the table and swap a joker on the table
// for the real card it stands for. The top discard may be taken only to use it at once (to
// open with it, or after opening to lay it down). A player who lays out every card wins the
// round. The loser counts the cards left in hand (100 if he never opened), doubled when the
// winner laid out the whole hand in one turn.
//
// Konkan (variant "kon", 14 cards): nothing is laid down during play. A player whose 14 cards
// (after drawing and keeping one to discard) all form melds declares and wins the round; the
// loser counts his cards that do not fit in melds.
//
// Points: 2-10 face value, J Q K 10, ace 11 (1 when low in A-2-3), a joker counts as the card it
// stands for in a meld and 25 in hand. A game ends when a player reaches 101 points: the other
// player wins the game. A match is one game, or best of three.

var CD_LIMIT = 101;
var CD_OPEN = 51;
var CD_HAND = 14;

interface CardMeld {
  owner: number;
  kind: string; // set | run
  cards: number[]; // in display order
  reps: number[]; // the card each position stands for: suit * 100 + rank (rank 14 = high ace)
}

interface CardState {
  variant: string;
  need: number;
  stock: number[];
  discard: number[];
  hands: number[][];
  opened: boolean[];
  openedTurn: number[]; // turn number on which each player opened (-1 not yet)
  melds: CardMeld[];
  turn: number;
  turnNo: number;
  phase: string; // draw | play | round_over | game_over | match_over
  taken: number; // the discard taken this turn, still to be used (-1 none)
  scores: number[];
  wins: number[];
  gameNo: number;
  roundNo: number;
  starter: number;
  roundWinner: number;
  roundPts: number[];
  roundDouble: boolean;
  reveal: number[][]; // hands shown at the end of a round
  winner: number;
  last: { seat: number; kind: string; card: number; meld: number } | null;
  moves: number;
  reshuffles: number;
}

interface CardCand {
  keys: number[];
  j: number;
  pts: number; // meld points (what an opening counts)
  hv: number; // the same cards' value in hand (what they save from the penalty)
  min: number;
}

function cdIsJoker(id: number): boolean {
  return id >= 104;
}

function cdKey(id: number): number {
  return id % 52;
}

function cdSuit(id: number): number {
  return Math.floor((id % 52) / 13);
}

function cdRank(id: number): number {
  return (id % 52) % 13 + 1;
}

// Points of a card standing for rank r (1..14) in a run, or in a set (inSet).
function cdRankValue(r: number, inSet: boolean): number {
  if (r === 14) return 11;
  if (r === 1) return inSet ? 11 : 1;
  if (r >= 11) return 10;
  return r;
}

// Penalty value of a card left in hand.
function cdHandValue(id: number): number {
  if (cdIsJoker(id)) return 25;
  return cdRankValue(cdRank(id), true);
}

function cdShuffle(rand: (n: number) => number): number[] {
  var deck: number[] = [];
  for (var i = 0; i < 108; i++) deck.push(i);
  for (var k = deck.length - 1; k > 0; k--) {
    var r = rand(k + 1);
    var t = deck[k];
    deck[k] = deck[r];
    deck[r] = t;
  }
  return deck;
}

function cdNew(rand: (n: number) => number, variant: string, need: number): CardState {
  var st: CardState = {
    variant: variant === 'kon' ? 'kon' : 'c51',
    need: need === 2 ? 2 : 1,
    stock: [],
    discard: [],
    hands: [[], []],
    opened: [false, false],
    openedTurn: [-1, -1],
    melds: [],
    turn: 0,
    turnNo: 0,
    phase: 'draw',
    taken: -1,
    scores: [0, 0],
    wins: [0, 0],
    gameNo: 1,
    roundNo: 0,
    starter: rand(2),
    roundWinner: -1,
    roundPts: [0, 0],
    roundDouble: false,
    reveal: [[], []],
    winner: -1,
    last: null,
    moves: 0,
    reshuffles: 0,
  };
  st.starter = 1 - st.starter; // cdDeal flips it back
  cdDeal(st, rand);
  return st;
}

function cdDeal(st: CardState, rand: (n: number) => number): void {
  var deck = cdShuffle(rand);
  st.starter = 1 - st.starter;
  st.hands = [deck.slice(0, CD_HAND), deck.slice(CD_HAND, CD_HAND * 2)];
  st.hands[st.starter].push(deck[CD_HAND * 2]);
  st.stock = deck.slice(CD_HAND * 2 + 1);
  st.discard = [];
  st.opened = [false, false];
  st.openedTurn = [-1, -1];
  st.melds = [];
  st.turn = st.starter;
  st.turnNo = 0;
  st.phase = 'play'; // the starter holds 15 cards and begins by discarding
  st.taken = -1;
  st.roundNo++;
  st.roundWinner = -1;
  st.roundPts = [0, 0];
  st.roundDouble = false;
  st.reveal = [[], []];
  st.reshuffles = 0;
  st.last = null;
  st.moves++;
}

// ---------------------------------------------------------------- meld checks

// Checks a group of real card ids. Returns the meld in display order or null.
function cdCheck(ids: number[]): { kind: string; cards: number[]; reps: number[]; pts: number } | null {
  var nat: number[] = [];
  var jok: number[] = [];
  for (var i = 0; i < ids.length; i++) (cdIsJoker(ids[i]) ? jok : nat).push(ids[i]);
  if (ids.length < 3 || jok.length > 1 || nat.length < 2) return null;
  // a set
  var sameRank = true;
  var suits: { [s: number]: boolean } = {};
  var distinct = true;
  for (var a = 0; a < nat.length; a++) {
    if (cdRank(nat[a]) !== cdRank(nat[0])) sameRank = false;
    if (suits[cdSuit(nat[a])]) distinct = false;
    suits[cdSuit(nat[a])] = true;
  }
  if (sameRank && distinct && ids.length <= 4) {
    var r0 = cdRank(nat[0]);
    var sorted = nat.slice().sort(function (x, y) { return cdSuit(x) - cdSuit(y); });
    var reps: number[] = [];
    for (var b = 0; b < sorted.length; b++) reps.push(cdSuit(sorted[b]) * 100 + r0);
    if (jok.length) {
      var miss = 0;
      while (suits[miss]) miss++;
      sorted.push(jok[0]);
      reps.push(miss * 100 + r0);
    }
    return { kind: 'set', cards: sorted, reps: reps, pts: ids.length * cdRankValue(r0, true) };
  }
  // a run
  for (var c = 0; c < nat.length; c++) if (cdSuit(nat[c]) !== cdSuit(nat[0])) return null;
  var suit = cdSuit(nat[0]);
  var tries = [false, true]; // ace low, ace high
  for (var t = 0; t < 2; t++) {
    var rs: number[] = [];
    for (var d = 0; d < nat.length; d++) {
      var r = cdRank(nat[d]);
      rs.push(r === 1 && tries[t] ? 14 : r);
    }
    var order = nat.slice().sort(function (x, y) {
      var rx = cdRank(x) === 1 && tries[t] ? 14 : cdRank(x);
      var ry = cdRank(y) === 1 && tries[t] ? 14 : cdRank(y);
      return rx - ry;
    });
    rs.sort(function (x, y) { return x - y; });
    var dup = false;
    for (var e = 1; e < rs.length; e++) if (rs[e] === rs[e - 1]) dup = true;
    if (dup) continue;
    var lo = rs[0];
    var hi = rs[rs.length - 1];
    var gaps = hi - lo + 1 - rs.length;
    if (gaps > jok.length) continue;
    var start = lo;
    if (gaps === 0 && jok.length === 1) {
      if (hi < 14) hi++;
      else if (lo > 1) start = --lo;
      else continue;
    }
    var cards: number[] = [];
    var rp: number[] = [];
    var pts = 0;
    var ni = 0;
    for (var p = start; p <= hi; p++) {
      if (ni < order.length && rs[ni] === p) {
        cards.push(order[ni]);
        ni++;
      } else cards.push(jok[0]);
      rp.push(suit * 100 + p);
      pts += cdRankValue(p, false);
    }
    if (cards.length !== ids.length) continue;
    return { kind: 'run', cards: cards, reps: rp, pts: pts };
  }
  return null;
}

// ---------------------------------------------------------------- solver

function cdCounts(hand: number[]): { c: number[]; j: number } {
  var c: number[] = [];
  for (var i = 0; i < 52; i++) c.push(0);
  var j = 0;
  for (var k = 0; k < hand.length; k++) {
    if (cdIsJoker(hand[k])) j++;
    else c[cdKey(hand[k])]++;
  }
  return { c: c, j: j };
}

// Every meld pattern the hand could make.
function cdCands(c: number[], jokers: number): CardCand[] {
  var out: CardCand[] = [];
  var jl = jokers > 0 ? 1 : 0;
  for (var s = 0; s < 4; s++) {
    for (var st = 1; st <= 12; st++) {
      var keys: number[] = [];
      var miss = 0;
      var pts = 0;
      for (var en = st; en <= 14; en++) {
        if (st === 1 && en === 14) break;
        var key = s * 13 + (en === 14 ? 0 : en - 1);
        if (c[key] > 0) keys.push(key);
        else miss++;
        if (miss > jl) break;
        pts += cdRankValue(en, false);
        var len = en - st + 1;
        if (len >= 3 && keys.length >= 2 && keys.length + miss === len) {
          var mn = 99;
          for (var q = 0; q < keys.length; q++) if (keys[q] < mn) mn = keys[q];
          var hv = miss * 25;
          for (var q2 = 0; q2 < keys.length; q2++) hv += cdRankValue(keys[q2] % 13 + 1, true);
          out.push({ keys: keys.slice(), j: miss, pts: pts, hv: hv, min: mn });
        }
      }
    }
  }
  for (var r = 1; r <= 13; r++) {
    var av: number[] = [];
    for (var su = 0; su < 4; su++) if (c[su * 13 + r - 1] > 0) av.push(su * 13 + r - 1);
    var n = av.length;
    for (var mask = 1; mask < 1 << n; mask++) {
      var sub: number[] = [];
      for (var b = 0; b < n; b++) if (mask & (1 << b)) sub.push(av[b]);
      if (sub.length < 2) continue;
      var v = cdRankValue(r, true);
      if (sub.length >= 3) out.push({ keys: sub, j: 0, pts: sub.length * v, hv: sub.length * v, min: sub[0] });
      if (jl && sub.length <= 3) out.push({ keys: sub, j: 1, pts: (sub.length + 1) * v, hv: sub.length * v + 25, min: sub[0] });
    }
  }
  return out;
}

// The melds covering the most points (= least left in hand). mustKey: a card key (or 52 for a
// joker) that has to be in one of them; -1 for none. Returns pts -1 when that is impossible.
// byHand: weigh melds by the cards' value in hand (least deadwood) instead of meld points.
function cdBest(hand: number[], mustKey: number, byHand?: boolean): { pts: number; melds: CardCand[] } {
  var cc = cdCounts(hand);
  var cands = cdCands(cc.c, cc.j);
  var byMin: CardCand[][] = [];
  for (var i = 0; i < 52; i++) byMin.push([]);
  for (var k = 0; k < cands.length; k++) byMin[cands[k].min].push(cands[k]);
  var memo: { [s: string]: { pts: number; melds: CardCand[] } } = {};
  var c = cc.c;
  function go(from: number, j: number, done: boolean): { pts: number; melds: CardCand[] } {
    var at = from;
    while (at < 52 && c[at] === 0) at++;
    if (at >= 52) return { pts: done || mustKey < 0 || (mustKey === 52 && j < cc.j) ? 0 : -1, melds: [] };
    var mk = c.join('') + '|' + j + '|' + (done ? 1 : 0) + '|' + at;
    if (memo[mk]) return memo[mk];
    // this copy stays in hand
    c[at]--;
    var best = go(at, j, done);
    c[at]++;
    var list = byMin[at];
    for (var x = 0; x < list.length; x++) {
      var cd = list[x];
      if (cd.j > j) continue;
      var ok = true;
      for (var y = 0; y < cd.keys.length; y++) if (c[cd.keys[y]] <= 0) ok = false;
      if (!ok) continue;
      var hit = done;
      for (var z = 0; z < cd.keys.length; z++) {
        c[cd.keys[z]]--;
        if (cd.keys[z] === mustKey) hit = true;
      }
      var sub = go(at, j - cd.j, hit);
      for (var w = 0; w < cd.keys.length; w++) c[cd.keys[w]]++;
      var gain = byHand ? cd.hv : cd.pts;
      if (sub.pts >= 0 && sub.pts + gain > best.pts) best = { pts: sub.pts + gain, melds: [cd].concat(sub.melds) };
    }
    memo[mk] = best;
    return best;
  }
  return go(0, cc.j, false);
}

// Turns meld patterns into real card ids from the hand.
function cdPick(hand: number[], melds: CardCand[]): number[][] {
  var left = hand.slice();
  var out: number[][] = [];
  for (var i = 0; i < melds.length; i++) {
    var g: number[] = [];
    for (var k = 0; k < melds[i].keys.length; k++) {
      for (var h = 0; h < left.length; h++) {
        if (!cdIsJoker(left[h]) && cdKey(left[h]) === melds[i].keys[k]) {
          g.push(left[h]);
          left.splice(h, 1);
          break;
        }
      }
    }
    for (var jj = 0; jj < melds[i].j; jj++) {
      for (var hh = 0; hh < left.length; hh++) {
        if (cdIsJoker(left[hh])) {
          g.push(left[hh]);
          left.splice(hh, 1);
          break;
        }
      }
    }
    out.push(g);
  }
  return out;
}

function cdSum(ids: number[]): number {
  var s = 0;
  for (var i = 0; i < ids.length; i++) s += cdHandValue(ids[i]);
  return s;
}

// Value of the cards that do not fit in melds.
function cdDeadwood(hand: number[]): number {
  return cdSum(hand) - cdBest(hand, -1, true).pts;
}

// ---------------------------------------------------------------- helpers

function cdHas(hand: number[], id: number): number {
  for (var i = 0; i < hand.length; i++) if (hand[i] === id) return i;
  return -1;
}

function cdTake(hand: number[], ids: number[]): boolean {
  var copy = hand.slice();
  for (var i = 0; i < ids.length; i++) {
    var at = cdHas(copy, ids[i]);
    if (at < 0) return false;
    copy.splice(at, 1);
  }
  hand.length = 0;
  for (var k = 0; k < copy.length; k++) hand.push(copy[k]);
  return true;
}

function cdUnique(ids: number[]): boolean {
  for (var i = 0; i < ids.length; i++) for (var k = i + 1; k < ids.length; k++) if (ids[i] === ids[k]) return false;
  return true;
}

// Could this card be used right away (to take it from the discard pile)?
function cdUsable(st: CardState, seat: number, card: number): boolean {
  var hand = st.hands[seat].concat([card]);
  var must = cdIsJoker(card) ? 52 : cdKey(card);
  if (st.variant === 'kon') return true;
  if (!st.opened[seat]) return cdBest(hand, must).pts >= CD_OPEN;
  if (cdBest(hand, must).pts > 0) return true;
  for (var m = 0; m < st.melds.length; m++) if (cdCheck(st.melds[m].cards.concat([card]))) return true;
  return false;
}

// ---------------------------------------------------------------- actions (return '' or an error code)

function cdDraw(st: CardState, seat: number, rand: (n: number) => number): string {
  if (st.phase !== 'draw') return 'not_now';
  if (st.turn !== seat) return 'not_your_turn';
  if (!st.stock.length) {
    if (st.discard.length <= 1 || st.reshuffles >= 2) {
      cdEndRound(st, -1);
      return '';
    }
    var top = st.discard.pop() as number;
    var pile = st.discard;
    for (var k = pile.length - 1; k > 0; k--) {
      var r = rand(k + 1);
      var t = pile[k];
      pile[k] = pile[r];
      pile[r] = t;
    }
    st.stock = pile;
    st.discard = [top];
    st.reshuffles++;
  }
  var card = st.stock.pop() as number;
  st.hands[seat].push(card);
  st.phase = 'play';
  st.last = { seat: seat, kind: 'draw', card: -1, meld: -1 };
  st.moves++;
  return '';
}

function cdTakeDiscard(st: CardState, seat: number): string {
  if (st.phase !== 'draw') return 'not_now';
  if (st.turn !== seat) return 'not_your_turn';
  if (!st.discard.length) return 'empty';
  var card = st.discard[st.discard.length - 1];
  if (!cdUsable(st, seat, card)) return st.opened[seat] || st.variant === 'kon' ? 'cannot_use' : 'need_51';
  st.discard.pop();
  st.hands[seat].push(card);
  st.taken = st.variant === 'kon' ? -1 : card;
  st.phase = 'play';
  st.last = { seat: seat, kind: 'take', card: card, meld: -1 };
  st.moves++;
  return '';
}

// 51: the first lay-down, several melds at once worth 51 or more.
function cdOpen(st: CardState, seat: number, groups: number[][]): string {
  if (st.variant !== 'c51') return 'not_allowed';
  if (st.phase !== 'play' || st.turn !== seat) return 'not_your_turn';
  if (st.opened[seat]) return 'already_open';
  if (!groups || !groups.length || groups.length > 6) return 'bad_melds';
  var all: number[] = [];
  var checked: { kind: string; cards: number[]; reps: number[]; pts: number }[] = [];
  var total = 0;
  for (var g = 0; g < groups.length; g++) {
    var ok = cdCheck(groups[g] || []);
    if (!ok) return 'bad_meld';
    checked.push(ok);
    total += ok.pts;
    all = all.concat(groups[g]);
  }
  if (!cdUnique(all)) return 'bad_melds';
  if (total < CD_OPEN) return 'need_51';
  if (st.taken >= 0 && cdHas(all, st.taken) < 0) return 'must_use_taken';
  var hand = st.hands[seat].slice();
  if (!cdTake(hand, all)) return 'not_in_hand';
  st.hands[seat] = hand;
  for (var m = 0; m < checked.length; m++) st.melds.push({ owner: seat, kind: checked[m].kind, cards: checked[m].cards, reps: checked[m].reps });
  st.opened[seat] = true;
  st.openedTurn[seat] = st.turnNo;
  st.taken = -1;
  st.last = { seat: seat, kind: 'open', card: -1, meld: st.melds.length - 1 };
  st.moves++;
  cdCheckOut(st, seat);
  return '';
}

function cdMeld(st: CardState, seat: number, ids: number[]): string {
  if (st.variant !== 'c51') return 'not_allowed';
  if (st.phase !== 'play' || st.turn !== seat) return 'not_your_turn';
  if (!st.opened[seat]) return 'open_first';
  if (!cdUnique(ids || [])) return 'bad_meld';
  var ok = cdCheck(ids || []);
  if (!ok) return 'bad_meld';
  var hand = st.hands[seat].slice();
  if (!cdTake(hand, ids)) return 'not_in_hand';
  st.hands[seat] = hand;
  st.melds.push({ owner: seat, kind: ok.kind, cards: ok.cards, reps: ok.reps });
  if (cdHas(ids, st.taken) >= 0) st.taken = -1;
  st.last = { seat: seat, kind: 'meld', card: -1, meld: st.melds.length - 1 };
  st.moves++;
  cdCheckOut(st, seat);
  return '';
}

function cdAdd(st: CardState, seat: number, meld: number, ids: number[]): string {
  if (st.variant !== 'c51') return 'not_allowed';
  if (st.phase !== 'play' || st.turn !== seat) return 'not_your_turn';
  if (!st.opened[seat]) return 'open_first';
  var m = st.melds[meld];
  if (!m || !ids || !ids.length || !cdUnique(ids)) return 'bad_meld';
  var ok = cdCheck(m.cards.concat(ids));
  if (!ok) return 'does_not_fit';
  var hand = st.hands[seat].slice();
  if (!cdTake(hand, ids)) return 'not_in_hand';
  st.hands[seat] = hand;
  m.kind = ok.kind;
  m.cards = ok.cards;
  m.reps = ok.reps;
  if (cdHas(ids, st.taken) >= 0) st.taken = -1;
  st.last = { seat: seat, kind: 'add', card: ids[0], meld: meld };
  st.moves++;
  cdCheckOut(st, seat);
  return '';
}

// Swaps a joker on the table for the real card it stands for; the joker goes to the hand.
function cdSwap(st: CardState, seat: number, meld: number, card: number): string {
  if (st.variant !== 'c51') return 'not_allowed';
  if (st.phase !== 'play' || st.turn !== seat) return 'not_your_turn';
  if (!st.opened[seat]) return 'open_first';
  var m = st.melds[meld];
  if (!m || cdIsJoker(card)) return 'bad_meld';
  var at = -1;
  for (var i = 0; i < m.cards.length; i++) if (cdIsJoker(m.cards[i])) at = i;
  if (at < 0) return 'no_joker';
  var rep = m.reps[at];
  var rr = rep % 100;
  var want = Math.floor(rep / 100) * 13 + (rr === 14 ? 0 : rr - 1);
  if (cdKey(card) !== want) return 'does_not_fit';
  if (cdHas(st.hands[seat], card) < 0) return 'not_in_hand';
  var joker = m.cards[at];
  var next = m.cards.slice();
  next[at] = card;
  var ok = cdCheck(next);
  if (!ok) return 'does_not_fit';
  cdTake(st.hands[seat], [card]);
  st.hands[seat].push(joker);
  m.kind = ok.kind;
  m.cards = ok.cards;
  m.reps = ok.reps;
  if (st.taken === card) st.taken = -1;
  st.last = { seat: seat, kind: 'swap', card: card, meld: meld };
  st.moves++;
  return '';
}

function cdDiscard(st: CardState, seat: number, card: number): string {
  if (st.phase !== 'play' || st.turn !== seat) return 'not_your_turn';
  if (st.taken >= 0) return 'must_use_taken';
  var at = cdHas(st.hands[seat], card);
  if (at < 0) return 'not_in_hand';
  st.hands[seat].splice(at, 1);
  st.discard.push(card);
  st.last = { seat: seat, kind: 'discard', card: card, meld: -1 };
  st.moves++;
  if (!st.hands[seat].length) {
    cdEndRound(st, seat);
    return '';
  }
  cdNextTurn(st);
  return '';
}

// Konkan: keep one card to discard; every other card must form melds.
function cdDeclare(st: CardState, seat: number, card: number): string {
  if (st.variant !== 'kon') return 'not_allowed';
  if (st.phase !== 'play' || st.turn !== seat) return 'not_your_turn';
  var hand = st.hands[seat].slice();
  var at = cdHas(hand, card);
  if (at < 0) return 'not_in_hand';
  hand.splice(at, 1);
  var best = cdBest(hand, -1, true);
  var groups = cdPick(hand, best.melds);
  var used = 0;
  for (var g = 0; g < groups.length; g++) used += groups[g].length;
  if (used !== hand.length) return 'not_complete';
  for (var k = 0; k < groups.length; k++) {
    var ok = cdCheck(groups[k]);
    if (ok) st.melds.push({ owner: seat, kind: ok.kind, cards: ok.cards, reps: ok.reps });
  }
  st.hands[seat] = [];
  st.discard.push(card);
  st.last = { seat: seat, kind: 'declare', card: card, meld: -1 };
  st.moves++;
  cdEndRound(st, seat);
  return '';
}

function cdCheckOut(st: CardState, seat: number): void {
  if (!st.hands[seat].length && st.phase === 'play') cdEndRound(st, seat);
}

function cdNextTurn(st: CardState): void {
  st.turn = 1 - st.turn;
  st.turnNo++;
  st.phase = 'draw';
  st.taken = -1;
}

// winner -1 = the stock ran out: nobody scores.
function cdEndRound(st: CardState, winner: number): void {
  st.roundWinner = winner;
  st.reveal = [st.hands[0].slice(), st.hands[1].slice()];
  st.roundPts = [0, 0];
  st.roundDouble = false;
  if (winner >= 0) {
    var loser = 1 - winner;
    var pts = 0;
    if (st.variant === 'kon') pts = cdDeadwood(st.hands[loser]);
    else {
      pts = st.opened[loser] ? cdSum(st.hands[loser]) : 100;
      if (st.openedTurn[winner] === st.turnNo) {
        st.roundDouble = true;
        pts *= 2;
      }
    }
    st.roundPts[loser] = pts;
    st.scores[loser] += pts;
  }
  st.phase = 'round_over';
  var over = st.scores[0] >= CD_LIMIT || st.scores[1] >= CD_LIMIT;
  if (over) {
    var gw = st.scores[0] === st.scores[1] ? (winner >= 0 ? winner : 0) : st.scores[0] < st.scores[1] ? 0 : 1;
    st.wins[gw]++;
    if (st.wins[gw] >= st.need) {
      st.winner = gw;
      st.phase = 'match_over';
    } else st.phase = 'game_over';
  }
  st.moves++;
}

// After a round (or a game) ends: deal the next one.
function cdNextRound(st: CardState, rand: (n: number) => number): void {
  if (st.phase === 'game_over') {
    st.scores = [0, 0];
    st.gameNo++;
  } else if (st.phase !== 'round_over') return;
  cdDeal(st, rand);
}

// ---------------------------------------------------------------- computer player and timeouts

// One step for a player (the computer, or the server when the clock runs out). level 1..3.
function cdBotStep(st: CardState, seat: number, rand: (n: number) => number, level: number): void {
  if (st.turn !== seat) return;
  var hand = st.hands[seat];
  if (st.phase === 'draw') {
    var top = st.discard.length ? st.discard[st.discard.length - 1] : -1;
    var take = false;
    if (top >= 0 && level >= 2) {
      if (st.variant === 'kon') take = cdBestAfter(hand.concat([top]), top) < cdDeadwood(hand) - 2;
      else take = cdUsable(st, seat, top) && (st.opened[seat] || cdBest(hand, -1).pts < CD_OPEN);
    }
    if (!take || cdTakeDiscard(st, seat)) cdDraw(st, seat, rand);
    return;
  }
  if (st.phase !== 'play') return;
  if (st.variant === 'kon') {
    for (var i = 0; i < hand.length; i++) {
      var rest = hand.slice(0, i).concat(hand.slice(i + 1));
      if (cdDeadwood(rest) === 0 && !cdDeclare(st, seat, hand[i])) return;
    }
    cdDiscard(st, seat, cdPickDiscard(hand, -1, level, rand));
    return;
  }
  // 51
  var must = st.taken >= 0 ? (cdIsJoker(st.taken) ? 52 : cdKey(st.taken)) : -1;
  if (!st.opened[seat]) {
    var b = cdBest(hand, must);
    if (b.pts >= CD_OPEN) cdOpen(st, seat, cdPick(hand, b.melds));
  }
  if (st.opened[seat] && st.phase === 'play') {
    var b2 = cdBest(st.hands[seat], must);
    if (b2.pts > 0) {
      var gs = cdPick(st.hands[seat], b2.melds);
      for (var g = 0; g < gs.length && st.phase === 'play'; g++) cdMeld(st, seat, gs[g]);
    }
    var again = true;
    var guard = 0;
    while (again && st.phase === 'play' && guard++ < 40) {
      again = false;
      var h = st.hands[seat];
      for (var c = 0; c < h.length && !again; c++) {
        for (var m = 0; m < st.melds.length && !again; m++) {
          if (cdIsJoker(h[c]) && level < 3) continue;
          if (!cdAdd(st, seat, m, [h[c]])) again = true;
          else if (level >= 2 && !cdSwap(st, seat, m, h[c])) again = true;
        }
      }
    }
  }
  if (st.phase !== 'play') return;
  if (st.taken >= 0) {
    // could not use it after all: it goes back on the pile
    var t = st.taken;
    st.taken = -1;
    cdDiscard(st, seat, t);
    return;
  }
  cdDiscard(st, seat, level >= 4 ? cbDiscard(st, seat) : cdPickDiscard(st.hands[seat], -1, level, rand));
}

// Least deadwood left after throwing one card other than keep.
function cdBestAfter(hand: number[], keep: number): number {
  var best = 1e9;
  for (var i = 0; i < hand.length; i++) {
    if (hand[i] === keep) continue;
    var d = cdDeadwood(hand.slice(0, i).concat(hand.slice(i + 1)));
    if (d < best) best = d;
  }
  return best;
}

// The card to throw: the one whose loss leaves the least deadwood; never a joker if avoidable.
function cdPickDiscard(hand: number[], avoid: number, level: number, rand: (n: number) => number): number {
  if (level <= 1) {
    var plain: number[] = [];
    for (var p = 0; p < hand.length; p++) if (!cdIsJoker(hand[p])) plain.push(hand[p]);
    if (!plain.length) return hand[0];
    var b = cdBest(hand, -1, true);
    var inMeld = cdPick(hand, b.melds);
    var flat: number[] = [];
    for (var q = 0; q < inMeld.length; q++) flat = flat.concat(inMeld[q]);
    var loose: number[] = [];
    for (var r = 0; r < plain.length; r++) if (cdHas(flat, plain[r]) < 0) loose.push(plain[r]);
    var from = loose.length ? loose : plain;
    return from[rand(from.length)];
  }
  var bestCard = hand[0];
  var bestScore = 1e9;
  for (var i = 0; i < hand.length; i++) {
    if (cdIsJoker(hand[i]) || hand[i] === avoid) continue;
    var rest = hand.slice(0, i).concat(hand.slice(i + 1));
    var score = cdDeadwood(rest) * 10 - cdHandValue(hand[i]);
    if (score < bestScore) {
      bestScore = score;
      bestCard = hand[i];
    }
  }
  return bestCard;
}

// ---------------------------------------------------------------- view

function cdView(st: CardState, seat: number): { [k: string]: any } {
  var o = 1 - seat;
  var melds: { [k: string]: any }[] = [];
  for (var i = 0; i < st.melds.length; i++) melds.push({ mine: st.melds[i].owner === seat, kind: st.melds[i].kind, cards: st.melds[i].cards, reps: st.melds[i].reps });
  var ended = st.phase === 'round_over' || st.phase === 'game_over' || st.phase === 'match_over';
  return {
    seat: seat,
    variant: st.variant,
    hand: st.hands[seat],
    oppCount: st.hands[o].length,
    oppHand: ended ? st.reveal[o] : [],
    stock: st.stock.length,
    discard: st.discard.slice(-6),
    discardCount: st.discard.length,
    melds: melds,
    opened: [st.opened[seat], st.opened[o]],
    turn: st.turn,
    phase: st.phase,
    taken: st.turn === seat ? st.taken : -1,
    scores: [st.scores[seat], st.scores[o]],
    wins: [st.wins[seat], st.wins[o]],
    need: st.need,
    gameNo: st.gameNo,
    roundNo: st.roundNo,
    limit: CD_LIMIT,
    openMin: CD_OPEN,
    roundWinner: st.roundWinner,
    roundPts: [st.roundPts[seat], st.roundPts[o]],
    roundDouble: st.roundDouble,
    winner: st.winner,
    last: st.last,
    moveNo: st.moves,
  };
}
