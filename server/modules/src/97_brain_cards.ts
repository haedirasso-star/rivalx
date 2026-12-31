// The strong player's discard in 51, for free games only (see botLevel). It weighs what
// a careful person sees: the cards that nearly make a meld, the copies already seen on the table and
// in the pile, and what would help the rival. It never looks at the rival's hand or the stock.

function cbSeen(st: CardState, seat: number): number[] {
  var n: number[] = [];
  for (var i = 0; i < 53; i++) n.push(0);
  var add = function (id: number) {
    n[cdIsJoker(id) ? 52 : cdKey(id)]++;
  };
  st.hands[seat].forEach(add);
  st.discard.forEach(add);
  for (var m = 0; m < st.melds.length; m++) st.melds[m].cards.forEach(add);
  return n;
}

// How likely the loose cards are to become melds: for each pair one card short, the copies unseen.
function cbHope(hand: number[], seen: number[]): number {
  var has: boolean[] = [];
  for (var i = 0; i < hand.length; i++) if (!cdIsJoker(hand[i])) has[cdKey(hand[i])] = true;
  var left = function (k: number): number {
    return Math.max(0, 2 - seen[k]);
  };
  var hope = 0;
  for (var k = 0; k < 52; k++) {
    if (!has[k]) continue;
    var suit = Math.floor(k / 13), r = k % 13;
    for (var s2 = suit + 1; s2 < 4; s2++) {
      if (!has[s2 * 13 + r]) continue;
      for (var s3 = 0; s3 < 4; s3++) if (s3 !== suit && s3 !== s2) hope += left(s3 * 13 + r);
    }
    var base = suit * 13;
    var b = base + ((r + 1) % 13), c = base + ((r + 2) % 13);
    if (has[b]) {
      if (r <= 11) hope += (r > 0 ? left(k - 1) : 0) + (r <= 10 ? left(c) : r === 11 ? left(base) : 0);
    } else if (r <= 11 && has[c] && r + 2 <= 13) hope += left(b);
  }
  return hope;
}

function cbDiscard(st: CardState, seat: number): number {
  var hand = st.hands[seat], seen = cbSeen(st, seat), best = -1, bestS = 1e9;
  var rival = 1 - seat, late = st.hands[rival].length <= 5 || st.stock.length < 25;
  for (var i = 0; i < hand.length; i++) {
    var c = hand[i];
    if (cdIsJoker(c)) continue;
    var rest = hand.slice(0, i).concat(hand.slice(i + 1));
    var s = cdDeadwood(rest) - cdHandValue(c) * (late ? 0.5 : 0.1) - cbHope(rest, seen) * CB.HOPE;
    if (st.opened[rival]) {
      // a card that fits a meld on the table is a present
      for (var m = 0; m < st.melds.length; m++) if (cdCheck(st.melds[m].cards.concat([c]))) {
        s += CB.GIFT;
        break;
      }
    }
    if (s < bestS) {
      bestS = s;
      best = c;
    }
  }
  return best >= 0 ? best : hand[0];
}
var CB = { HOPE: 1.6, GIFT: 6 };
