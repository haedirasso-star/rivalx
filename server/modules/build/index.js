"use strict";
// RivalX server configuration.
// Every value here is read by the server only; clients never decide coins or results.
var RX = {
    SYSTEM_USER: '00000000-0000-0000-0000-000000000000',
    // Economy
    CURRENCY: 'coins',
    WELCOME_COINS: 0, // coins come only from the treasury (no free coins)
    DAILY_COINS: 0,
    RAKE_PERCENT: 5, // the platform's commission on every pot; it goes to the owner's profits wallet
    ALLOWED_STAKES: [0, 50, 100, 250, 500, 1000], // suggested amounts shown as buttons
    STAKE_MIN: 1, // a player may enter any whole amount in this range
    STAKE_MAX: 10000000, // dinars; the player types any amount
    NEAR_STAKE_PERCENT: 25, // the server pairs stakes this close (and at least 5 UT apart)
    // Ludo realtime match
    LUDO_TICK_RATE: 5,
    LUDO_JOIN_TIMEOUT_MS: 30000,
    LUDO_TURN_MS: 15000,
    LUDO_DISCONNECT_GRACE_MS: 30000,
    LUDO_MAX_TIMEOUTS: 3,
    // External games (played outside RivalX, judged by evidence)
    REPORT_WINDOW_MS: 2 * 60 * 60 * 1000, // players have 2h after accepting to report
    VOID_AFTER_MS: 24 * 60 * 60 * 1000, // no reports at all for 24h after the window: refund both
    // Trust score
    TRUST_START: 100,
    TRUST_FALSE_REPORT_PENALTY: 15,
    TRUST_MIN_FOR_CHALLENGES: 40,
    // Ratings
    RATING_START: 1000,
    // Treasury: coins enter the platform only through the server (welcome, daily, admin gifts and awards).
    // Nobody can buy coins. Treasurers are the user IDs in the RIVALX_TREASURERS runtime variable.
    TREASURY_MAX_PER_GRANT: 100000,
    TREASURY_DAILY_CAP: 1000000, // per treasurer per UTC day
    NOTIFY_COINS_RECEIVED: 100, // notification code the app shows as "you received coins"
};
// Games RivalX supports and how each one is judged.
//  level 1 = built inside RivalX, server-authoritative
//  level 2 = official API (none connected yet)
//  level 3 = played outside, judged by both players' reports + evidence + referee
var RX_GAMES = {
    // ludo: the realtime engine stays on the server but is not offered in the app.
    ludo: { name: 'Ludo', level: 1, mode: 'realtime', players: 2 },
    domino: { name: 'Domino', level: 1, mode: 'realtime', players: 2 },
    tawla: { name: 'Tawla', level: 1, mode: 'realtime', players: 2 },
    pubgm: { name: 'PUBG Mobile', level: 3, mode: 'challenge', players: 2 },
    cs2: { name: 'Counter-Strike 2', level: 3, mode: 'challenge', players: 2 },
    efootball: { name: 'eFootball', level: 3, mode: 'challenge', players: 2 },
    cards51: { name: 'Cards 51', level: 3, mode: 'challenge', players: 2 },
};
// Realtime match op codes (the Flutter app uses the same numbers).
var OP = {
    STATE: 1,
    ROLL: 2,
    MOVE: 3,
    GAME_OVER: 4,
    ERROR: 5,
    ABORTED: 6,
};
// Small helpers shared by every module.
// gRPC status codes used for errors returned to the app.
var ERR = {
    INVALID: 3,
    NOT_FOUND: 5,
    ALREADY_EXISTS: 6,
    PERMISSION: 7,
    FAILED_PRECONDITION: 9,
    ABORTED: 10,
    INTERNAL: 13,
    UNAUTHENTICATED: 16,
};
function rxError(code, message) {
    return { message: message, code: code };
}
function rxParse(payload) {
    if (!payload || payload === '')
        return {};
    try {
        var v = JSON.parse(payload);
        if (v === null || typeof v !== 'object')
            throw new Error('not an object');
        return v;
    }
    catch (e) {
        throw rxError(ERR.INVALID, 'invalid JSON payload');
    }
}
function rxRequireUser(ctx) {
    if (!ctx.userId)
        throw rxError(ERR.UNAUTHENTICATED, 'sign in required');
    return ctx.userId;
}
function rxIndexOf(list, value) {
    for (var i = 0; i < list.length; i++)
        if (list[i] === value)
            return i;
    return -1;
}
// Roles. Each role lists user IDs or emails (an email counts once that account has verified it).
// Lists come from runtime variables (bootstrap) plus the roles the owner sets in the dashboard.
//   owner        everything, including minting UT and changing roles and content
//   treasurer    send UT from the reserve (gifts, awards, corrections)
//   referee      judge disputes, ban players, see matches
//   distributor  streamers / tournament hosts: give UT from their own balance to players
//   content      edit games, images and banners
var ROLE_ENV = {
    owner: 'RIVALX_OWNERS',
    treasurer: 'RIVALX_TREASURERS',
    referee: 'RIVALX_ADMINS',
    distributor: 'RIVALX_DISTRIBUTORS',
    content: 'RIVALX_CONTENT',
};
var ROLE_NAMES = ['owner', 'treasurer', 'referee', 'distributor', 'content'];
function rxRoleLists(ctx, nk) {
    var out = {};
    var stored = {};
    try {
        var objs = nk.storageRead([{ collection: 'admin', key: 'roles', userId: RX.SYSTEM_USER }]);
        if (objs.length > 0)
            stored = objs[0].value;
    }
    catch (e) { }
    for (var i = 0; i < ROLE_NAMES.length; i++) {
        var role = ROLE_NAMES[i];
        var list = [];
        var raw = ((ctx.env && ctx.env[ROLE_ENV[role]]) || '').split(',');
        for (var j = 0; j < raw.length; j++) {
            var e = raw[j].replace(/\s/g, '').toLowerCase();
            if (e)
                list.push(e);
        }
        var st = stored[role] || [];
        for (var k = 0; k < st.length; k++) {
            var v = String(st[k]).replace(/\s/g, '').toLowerCase();
            if (v && rxIndexOf(list, v) === -1)
                list.push(v);
        }
        out[role] = list;
    }
    return out;
}
function rxRolesOf(ctx, nk, userId) {
    // Dashboard staff accounts carry their own roles; players get none from the dashboard.
    var staffRoles = stRolesOfUser(nk, userId);
    if (staffRoles !== null)
        return staffRoles;
    var lists = rxRoleLists(ctx, nk);
    var email = null;
    var mine = [];
    for (var i = 0; i < ROLE_NAMES.length; i++) {
        var role = ROLE_NAMES[i];
        var list = lists[role];
        for (var j = 0; j < list.length; j++) {
            var entry = list[j];
            var match = entry === userId;
            if (!match && entry.indexOf('@') > 0) {
                if (email === null) {
                    try {
                        email = String(nk.accountGetId(userId).email || '').toLowerCase();
                    }
                    catch (e) {
                        email = '';
                    }
                }
                match = !!email && entry === email && axIsVerified(nk, userId);
            }
            if (match) {
                mine.push(role);
                break;
            }
        }
    }
    return mine;
}
function rxHasRole(ctx, nk, userId, role) {
    var mine = rxRolesOf(ctx, nk, userId);
    return rxIndexOf(mine, 'owner') !== -1 || rxIndexOf(mine, role) !== -1;
}
function rxIsAdmin(ctx, nk, userId) {
    return rxHasRole(ctx, nk, userId, 'referee');
}
function rxIsTreasurer(ctx, nk, userId) {
    return rxHasRole(ctx, nk, userId, 'treasurer');
}
function rxRequireRole(ctx, nk, role) {
    var userId = rxRequireUser(ctx);
    if (!rxHasRole(ctx, nk, userId, role))
        throw rxError(ERR.PERMISSION, role + 's only');
    return userId;
}
// Cryptographically random integer in [min, max], built from the server's UUIDv4 generator
// (crypto/rand under the hood). Rejection sampling keeps every value equally likely.
function rxRandomInt(nk, min, max) {
    var range = max - min + 1;
    var limit = 256 - (256 % range);
    for (;;) {
        var hex = nk.uuidv4().replace(/-/g, '');
        for (var i = 0; i < hex.length - 1; i += 2) {
            if (i === 12 || i === 16)
                continue; // skip the UUID version/variant bytes
            var b = parseInt(hex.substr(i, 2), 16);
            if (b < limit)
                return min + (b % range);
        }
    }
}
function rxUsername(nk, userId) {
    try {
        var users = nk.usersGetId([userId]);
        if (users.length > 0)
            return users[0].username;
    }
    catch (e) { }
    return 'player';
}
// Elo rating maths. Pure functions, no server calls, so they are unit-tested directly.
function eloExpected(ratingA, ratingB) {
    return 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
}
// New players move faster so they reach their true level quickly.
function eloK(gamesPlayed) {
    return gamesPlayed < 30 ? 40 : 20;
}
// Returns the new ratings for a single game. scoreA: 1 win, 0 loss, 0.5 draw.
function eloUpdate(ratingA, gamesA, ratingB, gamesB, scoreA) {
    var expA = eloExpected(ratingA, ratingB);
    var expB = 1 - expA;
    var newA = Math.round(ratingA + eloK(gamesA) * (scoreA - expA));
    var newB = Math.round(ratingB + eloK(gamesB) * (1 - scoreA - expB));
    return { a: Math.max(100, newA), b: Math.max(100, newB) };
}
// Tier names shown in the app.
function eloTier(rating) {
    if (rating >= 2000)
        return 'legend';
    if (rating >= 1700)
        return 'diamond';
    if (rating >= 1450)
        return 'platinum';
    if (rating >= 1250)
        return 'gold';
    if (rating >= 1100)
        return 'silver';
    return 'bronze';
}
// Ludo rules engine. Pure functions: the dice value is passed in, so the same rules
// run in tests and in the live match. The app never runs these rules; it only draws the state.
//
// Token progress for each token:
//   -1        in the yard (needs a 6 to come out)
//    0..50    on the shared 52-square track, counted from the owner's start square
//   51..55    in the owner's home column
//   56        finished (must be reached with an exact roll)
//
// Colours: 0 red, 1 green, 2 yellow, 3 blue. Their start squares on the shared track
// are 0, 13, 26 and 39. Start squares and star squares are safe: no capture there.
var LUDO_TRACK = 52;
var LUDO_LAST_TRACK = 50;
var LUDO_HOME = 56;
var LUDO_SAFE = [0, 8, 13, 21, 26, 34, 39, 47];
function ludoNew(seats) {
    var colors = seats === 2 ? [0, 2] : seats === 3 ? [0, 1, 2] : [0, 1, 2, 3];
    var tokens = [];
    for (var s = 0; s < seats; s++)
        tokens.push([-1, -1, -1, -1]);
    return { colors: colors, tokens: tokens, turn: 0, phase: 'roll', dice: 0, sixes: 0, winner: -1, lastEvent: 'start' };
}
// Square on the shared track, or -1 when the token is in the yard, home column or finished.
function ludoAbs(color, progress) {
    if (progress < 0 || progress > LUDO_LAST_TRACK)
        return -1;
    return (color * 13 + progress) % LUDO_TRACK;
}
function ludoTarget(progress, dice) {
    if (progress === -1)
        return dice === 6 ? 0 : -2;
    if (progress >= LUDO_HOME)
        return -2;
    var t = progress + dice;
    return t > LUDO_HOME ? -2 : t;
}
function ludoLegalMoves(state, seat, dice) {
    var out = [];
    var toks = state.tokens[seat];
    for (var i = 0; i < 4; i++)
        if (ludoTarget(toks[i], dice) !== -2)
            out.push(i);
    return out;
}
function ludoNextSeat(state) {
    return (state.turn + 1) % state.tokens.length;
}
function ludoPassTurn(state, event) {
    state.turn = ludoNextSeat(state);
    state.phase = 'roll';
    state.sixes = 0;
    state.lastEvent = event;
}
// Apply a dice roll for the seat whose turn it is.
function ludoApplyRoll(state, dice) {
    if (state.phase !== 'roll')
        throw new Error('not roll phase');
    if (dice < 1 || dice > 6)
        throw new Error('bad dice');
    state.dice = dice;
    if (dice === 6) {
        state.sixes++;
        if (state.sixes >= 3) {
            ludoPassTurn(state, 'three_sixes');
            return;
        }
    }
    if (ludoLegalMoves(state, state.turn, dice).length === 0) {
        ludoPassTurn(state, 'no_moves');
        return;
    }
    state.phase = 'move';
    state.lastEvent = 'rolled';
}
// Move one token of the current seat by the rolled dice value.
function ludoApplyMove(state, token) {
    if (state.phase !== 'move')
        throw new Error('not move phase');
    var seat = state.turn;
    var from = state.tokens[seat][token];
    var to = ludoTarget(from, state.dice);
    if (to === -2)
        throw new Error('illegal move');
    state.tokens[seat][token] = to;
    var captured = false;
    var square = ludoAbs(state.colors[seat], to);
    if (square >= 0 && rxIndexOf(LUDO_SAFE, square) === -1) {
        for (var s = 0; s < state.tokens.length; s++) {
            if (s === seat)
                continue;
            for (var t = 0; t < 4; t++) {
                if (ludoAbs(state.colors[s], state.tokens[s][t]) === square) {
                    state.tokens[s][t] = -1;
                    captured = true;
                }
            }
        }
    }
    var finished = to === LUDO_HOME;
    var all = true;
    for (var k = 0; k < 4; k++)
        if (state.tokens[seat][k] !== LUDO_HOME)
            all = false;
    if (all) {
        state.winner = seat;
        state.phase = 'over';
        state.lastEvent = 'won';
        return;
    }
    // A six, a capture or bringing a token home earns another roll.
    if (state.dice === 6 || captured || finished) {
        state.phase = 'roll';
        state.lastEvent = captured ? 'captured' : finished ? 'home' : 'bonus';
        if (state.dice !== 6)
            state.sixes = 0;
        return;
    }
    ludoPassTurn(state, 'moved');
}
// Used when a player's turn timer runs out: the server plays for them.
// Preference: capture, then reach home, then leave the yard, then the most advanced token.
function ludoAutoMove(state) {
    var seat = state.turn;
    var moves = ludoLegalMoves(state, seat, state.dice);
    var best = moves[0];
    var bestScore = -1;
    for (var i = 0; i < moves.length; i++) {
        var m = moves[i];
        var from = state.tokens[seat][m];
        var to = ludoTarget(from, state.dice);
        var score = from;
        if (to === LUDO_HOME)
            score += 1000;
        if (from === -1)
            score += 500;
        var sq = ludoAbs(state.colors[seat], to);
        if (sq >= 0 && rxIndexOf(LUDO_SAFE, sq) === -1) {
            for (var s = 0; s < state.tokens.length; s++) {
                if (s === seat)
                    continue;
                for (var t = 0; t < 4; t++)
                    if (ludoAbs(state.colors[s], state.tokens[s][t]) === sq)
                        score += 2000;
            }
        }
        if (score > bestScore) {
            bestScore = score;
            best = m;
        }
    }
    return best;
}
// Dominoes (double-six, draw game, 2 players). Pure rules: no Nakama calls, so the same
// logic is unit-tested and mirrored by the app's local game (app/lib/domino/engine.dart).
//
// Round: 7 tiles each, 14 in the boneyard. The holder of the highest double starts
// (highest tile if nobody has a double). A tile is played on either open end. A player
// with no move draws from the boneyard until they can play; with the boneyard empty
// they pass. The round ends when a hand is empty (that player scores the pips left in
// the other hand) or the game is blocked (lower hand wins and scores the other's pips).
// A game is won by reaching the target (1 = a single round, or 101 points). A match is one
// game, or the best of three games (first to win two: 2-0 or 2-1).
function domAllTiles() {
    var out = [];
    for (var a = 0; a <= 6; a++)
        for (var b = a; b <= 6; b++)
            out.push([a, b]);
    return out;
}
function domPips(hand) {
    var s = 0;
    for (var i = 0; i < hand.length; i++)
        s += hand[i][0] + hand[i][1];
    return s;
}
function domSame(t, a, b) {
    return (t[0] === a && t[1] === b) || (t[0] === b && t[1] === a);
}
function domNew(rand, target, need) {
    var st = {
        hands: [[], []],
        boneyard: [],
        first: null,
        armL: [],
        armR: [],
        turn: 0,
        starter: 0,
        passes: 0,
        scores: [0, 0],
        target: target > 0 ? target : 1,
        round: 0,
        phase: 'play',
        roundWinner: -1,
        roundPoints: 0,
        blocked: false,
        winner: -1,
        wins: [0, 0],
        need: need && need > 1 ? need : 1,
        gameNo: 1,
        gameEnded: false,
        last: null,
        moves: 0,
    };
    domDeal(st, rand, -1);
    return st;
}
// Shuffle and deal a fresh round. `starter` -1 = by highest double.
function domDeal(st, rand, starter) {
    var tiles = domAllTiles();
    for (var i = tiles.length - 1; i > 0; i--) {
        var j = rand(i + 1);
        var t = tiles[i];
        tiles[i] = tiles[j];
        tiles[j] = t;
    }
    st.hands = [tiles.slice(0, 7), tiles.slice(7, 14)];
    st.boneyard = tiles.slice(14);
    st.first = null;
    st.armL = [];
    st.armR = [];
    st.passes = 0;
    st.phase = 'play';
    st.roundWinner = -1;
    st.roundPoints = 0;
    st.blocked = false;
    st.last = null;
    st.round++;
    if (starter < 0) {
        var best = -1;
        var bestScore = -1;
        for (var s = 0; s < 2; s++) {
            for (var k = 0; k < 7; k++) {
                var h = st.hands[s][k];
                var score = h[0] === h[1] ? 100 + h[0] : h[0] + h[1];
                if (score > bestScore) {
                    bestScore = score;
                    best = s;
                }
            }
        }
        starter = best;
    }
    st.starter = starter;
    st.turn = starter;
}
function domEnds(st) {
    if (!st.first)
        return [-1, -1];
    var l = st.armL.length ? st.armL[st.armL.length - 1][1] : st.first[0];
    var r = st.armR.length ? st.armR[st.armR.length - 1][1] : st.first[1];
    return [l, r];
}
function domLegal(st, seat) {
    var out = [];
    if (st.phase !== 'play' || st.turn !== seat)
        return out;
    var hand = st.hands[seat];
    if (!st.first) {
        for (var i = 0; i < hand.length; i++)
            out.push({ a: hand[i][0], b: hand[i][1], side: 'C' });
        return out;
    }
    var e = domEnds(st);
    for (var k = 0; k < hand.length; k++) {
        var t = hand[k];
        if (t[0] === e[0] || t[1] === e[0])
            out.push({ a: t[0], b: t[1], side: 'L' });
        if (t[0] === e[1] || t[1] === e[1])
            out.push({ a: t[0], b: t[1], side: 'R' });
    }
    return out;
}
function domCanDraw(st, seat) {
    return st.phase === 'play' && st.turn === seat && st.boneyard.length > 0 && domLegal(st, seat).length === 0;
}
function domCanPass(st, seat) {
    return st.phase === 'play' && st.turn === seat && st.boneyard.length === 0 && domLegal(st, seat).length === 0;
}
// Returns an error code or '' when the move was made.
function domPlay(st, seat, a, b, side) {
    if (st.phase !== 'play')
        return 'round_over';
    if (st.turn !== seat)
        return 'not_your_turn';
    var hand = st.hands[seat];
    var idx = -1;
    for (var i = 0; i < hand.length; i++)
        if (domSame(hand[i], a, b))
            idx = i;
    if (idx === -1)
        return 'not_in_hand';
    var t = hand[idx];
    if (!st.first) {
        st.first = [t[0], t[1]];
        side = 'C';
    }
    else {
        var e = domEnds(st);
        if (side !== 'L' && side !== 'R')
            return 'bad_side';
        var end = side === 'L' ? e[0] : e[1];
        if (t[0] !== end && t[1] !== end)
            return 'does_not_fit';
        var outer = t[0] === end ? t[1] : t[0];
        (side === 'L' ? st.armL : st.armR).push([end, outer]);
    }
    hand.splice(idx, 1);
    st.passes = 0;
    st.moves++;
    st.last = { seat: seat, kind: 'play', a: t[0], b: t[1], side: side };
    if (hand.length === 0) {
        domEndRound(st, seat, false);
        return '';
    }
    st.turn = 1 - seat;
    return '';
}
function domDraw(st, seat) {
    if (!domCanDraw(st, seat))
        return 'cannot_draw';
    var t = st.boneyard.pop();
    st.hands[seat].push(t);
    st.moves++;
    st.last = { seat: seat, kind: 'draw', a: -1, b: -1, side: '' };
    return '';
}
function domPass(st, seat) {
    if (!domCanPass(st, seat))
        return 'cannot_pass';
    st.passes++;
    st.moves++;
    st.last = { seat: seat, kind: 'pass', a: -1, b: -1, side: '' };
    if (st.passes >= 2) {
        var p0 = domPips(st.hands[0]);
        var p1 = domPips(st.hands[1]);
        domEndRound(st, p0 === p1 ? -1 : p0 < p1 ? 0 : 1, true);
        return '';
    }
    st.turn = 1 - seat;
    return '';
}
function domEndRound(st, winner, blocked) {
    st.phase = 'round_over';
    st.blocked = blocked;
    st.roundWinner = winner;
    st.roundPoints = winner < 0 ? 0 : domPips(st.hands[1 - winner]);
    if (winner >= 0)
        st.scores[winner] += Math.max(1, st.roundPoints);
    if (winner >= 0 && st.scores[winner] >= st.target) {
        st.wins[winner]++;
        st.gameEnded = true;
        if (st.wins[winner] >= st.need) {
            st.phase = 'game_over';
            st.winner = winner;
        }
    }
}
// After a round: deal the next one (the round winner starts; on a tie the same starter).
function domNextRound(st, rand) {
    if (st.phase !== 'round_over')
        return;
    if (st.gameEnded) {
        // a new game of the match: scores start again from zero
        st.scores = [0, 0];
        st.gameNo++;
        st.gameEnded = false;
    }
    domDeal(st, rand, st.roundWinner >= 0 ? st.roundWinner : st.starter);
}
// The move a timed-out player makes: the heaviest playable tile, else draw, else pass.
function domAutoStep(st, seat) {
    var legal = domLegal(st, seat);
    if (legal.length) {
        var best = legal[0];
        for (var i = 1; i < legal.length; i++)
            if (legal[i].a + legal[i].b > best.a + best.b)
                best = legal[i];
        return domPlay(st, seat, best.a, best.b, best.side);
    }
    if (domCanDraw(st, seat))
        return domDraw(st, seat);
    return domPass(st, seat);
}
// What one player may see: their own hand, only the size of the other hand.
function domView(st, seat) {
    return {
        seat: seat,
        hand: st.hands[seat],
        otherCount: st.hands[1 - seat].length,
        boneyard: st.boneyard.length,
        first: st.first,
        armL: st.armL,
        armR: st.armR,
        ends: domEnds(st),
        turn: st.turn,
        scores: st.scores,
        target: st.target,
        round: st.round,
        phase: st.phase,
        roundWinner: st.roundWinner,
        roundPoints: st.roundPoints,
        blocked: st.blocked,
        winner: st.winner,
        wins: st.wins,
        need: st.need,
        gameNo: st.gameNo,
        gameEnded: st.gameEnded,
        last: st.last,
        moveNo: st.moves, // clients act once per state
        legal: domLegal(st, seat),
        canDraw: domCanDraw(st, seat),
        canPass: domCanPass(st, seat),
        // at the end of a round both hands are shown for the pip count
        otherHand: st.phase === 'play' ? null : st.hands[1 - seat],
    };
}
// Tawla (backgammon), 2 players, no doubling cube. Pure rules shared in spirit with the app
// (app/lib/tawla/engine.dart). Points are counted from the mover's side: 24 -> 1, home 1-6,
// 25 = the bar, 0 = borne off. The board is stored once, absolute from seat 0:
// board[i] > 0 = seat 0 checkers on point i, < 0 = seat 1 checkers (seat 1 sees i as 25 - i).
//
// A turn: roll two dice (a double gives four moves). The player must use as many dice as
// possible, and if only one die can be used, the larger one. Checkers on the bar enter first.
// A single opposing checker (a blot) is hit to the bar. Once all 15 are home they bear off.
// A win counts 1, a "mars" (the loser bore off none) 2, a double mars (also a loser checker
// on the bar or in the winner's home) 3. The match ends at the target (1 = one game, 2 = best
// of three where a mars ends it at once).
function twAbs(p, r) {
    return p === 0 ? r : 25 - r;
}
function twOwn(st, p, r) {
    var v = st.board[twAbs(p, r)];
    return p === 0 ? Math.max(v, 0) : Math.max(-v, 0);
}
function twOpp(st, p, r) {
    var v = st.board[twAbs(p, r)];
    return p === 0 ? Math.max(-v, 0) : Math.max(v, 0);
}
function twNewBoard() {
    var b = [];
    for (var i = 0; i < 26; i++)
        b.push(0);
    // seat 0: 24:2 13:5 8:3 6:5 ; seat 1 mirrored
    b[24] = 2;
    b[13] = 5;
    b[8] = 3;
    b[6] = 5;
    b[1] = -2;
    b[12] = -5;
    b[17] = -3;
    b[19] = -5;
    return b;
}
function twNew(rand, target) {
    var st = {
        board: twNewBoard(),
        bar: [0, 0],
        off: [0, 0],
        turn: rand(2),
        phase: 'roll',
        dice: [],
        rolled: [],
        scores: [0, 0],
        target: target > 0 ? target : 1,
        gameNo: 1,
        roundWinner: -1,
        roundPoints: 0,
        winner: -1,
        last: null,
        moves: 0,
        turnMoves: [],
        turnStart: null,
    };
    return st;
}
function twClone(st) {
    return {
        board: st.board.slice(),
        bar: st.bar.slice(),
        off: st.off.slice(),
        turn: st.turn,
        phase: st.phase,
        dice: st.dice.slice(),
        rolled: st.rolled.slice(),
        scores: st.scores.slice(),
        target: st.target,
        gameNo: st.gameNo,
        roundWinner: st.roundWinner,
        roundPoints: st.roundPoints,
        winner: st.winner,
        last: st.last,
        moves: st.moves,
        turnMoves: st.turnMoves.slice(),
        turnStart: st.turnStart,
    };
}
function twAllHome(st, p) {
    if (st.bar[p] > 0)
        return false;
    for (var r = 7; r <= 24; r++)
        if (twOwn(st, p, r) > 0)
            return false;
    return true;
}
// Moves with one die, ignoring the "use all dice" rule.
function twSteps(st, p, d) {
    var out = [];
    if (st.bar[p] > 0) {
        var e = 25 - d;
        if (twOpp(st, p, e) < 2)
            out.push({ from: 25, to: e, die: d });
        return out;
    }
    var home = twAllHome(st, p);
    for (var r = 24; r >= 1; r--) {
        if (twOwn(st, p, r) === 0)
            continue;
        var t = r - d;
        if (t >= 1) {
            if (twOpp(st, p, t) < 2)
                out.push({ from: r, to: t, die: d });
        }
        else if (home) {
            var higher = false;
            for (var h = r + 1; h <= 6; h++)
                if (twOwn(st, p, h) > 0)
                    higher = true;
            if (t === 0 || !higher)
                out.push({ from: r, to: 0, die: d });
        }
    }
    return out;
}
// Applies one move (no checks). Returns true when it hit a blot.
function twApply(st, p, m) {
    var sign = p === 0 ? 1 : -1;
    if (m.from === 25)
        st.bar[p]--;
    else
        st.board[twAbs(p, m.from)] -= sign;
    var hit = false;
    if (m.to <= 0) {
        st.off[p]++;
    }
    else {
        var a = twAbs(p, m.to);
        if (twOpp(st, p, m.to) === 1) {
            st.board[a] = 0;
            st.bar[1 - p]++;
            hit = true;
        }
        st.board[a] += sign;
    }
    var i = rxIndexOf(st.dice, m.die);
    if (i !== -1)
        st.dice.splice(i, 1);
    return hit;
}
function twKey(st) {
    return st.board.join(',') + '|' + st.bar.join(',') + '|' + st.off.join(',') + '|' + st.dice.slice().sort().join('');
}
// Most dice that can still be used from here.
function twDepth(st, p, memo) {
    if (st.dice.length === 0 || st.off[p] === 15)
        return 0;
    var k = twKey(st);
    if (memo[k] !== undefined)
        return memo[k];
    var best = 0;
    var tried = [];
    for (var i = 0; i < st.dice.length; i++) {
        var d = st.dice[i];
        if (rxIndexOf(tried, d) !== -1)
            continue;
        tried.push(d);
        var steps = twSteps(st, p, d);
        for (var j = 0; j < steps.length; j++) {
            var n = twClone(st);
            twApply(n, p, steps[j]);
            var v = 1 + twDepth(n, p, memo);
            if (v > best)
                best = v;
            if (best === st.dice.length)
                break;
        }
        if (best === st.dice.length)
            break;
    }
    memo[k] = best;
    return best;
}
// The moves the player may make now (each keeps the most dice playable).
function twLegal(st, p) {
    if (st.phase !== 'move' || st.turn !== p || st.dice.length === 0)
        return [];
    var memo = {};
    var cands = [];
    var best = 0;
    var tried = [];
    for (var i = 0; i < st.dice.length; i++) {
        var d = st.dice[i];
        if (rxIndexOf(tried, d) !== -1)
            continue;
        tried.push(d);
        var steps = twSteps(st, p, d);
        for (var j = 0; j < steps.length; j++) {
            var n = twClone(st);
            twApply(n, p, steps[j]);
            var depth = 1 + twDepth(n, p, memo);
            cands.push({ m: steps[j], depth: depth });
            if (depth > best)
                best = depth;
        }
    }
    var out = [];
    for (var c = 0; c < cands.length; c++)
        if (cands[c].depth === best)
            out.push(cands[c].m);
    // only one die can be used (two different dice): it must be the larger if possible
    if (best === 1 && st.dice.length === 2 && st.dice[0] !== st.dice[1]) {
        var big = Math.max(st.dice[0], st.dice[1]);
        var withBig = [];
        for (var b = 0; b < out.length; b++)
            if (out[b].die === big)
                withBig.push(out[b]);
        if (withBig.length)
            out = withBig;
    }
    return out;
}
function twRoll(st, p, rand) {
    if (st.phase !== 'roll')
        return 'not_roll_time';
    if (st.turn !== p)
        return 'not_your_turn';
    var a = rand(6) + 1;
    var b = rand(6) + 1;
    st.rolled = [a, b];
    st.dice = a === b ? [a, a, a, a] : [a, b];
    st.phase = 'move';
    st.turnMoves = [];
    st.turnStart = { board: st.board.slice(), bar: st.bar.slice(), off: st.off.slice(), dice: st.dice.slice() };
    st.moves++;
    st.last = { seat: p, kind: 'roll', from: 0, to: 0, hit: false, dice: [a, b] };
    if (twLegal(st, p).length === 0) {
        st.last = { seat: p, kind: 'blocked', from: 0, to: 0, hit: false, dice: [a, b] };
        twEndTurn(st);
    }
    return '';
}
function twMove(st, p, from, to) {
    if (st.phase !== 'move')
        return 'not_move_time';
    if (st.turn !== p)
        return 'not_your_turn';
    var legal = twLegal(st, p);
    var pick = null;
    for (var i = 0; i < legal.length; i++) {
        if (legal[i].from === from && legal[i].to === to) {
            // prefer the exact die when several fit (bearing off)
            if (!pick || legal[i].die < pick.die)
                pick = legal[i];
        }
    }
    if (!pick)
        return 'illegal_move';
    var hit = twApply(st, p, pick);
    st.turnMoves.push(pick);
    st.moves++;
    st.last = { seat: p, kind: 'move', from: from, to: to, hit: hit, dice: st.rolled };
    if (st.off[p] === 15) {
        twEndGame(st, p);
        return '';
    }
    // every die used (or no more moves): the player confirms with "done" or takes it back
    if (st.dice.length === 0 || twLegal(st, p).length === 0)
        st.phase = 'confirm';
    return '';
}
// Ends the turn after the last move.
function twDone(st, p) {
    if (st.turn !== p)
        return 'not_your_turn';
    if (st.phase !== 'confirm')
        return 'not_done_yet';
    st.moves++;
    twEndTurn(st);
    return '';
}
// Takes back every move of this turn (before "done").
function twUndo(st, p) {
    if (st.turn !== p)
        return 'not_your_turn';
    if ((st.phase !== 'move' && st.phase !== 'confirm') || !st.turnStart || !st.turnMoves.length)
        return 'nothing_to_undo';
    st.board = st.turnStart.board.slice();
    st.bar = st.turnStart.bar.slice();
    st.off = st.turnStart.off.slice();
    st.dice = st.turnStart.dice.slice();
    st.turnMoves = [];
    st.phase = 'move';
    st.moves++;
    st.last = { seat: p, kind: 'undo', from: 0, to: 0, hit: false, dice: st.rolled };
    return '';
}
function twEndTurn(st) {
    st.turn = 1 - st.turn;
    st.phase = 'roll';
    st.dice = [];
    st.turnMoves = [];
    st.turnStart = null;
}
function twEndGame(st, w) {
    var l = 1 - w;
    var pts = 1;
    if (st.off[l] === 0) {
        pts = 2;
        var inHome = st.bar[l] > 0;
        for (var r = 19; r <= 24; r++)
            if (twOwn(st, l, r) > 0)
                inHome = true; // loser's 19-24 = winner's home
        if (inHome)
            pts = 3;
    }
    st.roundWinner = w;
    st.roundPoints = pts;
    st.scores[w] += pts;
    st.dice = [];
    if (st.scores[w] >= st.target) {
        st.phase = 'game_over';
        st.winner = w;
    }
    else
        st.phase = 'round_over';
}
function twNextGame(st, rand) {
    if (st.phase !== 'round_over')
        return;
    st.board = twNewBoard();
    st.bar = [0, 0];
    st.off = [0, 0];
    st.turn = 1 - st.roundWinner; // the loser starts the next game
    st.phase = 'roll';
    st.dice = [];
    st.rolled = [];
    st.gameNo++;
    st.roundWinner = -1;
    st.roundPoints = 0;
    st.last = null;
    st.turnMoves = [];
}
function twPips(st, p) {
    var s = st.bar[p] * 25;
    for (var r = 1; r <= 24; r++)
        s += twOwn(st, p, r) * r;
    return s;
}
// Plays the rest of a turn automatically (timeout): roll if needed, then a sensible move
// each step (hit, make points, run home).
function twAutoStep(st, p, rand) {
    if (st.phase === 'roll')
        return twRoll(st, p, rand);
    if (st.phase === 'confirm')
        return twDone(st, p);
    var legal = twLegal(st, p);
    if (!legal.length) {
        twEndTurn(st);
        return '';
    }
    var best = legal[0];
    var bestScore = -1e9;
    for (var i = 0; i < legal.length; i++) {
        var m = legal[i];
        var score = 0;
        if (m.to === 0)
            score += 50;
        else {
            if (twOpp(st, p, m.to) === 1)
                score += 25;
            if (twOwn(st, p, m.to) === 1)
                score += 18; // makes a point
            if (twOwn(st, p, m.to) === 0)
                score -= 6; // leaves a blot
        }
        if (m.from === 25)
            score += 30;
        score += m.from * 0.6;
        if (score > bestScore) {
            bestScore = score;
            best = m;
        }
    }
    return twMove(st, p, best.from, best.to);
}
// What one player sees, turned to their side: their checkers move 24 -> 1.
function twView(st, seat) {
    var mine = [0];
    var theirs = [0];
    for (var r = 1; r <= 24; r++) {
        mine.push(twOwn(st, seat, r));
        theirs.push(twOpp(st, seat, r));
    }
    return {
        seat: seat,
        mine: mine,
        theirs: theirs, // the opponent's checkers, by MY point numbers
        bar: [st.bar[seat], st.bar[1 - seat]],
        off: [st.off[seat], st.off[1 - seat]],
        turn: st.turn,
        phase: st.phase,
        dice: st.dice,
        rolled: st.rolled,
        scores: st.scores,
        target: st.target,
        gameNo: st.gameNo,
        roundWinner: st.roundWinner,
        roundPoints: st.roundPoints,
        winner: st.winner,
        pips: [twPips(st, seat), twPips(st, 1 - seat)],
        last: st.last ? { seat: st.last.seat, kind: st.last.kind, from: st.last.seat === seat ? st.last.from : (st.last.from === 25 ? 25 : st.last.from <= 0 ? 0 : 25 - st.last.from), to: st.last.seat === seat ? st.last.to : (st.last.to <= 0 ? 0 : 25 - st.last.to), hit: st.last.hit, dice: st.last.dice } : null,
        legal: twLegal(st, seat),
        canUndo: st.turn === seat && (st.phase === 'move' || st.phase === 'confirm') && st.turnMoves.length > 0,
        moveNo: st.moves,
    };
}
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
function cdIsJoker(id) {
    return id >= 104;
}
function cdKey(id) {
    return id % 52;
}
function cdSuit(id) {
    return Math.floor((id % 52) / 13);
}
function cdRank(id) {
    return (id % 52) % 13 + 1;
}
// Points of a card standing for rank r (1..14) in a run, or in a set (inSet).
function cdRankValue(r, inSet) {
    if (r === 14)
        return 11;
    if (r === 1)
        return inSet ? 11 : 1;
    if (r >= 11)
        return 10;
    return r;
}
// Penalty value of a card left in hand.
function cdHandValue(id) {
    if (cdIsJoker(id))
        return 25;
    return cdRankValue(cdRank(id), true);
}
function cdShuffle(rand) {
    var deck = [];
    for (var i = 0; i < 108; i++)
        deck.push(i);
    for (var k = deck.length - 1; k > 0; k--) {
        var r = rand(k + 1);
        var t = deck[k];
        deck[k] = deck[r];
        deck[r] = t;
    }
    return deck;
}
function cdNew(rand, variant, need) {
    var st = {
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
function cdDeal(st, rand) {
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
function cdCheck(ids) {
    var nat = [];
    var jok = [];
    for (var i = 0; i < ids.length; i++)
        (cdIsJoker(ids[i]) ? jok : nat).push(ids[i]);
    if (ids.length < 3 || jok.length > 1 || nat.length < 2)
        return null;
    // a set
    var sameRank = true;
    var suits = {};
    var distinct = true;
    for (var a = 0; a < nat.length; a++) {
        if (cdRank(nat[a]) !== cdRank(nat[0]))
            sameRank = false;
        if (suits[cdSuit(nat[a])])
            distinct = false;
        suits[cdSuit(nat[a])] = true;
    }
    if (sameRank && distinct && ids.length <= 4) {
        var r0 = cdRank(nat[0]);
        var sorted = nat.slice().sort(function (x, y) { return cdSuit(x) - cdSuit(y); });
        var reps = [];
        for (var b = 0; b < sorted.length; b++)
            reps.push(cdSuit(sorted[b]) * 100 + r0);
        if (jok.length) {
            var miss = 0;
            while (suits[miss])
                miss++;
            sorted.push(jok[0]);
            reps.push(miss * 100 + r0);
        }
        return { kind: 'set', cards: sorted, reps: reps, pts: ids.length * cdRankValue(r0, true) };
    }
    // a run
    for (var c = 0; c < nat.length; c++)
        if (cdSuit(nat[c]) !== cdSuit(nat[0]))
            return null;
    var suit = cdSuit(nat[0]);
    var tries = [false, true]; // ace low, ace high
    for (var t = 0; t < 2; t++) {
        var rs = [];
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
        for (var e = 1; e < rs.length; e++)
            if (rs[e] === rs[e - 1])
                dup = true;
        if (dup)
            continue;
        var lo = rs[0];
        var hi = rs[rs.length - 1];
        var gaps = hi - lo + 1 - rs.length;
        if (gaps > jok.length)
            continue;
        var start = lo;
        if (gaps === 0 && jok.length === 1) {
            if (hi < 14)
                hi++;
            else if (lo > 1)
                start = --lo;
            else
                continue;
        }
        var cards = [];
        var rp = [];
        var pts = 0;
        var ni = 0;
        for (var p = start; p <= hi; p++) {
            if (ni < order.length && rs[ni] === p) {
                cards.push(order[ni]);
                ni++;
            }
            else
                cards.push(jok[0]);
            rp.push(suit * 100 + p);
            pts += cdRankValue(p, false);
        }
        if (cards.length !== ids.length)
            continue;
        return { kind: 'run', cards: cards, reps: rp, pts: pts };
    }
    return null;
}
// ---------------------------------------------------------------- solver
function cdCounts(hand) {
    var c = [];
    for (var i = 0; i < 52; i++)
        c.push(0);
    var j = 0;
    for (var k = 0; k < hand.length; k++) {
        if (cdIsJoker(hand[k]))
            j++;
        else
            c[cdKey(hand[k])]++;
    }
    return { c: c, j: j };
}
// Every meld pattern the hand could make.
function cdCands(c, jokers) {
    var out = [];
    var jl = jokers > 0 ? 1 : 0;
    for (var s = 0; s < 4; s++) {
        for (var st = 1; st <= 12; st++) {
            var keys = [];
            var miss = 0;
            var pts = 0;
            for (var en = st; en <= 14; en++) {
                if (st === 1 && en === 14)
                    break;
                var key = s * 13 + (en === 14 ? 0 : en - 1);
                if (c[key] > 0)
                    keys.push(key);
                else
                    miss++;
                if (miss > jl)
                    break;
                pts += cdRankValue(en, false);
                var len = en - st + 1;
                if (len >= 3 && keys.length >= 2 && keys.length + miss === len) {
                    var mn = 99;
                    for (var q = 0; q < keys.length; q++)
                        if (keys[q] < mn)
                            mn = keys[q];
                    var hv = miss * 25;
                    for (var q2 = 0; q2 < keys.length; q2++)
                        hv += cdRankValue(keys[q2] % 13 + 1, true);
                    out.push({ keys: keys.slice(), j: miss, pts: pts, hv: hv, min: mn });
                }
            }
        }
    }
    for (var r = 1; r <= 13; r++) {
        var av = [];
        for (var su = 0; su < 4; su++)
            if (c[su * 13 + r - 1] > 0)
                av.push(su * 13 + r - 1);
        var n = av.length;
        for (var mask = 1; mask < 1 << n; mask++) {
            var sub = [];
            for (var b = 0; b < n; b++)
                if (mask & (1 << b))
                    sub.push(av[b]);
            if (sub.length < 2)
                continue;
            var v = cdRankValue(r, true);
            if (sub.length >= 3)
                out.push({ keys: sub, j: 0, pts: sub.length * v, hv: sub.length * v, min: sub[0] });
            if (jl && sub.length <= 3)
                out.push({ keys: sub, j: 1, pts: (sub.length + 1) * v, hv: sub.length * v + 25, min: sub[0] });
        }
    }
    return out;
}
// The melds covering the most points (= least left in hand). mustKey: a card key (or 52 for a
// joker) that has to be in one of them; -1 for none. Returns pts -1 when that is impossible.
// byHand: weigh melds by the cards' value in hand (least deadwood) instead of meld points.
function cdBest(hand, mustKey, byHand) {
    var cc = cdCounts(hand);
    var cands = cdCands(cc.c, cc.j);
    var byMin = [];
    for (var i = 0; i < 52; i++)
        byMin.push([]);
    for (var k = 0; k < cands.length; k++)
        byMin[cands[k].min].push(cands[k]);
    var memo = {};
    var c = cc.c;
    function go(from, j, done) {
        var at = from;
        while (at < 52 && c[at] === 0)
            at++;
        if (at >= 52)
            return { pts: done || mustKey < 0 || (mustKey === 52 && j < cc.j) ? 0 : -1, melds: [] };
        var mk = c.join('') + '|' + j + '|' + (done ? 1 : 0) + '|' + at;
        if (memo[mk])
            return memo[mk];
        // this copy stays in hand
        c[at]--;
        var best = go(at, j, done);
        c[at]++;
        var list = byMin[at];
        for (var x = 0; x < list.length; x++) {
            var cd = list[x];
            if (cd.j > j)
                continue;
            var ok = true;
            for (var y = 0; y < cd.keys.length; y++)
                if (c[cd.keys[y]] <= 0)
                    ok = false;
            if (!ok)
                continue;
            var hit = done;
            for (var z = 0; z < cd.keys.length; z++) {
                c[cd.keys[z]]--;
                if (cd.keys[z] === mustKey)
                    hit = true;
            }
            var sub = go(at, j - cd.j, hit);
            for (var w = 0; w < cd.keys.length; w++)
                c[cd.keys[w]]++;
            var gain = byHand ? cd.hv : cd.pts;
            if (sub.pts >= 0 && sub.pts + gain > best.pts)
                best = { pts: sub.pts + gain, melds: [cd].concat(sub.melds) };
        }
        memo[mk] = best;
        return best;
    }
    return go(0, cc.j, false);
}
// Turns meld patterns into real card ids from the hand.
function cdPick(hand, melds) {
    var left = hand.slice();
    var out = [];
    for (var i = 0; i < melds.length; i++) {
        var g = [];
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
function cdSum(ids) {
    var s = 0;
    for (var i = 0; i < ids.length; i++)
        s += cdHandValue(ids[i]);
    return s;
}
// Value of the cards that do not fit in melds.
function cdDeadwood(hand) {
    return cdSum(hand) - cdBest(hand, -1, true).pts;
}
// ---------------------------------------------------------------- helpers
function cdHas(hand, id) {
    for (var i = 0; i < hand.length; i++)
        if (hand[i] === id)
            return i;
    return -1;
}
function cdTake(hand, ids) {
    var copy = hand.slice();
    for (var i = 0; i < ids.length; i++) {
        var at = cdHas(copy, ids[i]);
        if (at < 0)
            return false;
        copy.splice(at, 1);
    }
    hand.length = 0;
    for (var k = 0; k < copy.length; k++)
        hand.push(copy[k]);
    return true;
}
function cdUnique(ids) {
    for (var i = 0; i < ids.length; i++)
        for (var k = i + 1; k < ids.length; k++)
            if (ids[i] === ids[k])
                return false;
    return true;
}
// Could this card be used right away (to take it from the discard pile)?
function cdUsable(st, seat, card) {
    var hand = st.hands[seat].concat([card]);
    var must = cdIsJoker(card) ? 52 : cdKey(card);
    if (st.variant === 'kon')
        return true;
    if (!st.opened[seat])
        return cdBest(hand, must).pts >= CD_OPEN;
    if (cdBest(hand, must).pts > 0)
        return true;
    for (var m = 0; m < st.melds.length; m++)
        if (cdCheck(st.melds[m].cards.concat([card])))
            return true;
    return false;
}
// ---------------------------------------------------------------- actions (return '' or an error code)
function cdDraw(st, seat, rand) {
    if (st.phase !== 'draw')
        return 'not_now';
    if (st.turn !== seat)
        return 'not_your_turn';
    if (!st.stock.length) {
        if (st.discard.length <= 1 || st.reshuffles >= 2) {
            cdEndRound(st, -1);
            return '';
        }
        var top = st.discard.pop();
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
    var card = st.stock.pop();
    st.hands[seat].push(card);
    st.phase = 'play';
    st.last = { seat: seat, kind: 'draw', card: -1, meld: -1 };
    st.moves++;
    return '';
}
function cdTakeDiscard(st, seat) {
    if (st.phase !== 'draw')
        return 'not_now';
    if (st.turn !== seat)
        return 'not_your_turn';
    if (!st.discard.length)
        return 'empty';
    var card = st.discard[st.discard.length - 1];
    if (!cdUsable(st, seat, card))
        return st.opened[seat] || st.variant === 'kon' ? 'cannot_use' : 'need_51';
    st.discard.pop();
    st.hands[seat].push(card);
    st.taken = st.variant === 'kon' ? -1 : card;
    st.phase = 'play';
    st.last = { seat: seat, kind: 'take', card: card, meld: -1 };
    st.moves++;
    return '';
}
// 51: the first lay-down, several melds at once worth 51 or more.
function cdOpen(st, seat, groups) {
    if (st.variant !== 'c51')
        return 'not_allowed';
    if (st.phase !== 'play' || st.turn !== seat)
        return 'not_your_turn';
    if (st.opened[seat])
        return 'already_open';
    if (!groups || !groups.length || groups.length > 6)
        return 'bad_melds';
    var all = [];
    var checked = [];
    var total = 0;
    for (var g = 0; g < groups.length; g++) {
        var ok = cdCheck(groups[g] || []);
        if (!ok)
            return 'bad_meld';
        checked.push(ok);
        total += ok.pts;
        all = all.concat(groups[g]);
    }
    if (!cdUnique(all))
        return 'bad_melds';
    if (total < CD_OPEN)
        return 'need_51';
    if (st.taken >= 0 && cdHas(all, st.taken) < 0)
        return 'must_use_taken';
    var hand = st.hands[seat].slice();
    if (!cdTake(hand, all))
        return 'not_in_hand';
    st.hands[seat] = hand;
    for (var m = 0; m < checked.length; m++)
        st.melds.push({ owner: seat, kind: checked[m].kind, cards: checked[m].cards, reps: checked[m].reps });
    st.opened[seat] = true;
    st.openedTurn[seat] = st.turnNo;
    st.taken = -1;
    st.last = { seat: seat, kind: 'open', card: -1, meld: st.melds.length - 1 };
    st.moves++;
    cdCheckOut(st, seat);
    return '';
}
function cdMeld(st, seat, ids) {
    if (st.variant !== 'c51')
        return 'not_allowed';
    if (st.phase !== 'play' || st.turn !== seat)
        return 'not_your_turn';
    if (!st.opened[seat])
        return 'open_first';
    if (!cdUnique(ids || []))
        return 'bad_meld';
    var ok = cdCheck(ids || []);
    if (!ok)
        return 'bad_meld';
    var hand = st.hands[seat].slice();
    if (!cdTake(hand, ids))
        return 'not_in_hand';
    st.hands[seat] = hand;
    st.melds.push({ owner: seat, kind: ok.kind, cards: ok.cards, reps: ok.reps });
    if (cdHas(ids, st.taken) >= 0)
        st.taken = -1;
    st.last = { seat: seat, kind: 'meld', card: -1, meld: st.melds.length - 1 };
    st.moves++;
    cdCheckOut(st, seat);
    return '';
}
function cdAdd(st, seat, meld, ids) {
    if (st.variant !== 'c51')
        return 'not_allowed';
    if (st.phase !== 'play' || st.turn !== seat)
        return 'not_your_turn';
    if (!st.opened[seat])
        return 'open_first';
    var m = st.melds[meld];
    if (!m || !ids || !ids.length || !cdUnique(ids))
        return 'bad_meld';
    var ok = cdCheck(m.cards.concat(ids));
    if (!ok)
        return 'does_not_fit';
    var hand = st.hands[seat].slice();
    if (!cdTake(hand, ids))
        return 'not_in_hand';
    st.hands[seat] = hand;
    m.kind = ok.kind;
    m.cards = ok.cards;
    m.reps = ok.reps;
    if (cdHas(ids, st.taken) >= 0)
        st.taken = -1;
    st.last = { seat: seat, kind: 'add', card: ids[0], meld: meld };
    st.moves++;
    cdCheckOut(st, seat);
    return '';
}
// Swaps a joker on the table for the real card it stands for; the joker goes to the hand.
function cdSwap(st, seat, meld, card) {
    if (st.variant !== 'c51')
        return 'not_allowed';
    if (st.phase !== 'play' || st.turn !== seat)
        return 'not_your_turn';
    if (!st.opened[seat])
        return 'open_first';
    var m = st.melds[meld];
    if (!m || cdIsJoker(card))
        return 'bad_meld';
    var at = -1;
    for (var i = 0; i < m.cards.length; i++)
        if (cdIsJoker(m.cards[i]))
            at = i;
    if (at < 0)
        return 'no_joker';
    var rep = m.reps[at];
    var rr = rep % 100;
    var want = Math.floor(rep / 100) * 13 + (rr === 14 ? 0 : rr - 1);
    if (cdKey(card) !== want)
        return 'does_not_fit';
    if (cdHas(st.hands[seat], card) < 0)
        return 'not_in_hand';
    var joker = m.cards[at];
    var next = m.cards.slice();
    next[at] = card;
    var ok = cdCheck(next);
    if (!ok)
        return 'does_not_fit';
    cdTake(st.hands[seat], [card]);
    st.hands[seat].push(joker);
    m.kind = ok.kind;
    m.cards = ok.cards;
    m.reps = ok.reps;
    if (st.taken === card)
        st.taken = -1;
    st.last = { seat: seat, kind: 'swap', card: card, meld: meld };
    st.moves++;
    return '';
}
function cdDiscard(st, seat, card) {
    if (st.phase !== 'play' || st.turn !== seat)
        return 'not_your_turn';
    if (st.taken >= 0)
        return 'must_use_taken';
    var at = cdHas(st.hands[seat], card);
    if (at < 0)
        return 'not_in_hand';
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
function cdDeclare(st, seat, card) {
    if (st.variant !== 'kon')
        return 'not_allowed';
    if (st.phase !== 'play' || st.turn !== seat)
        return 'not_your_turn';
    var hand = st.hands[seat].slice();
    var at = cdHas(hand, card);
    if (at < 0)
        return 'not_in_hand';
    hand.splice(at, 1);
    var best = cdBest(hand, -1, true);
    var groups = cdPick(hand, best.melds);
    var used = 0;
    for (var g = 0; g < groups.length; g++)
        used += groups[g].length;
    if (used !== hand.length)
        return 'not_complete';
    for (var k = 0; k < groups.length; k++) {
        var ok = cdCheck(groups[k]);
        if (ok)
            st.melds.push({ owner: seat, kind: ok.kind, cards: ok.cards, reps: ok.reps });
    }
    st.hands[seat] = [];
    st.discard.push(card);
    st.last = { seat: seat, kind: 'declare', card: card, meld: -1 };
    st.moves++;
    cdEndRound(st, seat);
    return '';
}
function cdCheckOut(st, seat) {
    if (!st.hands[seat].length && st.phase === 'play')
        cdEndRound(st, seat);
}
function cdNextTurn(st) {
    st.turn = 1 - st.turn;
    st.turnNo++;
    st.phase = 'draw';
    st.taken = -1;
}
// winner -1 = the stock ran out: nobody scores.
function cdEndRound(st, winner) {
    st.roundWinner = winner;
    st.reveal = [st.hands[0].slice(), st.hands[1].slice()];
    st.roundPts = [0, 0];
    st.roundDouble = false;
    if (winner >= 0) {
        var loser = 1 - winner;
        var pts = 0;
        if (st.variant === 'kon')
            pts = cdDeadwood(st.hands[loser]);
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
        }
        else
            st.phase = 'game_over';
    }
    st.moves++;
}
// After a round (or a game) ends: deal the next one.
function cdNextRound(st, rand) {
    if (st.phase === 'game_over') {
        st.scores = [0, 0];
        st.gameNo++;
    }
    else if (st.phase !== 'round_over')
        return;
    cdDeal(st, rand);
}
// ---------------------------------------------------------------- computer player and timeouts
// One step for a player (the computer, or the server when the clock runs out). level 1..3.
function cdBotStep(st, seat, rand, level) {
    if (st.turn !== seat)
        return;
    var hand = st.hands[seat];
    if (st.phase === 'draw') {
        var top = st.discard.length ? st.discard[st.discard.length - 1] : -1;
        var take = false;
        if (top >= 0 && level >= 2) {
            if (st.variant === 'kon')
                take = cdBestAfter(hand.concat([top]), top) < cdDeadwood(hand) - 2;
            else
                take = cdUsable(st, seat, top) && (st.opened[seat] || cdBest(hand, -1).pts < CD_OPEN);
        }
        if (!take || cdTakeDiscard(st, seat))
            cdDraw(st, seat, rand);
        return;
    }
    if (st.phase !== 'play')
        return;
    if (st.variant === 'kon') {
        for (var i = 0; i < hand.length; i++) {
            var rest = hand.slice(0, i).concat(hand.slice(i + 1));
            if (cdDeadwood(rest) === 0 && !cdDeclare(st, seat, hand[i]))
                return;
        }
        cdDiscard(st, seat, cdPickDiscard(hand, -1, level, rand));
        return;
    }
    // 51
    var must = st.taken >= 0 ? (cdIsJoker(st.taken) ? 52 : cdKey(st.taken)) : -1;
    if (!st.opened[seat]) {
        var b = cdBest(hand, must);
        if (b.pts >= CD_OPEN)
            cdOpen(st, seat, cdPick(hand, b.melds));
    }
    if (st.opened[seat] && st.phase === 'play') {
        var b2 = cdBest(st.hands[seat], must);
        if (b2.pts > 0) {
            var gs = cdPick(st.hands[seat], b2.melds);
            for (var g = 0; g < gs.length && st.phase === 'play'; g++)
                cdMeld(st, seat, gs[g]);
        }
        var again = true;
        var guard = 0;
        while (again && st.phase === 'play' && guard++ < 40) {
            again = false;
            var h = st.hands[seat];
            for (var c = 0; c < h.length && !again; c++) {
                for (var m = 0; m < st.melds.length && !again; m++) {
                    if (cdIsJoker(h[c]) && level < 3)
                        continue;
                    if (!cdAdd(st, seat, m, [h[c]]))
                        again = true;
                    else if (level >= 2 && !cdSwap(st, seat, m, h[c]))
                        again = true;
                }
            }
        }
    }
    if (st.phase !== 'play')
        return;
    if (st.taken >= 0) {
        // could not use it after all: it goes back on the pile
        var t = st.taken;
        st.taken = -1;
        cdDiscard(st, seat, t);
        return;
    }
    cdDiscard(st, seat, cdPickDiscard(st.hands[seat], -1, level, rand));
}
// Least deadwood left after throwing one card other than keep.
function cdBestAfter(hand, keep) {
    var best = 1e9;
    for (var i = 0; i < hand.length; i++) {
        if (hand[i] === keep)
            continue;
        var d = cdDeadwood(hand.slice(0, i).concat(hand.slice(i + 1)));
        if (d < best)
            best = d;
    }
    return best;
}
// The card to throw: the one whose loss leaves the least deadwood; never a joker if avoidable.
function cdPickDiscard(hand, avoid, level, rand) {
    if (level <= 1) {
        var plain = [];
        for (var p = 0; p < hand.length; p++)
            if (!cdIsJoker(hand[p]))
                plain.push(hand[p]);
        if (!plain.length)
            return hand[0];
        var b = cdBest(hand, -1, true);
        var inMeld = cdPick(hand, b.melds);
        var flat = [];
        for (var q = 0; q < inMeld.length; q++)
            flat = flat.concat(inMeld[q]);
        var loose = [];
        for (var r = 0; r < plain.length; r++)
            if (cdHas(flat, plain[r]) < 0)
                loose.push(plain[r]);
        var from = loose.length ? loose : plain;
        return from[rand(from.length)];
    }
    var bestCard = hand[0];
    var bestScore = 1e9;
    for (var i = 0; i < hand.length; i++) {
        if (cdIsJoker(hand[i]) || hand[i] === avoid)
            continue;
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
function cdView(st, seat) {
    var o = 1 - seat;
    var melds = [];
    for (var i = 0; i < st.melds.length; i++)
        melds.push({ mine: st.melds[i].owner === seat, kind: st.melds[i].kind, cards: st.melds[i].cards, reps: st.melds[i].reps });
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
// The dice game (النرد), same rules as the app's practice table (app/lib/discs/engine.dart):
// three discs pulled between two players; each throw of two dice can win or lose discs.
//   3-3, 5-5, 6-6 +2 · 5-6 +1 · 1-1, 2-2, 4-4 -2 · 1-2 -1 · else nothing.
// A throw that wins discs gives a free throw. Holding all three wins the round.
// Played online for free or for dinars, person vs person (the platform's players only play it free).
function dsDiscsFor(a, b) {
    var lo = Math.min(a, b), hi = Math.max(a, b);
    if (lo === hi && (lo === 3 || lo === 5 || lo === 6))
        return 2;
    if (lo === 5 && hi === 6)
        return 1;
    if (lo === hi && (lo === 1 || lo === 2 || lo === 4))
        return -2;
    if (lo === 1 && hi === 2)
        return -1;
    return 0;
}
function dsNew(need, rand) {
    return { need: need > 1 ? 2 : 1, score: 0, turn: rand(2), phase: 'roll', dice: [], lastSeat: -1, lastGain: 0, moved: [], wins: [0, 0], roundNo: 1, roundWinner: -1, winner: -1, moves: 0, extra: false };
}
function dsOwner(st) {
    var o = [-1, -1, -1];
    for (var k = 0; k < st.score; k++)
        o[k] = 0;
    for (var j = 0; j < -st.score; j++)
        o[2 - j] = 1;
    return o;
}
function dsRoll(st, p, rand) {
    if (st.phase !== 'roll')
        return 'not_now';
    if (st.turn !== p)
        return 'not_your_turn';
    st.extra = false;
    var a = rand(6) + 1, b = rand(6) + 1;
    st.dice = [a, b];
    st.lastSeat = p;
    var g = dsDiscsFor(a, b);
    st.lastGain = g;
    var before = dsOwner(st);
    st.score = Math.max(-3, Math.min(3, st.score + g * (p === 0 ? 1 : -1)));
    var after = dsOwner(st);
    st.moved = [];
    for (var k = 0; k < 3; k++)
        if (before[k] !== after[k])
            st.moved.push(k);
    st.moves++;
    if (Math.abs(st.score) === 3) {
        var w = st.score > 0 ? 0 : 1;
        st.roundWinner = w;
        st.wins[w]++;
        if (st.wins[w] >= st.need) {
            st.winner = w;
            st.phase = 'match_over';
        }
        else
            st.phase = 'round_over';
    }
    else {
        st.extra = g > 0;
        st.turn = st.extra ? p : 1 - p;
    }
    return '';
}
function dsNextRound(st) {
    if (st.phase !== 'round_over')
        return;
    st.score = 0;
    st.turn = 1 - st.roundWinner; // the loser throws first
    st.roundNo++;
    st.roundWinner = -1;
    st.dice = [];
    st.lastSeat = -1;
    st.lastGain = 0;
    st.moved = [];
    st.phase = 'roll';
    st.moves++;
}
function dsView(st, seat) {
    return {
        seat: seat,
        need: st.need,
        score: st.score,
        owner: dsOwner(st),
        turn: st.turn,
        phase: st.phase,
        dice: st.dice,
        lastSeat: st.lastSeat,
        lastGain: st.lastGain,
        moved: st.moved,
        wins: st.wins,
        roundNo: st.roundNo,
        roundWinner: st.roundWinner,
        winner: st.winner,
        moves: st.moves,
        extra: st.extra,
        myTurn: st.phase === 'roll' && st.turn === seat,
    };
}
// Fruit slots (سلوت الفواكه): free to play, for fun only.
// It uses its own fun points, kept apart from the dinar wallet: they are never bought, never
// withdrawn and never turn into dinars or UT. Every player gets SL_START points and a free daily
// top-up back to SL_START. The server draws every spin; the app only shows the result.
//
// 5 reels x 3 rows, 5 lines. A line pays for the same symbol from the left reel (2 or more).
// The paytable is tuned so that about 97% of what is played comes back (test/slots.mjs checks it).
var SL_COLLECTION = 'slots';
var SL_START = 1000;
var SL_BETS = [10, 20, 50, 100];
var SL_REELS = 5;
var SL_ROWS = 3;
// symbol, weight (how often it lands), pay for 2 / 3 / 4 / 5 in a line from the left (times the line bet).
// Only cherries pay for 2. About 97% comes back; about one spin in three wins something.
var SL_SYMBOLS = [
    { id: 'cherry', w: 28, pay: [4, 12, 40, 130] },
    { id: 'lemon', w: 26, pay: [0, 12, 40, 130] },
    { id: 'orange', w: 22, pay: [0, 16, 50, 160] },
    { id: 'grapes', w: 16, pay: [0, 25, 80, 250] },
    { id: 'melon', w: 12, pay: [0, 40, 130, 400] },
    { id: 'bell', w: 8, pay: [0, 65, 200, 650] },
    { id: 'star', w: 5, pay: [0, 100, 400, 1300] },
    { id: 'gem', w: 3, pay: [0, 200, 800, 2500] },
    { id: 'seven', w: 2, pay: [0, 400, 1500, 6000] },
];
// rows of each line, reel by reel
var SL_LINES = [
    [1, 1, 1, 1, 1],
    [0, 0, 0, 0, 0],
    [2, 2, 2, 2, 2],
    [0, 1, 2, 1, 0],
    [2, 1, 0, 1, 2],
];
function slWeightTotal() {
    var t = 0;
    for (var i = 0; i < SL_SYMBOLS.length; i++)
        t += SL_SYMBOLS[i].w;
    return t;
}
// A full grid [reel][row] from a source of whole numbers in [0, max).
function slDraw(rand) {
    var total = slWeightTotal();
    var grid = [];
    for (var r = 0; r < SL_REELS; r++) {
        var col = [];
        for (var y = 0; y < SL_ROWS; y++) {
            var x = rand(total);
            var k = 0;
            while (x >= SL_SYMBOLS[k].w) {
                x -= SL_SYMBOLS[k].w;
                k++;
            }
            col.push(SL_SYMBOLS[k].id);
        }
        grid.push(col);
    }
    return grid;
}
// The winning lines of a grid for a total bet (split equally over the lines).
function slEvaluate(grid, bet) {
    var lineBet = bet / SL_LINES.length;
    var wins = [];
    var win = 0;
    for (var l = 0; l < SL_LINES.length; l++) {
        var rows = SL_LINES[l];
        var first = grid[0][rows[0]];
        var count = 1;
        while (count < SL_REELS && grid[count][rows[count]] === first)
            count++;
        if (count < 2)
            continue;
        var sym = null;
        for (var i = 0; i < SL_SYMBOLS.length; i++)
            if (SL_SYMBOLS[i].id === first)
                sym = SL_SYMBOLS[i];
        if (!sym)
            continue;
        var pay = Math.floor(sym.pay[count - 2] * lineBet);
        if (pay <= 0)
            continue;
        wins.push({ line: l, symbol: first, count: count, pay: pay });
        win += pay;
    }
    return { wins: wins, win: win };
}
function slToday() {
    // Baghdad day (UTC+3)
    return new Date(Date.now() + 3 * 3600 * 1000).toISOString().substr(0, 10);
}
function slWallet(nk, userId) {
    var objs = nk.storageRead([{ collection: SL_COLLECTION, key: 'wallet', userId: userId }]);
    if (objs.length)
        return { value: objs[0].value, version: objs[0].version };
    return { value: { points: SL_START, day: slToday(), spins: 0, best: 0 }, version: '*' };
}
function slSave(nk, userId, w) {
    // the player can read their fun points, only the server writes them
    nk.storageWrite([{ collection: SL_COLLECTION, key: 'wallet', userId: userId, value: w.value, version: w.version, permissionRead: 1, permissionWrite: 0 }]);
}
// the free daily top-up back to SL_START
function slTopUp(w) {
    var today = slToday();
    if (w.value.day === today)
        return false;
    w.value.day = today;
    if ((w.value.points || 0) < SL_START) {
        w.value.points = SL_START;
        return true;
    }
    return false;
}
function slInfo(w, toppedUp) {
    var table = {};
    for (var i = 0; i < SL_SYMBOLS.length; i++)
        table[SL_SYMBOLS[i].id] = SL_SYMBOLS[i].pay;
    return { points: w.value.points, bets: SL_BETS, lines: SL_LINES, paytable: table, start: SL_START, toppedUp: toppedUp, best: w.value.best || 0 };
}
function rpcSlotsState(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var w = slWallet(nk, userId);
    var topped = slTopUp(w) || w.version === '*';
    if (topped)
        slSave(nk, userId, w);
    return JSON.stringify(slInfo(w, topped && w.value.points === SL_START));
}
function rpcSlotsSpin(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var bet = Number(rxParse(payload).bet);
    if (rxIndexOf(SL_BETS, bet) === -1)
        throw rxError(ERR.INVALID, 'bad bet');
    for (var attempt = 0; attempt < 3; attempt++) {
        var w = slWallet(nk, userId);
        slTopUp(w);
        if ((w.value.points || 0) < bet)
            throw rxError(ERR.FAILED_PRECONDITION, 'not enough fun points');
        var grid = slDraw(function (max) {
            return rxRandomInt(nk, 0, max - 1);
        });
        var res = slEvaluate(grid, bet);
        w.value.points = w.value.points - bet + res.win;
        w.value.spins = (w.value.spins || 0) + 1;
        if (res.win > (w.value.best || 0))
            w.value.best = res.win;
        try {
            slSave(nk, userId, w);
        }
        catch (e) {
            continue; // another spin saved at the same moment: draw again on the fresh wallet
        }
        return JSON.stringify({ grid: grid, wins: res.wins, win: res.win, bet: bet, points: w.value.points, best: w.value.best });
    }
    throw rxError(ERR.FAILED_PRECONDITION, 'busy, try again');
}
// Shared fun points for the free casino-style games (fruit slots, roulette, blackjack).
// They live in the slots wallet (see 36_slots.ts): never bought, never withdrawn, never dinars.
// Adds delta (negative to take) to a player's fun points. Returns the new balance, or -1 when a
// take would go below zero. Retries when another write saved first.
function funAdjust(nk, userId, delta) {
    for (var attempt = 0; attempt < 5; attempt++) {
        var w = slWallet(nk, userId);
        slTopUp(w);
        var next = (w.value.points || 0) + delta;
        if (next < 0)
            return -1;
        w.value.points = next;
        if (delta > 0 && delta > (w.value.best || 0))
            w.value.best = delta;
        try {
            slSave(nk, userId, w);
            return next;
        }
        catch (e) {
            // version clash: read again
        }
    }
    throw rxError(ERR.FAILED_PRECONDITION, 'busy, try again');
}
function funPoints(nk, userId) {
    var w = slWallet(nk, userId);
    return w.value.points || 0;
}
// ───────────────────────── European roulette (single zero) ─────────────────────────
// The server spins: the app only turns the wheel to the number it is given.
// Pays: number 35:1, dozen and column 2:1, red/black, odd/even, 1-18/19-36 1:1.
// With one zero about 97.3% of what is played comes back.
var RL_RED = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36];
var RL_CHIPS = [10, 100, 500]; // the chip pictures in the app
var RL_MAX_BETS = 40;
var RL_MAX_ON_ONE = 1000;
function rlColor(n) {
    if (n === 0)
        return 'green';
    return rxIndexOf(RL_RED, n) !== -1 ? 'red' : 'black';
}
// how many times the stake comes back on top of it, or -1 if the bet loses
function rlPays(type, value, n) {
    switch (type) {
        case 'n':
            return n === value ? 35 : -1;
        case 'red':
            return n !== 0 && rlColor(n) === 'red' ? 1 : -1;
        case 'black':
            return n !== 0 && rlColor(n) === 'black' ? 1 : -1;
        case 'odd':
            return n !== 0 && n % 2 === 1 ? 1 : -1;
        case 'even':
            return n !== 0 && n % 2 === 0 ? 1 : -1;
        case 'low':
            return n >= 1 && n <= 18 ? 1 : -1;
        case 'high':
            return n >= 19 && n <= 36 ? 1 : -1;
        case 'dozen':
            return n !== 0 && Math.ceil(n / 12) === value ? 2 : -1;
        case 'col':
            return n !== 0 && ((n - 1) % 3) + 1 === value ? 2 : -1;
    }
    return -1;
}
function rlCheckBets(raw) {
    if (!raw || !raw.length || raw.length > RL_MAX_BETS)
        throw rxError(ERR.INVALID, 'bad bets');
    var out = [];
    for (var i = 0; i < raw.length; i++) {
        var b = raw[i] || {};
        var type = String(b.type || '');
        var value = Math.floor(Number(b.value || 0));
        var amount = Math.floor(Number(b.amount));
        if (!(amount > 0) || amount > RL_MAX_ON_ONE || amount % 5 !== 0)
            throw rxError(ERR.INVALID, 'bad bets');
        if (type === 'n') {
            if (!(value >= 0 && value <= 36))
                throw rxError(ERR.INVALID, 'bad bets');
        }
        else if (type === 'dozen' || type === 'col') {
            if (!(value >= 1 && value <= 3))
                throw rxError(ERR.INVALID, 'bad bets');
        }
        else if (rxIndexOf(['red', 'black', 'odd', 'even', 'low', 'high'], type) === -1) {
            throw rxError(ERR.INVALID, 'bad bets');
        }
        else
            value = 0;
        out.push({ type: type, value: value, amount: amount });
    }
    return out;
}
// The result of bets on a number: what each bet returns (stake included) and the total.
function rlSettle(bets, n) {
    var wins = [];
    var back = 0;
    for (var i = 0; i < bets.length; i++) {
        var p = rlPays(bets[i].type, bets[i].value, n);
        if (p < 0)
            continue;
        var r = bets[i].amount * (p + 1);
        wins.push({ type: bets[i].type, value: bets[i].value, amount: bets[i].amount, back: r });
        back += r;
    }
    return { wins: wins, back: back };
}
function rpcRouletteSpin(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var bets = rlCheckBets(rxParse(payload).bets);
    var total = 0;
    for (var i = 0; i < bets.length; i++)
        total += bets[i].amount;
    if (funAdjust(nk, userId, -total) < 0)
        throw rxError(ERR.FAILED_PRECONDITION, 'not enough fun points');
    var n = rxRandomInt(nk, 0, 36);
    var res = rlSettle(bets, n);
    var points = res.back > 0 ? funAdjust(nk, userId, res.back) : funPoints(nk, userId);
    return JSON.stringify({ number: n, color: rlColor(n), bet: total, wins: res.wins, back: res.back, points: points });
}
function rpcRouletteInfo(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var w = slWallet(nk, userId);
    if (slTopUp(w) || w.version === '*')
        slSave(nk, userId, w);
    return JSON.stringify({ points: w.value.points, chips: RL_CHIPS, red: RL_RED, maxOnOne: RL_MAX_ON_ONE });
}
// Blackjack tables (بلاك جاك): free, for fun points only (see 37_roulette.ts), never dinars.
// A table has 5 seats. Anyone can open a table and watch, sit in a free seat, bet, and stand up
// at any time (a hand already dealt is then played out as "stand"). The server deals from a
// 6-deck shoe, runs the turn clock and the dealer, and pays: win 1:1, blackjack 3:2, push back.
// Dealer stands on all 17s. Double down on the first two cards.
var BJ_SEATS = 5;
var BJ_TICK = 2; // ticks a second
var BJ_BET_MS = 12000;
var BJ_TURN_MS = 20000;
var BJ_RESULT_MS = 5000;
var BJ_EMPTY_MS = 60000;
var BJ_DECKS = 6;
var BJ_BETS = [10, 100, 500]; // the chip pictures in the app
var BJOP = { SIT: 61, LEAVE_SEAT: 62, BET: 63, HIT: 64, STAND: 65, DOUBLE: 66, STATE: 70, ERROR: 71 };
// ───────── rules (pure, tested offline) ─────────
function bjNewShoe(rand) {
    var ranks = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
    var suits = ['S', 'H', 'D', 'C'];
    var shoe = [];
    for (var d = 0; d < BJ_DECKS; d++)
        for (var r = 0; r < ranks.length; r++)
            for (var s = 0; s < suits.length; s++)
                shoe.push(ranks[r] + suits[s]);
    for (var i = shoe.length - 1; i > 0; i--) {
        var j = rand(i + 1);
        var t = shoe[i];
        shoe[i] = shoe[j];
        shoe[j] = t;
    }
    return shoe;
}
function bjValue(card) {
    var r = card.substr(0, card.length - 1);
    if (r === 'A')
        return 11;
    if (r === 'J' || r === 'Q' || r === 'K')
        return 10;
    return parseInt(r, 10);
}
// best total of a hand and whether an ace still counts 11
function bjTotal(cards) {
    var total = 0;
    var aces = 0;
    for (var i = 0; i < cards.length; i++) {
        var v = bjValue(cards[i]);
        if (v === 11)
            aces++;
        total += v;
    }
    while (total > 21 && aces > 0) {
        total -= 10;
        aces--;
    }
    return { total: total, soft: aces > 0 };
}
function bjIsBlackjack(cards) {
    return cards.length === 2 && bjTotal(cards).total === 21;
}
// what a hand gets back (stake included) against the dealer's final cards
function bjSettleHand(cards, bet, dealer) {
    var me = bjTotal(cards).total;
    var dl = bjTotal(dealer).total;
    var myBj = bjIsBlackjack(cards);
    var dlBj = bjIsBlackjack(dealer);
    if (me > 21)
        return { result: 'bust', payout: 0 };
    if (myBj && !dlBj)
        return { result: 'blackjack', payout: bet + Math.floor((bet * 3) / 2) };
    if (dlBj && !myBj)
        return { result: 'lose', payout: 0 };
    if (myBj && dlBj)
        return { result: 'push', payout: bet };
    if (dl > 21 || me > dl)
        return { result: 'win', payout: bet * 2 };
    if (me === dl)
        return { result: 'push', payout: bet };
    return { result: 'lose', payout: 0 };
}
// the dealer draws to 17 and stands on all 17s
function bjDealerPlay(dealer, draw) {
    var out = dealer.slice();
    while (bjTotal(out).total < 17)
        out.push(draw());
    return out;
}
// ───────── table ─────────
function bjRandom(nk) {
    return function (max) {
        // two random bytes: fair for any shoe size up to 65536
        for (;;) {
            var hex = nk.uuidv4().replace(/-/g, '');
            var v = parseInt(hex.substr(0, 4), 16);
            var limit = 65536 - (65536 % max);
            if (v < limit)
                return v % max;
        }
    };
}
function bjDraw(nk, state) {
    // arrays inside the match state are assigned fresh, never changed in place (the runtime may
    // hand back a copy of a nested array, so push/pop on it would be lost)
    if (state.shoe.length < 20)
        state.shoe = bjNewShoe(bjRandom(nk));
    var shoe = state.shoe.slice();
    var card = shoe.pop();
    state.shoe = shoe;
    return card;
}
function bjLabel(state) {
    var free = 0;
    for (var i = 0; i < BJ_SEATS; i++)
        if (!state.seats[i])
            free++;
    return JSON.stringify({ game: 'blackjack', free: free });
}
function blackjackMatchInit(ctx, logger, nk, params) {
    var seats = [];
    for (var i = 0; i < BJ_SEATS; i++)
        seats.push(null);
    var state = {
        seats: seats,
        dealer: [],
        reveal: false,
        shoe: bjNewShoe(bjRandom(nk)),
        phase: 'waiting',
        turn: -1,
        deadline: 0,
        presences: {},
        points: {},
        emptySince: Date.now(),
        round: 0,
    };
    return { state: state, tickRate: BJ_TICK, label: bjLabel(state) };
}
function blackjackMatchJoinAttempt(ctx, logger, nk, dispatcher, tick, state, presence, metadata) {
    var n = 0;
    for (var k in state.presences)
        n++;
    if (n >= 30)
        return { state: state, accept: false, rejectMessage: 'table full' };
    return { state: state, accept: true };
}
function blackjackMatchJoin(ctx, logger, nk, dispatcher, tick, state, presences) {
    for (var i = 0; i < presences.length; i++) {
        state.presences[presences[i].userId] = presences[i];
        state.points[presences[i].userId] = funPoints(nk, presences[i].userId);
    }
    bjBroadcast(dispatcher, state);
    return { state: state };
}
function blackjackMatchLeave(ctx, logger, nk, dispatcher, tick, state, presences) {
    for (var i = 0; i < presences.length; i++) {
        delete state.presences[presences[i].userId];
        bjStandUp(nk, state, presences[i].userId);
    }
    dispatcher.matchLabelUpdate(bjLabel(state));
    bjBroadcast(dispatcher, state);
    return { state: state };
}
function bjSeatOf(state, userId) {
    for (var i = 0; i < BJ_SEATS; i++) {
        var s = state.seats[i];
        if (s && s.userId === userId && !s.away)
            return i;
    }
    return -1;
}
// a player leaves their seat: a bet not dealt yet comes back, a dealt hand plays out as stand
function bjStandUp(nk, state, userId) {
    var i = bjSeatOf(state, userId);
    if (i < 0)
        return;
    var s = state.seats[i];
    if (state.phase === 'waiting' || state.phase === 'betting' || s.cards.length === 0) {
        if (s.bet > 0)
            state.points[userId] = funAdjust(nk, userId, s.bet);
        state.seats[i] = null;
    }
    else {
        s.away = true;
    }
}
function bjInHand(s) {
    return !!s && s.bet > 0 && s.cards.length > 0;
}
function bjNextTurn(state) {
    for (var i = 0; i < BJ_SEATS; i++) {
        var s = state.seats[i];
        if (bjInHand(s) && !s.done) {
            state.turn = i;
            state.deadline = Date.now() + BJ_TURN_MS;
            return;
        }
    }
    state.turn = -1;
    state.phase = 'dealer';
}
function bjDeal(nk, state) {
    state.round++;
    state.dealer = [];
    state.reveal = false;
    var any = false;
    for (var i = 0; i < BJ_SEATS; i++) {
        var s = state.seats[i];
        if (s && s.bet > 0) {
            s.cards = [];
            s.done = false;
            s.doubled = false;
            s.result = '';
            s.payout = 0;
            any = true;
        }
    }
    if (!any) {
        state.phase = 'waiting';
        return;
    }
    for (var round = 0; round < 2; round++) {
        for (var j = 0; j < BJ_SEATS; j++) {
            var p = state.seats[j];
            if (p && p.bet > 0)
                p.cards = p.cards.concat([bjDraw(nk, state)]);
        }
        state.dealer = state.dealer.concat([bjDraw(nk, state)]);
    }
    // dealer blackjack ends the round at once; a player blackjack waits for the settle
    if (bjIsBlackjack(state.dealer)) {
        for (var d = 0; d < BJ_SEATS; d++) {
            var q = state.seats[d];
            if (bjInHand(q))
                q.done = true;
        }
    }
    else {
        for (var b = 0; b < BJ_SEATS; b++) {
            var r = state.seats[b];
            if (bjInHand(r) && bjIsBlackjack(r.cards))
                r.done = true;
        }
    }
    state.phase = 'playing';
    bjNextTurn(state);
}
function bjFinishRound(nk, state) {
    state.reveal = true;
    var live = false;
    for (var i = 0; i < BJ_SEATS; i++) {
        var s = state.seats[i];
        if (bjInHand(s) && bjTotal(s.cards).total <= 21)
            live = true;
    }
    if (live && !bjIsBlackjack(state.dealer)) {
        state.dealer = bjDealerPlay(state.dealer, function () {
            return bjDraw(nk, state);
        });
    }
    for (var j = 0; j < BJ_SEATS; j++) {
        var p = state.seats[j];
        if (!bjInHand(p))
            continue;
        var seat = p;
        var r = bjSettleHand(seat.cards, seat.bet, state.dealer);
        seat.result = r.result;
        seat.payout = r.payout;
        state.points[seat.userId] = r.payout > 0 ? funAdjust(nk, seat.userId, r.payout) : funPoints(nk, seat.userId);
    }
    state.phase = 'result';
    state.deadline = Date.now() + BJ_RESULT_MS;
}
function bjNewRound(state) {
    for (var i = 0; i < BJ_SEATS; i++) {
        var s = state.seats[i];
        if (!s)
            continue;
        if (s.away) {
            state.seats[i] = null;
            continue;
        }
        s.bet = 0;
        s.cards = [];
        s.done = false;
        s.doubled = false;
        s.result = '';
        s.payout = 0;
    }
    state.dealer = [];
    state.reveal = false;
    state.turn = -1;
    state.phase = 'waiting';
}
function blackjackMatchLoop(ctx, logger, nk, dispatcher, tick, state, messages) {
    var changed = false;
    var now = Date.now();
    for (var m = 0; m < messages.length; m++) {
        var msg = messages[m];
        var userId = msg.sender.userId;
        var body = {};
        try {
            body = JSON.parse(nk.binaryToString(msg.data) || '{}');
        }
        catch (e) { }
        var err = '';
        try {
            err = bjHandle(nk, state, userId, msg.opCode, body);
        }
        catch (e) {
            err = String((e && e.message) || e);
        }
        if (err)
            dispatcher.broadcastMessage(BJOP.ERROR, JSON.stringify({ code: err }), [msg.sender]);
        else
            changed = true;
    }
    // the clock
    if (state.phase === 'betting' && now >= state.deadline) {
        bjDeal(nk, state);
        changed = true;
    }
    else if (state.phase === 'playing') {
        var t = state.turn >= 0 ? state.seats[state.turn] : null;
        if (t && (t.away || now >= state.deadline)) {
            t.done = true; // away or out of time: stand
            bjNextTurn(state);
            changed = true;
        }
    }
    if (state.phase === 'dealer') {
        bjFinishRound(nk, state);
        changed = true;
    }
    else if (state.phase === 'result' && now >= state.deadline) {
        bjNewRound(state);
        changed = true;
    }
    if (changed) {
        dispatcher.matchLabelUpdate(bjLabel(state));
        bjBroadcast(dispatcher, state);
    }
    // close a table nobody watches
    var watchers = 0;
    for (var k in state.presences)
        watchers++;
    if (watchers > 0)
        state.emptySince = now;
    else if (now - state.emptySince > BJ_EMPTY_MS && state.phase === 'waiting')
        return null;
    return { state: state };
}
// One player's action. Returns an error code, or '' when it was applied.
function bjHandle(nk, state, userId, op, body) {
    var mine = bjSeatOf(state, userId);
    if (op === BJOP.SIT) {
        if (mine >= 0)
            return 'already seated';
        var seat = Math.floor(Number(body.seat));
        if (!(seat >= 0 && seat < BJ_SEATS) || state.seats[seat])
            return 'seat taken';
        state.seats[seat] = { userId: userId, name: rxUsername(nk, userId), bet: 0, cards: [], doubled: false, done: false, away: false, result: '', payout: 0 };
        return '';
    }
    if (op === BJOP.LEAVE_SEAT) {
        if (mine < 0)
            return 'not seated';
        bjStandUp(nk, state, userId);
        return '';
    }
    if (mine < 0)
        return 'not seated';
    var s = state.seats[mine];
    if (op === BJOP.BET) {
        if (state.phase !== 'waiting' && state.phase !== 'betting')
            return 'round in play';
        var amount = Math.floor(Number(body.amount));
        if (rxIndexOf(BJ_BETS, amount) === -1)
            return 'bad bet';
        if (s.bet + amount > 1000)
            return 'bad bet';
        var left = funAdjust(nk, userId, -amount);
        if (left < 0)
            return 'not enough fun points';
        state.points[userId] = left;
        s.bet += amount;
        if (state.phase === 'waiting') {
            state.phase = 'betting';
            state.deadline = Date.now() + BJ_BET_MS;
        }
        return '';
    }
    if (op === 67) {
        // clear my bet before the deal
        if (state.phase !== 'waiting' && state.phase !== 'betting')
            return 'round in play';
        if (s.bet > 0)
            state.points[userId] = funAdjust(nk, userId, s.bet);
        s.bet = 0;
        return '';
    }
    if (state.phase !== 'playing' || state.turn !== mine)
        return 'not your turn';
    if (op === BJOP.HIT) {
        s.cards = s.cards.concat([bjDraw(nk, state)]);
        if (bjTotal(s.cards).total >= 21) {
            s.done = true;
            bjNextTurn(state);
        }
        else
            state.deadline = Date.now() + BJ_TURN_MS;
        return '';
    }
    if (op === BJOP.STAND) {
        s.done = true;
        bjNextTurn(state);
        return '';
    }
    if (op === BJOP.DOUBLE) {
        if (s.cards.length !== 2)
            return 'cannot double';
        var after = funAdjust(nk, userId, -s.bet);
        if (after < 0)
            return 'not enough fun points';
        state.points[userId] = after;
        s.bet *= 2;
        s.doubled = true;
        s.cards = s.cards.concat([bjDraw(nk, state)]);
        s.done = true;
        bjNextTurn(state);
        return '';
    }
    return 'unknown';
}
function bjBroadcast(dispatcher, state) {
    var seats = [];
    for (var i = 0; i < BJ_SEATS; i++) {
        var s = state.seats[i];
        if (!s) {
            seats.push(null);
            continue;
        }
        var t = bjTotal(s.cards);
        seats.push({ userId: s.userId, name: s.name, bet: s.bet, cards: s.cards, total: t.total, soft: t.soft, done: s.done, doubled: s.doubled, away: s.away, result: s.result, payout: s.payout });
    }
    var dealer = state.reveal ? state.dealer : state.dealer.length ? [state.dealer[0], '??'] : [];
    var dt = bjTotal(state.reveal ? state.dealer : state.dealer.slice(0, 1));
    var left = state.deadline ? Math.max(0, state.deadline - Date.now()) : 0;
    for (var k in state.presences) {
        var p = state.presences[k];
        var view = {
            seats: seats,
            dealer: dealer,
            dealerTotal: state.dealer.length ? dt.total : 0,
            phase: state.phase,
            turn: state.turn,
            msLeft: state.phase === 'betting' || state.phase === 'playing' || state.phase === 'result' ? left : 0,
            round: state.round,
            bets: BJ_BETS,
            me: p.userId,
            points: state.points[p.userId] || 0,
        };
        dispatcher.broadcastMessage(BJOP.STATE, JSON.stringify(view), [p]);
    }
}
function blackjackMatchTerminate(ctx, logger, nk, dispatcher, tick, state, graceSeconds) {
    // bets not dealt yet go back
    for (var i = 0; i < BJ_SEATS; i++) {
        var s = state.seats[i];
        if (s && s.bet > 0 && s.cards.length === 0) {
            try {
                funAdjust(nk, s.userId, s.bet);
            }
            catch (e) { }
        }
    }
    return { state: state };
}
function blackjackMatchSignal(ctx, logger, nk, dispatcher, tick, state, data) {
    return { state: state, data: '' };
}
// A table with a free seat, or a new one. Open tables are remembered in storage and checked
// directly (a new table can take a moment to show up in the match search).
function rpcBlackjackTable(ctx, logger, nk, payload) {
    rxRequireUser(ctx);
    for (var attempt = 0; attempt < 3; attempt++) {
        var objs = nk.storageRead([{ collection: 'blackjack', key: 'tables', userId: RX.SYSTEM_USER }]);
        var ids = objs.length ? objs[0].value.ids || [] : [];
        var alive = [];
        for (var i = 0; i < ids.length; i++) {
            var m = null;
            try {
                m = nk.matchGet(ids[i]);
            }
            catch (e) { }
            if (!m)
                continue;
            alive.push(ids[i]);
            try {
                var l = JSON.parse(m.label || '{}');
                if (l.game === 'blackjack' && l.free > 0)
                    return JSON.stringify({ matchId: ids[i] });
            }
            catch (e) { }
        }
        var id = nk.matchCreate('blackjack', {});
        alive.push(id);
        try {
            nk.storageWrite([{ collection: 'blackjack', key: 'tables', userId: RX.SYSTEM_USER, value: { ids: alive.slice(-20) }, version: objs.length ? objs[0].version : '*', permissionRead: 0, permissionWrite: 0 }]);
            return JSON.stringify({ matchId: id });
        }
        catch (e) {
            // another player opened a table at the same moment: look again (this one closes by itself)
        }
    }
    throw rxError(ERR.FAILED_PRECONDITION, 'busy, try again');
}
// The bank. UT has a fixed supply: the owner mints an amount once into the RESERVE, and from then on
// every unit only moves between accounts, never appears or disappears:
//
//   RESERVE  (platform)  --grant/award-->  players / streamers  --entry-->  ESCROW  --prize-->  winner
//                         <--correction--                                   ESCROW  --fee-->   RESERVE
//                                                                           ESCROW  --refund-> player
//
// RESERVE and ESCROW are keys of the system account's wallet; players hold "coins" in their own.
// Every movement is one atomic multi-wallet update with a ledger entry on each side, so at any moment:
//
//   supply = reserve + escrow + payout + profit + (sum of every player's balance)
//
// The budget is real money: the owner mints what they hold (supply), sells it to players
// (reserve -> player, real dinars received) and pays withdrawals (player -> reserve, real
// dinars sent). Games only move stakes between players through escrow; the commission of
// every pot goes to PROFIT, the owner's own money. Taking profit out removes it from the
// supply, so what remains always equals the real money behind the app.
//
// bankStatus() checks that equation; the dashboard shows it.
var BANK_RESERVE = 'reserve';
var BANK_ESCROW = 'escrow';
var BANK_PROFIT = 'profit'; // the platform's commissions: the owner's own money, kept apart from the budget
var BANK_PAYOUT = 'payout'; // dinars held for withdrawal requests that wait for a treasurer
function bankKey(endpoint) {
    if (endpoint === BANK_RESERVE || endpoint === BANK_ESCROW || endpoint === BANK_PAYOUT || endpoint === BANK_PROFIT)
        return { userId: RX.SYSTEM_USER, key: endpoint };
    return { userId: endpoint, key: RX.CURRENCY };
}
// Applies all moves at once. Throws (and changes nothing) if any balance would go below zero.
// `writes` are storage objects saved in the SAME transaction (e.g. the challenge whose status
// pays these coins, or a match's escrow record): either everything happens, or nothing does.
// Every ledger entry carries a signature (HMAC with the server's secret), so a balance or a
// ledger row edited directly in the database is caught by the integrity check.
function bankMove(nk, moves, meta, counters, writes) {
    var wallets = {};
    function add(userId, key, delta) {
        if (!wallets[userId])
            wallets[userId] = {};
        wallets[userId][key] = (wallets[userId][key] || 0) + delta;
    }
    for (var i = 0; i < moves.length; i++) {
        var m = moves[i];
        if (!(m.amount > 0) || m.amount !== Math.floor(m.amount))
            continue;
        var f = bankKey(m.from);
        var t = bankKey(m.to);
        add(f.userId, f.key, -m.amount);
        add(t.userId, t.key, m.amount);
    }
    if (counters)
        for (var c in counters)
            add(RX.SYSTEM_USER, c, counters[c]);
    var updates = [];
    var at = Date.now();
    for (var uid in wallets) {
        var cs = {};
        var any = false;
        for (var k in wallets[uid]) {
            if (wallets[uid][k] !== 0) {
                cs[k] = wallets[uid][k];
                any = true;
            }
        }
        if (!any)
            continue;
        var md = {};
        for (var mk in meta)
            md[mk] = meta[mk];
        md['at'] = at;
        md['n'] = nk.uuidv4();
        md['sig'] = bankSign(nk, uid, cs, md);
        updates.push({ userId: uid, changeset: cs, metadata: md });
    }
    if (updates.length === 0 && !(writes && writes.length))
        return;
    nk.multiUpdate(null, writes && writes.length ? writes : null, null, updates.length ? updates : null, true);
}
// ---- signatures ----
// The key comes from RIVALX_LEDGER_KEY (a long random value in the server's environment, never in
// the database). Without it, signatures are skipped and the dashboard says so.
// InitModule puts it in Nakama's node-wide cache, which every handler can read.
function bankSetKey(nk, env) {
    nk.localcachePut('rx_ledger_key', (env && env['RIVALX_LEDGER_KEY']) || '', 0);
}
function bankKeyValue(nk) {
    try {
        return String(nk.localcacheGet('rx_ledger_key', '') || '');
    }
    catch (e) {
        return '';
    }
}
function bankSign(nk, userId, changeset, md) {
    var BANK_SIG_KEY = bankKeyValue(nk);
    if (!BANK_SIG_KEY)
        return '';
    var keys = Object.keys(changeset).sort();
    var cs = [];
    for (var i = 0; i < keys.length; i++)
        cs.push(keys[i] + '=' + changeset[keys[i]]);
    var body = [userId, cs.join(','), String(md['reason'] || ''), String(md['ref'] || md['order'] || ''), String(md['at']), String(md['n'])].join('|');
    return nk.base16Encode(nk.hmacSha256Hash(body, BANK_SIG_KEY));
}
function bankVerify(nk, userId, changeset, md) {
    if (!bankKeyValue(nk) || !md || !md['sig'])
        return false;
    return bankSign(nk, userId, changeset, md) === md['sig'];
}
// ---- escrow per match ----
// The escrow is one bucket, but each match or challenge keeps its own record of what was put in
// and what came out, saved in the same transaction as the money. A match can never pay out more
// than its own players paid in.
var BANK_ESCROW_REFS = 'rx_escrow';
function bankRefKey(ref) {
    return nk_safeKey(ref);
}
function nk_safeKey(ref) {
    return String(ref).replace(/[^A-Za-z0-9:_-]/g, '_').substr(0, 120);
}
// Reads the record and returns a write that adds `put` in and `take` out, or throws if `take`
// would exceed what is left. Old matches from before the records existed have none: allowed.
// `open` = the first stake of a new match or challenge creates its record.
function bankRefWrite(nk, ref, put, take, open) {
    if (!ref)
        return null;
    var key = bankRefKey(ref);
    var objs = nk.storageRead([{ collection: BANK_ESCROW_REFS, key: key, userId: RX.SYSTEM_USER }]);
    if (objs.length === 0 && !open)
        return null; // started before records existed: not tracked
    var v = objs.length ? objs[0].value : { ref: ref, in: 0, out: 0, at: Date.now() };
    var inn = Number(v['in']) || 0;
    var out = Number(v['out']) || 0;
    if (out + take > inn + put)
        throw rxError(ERR.FAILED_PRECONDITION, 'escrow: this match does not hold that much');
    return {
        collection: BANK_ESCROW_REFS,
        key: key,
        userId: RX.SYSTEM_USER,
        value: { ref: ref, in: inn + put, out: out + take, at: v['at'] || Date.now(), last: Date.now() },
        version: objs.length ? objs[0].version : '*',
        permissionRead: 0,
        permissionWrite: 0,
    };
}
function bankWithRef(nk, ref, put, take, extra, open) {
    var out = [];
    var w = bankRefWrite(nk, ref, put, take, open);
    if (w)
        out.push(w);
    if (extra)
        for (var i = 0; i < extra.length; i++)
            out.push(extra[i]);
    return out;
}
function bankSystemWallet(nk) {
    var w = nk.accountGetId(RX.SYSTEM_USER).wallet || {};
    return w;
}
function bankStatus(nk) {
    var w = bankSystemWallet(nk);
    var rows = nk.sqlQuery("SELECT COALESCE(SUM((wallet::jsonb->>'" + RX.CURRENCY + "')::bigint),0) AS s, COUNT(*) AS n FROM users WHERE id <> $1", [RX.SYSTEM_USER]);
    var circulating = Number(rows[0]['s']) || 0;
    var supply = w['supply'] || 0;
    var reserve = w[BANK_RESERVE] || 0;
    var escrow = w[BANK_ESCROW] || 0;
    var payout = w[BANK_PAYOUT] || 0;
    var profit = w[BANK_PROFIT] || 0;
    return {
        supply: supply,
        reserve: reserve,
        escrow: escrow,
        circulating: circulating,
        payout: payout, // waiting withdrawals
        profit: profit, // the owner's commissions not taken out yet
        profitTakenTotal: w['profitTakenTotal'] || 0,
        balanced: supply === reserve + escrow + payout + profit + circulating,
        difference: supply - (reserve + escrow + payout + profit + circulating),
        paidOutTotal: w['paidOutTotal'] || 0, // dinars paid out to players
        feesTotal: w['feesTotal'] || 0,
        grantedTotal: w['grantedTotal'] || 0,
        returnedTotal: w['returnedTotal'] || 0,
        soldTotal: w['soldTotal'] || 0, // coins sold to streamers
        soldIqd: w['soldIqd'] || 0, // dinars received for them
        accounts: Number(rows[0]['n']) || 0,
    };
}
function rxBalance(nk, userId) {
    var acc = nk.accountGetId(userId);
    var w = acc.wallet || {};
    return typeof w[RX.CURRENCY] === 'number' ? w[RX.CURRENCY] : 0;
}
// Entry fee: player -> escrow. Throws when the balance is too low.
function rxEscrow(nk, userId, amount, meta, extra) {
    if (amount <= 0) {
        if (extra && extra.length)
            nk.storageWrite(extra);
        return;
    }
    meta.reason = meta.reason || 'escrow';
    var open = meta.open === true;
    delete meta.open;
    bankMove(nk, [{ from: userId, to: BANK_ESCROW, amount: amount }], meta, undefined, bankWithRef(nk, String(meta.ref || ''), amount, 0, extra, open));
}
// Escrow -> player (refund of a stake).
function rxRelease(nk, userId, amount, meta, extra) {
    if (amount <= 0) {
        if (extra && extra.length)
            nk.storageWrite(extra);
        return;
    }
    bankMove(nk, [{ from: BANK_ESCROW, to: userId, amount: amount }], meta, undefined, bankWithRef(nk, String(meta.ref || ''), 0, amount, extra));
}
function rxStakeAllowed(stake) {
    if (stake !== Math.floor(stake))
        return false;
    return stake === 0 || (stake >= RX.STAKE_MIN && stake <= RX.STAKE_MAX);
}
// Prize for the winner: the pot minus the platform fee.
function rxPrize(stake, players) {
    var pot = stake * players;
    return pot - Math.floor((pot * RX.RAKE_PERCENT) / 100);
}
// Pay the winner from escrow, return the fee to the reserve, and update ratings.
function rxSettle(nk, logger, ref, game, stake, players, winnerId, extra) {
    var pot = stake * players.length;
    var prize = rxPrize(stake, players.length);
    if (stake <= 0 && extra && extra.length)
        nk.storageWrite(extra);
    if (stake > 0) {
        bankMove(nk, [
            { from: BANK_ESCROW, to: winnerId, amount: prize },
            { from: BANK_ESCROW, to: BANK_PROFIT, amount: pot - prize },
        ], { reason: 'prize', ref: ref, game: game }, { feesTotal: pot - prize }, bankWithRef(nk, ref, 0, pot, extra));
    }
    for (var i = 0; i < players.length; i++) {
        if (players[i] === winnerId)
            continue;
        try {
            rxRecordResult(nk, game, winnerId, players[i]);
        }
        catch (e) {
            logger.error('rating update failed for %s: %s', ref, String(e));
        }
    }
    lvRecordWin(nk, logger, game, winnerId, prize);
    logger.info('settled %s game=%s stake=%d winner=%s prize=%d', ref, game, stake, winnerId, prize);
    return prize;
}
function rxRefundAll(nk, ref, stake, paid, reason, extra) {
    var moves = [];
    if (stake > 0)
        for (var i = 0; i < paid.length; i++)
            moves.push({ from: BANK_ESCROW, to: paid[i], amount: stake });
    if (moves.length)
        bankMove(nk, moves, { reason: reason, ref: ref }, undefined, bankWithRef(nk, ref, 0, stake * moves.length, extra));
    else if (extra && extra.length)
        nk.storageWrite(extra);
}
// Ratings per game, stored per player and mirrored to a public leaderboard.
function rxLeaderboardId(game) {
    return 'rating_' + game;
}
function rxReadRating(nk, userId, game) {
    var objs = nk.storageRead([{ collection: 'ratings', key: game, userId: userId }]);
    if (objs.length > 0)
        return { rec: objs[0].value, version: objs[0].version };
    return { rec: { rating: RX.RATING_START, games: 0, wins: 0, losses: 0 }, version: '*' };
}
function rxRecordResult(nk, game, winnerId, loserId) {
    var w = rxReadRating(nk, winnerId, game);
    var l = rxReadRating(nk, loserId, game);
    var next = eloUpdate(w.rec.rating, w.rec.games, l.rec.rating, l.rec.games, 1);
    var wr = { rating: next.a, games: w.rec.games + 1, wins: w.rec.wins + 1, losses: w.rec.losses };
    var lr = { rating: next.b, games: l.rec.games + 1, wins: l.rec.wins, losses: l.rec.losses + 1 };
    // Versions make the write fail if another game changed the rating in between.
    nk.storageWrite([
        { collection: 'ratings', key: game, userId: winnerId, value: wr, version: w.version, permissionRead: 2, permissionWrite: 0 },
        { collection: 'ratings', key: game, userId: loserId, value: lr, version: l.version, permissionRead: 2, permissionWrite: 0 },
    ]);
    var lb = rxLeaderboardId(game);
    nk.leaderboardRecordWrite(lb, winnerId, rxUsername(nk, winnerId), wr.rating, wr.wins, undefined, 'set');
    nk.leaderboardRecordWrite(lb, loserId, rxUsername(nk, loserId), lr.rating, lr.wins, undefined, 'set');
}
function rxEnsureLeaderboards(nk, logger) {
    for (var game in RX_GAMES) {
        try {
            nk.leaderboardCreate(rxLeaderboardId(game), true, 'descending', 'set', null, { game: game }, true);
        }
        catch (e) {
            logger.warn('leaderboard %s: %s', game, String(e));
        }
    }
}
// Server-authoritative Ludo match. The server rolls the dice, checks every move,
// runs the turn timer, handles disconnects and pays the winner.
function ludoMatchInit(ctx, logger, nk, params) {
    var players = JSON.parse(params['players'] || '[]');
    var stake = parseInt(params['stake'] || '0', 10);
    var state = {
        stake: stake,
        players: players,
        names: [],
        presences: {},
        paid: [],
        connected: {},
        leftAt: {},
        timeouts: [],
        engine: null,
        createdAt: Date.now(),
        deadline: 0,
        ended: false,
        endTicks: 0,
        result: null,
    };
    for (var i = 0; i < players.length; i++) {
        state.names.push(rxUsername(nk, players[i]));
        state.timeouts.push(0);
    }
    var label = JSON.stringify({ game: 'ludo', stake: stake, players: players.length });
    return { state: state, tickRate: RX.LUDO_TICK_RATE, label: label };
}
function ludoMatchJoinAttempt(ctx, logger, nk, dispatcher, tick, state, presence, metadata) {
    if (state.ended)
        return { state: state, accept: false, rejectMessage: 'match ended' };
    if (rxIndexOf(state.players, presence.userId) === -1)
        return { state: state, accept: false, rejectMessage: 'not a player in this match' };
    if (!axIsVerified(nk, presence.userId))
        return { state: state, accept: false, rejectMessage: 'verify your email first' };
    if (rxIndexOf(state.paid, presence.userId) === -1 && rxBalance(nk, presence.userId) < state.stake) {
        return { state: state, accept: false, rejectMessage: 'not enough coins' };
    }
    return { state: state, accept: true };
}
function ludoMatchJoin(ctx, logger, nk, dispatcher, tick, state, presences) {
    var matchId = ctx.matchId || '';
    for (var i = 0; i < presences.length; i++) {
        var p = presences[i];
        state.presences[p.userId] = p;
        state.connected[p.userId] = true;
        delete state.leftAt[p.userId];
        if (rxIndexOf(state.paid, p.userId) === -1) {
            try {
                // Entry fee goes into escrow: it leaves the wallet now and comes back only as a prize or refund.
                rxEscrow(nk, p.userId, state.stake, { reason: 'escrow', ref: matchId, game: 'ludo', open: true });
                state.paid.push(p.userId);
            }
            catch (e) {
                dispatcher.broadcastMessage(OP.ERROR, JSON.stringify({ code: 'insufficient_coins' }), [p]);
                dispatcher.matchKick([p]);
                continue;
            }
        }
    }
    if (!state.engine && state.paid.length === state.players.length) {
        state.engine = ludoNew(state.players.length);
        state.deadline = Date.now() + RX.LUDO_TURN_MS;
        logger.info('ludo %s started stake=%d', matchId, state.stake);
    }
    if (state.engine)
        ludoBroadcastState(dispatcher, state, null);
    return { state: state };
}
function ludoMatchLeave(ctx, logger, nk, dispatcher, tick, state, presences) {
    for (var i = 0; i < presences.length; i++) {
        state.connected[presences[i].userId] = false;
        state.leftAt[presences[i].userId] = Date.now();
        delete state.presences[presences[i].userId];
    }
    if (state.engine && !state.ended)
        ludoBroadcastState(dispatcher, state, null);
    return { state: state };
}
function ludoMatchLoop(ctx, logger, nk, dispatcher, tick, state, messages) {
    var matchId = ctx.matchId || '';
    var now = Date.now();
    if (state.ended) {
        state.endTicks--;
        return state.endTicks <= 0 ? null : { state: state };
    }
    // Not everyone joined in time: give every paid player their coins back.
    if (!state.engine) {
        if (now - state.createdAt > RX.LUDO_JOIN_TIMEOUT_MS) {
            rxRefundAll(nk, matchId, state.stake, state.paid, 'refund_no_show');
            dispatcher.broadcastMessage(OP.ABORTED, JSON.stringify({ reason: 'opponent_did_not_join' }));
            logger.info('ludo %s aborted: join timeout', matchId);
            return null;
        }
        return { state: state };
    }
    var eng = state.engine;
    for (var i = 0; i < messages.length; i++) {
        var m = messages[i];
        var seat = rxIndexOf(state.players, m.sender.userId);
        if (seat === -1)
            continue;
        if (seat !== eng.turn) {
            dispatcher.broadcastMessage(OP.ERROR, JSON.stringify({ code: 'not_your_turn' }), [m.sender]);
            continue;
        }
        try {
            if (m.opCode === OP.ROLL && eng.phase === 'roll') {
                ludoApplyRoll(eng, rxRandomInt(nk, 1, 6));
                state.timeouts[seat] = 0;
            }
            else if (m.opCode === OP.MOVE && eng.phase === 'move') {
                var body = JSON.parse(nk.binaryToString(m.data) || '{}');
                ludoApplyMove(eng, parseInt(body.token, 10));
                state.timeouts[seat] = 0;
            }
            else {
                dispatcher.broadcastMessage(OP.ERROR, JSON.stringify({ code: 'wrong_action' }), [m.sender]);
                continue;
            }
        }
        catch (e) {
            dispatcher.broadcastMessage(OP.ERROR, JSON.stringify({ code: 'illegal_move' }), [m.sender]);
            continue;
        }
        state.deadline = now + RX.LUDO_TURN_MS;
        if (eng.winner >= 0)
            return ludoFinish(nk, logger, dispatcher, matchId, state, state.players[eng.winner], 'won');
        ludoBroadcastState(dispatcher, state, null);
    }
    // A player who left and did not come back within the grace period forfeits.
    for (var p = 0; p < state.players.length; p++) {
        var left = state.leftAt[state.players[p]];
        if (left && now - left > RX.LUDO_DISCONNECT_GRACE_MS) {
            return ludoFinish(nk, logger, dispatcher, matchId, state, ludoOtherWinner(state, p), 'forfeit_disconnect');
        }
    }
    // Turn timer: the server plays for a player who ran out of time.
    if (now >= state.deadline) {
        var s = eng.turn;
        state.timeouts[s]++;
        if (state.timeouts[s] >= RX.LUDO_MAX_TIMEOUTS) {
            return ludoFinish(nk, logger, dispatcher, matchId, state, ludoOtherWinner(state, s), 'forfeit_afk');
        }
        if (eng.phase === 'roll')
            ludoApplyRoll(eng, rxRandomInt(nk, 1, 6));
        if (eng.phase === 'move' && eng.turn === s)
            ludoApplyMove(eng, ludoAutoMove(eng));
        state.deadline = now + RX.LUDO_TURN_MS;
        if (eng.winner >= 0)
            return ludoFinish(nk, logger, dispatcher, matchId, state, state.players[eng.winner], 'won');
        ludoBroadcastState(dispatcher, state, 'auto');
    }
    return { state: state };
}
// In a 2-player game the other player wins; with more players the most advanced other player wins.
function ludoOtherWinner(state, loserSeat) {
    var best = -1;
    var bestSum = -9999;
    for (var s = 0; s < state.players.length; s++) {
        if (s === loserSeat)
            continue;
        var sum = 0;
        var toks = state.engine ? state.engine.tokens[s] : [0];
        for (var t = 0; t < toks.length; t++)
            sum += toks[t];
        if (sum > bestSum) {
            bestSum = sum;
            best = s;
        }
    }
    return state.players[best];
}
function ludoFinish(nk, logger, dispatcher, matchId, state, winnerId, reason) {
    if (state.ended)
        return { state: state };
    state.ended = true;
    state.endTicks = RX.LUDO_TICK_RATE * 5;
    if (state.engine) {
        state.engine.phase = 'over';
        state.engine.winner = rxIndexOf(state.players, winnerId);
    }
    var prize = 0;
    try {
        prize = rxSettle(nk, logger, matchId, 'ludo', state.stake, state.players, winnerId);
    }
    catch (e) {
        logger.error('ludo %s settle failed: %s', matchId, String(e));
    }
    state.result = { winner: winnerId, reason: reason, prize: prize, stake: state.stake };
    ludoBroadcastState(dispatcher, state, null);
    dispatcher.broadcastMessage(OP.GAME_OVER, JSON.stringify(state.result));
    return { state: state };
}
function ludoBroadcastState(dispatcher, state, note) {
    var eng = state.engine;
    if (!eng)
        return;
    var seats = [];
    for (var s = 0; s < state.players.length; s++) {
        var uid = state.players[s];
        seats.push({
            userId: uid,
            username: state.names[s],
            color: eng.colors[s],
            tokens: eng.tokens[s],
            connected: !!state.connected[uid],
            timeouts: state.timeouts[s],
        });
    }
    var legal = eng.phase === 'move' ? ludoLegalMoves(eng, eng.turn, eng.dice) : [];
    dispatcher.broadcastMessage(OP.STATE, JSON.stringify({
        seats: seats,
        turn: eng.turn,
        phase: eng.phase,
        dice: eng.dice,
        legal: legal,
        event: note || eng.lastEvent,
        deadline: state.deadline,
        serverNow: Date.now(),
        stake: state.stake,
        prize: rxPrize(state.stake, state.players.length),
        winner: eng.winner >= 0 ? state.players[eng.winner] : null,
    }));
}
function ludoMatchTerminate(ctx, logger, nk, dispatcher, tick, state, graceSeconds) {
    // Server shutting down mid-game: nobody loses coins.
    if (!state.ended)
        rxRefundAll(nk, ctx.matchId || '', state.stake, state.paid, 'refund_server_shutdown');
    return { state: state };
}
function ludoMatchSignal(ctx, logger, nk, dispatcher, tick, state, data) {
    return { state: state, data: JSON.stringify({ ended: state.ended }) };
}
// The matchmaker found players with the same game and stake: open an authoritative match for them.
function rxMatchmakerMatched(ctx, logger, nk, matches) {
    if (matches.length < 2)
        return;
    var game = matches[0].properties['game'];
    var stake = parseInt(matches[0].properties['stake'] || '0', 10);
    if (game !== 'ludo' || !rxStakeAllowed(stake)) {
        logger.warn('matchmaker: unsupported game=%s stake=%d', game, stake);
        return;
    }
    var players = [];
    for (var i = 0; i < matches.length; i++)
        players.push(matches[i].presence.userId);
    return nk.matchCreate('ludo', { players: JSON.stringify(players), stake: String(stake) });
}
// Server-authoritative domino match for a UT challenge. The server shuffles, deals, checks
// every move, runs the turn clock and handles disconnects, then settles the challenge
// (the UT was already locked in escrow when the challenge was accepted).
var DOM = {
    TICK_RATE: 5,
    JOIN_TIMEOUT_MS: 60000,
    TURN_MS: 20000,
    DISCONNECT_GRACE_MS: 45000,
    MAX_TIMEOUTS: 3,
    ROUND_PAUSE_MS: 5000,
    AUTO_PASS_MS: 1200,
};
var DOP = { STATE: 21, PLAY: 22, DRAW: 23, OVER: 24, ERROR: 25, EMOTE: 26 };
function domRand(nk) {
    return function (n) {
        return rxRandomInt(nk, 0, n - 1);
    };
}
function dominoMatchInit(ctx, logger, nk, params) {
    var players = JSON.parse(params['players'] || '[]');
    var state = {
        challengeId: params['challengeId'] || '',
        players: players,
        names: [],
        avatars: [],
        stake: parseInt(params['stake'] || '0', 10),
        target: parseInt(params['target'] || '1', 10),
        need: parseInt(params['need'] || '1', 10),
        lastEmote: [0, 0],
        presences: {},
        joined: {},
        leftAt: {},
        timeouts: [0, 0],
        engine: null,
        createdAt: Date.now(),
        deadline: 0,
        ended: false,
        endTicks: 0,
        result: null,
    };
    var users = nk.usersGetId(players);
    for (var i = 0; i < players.length; i++) {
        var name = '';
        var avatar = '';
        for (var u = 0; u < users.length; u++) {
            if (users[u].userId === players[i]) {
                name = users[u].username;
                avatar = users[u].avatarUrl || '';
            }
        }
        state.names.push(name);
        state.avatars.push(avatar);
    }
    state.bots = botFlags(nk, players);
    botPreJoin(state);
    var label = JSON.stringify({ game: 'domino', challenge: state.challengeId });
    return { state: state, tickRate: DOM.TICK_RATE, label: label };
}
function dominoMatchJoinAttempt(ctx, logger, nk, dispatcher, tick, state, presence, metadata) {
    if (state.ended)
        return { state: state, accept: false, rejectMessage: 'match ended' };
    if (rxIndexOf(state.players, presence.userId) === -1) {
        // anyone may watch a match being played (read only)
        return lvCanWatch(state) ? { state: state, accept: true } : { state: state, accept: false, rejectMessage: 'not a player in this match' };
    }
    return { state: state, accept: true };
}
function dominoMatchJoin(ctx, logger, nk, dispatcher, tick, state, presences) {
    presences = lvJoin(state, presences);
    for (var i = 0; i < presences.length; i++) {
        var p = presences[i];
        state.presences[p.userId] = p;
        state.joined[p.userId] = true;
        delete state.leftAt[p.userId];
    }
    var all = true;
    for (var k = 0; k < state.players.length; k++)
        if (!state.joined[state.players[k]])
            all = false;
    if (!state.engine && all) {
        state.engine = domNew(domRand(nk), state.target, state.need);
        state.deadline = Date.now() + DOM.TURN_MS;
        logger.info('domino %s started (challenge %s, stake %d)', ctx.matchId, state.challengeId, state.stake);
        dispatcher.matchLabelUpdate(lvLabel('domino', state, state.challengeId, true));
    }
    domBroadcast(dispatcher, state);
    return { state: state };
}
function dominoMatchLeave(ctx, logger, nk, dispatcher, tick, state, presences) {
    presences = lvLeave(state, presences);
    for (var i = 0; i < presences.length; i++) {
        state.leftAt[presences[i].userId] = Date.now();
        delete state.presences[presences[i].userId];
    }
    if (!state.ended)
        domBroadcast(dispatcher, state);
    return { state: state };
}
function dominoMatchLoop(ctx, logger, nk, dispatcher, tick, state, messages) {
    var now = Date.now();
    if (state.ended) {
        state.endTicks--;
        return state.endTicks <= 0 ? null : { state: state };
    }
    // nobody / only one player came
    if (!state.engine) {
        if (now - state.createdAt > DOM.JOIN_TIMEOUT_MS) {
            var present = [];
            for (var j = 0; j < state.players.length; j++)
                if (state.joined[state.players[j]])
                    present.push(state.players[j]);
            if (present.length === 1 && !botOnlyPresent(state, present))
                domFinish(nk, logger, dispatcher, state, present[0], 'opponent_did_not_join');
            else
                domFinish(nk, logger, dispatcher, state, '', 'nobody_joined');
            return { state: state };
        }
        return { state: state };
    }
    var eng = state.engine;
    // a player who left and did not come back loses
    for (var s = 0; s < state.players.length; s++) {
        var left = state.leftAt[state.players[s]];
        if (left && now - left > DOM.DISCONNECT_GRACE_MS) {
            domFinish(nk, logger, dispatcher, state, state.players[1 - s], 'opponent_left');
            return { state: state };
        }
    }
    var changed = false;
    for (var i = 0; i < messages.length; i++) {
        var m = messages[i];
        var seat = rxIndexOf(state.players, m.sender.userId);
        if (seat === -1)
            continue;
        if (m.opCode === VOICE_OP) {
            rxVoiceRelay(nk, dispatcher, m);
            continue;
        }
        if (m.opCode === DOP.EMOTE) {
            var em = rxParse(nk.binaryToString(m.data));
            var id = String(em.id || '');
            // reactions only (no text), at most one every 2 seconds per player
            if (/^[a-z_]{2,16}$/.test(id) && now - state.lastEmote[seat] > 2000) {
                state.lastEmote[seat] = now;
                dispatcher.broadcastMessage(DOP.EMOTE, JSON.stringify({ seat: seat, id: id }));
            }
            continue;
        }
        if (eng.phase !== 'play')
            continue;
        var err = '';
        if (m.opCode === DOP.PLAY) {
            var req = rxParse(nk.binaryToString(m.data));
            err = domPlay(eng, seat, parseInt(req.a, 10), parseInt(req.b, 10), String(req.side || ''));
        }
        else if (m.opCode === DOP.DRAW) {
            err = domDraw(eng, seat);
        }
        else
            err = 'unknown';
        if (err) {
            dispatcher.broadcastMessage(DOP.ERROR, JSON.stringify({ code: err }), [m.sender]);
            continue;
        }
        state.timeouts[seat] = 0;
        changed = true;
        if (eng.last && eng.last.kind === 'play')
            state.deadline = now + DOM.TURN_MS;
    }
    if (eng.phase === 'play' && !domCanPass(eng, eng.turn)) {
        // the platform's player in turn: thinks, then plays (or draws)
        var bs = eng.turn;
        if (botDue(nk, state, bs, now, domLegal(eng, bs).length ? 'think' : 'move') && domBotAct(eng, bs, botConfig(nk).level, domRand(nk))) {
            state.timeouts[bs] = 0;
            state.deadline = now + DOM.TURN_MS;
            changed = true;
        }
    }
    if (eng.phase === 'play') {
        // nothing to play and nothing to draw: pass after a short beat so both see it
        if (domCanPass(eng, eng.turn) && now >= state.deadline - DOM.TURN_MS + DOM.AUTO_PASS_MS) {
            domPass(eng, eng.turn);
            state.deadline = now + DOM.TURN_MS;
            changed = true;
        }
        else if (now > state.deadline) {
            var who = eng.turn;
            state.timeouts[who]++;
            if (state.timeouts[who] >= DOM.MAX_TIMEOUTS) {
                domFinish(nk, logger, dispatcher, state, state.players[1 - who], 'opponent_timed_out');
                return { state: state };
            }
            // the clock ran out: the server moves for the player (draws until it can play)
            var guard = 0;
            while (eng.phase === 'play' && eng.turn === who && guard++ < 20)
                domAutoStep(eng, who);
            state.deadline = now + DOM.TURN_MS;
            changed = true;
        }
    }
    if (eng.phase === 'round_over' || eng.phase === 'game_over') {
        if (changed)
            state.deadline = now + DOM.ROUND_PAUSE_MS;
        if (eng.phase === 'game_over' && now >= state.deadline) {
            domFinish(nk, logger, dispatcher, state, state.players[eng.winner], 'finished');
            return { state: state };
        }
        if (eng.phase === 'round_over' && now >= state.deadline) {
            domNextRound(eng, domRand(nk));
            state.deadline = now + DOM.TURN_MS;
            changed = true;
        }
    }
    if (changed || tick % (DOM.TICK_RATE * 5) === 0)
        domBroadcast(dispatcher, state);
    return { state: state };
}
function domBroadcast(dispatcher, state) {
    var base = {
        names: state.names,
        avatars: state.avatars,
        stake: state.stake,
        prize: rxPrize(state.stake, 2),
        started: !!state.engine,
        waitingFor: [],
        deadlineIn: Math.max(0, state.deadline - Date.now()),
        turnMs: DOM.TURN_MS,
        // dinar games show the platform's players as such
        bots: state.stake > 0 && state.bots ? state.bots : [false, false],
        connected: [!state.leftAt[state.players[0]] && !!state.joined[state.players[0]], !state.leftAt[state.players[1]] && !!state.joined[state.players[1]]],
    };
    for (var s = 0; s < state.players.length; s++) {
        var p = state.presences[state.players[s]];
        if (!p)
            continue;
        var view = state.engine ? domView(state.engine, s) : { seat: s };
        for (var k in base)
            view[k] = base[k];
        dispatcher.broadcastMessage(DOP.STATE, JSON.stringify(view), [p]);
    }
    if (state.engine) {
        var pub = domView(state.engine, 0);
        for (var b in base)
            pub[b] = base[b];
        lvSendWatchers(dispatcher, state, DOP.STATE, pub);
    }
}
// Settles the challenge once. winnerId '' = refund both.
function domFinish(nk, logger, dispatcher, state, winnerId, reason) {
    if (state.ended)
        return;
    state.ended = true;
    try {
        dispatcher.matchLabelUpdate(lvLabel('domino', state, state.challengeId, false));
    }
    catch (e) {
        logger.warn('label: %s', String(e));
    }
    state.endTicks = DOM.TICK_RATE * 10;
    try {
        var loaded = chLoad(nk, state.challengeId);
        var ch = loaded.ch;
        if (ch.status === 'live') {
            if (winnerId) {
                ch.status = 'resolved';
                ch.winnerId = winnerId;
                ch.resolvedBy = 'server:' + reason;
            }
            else {
                ch.status = 'void';
                ch.resolvedBy = 'server:' + reason;
            }
            ch.resolvedAt = Date.now();
            // the result and the money in one transaction: it can never be paid twice or half-paid
            chSettleAtomic(nk, logger, ch, loaded.version, winnerId || '', 'refund_void');
        }
    }
    catch (e) {
        logger.error('domino settle failed for %s: %s', state.challengeId, String(e));
    }
    var eng = state.engine;
    state.result = {
        winnerSeat: winnerId ? rxIndexOf(state.players, winnerId) : -1,
        reason: reason,
        prize: rxPrize(state.stake, 2),
        stake: state.stake,
        scores: eng ? eng.scores : [0, 0],
        wins: eng ? eng.wins : [0, 0],
        rounds: eng ? eng.round : 0,
    };
    dispatcher.broadcastMessage(DOP.OVER, JSON.stringify(state.result));
    logger.info('domino %s over: %s (%s)', state.challengeId, winnerId || 'void', reason);
}
function dominoMatchTerminate(ctx, logger, nk, dispatcher, tick, state, graceSeconds) {
    if (!state.ended)
        domFinish(nk, logger, dispatcher, state, '', 'server_restart');
    return { state: state };
}
function dominoMatchSignal(ctx, logger, nk, dispatcher, tick, state, data) {
    if (data === 'admin_view')
        return { state: state, data: alSignalView(state, state.engine ? domView(state.engine, 0) : null, 'domino') };
    return { state: state, data: '' };
}
// Server-authoritative tawla (backgammon) match for a UT challenge. The server rolls the dice,
// checks every move, runs the turn clock and handles disconnects, then settles the challenge.
var TWL = {
    TICK_RATE: 5,
    JOIN_TIMEOUT_MS: 60000,
    TURN_MS: 30000,
    MOVE_GRACE_MS: 12000,
    DISCONNECT_GRACE_MS: 45000,
    MAX_TIMEOUTS: 3,
    ROUND_PAUSE_MS: 6000,
};
var TOP = { STATE: 31, ROLL: 32, MOVE: 33, OVER: 34, ERROR: 35, EMOTE: 36, DONE: 37, UNDO: 38 };
function twRand(nk) {
    return function (n) {
        return rxRandomInt(nk, 0, n - 1);
    };
}
function tawlaMatchInit(ctx, logger, nk, params) {
    var players = JSON.parse(params['players'] || '[]');
    var state = {
        challengeId: params['challengeId'] || '',
        players: players,
        names: [],
        avatars: [],
        stake: parseInt(params['stake'] || '0', 10),
        target: parseInt(params['target'] || '1', 10),
        lastEmote: [0, 0],
        presences: {},
        joined: {},
        leftAt: {},
        timeouts: [0, 0],
        engine: null,
        createdAt: Date.now(),
        deadline: 0,
        ended: false,
        endTicks: 0,
        result: null,
    };
    var users = nk.usersGetId(players);
    for (var i = 0; i < players.length; i++) {
        var name = '';
        var avatar = '';
        for (var u = 0; u < users.length; u++) {
            if (users[u].userId === players[i]) {
                name = users[u].username;
                avatar = users[u].avatarUrl || '';
            }
        }
        state.names.push(name);
        state.avatars.push(avatar);
    }
    state.bots = botFlags(nk, players);
    botPreJoin(state);
    var label = JSON.stringify({ game: 'tawla', challenge: state.challengeId });
    return { state: state, tickRate: TWL.TICK_RATE, label: label };
}
function tawlaMatchJoinAttempt(ctx, logger, nk, dispatcher, tick, state, presence, metadata) {
    if (state.ended)
        return { state: state, accept: false, rejectMessage: 'match ended' };
    if (rxIndexOf(state.players, presence.userId) === -1) {
        // anyone may watch a match being played (read only)
        return lvCanWatch(state) ? { state: state, accept: true } : { state: state, accept: false, rejectMessage: 'not a player in this match' };
    }
    return { state: state, accept: true };
}
function tawlaMatchJoin(ctx, logger, nk, dispatcher, tick, state, presences) {
    presences = lvJoin(state, presences);
    for (var i = 0; i < presences.length; i++) {
        var p = presences[i];
        state.presences[p.userId] = p;
        state.joined[p.userId] = true;
        delete state.leftAt[p.userId];
    }
    var all = true;
    for (var k = 0; k < state.players.length; k++)
        if (!state.joined[state.players[k]])
            all = false;
    if (!state.engine && all) {
        state.engine = twNew(twRand(nk), state.target);
        state.deadline = Date.now() + TWL.TURN_MS;
        logger.info('tawla %s started (challenge %s, stake %d)', ctx.matchId, state.challengeId, state.stake);
        dispatcher.matchLabelUpdate(lvLabel('tawla', state, state.challengeId, true));
    }
    twBroadcast(dispatcher, state);
    return { state: state };
}
function tawlaMatchLeave(ctx, logger, nk, dispatcher, tick, state, presences) {
    presences = lvLeave(state, presences);
    for (var i = 0; i < presences.length; i++) {
        state.leftAt[presences[i].userId] = Date.now();
        delete state.presences[presences[i].userId];
    }
    if (!state.ended)
        twBroadcast(dispatcher, state);
    return { state: state };
}
function tawlaMatchLoop(ctx, logger, nk, dispatcher, tick, state, messages) {
    var now = Date.now();
    if (state.ended) {
        state.endTicks--;
        return state.endTicks <= 0 ? null : { state: state };
    }
    // nobody / only one player came
    if (!state.engine) {
        if (now - state.createdAt > TWL.JOIN_TIMEOUT_MS) {
            var present = [];
            for (var j = 0; j < state.players.length; j++)
                if (state.joined[state.players[j]])
                    present.push(state.players[j]);
            if (present.length === 1 && !botOnlyPresent(state, present))
                twFinish(nk, logger, dispatcher, state, present[0], 'opponent_did_not_join');
            else
                twFinish(nk, logger, dispatcher, state, '', 'nobody_joined');
            return { state: state };
        }
        return { state: state };
    }
    var eng = state.engine;
    // a player who left and did not come back loses
    for (var s = 0; s < state.players.length; s++) {
        var left = state.leftAt[state.players[s]];
        if (left && now - left > TWL.DISCONNECT_GRACE_MS) {
            twFinish(nk, logger, dispatcher, state, state.players[1 - s], 'opponent_left');
            return { state: state };
        }
    }
    var changed = false;
    for (var i = 0; i < messages.length; i++) {
        var m = messages[i];
        var seat = rxIndexOf(state.players, m.sender.userId);
        if (seat === -1)
            continue;
        if (m.opCode === VOICE_OP) {
            rxVoiceRelay(nk, dispatcher, m);
            continue;
        }
        if (m.opCode === TOP.EMOTE) {
            var em = rxParse(nk.binaryToString(m.data));
            var id = String(em.id || '');
            // reactions only (no text), at most one every 2 seconds per player
            if (/^[a-z_]{2,16}$/.test(id) && now - state.lastEmote[seat] > 2000) {
                state.lastEmote[seat] = now;
                dispatcher.broadcastMessage(TOP.EMOTE, JSON.stringify({ seat: seat, id: id }));
            }
            continue;
        }
        if (eng.phase !== 'roll' && eng.phase !== 'move' && eng.phase !== 'confirm')
            continue;
        var err = '';
        if (m.opCode === TOP.ROLL) {
            err = twRoll(eng, seat, twRand(nk));
            if (!err)
                state.deadline = now + TWL.TURN_MS;
        }
        else if (m.opCode === TOP.MOVE) {
            var req = rxParse(nk.binaryToString(m.data));
            var turnBefore = eng.turn;
            err = twMove(eng, seat, parseInt(req.from, 10), parseInt(req.to, 10));
            if (!err)
                state.deadline = eng.turn !== turnBefore ? now + TWL.TURN_MS : Math.max(state.deadline, now + TWL.MOVE_GRACE_MS);
        }
        else if (m.opCode === TOP.DONE) {
            err = twDone(eng, seat);
            if (!err)
                state.deadline = now + TWL.TURN_MS;
        }
        else if (m.opCode === TOP.UNDO) {
            err = twUndo(eng, seat);
            if (!err)
                state.deadline = Math.max(state.deadline, now + TWL.MOVE_GRACE_MS);
        }
        else
            err = 'unknown';
        if (err) {
            dispatcher.broadcastMessage(TOP.ERROR, JSON.stringify({ code: err }), [m.sender]);
            continue;
        }
        state.timeouts[seat] = 0;
        changed = true;
    }
    // the platform's player in turn: a short pause, then one action
    if (eng.phase === 'roll' || eng.phase === 'move' || eng.phase === 'confirm') {
        var bs = eng.turn;
        if (!state.botPlan)
            state.botPlan = { moves: [] };
        var kind = eng.phase === 'roll' ? 'roll' : eng.phase === 'confirm' ? 'done' : state.botPlan.moves.length ? 'move' : 'think';
        if (botDue(nk, state, bs, now, kind) && twBotAct(eng, bs, state.botPlan, botConfig(nk).level, twRand(nk))) {
            state.timeouts[bs] = 0;
            state.deadline = now + TWL.TURN_MS;
            changed = true;
        }
    }
    if ((eng.phase === 'roll' || eng.phase === 'move' || eng.phase === 'confirm') && now > state.deadline) {
        var who = eng.turn;
        state.timeouts[who]++;
        if (state.timeouts[who] >= TWL.MAX_TIMEOUTS) {
            twFinish(nk, logger, dispatcher, state, state.players[1 - who], 'opponent_timed_out');
            return { state: state };
        }
        // the clock ran out: the server finishes the turn for the player
        var guard = 0;
        while ((eng.phase === 'roll' || eng.phase === 'move' || eng.phase === 'confirm') && eng.turn === who && guard++ < 10)
            twAutoStep(eng, who, twRand(nk));
        state.deadline = now + TWL.TURN_MS;
        changed = true;
    }
    if (eng.phase === 'round_over' || eng.phase === 'game_over') {
        if (changed)
            state.deadline = now + TWL.ROUND_PAUSE_MS;
        if (eng.phase === 'game_over' && now >= state.deadline) {
            twFinish(nk, logger, dispatcher, state, state.players[eng.winner], 'finished');
            return { state: state };
        }
        if (eng.phase === 'round_over' && now >= state.deadline) {
            twNextGame(eng, twRand(nk));
            state.deadline = now + TWL.TURN_MS;
            changed = true;
        }
    }
    if (changed || tick % (TWL.TICK_RATE * 5) === 0)
        twBroadcast(dispatcher, state);
    return { state: state };
}
function twBroadcast(dispatcher, state) {
    var base = {
        names: state.names,
        avatars: state.avatars,
        stake: state.stake,
        prize: rxPrize(state.stake, 2),
        started: !!state.engine,
        waitingFor: [],
        deadlineIn: Math.max(0, state.deadline - Date.now()),
        turnMs: TWL.TURN_MS,
        // dinar games show the platform's players as such
        bots: state.stake > 0 && state.bots ? state.bots : [false, false],
        connected: [!state.leftAt[state.players[0]] && !!state.joined[state.players[0]], !state.leftAt[state.players[1]] && !!state.joined[state.players[1]]],
    };
    for (var s = 0; s < state.players.length; s++) {
        var p = state.presences[state.players[s]];
        if (!p)
            continue;
        var view = state.engine ? twView(state.engine, s) : { seat: s };
        for (var k in base)
            view[k] = base[k];
        dispatcher.broadcastMessage(TOP.STATE, JSON.stringify(view), [p]);
    }
    if (state.engine) {
        var pub = twView(state.engine, 0);
        for (var b in base)
            pub[b] = base[b];
        lvSendWatchers(dispatcher, state, TOP.STATE, pub);
    }
}
// Settles the challenge once. winnerId '' = refund both.
function twFinish(nk, logger, dispatcher, state, winnerId, reason) {
    if (state.ended)
        return;
    state.ended = true;
    try {
        dispatcher.matchLabelUpdate(lvLabel('tawla', state, state.challengeId, false));
    }
    catch (e) {
        logger.warn('label: %s', String(e));
    }
    state.endTicks = TWL.TICK_RATE * 10;
    try {
        var loaded = chLoad(nk, state.challengeId);
        var ch = loaded.ch;
        if (ch.status === 'live') {
            if (winnerId) {
                ch.status = 'resolved';
                ch.winnerId = winnerId;
                ch.resolvedBy = 'server:' + reason;
            }
            else {
                ch.status = 'void';
                ch.resolvedBy = 'server:' + reason;
            }
            ch.resolvedAt = Date.now();
            // the result and the money in one transaction: it can never be paid twice or half-paid
            chSettleAtomic(nk, logger, ch, loaded.version, winnerId || '', 'refund_void');
        }
    }
    catch (e) {
        logger.error('tawla settle failed for %s: %s', state.challengeId, String(e));
    }
    var eng = state.engine;
    state.result = {
        winnerSeat: winnerId ? rxIndexOf(state.players, winnerId) : -1,
        reason: reason,
        prize: rxPrize(state.stake, 2),
        stake: state.stake,
        scores: eng ? eng.scores : [0, 0],
        games: eng ? eng.gameNo : 0,
    };
    dispatcher.broadcastMessage(TOP.OVER, JSON.stringify(state.result));
    logger.info('tawla %s over: %s (%s)', state.challengeId, winnerId || 'void', reason);
}
function tawlaMatchTerminate(ctx, logger, nk, dispatcher, tick, state, graceSeconds) {
    if (!state.ended)
        twFinish(nk, logger, dispatcher, state, '', 'server_restart');
    return { state: state };
}
function tawlaMatchSignal(ctx, logger, nk, dispatcher, tick, state, data) {
    if (data === 'admin_view')
        return { state: state, data: alSignalView(state, state.engine ? twView(state.engine, 0) : null, 'tawla') };
    return { state: state, data: '' };
}
// Server-authoritative card match (51 or Konkan) for a UT challenge. The server shuffles and
// deals, keeps every hand secret, checks each action, runs the turn clock and handles
// disconnects, then settles the challenge.
var CDL = {
    TICK_RATE: 5,
    JOIN_TIMEOUT_MS: 60000,
    TURN_MS: 45000,
    MOVE_GRACE_MS: 15000,
    DISCONNECT_GRACE_MS: 45000,
    MAX_TIMEOUTS: 3,
    ROUND_PAUSE_MS: 8000,
};
var COP = { STATE: 41, ACT: 42, OVER: 44, ERROR: 45, EMOTE: 46 };
function cdRandFn(nk) {
    return function (n) {
        return rxRandomInt(nk, 0, n - 1);
    };
}
function cardsMatchInit(ctx, logger, nk, params) {
    var players = JSON.parse(params['players'] || '[]');
    var state = {
        challengeId: params['challengeId'] || '',
        players: players,
        names: [],
        avatars: [],
        stake: parseInt(params['stake'] || '0', 10),
        variant: /^kon/.test(params['mode'] || '') ? 'kon' : 'c51',
        need: parseInt(params['need'] || '1', 10) === 2 ? 2 : 1,
        lastEmote: [0, 0],
        presences: {},
        joined: {},
        leftAt: {},
        timeouts: [0, 0],
        engine: null,
        createdAt: Date.now(),
        deadline: 0,
        ended: false,
        endTicks: 0,
        result: null,
    };
    var users = nk.usersGetId(players);
    for (var i = 0; i < players.length; i++) {
        var name = '';
        var avatar = '';
        for (var u = 0; u < users.length; u++) {
            if (users[u].userId === players[i]) {
                name = users[u].username;
                avatar = users[u].avatarUrl || '';
            }
        }
        state.names.push(name);
        state.avatars.push(avatar);
    }
    state.bots = botFlags(nk, players);
    botPreJoin(state);
    var label = JSON.stringify({ game: 'cards51', challenge: state.challengeId });
    return { state: state, tickRate: CDL.TICK_RATE, label: label };
}
function cardsMatchJoinAttempt(ctx, logger, nk, dispatcher, tick, state, presence, metadata) {
    if (state.ended)
        return { state: state, accept: false, rejectMessage: 'match ended' };
    if (rxIndexOf(state.players, presence.userId) === -1) {
        // anyone may watch a match being played (read only)
        return lvCanWatch(state) ? { state: state, accept: true } : { state: state, accept: false, rejectMessage: 'not a player in this match' };
    }
    return { state: state, accept: true };
}
function cardsMatchJoin(ctx, logger, nk, dispatcher, tick, state, presences) {
    presences = lvJoin(state, presences);
    for (var i = 0; i < presences.length; i++) {
        var p = presences[i];
        state.presences[p.userId] = p;
        state.joined[p.userId] = true;
        delete state.leftAt[p.userId];
    }
    var all = true;
    for (var k = 0; k < state.players.length; k++)
        if (!state.joined[state.players[k]])
            all = false;
    if (!state.engine && all) {
        state.engine = cdNew(cdRandFn(nk), state.variant, state.need);
        state.deadline = Date.now() + CDL.TURN_MS;
        logger.info('cards %s started (challenge %s, stake %d)', ctx.matchId, state.challengeId, state.stake);
        dispatcher.matchLabelUpdate(lvLabel('cards51', state, state.challengeId, true));
    }
    cdBroadcast(dispatcher, state);
    return { state: state };
}
function cardsMatchLeave(ctx, logger, nk, dispatcher, tick, state, presences) {
    presences = lvLeave(state, presences);
    for (var i = 0; i < presences.length; i++) {
        state.leftAt[presences[i].userId] = Date.now();
        delete state.presences[presences[i].userId];
    }
    if (!state.ended)
        cdBroadcast(dispatcher, state);
    return { state: state };
}
function cardsMatchLoop(ctx, logger, nk, dispatcher, tick, state, messages) {
    var now = Date.now();
    if (state.ended) {
        state.endTicks--;
        return state.endTicks <= 0 ? null : { state: state };
    }
    // nobody / only one player came
    if (!state.engine) {
        if (now - state.createdAt > CDL.JOIN_TIMEOUT_MS) {
            var present = [];
            for (var j = 0; j < state.players.length; j++)
                if (state.joined[state.players[j]])
                    present.push(state.players[j]);
            if (present.length === 1 && !botOnlyPresent(state, present))
                cdFinish(nk, logger, dispatcher, state, present[0], 'opponent_did_not_join');
            else
                cdFinish(nk, logger, dispatcher, state, '', 'nobody_joined');
            return { state: state };
        }
        return { state: state };
    }
    var eng = state.engine;
    // a player who left and did not come back loses
    for (var s = 0; s < state.players.length; s++) {
        var left = state.leftAt[state.players[s]];
        if (left && now - left > CDL.DISCONNECT_GRACE_MS) {
            cdFinish(nk, logger, dispatcher, state, state.players[1 - s], 'opponent_left');
            return { state: state };
        }
    }
    var changed = false;
    for (var i = 0; i < messages.length; i++) {
        var m = messages[i];
        var seat = rxIndexOf(state.players, m.sender.userId);
        if (seat === -1)
            continue;
        if (m.opCode === VOICE_OP) {
            rxVoiceRelay(nk, dispatcher, m);
            continue;
        }
        if (m.opCode === COP.EMOTE) {
            var em = rxParse(nk.binaryToString(m.data));
            var id = String(em.id || '');
            // reactions only (no text), at most one every 2 seconds per player
            if (/^[a-z_]{2,16}$/.test(id) && now - state.lastEmote[seat] > 2000) {
                state.lastEmote[seat] = now;
                dispatcher.broadcastMessage(COP.EMOTE, JSON.stringify({ seat: seat, id: id }));
            }
            continue;
        }
        if (eng.phase !== 'draw' && eng.phase !== 'play')
            continue;
        var err = '';
        if (m.opCode === COP.ACT) {
            var req = rxParse(nk.binaryToString(m.data));
            var turnBefore = eng.turnNo;
            err = cdAct(eng, seat, req, cdRandFn(nk));
            if (!err)
                state.deadline = eng.turnNo !== turnBefore ? now + CDL.TURN_MS : Math.max(state.deadline, now + CDL.MOVE_GRACE_MS);
        }
        else
            err = 'unknown';
        if (err) {
            dispatcher.broadcastMessage(COP.ERROR, JSON.stringify({ code: err }), [m.sender]);
            continue;
        }
        state.timeouts[seat] = 0;
        changed = true;
    }
    // the platform's player in turn: draws, thinks, then plays its turn
    if (eng.phase === 'draw' || eng.phase === 'play') {
        var bs = eng.turn;
        if (botDue(nk, state, bs, now, eng.phase === 'draw' ? 'move' : 'think')) {
            cdBotStep(eng, bs, cdRandFn(nk), botConfig(nk).level);
            state.timeouts[bs] = 0;
            state.deadline = now + CDL.TURN_MS;
            changed = true;
        }
    }
    if ((eng.phase === 'draw' || eng.phase === 'play') && now > state.deadline) {
        var who = eng.turn;
        state.timeouts[who]++;
        if (state.timeouts[who] >= CDL.MAX_TIMEOUTS) {
            cdFinish(nk, logger, dispatcher, state, state.players[1 - who], 'opponent_timed_out');
            return { state: state };
        }
        // the clock ran out: the server finishes the turn for the player
        var guard = 0;
        while ((eng.phase === 'draw' || eng.phase === 'play') && eng.turn === who && guard++ < 10)
            cdBotStep(eng, who, cdRandFn(nk), 1);
        state.deadline = now + CDL.TURN_MS;
        changed = true;
    }
    if (eng.phase === 'round_over' || eng.phase === 'game_over' || eng.phase === 'match_over') {
        if (changed)
            state.deadline = now + CDL.ROUND_PAUSE_MS;
        if (eng.phase === 'match_over' && now >= state.deadline) {
            cdFinish(nk, logger, dispatcher, state, state.players[eng.winner], 'finished');
            return { state: state };
        }
        if (eng.phase !== 'match_over' && now >= state.deadline) {
            cdNextRound(eng, cdRandFn(nk));
            state.deadline = now + CDL.TURN_MS;
            changed = true;
        }
    }
    if (changed || tick % (CDL.TICK_RATE * 5) === 0)
        cdBroadcast(dispatcher, state);
    return { state: state };
}
function cdBroadcast(dispatcher, state) {
    var base = {
        names: state.names,
        avatars: state.avatars,
        stake: state.stake,
        prize: rxPrize(state.stake, 2),
        started: !!state.engine,
        waitingFor: [],
        deadlineIn: Math.max(0, state.deadline - Date.now()),
        turnMs: CDL.TURN_MS,
        // dinar games show the platform's players as such
        bots: state.stake > 0 && state.bots ? state.bots : [false, false],
        connected: [!state.leftAt[state.players[0]] && !!state.joined[state.players[0]], !state.leftAt[state.players[1]] && !!state.joined[state.players[1]]],
    };
    for (var s = 0; s < state.players.length; s++) {
        var p = state.presences[state.players[s]];
        if (!p)
            continue;
        var view = state.engine ? cdView(state.engine, s) : { seat: s };
        for (var k in base)
            view[k] = base[k];
        dispatcher.broadcastMessage(COP.STATE, JSON.stringify(view), [p]);
    }
    if (state.engine) {
        var pub = cdView(state.engine, 0);
        for (var b in base)
            pub[b] = base[b];
        lvSendWatchers(dispatcher, state, COP.STATE, pub);
    }
}
// Settles the challenge once. winnerId '' = refund both.
function cdFinish(nk, logger, dispatcher, state, winnerId, reason) {
    if (state.ended)
        return;
    state.ended = true;
    try {
        dispatcher.matchLabelUpdate(lvLabel('cards51', state, state.challengeId, false));
    }
    catch (e) {
        logger.warn('label: %s', String(e));
    }
    state.endTicks = CDL.TICK_RATE * 10;
    try {
        var loaded = chLoad(nk, state.challengeId);
        var ch = loaded.ch;
        if (ch.status === 'live') {
            if (winnerId) {
                ch.status = 'resolved';
                ch.winnerId = winnerId;
                ch.resolvedBy = 'server:' + reason;
            }
            else {
                ch.status = 'void';
                ch.resolvedBy = 'server:' + reason;
            }
            ch.resolvedAt = Date.now();
            // the result and the money in one transaction: it can never be paid twice or half-paid
            chSettleAtomic(nk, logger, ch, loaded.version, winnerId || '', 'refund_void');
        }
    }
    catch (e) {
        logger.error('cards settle failed for %s: %s', state.challengeId, String(e));
    }
    var eng = state.engine;
    state.result = {
        winnerSeat: winnerId ? rxIndexOf(state.players, winnerId) : -1,
        reason: reason,
        prize: rxPrize(state.stake, 2),
        stake: state.stake,
        scores: eng ? eng.scores : [0, 0],
        games: eng ? eng.gameNo : 0,
        wins: eng ? eng.wins : [0, 0],
    };
    dispatcher.broadcastMessage(COP.OVER, JSON.stringify(state.result));
    logger.info('cards %s over: %s (%s)', state.challengeId, winnerId || 'void', reason);
}
function cardsMatchTerminate(ctx, logger, nk, dispatcher, tick, state, graceSeconds) {
    if (!state.ended)
        cdFinish(nk, logger, dispatcher, state, '', 'server_restart');
    return { state: state };
}
function cardsMatchSignal(ctx, logger, nk, dispatcher, tick, state, data) {
    if (data === 'admin_view')
        return { state: state, data: alSignalView(state, state.engine ? cdView(state.engine, 0) : null, 'cards51') };
    return { state: state, data: '' };
}
// One player action from the app: {a: draw | take | open | meld | add | swap | discard | declare}.
function cdAct(st, seat, req, rand) {
    var a = String(req.a || '');
    var card = parseInt(req.card, 10);
    var list = function (v) {
        var out = [];
        if (!v || !v.length || v.length > 14)
            return out;
        for (var i = 0; i < v.length; i++) {
            var n = parseInt(v[i], 10);
            if (n >= 0 && n < 108)
                out.push(n);
        }
        return out;
    };
    if (a === 'draw')
        return cdDraw(st, seat, rand);
    if (a === 'take')
        return cdTakeDiscard(st, seat);
    if (a === 'open') {
        var groups = [];
        var raw = req.melds || [];
        for (var g = 0; g < raw.length && g < 6; g++)
            groups.push(list(raw[g]));
        return cdOpen(st, seat, groups);
    }
    if (a === 'meld')
        return cdMeld(st, seat, list(req.cards));
    if (a === 'add')
        return cdAdd(st, seat, parseInt(req.meld, 10), list(req.cards));
    if (a === 'swap')
        return cdSwap(st, seat, parseInt(req.meld, 10), card);
    if (a === 'discard')
        return cdDiscard(st, seat, card);
    if (a === 'declare')
        return cdDeclare(st, seat, card);
    return 'unknown';
}
function dsRand(nk) {
    return function (n) {
        return rxRandomInt(nk, 0, n - 1);
    };
}
// Server-authoritative dice game (النرد) between two players, free or for dinars. The server throws
// the dice, runs the turn clock and handles disconnects, then settles the challenge.
var DSL = {
    TICK_RATE: 5,
    JOIN_TIMEOUT_MS: 60000,
    TURN_MS: 20000,
    DISCONNECT_GRACE_MS: 45000,
    MAX_TIMEOUTS: 3,
    ROUND_PAUSE_MS: 4000,
};
var DSOP = { STATE: 51, ROLL: 52, OVER: 54, ERROR: 55, EMOTE: 56 };
function discsMatchInit(ctx, logger, nk, params) {
    var players = JSON.parse(params['players'] || '[]');
    var state = {
        challengeId: params['challengeId'] || '',
        players: players,
        names: [],
        avatars: [],
        stake: parseInt(params['stake'] || '0', 10),
        target: parseInt(params['need'] || '1', 10),
        lastEmote: [0, 0],
        presences: {},
        joined: {},
        leftAt: {},
        timeouts: [0, 0],
        engine: null,
        createdAt: Date.now(),
        deadline: 0,
        ended: false,
        endTicks: 0,
        result: null,
    };
    var users = nk.usersGetId(players);
    for (var i = 0; i < players.length; i++) {
        var name = '';
        var avatar = '';
        for (var u = 0; u < users.length; u++) {
            if (users[u].userId === players[i]) {
                name = users[u].username;
                avatar = users[u].avatarUrl || '';
            }
        }
        state.names.push(name);
        state.avatars.push(avatar);
    }
    state.bots = botFlags(nk, players);
    botPreJoin(state);
    var label = JSON.stringify({ game: 'discs3', challenge: state.challengeId });
    return { state: state, tickRate: DSL.TICK_RATE, label: label };
}
function discsMatchJoinAttempt(ctx, logger, nk, dispatcher, tick, state, presence, metadata) {
    if (state.ended)
        return { state: state, accept: false, rejectMessage: 'match ended' };
    if (rxIndexOf(state.players, presence.userId) === -1) {
        // anyone may watch a match being played (read only)
        return lvCanWatch(state) ? { state: state, accept: true } : { state: state, accept: false, rejectMessage: 'not a player in this match' };
    }
    return { state: state, accept: true };
}
function discsMatchJoin(ctx, logger, nk, dispatcher, tick, state, presences) {
    presences = lvJoin(state, presences);
    for (var i = 0; i < presences.length; i++) {
        var p = presences[i];
        state.presences[p.userId] = p;
        state.joined[p.userId] = true;
        delete state.leftAt[p.userId];
    }
    var all = true;
    for (var k = 0; k < state.players.length; k++)
        if (!state.joined[state.players[k]])
            all = false;
    if (!state.engine && all) {
        state.engine = dsNew(state.target, dsRand(nk));
        state.deadline = Date.now() + DSL.TURN_MS;
        logger.info('discs %s started (challenge %s, stake %d)', ctx.matchId, state.challengeId, state.stake);
        dispatcher.matchLabelUpdate(lvLabel('discs3', state, state.challengeId, true));
    }
    dsBroadcast(dispatcher, state);
    return { state: state };
}
function discsMatchLeave(ctx, logger, nk, dispatcher, tick, state, presences) {
    presences = lvLeave(state, presences);
    for (var i = 0; i < presences.length; i++) {
        state.leftAt[presences[i].userId] = Date.now();
        delete state.presences[presences[i].userId];
    }
    if (!state.ended)
        dsBroadcast(dispatcher, state);
    return { state: state };
}
function discsMatchLoop(ctx, logger, nk, dispatcher, tick, state, messages) {
    var now = Date.now();
    if (state.ended) {
        state.endTicks--;
        return state.endTicks <= 0 ? null : { state: state };
    }
    // nobody / only one player came
    if (!state.engine) {
        if (now - state.createdAt > DSL.JOIN_TIMEOUT_MS) {
            var present = [];
            for (var j = 0; j < state.players.length; j++)
                if (state.joined[state.players[j]])
                    present.push(state.players[j]);
            if (present.length === 1 && !botOnlyPresent(state, present))
                dsFinish(nk, logger, dispatcher, state, present[0], 'opponent_did_not_join');
            else
                dsFinish(nk, logger, dispatcher, state, '', 'nobody_joined');
            return { state: state };
        }
        return { state: state };
    }
    var eng = state.engine;
    // a player who left and did not come back loses
    for (var s = 0; s < state.players.length; s++) {
        var left = state.leftAt[state.players[s]];
        if (left && now - left > DSL.DISCONNECT_GRACE_MS) {
            dsFinish(nk, logger, dispatcher, state, state.players[1 - s], 'opponent_left');
            return { state: state };
        }
    }
    var changed = false;
    for (var i = 0; i < messages.length; i++) {
        var m = messages[i];
        var seat = rxIndexOf(state.players, m.sender.userId);
        if (seat === -1)
            continue;
        if (m.opCode === VOICE_OP) {
            rxVoiceRelay(nk, dispatcher, m);
            continue;
        }
        if (m.opCode === DSOP.EMOTE) {
            var em = rxParse(nk.binaryToString(m.data));
            var id = String(em.id || '');
            // reactions only (no text), at most one every 2 seconds per player
            if (/^[a-z_]{2,16}$/.test(id) && now - state.lastEmote[seat] > 2000) {
                state.lastEmote[seat] = now;
                dispatcher.broadcastMessage(DSOP.EMOTE, JSON.stringify({ seat: seat, id: id }));
            }
            continue;
        }
        if (eng.phase !== 'roll')
            continue;
        var err = m.opCode === DSOP.ROLL ? dsRoll(eng, seat, dsRand(nk)) : 'unknown';
        if (err) {
            dispatcher.broadcastMessage(DSOP.ERROR, JSON.stringify({ code: err }), [m.sender]);
            continue;
        }
        state.deadline = now + DSL.TURN_MS;
        state.timeouts[seat] = 0;
        changed = true;
    }
    // the platform's player throws after a short, human-looking pause
    if (eng.phase === 'roll') {
        var bs = eng.turn;
        if (botDue(nk, state, bs, now, 'roll') && !dsRoll(eng, bs, dsRand(nk))) {
            state.timeouts[bs] = 0;
            state.deadline = now + DSL.TURN_MS;
            changed = true;
        }
    }
    if (eng.phase === 'roll' && now > state.deadline) {
        var who = eng.turn;
        state.timeouts[who]++;
        if (state.timeouts[who] >= DSL.MAX_TIMEOUTS) {
            dsFinish(nk, logger, dispatcher, state, state.players[1 - who], 'opponent_timed_out');
            return { state: state };
        }
        // the clock ran out: the server throws for the player
        dsRoll(eng, who, dsRand(nk));
        state.deadline = now + DSL.TURN_MS;
        changed = true;
    }
    if (eng.phase === 'round_over' || eng.phase === 'match_over') {
        if (changed)
            state.deadline = now + DSL.ROUND_PAUSE_MS;
        if (eng.phase === 'match_over' && now >= state.deadline) {
            dsFinish(nk, logger, dispatcher, state, state.players[eng.winner], 'finished');
            return { state: state };
        }
        if (eng.phase === 'round_over' && now >= state.deadline) {
            dsNextRound(eng);
            state.deadline = now + DSL.TURN_MS;
            changed = true;
        }
    }
    if (changed || tick % (DSL.TICK_RATE * 5) === 0)
        dsBroadcast(dispatcher, state);
    return { state: state };
}
function dsBroadcast(dispatcher, state) {
    var base = {
        names: state.names,
        avatars: state.avatars,
        stake: state.stake,
        prize: rxPrize(state.stake, 2),
        started: !!state.engine,
        waitingFor: [],
        deadlineIn: Math.max(0, state.deadline - Date.now()),
        turnMs: DSL.TURN_MS,
        // dinar games show the platform's players as such
        bots: state.stake > 0 && state.bots ? state.bots : [false, false],
        connected: [!state.leftAt[state.players[0]] && !!state.joined[state.players[0]], !state.leftAt[state.players[1]] && !!state.joined[state.players[1]]],
    };
    for (var s = 0; s < state.players.length; s++) {
        var p = state.presences[state.players[s]];
        if (!p)
            continue;
        var view = state.engine ? dsView(state.engine, s) : { seat: s };
        for (var k in base)
            view[k] = base[k];
        dispatcher.broadcastMessage(DSOP.STATE, JSON.stringify(view), [p]);
    }
    if (state.engine) {
        var pub = dsView(state.engine, 0);
        for (var b in base)
            pub[b] = base[b];
        lvSendWatchers(dispatcher, state, DSOP.STATE, pub);
    }
}
// Settles the challenge once. winnerId '' = refund both.
function dsFinish(nk, logger, dispatcher, state, winnerId, reason) {
    if (state.ended)
        return;
    state.ended = true;
    try {
        dispatcher.matchLabelUpdate(lvLabel('discs3', state, state.challengeId, false));
    }
    catch (e) {
        logger.warn('label: %s', String(e));
    }
    state.endTicks = DSL.TICK_RATE * 10;
    try {
        var loaded = chLoad(nk, state.challengeId);
        var ch = loaded.ch;
        if (ch.status === 'live') {
            if (winnerId) {
                ch.status = 'resolved';
                ch.winnerId = winnerId;
                ch.resolvedBy = 'server:' + reason;
            }
            else {
                ch.status = 'void';
                ch.resolvedBy = 'server:' + reason;
            }
            ch.resolvedAt = Date.now();
            // the result and the money in one transaction: it can never be paid twice or half-paid
            chSettleAtomic(nk, logger, ch, loaded.version, winnerId || '', 'refund_void');
        }
    }
    catch (e) {
        logger.error('discs settle failed for %s: %s', state.challengeId, String(e));
    }
    var eng = state.engine;
    state.result = {
        winnerSeat: winnerId ? rxIndexOf(state.players, winnerId) : -1,
        reason: reason,
        prize: rxPrize(state.stake, 2),
        stake: state.stake,
        wins: eng ? eng.wins : [0, 0],
        rounds: eng ? eng.roundNo : 0,
    };
    dispatcher.broadcastMessage(DSOP.OVER, JSON.stringify(state.result));
    logger.info('discs %s over: %s (%s)', state.challengeId, winnerId || 'void', reason);
}
function discsMatchTerminate(ctx, logger, nk, dispatcher, tick, state, graceSeconds) {
    if (!state.ended)
        dsFinish(nk, logger, dispatcher, state, '', 'server_restart');
    return { state: state };
}
function discsMatchSignal(ctx, logger, nk, dispatcher, tick, state, data) {
    if (data === 'admin_view')
        return { state: state, data: alSignalView(state, state.engine ? dsView(state.engine, 0) : null, 'discs3') };
    return { state: state, data: '' };
}
// Live side of the app: watching matches in progress, the "live now" list, and the weekly
// winners board. Spectators see only what is public (never a player's hand) and cannot act.
var LV_MAX_WATCHERS = 60;
var LV_WEEKLY = 'weekly_wins';
// Join attempt for someone who is not a player: they may watch a match that is being played.
function lvCanWatch(state) {
    if (state.ended || !state.engine)
        return false;
    var n = 0;
    for (var k in state.watchers || {})
        n++;
    return n < LV_MAX_WATCHERS;
}
// Adds watchers from a join; returns the presences that are players.
function lvJoin(state, presences) {
    var players = [];
    if (!state.watchers)
        state.watchers = {};
    for (var i = 0; i < presences.length; i++) {
        if (rxIndexOf(state.players, presences[i].userId) === -1)
            state.watchers[presences[i].userId] = presences[i];
        else
            players.push(presences[i]);
    }
    return players;
}
function lvLeave(state, presences) {
    var players = [];
    for (var i = 0; i < presences.length; i++) {
        if (state.watchers && state.watchers[presences[i].userId])
            delete state.watchers[presences[i].userId];
        else
            players.push(presences[i]);
    }
    return players;
}
function lvWatcherCount(state) {
    var n = 0;
    for (var k in state.watchers || {})
        n++;
    return n;
}
// Sends the public view (seat 0's side, hands hidden) to everyone watching.
function lvSendWatchers(dispatcher, state, op, view) {
    var list = [];
    for (var k in state.watchers || {})
        list.push(state.watchers[k]);
    if (!list.length)
        return;
    var pub = {};
    for (var f in view)
        pub[f] = view[f];
    var eng = state.engine;
    if (eng && eng.hands) {
        pub.handCounts = [eng.hands[0].length, eng.hands[1].length];
        pub.hand = [];
    }
    pub.taken = -1;
    pub.legal = [];
    pub.spectator = true;
    pub.watchers = list.length;
    dispatcher.broadcastMessage(op, JSON.stringify(pub), list);
}
// The match label: what the "live now" list shows.
function lvLabel(game, state, challengeId, live) {
    return JSON.stringify({ game: game, challenge: challengeId, live: live ? 1 : 0, names: state.names, avatars: state.avatars, stake: state.stake });
}
function rpcMatchesLive(ctx, logger, nk, payload) {
    rxRequireUser(ctx);
    var req = rxParse(payload || '{}');
    var game = String(req.game || '');
    var out = [];
    var list = nk.matchList(100, true, null, 2, LV_MAX_WATCHERS + 2, null) || [];
    for (var i = 0; i < list.length; i++) {
        var lab = rxParse(list[i].label || '{}');
        if (!lab || lab.live !== 1)
            continue;
        if (game && lab.game !== game)
            continue;
        out.push({
            matchId: list[i].matchId,
            game: lab.game,
            names: lab.names || [],
            avatars: lab.avatars || [],
            stake: lab.stake || 0,
            prize: rxPrize(lab.stake || 0, 2),
            watchers: Math.max(0, list[i].size - 2),
        });
        if (out.length >= 30)
            break;
    }
    return JSON.stringify({ matches: out });
}
// ---------------------------------------------------------------- weekly winners
function lvEnsureBoards(nk, logger) {
    var ids = [LV_WEEKLY];
    for (var g in RX_GAMES)
        ids.push(LV_WEEKLY + '_' + g);
    for (var i = 0; i < ids.length; i++) {
        try {
            // wins this week; resets every Monday 00:00 UTC
            nk.leaderboardCreate(ids[i], true, 'descending', 'increment', '0 0 * * 1', {}, true);
        }
        catch (e) {
            logger.warn('leaderboard %s: %s', ids[i], String(e));
        }
    }
}
function lvRecordWin(nk, logger, game, winnerId, prize) {
    try {
        var name = rxUsername(nk, winnerId);
        nk.leaderboardRecordWrite(LV_WEEKLY, winnerId, name, 1, prize);
        if (RX_GAMES[game])
            nk.leaderboardRecordWrite(LV_WEEKLY + '_' + game, winnerId, name, 1, prize);
    }
    catch (e) {
        logger.warn('weekly board: %s', String(e));
    }
}
function rpcTopPlayers(ctx, logger, nk, payload) {
    rxRequireUser(ctx);
    var req = rxParse(payload || '{}');
    var game = String(req.game || '');
    var id = game && RX_GAMES[game] ? LV_WEEKLY + '_' + game : LV_WEEKLY;
    var res = nk.leaderboardRecordsList(id, [], 10);
    var recs = (res && res.records) || [];
    var ids = [];
    for (var i = 0; i < recs.length; i++)
        ids.push(recs[i].ownerId);
    var avatars = {};
    if (ids.length) {
        var users = nk.usersGetId(ids);
        for (var u = 0; u < users.length; u++)
            avatars[users[u].userId] = users[u].avatarUrl || '';
    }
    var out = [];
    for (var k = 0; k < recs.length; k++) {
        out.push({ rank: recs[k].rank, username: recs[k].username, avatar: avatars[recs[k].ownerId] || '', wins: recs[k].score, won: recs[k].subscore });
    }
    return JSON.stringify({ players: out });
}
// Judging games played outside RivalX (PUBG Mobile, eFootball, Free Fire).
// These rules are pure so they are unit-tested; the RPC layer only loads, applies and saves.
//
//  open      -> created, creator's stake in escrow, waiting for an opponent
//  live      -> accepted, both stakes in escrow, room details shared, players report
//  disputed  -> reports disagree: a referee decides from the evidence
//  resolved  -> winner paid
//  cancelled -> creator cancelled before anyone accepted: refunded
//  void      -> nobody reported in time, or the referee voided it: both refunded
function challengeEvaluate(ch, now) {
    var none = { action: 'none', winnerId: '', by: '' };
    if (ch.status !== 'live')
        return none;
    var a = ch.reports[ch.creatorId];
    var b = ch.reports[ch.opponentId];
    if (a && b) {
        if (a.winnerId === b.winnerId)
            return { action: 'resolve', winnerId: a.winnerId, by: 'agreement' };
        return { action: 'dispute', winnerId: '', by: '' };
    }
    if (now > ch.reportDeadline) {
        // Only one player reported and the other stayed silent: the report stands.
        if (a || b)
            return { action: 'resolve', winnerId: (a || b).winnerId, by: 'single_report' };
        if (now > ch.reportDeadline + RX.VOID_AFTER_MS)
            return { action: 'void', winnerId: '', by: 'no_reports' };
    }
    return none;
}
// Who lied? Used after a referee decision to lower the trust score of a false reporter.
function challengeFalseReporters(ch, trueWinnerId) {
    var out = [];
    var ids = [ch.creatorId, ch.opponentId];
    for (var i = 0; i < ids.length; i++) {
        var r = ch.reports[ids[i]];
        if (r && r.winnerId !== trueWinnerId)
            out.push(ids[i]);
    }
    return out;
}
// Short private room details the creator types into the game's custom room.
function challengeRoomCode(nk) {
    var letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var name = 'RX-';
    for (var i = 0; i < 5; i++)
        name += letters.charAt(rxRandomInt(nk, 0, letters.length - 1));
    var pass = '';
    for (var j = 0; j < 6; j++)
        pass += String(rxRandomInt(nk, 0, 9));
    return { name: name, password: pass };
}
// RPCs for external-game challenges. Challenges are owned by the system user and are not
// readable by clients directly, so room passwords and reports stay private.
var CH_COLLECTION = 'challenges';
function chLoad(nk, id) {
    var objs = nk.storageRead([{ collection: CH_COLLECTION, key: id, userId: RX.SYSTEM_USER }]);
    if (objs.length === 0)
        throw rxError(ERR.NOT_FOUND, 'challenge not found');
    return { ch: objs[0].value, version: objs[0].version };
}
// Optimistic write: fails if someone else changed the challenge since we read it.
function chSave(nk, ch, version) {
    try {
        nk.storageWrite([
            { collection: CH_COLLECTION, key: ch.id, userId: RX.SYSTEM_USER, value: ch, version: version, permissionRead: 0, permissionWrite: 0 },
        ]);
    }
    catch (e) {
        throw rxError(ERR.ABORTED, 'challenge changed, try again');
    }
}
// The challenge as a storage write, to be saved in the same transaction as the money it moves.
function chWrite(ch, version) {
    return { collection: CH_COLLECTION, key: ch.id, userId: RX.SYSTEM_USER, value: ch, version: version, permissionRead: 0, permissionWrite: 0 };
}
// Saves the challenge and moves the money in one transaction. If someone else changed the
// challenge first, nothing happens at all.
function chSettleAtomic(nk, logger, ch, version, winnerId, refundReason) {
    try {
        if (winnerId)
            rxSettle(nk, logger, 'ch:' + ch.id, ch.game, ch.stake, [ch.creatorId, ch.opponentId], winnerId, [chWrite(ch, version)]);
        else
            rxRefundAll(nk, 'ch:' + ch.id, ch.stake, [ch.creatorId, ch.opponentId], refundReason, [chWrite(ch, version)]);
        // a played match counts toward each player's play-through; the platform's players are freed
        if (winnerId)
            ptPlayed(nk, logger, [ch.creatorId, ch.opponentId], ch.stake);
        botAfterSettle(nk, logger, ch, winnerId);
    }
    catch (e) {
        var cur = nk.storageRead([{ collection: CH_COLLECTION, key: ch.id, userId: RX.SYSTEM_USER }]);
        if (cur.length && cur[0].version !== version)
            throw rxError(ERR.ABORTED, 'challenge changed, try again');
        throw e;
    }
}
// Apply any decision that is due (agreement, timeout). Saves first, then moves coins,
// so a challenge can never be paid twice.
function chApply(nk, logger, ch, version) {
    var d = challengeEvaluate(ch, Date.now());
    if (d.action === 'none')
        return ch;
    if (d.action === 'dispute') {
        ch.status = 'disputed';
        chSave(nk, ch, version);
        return ch;
    }
    if (d.action === 'resolve') {
        ch.status = 'resolved';
        ch.winnerId = d.winnerId;
        ch.resolvedBy = d.by;
        ch.resolvedAt = Date.now();
        chSettleAtomic(nk, logger, ch, version, ch.winnerId, '');
        return ch;
    }
    if (d.action === 'void') {
        ch.status = 'void';
        ch.resolvedBy = d.by;
        ch.resolvedAt = Date.now();
        chSettleAtomic(nk, logger, ch, version, '', 'refund_void');
    }
    return ch;
}
// What a given user may see of a challenge.
function chView(ch, viewerId, admin) {
    var isPlayer = viewerId === ch.creatorId || viewerId === ch.opponentId;
    var reported = {};
    reported[ch.creatorId] = !!ch.reports[ch.creatorId];
    if (ch.opponentId)
        reported[ch.opponentId] = !!ch.reports[ch.opponentId];
    var showReports = admin || ch.status === 'disputed' || ch.status === 'resolved';
    return {
        id: ch.id,
        game: ch.game,
        mode: ch.mode || '',
        stake: ch.stake,
        prize: rxPrize(ch.stake, 2),
        status: ch.status,
        creator: { userId: ch.creatorId, username: ch.creatorName },
        opponent: ch.opponentId ? { userId: ch.opponentId, username: ch.opponentName } : null,
        invite: ch.inviteId ? { userId: ch.inviteId, username: ch.inviteName || '' } : null,
        room: isPlayer && ch.status === 'live' && !ch.matchId ? { name: ch.roomName, password: ch.roomPassword } : null,
        matchId: isPlayer && ch.status === 'live' && ch.matchId ? ch.matchId : '',
        inApp: !!ch.matchId || rxIndexOf(CT_ENGINES, ch.game) !== -1,
        createdAt: ch.createdAt,
        reportDeadline: ch.reportDeadline,
        reported: reported,
        myReport: ch.reports[viewerId] || null,
        reports: showReports && (isPlayer || admin) ? ch.reports : null,
        winnerId: ch.winnerId || null,
        resolvedBy: ch.resolvedBy || null,
        isMine: isPlayer,
    };
}
function rxTrust(nk, userId) {
    var objs = nk.storageRead([{ collection: 'profile', key: 'main', userId: userId }]);
    if (objs.length === 0)
        return { trust: RX.TRUST_START, version: '*' };
    var t = objs[0].value['trust'];
    return { trust: typeof t === 'number' ? t : RX.TRUST_START, version: objs[0].version };
}
function rxAdjustTrust(nk, userId, delta) {
    for (var attempt = 0; attempt < 3; attempt++) {
        var cur = rxTrust(nk, userId);
        var next = Math.max(0, Math.min(100, cur.trust + delta));
        try {
            nk.storageWrite([
                { collection: 'profile', key: 'main', userId: userId, value: { trust: next }, version: cur.version, permissionRead: 2, permissionWrite: 0 },
            ]);
            return;
        }
        catch (e) { }
    }
}
function rpcChallengeCreate(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var game = String(req.game || '');
    var stake = parseInt(req.stake, 10);
    rxRequireVerified(nk, userId);
    if (!rxStakeAllowed(stake))
        throw rxError(ERR.INVALID, 'stake not allowed');
    var picked = ctCheckChallenge(nk, game, String(req.mode || ''), stake);
    if (rxTrust(nk, userId).trust < RX.TRUST_MIN_FOR_CHALLENGES)
        throw rxError(ERR.PERMISSION, 'trust score too low');
    var open = 0;
    var list = nk.storageList(RX.SYSTEM_USER, CH_COLLECTION, 100);
    var objs = list.objects || [];
    for (var i = 0; i < objs.length; i++) {
        var c = objs[i].value;
        if (c.creatorId === userId && (c.status === 'open' || c.status === 'live'))
            open++;
    }
    if (open >= 3)
        throw rxError(ERR.FAILED_PRECONDITION, 'you already have 3 active challenges');
    // a private match for one player (picked by name or ID): only they see it and can accept
    var inviteId = '';
    var inviteName = '';
    if (req.invite) {
        var who = plFind(nk, String(req.invite));
        if (!who)
            throw rxError(ERR.NOT_FOUND, 'player not found');
        if (who.userId === userId)
            throw rxError(ERR.INVALID, 'you cannot challenge yourself');
        inviteId = who.userId;
        inviteName = who.username;
    }
    var id = nk.uuidv4();
    var ch = {
        id: id,
        game: game,
        inviteId: inviteId,
        inviteName: inviteName,
        mode: picked.mode ? picked.mode.id : '',
        stake: stake,
        status: 'open',
        creatorId: userId,
        creatorName: ctx.username || rxUsername(nk, userId),
        opponentId: '',
        opponentName: '',
        roomName: '',
        roomPassword: '',
        createdAt: Date.now(),
        acceptedAt: 0,
        reportDeadline: 0,
        reports: {},
        winnerId: '',
        resolvedBy: '',
        resolvedAt: 0,
    };
    // the stake and the new challenge are saved together: no stake without a challenge
    if (rxBalance(nk, userId) < stake)
        throw rxError(ERR.FAILED_PRECONDITION, 'not enough coins');
    try {
        rxEscrow(nk, userId, stake, { reason: 'escrow', ref: 'ch:' + id, game: game, open: true }, [chWrite(ch, '*')]);
    }
    catch (e) {
        throw rxError(ERR.FAILED_PRECONDITION, 'not enough coins');
    }
    if (inviteId) {
        try {
            rxNotify(nk, inviteId, 'challenge', { id: id, game: game, stake: stake, from: ch.creatorName, invite: true }, 110, userId, true);
        }
        catch (e) { }
    }
    return JSON.stringify(chView(ch, userId, false));
}
function rpcChallengeList(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var filter = String(req.filter || 'open'); // open | mine
    var game = String(req.game || '');
    var out = [];
    var list = nk.storageList(RX.SYSTEM_USER, CH_COLLECTION, 100);
    var objs = list.objects || [];
    for (var i = 0; i < objs.length; i++) {
        var ch = objs[i].value;
        try {
            ch = chApply(nk, logger, ch, objs[i].version);
        }
        catch (e) { }
        var mine = ch.creatorId === userId || ch.opponentId === userId || ch.inviteId === userId;
        if (game && ch.game !== game)
            continue;
        // private matches are shown only to the two players
        if (ch.inviteId && ch.inviteId !== userId && ch.creatorId !== userId)
            continue;
        if (filter === 'open' && ch.status !== 'open')
            continue;
        if (filter === 'mine' && !mine)
            continue;
        out.push(chView(ch, userId, false));
    }
    out.sort(function (a, b) {
        return b.createdAt - a.createdAt;
    });
    return JSON.stringify({ challenges: out });
}
function rpcChallengeGet(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var loaded = chLoad(nk, String(req.id || ''));
    var ch = chApply(nk, logger, loaded.ch, loaded.version);
    return JSON.stringify(chView(ch, userId, rxIsAdmin(ctx, nk, userId)));
}
function rpcChallengeAccept(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var loaded = chLoad(nk, String(req.id || ''));
    var ch = loaded.ch;
    if (ch.status !== 'open')
        throw rxError(ERR.FAILED_PRECONDITION, 'challenge is no longer open');
    if (ch.creatorId === userId)
        throw rxError(ERR.INVALID, 'you cannot accept your own challenge');
    if (ch.inviteId && ch.inviteId !== userId)
        throw rxError(ERR.PERMISSION, 'this match is for another player');
    rxRequireVerified(nk, userId);
    if (rxTrust(nk, userId).trust < RX.TRUST_MIN_FOR_CHALLENGES)
        throw rxError(ERR.PERMISSION, 'trust score too low');
    var room = challengeRoomCode(nk);
    ch.status = 'live';
    ch.opponentId = userId;
    ch.opponentName = ctx.username || rxUsername(nk, userId);
    ch.roomName = room.name;
    ch.roomPassword = room.password;
    ch.acceptedAt = Date.now();
    ch.reportDeadline = ch.acceptedAt + RX.REPORT_WINDOW_MS;
    if (rxIndexOf(CT_ENGINES, ch.game) !== -1) {
        // played inside RivalX: the server match decides, nobody reports a result
        ch.matchId = nk.matchCreate(ch.game, {
            challengeId: ch.id,
            players: JSON.stringify([ch.creatorId, userId]),
            stake: String(ch.stake),
            target: String(ctTarget(ch.mode || '')),
            need: String(ctNeed(ch.mode || '')),
            mode: String(ch.mode || ''),
        });
        ch.reportDeadline = ch.acceptedAt + 6 * 3600 * 1000;
    }
    if (rxBalance(nk, userId) < ch.stake)
        throw rxError(ERR.FAILED_PRECONDITION, 'not enough coins');
    try {
        // the stake and the accepted challenge in one transaction: if two people accept at the
        // same moment, the second one fails and pays nothing
        rxEscrow(nk, userId, ch.stake, { reason: 'escrow', ref: 'ch:' + ch.id, game: ch.game }, [chWrite(ch, loaded.version)]);
    }
    catch (e) {
        if (rxBalance(nk, userId) < ch.stake)
            throw rxError(ERR.FAILED_PRECONDITION, 'not enough coins');
        throw rxError(ERR.ABORTED, 'challenge changed, try again');
    }
    if (ch.matchId) {
        // remembered so "play again" can find the challenge after the match is gone
        try {
            nk.storageWrite([{ collection: 'rx_match_ch', key: ch.matchId.substr(0, 120), userId: RX.SYSTEM_USER, value: { id: ch.id }, permissionRead: 0, permissionWrite: 0 }]);
        }
        catch (e) { }
    }
    try {
        // tell the waiting player their opponent is here
        rxNotify(nk, ch.creatorId, 'opponent_found', { id: ch.id, opponent: ch.opponentName, game: ch.game, stake: ch.stake, matchId: ch.matchId || '' }, 120, null, true);
    }
    catch (e) { }
    return JSON.stringify(chView(ch, userId, false));
}
// Are two stakes close enough for the server to pair them (at the lower one)?
function chNearStake(a, b) {
    var tol = Math.max(5, Math.round((Math.max(a, b) * RX.NEAR_STAKE_PERCENT) / 100));
    return Math.abs(a - b) <= tol;
}
// Lowers an open challenge to a stake the creator agreed was close enough; the difference
// goes back to the creator at once. Saved first, so it can only happen once.
function chLowerStake(nk, id, stake) {
    var loaded = chLoad(nk, id);
    var ch = loaded.ch;
    if (ch.status !== 'open')
        throw rxError(ERR.FAILED_PRECONDITION, 'challenge is no longer open');
    if (stake >= ch.stake)
        return;
    var diff = ch.stake - stake;
    ch.stake = stake;
    try {
        rxRelease(nk, ch.creatorId, diff, { reason: 'stake_adjust', ref: 'ch:' + ch.id, game: ch.game }, [chWrite(ch, loaded.version)]);
    }
    catch (e) {
        throw rxError(ERR.ABORTED, 'challenge changed, try again');
    }
}
// "Start a challenge": joins the oldest waiting player with the same game, match type and
// entry; if nobody waits on that exact entry, a close one (within 25%) at the lower amount;
// otherwise opens a challenge and the player waits to be found.
function rpcChallengeQuick(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var game = String(req.game || '');
    var stake = parseInt(req.stake, 10);
    rxRequireVerified(nk, userId);
    if (!rxStakeAllowed(stake))
        throw rxError(ERR.INVALID, 'stake not allowed');
    var picked = ctCheckChallenge(nk, game, String(req.mode || ''), stake);
    var mode = picked.mode ? String(picked.mode.id) : '';
    var exactOnly = req.exact === true;
    var far = []; // any other dinar amount: real people come first, at the lower amount
    var objs = nk.storageList(RX.SYSTEM_USER, CH_COLLECTION, 100).objects || [];
    var exact = [];
    var near = [];
    for (var i = 0; i < objs.length; i++) {
        var c = objs[i].value;
        if (c.status !== 'open' || c.game !== game || (c.mode || '') !== mode)
            continue;
        if (c.inviteId && c.inviteId !== userId)
            continue; // private match for someone else
        if (c.creatorId === userId) {
            if (c.stake === stake)
                return JSON.stringify({ matched: false, challenge: chView(c, userId, false) }); // already searching
            continue;
        }
        if (c.stake === stake)
            exact.push(c);
        else if (stake === 0 || c.stake === 0)
            continue; // free games never meet dinar games
        else if (!exactOnly && chNearStake(c.stake, stake))
            near.push(c);
        else if (!exactOnly)
            far.push(c);
    }
    far.sort(function (a, b) {
        var d = Math.abs(a.stake - stake) - Math.abs(b.stake - stake);
        return d !== 0 ? d : a.createdAt - b.createdAt;
    });
    exact.sort(function (a, b) {
        return a.createdAt - b.createdAt;
    });
    near.sort(function (a, b) {
        var d = Math.abs(a.stake - stake) - Math.abs(b.stake - stake);
        return d !== 0 ? d : a.createdAt - b.createdAt;
    });
    var candidates = exact.concat(near).concat(far);
    for (var w = 0; w < candidates.length; w++) {
        var cand = candidates[w];
        var agreed = Math.min(cand.stake, stake);
        try {
            if (cand.stake > agreed)
                chLowerStake(nk, cand.id, agreed);
            var accepted = JSON.parse(rpcChallengeAccept(ctx, logger, nk, JSON.stringify({ id: cand.id })));
            return JSON.stringify({ matched: true, challenge: accepted, stake: agreed, adjusted: agreed !== stake || cand.stake !== stake });
        }
        catch (e) {
            if (String(e.message || e).indexOf('not enough coins') !== -1)
                throw e;
            // someone else took it a moment earlier: try the next one
        }
    }
    var created = JSON.parse(rpcChallengeCreate(ctx, logger, nk, JSON.stringify({ game: game, mode: mode, stake: stake })));
    return JSON.stringify({ matched: false, challenge: created });
}
function rpcChallengeCancel(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var loaded = chLoad(nk, String(req.id || ''));
    var ch = loaded.ch;
    if (ch.creatorId !== userId)
        throw rxError(ERR.PERMISSION, 'only the creator can cancel');
    if (ch.status !== 'open')
        throw rxError(ERR.FAILED_PRECONDITION, 'only an open challenge can be cancelled');
    ch.status = 'cancelled';
    ch.resolvedAt = Date.now();
    try {
        rxRelease(nk, userId, ch.stake, { reason: 'refund_cancel', ref: 'ch:' + ch.id }, [chWrite(ch, loaded.version)]);
    }
    catch (e) {
        throw rxError(ERR.ABORTED, 'challenge changed, try again');
    }
    return JSON.stringify(chView(ch, userId, false));
}
function rpcChallengeReport(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var loaded = chLoad(nk, String(req.id || ''));
    var ch = loaded.ch;
    if (ch.status !== 'live')
        throw rxError(ERR.FAILED_PRECONDITION, 'challenge is not waiting for results');
    if (userId !== ch.creatorId && userId !== ch.opponentId)
        throw rxError(ERR.PERMISSION, 'not a player in this challenge');
    if (ch.matchId)
        throw rxError(ERR.FAILED_PRECONDITION, 'this game is decided by the server');
    if (ch.reports[userId])
        throw rxError(ERR.ALREADY_EXISTS, 'you already reported');
    var other = userId === ch.creatorId ? ch.opponentId : ch.creatorId;
    var who = String(req.winner || '');
    if (who !== 'me' && who !== 'opponent')
        throw rxError(ERR.INVALID, "winner must be 'me' or 'opponent'");
    var evidence = String(req.evidenceUrl || '').substr(0, 500);
    // a screenshot uploaded from the phone (evidence_upload) is marked 'rx:shot'
    if (req.evidenceStored === true)
        evidence = nk.storageRead([{ collection: EV_COLLECTION, key: ch.id + '_' + userId, userId: RX.SYSTEM_USER }]).length ? 'rx:shot' : '';
    if (evidence && evidence !== 'rx:shot' && evidence.indexOf('https://') !== 0)
        throw rxError(ERR.INVALID, 'evidence must be an https link');
    ch.reports[userId] = {
        winnerId: who === 'me' ? userId : other,
        note: String(req.note || '').substr(0, 280),
        evidenceUrl: evidence,
        at: Date.now(),
    };
    chSave(nk, ch, loaded.version);
    var fresh = chLoad(nk, ch.id);
    ch = chApply(nk, logger, fresh.ch, fresh.version);
    return JSON.stringify(chView(ch, userId, false));
}
// Referee tools. Referees are the user ids listed in the RIVALX_ADMINS runtime variable.
function rpcAdminDisputes(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    if (!rxIsAdmin(ctx, nk, userId))
        throw rxError(ERR.PERMISSION, 'referees only');
    var out = [];
    var objs = nk.storageList(RX.SYSTEM_USER, CH_COLLECTION, 100).objects || [];
    for (var i = 0; i < objs.length; i++) {
        var ch = objs[i].value;
        if (ch.status === 'disputed')
            out.push(chView(ch, userId, true));
    }
    return JSON.stringify({ challenges: out });
}
function rpcAdminResolve(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    if (!rxIsAdmin(ctx, nk, userId))
        throw rxError(ERR.PERMISSION, 'referees only');
    var req = rxParse(payload);
    var loaded = chLoad(nk, String(req.id || ''));
    var ch = loaded.ch;
    if (ch.status !== 'disputed' && ch.status !== 'live')
        throw rxError(ERR.FAILED_PRECONDITION, 'nothing to resolve');
    var winner = String(req.winnerId || '');
    if (winner === 'void') {
        ch.status = 'void';
        ch.resolvedBy = 'referee_void';
        ch.resolvedAt = Date.now();
        chSettleAtomic(nk, logger, ch, loaded.version, '', 'refund_referee');
    }
    else {
        if (winner !== ch.creatorId && winner !== ch.opponentId)
            throw rxError(ERR.INVALID, 'winnerId must be a player or void');
        ch.status = 'resolved';
        ch.winnerId = winner;
        ch.resolvedBy = 'referee';
        ch.resolvedAt = Date.now();
        chSettleAtomic(nk, logger, ch, loaded.version, winner, '');
        var liars = challengeFalseReporters(ch, winner);
        for (var i = 0; i < liars.length; i++)
            rxAdjustTrust(nk, liars[i], -RX.TRUST_FALSE_REPORT_PENALTY);
    }
    logger.info('referee %s resolved %s -> %s', userId, ch.id, winner);
    return JSON.stringify(chView(ch, userId, true));
}
// ---------------------------------------------------------------- screenshots of results
var EV_COLLECTION = 'evidence';
var EV_MAX = 320000; // base64 characters (about 240 KB of image)
// A player uploads the screenshot of the result straight from the phone (JPEG or PNG, base64).
function rpcEvidenceUpload(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var ch = chLoad(nk, String(req.id || '')).ch;
    if (userId !== ch.creatorId && userId !== ch.opponentId)
        throw rxError(ERR.PERMISSION, 'not a player in this challenge');
    if (ch.status !== 'live' && ch.status !== 'disputed')
        throw rxError(ERR.FAILED_PRECONDITION, 'this challenge is not waiting for results');
    var data = String(req.data || '');
    if (!/^(\/9j\/|iVBOR)[A-Za-z0-9+\/=]+$/.test(data))
        throw rxError(ERR.INVALID, 'send a JPEG or PNG image');
    if (data.length > EV_MAX)
        throw rxError(ERR.INVALID, 'image too large');
    nk.storageWrite([{ collection: EV_COLLECTION, key: ch.id + '_' + userId, userId: RX.SYSTEM_USER, value: { data: data, at: Date.now() }, permissionRead: 0, permissionWrite: 0 }]);
    return JSON.stringify({ ok: true });
}
// The two players and referees can see the screenshots.
function rpcEvidenceGet(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var ch = chLoad(nk, String(req.id || '')).ch;
    var isPlayer = userId === ch.creatorId || userId === ch.opponentId;
    if (!isPlayer && !rxIsAdmin(ctx, nk, userId))
        throw rxError(ERR.PERMISSION, 'players and referees only');
    var of = String(req.userId || '');
    if (of !== ch.creatorId && of !== ch.opponentId)
        throw rxError(ERR.INVALID, 'userId must be a player');
    var r = nk.storageRead([{ collection: EV_COLLECTION, key: ch.id + '_' + of, userId: RX.SYSTEM_USER }]);
    return JSON.stringify({ data: r.length ? r[0].value.data : '' });
}
// "Play again" after a match: the same rival at the amount the player picks. A person gets a
// private invite to accept; the platform's player answers at once (same rules as quick_bot).
function rpcChallengeRematch(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload || '{}');
    var key = String(req.matchId || '').substr(0, 120);
    var link = key ? nk.storageRead([{ collection: 'rx_match_ch', key: key, userId: RX.SYSTEM_USER }]) : [];
    if (!link.length)
        throw rxError(ERR.NOT_FOUND, 'match not found');
    var old = chLoad(nk, String(link[0].value['id'])).ch;
    if (old.creatorId !== userId && old.opponentId !== userId)
        throw rxError(ERR.PERMISSION, 'not a player in this match');
    var other = old.creatorId === userId ? old.opponentId : old.creatorId;
    var stake = req.stake === undefined ? old.stake : parseInt(req.stake, 10);
    if (req.fresh === true) {
        // a new rival: the usual search, same game and match type
        return rpcChallengeQuick(ctx, logger, nk, JSON.stringify({ game: old.game, mode: old.mode || '', stake: stake }));
    }
    if (botIsBot(nk, other)) {
        var open = JSON.parse(rpcChallengeCreate(ctx, logger, nk, JSON.stringify({ game: old.game, mode: old.mode || '', stake: stake })));
        var botCh = chLoad(nk, open.id);
        if (stake === 0) {
            // free: no need to wait for a person again
            botCh.ch.createdAt = Date.now() - BOT_WAIT_MS - 1;
            chSave(nk, botCh.ch, botCh.version);
        }
        try {
            return rpcQuickBot(ctx, logger, nk, JSON.stringify({ id: open.id, platform: stake > 0 }));
        }
        catch (e) {
            // no platform player free now: the challenge stays open for anyone
            return JSON.stringify({ matched: false, challenge: chView(chLoad(nk, open.id).ch, userId, false), botBusy: true });
        }
    }
    var inv = JSON.parse(rpcChallengeCreate(ctx, logger, nk, JSON.stringify({ game: old.game, mode: old.mode || '', stake: stake, invite: other })));
    return JSON.stringify({ matched: false, challenge: inv, invited: true });
}
// Accounts, profile, daily reward, wallet history and leaderboards.
function rxAfterAuthEmail(ctx, logger, nk, data, request) {
    rxWelcome(ctx, logger, nk, data);
}
// The app may never write or delete storage directly: ratings, trust, rewards and challenges
// are written by the server only. (Without this, a client could create a record before the
// server does, e.g. a fake rating before its first game.)
function rxBlockClientStorageWrite(ctx, logger, nk, data) {
    logger.warn('blocked client storage write from %s', ctx.userId || '?');
    throw rxError(ERR.PERMISSION, 'storage is server-only');
}
function rxBlockClientStorageDelete(ctx, logger, nk, data) {
    throw rxError(ERR.PERMISSION, 'storage is server-only');
}
// New accounts get starter coins and a trust score, once.
function rxWelcome(ctx, logger, nk, data, verified) {
    if (!data.created || !ctx.userId)
        return;
    try {
        axSaveAccount(nk, ctx.userId, { emailVerified: verified === true, phone: '' }, '*');
        var email = nk.accountGetId(ctx.userId).email;
        if (email && verified !== true) {
            try {
                axIssueCode(ctx, nk, logger, ctx.userId, email, 'verify');
            }
            catch (e) {
                logger.warn('verification email for %s: %s', ctx.userId, String(e));
            }
        }
        nk.storageWrite([
            { collection: 'profile', key: 'main', userId: ctx.userId, value: { trust: RX.TRUST_START }, version: '*', permissionRead: 2, permissionWrite: 0 },
        ]);
    }
    catch (e) {
        logger.warn('welcome skipped for %s: %s', ctx.userId, String(e));
    }
}
function rpcProfileGet(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var target = String(req.userId || userId);
    var acc = nk.accountGetId(target);
    var reads = [];
    for (var g in RX_GAMES)
        reads.push({ collection: 'ratings', key: g, userId: target });
    var objs = nk.storageRead(reads);
    var ratings = {};
    for (var game in RX_GAMES)
        ratings[game] = { rating: RX.RATING_START, games: 0, wins: 0, losses: 0, tier: eloTier(RX.RATING_START) };
    for (var i = 0; i < objs.length; i++) {
        var v = objs[i].value;
        ratings[objs[i].key] = { rating: v.rating, games: v.games, wins: v.wins, losses: v.losses, tier: eloTier(v.rating) };
    }
    var out = {
        userId: target,
        username: acc.user.username,
        createdAt: acc.user.createTime,
        trust: rxTrust(nk, target).trust,
        ratings: ratings,
        avatar: acc.user.avatarUrl || '',
    };
    if (target === userId && rxIsGuest(nk, userId)) {
        out.guest = true;
        out.coins = 0;
        return JSON.stringify(out);
    }
    if (target === userId) {
        out.coins = rxBalance(nk, userId);
        var priv = axAccount(nk, userId).value;
        out.email = acc.email;
        out.emailVerified = priv['emailVerified'] === true;
        out.phone = priv['phone'] || '';
        out.walletId = wlEnsureId(nk, userId);
        out.creator = wlIsCreator(nk, userId);
    }
    return JSON.stringify(out);
}
function rpcProfileUpdate(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    if (rxIsGuest(nk, userId))
        throw rxError(ERR.PERMISSION, 'verify your email first');
    var req = rxParse(payload);
    var out = {};
    if (req.username !== undefined) {
        var name = String(req.username || '').replace(/^\s+|\s+$/g, '');
        if (!/^[A-Za-z0-9_\.]{3,20}$/.test(name))
            throw rxError(ERR.INVALID, 'bad_username');
        try {
            nk.accountUpdateId(userId, name, null, null, null, null, null, null);
        }
        catch (e) {
            throw rxError(ERR.ALREADY_EXISTS, 'username taken');
        }
        out.username = name;
    }
    if (req.avatar !== undefined) {
        var avatar = String(req.avatar || '');
        var allowed = ctLoad(nk).value.avatars || [];
        var known = avatar === '';
        for (var k = 0; k < allowed.length; k++)
            if (allowed[k].id === avatar)
                known = true;
        if (!known)
            throw rxError(ERR.INVALID, 'unknown avatar');
        nk.accountUpdateId(userId, null, null, null, null, null, avatar, null);
        out.avatar = avatar;
    }
    if (req.phone !== undefined) {
        var phone = String(req.phone || '').replace(/[\s-]/g, '');
        if (phone && !/^\+?[0-9]{8,15}$/.test(phone))
            throw rxError(ERR.INVALID, 'bad_phone');
        var a = axAccount(nk, userId);
        a.value['phone'] = phone;
        axSaveAccount(nk, userId, a.value, a.version);
        out.phone = phone;
    }
    return JSON.stringify(out);
}
function rpcWalletLedger(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var res = nk.walletLedgerList(userId, 50, req.cursor ? String(req.cursor) : undefined);
    var items = [];
    var list = res.items || [];
    for (var i = 0; i < list.length; i++) {
        items.push({
            id: list[i].id,
            amount: list[i].changeset[RX.CURRENCY] || 0,
            reason: list[i].metadata['reason'] || '',
            game: list[i].metadata['game'] || '',
            ref: list[i].metadata['ref'] || '',
            note: list[i].metadata['note'] || '',
            tx: list[i].metadata['tx'] || '',
            with: (list[i].changeset[RX.CURRENCY] || 0) < 0 ? list[i].metadata['toName'] || '' : list[i].metadata['fromName'] || '',
            at: list[i].createTime,
        });
    }
    return JSON.stringify({ items: items, cursor: res.cursor || null, coins: rxBalance(nk, userId) });
}
function rpcLeaderboard(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var game = String(req.game || 'ludo');
    if (!RX_GAMES[game])
        throw rxError(ERR.INVALID, 'unknown game');
    var res = nk.leaderboardRecordsList(rxLeaderboardId(game), [userId], 50);
    var map = function (r) {
        return { userId: r.ownerId, username: r.username, rating: r.score, wins: r.subscore, rank: r.rank, tier: eloTier(r.score) };
    };
    var top = [];
    var recs = res.records || [];
    for (var i = 0; i < recs.length; i++)
        top.push(map(recs[i]));
    var mine = res.ownerRecords && res.ownerRecords.length > 0 ? map(res.ownerRecords[0]) : null;
    return JSON.stringify({ game: game, top: top, me: mine });
}
function rpcGames(ctx, logger, nk, payload) {
    var games = [];
    for (var id in RX_GAMES) {
        var g = RX_GAMES[id];
        games.push({ id: id, name: g.name, level: g.level, mode: g.mode, players: g.players });
    }
    return JSON.stringify({ games: games, stakes: RX.ALLOWED_STAKES, rakePercent: RX.RAKE_PERCENT });
}
// Accounts: email + username + strong password, "not a robot" check (Cloudflare Turnstile),
// email verification by 6-digit code, password reset by email code, login with email or username.
// Phone is optional and never verified. Device / anonymous sign-in is turned off.
//
// Runtime variables:
//   TURNSTILE_SECRET   Cloudflare Turnstile secret key (sign-up is refused without it, unless RIVALX_DEV=1)
//   RESEND_API_KEY     resend.com API key for sending emails
//   EMAIL_FROM         sender, e.g. "RivalX <no-reply@rivalx.app>"
//   RIVALX_DEV=1       development only: skips the robot check and returns email codes in the reply
var AX_CODES = 'auth_codes';
var AX_CODE_TTL_MS = 30 * 60 * 1000;
var AX_RESEND_GAP_MS = 60 * 1000;
var AX_MAX_ATTEMPTS = 5;
function axDev(ctx) {
    return !!ctx.env && ctx.env['RIVALX_DEV'] === '1';
}
function axStrongPassword(p) {
    return p.length >= 8 && p.length <= 64 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /[0-9]/.test(p) && /[^A-Za-z0-9]/.test(p) && !/\s/.test(p);
}
function axEmailOk(e) {
    return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e) && e.length <= 120;
}
function axVerifyCaptcha(ctx, nk, logger, token) {
    var secret = (ctx.env && ctx.env['TURNSTILE_SECRET']) || '';
    if (!secret)
        return axDev(ctx);
    if (!token)
        return false;
    try {
        var res = nk.httpRequest('https://challenges.cloudflare.com/turnstile/v0/siteverify', 'post', { 'Content-Type': 'application/x-www-form-urlencoded' }, 'secret=' + encodeURIComponent(secret) + '&response=' + encodeURIComponent(token), 8000);
        return res.code === 200 && JSON.parse(res.body).success === true;
    }
    catch (e) {
        logger.error('captcha check failed: %s', String(e));
        return false;
    }
}
function axSendEmail(ctx, nk, logger, to, subject, code, intro) {
    var key = (ctx.env && ctx.env['RESEND_API_KEY']) || '';
    var from = (ctx.env && ctx.env['EMAIL_FROM']) || 'RivalX <onboarding@resend.dev>';
    if (!key) {
        logger.warn('email not sent (RESEND_API_KEY missing) to %s', to);
        return false;
    }
    var html = '<div style="font-family:Arial,sans-serif;background:#0E0F11;color:#F2EEE6;padding:32px">' +
        '<div style="font-size:22px;font-weight:800;letter-spacing:1px">RIVAL<span style="color:#FF4A1C">X</span></div>' +
        '<p style="color:#8A8F98">' + intro + '</p>' +
        '<div style="font-size:36px;font-weight:800;letter-spacing:8px;margin:24px 0">' + code + '</div>' +
        '<p style="color:#8A8F98;font-size:12px">This code expires in 30 minutes. If you did not ask for it, ignore this email.</p></div>';
    try {
        var res = nk.httpRequest('https://api.resend.com/emails', 'post', { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, JSON.stringify({ from: from, to: [to], subject: subject, html: html, text: intro + ' ' + code }), 8000);
        if (res.code >= 200 && res.code < 300)
            return true;
        logger.error('email provider answered %d: %s', res.code, res.body);
    }
    catch (e) {
        logger.error('email send failed: %s', String(e));
    }
    return false;
}
function axSixDigits(nk) {
    var s = '';
    for (var i = 0; i < 6; i++)
        s += String(rxRandomInt(nk, 0, 9));
    return s;
}
// Creates a code for (purpose, user), stores only its hash, emails it. Returns the code in dev mode.
function axIssueCode(ctx, nk, logger, userId, email, purpose) {
    var key = purpose + ':' + userId;
    var prev = nk.storageRead([{ collection: AX_CODES, key: key, userId: RX.SYSTEM_USER }]);
    if (!axDev(ctx) && prev.length > 0 && Date.now() - prev[0].value['sentAt'] < AX_RESEND_GAP_MS) {
        throw rxError(ERR.FAILED_PRECONDITION, 'wait a minute before asking for another code');
    }
    var code = axSixDigits(nk);
    var salt = nk.uuidv4();
    nk.storageWrite([
        {
            collection: AX_CODES,
            key: key,
            userId: RX.SYSTEM_USER,
            value: { hash: nk.sha256Hash(salt + ':' + code), salt: salt, exp: Date.now() + AX_CODE_TTL_MS, attempts: 0, sentAt: Date.now() },
            permissionRead: 0,
            permissionWrite: 0,
        },
    ]);
    var subject = purpose === 'verify' ? 'Your RivalX verification code' : 'Your RivalX password reset code';
    var intro = purpose === 'verify' ? 'Welcome to RivalX. Your email verification code is:' : 'Your password reset code is:';
    var sent = axSendEmail(ctx, nk, logger, email, subject, code, intro);
    if (axDev(ctx))
        return code;
    if (!sent)
        throw rxError(ERR.INTERNAL, 'could not send the email, try again later');
    return '';
}
// Checks a code. Wrong codes count; after 5 the code is burned.
function axCheckCode(nk, userId, purpose, code) {
    var key = purpose + ':' + userId;
    var objs = nk.storageRead([{ collection: AX_CODES, key: key, userId: RX.SYSTEM_USER }]);
    if (objs.length === 0)
        throw rxError(ERR.FAILED_PRECONDITION, 'no code requested');
    var v = objs[0].value;
    if (Date.now() > v['exp'] || v['attempts'] >= AX_MAX_ATTEMPTS) {
        nk.storageDelete([{ collection: AX_CODES, key: key, userId: RX.SYSTEM_USER }]);
        throw rxError(ERR.FAILED_PRECONDITION, 'code expired, ask for a new one');
    }
    if (nk.sha256Hash(v['salt'] + ':' + String(code || '').replace(/\s/g, '')) !== v['hash']) {
        v['attempts'] = v['attempts'] + 1;
        nk.storageWrite([{ collection: AX_CODES, key: key, userId: RX.SYSTEM_USER, value: v, version: objs[0].version, permissionRead: 0, permissionWrite: 0 }]);
        throw rxError(ERR.INVALID, 'wrong code');
    }
    nk.storageDelete([{ collection: AX_CODES, key: key, userId: RX.SYSTEM_USER }]);
}
function axAccount(nk, userId) {
    var objs = nk.storageRead([{ collection: 'account', key: 'main', userId: userId }]);
    if (objs.length === 0)
        return { value: { emailVerified: false, phone: '' }, version: '*' };
    return { value: objs[0].value, version: objs[0].version };
}
function axSaveAccount(nk, userId, value, version) {
    nk.storageWrite([{ collection: 'account', key: 'main', userId: userId, value: value, version: version, permissionRead: 1, permissionWrite: 0 }]);
}
function axIsVerified(nk, userId) {
    return axAccount(nk, userId).value['emailVerified'] === true;
}
// Coins, challenges and matches need a verified email.
function rxRequireVerified(nk, userId) {
    if (!axIsVerified(nk, userId))
        throw rxError(ERR.PERMISSION, 'verify your email first');
}
function axUserIdByEmail(nk, email) {
    var rows = nk.sqlQuery('SELECT id FROM users WHERE email = $1', [email]);
    return rows.length > 0 ? String(rows[0]['id']) : '';
}
// Every email sign-in and sign-up passes through here before Nakama handles it.
function axBeforeEmail(ctx, logger, nk, data) {
    var acc = data.account || {};
    var vars = acc.vars || {};
    var id = String(acc.email || '').replace(/^\s+|\s+$/g, '');
    // Login with the username instead of the email.
    if (!data.create && id && id.indexOf("@") === -1) {
        var rows = nk.sqlQuery('SELECT email FROM users WHERE username = $1 AND email IS NOT NULL', [id]);
        if (rows.length === 0)
            throw rxError(ERR.UNAUTHENTICATED, 'wrong email/username or password');
        id = String(rows[0]['email']);
    }
    id = id.toLowerCase();
    if (!axEmailOk(id))
        throw rxError(ERR.INVALID, 'enter a valid email');
    acc.email = id;
    // Forgot password, step 1: email a code. Answers with an error the app understands.
    if (vars['reset'] === 'request') {
        var uid = axUserIdByEmail(nk, id);
        var dev = '';
        if (uid)
            dev = axIssueCode(ctx, nk, logger, uid, id, 'reset');
        // Same answer whether or not the email exists, so accounts cannot be discovered.
        throw rxError(ERR.FAILED_PRECONDITION, 'reset_code_sent' + (dev ? ':' + dev : ''));
    }
    // Forgot password, step 2: code + new password, then sign in with it.
    if (vars['reset'] === 'confirm') {
        var rid = axUserIdByEmail(nk, id);
        if (!rid)
            throw rxError(ERR.INVALID, 'wrong code');
        if (!axStrongPassword(String(acc.password || '')))
            throw rxError(ERR.INVALID, 'weak_password');
        axCheckCode(nk, rid, 'reset', String(vars['code'] || ''));
        nk.sqlExec('UPDATE users SET password = $1, update_time = now() WHERE id = $2', [nk.bcryptHash(String(acc.password)), rid]);
        // Resetting by email proves the address belongs to the player.
        var a = axAccount(nk, rid);
        a.value['emailVerified'] = true;
        axSaveAccount(nk, rid, a.value, a.version);
        logger.info('password reset for %s', rid);
    }
    if (data.create) {
        var name = String(data.username || '');
        if (!/^[A-Za-z0-9_\.]{3,20}$/.test(name))
            throw rxError(ERR.INVALID, 'bad_username');
        if (!axStrongPassword(String(acc.password || '')))
            throw rxError(ERR.INVALID, 'weak_password');
        if (axUserIdByEmail(nk, id))
            throw rxError(ERR.ALREADY_EXISTS, 'email_taken');
        if (!axVerifyCaptcha(ctx, nk, logger, String(vars['captcha'] || '')))
            throw rxError(ERR.PERMISSION, 'captcha_failed');
    }
    else if (!acc.password) {
        throw rxError(ERR.INVALID, 'enter your password');
    }
    acc.vars = {}; // nothing from the request ends up inside the session token
    data.account = acc;
    return data;
}
function axBlockOtherAuth(ctx, logger, nk, data) {
    throw rxError(ERR.PERMISSION, 'sign in with email');
}
// A visitor without an account: the app signs in with a random id kept on the phone, so the
// home, games and practice work. A visitor has no email, so the email check keeps every coin,
// challenge and transfer closed until they make a real account.
function axBeforeDevice(ctx, logger, nk, data) {
    var id = String((data.account && data.account.id) || '');
    if (!/^rxg_[A-Za-z0-9]{24,48}$/.test(id))
        throw rxError(ERR.PERMISSION, 'sign in with email');
    data.username = 'guest_' + nk.sha256Hash(id).substr(0, 12);
    data.create = true;
    return data;
}
function rxIsGuest(nk, userId) {
    var acc = nk.accountGetId(userId);
    return !acc.email && !!acc.user.username && acc.user.username.indexOf('guest_') === 0;
}
function rpcAccountStatus(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var acct = nk.accountGetId(userId);
    var a = axAccount(nk, userId).value;
    return JSON.stringify({ userId: userId, username: acct.user.username, email: acct.email, emailVerified: a['emailVerified'] === true, phone: a['phone'] || '' });
}
function rpcEmailResend(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    if (axIsVerified(nk, userId))
        return JSON.stringify({ emailVerified: true });
    var email = nk.accountGetId(userId).email;
    var dev = axIssueCode(ctx, nk, logger, userId, email, 'verify');
    return JSON.stringify(dev ? { sent: true, devCode: dev } : { sent: true });
}
function rpcEmailVerify(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    if (axIsVerified(nk, userId))
        return JSON.stringify({ emailVerified: true });
    axCheckCode(nk, userId, 'verify', String(req.code || ''));
    var a = axAccount(nk, userId);
    a.value['emailVerified'] = true;
    axSaveAccount(nk, userId, a.value, a.version);
    return JSON.stringify({ emailVerified: true });
}
// ── Google sign-in (Firebase project RivalX) ─────────────────────────────────────────────
// The app gets a Google ID token for our web client and signs in with it. Before Nakama uses
// it, the server checks with Google that the token is for this app and the email is verified.
// A Google email that already has a password account must sign in with the password.
var AX_GOOGLE_CLIENT = '1023902786660-h31ik30ag60n168qchkfmnamsqeiapdb.apps.googleusercontent.com';
function axGoogleUsername(nk, email) {
    var base = email.split('@')[0].toLowerCase().replace(/[^a-z0-9_.]/g, '').substr(0, 14) || 'player';
    for (var i = 0; i < 6; i++) {
        var name = base + '_' + rxRandomInt(nk, 10, 99) + rxRandomInt(nk, 10, 99);
        if (!nk.sqlQuery('SELECT 1 FROM users WHERE username = $1', [name]).length)
            return name;
    }
    return 'player_' + nk.uuidv4().substr(0, 8);
}
function axBeforeGoogle(ctx, logger, nk, data) {
    var token = String((data.account && data.account.token) || '');
    if (!token || token.length > 4096)
        throw rxError(ERR.INVALID, 'google_failed');
    var info = {};
    try {
        var res = nk.httpRequest('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), 'get', {}, '', 6000);
        if (res.code !== 200)
            throw new Error('tokeninfo ' + res.code);
        info = JSON.parse(res.body);
    }
    catch (e) {
        logger.warn('google sign-in refused: %s', String(e));
        throw rxError(ERR.PERMISSION, 'google_failed');
    }
    var aud = String((ctx.env && ctx.env['GOOGLE_WEB_CLIENT_ID']) || AX_GOOGLE_CLIENT);
    if (info['aud'] !== aud || (info['iss'] !== 'accounts.google.com' && info['iss'] !== 'https://accounts.google.com'))
        throw rxError(ERR.PERMISSION, 'google_failed');
    if (String(info['email_verified']) !== 'true' || !info['email'])
        throw rxError(ERR.PERMISSION, 'google_failed');
    var email = String(info['email']).toLowerCase();
    var sub = String(info['sub'] || '');
    // the same email already signs in with a password: keep one account
    var rows = nk.sqlQuery('SELECT id, google_id FROM users WHERE email = $1', [email]);
    if (rows.length && String(rows[0]['google_id'] || '') !== sub)
        throw rxError(ERR.ALREADY_EXISTS, 'google_email_taken');
    data.create = true;
    if (!rows.length)
        data.username = axGoogleUsername(nk, email);
    return data;
}
function axAfterGoogle(ctx, logger, nk, session, request) {
    if (!ctx.userId)
        return;
    if (session.created)
        rxWelcome(ctx, logger, nk, session, true);
    // Google already checked the email
    try {
        var acc = axAccount(nk, ctx.userId);
        if (acc.value['emailVerified'] !== true) {
            acc.value['emailVerified'] = true;
            axSaveAccount(nk, ctx.userId, acc.value, acc.version);
        }
    }
    catch (e) {
        logger.warn('google sign-in: could not mark email verified for %s', ctx.userId);
    }
}
// Wallets: a 9-digit wallet number for every player, a PIN that guards sending, transfers between
// wallets by number, and a receipt for every transfer.
//
// The owner sells balance to streamers and celebrities (outside the app); they give it to their
// followers from the dashboard. Players can also send to each other, within the limits the owner
// sets in the dashboard (on/off, per transfer, per day, account age). Nothing is ever paid out.
//
// Errors carry short codes (w_...) the app turns into words.
var WL_META = 'rx_wallet';
var WL_IDS = 'rx_wallet_ids';
var WL_TX = 'rx_tx';
var WL_TX_LOG = 'rx_tx_log';
var WL_DAY = 'rx_wallet_day';
var WL_PIN_TRIES = 5;
var WL_PIN_LOCK_MS = 15 * 60 * 1000;
var WL_LOOKUPS_PER_DAY = 300;
var WL_POLICY_DEFAULT = { p2p: true, perTransferMax: 1000, dailyMax: 3000, minAccountDays: 1 };
function wlPolicy(nk) {
    var p = {};
    try {
        var objs = nk.storageRead([{ collection: 'admin', key: 'wallet_policy', userId: RX.SYSTEM_USER }]);
        if (objs.length > 0)
            p = objs[0].value;
    }
    catch (e) { }
    return {
        p2p: p['p2p'] === undefined ? WL_POLICY_DEFAULT.p2p : p['p2p'] === true,
        perTransferMax: p['perTransferMax'] > 0 ? Math.floor(p['perTransferMax']) : WL_POLICY_DEFAULT.perTransferMax,
        dailyMax: p['dailyMax'] > 0 ? Math.floor(p['dailyMax']) : WL_POLICY_DEFAULT.dailyMax,
        minAccountDays: p['minAccountDays'] >= 0 ? Math.floor(p['minAccountDays']) : WL_POLICY_DEFAULT.minAccountDays,
    };
}
function wlMeta(nk, userId) {
    var objs = nk.storageRead([{ collection: WL_META, key: 'meta', userId: userId }]);
    if (objs.length > 0)
        return { value: objs[0].value, version: objs[0].version };
    return { value: {}, version: '*' };
}
function wlWriteMeta(nk, userId, value, version) {
    nk.storageWrite([{ collection: WL_META, key: 'meta', userId: userId, value: value, version: version, permissionRead: 0, permissionWrite: 0 }]);
}
function wlDigit(nk, min) {
    return rxRandomInt(nk, min, 9);
}
// The player's wallet number, made on first use. Unique: the number is claimed in an index
// first, so two players can never hold the same one.
function wlEnsureId(nk, userId) {
    var meta = wlMeta(nk, userId);
    if (meta.value['walletId'])
        return meta.value['walletId'];
    for (var attempt = 0; attempt < 8; attempt++) {
        var id = String(wlDigit(nk, 1));
        for (var i = 0; i < 8; i++)
            id += String(wlDigit(nk, 0));
        try {
            nk.storageWrite([{ collection: WL_IDS, key: id, userId: RX.SYSTEM_USER, value: { userId: userId }, version: '*', permissionRead: 0, permissionWrite: 0 }]);
        }
        catch (e) {
            continue; // taken
        }
        meta.value['walletId'] = id;
        try {
            wlWriteMeta(nk, userId, meta.value, meta.version);
            return id;
        }
        catch (e) {
            // someone else just gave this player a number: keep theirs, free ours
            nk.storageDelete([{ collection: WL_IDS, key: id, userId: RX.SYSTEM_USER }]);
            var again = wlMeta(nk, userId);
            if (again.value['walletId'])
                return again.value['walletId'];
        }
    }
    throw rxError(ERR.ABORTED, 'busy, try again');
}
function wlUserOfId(nk, walletId) {
    var id = String(walletId || '').replace(/\D/g, '');
    if (!/^[1-9][0-9]{8}$/.test(id))
        return null;
    var objs = nk.storageRead([{ collection: WL_IDS, key: id, userId: RX.SYSTEM_USER }]);
    return objs.length > 0 ? objs[0].value['userId'] : null;
}
// What the sender sees about the person they are sending to.
function wlCard(nk, userId) {
    var acc = nk.accountGetId(userId);
    return {
        userId: userId,
        walletId: wlEnsureId(nk, userId),
        username: acc.user.username,
        avatar: acc.user.avatarUrl || '',
        verified: axIsVerified(nk, userId),
        creator: wlIsCreator(nk, userId),
        since: acc.user.createTime,
    };
}
function wlDayKey() {
    return new Date().toISOString().substr(0, 10);
}
// Adds to a per-user counter for today, refusing past `cap`.
function wlCount(nk, userId, field, amount, cap, code) {
    var key = wlDayKey();
    for (var attempt = 0; attempt < 5; attempt++) {
        var objs = nk.storageRead([{ collection: WL_DAY, key: key, userId: userId }]);
        var v = objs.length > 0 ? objs[0].value : {};
        var used = v[field] || 0;
        if (used + amount > cap)
            throw rxError(ERR.FAILED_PRECONDITION, code);
        v[field] = used + amount;
        try {
            nk.storageWrite([{ collection: WL_DAY, key: key, userId: userId, value: v, version: objs.length > 0 ? objs[0].version : '*', permissionRead: 0, permissionWrite: 0 }]);
            return used + amount;
        }
        catch (e) { }
    }
    throw rxError(ERR.ABORTED, 'busy, try again');
}
function wlSentToday(nk, userId) {
    var objs = nk.storageRead([{ collection: WL_DAY, key: wlDayKey(), userId: userId }]);
    return objs.length > 0 ? objs[0].value['sent'] || 0 : 0;
}
// v2: HMAC with the server's secret key (RIVALX_LEDGER_KEY, kept outside the database), so a
// leaked database alone is not enough to guess PINs by trying all 4-6 digit numbers.
function wlPinHash(nk, salt, pin, v) {
    var key = bankKeyValue(nk);
    if (v === 1 || !key)
        return nk.sha256Hash(salt + ':' + pin);
    return 'v2:' + nk.base16Encode(nk.hmacSha256Hash(salt + ':' + pin, key));
}
function wlPinMatches(nk, v, pin) {
    var stored = String(v['pinHash'] || '');
    if (stored.indexOf('v2:') === 0)
        return wlPinHash(nk, v['pinSalt'], pin) === stored;
    return wlPinHash(nk, v['pinSalt'], pin, 1) === stored;
}
// Checks the PIN, counting wrong tries; five wrong tries lock sending for 15 minutes.
function wlCheckPin(nk, userId, pin) {
    var meta = wlMeta(nk, userId);
    var v = meta.value;
    if (!v['pinHash'])
        throw rxError(ERR.FAILED_PRECONDITION, 'w_pin_unset');
    var now = Date.now();
    if (v['pinLockUntil'] && v['pinLockUntil'] > now)
        throw rxError(ERR.PERMISSION, 'w_pin_locked');
    if (wlPinMatches(nk, v, String(pin || ''))) {
        // an old-style PIN is upgraded to the keyed form the first time it is used
        if (String(v['pinHash']).indexOf('v2:') !== 0 && bankKeyValue(nk)) {
            v['pinHash'] = wlPinHash(nk, v['pinSalt'], String(pin || ''));
            v['pinFails'] = 0;
            v['pinLockUntil'] = 0;
            try {
                wlWriteMeta(nk, userId, v, meta.version);
            }
            catch (e) { }
            return;
        }
        if (v['pinFails']) {
            v['pinFails'] = 0;
            v['pinLockUntil'] = 0;
            try {
                wlWriteMeta(nk, userId, v, meta.version);
            }
            catch (e) { }
        }
        return;
    }
    v['pinFails'] = (v['pinFails'] || 0) + 1;
    if (v['pinFails'] >= WL_PIN_TRIES) {
        v['pinFails'] = 0;
        v['pinLockUntil'] = now + WL_PIN_LOCK_MS;
    }
    try {
        wlWriteMeta(nk, userId, v, meta.version);
    }
    catch (e) { }
    throw rxError(ERR.PERMISSION, v['pinLockUntil'] > now ? 'w_pin_locked' : 'w_pin_wrong');
}
function wlTxId(nk) {
    var id = 'RX';
    for (var i = 0; i < 10; i++)
        id += String(rxRandomInt(nk, 0, 9));
    return id;
}
// Moves the coins, writes the receipt and tells the receiver. Shared by player transfers and
// streamer gifts from the dashboard.
function wlMove(nk, fromId, toId, amount, note, kind, requestId) {
    var from = wlCard(nk, fromId);
    var to = wlCard(nk, toId);
    var txId = wlTxId(nk);
    var at = Date.now();
    var meta = { reason: kind, tx: txId, note: note, fromName: from.username, toName: to.username, fromWallet: from.walletId, toWallet: to.walletId, requestId: requestId };
    try {
        bankMove(nk, [{ from: fromId, to: toId, amount: amount }], meta);
    }
    catch (e) {
        throw rxError(ERR.FAILED_PRECONDITION, 'w_not_enough');
    }
    // received from someone: must be played 1.1x before it can leave again
    ptAdd(nk, null, toId, amount);
    var receipt = {
        tx: txId,
        kind: kind,
        at: at,
        amount: amount,
        note: note,
        from: { userId: from.userId, walletId: from.walletId, username: from.username, avatar: from.avatar, creator: from.creator },
        to: { userId: to.userId, walletId: to.walletId, username: to.username, avatar: to.avatar, verified: to.verified, creator: to.creator },
        senderBalanceAfter: rxBalance(nk, fromId),
    };
    var logKey = String(9999999999999 - at) + '_' + txId;
    nk.storageWrite([
        { collection: WL_TX, key: txId, userId: RX.SYSTEM_USER, value: receipt, permissionRead: 0, permissionWrite: 0 },
        { collection: WL_TX_LOG, key: logKey, userId: RX.SYSTEM_USER, value: receipt, permissionRead: 0, permissionWrite: 0 },
    ]);
    try {
        rxNotify(nk, toId, 'coins', { amount: amount, kind: kind, note: note, from: from.username, tx: txId }, RX.NOTIFY_COINS_RECEIVED, null, true);
    }
    catch (e) { }
    return receipt;
}
// What a reader may see of a receipt: the sender's balance stays the sender's.
function wlReceiptFor(receipt, viewer, staff) {
    var out = {};
    for (var k in receipt)
        out[k] = receipt[k];
    if (!staff && receipt['from']['userId'] !== viewer)
        delete out['senderBalanceAfter'];
    out['direction'] = receipt['from']['userId'] === viewer ? 'out' : receipt['to']['userId'] === viewer ? 'in' : '';
    return out;
}
// Celebrities and streamers are players with this mark (set by the owner in the dashboard):
// they buy balance in the app and give it to players without the player limits.
function wlIsCreator(nk, userId) {
    return wlMeta(nk, userId).value['creator'] === true;
}
function wlFrozen(nk, userId) {
    return wlMeta(nk, userId).value['frozen'] === true;
}
// ---- player RPCs ----
// My wallet: number, whether a PIN is set, today's sending room and the rules.
function rpcWalletInfo(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    if (rxIsGuest(nk, userId))
        throw rxError(ERR.PERMISSION, 'verify your email first');
    var meta = wlMeta(nk, userId).value;
    var p = wlPolicy(nk);
    if (meta['creator'] === true) {
        // a celebrity: no player limits, only their own balance
        return JSON.stringify({
            walletId: wlEnsureId(nk, userId),
            hasPin: !!meta['pinHash'],
            pinLocked: meta['pinLockUntil'] > Date.now(),
            frozen: meta['frozen'] === true,
            coins: rxBalance(nk, userId),
            creator: true,
            p2p: true,
            perTransferMax: RX.TREASURY_MAX_PER_GRANT,
            dailyMax: 1e12,
            sentToday: wlSentToday(nk, userId),
        });
    }
    return JSON.stringify({
        creator: false,
        walletId: wlEnsureId(nk, userId),
        hasPin: !!meta['pinHash'],
        pinLocked: meta['pinLockUntil'] > Date.now(),
        frozen: meta['frozen'] === true,
        coins: rxBalance(nk, userId),
        p2p: p.p2p,
        perTransferMax: p.perTransferMax,
        dailyMax: p.dailyMax,
        sentToday: wlSentToday(nk, userId),
        playThrough: ptView(nk, userId),
    });
}
function rpcWalletLookup(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    // streamers look players up from the dashboard before a gift
    if (!stIsStaff(nk, userId))
        rxRequireVerified(nk, userId);
    var req = rxParse(payload);
    wlCount(nk, userId, 'lookups', 1, WL_LOOKUPS_PER_DAY, 'w_too_many');
    var target = wlUserOfId(nk, String(req.walletId || ''));
    if (!target || stIsStaff(nk, target))
        throw rxError(ERR.NOT_FOUND, 'w_not_found');
    if (target === userId)
        throw rxError(ERR.INVALID, 'w_self');
    var card = wlCard(nk, target);
    delete card['userId'];
    return JSON.stringify(card);
}
// Sets the PIN (4 to 6 digits). Changing it needs the old one.
function rpcWalletPinSet(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var pin = String(req.pin || '');
    if (!/^[0-9]{4,6}$/.test(pin))
        throw rxError(ERR.INVALID, 'w_pin_format');
    if (/^(\d)\1+$/.test(pin) || '0123456789'.indexOf(pin) !== -1 || '9876543210'.indexOf(pin) !== -1)
        throw rxError(ERR.INVALID, 'w_pin_weak');
    wlEnsureId(nk, userId); // a new wallet gets its number first (that write changes the record)
    var meta = wlMeta(nk, userId);
    if (meta.value['pinHash'])
        wlCheckPin(nk, userId, String(req.oldPin || ''));
    meta = wlMeta(nk, userId);
    var salt = nk.uuidv4();
    meta.value['pinSalt'] = salt;
    meta.value['pinHash'] = wlPinHash(nk, salt, pin);
    meta.value['pinFails'] = 0;
    meta.value['pinLockUntil'] = 0;
    meta.value['pinSetAt'] = Date.now();
    if (!meta.value['walletId'])
        meta.value['walletId'] = wlEnsureId(nk, userId);
    try {
        wlWriteMeta(nk, userId, meta.value, meta.version);
    }
    catch (e) {
        throw rxError(ERR.ABORTED, 'busy, try again');
    }
    return JSON.stringify({ ok: true });
}
function rpcWalletTransfer(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    rxRequireVerified(nk, userId);
    var req = rxParse(payload);
    var p = wlPolicy(nk);
    var creator = wlIsCreator(nk, userId);
    if (creator)
        p = { p2p: true, perTransferMax: RX.TREASURY_MAX_PER_GRANT, dailyMax: 1e12, minAccountDays: 0 };
    if (!p.p2p)
        throw rxError(ERR.FAILED_PRECONDITION, 'w_off');
    ptRequireClear(nk, userId);
    var amount = Number(req.amount);
    if (!(amount > 0) || amount !== Math.floor(amount))
        throw rxError(ERR.INVALID, 'w_amount');
    if (amount > p.perTransferMax)
        throw rxError(ERR.FAILED_PRECONDITION, 'w_over_max');
    var note = String(req.note || '').replace(/[\u0000-\u001f]/g, ' ').substr(0, 80);
    var target = wlUserOfId(nk, String(req.to || ''));
    if (!target || stIsStaff(nk, target))
        throw rxError(ERR.NOT_FOUND, 'w_not_found');
    if (target === userId)
        throw rxError(ERR.INVALID, 'w_self');
    if (!axIsVerified(nk, target))
        throw rxError(ERR.FAILED_PRECONDITION, 'w_unverified');
    if (wlFrozen(nk, userId) || wlFrozen(nk, target))
        throw rxError(ERR.FAILED_PRECONDITION, 'w_frozen');
    var acc = nk.accountGetId(userId);
    var ageDays = (Date.now() - acc.user.createTime * (acc.user.createTime < 1e12 ? 1000 : 1)) / 86400000;
    if (ageDays < p.minAccountDays)
        throw rxError(ERR.FAILED_PRECONDITION, 'w_too_new');
    wlCheckPin(nk, userId, String(req.pin || ''));
    var requestId = String(req.requestId || '');
    var prev = adClaim(nk, requestId, userId);
    if (prev)
        return JSON.stringify(wlReceiptFor(prev, userId, false));
    try {
        wlCount(nk, userId, 'sent', amount, p.dailyMax, 'w_daily');
    }
    catch (e) {
        adFree(nk, requestId);
        throw e;
    }
    var receipt;
    try {
        receipt = wlMove(nk, userId, target, amount, note, creator ? 'gift' : 'transfer', requestId);
    }
    catch (e) {
        adFree(nk, requestId);
        try {
            wlCount(nk, userId, 'sent', -amount, 1e15, 'w_daily');
        }
        catch (e2) { }
        throw e;
    }
    adDone(nk, requestId, userId, receipt);
    return JSON.stringify(wlReceiptFor(receipt, userId, false));
}
function rpcWalletReceipt(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var tx = String(req.tx || '');
    if (!/^RX[0-9]{10}$/.test(tx))
        throw rxError(ERR.NOT_FOUND, 'w_no_receipt');
    var objs = nk.storageRead([{ collection: WL_TX, key: tx, userId: RX.SYSTEM_USER }]);
    if (objs.length === 0)
        throw rxError(ERR.NOT_FOUND, 'w_no_receipt');
    var r = objs[0].value;
    var staff = stIsStaff(nk, userId);
    if (!staff && r['from']['userId'] !== userId && r['to']['userId'] !== userId)
        throw rxError(ERR.NOT_FOUND, 'w_no_receipt');
    return JSON.stringify(wlReceiptFor(r, userId, staff));
}
// ---- dashboard RPCs ----
function wlRequireMoneyStaff(ctx, nk) {
    var userId = rxRequireUser(ctx);
    if (!rxHasRole(ctx, nk, userId, 'treasurer'))
        throw rxError(ERR.PERMISSION, 'treasurers only');
    return userId;
}
function rpcAdminWalletPolicy(ctx, logger, nk, payload) {
    wlRequireMoneyStaff(ctx, nk);
    var req = rxParse(payload);
    if (req.set) {
        var s = req.set;
        var next = {
            p2p: s.p2p === true,
            perTransferMax: Math.max(1, Math.min(RX.TREASURY_MAX_PER_GRANT, Math.floor(Number(s.perTransferMax) || 0))),
            dailyMax: Math.max(1, Math.min(10 * RX.TREASURY_MAX_PER_GRANT, Math.floor(Number(s.dailyMax) || 0))),
            minAccountDays: Math.max(0, Math.min(365, Math.floor(Number(s.minAccountDays) || 0))),
        };
        nk.storageWrite([{ collection: 'admin', key: 'wallet_policy', userId: RX.SYSTEM_USER, value: next, permissionRead: 0, permissionWrite: 0 }]);
        adAudit(nk, ctx, 'wallet_policy', { note: JSON.stringify(next) });
    }
    return JSON.stringify(wlPolicy(nk));
}
// Newest transfers first; filter by a wallet number or username.
function rpcAdminTransfers(ctx, logger, nk, payload) {
    wlRequireMoneyStaff(ctx, nk);
    var req = rxParse(payload);
    var q = String(req.q || '').replace(/^\s+|\s+$/g, '').toLowerCase();
    var out = [];
    var cursor = req.cursor ? String(req.cursor) : undefined;
    for (var page = 0; page < 10 && out.length < 50; page++) {
        var res = nk.storageList(RX.SYSTEM_USER, WL_TX_LOG, 100, cursor);
        var objs = res.objects || [];
        for (var i = 0; i < objs.length && out.length < 50; i++) {
            var r = objs[i].value;
            if (q) {
                var hay = [r['tx'], r['from']['walletId'], r['to']['walletId'], r['from']['username'], r['to']['username']].join(' ').toLowerCase();
                if (hay.indexOf(q) === -1)
                    continue;
            }
            out.push(r);
        }
        cursor = res.cursor || undefined;
        if (!cursor)
            break;
    }
    return JSON.stringify({ items: out, cursor: cursor || null });
}
function rpcAdminWalletFreeze(ctx, logger, nk, payload) {
    wlRequireMoneyStaff(ctx, nk);
    var req = rxParse(payload);
    var target = wlUserOfId(nk, String(req.walletId || '')) || String(req.userId || '');
    if (!target)
        throw rxError(ERR.NOT_FOUND, 'w_not_found');
    var frozen = req.frozen === true;
    for (var attempt = 0; attempt < 5; attempt++) {
        var meta = wlMeta(nk, target);
        meta.value['frozen'] = frozen;
        try {
            wlWriteMeta(nk, target, meta.value, meta.version);
            break;
        }
        catch (e) { }
    }
    var acc = nk.accountGetId(target);
    adAudit(nk, ctx, frozen ? 'wallet_freeze' : 'wallet_unfreeze', { userId: target, username: acc.user.username, note: String(req.note || '').substr(0, 200) });
    return JSON.stringify({ ok: true, frozen: frozen });
}
// The owner marks a player as a celebrity (or removes the mark).
function rpcAdminCreatorSet(ctx, logger, nk, payload) {
    wlRequireMoneyStaff(ctx, nk);
    var req = rxParse(payload);
    var target = wlUserOfId(nk, String(req.walletId || '')) || String(req.userId || '');
    if (!target)
        throw rxError(ERR.NOT_FOUND, 'w_not_found');
    if (stIsStaff(nk, target))
        throw rxError(ERR.INVALID, 'dashboard accounts cannot be celebrities');
    var on = req.on === true;
    for (var attempt = 0; attempt < 5; attempt++) {
        var meta = wlMeta(nk, target);
        meta.value['creator'] = on;
        meta.value['verifyStatus'] = on ? 'approved' : 'none';
        if (!meta.value['walletId'])
            meta.value['walletId'] = wlEnsureId(nk, target);
        try {
            wlWriteMeta(nk, target, meta.value, meta.version);
            break;
        }
        catch (e) { }
    }
    var acc = nk.accountGetId(target);
    adAudit(nk, ctx, on ? 'creator_on' : 'creator_off', { userId: target, username: acc.user.username, note: String(req.note || '').substr(0, 200) });
    return JSON.stringify({ ok: true, creator: on });
}
// Tamper-evident audit log. Every entry carries the hash of the entry before it, so
// changing or deleting any past entry (even directly in the database) breaks the chain,
// and the integrity check in the dashboard shows exactly where.
function auStable(v) {
    if (v === null || typeof v !== 'object')
        return JSON.stringify(v);
    if (Object.prototype.toString.call(v) === '[object Array]') {
        var parts = [];
        for (var i = 0; i < v.length; i++)
            parts.push(auStable(v[i]));
        return '[' + parts.join(',') + ']';
    }
    var keys = Object.keys(v).sort();
    var out = [];
    for (var k = 0; k < keys.length; k++)
        if (keys[k] !== 'hash')
            out.push(JSON.stringify(keys[k]) + ':' + auStable(v[keys[k]]));
    return '{' + out.join(',') + '}';
}
function auHash(nk, entry) {
    return nk.sha256Hash(String(entry['prev'] || '') + '|' + auStable(entry));
}
// Writes the audit entry chained to the previous one, together with any extra objects,
// in one transaction. Retries if another entry was written at the same moment.
function auWrite(nk, entry, extra) {
    for (var attempt = 0; attempt < 8; attempt++) {
        var head = nk.storageRead([{ collection: 'admin', key: 'audit_head', userId: RX.SYSTEM_USER }]);
        var prev = head.length ? String(head[0].value['hash'] || '') : 'genesis';
        var seq = head.length ? Number(head[0].value['seq'] || 0) + 1 : 1;
        entry['prev'] = prev;
        entry['seq'] = seq;
        entry['hash'] = auHash(nk, entry);
        var key = String(9999999999999 - entry['at']) + '-' + String(entry['id']).substr(0, 8);
        var writes = [
            { collection: TR_AUDIT, key: key, userId: RX.SYSTEM_USER, value: entry, version: '*', permissionRead: 0, permissionWrite: 0 },
            { collection: 'admin', key: 'audit_head', userId: RX.SYSTEM_USER, value: { hash: entry['hash'], seq: seq, at: entry['at'] }, version: head.length ? head[0].version : '*', permissionRead: 0, permissionWrite: 0 },
        ].concat(extra);
        try {
            nk.storageWrite(writes);
            return;
        }
        catch (e) {
            if (attempt === 7)
                throw e;
        }
    }
}
// Full check: the money equation, every account's balance against its own ledger, and
// the unbroken audit chain.
function rpcBankIntegrity(ctx, logger, nk, payload) {
    adStaff(ctx, nk);
    var started = Date.now();
    var bank = bankStatus(nk);
    var cur = RX.CURRENCY;
    var rows = nk.sqlQuery("SELECT u.id, u.username, COALESCE((u.wallet::jsonb->>'" + cur + "')::bigint,0) AS bal, " +
        "COALESCE((SELECT SUM((l.changeset::jsonb->>'" + cur + "')::bigint) FROM wallet_ledger l WHERE l.user_id = u.id),0) AS led " +
        'FROM users u WHERE u.id <> $1', [RX.SYSTEM_USER]);
    var badWallets = [];
    for (var i = 0; i < rows.length; i++) {
        if (Number(rows[i].bal) !== Number(rows[i].led))
            badWallets.push({ userId: String(rows[i].id), username: String(rows[i].username), balance: Number(rows[i].bal), ledger: Number(rows[i].led) });
    }
    // walk the chain from the newest entry back
    var head = nk.storageRead([{ collection: 'admin', key: 'audit_head', userId: RX.SYSTEM_USER }]);
    var expect = head.length ? String(head[0].value['hash']) : '';
    var checked = 0;
    var broken = null;
    var cursor = undefined;
    var legacy = 0;
    outer: for (var page = 0; page < 100; page++) {
        var res = nk.storageList(RX.SYSTEM_USER, TR_AUDIT, 100, cursor);
        var objs = res.objects || [];
        for (var j = 0; j < objs.length; j++) {
            var e = objs[j].value;
            if (!e['hash']) {
                legacy++; // written before the chain existed
                continue;
            }
            if (e['hash'] !== expect || auHash(nk, e) !== e['hash']) {
                broken = { seq: e['seq'], at: e['at'], kind: e['kind'], note: e['note'] || '' };
                break outer;
            }
            expect = String(e['prev']);
            checked++;
            if (expect === 'genesis')
                break outer;
        }
        if (!res.cursor)
            break;
        cursor = res.cursor;
    }
    if (!broken && expect !== 'genesis' && head.length && checked > 0)
        broken = { seq: 0, note: 'older entries are missing' };
    // every signed ledger entry (the newest 20,000) must still match its signature
    var sig = { keySet: !!bankKeyValue(nk), checked: 0, unsigned: 0, bad: [] };
    if (sig.keySet) {
        // jsonb read as text: the runtime returns raw jsonb columns as bytes
        var led = nk.sqlQuery('SELECT id::text AS id, user_id::text AS user_id, changeset::text AS changeset, metadata::text AS metadata FROM wallet_ledger ORDER BY create_time DESC LIMIT 20000', []);
        for (var r = 0; r < led.length; r++) {
            var cs = led[r]['changeset'];
            var md = led[r]['metadata'];
            try {
                if (typeof cs === 'string')
                    cs = JSON.parse(cs);
                if (typeof md === 'string')
                    md = JSON.parse(md);
            }
            catch (x) { }
            if (!md || !md['sig']) {
                sig.unsigned++;
                continue;
            }
            sig.checked++;
            if (!bankVerify(nk, String(led[r]['user_id']), cs || {}, md)) {
                if (sig.bad.length < 50)
                    sig.bad.push({ id: String(led[r]['id']), userId: String(led[r]['user_id']), reason: md['reason'] || '', at: md['at'] || 0 });
            }
        }
    }
    var ok = bank.balanced && badWallets.length === 0 && !broken && sig.bad.length === 0;
    if (!ok)
        logger.error('RivalX integrity check FAILED: balanced=%s wallets=%d chain=%s', String(bank.balanced), badWallets.length, broken ? 'broken' : 'ok');
    return JSON.stringify({
        ok: ok,
        bank: bank,
        accountsChecked: rows.length,
        badWallets: badWallets.slice(0, 50),
        chain: { entries: checked, legacy: legacy, intact: !broken, broken: broken },
        signatures: { keySet: sig.keySet, checked: sig.checked, unsigned: sig.unsigned, intact: sig.bad.length === 0, bad: sig.bad },
        ms: Date.now() - started,
    });
}
// Treasury: the only way coins are created by people. Treasurers can
//  - look up any account and see whether it really holds coins on our servers (balance + full ledger check)
//  - send coins as a gift, award a winner, or correct a mistake
// Every action is idempotent (a retried request is never paid twice), capped, written to an
// append-only audit log that clients cannot read or write, and visible in the player's wallet history.
var TR_AUDIT = 'treasury_audit';
var TR_REQUESTS = 'treasury_requests';
var TR_STATS = 'treasury_stats';
function trRequireTreasurer(ctx, nk) {
    var userId = rxRequireUser(ctx);
    if (!rxIsTreasurer(ctx, nk, userId))
        throw rxError(ERR.PERMISSION, 'treasurers only');
    return userId;
}
function trFindUser(nk, query) {
    var q = String(query || '').replace(/^\s+|\s+$/g, '');
    if (!q)
        throw rxError(ERR.INVALID, 'username or user id required');
    var users = [];
    if (/^[0-9 ]{9,11}$/.test(q)) {
        var byWallet = wlUserOfId(nk, q);
        if (byWallet) {
            try {
                users = nk.usersGetId([byWallet]);
            }
            catch (e) { }
        }
    }
    if (users.length === 0 && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q)) {
        try {
            users = nk.usersGetId([q]);
        }
        catch (e) { }
    }
    if (users.length === 0) {
        try {
            users = nk.usersGetUsername([q]);
        }
        catch (e) { }
    }
    if (users.length === 0)
        throw rxError(ERR.NOT_FOUND, 'no account with that name or id');
    return users[0];
}
// Recomputes the balance from every ledger entry. A wallet that does not match its own
// history means someone changed it outside the rules.
function trVerifyWallet(nk, userId) {
    var balance = rxBalance(nk, userId);
    var sum = 0;
    var count = 0;
    var cursor = undefined;
    for (var page = 0; page < 200; page++) {
        var res = nk.walletLedgerList(userId, 100, cursor);
        var items = res.items || [];
        for (var i = 0; i < items.length; i++) {
            sum += items[i].changeset[RX.CURRENCY] || 0;
            count++;
        }
        if (!res.cursor)
            break;
        cursor = res.cursor;
    }
    return { balance: balance, ledgerSum: sum, entries: count, ok: balance === sum };
}
function trDayKey(treasurerId) {
    return treasurerId + ':' + new Date().toISOString().substr(0, 10);
}
// Adds to the treasurer's total for today, refusing anything above the daily cap.
function trReserveDaily(nk, treasurerId, amount) {
    var key = trDayKey(treasurerId);
    for (var attempt = 0; attempt < 5; attempt++) {
        var objs = nk.storageRead([{ collection: TR_STATS, key: key, userId: RX.SYSTEM_USER }]);
        var used = objs.length > 0 ? objs[0].value['granted'] : 0;
        if (used + amount > RX.TREASURY_DAILY_CAP)
            throw rxError(ERR.FAILED_PRECONDITION, 'daily treasury limit reached');
        try {
            nk.storageWrite([
                {
                    collection: TR_STATS,
                    key: key,
                    userId: RX.SYSTEM_USER,
                    value: { granted: used + amount },
                    version: objs.length > 0 ? objs[0].version : '*',
                    permissionRead: 0,
                    permissionWrite: 0,
                },
            ]);
            return;
        }
        catch (e) { }
    }
    throw rxError(ERR.ABORTED, 'busy, try again');
}
function trRecent(nk, userId, limit) {
    var res = nk.walletLedgerList(userId, limit);
    var out = [];
    var items = res.items || [];
    for (var i = 0; i < items.length; i++) {
        out.push({
            amount: items[i].changeset[RX.CURRENCY] || 0,
            reason: items[i].metadata['reason'] || '',
            note: items[i].metadata['note'] || '',
            by: items[i].metadata['byName'] || '',
            at: items[i].createTime,
        });
    }
    return out;
}
function rpcTreasuryLookup(ctx, logger, nk, payload) {
    trRequireTreasurer(ctx, nk);
    var req = rxParse(payload);
    var user = trFindUser(nk, String(req.query || ''));
    var check = trVerifyWallet(nk, user.userId);
    return JSON.stringify({
        userId: user.userId,
        username: user.username,
        createdAt: user.createTime,
        coins: check.balance,
        verified: check.ok,
        ledgerSum: check.ledgerSum,
        ledgerEntries: check.entries,
        trust: rxTrust(nk, user.userId).trust,
        recent: trRecent(nk, user.userId, 20),
    });
}
function rpcTreasuryGrant(ctx, logger, nk, payload) {
    var by = trRequireTreasurer(ctx, nk);
    var req = rxParse(payload);
    var kind = String(req.kind || 'gift');
    if (kind !== 'gift' && kind !== 'award' && kind !== 'correction')
        throw rxError(ERR.INVALID, 'kind must be gift, award or correction');
    var amount = Number(req.amount);
    if (!(amount === Math.floor(amount)) || amount === 0)
        throw rxError(ERR.INVALID, 'amount must be a whole number');
    if (amount < 0 && kind !== 'correction')
        throw rxError(ERR.INVALID, 'only a correction can remove coins');
    if (Math.abs(amount) > RX.TREASURY_MAX_PER_GRANT)
        throw rxError(ERR.INVALID, 'amount above the per-grant limit');
    var requestId = String(req.requestId || '');
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(requestId))
        throw rxError(ERR.INVALID, 'requestId (8-64 letters/digits) required');
    var note = String(req.note || '').substr(0, 200);
    if (note.replace(/\s/g, '').length < 3)
        throw rxError(ERR.INVALID, 'a note explaining the reason is required');
    var target = trFindUser(nk, String(req.userId || req.username || ''));
    // Idempotency: the request id is claimed once. A retry returns the original result.
    var claim = { collection: TR_REQUESTS, key: requestId, userId: RX.SYSTEM_USER };
    try {
        nk.storageWrite([{ collection: TR_REQUESTS, key: requestId, userId: RX.SYSTEM_USER, value: { by: by, at: Date.now(), state: 'pending' }, version: '*', permissionRead: 0, permissionWrite: 0 }]);
    }
    catch (e) {
        var prev = nk.storageRead([claim]);
        if (prev.length > 0 && prev[0].value['entry'])
            return JSON.stringify({ duplicate: true, entry: prev[0].value['entry'] });
        throw rxError(ERR.ALREADY_EXISTS, 'this request is already being processed');
    }
    try {
        if (amount > 0)
            trReserveDaily(nk, by, amount);
        var meta = { reason: kind, by: by, byName: ctx.username || '', note: note, requestId: requestId };
        if (amount > 0) {
            try {
                bankMove(nk, [{ from: BANK_RESERVE, to: target.userId, amount: amount }], meta, { grantedTotal: amount });
            }
            catch (e) {
                throw rxError(ERR.FAILED_PRECONDITION, 'the reserve does not have that many coins (mint more first)');
            }
            ptAdd(nk, logger, target.userId, amount);
        }
        else {
            try {
                bankMove(nk, [{ from: target.userId, to: BANK_RESERVE, amount: -amount }], meta, { returnedTotal: -amount });
            }
            catch (e) {
                throw rxError(ERR.FAILED_PRECONDITION, 'the account does not have that many coins');
            }
        }
    }
    catch (e) {
        nk.storageDelete([claim]); // nothing was paid: free the request id so it can be retried
        throw e;
    }
    var entry = {
        id: nk.uuidv4(),
        requestId: requestId,
        kind: kind,
        amount: amount,
        userId: target.userId,
        username: target.username,
        by: by,
        byName: ctx.username || '',
        note: note,
        at: Date.now(),
        balanceAfter: rxBalance(nk, target.userId),
    };
    // Audit keys sort by time; entries are written once, chained, and never updated.
    auWrite(nk, entry, [
        { collection: TR_REQUESTS, key: requestId, userId: RX.SYSTEM_USER, value: { by: by, at: entry.at, state: 'done', entry: entry }, permissionRead: 0, permissionWrite: 0 },
    ]);
    if (amount > 0) {
        try {
            rxNotify(nk, target.userId, 'coins', { amount: amount, kind: kind, note: note }, RX.NOTIFY_COINS_RECEIVED, null, true);
        }
        catch (e) { }
    }
    logger.info('treasury %s %s %d -> %s (%s) req=%s', by, kind, amount, target.userId, note, requestId);
    return JSON.stringify({ duplicate: false, entry: entry });
}
function rpcTreasuryAudit(ctx, logger, nk, payload) {
    var by = trRequireTreasurer(ctx, nk);
    var req = rxParse(payload);
    var res = nk.storageList(RX.SYSTEM_USER, TR_AUDIT, 50, req.cursor ? String(req.cursor) : undefined);
    var entries = [];
    var objs = res.objects || [];
    for (var i = 0; i < objs.length; i++)
        entries.push(objs[i].value);
    var today = nk.storageRead([{ collection: TR_STATS, key: trDayKey(by), userId: RX.SYSTEM_USER }]);
    return JSON.stringify({
        entries: entries,
        cursor: res.cursor || null,
        myGrantedToday: today.length > 0 ? today[0].value['granted'] : 0,
        dailyCap: RX.TREASURY_DAILY_CAP,
        maxPerGrant: RX.TREASURY_MAX_PER_GRANT,
    });
}
// Control panel API (used by the admin dashboard, never by the player app).
// Every call checks the caller's role on the server; the dashboard only hides what you cannot use.
function adAudit(nk, ctx, kind, fields) {
    var at = Date.now();
    var entry = {
        id: nk.uuidv4(),
        kind: kind,
        amount: 0,
        userId: '',
        username: '',
        by: ctx.userId || '',
        byName: ctx.username || '',
        note: '',
        at: at,
    };
    for (var k in fields)
        entry[k] = fields[k];
    auWrite(nk, entry, []);
}
// Claims a request id once; returns the earlier result if it was already done.
function adClaim(nk, requestId, by) {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(requestId))
        throw rxError(ERR.INVALID, 'requestId (8-64 letters/digits) required');
    try {
        nk.storageWrite([{ collection: TR_REQUESTS, key: requestId, userId: RX.SYSTEM_USER, value: { by: by, at: Date.now(), state: 'pending' }, version: '*', permissionRead: 0, permissionWrite: 0 }]);
        return null;
    }
    catch (e) {
        var prev = nk.storageRead([{ collection: TR_REQUESTS, key: requestId, userId: RX.SYSTEM_USER }]);
        if (prev.length > 0 && prev[0].value['result'])
            return prev[0].value['result'];
        throw rxError(ERR.ALREADY_EXISTS, 'this request is already being processed');
    }
}
function adDone(nk, requestId, by, result) {
    nk.storageWrite([{ collection: TR_REQUESTS, key: requestId, userId: RX.SYSTEM_USER, value: { by: by, at: Date.now(), state: 'done', result: result }, permissionRead: 0, permissionWrite: 0 }]);
}
function adFree(nk, requestId) {
    nk.storageDelete([{ collection: TR_REQUESTS, key: requestId, userId: RX.SYSTEM_USER }]);
}
function adStaff(ctx, nk) {
    var userId = rxRequireUser(ctx);
    var roles = rxRolesOf(ctx, nk, userId);
    if (roles.length === 0)
        throw rxError(ERR.PERMISSION, 'staff only');
    return { userId: userId, roles: roles };
}
function rpcAdminMe(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var roles = rxRolesOf(ctx, nk, userId);
    var acc = nk.accountGetId(userId);
    var customId = String(acc.customId || '');
    var staff = customId.indexOf('staff:') === 0 ? stRead(nk, customId.slice(6)) : null;
    return JSON.stringify({
        userId: userId, username: acc.user.username, email: staff ? staff.value.email : acc.email, name: staff ? staff.value.name || '' : '',
        staff: !!staff, roles: roles, coins: rxBalance(nk, userId),
    });
}
function rpcAdminOverview(ctx, logger, nk, payload) {
    adStaff(ctx, nk);
    var bank = bankStatus(nk);
    var users = nk.sqlQuery("SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE create_time > now() - interval '1 day') AS today, COUNT(*) FILTER (WHERE disable_time > '1970-01-02') AS banned FROM users WHERE id <> $1 AND (custom_id IS NULL OR custom_id NOT LIKE 'staff:%')", [RX.SYSTEM_USER])[0];
    var counts = { open: 0, live: 0, disputed: 0, resolved: 0, cancelled: 0, void: 0 };
    var held = 0;
    var cursor = undefined;
    for (var page = 0; page < 20; page++) {
        var res = nk.storageList(RX.SYSTEM_USER, CH_COLLECTION, 100, cursor);
        var objs = res.objects || [];
        for (var i = 0; i < objs.length; i++) {
            var ch = objs[i].value;
            counts[ch.status] = (counts[ch.status] || 0) + 1;
            if (ch.status === 'open')
                held += ch.stake;
            if (ch.status === 'live' || ch.status === 'disputed')
                held += ch.stake * 2;
        }
        if (!res.cursor)
            break;
        cursor = res.cursor;
    }
    var matches = nk.matchList(100, true, null, null, null, '');
    var recent = nk.storageList(RX.SYSTEM_USER, TR_AUDIT, 10).objects || [];
    var recentOut = [];
    for (var r = 0; r < recent.length; r++)
        recentOut.push(recent[r].value);
    return JSON.stringify({
        bank: bank,
        users: { total: Number(users['total']), today: Number(users['today']), banned: Number(users['banned']) },
        challenges: counts,
        challengeEscrow: held,
        liveMatches: matches.length,
        recent: recentOut,
    });
}
function rpcBankMint(ctx, logger, nk, payload) {
    var by = rxRequireRole(ctx, nk, 'owner');
    var req = rxParse(payload);
    var amount = Number(req.amount);
    if (!(amount > 0) || amount !== Math.floor(amount) || amount > 100000000)
        throw rxError(ERR.INVALID, 'amount must be a whole number from 1 to 100,000,000');
    var note = String(req.note || '').substr(0, 200);
    if (note.replace(/\s/g, '').length < 3)
        throw rxError(ERR.INVALID, 'a note explaining the reason is required');
    var requestId = String(req.requestId || '');
    var prev = adClaim(nk, requestId, by);
    if (prev)
        return JSON.stringify({ duplicate: true, bank: prev });
    try {
        bankMove(nk, [], { reason: 'mint', by: by, note: note, requestId: requestId }, { supply: amount, reserve: amount });
    }
    catch (e) {
        adFree(nk, requestId);
        throw e;
    }
    var bank = bankStatus(nk);
    adAudit(nk, ctx, 'mint', { amount: amount, note: note, requestId: requestId, balanceAfter: bank.reserve });
    adDone(nk, requestId, by, bank);
    logger.info('mint %d by %s (%s)', amount, by, note);
    return JSON.stringify({ duplicate: false, bank: bank });
}
function rpcBankStatus(ctx, logger, nk, payload) {
    adStaff(ctx, nk);
    return JSON.stringify(bankStatus(nk));
}
function rpcAdminUserSearch(ctx, logger, nk, payload) {
    var me = adStaff(ctx, nk);
    var req = rxParse(payload);
    var q = String(req.query || '').replace(/^\s+|\s+$/g, '');
    var like = '%' + q.replace(/[%_\\]/g, '\\$&') + '%'; // match _ and % literally
    var rows = nk.sqlQuery("SELECT id, username, email, COALESCE((wallet::jsonb->>'" + RX.CURRENCY + "')::bigint,0) AS coins, disable_time > '1970-01-02' AS banned, create_time " +
        'FROM users WHERE id <> $1 AND (custom_id IS NULL OR custom_id NOT LIKE \'staff:%\') AND ($2 = \'\' OR username ILIKE $3 OR email ILIKE $3 OR id::text = $2) ORDER BY create_time DESC LIMIT 30', [RX.SYSTEM_USER, q, like]);
    var out = [];
    var showEmail = rxIndexOf(me.roles, 'distributor') === -1 || me.roles.length > 1;
    for (var i = 0; i < rows.length; i++) {
        out.push({
            userId: String(rows[i]['id']),
            username: rows[i]['username'],
            email: showEmail ? rows[i]['email'] : '',
            coins: Number(rows[i]['coins']),
            banned: rows[i]['banned'] === true,
            createdAt: rows[i]['create_time'],
        });
    }
    return JSON.stringify({ users: out });
}
function rpcAdminUserGet(ctx, logger, nk, payload) {
    var me = adStaff(ctx, nk);
    if (!rxHasRole(ctx, nk, me.userId, 'treasurer') && !rxHasRole(ctx, nk, me.userId, 'referee'))
        throw rxError(ERR.PERMISSION, 'treasurers and referees only');
    var req = rxParse(payload);
    var user = trFindUser(nk, String(req.query || req.userId || ''));
    var acc = nk.accountGetId(user.userId);
    var priv = axAccount(nk, user.userId).value;
    var check = trVerifyWallet(nk, user.userId);
    var mine = [];
    var objs = nk.storageList(RX.SYSTEM_USER, CH_COLLECTION, 100).objects || [];
    for (var i = 0; i < objs.length; i++) {
        var ch = objs[i].value;
        if (ch.creatorId === user.userId || ch.opponentId === user.userId)
            mine.push(chView(ch, me.userId, true));
    }
    var banned = nk.sqlQuery("SELECT disable_time > '1970-01-02' AS b FROM users WHERE id = $1", [user.userId]);
    return JSON.stringify({
        userId: user.userId,
        username: user.username,
        email: acc.email,
        emailVerified: priv['emailVerified'] === true,
        phone: priv['phone'] || '',
        createdAt: user.createTime,
        banned: banned.length > 0 && banned[0]['b'] === true,
        roles: rxRolesOf(ctx, nk, user.userId),
        creator: wlIsCreator(nk, user.userId),
        walletId: wlEnsureId(nk, user.userId),
        frozen: wlFrozen(nk, user.userId),
        coins: check.balance,
        verified: check.ok,
        ledgerSum: check.ledgerSum,
        ledgerEntries: check.entries,
        trust: rxTrust(nk, user.userId).trust,
        recent: trRecent(nk, user.userId, 30),
        challenges: mine,
    });
}
function rpcAdminUserBan(ctx, logger, nk, payload) {
    var by = rxRequireRole(ctx, nk, 'referee');
    var req = rxParse(payload);
    var user = trFindUser(nk, String(req.userId || ''));
    if (user.userId === by)
        throw rxError(ERR.INVALID, 'you cannot ban yourself');
    var note = String(req.note || '').substr(0, 200);
    if (note.replace(/\s/g, '').length < 3)
        throw rxError(ERR.INVALID, 'a note explaining the reason is required');
    if (req.banned === true)
        nk.usersBanId([user.userId]);
    else
        nk.usersUnbanId([user.userId]);
    adAudit(nk, ctx, req.banned === true ? 'ban' : 'unban', { userId: user.userId, username: user.username, note: note });
    return JSON.stringify({ userId: user.userId, banned: req.banned === true });
}
function rpcAdminChallenges(ctx, logger, nk, payload) {
    var by = rxRequireRole(ctx, nk, 'referee');
    var req = rxParse(payload);
    var status = String(req.status || '');
    var game = String(req.game || '');
    var q = String(req.query || '').toLowerCase();
    var out = [];
    var cursor = undefined;
    for (var page = 0; page < 20; page++) {
        var res = nk.storageList(RX.SYSTEM_USER, CH_COLLECTION, 100, cursor);
        var objs = res.objects || [];
        for (var i = 0; i < objs.length; i++) {
            var ch = objs[i].value;
            if (status && ch.status !== status)
                continue;
            if (game && ch.game !== game)
                continue;
            if (q && ch.id.indexOf(q) !== 0 && ch.creatorName.toLowerCase().indexOf(q) === -1 && String(ch.opponentName || '').toLowerCase().indexOf(q) === -1)
                continue;
            out.push(chView(ch, by, true));
        }
        if (!res.cursor)
            break;
        cursor = res.cursor;
    }
    out.sort(function (a, b) {
        return b.createdAt - a.createdAt;
    });
    return JSON.stringify({ challenges: out.slice(0, 200) });
}
function rpcAdminMatches(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'referee');
    var list = nk.matchList(100, true, null, null, null, '');
    var out = [];
    for (var i = 0; i < list.length; i++) {
        var label = {};
        try {
            label = JSON.parse(list[i].label || '{}');
        }
        catch (e) { }
        out.push({ matchId: list[i].matchId, size: list[i].size, game: label.game || '', stake: label.stake || 0 });
    }
    return JSON.stringify({ matches: out });
}
function rpcRolesGet(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'owner');
    var objs = nk.storageRead([{ collection: 'admin', key: 'roles', userId: RX.SYSTEM_USER }]);
    var stored = objs.length > 0 ? objs[0].value : {};
    var fromEnv = {};
    for (var i = 0; i < ROLE_NAMES.length; i++) {
        var r = ROLE_NAMES[i];
        fromEnv[r] = ((ctx.env && ctx.env[ROLE_ENV[r]]) || '').split(',').filter(function (x) {
            return x.replace(/\s/g, '') !== '';
        });
    }
    return JSON.stringify({ roles: ROLE_NAMES, stored: stored, fromServerSettings: fromEnv });
}
function rpcRolesSet(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'owner');
    var req = rxParse(payload);
    var role = String(req.role || '');
    if (rxIndexOf(ROLE_NAMES, role) === -1)
        throw rxError(ERR.INVALID, 'unknown role');
    var entries = [];
    var raw = req.entries || [];
    for (var i = 0; i < raw.length && i < 100; i++) {
        var v = String(raw[i]).replace(/\s/g, '').toLowerCase();
        if (v && rxIndexOf(entries, v) === -1)
            entries.push(v);
    }
    var objs = nk.storageRead([{ collection: 'admin', key: 'roles', userId: RX.SYSTEM_USER }]);
    var stored = objs.length > 0 ? objs[0].value : {};
    stored[role] = entries;
    nk.storageWrite([{ collection: 'admin', key: 'roles', userId: RX.SYSTEM_USER, value: stored, version: objs.length > 0 ? objs[0].version : '*', permissionRead: 0, permissionWrite: 0 }]);
    adAudit(nk, ctx, 'roles', { note: role + ': ' + entries.join(', ') });
    return JSON.stringify({ role: role, entries: entries });
}
// Streamers and tournament hosts: give UT from their own balance (never from the reserve).
function rpcGiftSend(ctx, logger, nk, payload) {
    var by = rxRequireRole(ctx, nk, 'distributor');
    var req = rxParse(payload);
    var amount = Number(req.amount);
    if (!(amount > 0) || amount !== Math.floor(amount) || amount > RX.TREASURY_MAX_PER_GRANT)
        throw rxError(ERR.INVALID, 'amount must be a whole number within the limit');
    var note = String(req.note || '').substr(0, 200);
    if (note.replace(/\s/g, '').length < 3)
        throw rxError(ERR.INVALID, 'a note explaining the reason is required');
    var target = trFindUser(nk, String(req.to || ''));
    if (target.userId === by)
        throw rxError(ERR.INVALID, 'you cannot send to yourself');
    if (!axIsVerified(nk, target.userId))
        throw rxError(ERR.FAILED_PRECONDITION, 'that player has not verified their email');
    var requestId = String(req.requestId || '');
    var prev = adClaim(nk, requestId, by);
    if (prev)
        return JSON.stringify({ duplicate: true, entry: prev });
    var receipt;
    try {
        // a streamer's gift moves like any transfer and gets the same receipt
        receipt = wlMove(nk, by, target.userId, amount, note, 'gift', requestId);
    }
    catch (e) {
        adFree(nk, requestId);
        throw rxError(ERR.FAILED_PRECONDITION, 'not enough coins in your balance');
    }
    var entry = { kind: 'distributor_gift', amount: amount, userId: target.userId, username: target.username, walletId: receipt['to']['walletId'], tx: receipt['tx'], note: note, requestId: requestId, balanceAfter: rxBalance(nk, by) };
    adAudit(nk, ctx, 'distributor_gift', entry);
    adDone(nk, requestId, by, entry);
    return JSON.stringify({ duplicate: false, entry: entry, receipt: receipt });
}
// Phone notifications (Firebase Cloud Messaging), so a player hears about an invite, an opponent,
// dinars or a withdrawal while the app is closed. The in-app notification is always sent; the
// push is a best-effort copy of it.
//
// Runtime variable FIREBASE_SERVICE_ACCOUNT: the Firebase service-account JSON (kept as a secret
// on the server host). Without it nothing is pushed and everything else works.
var PUSH_COLLECTION = 'rx_push';
var PUSH_MAX_TOKENS = 5;
function pushInit(ctx, nk, logger) {
    var raw = String((ctx.env && ctx.env['FIREBASE_SERVICE_ACCOUNT']) || '').trim();
    if (!raw) {
        logger.info('push: FIREBASE_SERVICE_ACCOUNT not set, phone notifications are off');
        return;
    }
    try {
        var sa = JSON.parse(raw);
        if (!sa.client_email || !sa.private_key || !sa.project_id)
            throw new Error('missing fields');
        nk.localcachePut('rx_fcm_sa', JSON.stringify({ email: sa.client_email, key: sa.private_key, project: sa.project_id }));
        logger.info('push: on for project %s', sa.project_id);
    }
    catch (e) {
        logger.error('push: FIREBASE_SERVICE_ACCOUNT is not valid JSON (%s)', String(e));
    }
}
// Google access token for FCM, kept ~50 minutes.
function pushAccessToken(nk, sa) {
    var cached = String(nk.localcacheGet('rx_fcm_token', '') || '');
    if (cached)
        return cached;
    var now = Math.floor(Date.now() / 1000);
    var jwt = nk.jwtGenerate('RS256', sa.key, {
        iss: sa.email,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600,
    });
    var res = nk.httpRequest('https://oauth2.googleapis.com/token', 'post', { 'Content-Type': 'application/x-www-form-urlencoded' }, 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + encodeURIComponent(jwt), 5000);
    if (res.code !== 200)
        throw new Error('token ' + res.code + ' ' + res.body);
    var token = String(JSON.parse(res.body).access_token || '');
    nk.localcachePut('rx_fcm_token', token, 3000);
    return token;
}
function pushTokens(nk, userId) {
    var objs = nk.storageRead([{ collection: PUSH_COLLECTION, key: 'tokens', userId: userId }]);
    if (!objs.length)
        return { tokens: [], version: '*' };
    return { tokens: objs[0].value['tokens'] || [], version: objs[0].version };
}
function pushSaveTokens(nk, userId, tokens, version) {
    nk.storageWrite([{ collection: PUSH_COLLECTION, key: 'tokens', userId: userId, value: { tokens: tokens }, version: version, permissionRead: 0, permissionWrite: 0 }]);
}
// The app tells the server its notification token after sign-in.
function rpcPushRegister(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var token = String(rxParse(payload || '{}').token || '').trim();
    // (the server regex engine allows repeats up to 1000)
    if (token.length < 20 || token.length > 4096 || !/^[A-Za-z0-9_:\-]+$/.test(token))
        throw rxError(ERR.INVALID, 'bad token');
    for (var a = 0; a < 3; a++) {
        var cur = pushTokens(nk, userId);
        var list = cur.tokens.filter(function (t) {
            return t !== token;
        });
        list.unshift(token);
        try {
            pushSaveTokens(nk, userId, list.slice(0, PUSH_MAX_TOKENS), cur.version);
            break;
        }
        catch (e) { }
    }
    return JSON.stringify({ ok: true, push: !!nk.localcacheGet('rx_fcm_sa', '') });
}
// Arabic text of the phone notification for each kind of in-app notification.
function pushText(subject, content) {
    var amount = content.amount ? Number(content.amount).toLocaleString('en-US') + ' د.ع' : '';
    switch (subject) {
        case 'challenge':
            return { title: 'دعوة لمباراة', body: (content.from || 'لاعب') + ' يدعوك لمباراة' + (content.stake ? ' بـ ' + Number(content.stake).toLocaleString('en-US') + ' د.ع' : ' مجانية') };
        case 'opponent_found':
            return { title: 'لقينا لك خصم!', body: (content.opponent || 'خصمك') + ' جاهز، ادخل للمباراة الآن' };
        case 'coins':
            return { title: 'وصلك رصيد', body: 'وصلك ' + amount + (content.from ? ' من ' + content.from : '') };
        case 'order':
            return { title: 'طلب الإيداع', body: content.status === 'rejected' ? 'تم رفض طلب الإيداع' : 'تم تحديث طلب الإيداع' };
        case 'withdraw':
            return { title: 'طلب السحب', body: content.status === 'paid' ? 'تم دفع سحبك ' + amount : content.status === 'rejected' ? 'تم رفض طلب السحب' : 'تم تحديث طلب السحب' };
        case 'verify':
            return { title: 'التوثيق', body: content.status === 'approved' ? 'تم توثيق حسابك' : 'تم تحديث طلب التوثيق' };
    }
    return null;
}
function pushSend(nk, userId, title, body, data) {
    var saRaw = String(nk.localcacheGet('rx_fcm_sa', '') || '');
    if (!saRaw || !userId)
        return 0;
    var sa = JSON.parse(saRaw);
    var cur = pushTokens(nk, userId);
    if (!cur.tokens.length)
        return 0;
    var access = pushAccessToken(nk, sa);
    var sent = 0;
    var dead = [];
    for (var i = 0; i < cur.tokens.length; i++) {
        var res = nk.httpRequest('https://fcm.googleapis.com/v1/projects/' + sa.project + '/messages:send', 'post', { 'Content-Type': 'application/json', Authorization: 'Bearer ' + access }, JSON.stringify({
            message: {
                token: cur.tokens[i],
                notification: { title: title, body: body },
                data: data,
                android: { priority: 'high', notification: { channel_id: 'rivalx', sound: 'default' } },
            },
        }), 5000);
        if (res.code === 200)
            sent++;
        else if (res.code === 404 || /UNREGISTERED|INVALID_ARGUMENT/.test(res.body))
            dead.push(cur.tokens[i]);
        else if (res.code === 401)
            nk.localcachePut('rx_fcm_token', '', 1);
    }
    if (dead.length) {
        try {
            pushSaveTokens(nk, userId, cur.tokens.filter(function (t) {
                return rxIndexOf(dead, t) === -1;
            }), cur.version);
        }
        catch (e) { }
    }
    return sent;
}
// In-app notification + phone notification. Never throws because of the push.
function rxNotify(nk, userId, subject, content, code, sender, persistent) {
    nk.notificationSend(userId, subject, content, code, sender || undefined, persistent);
    try {
        var t = pushText(subject, content);
        if (!t)
            return;
        var data = { kind: subject };
        for (var k in content)
            if (content[k] !== undefined && content[k] !== null)
                data[k] = String(content[k]);
        pushSend(nk, userId, t.title, t.body, data);
    }
    catch (e) {
        // the in-app notification already went out
    }
}
// App content the owner edits from the dashboard: currency name, games, match modes,
// entry amounts, posters/banners/icons and home banners. The app reads it at start,
// so it changes without an app update.
// Images live on the RivalX website (GitHub Pages, folder site/content). The dashboard can
// point any image to another https address.
var CT_BASE = 'https://haedirasso-star.github.io/rivalx/content/';
var CT_IMG = CT_BASE + 'games/';
var CT_AVATARS = ['fox', 'cat', 'bear', 'panda', 'robot', 'alien', 'ninja', 'astronaut', 'owl', 'tiger', 'frog', 'penguin'];
var CT_LAUNCH = {
    pubgm: ['com.tencent.ig', 'https://play.google.com/store/apps/details?id=com.tencent.ig'],
    efootball: ['jp.konami.pesam', 'https://play.google.com/store/apps/details?id=jp.konami.pesam'],
};
function ctGame(id, name_ar, name_en, modes, description_ar, description_en, steps_ar, steps_en) {
    return {
        id: id, name_ar: name_ar, name_en: name_en, type: 'challenge', enabled: true,
        icon: CT_IMG + id + '/icon.png', poster: CT_IMG + id + '/poster.jpg', banner: CT_IMG + id + '/background.jpg',
        modes: modes, stakes: [50, 100, 250, 500, 1000],
        description_ar: description_ar, description_en: description_en, steps_ar: steps_ar, steps_en: steps_en,
        video: id === 'efootball' ? CT_IMG + id + '/video.mp4' : '', gallery: [],
        android_package: CT_LAUNCH[id] ? CT_LAUNCH[id][0] : '', store_url: CT_LAUNCH[id] ? CT_LAUNCH[id][1] : '',
    };
}
function ctMode(id, name_ar, name_en, players) {
    return { id: id, name_ar: name_ar, name_en: name_en, players: players };
}
// The last steps are the same for every game: how the result is settled.
var CT_END_AR = [
    'خذ لقطة شاشة لنتيجة المباراة النهائية قبل الخروج.',
    'الخاسر يضغط "أطلق المبلغ للفائز" فتنتقل الجائزة فوراً. إذا اختلفتما، ارفع لقطة الشاشة وسيحكم فريق RivalX بالأدلة وبالمحادثة.',
];
var CT_END_EN = [
    'Take a screenshot of the final result before you leave the match.',
    'The loser taps "Release the money to the winner" and the prize moves at once. If you disagree, upload your screenshot and a RivalX referee decides from the evidence and the chat.',
];
var CT_START_AR = 'اختر نوع المباراة ومبلغ الدخول. يُحجز مبلغك فوراً عند المنصة ولا يستطيع أحد لمسه حتى تنتهي المباراة.';
var CT_START_EN = 'Pick the match type and the entry. Your entry is locked by the platform at once; nobody can touch it until the match ends.';
var CT_MATCH_AR = 'عندما يقبل خصم التحدي يُحجز مبلغه أيضاً وتُفتح المحادثة بينكما.';
var CT_MATCH_EN = 'When an opponent accepts, their entry is locked too and a chat opens between you.';
var CONTENT_DEFAULT = {
    currency: { code: 'IQD', name_ar: 'دينار', name_en: 'IQD' },
    feePercent: 5,
    // Player pictures: drawn characters only (no personal photos).
    avatars: CT_AVATARS.map(function (id) {
        return { id: id, image: CT_BASE + 'avatars/' + id + '.png' };
    }),
    banners: [
        { image: CT_IMG + 'pubgm/background.jpg', title_ar: 'تحدَّ أي لاعب في العالم', title_en: 'Challenge anyone, anywhere', link: 'game:pubgm' },
        { image: CT_IMG + 'efootball/background.jpg', title_ar: 'eFootball: تحدَّ خصمك على الملعب', title_en: 'eFootball: beat your rival on the pitch', link: 'game:efootball' },
    ],
    games: [
        {
            id: 'domino', name_ar: 'دومينو', name_en: 'Domino', type: 'realtime', enabled: true,
            icon: CT_IMG + 'domino/icon.png', poster: CT_IMG + 'domino/poster.jpg', banner: CT_IMG + 'domino/background.jpg',
            modes: [ctMode('round_1', 'جولة سريعة', 'Quick round', 2), ctMode('to_101', 'مباراة إلى 101', 'Game to 101', 2), ctMode('bo3_101', 'أفضل من 3 (101)', 'Best of 3 (101)', 2)],
            stakes: [50, 100, 250, 500, 1000],
            description_ar: 'دومينو داخل RivalX: الخادم يخلط ويوزّع ويتحقق من كل حجر، فلا غش ولا تقارير ولا انتظار حكم. العب مجاناً ضد الكمبيوتر، أو تحدَّ لاعباً حقيقياً على dinars.',
            description_en: 'Dominoes inside RivalX: the server shuffles, deals and checks every tile, so there is no cheating, no reports and no waiting for a referee. Play the computer for free, or challenge a real player for dinars.',
            steps_ar: [
                'اختر نوع المباراة ومبلغ الدخول، واضغط "ابدأ تحدياً". يُحجز مبلغك فوراً عند المنصة.',
                'نبحث لك عن خصم بنفس النوع والمبلغ، وعند وجوده تبدأ المباراة مباشرة.',
                'لكل لاعب 7 أحجار. العب حجراً يطابق أحد طرفي الخط؛ إن لم يكن معك سحبت من الكومة.',
                'لديك 20 ثانية لكل دور. من ينهي أحجاره أولاً يأخذ نقاط ما بقي مع خصمه.',
                'عند نهاية المباراة تنتقل الجائزة إلى الفائز تلقائياً. الخروج من المباراة أكثر من 45 ثانية يعني الخسارة.',
            ],
            steps_en: [
                'Pick the match type and the entry, then tap "Start challenge". Your entry is locked by the platform at once.',
                'We find an opponent on the same type and entry, and the match starts right away.',
                'Each player gets 7 tiles. Play a tile that matches either end of the line; with no match you draw from the boneyard.',
                'You have 20 seconds a turn. Whoever empties their hand first scores the pips left in the other hand.',
                'When the match ends the prize goes to the winner automatically. Leaving for more than 45 seconds loses the match.',
            ],
        },
        {
            id: 'tawla', name_ar: 'طاولي', name_en: 'Tawla', type: 'realtime', enabled: true,
            icon: CT_IMG + 'tawla/icon.png', poster: CT_IMG + 'tawla/poster.jpg', banner: CT_IMG + 'tawla/background.jpg',
            modes: [ctMode('single', 'مباراة واحدة', 'One game', 2), ctMode('bo3_2', 'أفضل من 3', 'Best of 3', 2)],
            stakes: [50, 100, 250, 500, 1000],
            description_ar: 'الطاولي داخل RivalX: الخادم يرمي الزهر ويتحقق من كل حركة، فلا غش ولا حكم. العب مجاناً ضد الكمبيوتر، أو تحدَّ لاعباً حقيقياً على dinars. المارس يُحسب فوزين.',
            description_en: 'Tawla inside RivalX: the server rolls the dice and checks every move, so there is no cheating and no referee. Play the computer for free, or challenge a real player for dinars. A mars counts double.',
            steps_ar: [
                'اختر نوع المباراة ومبلغ الدخول، واضغط "ابدأ تحدياً". يُحجز مبلغك فوراً عند المنصة.',
                'نبحث لك عن خصم، وعند وجوده تبدأ المباراة مباشرة.',
                'ارمِ الزهر، ثم اضغط على حجرك واختر مكانه، أو اسحبه بإصبعك. يجب أن تستعمل أكبر عدد ممكن من الزهر.',
                'لديك 30 ثانية لكل دور. من يُخرج أحجاره الـ15 أولاً يفوز؛ وإذا لم يُخرج الخاسر أي حجر فهي "مارس" وتُحسب فوزين.',
                'عند نهاية المباراة تنتقل الجائزة إلى الفائز تلقائياً. الخروج أكثر من 45 ثانية يعني الخسارة.',
            ],
            steps_en: [
                'Pick the match type and the entry, then tap "Start challenge". Your entry is locked by the platform at once.',
                'We find an opponent and the match starts right away.',
                'Roll the dice, then tap a checker and its new place, or drag it. You must use as many dice as you can.',
                'You have 30 seconds a turn. The first to bear off all 15 wins; if the loser bore off none it is a mars and counts double.',
                'When the match ends the prize goes to the winner automatically. Leaving for more than 45 seconds loses the match.',
            ],
        },
        {
            id: 'discs3', name_ar: 'النرد', name_en: 'Dice', type: 'realtime', enabled: true,
            icon: CT_IMG + 'discs3/icon.png', poster: CT_IMG + 'discs3/poster.jpg', banner: CT_IMG + 'discs3/background.jpg',
            modes: [ctMode('single', 'جولة واحدة', 'One round', 2), ctMode('bo3_2', 'أفضل من 3', 'Best of 3', 2)],
            stakes: [50, 100, 250, 500, 1000],
            description_ar: 'لعبة زار عراقية على طاولة خشب طويلة بينك وبين خصمك: ثلاثة أقراص في الوسط، ترمي الزار من الكوب وكل رمية قد تسحب لك قرصاً أو تعطيه لخصمك. من يجمع الأقراص الثلاثة يربح.',
            description_en: 'An Iraqi dice game across a long wooden table: three discs in the middle, you throw the dice from the cup and every throw can pull a disc to you or give one away. Hold all three to win.',
            steps_ar: [
                'ترمي أنت ثم خصمك بالتناوب، رمية واحدة لكل دور.',
                'دبل 3 أو دبل 5 أو دبل 6: تأخذ قرصين. 5 و6: تأخذ قرصاً واحداً.',
                'دبل 1 أو دبل 2 أو دبل 4: ناقص قرصين لك. 1 و2: ناقص قرص واحد. أي رمية أخرى لا شيء.',
                'الأقراص تؤخذ من الوسط أولاً ثم من الخصم. من تصبح الأقراص الثلاثة بجانبه يربح الجولة.',
            ],
            steps_en: [
                'You and your opponent take turns, one throw each.',
                'Double 3, double 5 or double 6: take two discs. 5 and 6: take one disc.',
                'Double 1, double 2 or double 4: minus two discs. 1 and 2: minus one. Any other throw does nothing.',
                'Discs come from the middle first, then from the opponent. Whoever holds all three wins the round.',
            ],
        },
        ctGame('pubgm', 'PUBG MOBILE', 'PUBG MOBILE', [ctMode('tdm_1v1', 'مستودع 1 ضد 1', 'TDM 1v1', 2), ctMode('tdm_2v2', 'فريق 2 ضد 2', 'TDM 2v2', 4), ctMode('tdm_4v4', 'فريق 4 ضد 4', 'TDM 4v4', 8)], 'واجه لاعباً حقيقياً في PUBG MOBILE على مبلغ تحدده أنت. المباراة تُلعب داخل اللعبة، و RivalX تحجز المبلغ وتحكم بالنتيجة.', 'Face a real player in PUBG Mobile for an entry you choose. You play inside PUBG; RivalX locks the entry and settles the result.', [CT_START_AR, CT_MATCH_AR, 'أضف خصمك صديقاً في ببجي بالـ ID الظاهر في التحدي، ثم أنشئ غرفة خاصة وأرسل رقمها وكلمة سرها في المحادثة.', 'العبا وضع المستودع (TDM) بنفس عدد اللاعبين المختار.'].concat(CT_END_AR), [CT_START_EN, CT_MATCH_EN, 'Add your opponent in PUBG with the ID shown in the challenge, then create a private room and share its number and password in the chat.', 'Play Team Deathmatch with the player count you chose.'].concat(CT_END_EN)),
        ctGame('cs2', 'Counter-Strike 2', 'Counter-Strike 2', [ctMode('duel_1v1', 'مواجهة 1 ضد 1', 'Duel 1v1', 2), ctMode('wingman_2v2', 'وينغمان 2 ضد 2', 'Wingman 2v2', 4), ctMode('comp_5v5', 'تنافسي 5 ضد 5', 'Competitive 5v5', 10)], 'تحدَّ لاعباً أو فريقاً في Counter-Strike 2 (الجيل الجديد من CS:GO) على الكمبيوتر. الأفضل يأخذ الجائزة.', 'Challenge a player or a team in Counter-Strike 2 (the successor of CS:GO) on PC. The better side takes the prize.', [CT_START_AR, CT_MATCH_AR, 'أضف خصمك في Steam بكود الصديق الظاهر في التحدي، وأنشئ لوبي خاصاً (Private Lobby) وادعه.', 'اتفقا في المحادثة على الخريطة وعدد الجولات قبل البدء.'].concat(CT_END_AR), [CT_START_EN, CT_MATCH_EN, 'Add your opponent on Steam with the friend code shown in the challenge, create a private lobby and invite them.', 'Agree on the map and number of rounds in the chat before you start.'].concat(CT_END_EN)),
        ctGame('efootball', 'بيس موبايل eFootball', 'eFootball', [ctMode('friendly_1v1', 'مباراة ودية 1 ضد 1', 'Friendly match 1v1', 2), ctMode('best_of_3', 'أفضل من 3', 'Best of 3', 2)], 'تحدَّ لاعباً حقيقياً في eFootball (بيس موبايل) على مبلغ تحدده أنت. المباراة تُلعب داخل اللعبة، و RivalX تحجز المبلغ وتحكم بالنتيجة.', 'Challenge a real player in eFootball for an entry you choose. You play inside the game; RivalX locks the entry and settles the result.', [CT_START_AR, CT_MATCH_AR, 'أضف خصمك صديقاً في eFootball بالـ ID الظاهر في التحدي، ثم ادعه إلى "مباراة ودية" من قائمة الأصدقاء.', 'في وضع "أفضل من 3" من يفوز بمباراتين أولاً هو الفائز. التعادل يُلعب بعده أشواط إضافية وركلات ترجيح.'].concat(CT_END_AR), [CT_START_EN, CT_MATCH_EN, 'Add your opponent in eFootball with the ID shown in the challenge, then invite them to a "Friend Match".', 'In Best of 3, the first to win two matches wins. A draw goes to extra time and penalties.'].concat(CT_END_EN)),
        {
            id: 'cards51', name_ar: 'ورق 51', name_en: '51 Card', type: 'realtime', enabled: true,
            icon: CT_IMG + 'cards51/icon.png', poster: CT_IMG + 'cards51/poster.jpg', banner: CT_IMG + 'cards51/background.jpg',
            modes: [
                ctMode('c51_101', '51 — حتى 101', '51 — to 101', 2),
                ctMode('c51_bo3', '51 — أفضل من 3', '51 — best of 3', 2),
                ctMode('kon_101', 'كونكان — حتى 101', 'Konkan — to 101', 2),
                ctMode('kon_bo3', 'كونكان — أفضل من 3', 'Konkan — best of 3', 2),
            ],
            stakes: [50, 100, 250, 500, 1000],
            description_ar: 'لعبتا الورق الأشهر في العراق داخل RivalX: 51 وكونكان (14 ورقة). الخادم يخلط ويوزّع ويخفي ورقك عن خصمك ويتحقق من كل حركة. من يصل إلى 101 نقطة يخسر الجولة الكبرى.',
            description_en: 'The two favourite card games of Iraq inside RivalX: 51 and Konkan (14 cards). The server shuffles, deals, hides your hand from your opponent and checks every move. Whoever reaches 101 points loses the game.',
            steps_ar: [
                'اختر اللعبة (51 أو كونكان) ونوع المباراة ومبلغ الدخول. يُحجز مبلغك فوراً عند المنصة.',
                'لكل لاعب 14 ورقة ومن يبدأ يأخذ 15 ويرمي أولاً. في كل دور: اسحب من الكومة أو خذ آخر ورقة مرمية، ثم ارمِ ورقة.',
                '51: أول نزول يجب أن يساوي 51 نقطة أو أكثر (سيري أو تريات). بعد النزول تستطيع الإضافة على أي نزول وتبديل الجوكر بالورقة الحقيقية. الورقة المرمية تؤخذ فقط لتنزل بها فوراً.',
                'كونكان: لا نزول أثناء اللعب؛ عندما تصبح أوراقك الـ14 كلها سيري وتريات ارمِ الورقة الأخيرة وأعلن "كونكان".',
                'الخاسر في كل جولة يُحسب عليه ما بقي في يده (في 51: 100 إذا لم ينزل، والضعف إذا نزّل الفائز كل ورقه مرة واحدة). من يصل إلى 101 يخسر، والجائزة تنتقل للفائز تلقائياً.',
            ],
            steps_en: [
                'Pick the game (51 or Konkan), the match type and the entry. Your entry is locked by the platform at once.',
                'Each player gets 14 cards; the starter gets 15 and discards first. Each turn: draw from the stock or take the last discard, then discard one card.',
                '51: your first lay-down must be worth 51 points or more (runs or sets). After that you may add to any meld and swap a joker for its real card. The discard may only be taken to lay it down at once.',
                'Konkan: nothing is laid down during play; when all 14 of your cards form runs and sets, discard the last one and declare.',
                'Each round the loser counts what is left in hand (in 51: 100 if never opened, doubled if the winner laid out the whole hand at once). Reaching 101 loses; the prize goes to the winner automatically.',
            ],
        },
    ],
};
// In-app games the server can referee itself.
var CT_ENGINES = ['domino', 'tawla', 'cards51', 'discs3'];
// Rounds or points a match of this mode is played to (domino): round_1 = one round, to_101 = 101 points.
function ctTarget(modeId) {
    var m = /^(?:to|bo3)_(\d{1,3})$/.exec(String(modeId || ''));
    return m ? parseInt(m[1], 10) : 1;
}
// Games needed to win: bo3_* = best of three (first to two).
function ctNeed(modeId) {
    return /(^|_)bo3(_|$)/.test(String(modeId || '')) ? 2 : 1;
}
// The game, mode and entry a player picked must exist and be switched on.
function ctCheckChallenge(nk, gameId, modeId, stake) {
    var games = ctLoad(nk).value.games || [];
    for (var i = 0; i < games.length; i++) {
        var g = games[i];
        if (g.id !== gameId)
            continue;
        if (!g.enabled)
            break;
        // practice-only games are never challenges (the dice game is played for dinars too, person vs person)
        if (g.practice_only && (stake !== 0 || rxIndexOf(CT_ENGINES, g.id) === -1))
            throw rxError(ERR.INVALID, 'free_only');
        if (g.type !== 'challenge' && !(g.type === 'realtime' && rxIndexOf(CT_ENGINES, g.id) !== -1))
            break;
        // the game's amounts are suggestions; the player types any whole amount unless the game fixes them
        // 0 = a free game (no dinars), allowed for the games the server plays
        if (stake !== 0 && g.fixedStakes && g.stakes && g.stakes.length && rxIndexOf(g.stakes, stake) === -1)
            throw rxError(ERR.INVALID, 'stake not allowed');
        if (stake < RX.STAKE_MIN && !(stake === 0 && g.type === 'realtime'))
            throw rxError(ERR.INVALID, 'stake not allowed');
        var modes = g.modes || [];
        if (!modeId)
            return { game: g, mode: modes.length ? modes[0] : null };
        for (var m = 0; m < modes.length; m++)
            if (modes[m].id === modeId)
                return { game: g, mode: modes[m] };
        throw rxError(ERR.INVALID, 'unknown match type');
    }
    throw rxError(ERR.INVALID, 'game not available for challenges');
}
function rxMergeOn(def, enabled) {
    var out = {};
    for (var k in def)
        out[k] = def[k];
    out.enabled = enabled;
    return out;
}
function ctLoad(nk) {
    var objs = nk.storageRead([{ collection: 'content', key: 'app', userId: RX.SYSTEM_USER }]);
    if (objs.length > 0) {
        var v = objs[0].value;
        if (!v.avatars || !v.avatars.length)
            v.avatars = CONTENT_DEFAULT.avatars; // saved before avatars existed
        // a game added in a server update (e.g. domino) shows up even in content saved before it
        var games = [];
        // 8 Ball Pool was replaced by eFootball
        for (var g0 = 0; g0 < (v.games || []).length; g0++)
            if (v.games[g0].id !== 'pool8')
                games.push(v.games[g0]);
        if (v.banners) {
            var keep = [];
            for (var b0 = 0; b0 < v.banners.length; b0++)
                if (String(v.banners[b0].link || '') !== 'game:pool8')
                    keep.push(v.banners[b0]);
            v.banners = keep;
        }
        for (var d = 0; d < CONTENT_DEFAULT.games.length; d++) {
            var def = CONTENT_DEFAULT.games[d];
            if (rxIndexOf(CT_ENGINES, def.id) === -1 && def.id !== 'discs3' && def.id !== 'efootball')
                continue;
            var have = false;
            for (var h = 0; h < games.length; h++) {
                if (games[h].id !== def.id)
                    continue;
                have = true;
                // the game became playable inside the app: take the new definition, keep on/off
                if (games[h].type !== 'realtime' && def.type === 'realtime')
                    games[h] = rxMergeOn(def, games[h].enabled !== false);
                // the dice game was free only when it was saved: it is played for dinars now
                if (def.id === 'discs3' && games[h].practice_only) {
                    delete games[h].practice_only;
                    if (!games[h].stakes || games[h].stakes.length < 2)
                        games[h].stakes = def.stakes;
                }
            }
            if (!have) {
                if (def.type === 'realtime')
                    games.unshift(def);
                else
                    games.push(def);
            }
        }
        v.games = games;
        return { value: v, version: objs[0].version };
    }
    return { value: CONTENT_DEFAULT, version: '*' };
}
function ctHttpsOrEmpty(v) {
    var s = String(v || '');
    return s === '' || (s.indexOf('https://') === 0 && s.length <= 500);
}
// Light validation so a typo in the dashboard cannot break the app.
function ctValidate(c) {
    if (!c || typeof c !== 'object')
        throw rxError(ERR.INVALID, 'content must be an object');
    if (!c.currency || !/^[A-Z]{2,5}$/.test(String(c.currency.code || '')))
        throw rxError(ERR.INVALID, 'currency code: 2-5 capital letters, e.g. dinars');
    var games = c.games;
    if (!games || !games.length)
        throw rxError(ERR.INVALID, 'at least one game is required');
    var ids = [];
    for (var i = 0; i < games.length; i++) {
        var g = games[i];
        if (!/^[a-z0-9_]{2,24}$/.test(String(g.id || '')))
            throw rxError(ERR.INVALID, 'game id: lowercase letters, digits, _');
        if (rxIndexOf(ids, g.id) !== -1)
            throw rxError(ERR.INVALID, 'duplicate game id ' + g.id);
        ids.push(g.id);
        if (!g.name_ar || !g.name_en)
            throw rxError(ERR.INVALID, 'game ' + g.id + ': Arabic and English names are required');
        if (g.type !== 'challenge' && g.type !== 'realtime')
            throw rxError(ERR.INVALID, 'game ' + g.id + ': type must be challenge or realtime');
        if (!ctHttpsOrEmpty(g.icon) || !ctHttpsOrEmpty(g.poster) || !ctHttpsOrEmpty(g.banner))
            throw rxError(ERR.INVALID, 'game ' + g.id + ': images must be https links');
        if (String(g.description_ar || '').length > 600 || String(g.description_en || '').length > 600)
            throw rxError(ERR.INVALID, 'game ' + g.id + ': description is too long (600 max)');
        var steps = (g.steps_ar || []).concat(g.steps_en || []);
        if (steps.length > 24)
            throw rxError(ERR.INVALID, 'game ' + g.id + ': too many steps');
        for (var st = 0; st < steps.length; st++)
            if (typeof steps[st] !== 'string' || steps[st].length > 400)
                throw rxError(ERR.INVALID, 'game ' + g.id + ': each step is text up to 400 letters');
        // media: a promo video, a photo gallery (e.g. the maps), and how to open the game itself
        if (!ctHttpsOrEmpty(g.video))
            throw rxError(ERR.INVALID, 'game ' + g.id + ': the video must be an https link');
        var gal = g.gallery || [];
        if (gal.length > 30)
            throw rxError(ERR.INVALID, 'game ' + g.id + ': 30 gallery pictures at most');
        for (var gi = 0; gi < gal.length; gi++) {
            if (!gal[gi] || !ctHttpsOrEmpty(gal[gi].url) || !gal[gi].url)
                throw rxError(ERR.INVALID, 'game ' + g.id + ': gallery pictures must be https links');
            if (String(gal[gi].caption_ar || '').length > 120 || String(gal[gi].caption_en || '').length > 120)
                throw rxError(ERR.INVALID, 'game ' + g.id + ': captions up to 120 letters');
        }
        if (g.android_package && !/^[a-zA-Z0-9_.]{3,120}$/.test(String(g.android_package)))
            throw rxError(ERR.INVALID, 'game ' + g.id + ': android package looks wrong');
        if (!ctHttpsOrEmpty(g.store_url))
            throw rxError(ERR.INVALID, 'game ' + g.id + ': store link must be https');
        var stakes = g.stakes || [];
        for (var s = 0; s < stakes.length; s++)
            if (!rxStakeAllowed(Number(stakes[s])))
                throw rxError(ERR.INVALID, 'game ' + g.id + ': entry ' + stakes[s] + ' is not allowed');
    }
    var avatars = c.avatars || [];
    for (var av = 0; av < avatars.length; av++) {
        if (!/^[a-z0-9_]{2,24}$/.test(String(avatars[av].id || '')) || !ctHttpsOrEmpty(avatars[av].image))
            throw rxError(ERR.INVALID, 'avatars: id (lowercase) and an https image each');
    }
    var banners = c.banners || [];
    for (var b = 0; b < banners.length; b++) {
        if (!ctHttpsOrEmpty(banners[b].image) || !ctHttpsOrEmpty(banners[b].video))
            throw rxError(ERR.INVALID, 'banner images and videos must be https links');
    }
}
function rpcContentGet(ctx, logger, nk, payload) {
    rxRequireUser(ctx);
    var c = ctLoad(nk);
    var out = JSON.stringify({ content: c.value, version: c.version });
    // A test server can serve the built-in images itself (RIVALX_CONTENT_BASE=https://.../content/).
    var base = (ctx.env && ctx.env['RIVALX_CONTENT_BASE']) || '';
    if (c.version === '*' && base.indexOf('https://') === 0)
        out = out.split(CT_BASE).join(base);
    return out;
}
function rpcContentSet(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'content');
    var req = rxParse(payload);
    var content = req.content;
    ctValidate(content);
    var cur = ctLoad(nk);
    if (req.version && cur.version !== '*' && req.version !== cur.version)
        throw rxError(ERR.ABORTED, 'content changed since you opened it; reload');
    var acks = nk.storageWrite([{ collection: 'content', key: 'app', userId: RX.SYSTEM_USER, value: content, version: cur.version, permissionRead: 0, permissionWrite: 0 }]);
    // Keep the previous version so a mistake can be undone.
    nk.storageWrite([{ collection: 'content_history', key: String(9999999999999 - Date.now()), userId: RX.SYSTEM_USER, value: cur.value, permissionRead: 0, permissionWrite: 0 }]);
    adAudit(nk, ctx, 'content', { note: 'content updated (' + content.games.length + ' games)' });
    return JSON.stringify({ version: acks[0].version });
}
// RivalX staff accounts: the people who run the platform from the dashboard.
// They are separate from player accounts: they sign in only through the dashboard
// (custom id "staff:<email>"), cannot play, and never appear among players.
//
// The first owner is activated once with a setup code whose SHA-256 is in the server
// setting RIVALX_SETUP_HASH (optionally only for RIVALX_OWNER_EMAIL). After an owner
// exists, setup is closed for good. The owner adds staff from the dashboard; each new
// person gets a one-time invite code and chooses their own password.
var ST_COLLECTION = 'staff';
var ST_INVITE_MS = 7 * 24 * 3600 * 1000;
var ST_MAX_FAILS = 5;
var ST_LOCK_MS = 15 * 60 * 1000;
// Owner recovery: a one-time code (only its SHA-256 is here, of the code without dashes, upper case)
// gives the owner's email a new password and the owner role, even when an owner already exists.
// RIVALX_RECOVERY_HASH in the server settings replaces the built-in one.
var ST_RECOVERY_HASH = '3b81da5f19e85c12d502d06cdd091785556020fbf1a373722a09448a9a0662f3';
var ST_OWNER_EMAIL = 'haedirasso@gmail.com';
// Dashboard passwords: 8 to 64 characters, no spaces (kept simple; 5 wrong tries lock for 15 minutes)
function stPasswordOk(p) {
    return p.length >= 8 && p.length <= 64 && !/\s/.test(p);
}
// The owner's email: the server setting RIVALX_OWNER_EMAIL, and always the built-in one.
function stIsOwnerEmail(ctx, email) {
    var env = String((ctx.env && ctx.env['RIVALX_OWNER_EMAIL']) || '').replace(/\s/g, '').toLowerCase();
    return email === ST_OWNER_EMAIL || (!!env && email === env);
}
function stEmail(raw) {
    var e = String(raw || '').replace(/\s/g, '').toLowerCase();
    if (!axEmailOk(e))
        throw rxError(ERR.INVALID, 'bad email');
    return e;
}
function stRead(nk, email) {
    var objs = nk.storageRead([{ collection: ST_COLLECTION, key: email, userId: RX.SYSTEM_USER }]);
    return objs.length ? { value: objs[0].value, version: objs[0].version } : null;
}
function stWrite(nk, email, value, version) {
    nk.storageWrite([{ collection: ST_COLLECTION, key: email, userId: RX.SYSTEM_USER, value: value, version: version, permissionRead: 0, permissionWrite: 0 }]);
}
function stAll(nk) {
    var out = [];
    var cursor = undefined;
    do {
        var page = nk.storageList(RX.SYSTEM_USER, ST_COLLECTION, 100, cursor);
        var objs = page.objects || [];
        for (var i = 0; i < objs.length; i++)
            if (objs[i].key !== '_recovery')
                out.push(objs[i].value);
        cursor = page.cursor || undefined;
    } while (cursor);
    return out;
}
function stOwnerExists(nk) {
    var all = stAll(nk);
    for (var i = 0; i < all.length; i++)
        if (!all[i].disabled && all[i].hash && rxIndexOf(all[i].roles || [], 'owner') !== -1)
            return true;
    return false;
}
function stCleanRoles(roles) {
    var out = [];
    var list = roles || [];
    for (var i = 0; i < list.length; i++)
        if (rxIndexOf(ROLE_NAMES, list[i]) !== -1 && rxIndexOf(out, list[i]) === -1)
            out.push(list[i]);
    return out;
}
function stCode(nk) {
    var a = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    var s = '';
    for (var i = 0; i < 8; i++)
        s += a.charAt(rxRandomInt(nk, 0, a.length - 1));
    return s.slice(0, 4) + '-' + s.slice(4);
}
function stCodeHash(nk, email, code) {
    return nk.sha256Hash(email + ':' + String(code || '').replace(/[\s-]/g, '').toUpperCase());
}
function stUsername(nk, email) {
    var local = email.split('@')[0].replace(/[^a-z0-9_]/g, '').slice(0, 10) || 'team';
    return 'staff_' + local + '_' + nk.uuidv4().slice(0, 4);
}
function stFail(nk, email, rec) {
    if (!rec)
        return;
    var v = rec.value;
    v.fails = (v.fails || 0) + 1;
    if (v.fails >= ST_MAX_FAILS) {
        v.lockUntil = Date.now() + ST_LOCK_MS;
        v.fails = 0;
    }
    try {
        stWrite(nk, email, v, rec.version);
    }
    catch (e) { }
}
// Sign-in with Google: the Google account's verified email must be this staff member's
// (or the owner's email). Returns true when it signed in; throws when Google refuses.
function stGoogle(ctx, logger, nk, email, token) {
    if (token.length > 4096)
        throw rxError(ERR.INVALID, 'google_failed');
    var info = {};
    try {
        var res = nk.httpRequest('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), 'get', {}, '', 6000);
        if (res.code !== 200)
            throw new Error('tokeninfo ' + res.code);
        info = JSON.parse(res.body);
    }
    catch (e) {
        logger.warn('dashboard google sign-in refused: %s', String(e));
        throw rxError(ERR.PERMISSION, 'google_failed');
    }
    var aud = String((ctx.env && ctx.env['GOOGLE_WEB_CLIENT_ID']) || AX_GOOGLE_CLIENT);
    if (info['aud'] !== aud || (info['iss'] !== 'accounts.google.com' && info['iss'] !== 'https://accounts.google.com'))
        throw rxError(ERR.PERMISSION, 'google_failed');
    if (String(info['email_verified']) !== 'true' || String(info['email'] || '').toLowerCase() !== email)
        throw rxError(ERR.PERMISSION, 'google_failed');
    var rec = stRead(nk, email);
    var isOwner = stIsOwnerEmail(ctx, email);
    if (!isOwner && (!rec || rec.value.disabled || !(rec.value.roles || []).length))
        throw rxError(ERR.PERMISSION, 'not staff: ' + email);
    var v = rec ? rec.value : {};
    v.email = email;
    v.name = v.name || (isOwner ? 'Owner' : '');
    var roles = v.roles || [];
    if (isOwner && rxIndexOf(roles, 'owner') === -1)
        roles.push('owner');
    v.roles = roles;
    if (isOwner)
        v.disabled = false;
    v.fails = 0;
    v.lockUntil = 0;
    v.username = v.username || stUsername(nk, email);
    v.createdAt = v.createdAt || Date.now();
    if (!rec)
        v.by = 'google';
    stWrite(nk, email, v, rec ? rec.version : '*');
    return true;
}
// The owner's one-time recovery code. Returns true when it was used (the owner then has the new password).
function stRecover(ctx, logger, nk, email, code, password) {
    var want = String((ctx.env && ctx.env['RIVALX_RECOVERY_HASH']) || ST_RECOVERY_HASH).toLowerCase();
    if (!want || !stIsOwnerEmail(ctx, email))
        return false;
    var h = nk.sha256Hash(String(code).replace(/[\s-]/g, '').toUpperCase());
    if (h !== want)
        return false;
    var used = nk.storageRead([{ collection: ST_COLLECTION, key: '_recovery', userId: RX.SYSTEM_USER }]);
    var list = used.length ? used[0].value.used || [] : [];
    if (rxIndexOf(list, h) !== -1)
        return false; // each recovery code works once
    if (!stPasswordOk(password))
        throw rxError(ERR.INVALID, 'weak_password');
    list.push(h);
    nk.storageWrite([{ collection: ST_COLLECTION, key: '_recovery', userId: RX.SYSTEM_USER, value: { used: list }, version: used.length ? used[0].version : '*', permissionRead: 0, permissionWrite: 0 }]);
    var rec = stRead(nk, email);
    var now = Date.now();
    var v = rec ? rec.value : {};
    v.email = email;
    v.name = v.name || 'Owner';
    var roles = v.roles || [];
    if (rxIndexOf(roles, 'owner') === -1)
        roles.push('owner');
    v.roles = roles;
    v.hash = nk.bcryptHash(password);
    v.disabled = false;
    v.inviteHash = '';
    v.inviteExp = 0;
    v.fails = 0;
    v.lockUntil = 0;
    v.username = v.username || stUsername(nk, email);
    v.createdAt = v.createdAt || now;
    v.by = 'recovery';
    v.recoveredAt = now;
    stWrite(nk, email, v, rec ? rec.version : '*');
    logger.warn('RivalX: owner account recovered for %s', email);
    return true;
}
// Dashboard sign-in. Replaces the "custom" authentication players are not allowed to use.
function stBeforeCustom(ctx, logger, nk, data) {
    var acc = data.account || {};
    var id = String(acc.id || '');
    if (id.indexOf('staff:') !== 0)
        throw rxError(ERR.PERMISSION, 'sign in with email');
    var email = stEmail(id.slice(6));
    var vars = acc.vars || {};
    var password = String(vars['password'] || '');
    var code = String(vars['code'] || '').replace(/\s/g, '');
    acc.vars = {}; // secrets never go into the session token
    acc.id = 'staff:' + email;
    var rec = stRead(nk, email);
    var google = String(vars['google'] || '');
    var byGoogle = !!google && stGoogle(ctx, logger, nk, email, google);
    var recovered = !byGoogle && !!code && stRecover(ctx, logger, nk, email, code, password);
    if (byGoogle || recovered)
        rec = stRead(nk, email);
    else if (rec && rec.value.lockUntil && rec.value.lockUntil > Date.now())
        throw rxError(ERR.PERMISSION, 'too many attempts, try again in 15 minutes');
    var now = Date.now();
    if (byGoogle || recovered) {
        // signed in with Google, or the owner's recovery code set a new password (above)
    }
    else if (code) {
        if (!stPasswordOk(password))
            throw rxError(ERR.INVALID, 'weak_password');
        var setupHash = String((ctx.env && ctx.env['RIVALX_SETUP_HASH']) || '').toLowerCase();
        var ownerEmail = String((ctx.env && ctx.env['RIVALX_OWNER_EMAIL']) || '').replace(/\s/g, '').toLowerCase();
        if (rec && !rec.value.disabled && rec.value.inviteHash && rec.value.inviteExp > now && stCodeHash(nk, email, code) === rec.value.inviteHash) {
            // invited staff member (or a password reset by the owner) sets their password
            rec.value.hash = nk.bcryptHash(password);
            rec.value.inviteHash = '';
            rec.value.inviteExp = 0;
            rec.value.fails = 0;
            if (!rec.value.username)
                rec.value.username = stUsername(nk, email);
            stWrite(nk, email, rec.value, rec.version);
        }
        else if (setupHash && nk.sha256Hash(code) === setupHash && (!ownerEmail || ownerEmail === email) && !stOwnerExists(nk)) {
            // first owner, once
            var v = rec ? rec.value : {};
            v.email = email;
            v.name = v.name || 'Owner';
            v.roles = ['owner'];
            v.hash = nk.bcryptHash(password);
            v.disabled = false;
            v.inviteHash = '';
            v.username = v.username || stUsername(nk, email);
            v.createdAt = v.createdAt || now;
            v.by = 'setup';
            stWrite(nk, email, v, rec ? rec.version : '*');
            logger.info('RivalX: first owner activated for %s', email);
        }
        else {
            stFail(nk, email, rec);
            throw rxError(ERR.PERMISSION, 'wrong code');
        }
        rec = stRead(nk, email);
    }
    else if (!rec || rec.value.disabled || !rec.value.hash || !nk.bcryptCompare(rec.value.hash, password)) {
        stFail(nk, email, rec);
        throw rxError(ERR.PERMISSION, 'wrong email or password');
    }
    else if (rec.value.fails) {
        rec.value.fails = 0;
        try {
            stWrite(nk, email, rec.value, rec.version);
        }
        catch (e) { }
    }
    data.create = true;
    data.username = rec.value.username;
    return data;
}
// Roles of a staff account (by its Nakama user), or null if the user is not staff.
function stRolesOfUser(nk, userId) {
    var customId = '';
    try {
        customId = String(nk.accountGetId(userId).customId || '');
    }
    catch (e) {
        return null;
    }
    if (customId.indexOf('staff:') !== 0)
        return null;
    var rec = stRead(nk, customId.slice(6));
    if (!rec || rec.value.disabled || !rec.value.hash)
        return [];
    return stCleanRoles(rec.value.roles);
}
function stIsStaff(nk, userId) {
    return stRolesOfUser(nk, userId) !== null;
}
function stView(v, ids, nk) {
    var userId = ids[v.email] || '';
    return {
        email: v.email,
        name: v.name || '',
        roles: stCleanRoles(v.roles),
        disabled: !!v.disabled,
        active: !!v.hash,
        invitePending: !!v.inviteHash && v.inviteExp > Date.now(),
        userId: userId,
        username: v.username || '',
        coins: userId ? rxBalance(nk, userId) : 0,
        createdAt: v.createdAt || 0,
    };
}
function stUserIds(nk) {
    var rows = nk.sqlQuery("SELECT id, custom_id FROM users WHERE custom_id LIKE 'staff:%'", []);
    var out = {};
    for (var i = 0; i < rows.length; i++)
        out[String(rows[i].custom_id).slice(6)] = String(rows[i].id);
    return out;
}
function stNewInvite(nk, email, v) {
    var code = stCode(nk);
    v.inviteHash = stCodeHash(nk, email, code);
    v.inviteExp = Date.now() + ST_INVITE_MS;
    return code;
}
function rpcStaffList(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'owner');
    var ids = stUserIds(nk);
    var all = stAll(nk);
    var out = [];
    for (var i = 0; i < all.length; i++)
        out.push(stView(all[i], ids, nk));
    return JSON.stringify({ staff: out, roles: ROLE_NAMES });
}
// Add a person or change their name/roles. A new person gets a one-time invite code.
function rpcStaffSave(ctx, logger, nk, payload) {
    var me = rxRequireRole(ctx, nk, 'owner');
    var req = rxParse(payload);
    var email = stEmail(req.email);
    var roles = stCleanRoles(req.roles);
    if (!roles.length)
        throw rxError(ERR.INVALID, 'choose at least one role');
    var rec = stRead(nk, email);
    var v = rec ? rec.value : { email: email, createdAt: Date.now(), by: ctx.username || me, hash: '', disabled: false };
    // never leave the platform without an owner
    if (rec && rxIndexOf(v.roles || [], 'owner') !== -1 && rxIndexOf(roles, 'owner') === -1 && stOwnerCount(nk) <= 1)
        throw rxError(ERR.FAILED_PRECONDITION, 'the last owner cannot be removed');
    v.name = String(req.name || v.name || '').slice(0, 40);
    v.roles = roles;
    var code = '';
    if (!rec)
        code = stNewInvite(nk, email, v);
    stWrite(nk, email, v, rec ? rec.version : '*');
    adAudit(nk, ctx, 'staff', { note: (rec ? 'changed ' : 'added ') + email + ' (' + roles.join(', ') + ')' });
    return JSON.stringify({ email: email, inviteCode: code });
}
function stOwnerCount(nk) {
    var n = 0;
    var all = stAll(nk);
    for (var i = 0; i < all.length; i++)
        if (!all[i].disabled && rxIndexOf(all[i].roles || [], 'owner') !== -1)
            n++;
    return n;
}
// New one-time code: used for a lost password. The old password stops working at once.
function rpcStaffInvite(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'owner');
    var email = stEmail(rxParse(payload).email);
    var rec = stRead(nk, email);
    if (!rec)
        throw rxError(ERR.NOT_FOUND, 'no staff member with that email');
    rec.value.hash = '';
    rec.value.lockUntil = 0;
    var code = stNewInvite(nk, email, rec.value);
    stWrite(nk, email, rec.value, rec.version);
    adAudit(nk, ctx, 'staff', { note: 'new sign-in code for ' + email });
    return JSON.stringify({ email: email, inviteCode: code });
}
function rpcStaffDisable(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'owner');
    var req = rxParse(payload);
    var email = stEmail(req.email);
    var rec = stRead(nk, email);
    if (!rec)
        throw rxError(ERR.NOT_FOUND, 'no staff member with that email');
    var off = req.disabled !== false;
    if (off && rxIndexOf(rec.value.roles || [], 'owner') !== -1 && stOwnerCount(nk) <= 1)
        throw rxError(ERR.FAILED_PRECONDITION, 'the last owner cannot be removed');
    rec.value.disabled = off;
    stWrite(nk, email, rec.value, rec.version);
    adAudit(nk, ctx, 'staff', { note: (off ? 'disabled ' : 'enabled ') + email });
    return JSON.stringify({ email: email, disabled: off });
}
// Customer support: a player asks to be called back (phone number and the problem in a few
// words); the team sees the requests in the dashboard and marks them done.
var SP_COLLECTION = 'support';
var SP_MAX_OPEN = 3;
function rpcSupportCallback(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    if (rxIsGuest(nk, userId))
        throw rxError(ERR.PERMISSION, 'verify your email first');
    var req = rxParse(payload);
    var phone = String(req.phone || '').replace(/[\s\-()]/g, '');
    if (!/^\+?[0-9]{7,15}$/.test(phone))
        throw rxError(ERR.INVALID, 'phone number looks wrong');
    var problem = String(req.problem || '').replace(/\s+/g, ' ').trim();
    if (problem.length < 5 || problem.length > 500)
        throw rxError(ERR.INVALID, 'describe the problem in 5 to 500 letters');
    // a player can have only a few requests waiting
    var open = 0;
    var mine = nk.storageList(RX.SYSTEM_USER, SP_COLLECTION, 100, undefined);
    var objs = mine.objects || [];
    for (var i = 0; i < objs.length; i++)
        if (objs[i].value['userId'] === userId && objs[i].value['status'] === 'open')
            open++;
    if (open >= SP_MAX_OPEN)
        throw rxError(ERR.FAILED_PRECONDITION, 'you already have requests waiting; the team will call you');
    var id = nk.uuidv4();
    var acc = nk.accountGetId(userId);
    nk.storageWrite([
        {
            collection: SP_COLLECTION,
            key: Date.now() + '_' + id.slice(0, 8),
            userId: RX.SYSTEM_USER,
            value: { id: id, userId: userId, username: acc.user.username, phone: phone, problem: problem, status: 'open', at: Date.now() },
            permissionRead: 0,
            permissionWrite: 0,
        },
    ]);
    logger.info('support callback requested by %s', userId);
    return JSON.stringify({ ok: true, id: id });
}
function spAll(nk) {
    var out = [];
    var cursor = undefined;
    do {
        var page = nk.storageList(RX.SYSTEM_USER, SP_COLLECTION, 100, cursor);
        var objs = page.objects || [];
        for (var i = 0; i < objs.length; i++)
            out.push({ key: objs[i].key, value: objs[i].value, version: objs[i].version });
        cursor = page.cursor || undefined;
    } while (cursor && out.length < 1000);
    return out;
}
function rpcAdminSupportList(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'referee');
    var all = spAll(nk);
    all.sort(function (a, b) {
        return (b.value['at'] || 0) - (a.value['at'] || 0);
    });
    var list = [];
    for (var i = 0; i < all.length && list.length < 200; i++) {
        var v = all[i].value;
        list.push({ key: all[i].key, username: v['username'], phone: v['phone'], problem: v['problem'], status: v['status'], at: v['at'], doneBy: v['doneBy'] || '' });
    }
    return JSON.stringify({ requests: list });
}
function rpcAdminSupportDone(ctx, logger, nk, payload) {
    var staffId = rxRequireRole(ctx, nk, 'referee');
    var req = rxParse(payload);
    var key = String(req.key || '');
    var r = nk.storageRead([{ collection: SP_COLLECTION, key: key, userId: RX.SYSTEM_USER }]);
    if (!r.length)
        throw rxError(ERR.NOT_FOUND, 'request not found');
    var v = r[0].value;
    v['status'] = 'done';
    v['doneBy'] = nk.accountGetId(staffId).user.username;
    v['doneAt'] = Date.now();
    nk.storageWrite([{ collection: SP_COLLECTION, key: key, userId: RX.SYSTEM_USER, value: v, version: r[0].version, permissionRead: 0, permissionWrite: 0 }]);
    return JSON.stringify({ ok: true });
}
// Selling balance to streamers and celebrities: players the owner marked as celebrities buy in
// the app (the owner can also buy from the dashboard).
// Players never buy: they get balance only as gifts and prizes.
//
// The streamer pays by Zain Cash, FIB, SuperQi or an Asiacell card outside the app, then sends an
// order from the dashboard with the transfer number (or the card number) and a photo of the
// receipt. A treasurer checks the money arrived and approves: the coins move from the reserve to
// the streamer, once. The owner sets the payment numbers, the rate and the minimum.
var SL_ORDERS = 'rx_orders';
var SL_REFS = 'rx_pay_refs';
var SL_MAX_PENDING = 5;
var SL_IMG_MAX = 320000;
var SL_ALLOWED = ['zaincash', 'superqi', 'fib'];
var SL_DEFAULT = {
    rate: 1000,
    minIqd: 10000,
    maxIqd: 5000000,
    methods: [
        { id: 'zaincash', label: 'زين كاش', kind: 'transfer', number: '', name: '', note: '', enabled: true },
        { id: 'superqi', label: 'سوبر كي', kind: 'transfer', number: '', name: '', note: '', enabled: true },
        { id: 'fib', label: 'FIB المصرف الأول', kind: 'transfer', number: '', name: '', note: '', enabled: true },
    ],
};
function slSettings(nk) {
    var v = {};
    try {
        var objs = nk.storageRead([{ collection: 'admin', key: 'sales', userId: RX.SYSTEM_USER }]);
        if (objs.length > 0)
            v = objs[0].value;
    }
    catch (e) { }
    var methods = [];
    var given = (v['methods'] || SL_DEFAULT.methods);
    // deposits use the same three wallets as withdrawals: Zain Cash, SuperQi, FIB (no top-up cards)
    for (var i = 0; i < given.length && i < 12; i++) {
        var cm = slCleanMethod(given[i]);
        if (SL_ALLOWED.indexOf(cm.id) === -1 || cm.kind === 'card')
            continue;
        methods.push(cm);
    }
    for (var d = 0; d < SL_DEFAULT.methods.length; d++) {
        var seen = false;
        for (var k = 0; k < methods.length; k++)
            if (methods[k].id === SL_DEFAULT.methods[d].id)
                seen = true;
        if (!seen)
            methods.push(SL_DEFAULT.methods[d]);
    }
    methods.sort(function (a, b) {
        return SL_ALLOWED.indexOf(a.id) - SL_ALLOWED.indexOf(b.id);
    });
    return {
        rate: v['rate'] > 0 ? Math.floor(v['rate']) : SL_DEFAULT.rate,
        minIqd: v['minIqd'] > 0 ? Math.floor(v['minIqd']) : SL_DEFAULT.minIqd,
        maxIqd: v['maxIqd'] > 0 ? Math.floor(v['maxIqd']) : SL_DEFAULT.maxIqd,
        methods: methods,
    };
}
function slCleanMethod(m) {
    var s = function (x, n) {
        return String(x === undefined || x === null ? '' : x).replace(/[\u0000-\u001f<>]/g, '').substr(0, n);
    };
    var id = s(m && m.id, 24).toLowerCase().replace(/[^a-z0-9_]/g, '') || 'method';
    return {
        id: id,
        label: s(m.label, 40) || id,
        kind: m.kind === 'card' ? 'card' : 'transfer',
        number: s(m.number, 40),
        name: s(m.name, 60),
        note: s(m.note, 200),
        enabled: m.enabled !== false,
    };
}
function slCoinsFor(iqd, rate) {
    return Math.floor((iqd * rate) / 1000);
}
function slOrderKey(at, id) {
    return String(9999999999999 - at) + '_' + id;
}
function slFind(nk, id) {
    if (!/^PO[0-9]{9}$/.test(id))
        return null;
    var idx = nk.storageRead([{ collection: SL_ORDERS + '_idx', key: id, userId: RX.SYSTEM_USER }]);
    if (idx.length === 0)
        return null;
    var key = idx[0].value['key'];
    var objs = nk.storageRead([{ collection: SL_ORDERS, key: key, userId: RX.SYSTEM_USER }]);
    if (objs.length === 0)
        return null;
    return { key: key, value: objs[0].value, version: objs[0].version };
}
// What a list shows: everything but the receipt photo.
function slView(o, withPhoto) {
    var out = {};
    for (var k in o)
        if (k !== 'photo')
            out[k] = o[k];
    out['hasPhoto'] = !!o['photo'];
    if (withPhoto)
        out['photo'] = o['photo'] || '';
    return out;
}
// ---- streamers ----
// Deposits are open to every player with a verified account (and to distributors).
function slRequireBuyer(ctx, nk) {
    var userId = rxRequireUser(ctx);
    if (rxHasRole(ctx, nk, userId, 'distributor'))
        return userId;
    if (rxIsGuest(nk, userId))
        throw rxError(ERR.PERMISSION, 'sign in first');
    rxRequireVerified(nk, userId);
    return userId;
}
function rpcSalesInfo(ctx, logger, nk, payload) {
    slRequireBuyer(ctx, nk);
    var st = slSettings(nk);
    var methods = [];
    for (var i = 0; i < st.methods.length; i++)
        if (st.methods[i].enabled && (st.methods[i].number || st.methods[i].kind === 'card'))
            methods.push(st.methods[i]);
    return JSON.stringify({ rate: st.rate, minIqd: st.minIqd, maxIqd: st.maxIqd, methods: methods });
}
function rpcPurchaseSubmit(ctx, logger, nk, payload) {
    var by = slRequireBuyer(ctx, nk);
    var req = rxParse(payload);
    var st = slSettings(nk);
    var method = null;
    for (var i = 0; i < st.methods.length; i++)
        if (st.methods[i].id === String(req.method || '') && st.methods[i].enabled)
            method = st.methods[i];
    if (!method)
        throw rxError(ERR.INVALID, 'choose a payment method');
    var iqd = Number(req.iqd);
    if (!(iqd > 0) || iqd !== Math.floor(iqd))
        throw rxError(ERR.INVALID, 'write the amount you paid in dinars');
    if (iqd < st.minIqd)
        throw rxError(ERR.INVALID, 'below the minimum purchase');
    if (iqd > st.maxIqd)
        throw rxError(ERR.INVALID, 'above the maximum purchase');
    var ref = String(req.ref || '').replace(/\s/g, '');
    if (method.kind === 'card') {
        if (!/^[0-9]{10,20}$/.test(ref))
            throw rxError(ERR.INVALID, 'write the card number (digits only)');
    }
    else if (!/^[A-Za-z0-9-]{4,40}$/.test(ref)) {
        throw rxError(ERR.INVALID, 'write the transfer (transaction) number from the receipt');
    }
    var photo = String(req.photo || '');
    if (method.kind !== 'card' && !photo)
        throw rxError(ERR.INVALID, 'attach a photo of the receipt');
    if (photo) {
        if (!/^(\/9j\/|iVBOR)[A-Za-z0-9+\/=]+$/.test(photo))
            throw rxError(ERR.INVALID, 'send a JPEG or PNG image');
        if (photo.length > SL_IMG_MAX)
            throw rxError(ERR.INVALID, 'image too large');
    }
    var phone = String(req.phone || '').replace(/[^0-9+]/g, '').substr(0, 16);
    var payer = String(req.payer || '').replace(/[\u0000-\u001f<>]/g, '').substr(0, 60);
    // the same transfer or card is accepted once (unless it was rejected)
    var refKey = method.id + ':' + ref.toUpperCase();
    try {
        nk.storageWrite([{ collection: SL_REFS, key: refKey, userId: RX.SYSTEM_USER, value: { by: by, at: Date.now() }, version: '*', permissionRead: 0, permissionWrite: 0 }]);
    }
    catch (e) {
        throw rxError(ERR.ALREADY_EXISTS, 'this transfer or card was already sent');
    }
    var mine = slMine(nk, by);
    var pending = 0;
    for (var j = 0; j < mine.length; j++)
        if (mine[j]['status'] === 'pending')
            pending++;
    if (pending >= SL_MAX_PENDING) {
        nk.storageDelete([{ collection: SL_REFS, key: refKey, userId: RX.SYSTEM_USER }]);
        throw rxError(ERR.FAILED_PRECONDITION, 'too many orders waiting; wait for them to be checked');
    }
    var at = Date.now();
    var id = 'PO';
    for (var d = 0; d < 9; d++)
        id += String(rxRandomInt(nk, 0, 9));
    var key = slOrderKey(at, id);
    var order = {
        id: id,
        at: at,
        by: by,
        byName: ctx.username || '',
        email: (nk.accountGetId(by).email || ''),
        method: method.id,
        methodLabel: method.label,
        kind: method.kind,
        payTo: method.number,
        iqd: iqd,
        rate: st.rate,
        coins: slCoinsFor(iqd, st.rate),
        ref: ref,
        refKey: refKey,
        phone: phone,
        payer: payer,
        photo: photo,
        status: 'pending',
        note: '',
        resolvedBy: '',
        resolvedAt: 0,
    };
    nk.storageWrite([
        { collection: SL_ORDERS, key: key, userId: RX.SYSTEM_USER, value: order, permissionRead: 0, permissionWrite: 0 },
        { collection: SL_ORDERS + '_idx', key: id, userId: RX.SYSTEM_USER, value: { key: key }, permissionRead: 0, permissionWrite: 0 },
        { collection: SL_ORDERS + '_by', key: key, userId: by, value: { id: id }, permissionRead: 0, permissionWrite: 0 },
    ]);
    adAudit(nk, ctx, 'purchase_order', { userId: by, username: ctx.username || '', amount: order.coins, note: id + ' · ' + iqd + ' IQD · ' + method.label });
    return JSON.stringify(slView(order, false));
}
function slMine(nk, userId) {
    var res = nk.storageList(userId, SL_ORDERS + '_by', 30);
    var reads = [];
    var objs = res.objects || [];
    for (var i = 0; i < objs.length; i++)
        reads.push({ collection: SL_ORDERS, key: objs[i].key, userId: RX.SYSTEM_USER });
    if (reads.length === 0)
        return [];
    var got = nk.storageRead(reads);
    var out = [];
    for (var j = 0; j < got.length; j++)
        out.push(got[j].value);
    out.sort(function (a, b) {
        return b['at'] - a['at'];
    });
    return out;
}
function rpcPurchaseMine(ctx, logger, nk, payload) {
    var by = slRequireBuyer(ctx, nk);
    var list = slMine(nk, by);
    var out = [];
    for (var i = 0; i < list.length; i++)
        out.push(slView(list[i], false));
    return JSON.stringify({ orders: out });
}
// ---- treasurers ----
function rpcAdminSales(ctx, logger, nk, payload) {
    wlRequireMoneyStaff(ctx, nk);
    var req = rxParse(payload);
    var status = String(req.status || '');
    var out = [];
    var pending = 0;
    var cursor = undefined;
    for (var page = 0; page < 10; page++) {
        var res = nk.storageList(RX.SYSTEM_USER, SL_ORDERS, 100, cursor);
        var objs = res.objects || [];
        for (var i = 0; i < objs.length; i++) {
            var o = objs[i].value;
            if (o['status'] === 'pending')
                pending++;
            if (status && o['status'] !== status)
                continue;
            if (out.length < 60)
                out.push(slView(o, false));
        }
        cursor = res.cursor || undefined;
        if (!cursor)
            break;
    }
    return JSON.stringify({ orders: out, pending: pending });
}
function rpcAdminSaleGet(ctx, logger, nk, payload) {
    wlRequireMoneyStaff(ctx, nk);
    var f = slFind(nk, String(rxParse(payload).id || ''));
    if (!f)
        throw rxError(ERR.NOT_FOUND, 'no such order');
    return JSON.stringify(slView(f.value, true));
}
// Approve (the coins go to the streamer from the reserve) or reject (the transfer number is freed).
function rpcAdminSaleResolve(ctx, logger, nk, payload) {
    var by = wlRequireMoneyStaff(ctx, nk);
    var req = rxParse(payload);
    var f = slFind(nk, String(req.id || ''));
    if (!f)
        throw rxError(ERR.NOT_FOUND, 'no such order');
    var o = f.value;
    if (o['status'] !== 'pending')
        throw rxError(ERR.FAILED_PRECONDITION, 'this order was already handled');
    var approve = req.approve === true;
    var note = String(req.note || '').replace(/[\u0000-\u001f<>]/g, '').substr(0, 200);
    if (!approve && note.replace(/\s/g, '').length < 3)
        throw rxError(ERR.INVALID, 'write why it is rejected');
    // claim the order first so two treasurers can never pay it twice
    o['status'] = approve ? 'approving' : 'rejected';
    o['resolvedBy'] = ctx.username || by;
    o['resolvedAt'] = Date.now();
    o['note'] = note;
    try {
        nk.storageWrite([{ collection: SL_ORDERS, key: f.key, userId: RX.SYSTEM_USER, value: o, version: f.version, permissionRead: 0, permissionWrite: 0 }]);
    }
    catch (e) {
        throw rxError(ERR.ABORTED, 'someone else is handling this order');
    }
    if (!approve) {
        nk.storageDelete([{ collection: SL_REFS, key: o['refKey'], userId: RX.SYSTEM_USER }]);
        adAudit(nk, ctx, 'purchase_reject', { userId: o['by'], username: o['byName'], amount: 0, note: o['id'] + ' · ' + note });
        try {
            rxNotify(nk, o['by'], 'order', { id: o['id'], status: 'rejected', note: note }, 101, null, true);
        }
        catch (e) { }
        return JSON.stringify(slView(o, false));
    }
    var coins = o['coins'];
    try {
        trReserveDaily(nk, by, coins);
        try {
            bankMove(nk, [{ from: BANK_RESERVE, to: o['by'], amount: coins }], { reason: 'purchase', order: o['id'], iqd: o['iqd'], method: o['method'], by: by, byName: ctx.username || '' }, { grantedTotal: coins, soldTotal: coins, soldIqd: o['iqd'] });
            ptAdd(nk, logger, o['by'], coins);
        }
        catch (e) {
            throw rxError(ERR.FAILED_PRECONDITION, 'the reserve does not have that many coins (mint more first)');
        }
    }
    catch (e) {
        // nothing was paid: put the order back
        var back = nk.storageRead([{ collection: SL_ORDERS, key: f.key, userId: RX.SYSTEM_USER }]);
        if (back.length) {
            var v = back[0].value;
            v['status'] = 'pending';
            v['resolvedBy'] = '';
            v['resolvedAt'] = 0;
            nk.storageWrite([{ collection: SL_ORDERS, key: f.key, userId: RX.SYSTEM_USER, value: v, permissionRead: 0, permissionWrite: 0 }]);
        }
        throw e;
    }
    o['status'] = 'approved';
    nk.storageWrite([{ collection: SL_ORDERS, key: f.key, userId: RX.SYSTEM_USER, value: o, permissionRead: 0, permissionWrite: 0 }]);
    adAudit(nk, ctx, 'purchase_approve', { userId: o['by'], username: o['byName'], amount: coins, note: o['id'] + ' · ' + o['iqd'] + ' IQD · ' + o['methodLabel'] });
    try {
        rxNotify(nk, o['by'], 'coins', { amount: coins, kind: 'purchase', note: o['id'] }, RX.NOTIFY_COINS_RECEIVED, null, true);
    }
    catch (e) { }
    return JSON.stringify(slView(o, false));
}
function rpcAdminSalesSettings(ctx, logger, nk, payload) {
    wlRequireMoneyStaff(ctx, nk);
    var req = rxParse(payload);
    if (req.set) {
        var s = req.set;
        var methods = [];
        var given = (s.methods || []);
        // deposits use the same three wallets as withdrawals: Zain Cash, SuperQi, FIB (no top-up cards)
        for (var i = 0; i < given.length && i < 12; i++) {
            var cm = slCleanMethod(given[i]);
            if (SL_ALLOWED.indexOf(cm.id) === -1 || cm.kind === 'card')
                continue;
            methods.push(cm);
        }
        for (var d = 0; d < SL_DEFAULT.methods.length; d++) {
            var seen = false;
            for (var k = 0; k < methods.length; k++)
                if (methods[k].id === SL_DEFAULT.methods[d].id)
                    seen = true;
            if (!seen)
                methods.push(SL_DEFAULT.methods[d]);
        }
        methods.sort(function (a, b) {
            return SL_ALLOWED.indexOf(a.id) - SL_ALLOWED.indexOf(b.id);
        });
        var next = {
            rate: Math.max(1, Math.min(1000000, Math.floor(Number(s.rate) || 0))),
            minIqd: Math.max(1000, Math.floor(Number(s.minIqd) || 0)),
            maxIqd: Math.max(1000, Math.floor(Number(s.maxIqd) || 0)),
            methods: methods,
        };
        if (next.maxIqd < next.minIqd)
            throw rxError(ERR.INVALID, 'the maximum must be above the minimum');
        nk.storageWrite([{ collection: 'admin', key: 'sales', userId: RX.SYSTEM_USER, value: next, permissionRead: 0, permissionWrite: 0 }]);
        adAudit(nk, ctx, 'sales_settings', { note: 'rate ' + next.rate + ' / 1000 IQD · ' + methods.length + ' methods' });
    }
    return JSON.stringify(slSettings(nk));
}
// Account verification, like the check mark on TikTok. A signed-in player asks for it from their
// account page with their platform, link and followers; the owner looks at it in the dashboard
// and approves or rejects. A verified account shows the check next to its name and is a
// celebrity: it can buy points in the app and give them to players.
var VF_REQ = 'rx_verify';
var VF_PLATFORMS = ['tiktok', 'youtube', 'instagram', 'snapchat', 'facebook', 'x', 'twitch', 'kick', 'other'];
function vfState(nk, userId) {
    var m = wlMeta(nk, userId).value;
    return { status: m['creator'] === true ? 'approved' : m['verifyStatus'] || 'none', note: m['verifyNote'] || '' };
}
function vfSetMeta(nk, userId, fields) {
    for (var attempt = 0; attempt < 5; attempt++) {
        var meta = wlMeta(nk, userId);
        for (var k in fields)
            meta.value[k] = fields[k];
        try {
            wlWriteMeta(nk, userId, meta.value, meta.version);
            return;
        }
        catch (e) { }
    }
    throw rxError(ERR.ABORTED, 'busy, try again');
}
function rpcVerifyStatus(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    return JSON.stringify(vfState(nk, userId));
}
function rpcVerifyRequest(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    rxRequireVerified(nk, userId);
    var st = vfState(nk, userId);
    if (st['status'] === 'approved')
        throw rxError(ERR.FAILED_PRECONDITION, 'already verified');
    if (st['status'] === 'pending')
        throw rxError(ERR.FAILED_PRECONDITION, 'your request is being reviewed');
    var req = rxParse(payload);
    var platform = String(req.platform || '');
    if (rxIndexOf(VF_PLATFORMS, platform) === -1)
        throw rxError(ERR.INVALID, 'choose a platform');
    var link = String(req.link || '').replace(/^\s+|\s+$/g, '');
    if (!/^https?:\/\/[^\s<>"]{4,200}$/.test(link) && !/^@?[A-Za-z0-9_.]{2,40}$/.test(link))
        throw rxError(ERR.INVALID, 'write your account link or @name');
    var followers = Math.floor(Number(req.followers) || 0);
    if (followers < 0 || followers > 2000000000)
        throw rxError(ERR.INVALID, 'followers');
    var name = String(req.name || '').replace(/[\u0000-\u001f<>]/g, '').substr(0, 60);
    var note = String(req.note || '').replace(/[\u0000-\u001f<>]/g, ' ').substr(0, 300);
    var at = Date.now();
    var acc = nk.accountGetId(userId);
    var request = {
        userId: userId,
        username: acc.user.username,
        email: acc.email || '',
        walletId: wlEnsureId(nk, userId),
        platform: platform,
        link: link,
        followers: followers,
        name: name,
        note: note,
        at: at,
        status: 'pending',
    };
    nk.storageWrite([{ collection: VF_REQ, key: String(9999999999999 - at) + '_' + userId, userId: RX.SYSTEM_USER, value: request, permissionRead: 0, permissionWrite: 0 }]);
    vfSetMeta(nk, userId, { verifyStatus: 'pending', verifyNote: '' });
    return JSON.stringify({ status: 'pending' });
}
function rpcAdminVerifyList(ctx, logger, nk, payload) {
    wlRequireMoneyStaff(ctx, nk);
    var req = rxParse(payload);
    var status = String(req.status || '');
    var out = [];
    var pending = 0;
    var cursor = undefined;
    for (var page = 0; page < 10; page++) {
        var res = nk.storageList(RX.SYSTEM_USER, VF_REQ, 100, cursor);
        var objs = res.objects || [];
        for (var i = 0; i < objs.length; i++) {
            var v = objs[i].value;
            if (v['status'] === 'pending')
                pending++;
            if (status && v['status'] !== status)
                continue;
            if (out.length < 80) {
                var row = {};
                for (var k in v)
                    row[k] = v[k];
                row['key'] = objs[i].key;
                out.push(row);
            }
        }
        cursor = res.cursor || undefined;
        if (!cursor)
            break;
    }
    return JSON.stringify({ requests: out, pending: pending });
}
function rpcAdminVerifyResolve(ctx, logger, nk, payload) {
    wlRequireMoneyStaff(ctx, nk);
    var req = rxParse(payload);
    var key = String(req.key || '');
    var objs = nk.storageRead([{ collection: VF_REQ, key: key, userId: RX.SYSTEM_USER }]);
    if (objs.length === 0)
        throw rxError(ERR.NOT_FOUND, 'no such request');
    var v = objs[0].value;
    if (v['status'] !== 'pending')
        throw rxError(ERR.FAILED_PRECONDITION, 'this request was already handled');
    var approve = req.approve === true;
    var note = String(req.note || '').replace(/[\u0000-\u001f<>]/g, ' ').substr(0, 200);
    if (!approve && note.replace(/\s/g, '').length < 3)
        throw rxError(ERR.INVALID, 'write why it is rejected');
    v['status'] = approve ? 'approved' : 'rejected';
    v['resolvedBy'] = ctx.username || '';
    v['resolvedAt'] = Date.now();
    v['resolveNote'] = note;
    try {
        nk.storageWrite([{ collection: VF_REQ, key: key, userId: RX.SYSTEM_USER, value: v, version: objs[0].version, permissionRead: 0, permissionWrite: 0 }]);
    }
    catch (e) {
        throw rxError(ERR.ABORTED, 'someone else is handling this request');
    }
    var userId = v['userId'];
    vfSetMeta(nk, userId, approve ? { creator: true, verifyStatus: 'approved', verifyNote: '' } : { verifyStatus: 'rejected', verifyNote: note });
    adAudit(nk, ctx, approve ? 'creator_on' : 'verify_reject', { userId: userId, username: v['username'], note: approve ? v['platform'] + ' ' + v['link'] : note });
    try {
        rxNotify(nk, userId, 'verify', { status: v['status'], note: note }, 102, null, true);
    }
    catch (e) { }
    return JSON.stringify({ ok: true, status: v['status'] });
}
// Withdrawals: any verified player can cash out dinars to Zain Cash, SuperQi, FIB or another
// method the owner switches on.
//
//   1. The player asks: amount, method, their account number and name, and their wallet PIN.
//      The dinars leave their balance at once into the PAYOUT hold (so they cannot be staked or
//      sent while the request waits), in one transaction with the request itself.
//   2. A treasurer pays the player outside the app, writes the transfer number, and marks it
//      paid: the held dinars go back to the RESERVE (they were cashed out).
//   3. Or the treasurer rejects it (with a reason), or the player cancels while it is still
//      waiting: the held dinars go back to the player.
//
// The money equation stays exact: supply = reserve + escrow + payout + players.
var WD_COLLECTION = 'rx_withdrawals';
var WD_DEFAULT = {
    enabled: true,
    minIqd: 5000,
    maxIqd: 1000000,
    dailyMax: 2000000,
    minAccountDays: 0,
    methods: [
        { id: 'zaincash', label: 'زين كاش', enabled: true },
        { id: 'superqi', label: 'سوبر كي', enabled: true },
        { id: 'fib', label: 'FIB المصرف الأول', enabled: true },
    ],
};
function wdSettings(nk) {
    var v = {};
    try {
        var objs = nk.storageRead([{ collection: 'admin', key: 'withdraw', userId: RX.SYSTEM_USER }]);
        if (objs.length > 0)
            v = objs[0].value;
    }
    catch (e) { }
    var methods = [];
    var given = (v['methods'] || WD_DEFAULT.methods);
    for (var i = 0; i < given.length && i < 12; i++) {
        var id = String((given[i] && given[i].id) || '').toLowerCase().replace(/[^a-z0-9_]/g, '').substr(0, 24);
        if (!id)
            continue;
        methods.push({ id: id, label: String(given[i].label || id).replace(/[\u0000-\u001f<>]/g, '').substr(0, 40), enabled: given[i].enabled !== false });
    }
    function n(k, d) {
        return v[k] >= 0 && v[k] !== null && v[k] !== undefined && v[k] !== '' ? Math.floor(Number(v[k])) : d;
    }
    return {
        enabled: v['enabled'] !== false,
        minIqd: Math.max(250, n('minIqd', WD_DEFAULT.minIqd)),
        maxIqd: Math.max(250, n('maxIqd', WD_DEFAULT.maxIqd)),
        dailyMax: Math.max(250, n('dailyMax', WD_DEFAULT.dailyMax)),
        minAccountDays: n('minAccountDays', WD_DEFAULT.minAccountDays),
        methods: methods,
    };
}
function wdDay() {
    return new Date(Date.now() + 3 * 3600 * 1000).toISOString().substr(0, 10); // Baghdad
}
function wdKey(at, id) {
    return String(9999999999999 - at) + '_' + id;
}
function wdFind(nk, id) {
    if (!/^WD[0-9]{9}$/.test(id))
        return null;
    var idx = nk.storageRead([{ collection: WD_COLLECTION + '_idx', key: id, userId: RX.SYSTEM_USER }]);
    if (idx.length === 0)
        return null;
    var key = idx[0].value['key'];
    var objs = nk.storageRead([{ collection: WD_COLLECTION, key: key, userId: RX.SYSTEM_USER }]);
    if (objs.length === 0)
        return null;
    return { key: key, value: objs[0].value, version: objs[0].version };
}
function wdMine(nk, userId) {
    var res = nk.storageList(userId, WD_COLLECTION + '_by', 30);
    var objs = res.objects || [];
    var reads = [];
    for (var i = 0; i < objs.length; i++)
        reads.push({ collection: WD_COLLECTION, key: objs[i].key, userId: RX.SYSTEM_USER });
    if (reads.length === 0)
        return [];
    var got = nk.storageRead(reads);
    var out = [];
    for (var j = 0; j < got.length; j++)
        out.push(got[j].value);
    out.sort(function (a, b) {
        return b['at'] - a['at'];
    });
    return out;
}
// What the player sees (the account number is shown masked).
function wdView(o, full) {
    var out = {};
    for (var k in o)
        out[k] = o[k];
    if (!full) {
        var acc = String(o['account'] || '');
        out['account'] = acc.length > 4 ? '••••' + acc.substr(acc.length - 4) : acc;
        delete out['email'];
    }
    return out;
}
function wdUsedToday(nk, userId) {
    var day = wdDay();
    var sum = 0;
    var list = wdMine(nk, userId);
    for (var i = 0; i < list.length; i++) {
        var o = list[i];
        if (o['day'] === day && (o['status'] === 'pending' || o['status'] === 'paid'))
            sum += Number(o['amount']) || 0;
    }
    return sum;
}
function wdRequirePlayer(ctx, nk) {
    var userId = rxRequireUser(ctx);
    if (rxIsGuest(nk, userId))
        throw rxError(ERR.PERMISSION, 'sign in first');
    rxRequireVerified(nk, userId);
    return userId;
}
// ---- players ----
function rpcWithdrawInfo(ctx, logger, nk, payload) {
    var userId = wdRequirePlayer(ctx, nk);
    var st = wdSettings(nk);
    var methods = [];
    for (var i = 0; i < st.methods.length; i++)
        if (st.methods[i].enabled)
            methods.push({ id: st.methods[i].id, label: st.methods[i].label });
    var used = wdUsedToday(nk, userId);
    return JSON.stringify({
        enabled: st.enabled,
        minIqd: st.minIqd,
        maxIqd: st.maxIqd,
        dailyMax: st.dailyMax,
        usedToday: used,
        leftToday: Math.max(0, st.dailyMax - used),
        balance: rxBalance(nk, userId),
        methods: methods,
        playThrough: ptView(nk, userId),
    });
}
function rpcWithdrawSubmit(ctx, logger, nk, payload) {
    var userId = wdRequirePlayer(ctx, nk);
    var req = rxParse(payload);
    var st = wdSettings(nk);
    if (!st.enabled)
        throw rxError(ERR.FAILED_PRECONDITION, 'wd_off');
    var method = null;
    for (var i = 0; i < st.methods.length; i++)
        if (st.methods[i].id === String(req.method || '') && st.methods[i].enabled)
            method = st.methods[i];
    if (!method)
        throw rxError(ERR.INVALID, 'wd_method');
    var amount = Number(req.amount);
    if (!(amount > 0) || amount !== Math.floor(amount))
        throw rxError(ERR.INVALID, 'wd_amount');
    if (amount < st.minIqd)
        throw rxError(ERR.FAILED_PRECONDITION, 'wd_below_min');
    if (amount > st.maxIqd)
        throw rxError(ERR.FAILED_PRECONDITION, 'wd_above_max');
    var account = String(req.account || '').replace(/[\s-]/g, '');
    if (!/^\+?[0-9]{6,24}$/.test(account))
        throw rxError(ERR.INVALID, 'wd_account');
    var name = String(req.name || '').replace(/[\u0000-\u001f<>]/g, '').trim().substr(0, 60);
    if (name.length < 3)
        throw rxError(ERR.INVALID, 'wd_name');
    if (wlFrozen(nk, userId))
        throw rxError(ERR.FAILED_PRECONDITION, 'w_frozen');
    ptRequireClear(nk, userId);
    var acc = nk.accountGetId(userId);
    var ageDays = (Date.now() - acc.user.createTime * (acc.user.createTime < 1e12 ? 1000 : 1)) / 86400000;
    if (ageDays < st.minAccountDays)
        throw rxError(ERR.FAILED_PRECONDITION, 'w_too_new');
    wlCheckPin(nk, userId, String(req.pin || ''));
    // one open request per player, enforced by a small record saved with the request (two requests
    // sent at the same moment: the second fails)
    var lock = nk.storageRead([{ collection: WD_COLLECTION + '_open', key: 'open', userId: userId }]);
    if (lock.length && lock[0].value['id'])
        throw rxError(ERR.FAILED_PRECONDITION, 'wd_pending');
    if (wdUsedToday(nk, userId) + amount > st.dailyMax)
        throw rxError(ERR.FAILED_PRECONDITION, 'wd_daily');
    if (rxBalance(nk, userId) < amount)
        throw rxError(ERR.FAILED_PRECONDITION, 'wd_balance');
    var at = Date.now();
    var id = 'WD';
    for (var d = 0; d < 9; d++)
        id += String(rxRandomInt(nk, 0, 9));
    var key = wdKey(at, id);
    var order = {
        id: id,
        at: at,
        day: wdDay(),
        by: userId,
        byName: ctx.username || rxUsername(nk, userId),
        email: acc.email || '',
        amount: amount,
        method: method.id,
        methodLabel: method.label,
        account: account,
        name: name,
        status: 'pending',
        note: '',
        payRef: '',
        resolvedBy: '',
        resolvedAt: 0,
    };
    var writes = [
        { collection: WD_COLLECTION, key: key, userId: RX.SYSTEM_USER, value: order, version: '*', permissionRead: 0, permissionWrite: 0 },
        { collection: WD_COLLECTION + '_idx', key: id, userId: RX.SYSTEM_USER, value: { key: key }, version: '*', permissionRead: 0, permissionWrite: 0 },
        { collection: WD_COLLECTION + '_by', key: key, userId: userId, value: { id: id }, version: '*', permissionRead: 0, permissionWrite: 0 },
        { collection: WD_COLLECTION + '_open', key: 'open', userId: userId, value: { id: id }, version: lock.length ? lock[0].version : '*', permissionRead: 0, permissionWrite: 0 },
    ];
    try {
        // the request and the hold in one transaction
        bankMove(nk, [{ from: userId, to: BANK_PAYOUT, amount: amount }], { reason: 'withdraw_hold', ref: 'wd:' + id, method: method.id }, undefined, writes);
    }
    catch (e) {
        if (rxBalance(nk, userId) < amount)
            throw rxError(ERR.FAILED_PRECONDITION, 'wd_balance');
        throw rxError(ERR.FAILED_PRECONDITION, 'wd_pending');
    }
    adAudit(nk, ctx, 'withdraw_request', { userId: userId, username: order.byName, amount: amount, note: id + ' · ' + method.label });
    return JSON.stringify(wdView(order, false));
}
function rpcWithdrawMine(ctx, logger, nk, payload) {
    var userId = wdRequirePlayer(ctx, nk);
    var list = wdMine(nk, userId);
    var out = [];
    for (var i = 0; i < list.length; i++)
        out.push(wdView(list[i], false));
    return JSON.stringify({ orders: out });
}
// Moves the request out of "pending" and the held dinars to `to`, together.
function wdClose(nk, f, status, to, reason, counters) {
    var o = f.value;
    o['status'] = status;
    try {
        bankMove(nk, [{ from: BANK_PAYOUT, to: to, amount: Number(o['amount']) }], { reason: reason, ref: 'wd:' + o['id'], method: o['method'] }, counters, [
            { collection: WD_COLLECTION, key: f.key, userId: RX.SYSTEM_USER, value: o, version: f.version, permissionRead: 0, permissionWrite: 0 },
            { collection: WD_COLLECTION + '_open', key: 'open', userId: o['by'], value: { id: '' }, permissionRead: 0, permissionWrite: 0 },
        ]);
    }
    catch (e) {
        throw rxError(ERR.ABORTED, 'this request was already handled');
    }
}
function rpcWithdrawCancel(ctx, logger, nk, payload) {
    var userId = wdRequirePlayer(ctx, nk);
    var f = wdFind(nk, String(rxParse(payload).id || ''));
    if (!f || f.value['by'] !== userId)
        throw rxError(ERR.NOT_FOUND, 'no such request');
    if (f.value['status'] !== 'pending')
        throw rxError(ERR.FAILED_PRECONDITION, 'wd_handled');
    f.value['resolvedAt'] = Date.now();
    f.value['resolvedBy'] = 'player';
    wdClose(nk, f, 'cancelled', userId, 'withdraw_cancel');
    adAudit(nk, ctx, 'withdraw_cancel', { userId: userId, username: f.value['byName'], amount: f.value['amount'], note: f.value['id'] });
    return JSON.stringify(wdView(f.value, false));
}
// ---- treasurers ----
function rpcAdminWithdrawals(ctx, logger, nk, payload) {
    wlRequireMoneyStaff(ctx, nk);
    var req = rxParse(payload);
    var status = String(req.status || '');
    var out = [];
    var pending = 0;
    var pendingIqd = 0;
    var cursor = undefined;
    for (var page = 0; page < 10; page++) {
        var res = nk.storageList(RX.SYSTEM_USER, WD_COLLECTION, 100, cursor);
        var objs = res.objects || [];
        for (var i = 0; i < objs.length; i++) {
            var o = objs[i].value;
            if (o['status'] === 'pending') {
                pending++;
                pendingIqd += Number(o['amount']) || 0;
            }
            if (status && o['status'] !== status)
                continue;
            if (out.length < 80) {
                var v = wdView(o, true);
                v['balanceNow'] = rxBalance(nk, o['by']);
                out.push(v);
            }
        }
        cursor = res.cursor || undefined;
        if (!cursor)
            break;
    }
    return JSON.stringify({ orders: out, pending: pending, pendingIqd: pendingIqd });
}
// paid: true + payRef (the transfer number we sent) | paid: false + note (why it is rejected)
function rpcAdminWithdrawResolve(ctx, logger, nk, payload) {
    var by = wlRequireMoneyStaff(ctx, nk);
    var req = rxParse(payload);
    var f = wdFind(nk, String(req.id || ''));
    if (!f)
        throw rxError(ERR.NOT_FOUND, 'no such request');
    var o = f.value;
    if (o['status'] !== 'pending')
        throw rxError(ERR.FAILED_PRECONDITION, 'this request was already handled');
    var paid = req.paid === true;
    var note = String(req.note || '').replace(/[\u0000-\u001f<>]/g, '').substr(0, 200);
    var payRef = String(req.payRef || '').replace(/[^A-Za-z0-9-]/g, '').substr(0, 40);
    if (paid && payRef.length < 4)
        throw rxError(ERR.INVALID, 'write the transfer number you sent');
    if (!paid && note.replace(/\s/g, '').length < 3)
        throw rxError(ERR.INVALID, 'write why it is rejected');
    o['resolvedBy'] = ctx.username || by;
    o['resolvedAt'] = Date.now();
    o['note'] = note;
    o['payRef'] = payRef;
    var amount = Number(o['amount']);
    if (paid) {
        wdClose(nk, f, 'paid', BANK_RESERVE, 'withdraw_paid', { paidOutTotal: amount });
        adAudit(nk, ctx, 'withdraw_paid', { userId: o['by'], username: o['byName'], amount: amount, note: o['id'] + ' · ' + o['methodLabel'] + ' · ' + payRef });
    }
    else {
        wdClose(nk, f, 'rejected', o['by'], 'withdraw_reject');
        adAudit(nk, ctx, 'withdraw_reject', { userId: o['by'], username: o['byName'], amount: 0, note: o['id'] + ' · ' + note });
    }
    try {
        rxNotify(nk, o['by'], 'withdraw', { id: o['id'], status: o['status'], amount: amount, note: note, payRef: payRef }, 102, null, true);
    }
    catch (e) { }
    return JSON.stringify(wdView(o, true));
}
function rpcAdminWithdrawSettings(ctx, logger, nk, payload) {
    wlRequireMoneyStaff(ctx, nk);
    var req = rxParse(payload);
    if (req.set) {
        var s = req.set;
        var next = {
            enabled: s.enabled !== false,
            minIqd: Math.max(250, Math.floor(Number(s.minIqd) || 0)),
            maxIqd: Math.max(250, Math.floor(Number(s.maxIqd) || 0)),
            dailyMax: Math.max(250, Math.floor(Number(s.dailyMax) || 0)),
            minAccountDays: Math.max(0, Math.min(365, Math.floor(Number(s.minAccountDays) || 0))),
            methods: (s.methods || []),
        };
        if (next.maxIqd < next.minIqd)
            throw rxError(ERR.INVALID, 'the maximum must be above the minimum');
        nk.storageWrite([{ collection: 'admin', key: 'withdraw', userId: RX.SYSTEM_USER, value: next, permissionRead: 0, permissionWrite: 0 }]);
        adAudit(nk, ctx, 'withdraw_settings', { note: (next.enabled ? 'on' : 'off') + ' · ' + next.minIqd + '-' + next.maxIqd + ' IQD · day ' + next.dailyMax });
    }
    return JSON.stringify(wdSettings(nk));
}
// Finding a player to challenge: by name (username, starts with) or by ID (the 9-digit wallet
// number shown in the wallet). Only what a public profile shows comes back.
function plCard(nk, userId) {
    try {
        var acc = nk.accountGetId(userId);
        if (!acc || !acc.user || acc.disableTime)
            return null;
        if (userId === RX.SYSTEM_USER)
            return null;
        return {
            userId: userId,
            username: acc.user.username,
            displayName: acc.user.displayName || acc.user.username,
            avatar: acc.user.avatarUrl || '',
            online: !!acc.user.online,
            walletId: wlEnsureId(nk, userId),
            creator: wlIsCreator(nk, userId),
        };
    }
    catch (e) {
        return null;
    }
}
// One player from a typed name or ID.
function plFind(nk, q) {
    var t = String(q || '').trim().replace(/^@/, '');
    if (!t)
        return null;
    if (/^[0-9\s-]{9,11}$/.test(t)) {
        var uid = wlUserOfId(nk, t);
        if (uid) {
            var c = plCard(nk, uid);
            if (c)
                return { userId: uid, username: c.username };
        }
    }
    if (/^[0-9a-f-]{36}$/i.test(t)) {
        var c2 = plCard(nk, t);
        if (c2)
            return { userId: t, username: c2.username };
    }
    var rows = nk.sqlQuery('SELECT id FROM users WHERE lower(username) = lower($1) AND disable_time = \'1970-01-01 00:00:00+00\' LIMIT 1', [t]);
    if (rows.length) {
        var c3 = plCard(nk, String(rows[0]['id']));
        if (c3)
            return { userId: c3.userId, username: c3.username };
    }
    return null;
}
function rpcPlayerSearch(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var q = String(rxParse(payload).q || '')
        .trim()
        .replace(/^@/, '')
        .substr(0, 40);
    var out = [];
    var seen = {};
    function add(id) {
        if (seen[id] || id === userId || out.length >= 20)
            return;
        seen[id] = true;
        var c = plCard(nk, id);
        if (c)
            out.push(c);
    }
    if (q.length < 2)
        return JSON.stringify({ players: [] });
    var digits = q.replace(/[\s-]/g, '');
    if (/^[0-9]{9}$/.test(digits)) {
        var byId = wlUserOfId(nk, digits);
        if (byId)
            add(byId);
    }
    var like = q.replace(/([%_\\])/g, '\\$1') + '%'; // a typed _ or % is a letter, not a wildcard
    var rows = nk.sqlQuery("SELECT id FROM users WHERE id <> '00000000-0000-0000-0000-000000000000' AND disable_time = '1970-01-01 00:00:00+00' AND (lower(username) LIKE lower($1) OR lower(display_name) LIKE lower($1)) ORDER BY (lower(username) = lower($2)) DESC, edge_count DESC, username LIMIT 20", [like, q]);
    for (var i = 0; i < rows.length; i++)
        add(String(rows[i]['id']));
    return JSON.stringify({ players: out });
}
// Voice between the players of a match.
//
// The sound itself goes phone to phone (WebRTC): our server never carries it. The server only
//   1. passes the call setup messages between the players of the same match (op code 90), so
//      nobody outside the match can join, and
//   2. hands out relay settings: Cloudflare's free STUN always, and short-lived TURN passwords
//      (for the networks that cannot connect directly) when RIVALX_CF_TURN_KEY_ID and
//      RIVALX_CF_TURN_TOKEN are set. Cloudflare gives 1,000 GB of relay a month for free.
var VOICE_OP = 90;
function rxVoiceRelay(nk, dispatcher, m) {
    var raw = nk.binaryToString(m.data);
    if (raw.length > 16000)
        return; // call setup is a few kilobytes
    var body = rxParse(raw);
    var t = String(body.t || '');
    if (t !== 'hello' && t !== 'offer' && t !== 'answer' && t !== 'ice')
        return;
    body.from = m.sender.userId; // a player cannot pretend to be someone else
    dispatcher.broadcastMessage(VOICE_OP, JSON.stringify(body), null, m.sender);
}
function rpcVoiceIce(ctx, logger, nk, payload) {
    rxRequireUser(ctx);
    var servers = [{ urls: ['stun:stun.cloudflare.com:3478'] }];
    var keyId = (ctx.env && ctx.env['RIVALX_CF_TURN_KEY_ID']) || '';
    var token = (ctx.env && ctx.env['RIVALX_CF_TURN_TOKEN']) || '';
    if (keyId && token) {
        try {
            var res = nk.httpRequest('https://rtc.live.cloudflare.com/v1/turn/keys/' + keyId + '/credentials/generate-ice-servers', 'post', { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, JSON.stringify({ ttl: 7200 }), 5000);
            if (res.code >= 200 && res.code < 300) {
                var got = JSON.parse(res.body);
                if (got && got.iceServers) {
                    var list = Array.isArray(got.iceServers) ? got.iceServers : [got.iceServers];
                    if (list.length)
                        servers = list;
                }
            }
            else {
                logger.warn('voice: TURN credentials failed: %d', res.code);
            }
        }
        catch (e) {
            logger.warn('voice: TURN credentials error');
        }
    }
    return JSON.stringify({ iceServers: servers });
}
// The owner's profits: every commission lands in the PROFIT bucket of the system wallet, apart
// from the budget (the reserve) and the players' money. The owner sees what came in today and
// each of the last days, and records taking it out: what is taken leaves the supply, because
// that money is no longer behind the app.
function rpcAdminProfit(ctx, logger, nk, payload) {
    var by = rxRequireRole(ctx, nk, 'owner');
    var req = rxParse(payload);
    if (req.take) {
        var amount = Math.floor(Number(req.take));
        if (!(amount > 0))
            throw rxError(ERR.INVALID, 'amount');
        var have = bankStatus(nk).profit;
        if (amount > have)
            throw rxError(ERR.FAILED_PRECONDITION, 'the profits wallet holds only ' + have);
        var note = String(req.note || '').replace(/[\u0000-\u001f<>]/g, '').substr(0, 200);
        // profit and supply go down together: the equation stays exact
        bankMove(nk, [], { reason: 'profit_taken', note: note, by: ctx.username || by }, { profit: -amount, supply: -amount, profitTakenTotal: amount });
        adAudit(nk, ctx, 'profit_taken', { amount: amount, note: note });
    }
    var b = bankStatus(nk);
    var days = nk.sqlQuery("SELECT to_char(date_trunc('day', create_time AT TIME ZONE 'Asia/Baghdad'), 'YYYY-MM-DD') AS d, " +
        "COALESCE(SUM((changeset->>'profit')::bigint), 0) AS s, COUNT(*) AS n FROM wallet_ledger " +
        "WHERE user_id = $1 AND changeset->>'profit' IS NOT NULL AND (changeset->>'profit')::bigint > 0 AND create_time > now() - interval '14 days' " +
        'GROUP BY 1 ORDER BY 1 DESC', [RX.SYSTEM_USER]);
    var today = new Date(Date.now() + 3 * 3600 * 1000).toISOString().substr(0, 10);
    var list = [];
    var todayAmount = 0;
    for (var i = 0; i < days.length; i++) {
        var row = { day: String(days[i]['d']), amount: Number(days[i]['s']) || 0, matches: Number(days[i]['n']) || 0 };
        list.push(row);
        if (row.day === today)
            todayAmount = row.amount;
    }
    return JSON.stringify({
        profit: b.profit, // in the profits wallet now
        today: todayAmount,
        days: list,
        feesTotal: b.feesTotal,
        takenTotal: b.profitTakenTotal,
        feePercent: RX.RAKE_PERCENT,
        budget: b.reserve, // the budget not sold yet
        inPlayers: b.circulating,
        supply: b.supply,
        balanced: b.balanced,
    });
}
// Play-through rule (against money laundering): dinars that reach a player from outside a match
// (a deposit, a transfer from another player, a gift or a grant) must be played in matches 1.1
// times before that player may withdraw or send dinars to anyone. Each settled match lowers what
// is left by the player's stake. Celebrities who buy to give to fans, staff and the platform's
// players are not held. The owner can see and clear it from the dashboard.
var PT_COLLECTION = 'rx_playthrough';
var PT_KEY = 'main';
var PT_FACTOR = 1.1;
function ptRead(nk, userId) {
    var objs = nk.storageRead([{ collection: PT_COLLECTION, key: PT_KEY, userId: userId }]);
    if (!objs.length)
        return { need: 0, total: 0, version: '*' };
    var v = objs[0].value || {};
    return { need: Number(v['need']) || 0, total: Number(v['total']) || 0, version: objs[0].version };
}
function ptChange(nk, userId, fn) {
    for (var attempt = 0; attempt < 4; attempt++) {
        var cur = ptRead(nk, userId);
        var next = fn(cur);
        if (!next)
            return;
        try {
            nk.storageWrite([
                {
                    collection: PT_COLLECTION,
                    key: PT_KEY,
                    userId: userId,
                    value: { need: Math.max(0, Math.ceil(next.need)), total: Math.max(0, Math.ceil(next.total)), at: Date.now() },
                    version: cur.version,
                    permissionRead: 1,
                    permissionWrite: 0,
                },
            ]);
            return;
        }
        catch (e) {
            // changed at the same moment: read again
        }
    }
}
function ptExempt(nk, userId) {
    if (userId === RX.SYSTEM_USER)
        return true;
    try {
        if (botIsBot(nk, userId))
            return true;
        if (wlIsCreator(nk, userId))
            return true;
        if (stIsStaff(nk, userId))
            return true;
    }
    catch (e) { }
    return false;
}
// Dinars came in from outside a match.
function ptAdd(nk, logger, userId, amount) {
    if (!(amount > 0) || ptExempt(nk, userId))
        return;
    try {
        ptChange(nk, userId, function (c) {
            return { need: c.need + amount * PT_FACTOR, total: c.total + amount * PT_FACTOR };
        });
    }
    catch (e) {
        if (logger)
            logger.error('play-through add failed for %s: %s', userId, String(e));
    }
}
// A match was settled: each player played their stake.
function ptPlayed(nk, logger, userIds, stake) {
    if (!(stake > 0))
        return;
    for (var i = 0; i < userIds.length; i++) {
        if (!userIds[i])
            continue;
        try {
            ptChange(nk, userIds[i], function (c) {
                if (c.need <= 0)
                    return null;
                return { need: c.need - stake, total: c.total };
            });
        }
        catch (e) {
            if (logger)
                logger.error('play-through update failed for %s: %s', userIds[i], String(e));
        }
    }
}
// Withdrawals and transfers stop here while something is left to play.
function ptRequireClear(nk, userId) {
    if (ptExempt(nk, userId))
        return;
    var need = ptRead(nk, userId).need;
    if (need > 0)
        throw rxError(ERR.FAILED_PRECONDITION, 'pt_need:' + need);
}
function ptView(nk, userId) {
    var r = ptRead(nk, userId);
    return { need: ptExempt(nk, userId) ? 0 : r.need, total: r.total, factor: PT_FACTOR };
}
// Treasurer/owner: see or clear one player's play-through.
function rpcAdminPlaythrough(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'treasurer');
    var req = rxParse(payload || '{}');
    var userId = String(req.userId || '');
    if (!userId)
        throw rxError(ERR.INVALID, 'userId required');
    if (req.reset === true) {
        ptChange(nk, userId, function (c) {
            return { need: 0, total: c.total };
        });
        logger.info('play-through cleared for %s by %s', userId, ctx.userId || '');
    }
    return JSON.stringify(ptView(nk, userId));
}
// The platform's own players ("لاعبو المنصة"), so a player who finds nobody still gets a game.
//
// - They play on the server with the same fair dice and the same rules as everyone; their only
//   edge is skill (they look ahead and avoid blunders), never luck.
// - Free games: they fill in when no person is found. Dinar games: only when the player chose to
//   play the platform, and the app shows them as the platform's players.
// - Their dinars come from the reserve (the owner's budget), within limits the owner sets: largest
//   stake, a daily loss cap per player and in total, and a cap on all dinars they may hold. Over a
//   limit they stop by themselves. The owner turns them on/off and can take their dinars back.
var BOT_COLLECTION = 'rx_bots';
var BOT_PREFIX = 'rxbot_';
var BOT_GAMES = ['tawla', 'domino', 'cards51', 'discs3'];
// pure luck: the platform's players never play these for dinars (only free)
var BOT_FREE_ONLY = ['discs3'];
function botMoneyGames() {
    var out = [];
    for (var i = 0; i < BOT_GAMES.length; i++)
        if (rxIndexOf(BOT_FREE_ONLY, BOT_GAMES[i]) === -1)
            out.push(BOT_GAMES[i]);
    return out;
}
var BOT_WAIT_MS = 15000; // how long a player waits for a person before a bot may come
var BOT_NAMES = [
    'حيدر_البصري', 'علي_الكربلائي', 'مصطفى_بغداد', 'أبو_زينب', 'سجاد_النجفي', 'حسين_الحلي', 'محمد_الموصلي', 'كرار_الكوت',
    'أحمد_العمارة', 'ياسر_الديواني', 'عباس_السماوة', 'منتظر_الناصرية', 'زيد_الرمادي', 'عمر_الأعظمية', 'أبو_مهدي', 'رضا_الكاظمية',
    'جعفر_بابل', 'سيف_الزبير', 'حمزة_كركوك', 'باقر_الشعلة', 'أنس_الفلوجة', 'هادي_المنصور', 'نور_الكرادة', 'أبو_علي_77',
    'تقي_الحرية', 'مرتضى_الشعب', 'علاوي_الجادرية', 'سلام_أبو_الخصيب', 'ليث_ديالى', 'قاسم_واسط', 'فراس_تكريت', 'وسام_زاخو',
];
function botDefaults() {
    return { enabled: true, free: true, money: false, maxStake: 5000, dailyLossPerBot: 50000, dailyLossTotal: 300000, liquidity: 500000, level: 3, count: 12 };
}
function botConfig(nk) {
    var objs = nk.storageRead([{ collection: BOT_COLLECTION, key: 'config', userId: RX.SYSTEM_USER }]);
    var d = botDefaults();
    if (!objs.length)
        return d;
    var v = objs[0].value || {};
    for (var k in d)
        if (v[k] !== undefined)
            d[k] = v[k];
    return d;
}
function botList(nk) {
    var objs = nk.storageRead([{ collection: BOT_COLLECTION, key: 'list', userId: RX.SYSTEM_USER }]);
    return objs.length ? (objs[0].value['bots'] || []) : [];
}
function botIsBot(nk, userId) {
    var cached = String(nk.localcacheGet('rx_bot_ids', '') || '');
    if (!cached) {
        var ids = [];
        var l = botList(nk);
        for (var i = 0; i < l.length; i++)
            ids.push(l[i].id);
        cached = '|' + ids.join('|') + '|';
        nk.localcachePut('rx_bot_ids', cached, 300);
    }
    return cached.indexOf('|' + userId + '|') !== -1;
}
// Makes sure the bot accounts exist (verified, with an Iraqi name).
function botEnsure(nk, logger, count) {
    var list = botList(nk);
    var n = Math.max(1, Math.min(BOT_NAMES.length, count));
    for (var i = list.length; i < n; i++) {
        var name = BOT_NAMES[i];
        var auth = nk.authenticateCustom(BOT_PREFIX + i + '_' + nk.uuidv4().substr(0, 8), name, true);
        var acc = axAccount(nk, auth.userId);
        acc.value['emailVerified'] = true;
        acc.value['bot'] = true;
        axSaveAccount(nk, auth.userId, acc.value, acc.version);
        list.push({ id: auth.userId, name: auth.username || name });
    }
    nk.storageWrite([{ collection: BOT_COLLECTION, key: 'list', userId: RX.SYSTEM_USER, value: { bots: list }, permissionRead: 0, permissionWrite: 0 }]);
    nk.localcachePut('rx_bot_ids', '', 1);
    logger.info('bots ready: %d', list.length);
    return list;
}
function botDay() {
    return new Date(Date.now() + 3 * 3600 * 1000).toISOString().substr(0, 10); // Baghdad day
}
function botStats(nk) {
    var objs = nk.storageRead([{ collection: BOT_COLLECTION, key: 'day_' + botDay(), userId: RX.SYSTEM_USER }]);
    if (!objs.length)
        return { value: { won: 0, lost: 0, games: 0, per: {}, busy: {} }, version: '*' };
    var v = objs[0].value;
    if (!v['per'])
        v['per'] = {};
    if (!v['busy'])
        v['busy'] = {};
    return { value: v, version: objs[0].version };
}
function botStatsChange(nk, fn) {
    for (var a = 0; a < 4; a++) {
        var s = botStats(nk);
        fn(s.value);
        try {
            nk.storageWrite([{ collection: BOT_COLLECTION, key: 'day_' + botDay(), userId: RX.SYSTEM_USER, value: s.value, version: s.version, permissionRead: 0, permissionWrite: 0 }]);
            return;
        }
        catch (e) { }
    }
}
// After a challenge is settled: count the bots' wins and losses, free them.
function botAfterSettle(nk, logger, ch, winnerId) {
    var seats = [ch.creatorId, ch.opponentId];
    var any = false;
    for (var i = 0; i < seats.length; i++)
        if (seats[i] && botIsBot(nk, seats[i]))
            any = true;
    if (!any)
        return;
    try {
        botStatsChange(nk, function (v) {
            for (var j = 0; j < seats.length; j++) {
                var b = seats[j];
                if (!b || !botIsBot(nk, b))
                    continue;
                delete v['busy'][b];
                var p = v['per'][b] || { won: 0, lost: 0, games: 0 };
                p.games++;
                v['games']++;
                if (winnerId && ch.stake > 0) {
                    if (winnerId === b) {
                        var gain = rxPrize(ch.stake, 2) - ch.stake;
                        p.won += gain;
                        v['won'] += gain;
                    }
                    else {
                        p.lost += ch.stake;
                        v['lost'] += ch.stake;
                    }
                }
                v['per'][b] = p;
            }
        });
    }
    catch (e) {
        logger.error('bot stats: %s', String(e));
    }
}
// ── playing ──────────────────────────────────────────────────────────────────────────────
function botFlags(nk, players) {
    var out = [];
    for (var i = 0; i < players.length; i++)
        out.push(botIsBot(nk, players[i]));
    return out;
}
// Bots are "in the room" from the start; the game begins when the person joins.
function botPreJoin(state) {
    if (!state.bots)
        return;
    for (var i = 0; i < state.players.length; i++)
        if (state.bots[i])
            state.joined[state.players[i]] = true;
}
// Is it time for the bot in this seat to act? A short, human-looking pause before each action.
function botDue(nk, state, seat, now, kind) {
    if (!state.bots || !state.bots[seat]) {
        state.botAt = 0;
        return false;
    }
    if (!state.botAt) {
        var lo = 600, hi = 1500;
        if (kind === 'think') {
            lo = 1300;
            hi = 3800;
        }
        else if (kind === 'roll') {
            lo = 700;
            hi = 1900;
        }
        else if (kind === 'done') {
            lo = 350;
            hi = 900;
        }
        // rxRandomInt draws from one random byte (ranges up to 256): scale a 0..200 draw
        state.botAt = now + lo + Math.round(((hi - lo) * rxRandomInt(nk, 0, 200)) / 200);
        return false;
    }
    if (now < state.botAt)
        return false;
    state.botAt = 0;
    return true;
}
// A person never joined a game with a bot: nobody wins, both are refunded.
function botOnlyPresent(state, present) {
    if (!state.bots || present.length !== 1)
        return false;
    var s = rxIndexOf(state.players, present[0]);
    return s !== -1 && !!state.bots[s];
}
// Tawla: looks at every way to play the whole roll and keeps the best position; then plays it
// one checker at a time.
function twBotEval(st, p) {
    var o = 1 - p;
    var score = (twPips(st, o) - twPips(st, p)) * 1.0;
    score += st.off[p] * 6 - st.off[o] * 6;
    score += st.bar[o] * 22 - st.bar[p] * 22;
    var run = 0;
    for (var r = 1; r <= 24; r++) {
        var own = twOwn(st, p, r);
        if (own >= 2) {
            score += r <= 6 ? 9 : r <= 9 ? 5 : 2.5;
            run++;
            if (run >= 3)
                score += run * 2.5; // a prime blocks the other side
        }
        else
            run = 0;
        if (own === 1) {
            // a blot: how many of the other side's checkers can reach it (they move up from my 1 to 24)
            var shooters = st.bar[o] > 0 && r <= 12 ? 2 : 0;
            for (var q = 1; q < r; q++)
                if (r - q <= 12 && twOpp(st, p, q) > 0)
                    shooters += r - q <= 6 ? 2 : 1;
            if (shooters > 0)
                score -= (7 + (25 - r) * 0.45) * Math.min(1, shooters / 4) + 3;
        }
    }
    // far behind in the race: keep anchors back; far ahead: run
    return score;
}
function twBotPlan(st, p, level, rand) {
    var best = [];
    var bestScore = -1e9;
    var scores = [];
    var seen = {};
    var budget = 4000;
    function walk(s, seq) {
        if (budget-- <= 0)
            return;
        var legal = s.phase === 'move' && s.turn === p ? twLegal(s, p) : [];
        if (!legal.length || s.off[p] === 15) {
            var key = twKey(s);
            if (seen[key])
                return;
            seen[key] = true;
            var sc = twBotEval(s, p);
            scores.push({ seq: seq.slice(), s: sc });
            if (sc > bestScore) {
                bestScore = sc;
                best = seq.slice();
            }
            return;
        }
        for (var i = 0; i < legal.length; i++) {
            var n = twClone(s);
            twApply(n, p, legal[i]);
            if (n.off[p] === 15)
                n.phase = 'game_over';
            seq.push(legal[i]);
            walk(n, seq);
            seq.pop();
        }
    }
    var start = twClone(st);
    walk(start, []);
    // a person sometimes picks the second-best play
    var slip = level >= 3 ? 6 : level === 2 ? 15 : 30;
    if (scores.length > 1 && rand(100) < slip) {
        scores.sort(function (a, b) {
            return b.s - a.s;
        });
        return scores[1].seq;
    }
    return best;
}
// One action for a tawla bot. Returns true when it did something.
function twBotAct(st, p, plan, level, rand) {
    if (st.turn !== p)
        return false;
    if (st.phase === 'roll') {
        plan.moves = [];
        return !twRoll(st, p, rand);
    }
    if (st.phase === 'confirm')
        return !twDone(st, p);
    if (st.phase !== 'move')
        return false;
    if (!plan.moves.length)
        plan.moves = twBotPlan(st, p, level, rand);
    var m = plan.moves.shift();
    if (m && !twMove(st, p, m.from, m.to))
        return true;
    // the plan no longer fits (should not happen): fall back to a sensible move
    plan.moves = [];
    return !twAutoStep(st, p, rand);
}
// Domino: plays the tile that keeps the most options and sheds the most pips; draws or passes
// by the rules.
function domBotAct(st, seat, level, rand) {
    var legal = domLegal(st, seat);
    if (!legal.length) {
        if (domCanDraw(st, seat))
            return !domDraw(st, seat);
        if (domCanPass(st, seat))
            return !domPass(st, seat);
        return false;
    }
    var hand = st.hands[seat];
    var other = st.hands[1 - seat].length;
    var scored = [];
    for (var i = 0; i < legal.length; i++) {
        var m = legal[i];
        var ends = domEnds(st);
        var newEnd = m.side === 'C' ? -1 : (m.side === 'L' ? ends[0] : ends[1]) === m.a ? m.b : m.a;
        var keepEnds = m.side === 'C' ? [m.a, m.b] : m.side === 'L' ? [newEnd, ends[1]] : [ends[0], newEnd];
        var options = 0;
        var counts = {};
        for (var h = 0; h < hand.length; h++) {
            var t = hand[h];
            if ((t[0] === m.a && t[1] === m.b) || (t[0] === m.b && t[1] === m.a))
                continue;
            counts[t[0]] = (counts[t[0]] || 0) + 1;
            if (t[1] !== t[0])
                counts[t[1]] = (counts[t[1]] || 0) + 1;
            if (t[0] === keepEnds[0] || t[1] === keepEnds[0] || t[0] === keepEnds[1] || t[1] === keepEnds[1])
                options++;
        }
        var s = (m.a + m.b) * (other <= 2 ? 2 : 1) + options * 4 + (m.a === m.b ? 6 : 0);
        // keep ends on numbers I hold a lot of
        s += ((counts[keepEnds[0]] || 0) + (counts[keepEnds[1]] || 0)) * 2;
        scored.push({ m: m, s: s });
    }
    scored.sort(function (a, b) {
        return b.s - a.s;
    });
    var slip = level >= 3 ? 5 : level === 2 ? 15 : 30;
    var pick = scored.length > 1 && rand(100) < slip ? scored[1].m : scored[0].m;
    return !domPlay(st, seat, pick.a, pick.b, pick.side);
}
// ── finding a game with a bot ────────────────────────────────────────────────────────────
function botPick(nk, logger, cfg, stake, notIds) {
    var list = botList(nk);
    if (list.length < cfg.count)
        list = botEnsure(nk, logger, cfg.count);
    var stats = botStats(nk).value;
    var now = Date.now();
    var free = [];
    for (var i = 0; i < list.length; i++) {
        var id = list[i].id;
        if (rxIndexOf(notIds, id) !== -1)
            continue;
        if (stats['busy'][id] && stats['busy'][id] > now)
            continue;
        var per = stats['per'][id] || { lost: 0, won: 0 };
        if (stake > 0 && per.lost - per.won >= cfg.dailyLossPerBot)
            continue;
        free.push(id);
    }
    if (!free.length)
        return '';
    return free[rxRandomInt(nk, 0, free.length - 1)];
}
// Gives a bot enough dinars for a stake, from the reserve, within the owner's cap.
function botFund(nk, cfg, botId, stake) {
    if (stake <= 0)
        return;
    var have = rxBalance(nk, botId);
    if (have >= stake)
        return;
    var list = botList(nk);
    var ids = [];
    for (var i = 0; i < list.length; i++)
        ids.push(list[i].id);
    var held = 0;
    var accs = nk.accountsGetId(ids);
    for (var a = 0; a < accs.length; a++) {
        var w = accs[a].wallet || {};
        held += typeof w[RX.CURRENCY] === 'number' ? w[RX.CURRENCY] : 0;
    }
    var need = stake - have;
    if (held + need > cfg.liquidity)
        throw rxError(ERR.FAILED_PRECONDITION, 'bot_no_liquidity');
    try {
        bankMove(nk, [{ from: BANK_RESERVE, to: botId, amount: need }], { reason: 'bot_float', bot: botId }, { botFloat: need });
    }
    catch (e) {
        throw rxError(ERR.FAILED_PRECONDITION, 'bot_no_liquidity');
    }
}
// The waiting player asks for a platform player: free games after waiting a little, dinar games
// only when they chose it (platform: true). The bot accepts the player's open challenge.
function rpcQuickBot(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload || '{}');
    var loaded = chLoad(nk, String(req.id || ''));
    var ch = loaded.ch;
    if (ch.creatorId !== userId)
        throw rxError(ERR.PERMISSION, 'not your challenge');
    if (ch.status !== 'open')
        throw rxError(ERR.FAILED_PRECONDITION, 'challenge is no longer open');
    if (ch.inviteId)
        throw rxError(ERR.FAILED_PRECONDITION, 'this match is for a friend');
    if (rxIndexOf(BOT_GAMES, ch.game) === -1)
        throw rxError(ERR.FAILED_PRECONDITION, 'bot_game');
    var cfg = botConfig(nk);
    if (!cfg.enabled)
        throw rxError(ERR.FAILED_PRECONDITION, 'bot_off');
    if (ch.stake === 0 && !cfg.free)
        throw rxError(ERR.FAILED_PRECONDITION, 'bot_off');
    if (ch.stake > 0) {
        if (rxIndexOf(BOT_FREE_ONLY, ch.game) !== -1)
            throw rxError(ERR.FAILED_PRECONDITION, 'bot_game');
        if (!cfg.money)
            throw rxError(ERR.FAILED_PRECONDITION, 'bot_off');
        if (req.platform !== true)
            throw rxError(ERR.FAILED_PRECONDITION, 'bot_choose');
        if (ch.stake > cfg.maxStake)
            throw rxError(ERR.FAILED_PRECONDITION, 'bot_max:' + cfg.maxStake);
        var day = botStats(nk).value;
        if (day['lost'] - day['won'] >= cfg.dailyLossTotal)
            throw rxError(ERR.FAILED_PRECONDITION, 'bot_rest');
    }
    else if (Date.now() - ch.createdAt < BOT_WAIT_MS) {
        throw rxError(ERR.FAILED_PRECONDITION, 'bot_wait');
    }
    var botId = botPick(nk, logger, cfg, ch.stake, [userId]);
    if (!botId)
        throw rxError(ERR.FAILED_PRECONDITION, 'bot_rest');
    botFund(nk, cfg, botId, ch.stake);
    var name = rxUsername(nk, botId);
    botStatsChange(nk, function (v) {
        v['busy'][botId] = Date.now() + 90 * 60 * 1000;
    });
    var botCtx = {};
    for (var k in ctx)
        botCtx[k] = ctx[k];
    botCtx.userId = botId;
    botCtx.username = name;
    var view;
    try {
        view = JSON.parse(rpcChallengeAccept(botCtx, logger, nk, JSON.stringify({ id: ch.id })));
    }
    catch (e) {
        botStatsChange(nk, function (v) {
            delete v['busy'][botId];
        });
        throw e;
    }
    logger.info('bot %s took challenge %s (%s, stake %d)', name, ch.id, ch.game, ch.stake);
    return JSON.stringify({ matched: true, challenge: view, platform: ch.stake > 0 });
}
// What the app shows on the "find a rival" screen: may a platform player come, and for how much.
function rpcBotOffer(ctx, logger, nk, payload) {
    rxRequireUser(ctx);
    var cfg = botConfig(nk);
    return JSON.stringify({ free: cfg.enabled && cfg.free, money: cfg.enabled && cfg.money, maxStake: cfg.maxStake, waitMs: BOT_WAIT_MS, games: BOT_GAMES, moneyGames: botMoneyGames() });
}
// Owner: settings, the bots and today's results; take their dinars back to the reserve.
function rpcAdminBots(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'owner');
    var req = rxParse(payload || '{}');
    var cfg = botConfig(nk);
    if (req.set && typeof req.set === 'object') {
        var s = req.set;
        var num = function (v, lo, hi, d) {
            var n = Math.floor(Number(v));
            return n >= lo && n <= hi ? n : d;
        };
        if (s.enabled !== undefined)
            cfg.enabled = s.enabled === true;
        if (s.free !== undefined)
            cfg.free = s.free === true;
        if (s.money !== undefined)
            cfg.money = s.money === true;
        cfg.maxStake = num(s.maxStake, 0, RX.STAKE_MAX, cfg.maxStake);
        cfg.dailyLossPerBot = num(s.dailyLossPerBot, 0, 1e9, cfg.dailyLossPerBot);
        cfg.dailyLossTotal = num(s.dailyLossTotal, 0, 1e10, cfg.dailyLossTotal);
        cfg.liquidity = num(s.liquidity, 0, 1e10, cfg.liquidity);
        cfg.level = num(s.level, 1, 3, cfg.level);
        cfg.count = num(s.count, 1, BOT_NAMES.length, cfg.count);
        nk.storageWrite([{ collection: BOT_COLLECTION, key: 'config', userId: RX.SYSTEM_USER, value: cfg, permissionRead: 0, permissionWrite: 0 }]);
        logger.info('bot settings changed by %s: %s', ctx.userId || '', JSON.stringify(cfg));
    }
    var list = botList(nk);
    if (list.length < cfg.count)
        list = botEnsure(nk, logger, cfg.count);
    if (req.reclaim === true) {
        for (var r = 0; r < list.length; r++) {
            var bal = rxBalance(nk, list[r].id);
            var busy = botStats(nk).value['busy'][list[r].id];
            if (bal > 0 && !(busy && busy > Date.now())) {
                bankMove(nk, [{ from: list[r].id, to: BANK_RESERVE, amount: bal }], { reason: 'bot_return', bot: list[r].id }, { botReturned: bal }); // counters only grow (a bot that won returns more than it got)
            }
        }
    }
    var stats = botStats(nk).value;
    var ids = [];
    for (var i = 0; i < list.length; i++)
        ids.push(list[i].id);
    var accs = ids.length ? nk.accountsGetId(ids) : [];
    var bots = [];
    var held = 0;
    for (var b = 0; b < list.length; b++) {
        var coins = 0;
        for (var a = 0; a < accs.length; a++) {
            if (accs[a].user.userId === list[b].id) {
                var w = accs[a].wallet || {};
                coins = typeof w[RX.CURRENCY] === 'number' ? w[RX.CURRENCY] : 0;
            }
        }
        held += coins;
        var per = stats['per'][list[b].id] || { won: 0, lost: 0, games: 0 };
        var bz = stats['busy'][list[b].id];
        bots.push({ id: list[b].id, name: list[b].name, coins: coins, today: per, playing: !!(bz && bz > Date.now()) });
    }
    return JSON.stringify({ config: cfg, bots: bots, held: held, today: { won: stats['won'], lost: stats['lost'], games: stats['games'] }, day: botDay() });
}
// Dashboard: every match being played now, search by match id / email / wallet number / name,
// and a live, read-only look inside a match (what a spectator sees: never a player's hand).
function alUserIds(nk, q) {
    var t = String(q || '').trim();
    if (!t)
        return [];
    if (t.indexOf('@') > 0) {
        var byMail = axUserIdByEmail(nk, t.toLowerCase());
        return byMail ? [byMail] : [];
    }
    var one = plFind(nk, t);
    return one ? [one.userId] : [];
}
function alMatchRow(nk, m) {
    var lab = rxParse(m.label || '{}');
    if (!lab || !lab.game)
        return null;
    var ch = null;
    if (lab.challenge) {
        try {
            ch = chLoad(nk, String(lab.challenge)).ch;
        }
        catch (e) { }
    }
    var ids = ch ? [ch.creatorId, ch.opponentId] : [];
    return {
        matchId: m.matchId,
        game: lab.game,
        live: lab.live === 1,
        challengeId: lab.challenge || '',
        names: lab.names || [],
        players: ids,
        bots: botFlags(nk, ids),
        stake: lab.stake || 0,
        prize: rxPrize(lab.stake || 0, 2),
        startedAt: ch ? ch.acceptedAt || 0 : 0,
        online: m.size,
    };
}
function rpcAdminLive(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'referee');
    var req = rxParse(payload || '{}');
    var q = String(req.q || '').trim();
    var list = nk.matchList(300, true, null, 0, 1000, null) || [];
    var rows = [];
    for (var i = 0; i < list.length; i++) {
        var r = alMatchRow(nk, list[i]);
        if (r)
            rows.push(r);
    }
    var who = [];
    var found = null;
    if (q) {
        who = alUserIds(nk, q);
        var keep = [];
        for (var k = 0; k < rows.length; k++) {
            var row = rows[k];
            var hit = row.matchId === q || row.matchId.split('.')[0] === q || row.challengeId === q;
            for (var w = 0; w < who.length; w++)
                if (rxIndexOf(row.players, who[w]) !== -1)
                    hit = true;
            if (hit)
                keep.push(row);
        }
        rows = keep;
        if (who.length) {
            // the player's last games, when they are not playing now
            var recent = [];
            var objs = nk.storageList(RX.SYSTEM_USER, CH_COLLECTION, 100).objects || [];
            for (var o = 0; o < objs.length; o++) {
                var c = objs[o].value;
                if (c.creatorId !== who[0] && c.opponentId !== who[0])
                    continue;
                recent.push({ id: c.id, game: c.game, stake: c.stake, status: c.status, winner: c.winnerId === who[0] ? 'me' : c.winnerId ? 'other' : '', vs: c.creatorId === who[0] ? c.opponentName || '' : c.creatorName || '', at: c.resolvedAt || c.acceptedAt || c.createdAt, matchId: c.matchId || '' });
            }
            recent.sort(function (a, b) {
                return b.at - a.at;
            });
            found = { userId: who[0], username: rxUsername(nk, who[0]), playing: rows.length > 0, recent: recent.slice(0, 15) };
        }
    }
    rows.sort(function (a, b) {
        return (b.live ? 1 : 0) - (a.live ? 1 : 0) || b.stake - a.stake;
    });
    return JSON.stringify({ matches: rows.slice(0, 200), total: rows.length, player: found });
}
// The public view of one match, asked from the match itself (match signal).
function rpcAdminMatchView(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'referee');
    var id = String(rxParse(payload || '{}').matchId || '');
    if (!id)
        throw rxError(ERR.INVALID, 'matchId required');
    var data = '';
    try {
        data = nk.matchSignal(id, 'admin_view');
    }
    catch (e) {
        throw rxError(ERR.NOT_FOUND, 'match ended');
    }
    return data || '{}';
}
// Shared by the three games' match signal handlers: the spectator view, hands hidden.
function alSignalView(state, view, game) {
    var out = {};
    if (view)
        for (var f in view)
            out[f] = view[f];
    var eng = state.engine;
    if (eng && eng.hands) {
        out.handCounts = [eng.hands[0].length, eng.hands[1].length];
        out.hand = [];
    }
    out.legal = [];
    out.game = game;
    out.names = state.names;
    out.stake = state.stake;
    out.bots = state.bots || [false, false];
    out.started = !!eng;
    out.ended = state.ended;
    out.result = state.result || null;
    out.deadlineIn = Math.max(0, (state.deadline || 0) - Date.now());
    return JSON.stringify(out);
}
// Entry point. Nakama calls InitModule once when the server starts.
// Handlers must be top-level functions passed by name (a Nakama JavaScript runtime rule).
function InitModule(ctx, logger, nk, initializer) {
    bankSetKey(nk, ctx.env);
    pushInit(ctx, nk, logger);
    if (!ctx.env || !ctx.env['RIVALX_LEDGER_KEY'])
        logger.warn('RIVALX_LEDGER_KEY is not set: money movements are not signed');
    rxEnsureLeaderboards(nk, logger);
    lvEnsureBoards(nk, logger);
    initializer.registerBeforeAuthenticateEmail(axBeforeEmail);
    initializer.registerAfterAuthenticateEmail(rxAfterAuthEmail);
    initializer.registerBeforeAuthenticateDevice(axBeforeDevice); // visitors only, see 82_auth
    initializer.registerBeforeAuthenticateGoogle(axBeforeGoogle); // Google account (Firebase project RivalX)
    initializer.registerAfterAuthenticateGoogle(axAfterGoogle);
    initializer.registerBeforeAuthenticateCustom(stBeforeCustom); // dashboard staff only
    initializer.registerRpc('account_status', rpcAccountStatus);
    initializer.registerRpc('email_resend', rpcEmailResend);
    initializer.registerRpc('email_verify', rpcEmailVerify);
    initializer.registerBeforeWriteStorageObjects(rxBlockClientStorageWrite);
    initializer.registerBeforeDeleteStorageObjects(rxBlockClientStorageDelete);
    initializer.registerRpc('games', rpcGames);
    initializer.registerRpc('profile_get', rpcProfileGet);
    initializer.registerRpc('profile_update', rpcProfileUpdate);
    initializer.registerRpc('wallet_ledger', rpcWalletLedger);
    initializer.registerRpc('wallet_info', rpcWalletInfo);
    initializer.registerRpc('wallet_lookup', rpcWalletLookup);
    initializer.registerRpc('wallet_pin_set', rpcWalletPinSet);
    initializer.registerRpc('wallet_transfer', rpcWalletTransfer);
    initializer.registerRpc('wallet_receipt', rpcWalletReceipt);
    initializer.registerRpc('admin_wallet_policy', rpcAdminWalletPolicy);
    initializer.registerRpc('admin_transfers', rpcAdminTransfers);
    initializer.registerRpc('admin_wallet_freeze', rpcAdminWalletFreeze);
    initializer.registerRpc('admin_creator_set', rpcAdminCreatorSet);
    initializer.registerRpc('verify_status', rpcVerifyStatus);
    initializer.registerRpc('verify_request', rpcVerifyRequest);
    initializer.registerRpc('admin_verify_list', rpcAdminVerifyList);
    initializer.registerRpc('admin_verify_resolve', rpcAdminVerifyResolve);
    initializer.registerRpc('sales_info', rpcSalesInfo);
    initializer.registerRpc('purchase_submit', rpcPurchaseSubmit);
    initializer.registerRpc('purchase_mine', rpcPurchaseMine);
    initializer.registerRpc('admin_sales', rpcAdminSales);
    initializer.registerRpc('admin_sale_get', rpcAdminSaleGet);
    initializer.registerRpc('admin_sale_resolve', rpcAdminSaleResolve);
    initializer.registerRpc('admin_sales_settings', rpcAdminSalesSettings);
    initializer.registerRpc('player_search', rpcPlayerSearch);
    initializer.registerRpc('voice_ice', rpcVoiceIce);
    initializer.registerRpc('admin_profit', rpcAdminProfit);
    initializer.registerRpc('push_register', rpcPushRegister);
    initializer.registerRpc('admin_playthrough', rpcAdminPlaythrough);
    initializer.registerRpc('quick_bot', rpcQuickBot);
    initializer.registerRpc('challenge_rematch', rpcChallengeRematch);
    initializer.registerRpc('bot_offer', rpcBotOffer);
    initializer.registerRpc('slots_state', rpcSlotsState);
    initializer.registerRpc('slots_spin', rpcSlotsSpin);
    initializer.registerRpc('roulette_info', rpcRouletteInfo);
    initializer.registerRpc('roulette_spin', rpcRouletteSpin);
    initializer.registerRpc('blackjack_table', rpcBlackjackTable);
    initializer.registerRpc('admin_bots', rpcAdminBots);
    initializer.registerRpc('admin_live', rpcAdminLive);
    initializer.registerRpc('admin_match_view', rpcAdminMatchView);
    initializer.registerRpc('withdraw_info', rpcWithdrawInfo);
    initializer.registerRpc('withdraw_submit', rpcWithdrawSubmit);
    initializer.registerRpc('withdraw_mine', rpcWithdrawMine);
    initializer.registerRpc('withdraw_cancel', rpcWithdrawCancel);
    initializer.registerRpc('admin_withdrawals', rpcAdminWithdrawals);
    initializer.registerRpc('admin_withdraw_resolve', rpcAdminWithdrawResolve);
    initializer.registerRpc('admin_withdraw_settings', rpcAdminWithdrawSettings);
    initializer.registerRpc('leaderboard', rpcLeaderboard);
    initializer.registerRpc('matches_live', rpcMatchesLive);
    initializer.registerRpc('support_callback', rpcSupportCallback);
    initializer.registerRpc('admin_support', rpcAdminSupportList);
    initializer.registerRpc('admin_support_done', rpcAdminSupportDone);
    initializer.registerRpc('evidence_upload', rpcEvidenceUpload);
    initializer.registerRpc('evidence_get', rpcEvidenceGet);
    initializer.registerRpc('top_players', rpcTopPlayers);
    initializer.registerRpc('challenge_create', rpcChallengeCreate);
    initializer.registerRpc('challenge_list', rpcChallengeList);
    initializer.registerRpc('challenge_get', rpcChallengeGet);
    initializer.registerRpc('challenge_accept', rpcChallengeAccept);
    initializer.registerRpc('challenge_cancel', rpcChallengeCancel);
    initializer.registerRpc('challenge_quick', rpcChallengeQuick);
    initializer.registerRpc('challenge_report', rpcChallengeReport);
    initializer.registerRpc('admin_disputes', rpcAdminDisputes);
    initializer.registerRpc('admin_resolve', rpcAdminResolve);
    initializer.registerRpc('treasury_lookup', rpcTreasuryLookup);
    initializer.registerRpc('treasury_grant', rpcTreasuryGrant);
    initializer.registerRpc('treasury_audit', rpcTreasuryAudit);
    initializer.registerRpc('admin_me', rpcAdminMe);
    initializer.registerRpc('admin_overview', rpcAdminOverview);
    initializer.registerRpc('bank_mint', rpcBankMint);
    initializer.registerRpc('bank_status', rpcBankStatus);
    initializer.registerRpc('admin_user_search', rpcAdminUserSearch);
    initializer.registerRpc('admin_user_get', rpcAdminUserGet);
    initializer.registerRpc('admin_user_ban', rpcAdminUserBan);
    initializer.registerRpc('admin_challenges', rpcAdminChallenges);
    initializer.registerRpc('admin_matches', rpcAdminMatches);
    initializer.registerRpc('bank_integrity', rpcBankIntegrity);
    initializer.registerRpc('staff_list', rpcStaffList);
    initializer.registerRpc('staff_save', rpcStaffSave);
    initializer.registerRpc('staff_invite', rpcStaffInvite);
    initializer.registerRpc('staff_disable', rpcStaffDisable);
    initializer.registerRpc('gift_send', rpcGiftSend);
    initializer.registerRpc('content_get', rpcContentGet);
    initializer.registerRpc('content_set', rpcContentSet);
    initializer.registerMatch('ludo', {
        matchInit: ludoMatchInit,
        matchJoinAttempt: ludoMatchJoinAttempt,
        matchJoin: ludoMatchJoin,
        matchLeave: ludoMatchLeave,
        matchLoop: ludoMatchLoop,
        matchTerminate: ludoMatchTerminate,
        matchSignal: ludoMatchSignal,
    });
    initializer.registerMatch('domino', {
        matchInit: dominoMatchInit,
        matchJoinAttempt: dominoMatchJoinAttempt,
        matchJoin: dominoMatchJoin,
        matchLeave: dominoMatchLeave,
        matchLoop: dominoMatchLoop,
        matchTerminate: dominoMatchTerminate,
        matchSignal: dominoMatchSignal,
    });
    initializer.registerMatch('tawla', {
        matchInit: tawlaMatchInit,
        matchJoinAttempt: tawlaMatchJoinAttempt,
        matchJoin: tawlaMatchJoin,
        matchLeave: tawlaMatchLeave,
        matchLoop: tawlaMatchLoop,
        matchTerminate: tawlaMatchTerminate,
        matchSignal: tawlaMatchSignal,
    });
    initializer.registerMatch('discs3', {
        matchInit: discsMatchInit,
        matchJoinAttempt: discsMatchJoinAttempt,
        matchJoin: discsMatchJoin,
        matchLeave: discsMatchLeave,
        matchLoop: discsMatchLoop,
        matchTerminate: discsMatchTerminate,
        matchSignal: discsMatchSignal,
    });
    initializer.registerMatch('blackjack', {
        matchInit: blackjackMatchInit,
        matchJoinAttempt: blackjackMatchJoinAttempt,
        matchJoin: blackjackMatchJoin,
        matchLeave: blackjackMatchLeave,
        matchLoop: blackjackMatchLoop,
        matchTerminate: blackjackMatchTerminate,
        matchSignal: blackjackMatchSignal,
    });
    initializer.registerMatch('cards51', {
        matchInit: cardsMatchInit,
        matchJoinAttempt: cardsMatchJoinAttempt,
        matchJoin: cardsMatchJoin,
        matchLeave: cardsMatchLeave,
        matchLoop: cardsMatchLoop,
        matchTerminate: cardsMatchTerminate,
        matchSignal: cardsMatchSignal,
    });
    initializer.registerMatchmakerMatched(rxMatchmakerMatched);
    logger.info('RivalX modules loaded');
}
