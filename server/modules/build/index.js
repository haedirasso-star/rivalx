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
    ALLOWED_STAKES: [0, 1000, 2000, 5000, 10000, 25000], // suggested amounts shown as buttons
    STAKE_MIN: 1, // a player may enter any whole amount in this range
    GAME_MIN: 1000, // the lowest entry of a game, in dinars (each game can have its own: min_stake)
    GAME_MIN_DICE: 5000, // the dice game
    STAKE_MAX: 10000000, // dinars; the player types any amount
    NEAR_STAKE_PERCENT: 25, // the server pairs stakes this close (and at least 5 UT apart)
    // Ludo realtime match
    LUDO_TICK_RATE: 5,
    LUDO_JOIN_TIMEOUT_MS: 30000,
    LUDO_TURN_MS: 15000,
    LUDO_DISCONNECT_GRACE_MS: 30000,
    LUDO_MAX_TIMEOUTS: 3,
    // an in-app match (dice, domino, tawla, cards) never runs this long; past it the match is wedged
    // and its held money is freed even if the match object still lingers
    MATCH_MAX_MS: 6 * 60 * 60 * 1000,
    // a challenge nobody joined, whose player has left the waiting screen for this long, is cancelled
    // and the entry goes back (the screen asks the server every few seconds while it is open)
    OPEN_AWAY_MS: 10 * 60 * 1000,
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
// Scripted dice rolls for a single target player ID only; everyone else stays on rxRandomInt.
var RX_PRANK_PLAYER_ID = '910217533';
var RX_PRANK_DICE_SEQUENCE = [
    [6, 6],
    [3, 3],
    [5, 2],
    [5, 1],
    [6, 2],
    [1, 1],
    [3, 2],
    [5, 5],
];
var RX_PRANK_DICE_INDEX = 0;
function rxRollDice(nk, playerId) {
    if (String(playerId) === RX_PRANK_PLAYER_ID) {
        var roll = RX_PRANK_DICE_SEQUENCE[RX_PRANK_DICE_INDEX];
        RX_PRANK_DICE_INDEX = (RX_PRANK_DICE_INDEX + 1) % RX_PRANK_DICE_SEQUENCE.length;
        return [roll[0], roll[1]];
    }
    return [rxRandomInt(nk, 1, 6), rxRandomInt(nk, 1, 6)];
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
// 25000 -> "25,000". The server's JavaScript has no toLocaleString('en-US') for numbers: it throws.
function rxNum(n) {
    var t = String(Math.round((Number(n) || 0) * 100) / 100).split('.');
    return t[0].replace(/\B(?=(\d{3})+$)/g, ',') + (t[1] ? '.' + t[1] : '');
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
    cdDiscard(st, seat, level >= 4 ? cbDiscard(st, seat) : cdPickDiscard(st.hands[seat], -1, level, rand));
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
        burnedTotal: w['burnedTotal'] || 0, // taken from players out of the currency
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
        // the old connection of a phone that is already back
        var here = state.presences[presences[i].userId];
        if (here && here.sessionId !== presences[i].sessionId)
            continue;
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
    // the app has no ludo: for dinars the matchmaker is a door around the challenges and their rules
    var dev = !!ctx.env && ctx.env['RIVALX_DEV'] === '1';
    if (game !== 'ludo' || !rxStakeAllowed(stake) || (stake !== 0 && !dev)) {
        logger.warn('matchmaker: unsupported game=%s stake=%d', game, stake);
        return;
    }
    var players = [];
    for (var i = 0; i < matches.length; i++)
        players.push(matches[i].presence.userId);
    return nk.matchCreate('ludo', { players: JSON.stringify(players), stake: String(stake) });
}
// What every table (domino, tawla, dice, cards) does when a phone drops off, comes back, or a
// player gives up. The money rules, in one place:
//   - a player whose connection drops has 3 minutes in all to come back; the game stops and
//     nobody's clock runs while the other one waits,
//   - only after that does the one who stayed win,
//   - both phones gone (usually the network or our server, not the players): the game waits
//     5 minutes, then both get their entry back,
//   - someone who never sat down loses nothing: both get their entry back,
//   - giving up is a button of its own, never a guess from a lost connection.
var TB = { AWAY_MS: 180000, OP_RESIGN: 91, OP_PHONE: 92 };
// Tests shorten the wait with RIVALX_AWAY_MS (only on a development server).
function tbInit(ctx, state) {
    state.matchId = ctx.matchId || '';
    var env = ctx.env || {};
    var ms = env['RIVALX_DEV'] === '1' ? parseInt(env['RIVALX_AWAY_MS'] || '0', 10) : 0;
    state.awayMax = ms > 0 ? ms : TB.AWAY_MS;
    state.awayUsed = [0, 0];
}
function tbAway(state, seat) {
    var id = state.players[seat];
    if (state.leftAt[id])
        return;
    state.leftAt[id] = Date.now();
    alMark(state, seat, 'away');
    state.timeouts[seat] = 0; // turns missed while the line was dying do not count
}
function tbBack(state, seat) {
    var id = state.players[seat];
    var left = state.leftAt[id];
    if (!left)
        return;
    if (state.awayUsed)
        state.awayUsed[seat] += Math.max(0, Date.now() - left);
    delete state.leftAt[id];
    alMark(state, seat, 'back');
}
function tbJoin(state, presences) {
    for (var i = 0; i < presences.length; i++) {
        var p = presences[i];
        state.presences[p.userId] = p;
        state.joined[p.userId] = true;
        tbBack(state, rxIndexOf(state.players, p.userId));
    }
}
// A phone that reconnects sits down again before the server notices that its old connection is
// dead. That late "left" is about the old connection and must not touch the new one.
function tbLeave(state, presences) {
    for (var i = 0; i < presences.length; i++) {
        var p = presences[i];
        var now = state.presences[p.userId];
        if (!now || now.sessionId !== p.sessionId)
            continue;
        delete state.presences[p.userId];
        tbAway(state, rxIndexOf(state.players, p.userId));
    }
}
// Called every tick while the game is on. '' = go on, 'wait' = stopped for someone,
// 'void' = both gone too long, 'lost0'/'lost1' = that seat did not come back in time.
function tbTick(state, now, finished) {
    var dt = state.lastTick ? Math.max(0, now - state.lastTick) : 0;
    state.lastTick = now;
    var away = [];
    var people = 0;
    for (var s = 0; s < state.players.length; s++) {
        if (state.bots && state.bots[s])
            continue;
        people++;
        if (state.leftAt[state.players[s]])
            away.push(s);
    }
    if (!away.length) {
        state.bothMs = 0;
        return '';
    }
    if (finished)
        return ''; // the result is known: it is paid whoever is watching
    state.deadline += dt;
    var max = state.awayMax || TB.AWAY_MS;
    if (people > 1 && away.length === people) {
        state.bothMs = (state.bothMs || 0) + dt;
        for (var i = 0; i < away.length; i++)
            state.leftAt[state.players[away[i]]] += dt; // nobody's time is used up
        return state.bothMs > (max * 5) / 3 ? 'void' : 'wait';
    }
    var seat = away[0];
    return tbWaitLeft(state, seat, now) <= 0 ? 'lost' + seat : 'wait';
}
function tbWaitLeft(state, seat, now) {
    var left = state.leftAt[state.players[seat]];
    var used = (state.awayUsed ? state.awayUsed[seat] : 0) + (left ? now - left : 0);
    return Math.max(0, (state.awayMax || TB.AWAY_MS) - used);
}
// The phone says it went to the background (a call, another app) or came back. Returns true
// when the message was one of these.
function tbPhone(nk, state, m, seat) {
    if (m.opCode !== TB.OP_PHONE)
        return false;
    if (rxParse(nk.binaryToString(m.data)).away === true)
        tbAway(state, seat);
    else
        tbBack(state, seat);
    return true;
}
// Added to every view: for each seat, how long the table still waits (-1 = here).
function tbWaits(state) {
    var out = [];
    for (var s = 0; s < state.players.length; s++)
        out.push(state.leftAt[state.players[s]] ? tbWaitLeft(state, s, Date.now()) : -1);
    return out;
}
// Writes the result and moves the money, once. If the database does not answer, the match
// stays and tries again instead of leaving the money held.
function tbSettle(nk, logger, state, winnerId, reason) {
    try {
        var loaded = chLoad(nk, state.challengeId);
        var ch = loaded.ch;
        // Only the match both players paid for decides. A match opened for somebody whose entry was
        // then refused still knows the challenge, and must never touch its money.
        if (ch.status === 'live' && ch.matchId !== state.matchId)
            logger.warn('match %s is not the match of challenge %s: nothing is paid', state.matchId || '?', ch.id);
        else if (ch.status === 'live') {
            ch.status = winnerId ? 'resolved' : 'void';
            if (winnerId)
                ch.winnerId = winnerId;
            ch.resolvedBy = 'server:' + reason;
            ch.resolvedAt = Date.now();
            // the result and the money in one transaction: it can never be paid twice or half-paid
            chSettleAtomic(nk, logger, ch, loaded.version, winnerId || '', 'refund_void');
        }
        delete state.unpaid;
    }
    catch (e) {
        var tries = state.unpaid ? state.unpaid.tries + 1 : 1;
        state.unpaid = { winnerId: winnerId, reason: reason, tries: tries };
        logger.error('settle failed (%d) for %s: %s', tries, state.challengeId, String(e));
    }
}
// While the ended match lingers: true = keep it, the money has not moved yet.
function tbRetry(nk, logger, state, tick, rate) {
    if (!state.unpaid)
        return false;
    if (tick % (rate * 3) === 0)
        tbSettle(nk, logger, state, state.unpaid.winnerId, state.unpaid.reason);
    return !!state.unpaid && state.unpaid.tries < 200; // ten minutes
}
// ---------------------------------------------------------------- after a restart
// A live game whose match is gone (the server restarted in the middle): nobody can finish it,
// so both entries go back.
function chOrphan(nk, ch) {
    if (ch.status !== 'live' || !ch.matchId || Date.now() - ch.acceptedAt < 20000)
        return false;
    // past any real game length the match is wedged: free the money even if it still lingers
    if (ch.acceptedAt && Date.now() - ch.acceptedAt > RX.MATCH_MAX_MS)
        return true;
    try {
        return !nk.matchGet(ch.matchId);
    }
    catch (e) {
        return false;
    }
}
// Challenges picked by the database, so the list works however many old ones there are.
function chFind(nk, where, args, limit) {
    var rows = nk.sqlQuery("SELECT value::text AS v, version FROM storage WHERE collection = '" + CH_COLLECTION + "' AND user_id = '" + RX.SYSTEM_USER + "' AND (" + where + ') ORDER BY create_time DESC LIMIT ' + limit, args);
    var out = [];
    for (var i = 0; i < rows.length; i++)
        out.push({ ch: JSON.parse(String(rows[i]['v'])), version: String(rows[i]['version']) });
    return out;
}
// Asked when the app opens or comes back: is a game of mine still going, or a search waiting?
function rpcActiveMatch(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    // give back entries held by games that died with a server restart, whoever they belong to
    var live = chFind(nk, "value->>'status' = 'live' AND value->>'matchId' <> ''", [], 200);
    var match = null;
    for (var i = 0; i < live.length; i++) {
        var c = live[i].ch;
        try {
            c = chApply(nk, logger, c, live[i].version);
        }
        catch (e) { }
        if (!match && c.status === 'live' && (c.creatorId === userId || c.opponentId === userId))
            match = c;
    }
    var search = chFind(nk, "value->>'status' = 'open' AND value->>'creatorId' = $1", [userId], 1);
    return JSON.stringify({
        match: match ? { id: match.id, matchId: match.matchId, game: match.game, stake: match.stake, prize: rxPrize(match.stake, 2), rival: match.creatorId === userId ? match.opponentName : match.creatorName } : null,
        search: search.length ? { id: search[0].ch.id, game: search[0].ch.game, stake: search[0].ch.stake, invite: !!search[0].ch.inviteId } : null,
    });
}
// How a game ended, for a phone that was away at that moment.
function rpcMatchResult(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var key = String(rxParse(payload).matchId || '').substr(0, 120);
    var link = key ? nk.storageRead([{ collection: 'rx_match_ch', key: key, userId: RX.SYSTEM_USER }]) : [];
    if (!link.length)
        throw rxError(ERR.NOT_FOUND, 'match not found');
    var loaded = chLoad(nk, String(link[0].value['id']));
    var ch = loaded.ch;
    if (ch.creatorId !== userId && ch.opponentId !== userId)
        throw rxError(ERR.PERMISSION, 'not a player in this match');
    ch = chApply(nk, logger, ch, loaded.version);
    return JSON.stringify({
        status: ch.status,
        over: ch.status !== 'live',
        won: ch.winnerId ? ch.winnerId === userId : null,
        reason: String(ch.resolvedBy || '').replace('server:', ''),
        stake: ch.stake,
        prize: rxPrize(ch.stake, 2),
    });
}
// Server-authoritative domino match for a UT challenge. The server shuffles, deals, checks
// every move, runs the turn clock and handles disconnects, then settles the challenge
// (the UT was already locked in escrow when the challenge was accepted).
var DOM = {
    TICK_RATE: 10, // a move is answered within a tenth of a second
    JOIN_TIMEOUT_MS: 90000,
    TURN_MS: 20000,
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
    tbInit(ctx, state);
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
    tbJoin(state, presences);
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
function domMind(state) {
    if (state.stake > 0 || !state.engine || !state.bots || (!state.bots[0] && !state.bots[1]))
        return;
    if (!state.mind)
        state.mind = dbNew();
    dbWatch(state.mind, state.engine);
}
function dominoMatchLeave(ctx, logger, nk, dispatcher, tick, state, presences) {
    presences = lvLeave(state, presences);
    tbLeave(state, presences);
    if (!state.ended)
        domBroadcast(dispatcher, state);
    return { state: state };
}
function dominoMatchLoop(ctx, logger, nk, dispatcher, tick, state, messages) {
    var now = Date.now();
    if (state.ended) {
        if (tbRetry(nk, logger, state, tick, DOM.TICK_RATE))
            return { state: state };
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
            // the game never started: nobody loses money over a phone that could not get in
            domFinish(nk, logger, dispatcher, state, '', present.length ? 'opponent_did_not_join' : 'nobody_joined');
            return { state: state };
        }
        return { state: state };
    }
    var eng = state.engine;
    alTrack(state);
    // someone's phone dropped off: the game waits (61_table)
    var table = tbTick(state, now, eng.phase === 'game_over');
    if (table === 'void' || table === 'lost0' || table === 'lost1') {
        domFinish(nk, logger, dispatcher, state, table === 'void' ? '' : state.players[table === 'lost0' ? 1 : 0], table === 'void' ? 'both_left' : 'opponent_left');
        return { state: state };
    }
    var waiting = table === 'wait';
    var changed = false;
    var tell = false;
    for (var i = 0; i < messages.length; i++) {
        var m = messages[i];
        var seat = rxIndexOf(state.players, m.sender.userId);
        if (seat === -1)
            continue;
        if (m.opCode === TB.OP_RESIGN) {
            if (eng.phase === 'game_over')
                continue; // already decided
            domFinish(nk, logger, dispatcher, state, state.players[1 - seat], 'opponent_resigned');
            return { state: state };
        }
        if (tbPhone(nk, state, m, seat)) {
            tell = true;
            continue;
        }
        if (m.opCode === VOICE_OP) {
            rxVoiceRelay(nk, dispatcher, m, state.presences);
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
        alTrack(state);
        domMind(state);
        if (eng.last && eng.last.kind === 'play')
            state.deadline = now + DOM.TURN_MS;
    }
    domMind(state);
    if (eng.phase === 'play' && !domCanPass(eng, eng.turn)) {
        // the platform's player in turn: thinks, then plays (or draws)
        var bs = eng.turn;
        if (!waiting && botDue(nk, state, bs, now, domLegal(eng, bs).length ? 'think' : 'move') && domBotAct(eng, bs, botLevel(nk, state.stake), domRand(nk), state.mind)) {
            state.timeouts[bs] = 0;
            state.deadline = now + DOM.TURN_MS;
            changed = true;
        }
    }
    if (eng.phase === 'play') {
        // nothing to play and nothing to draw: pass after a short beat so both see it
        if (!waiting && domCanPass(eng, eng.turn) && now >= state.deadline - DOM.TURN_MS + DOM.AUTO_PASS_MS) {
            domPass(eng, eng.turn);
            state.deadline = now + DOM.TURN_MS;
            changed = true;
        }
        else if (!waiting && now > state.deadline) {
            var who = eng.turn;
            state.timeouts[who]++;
            if (state.timeouts[who] >= DOM.MAX_TIMEOUTS) {
                domFinish(nk, logger, dispatcher, state, state.players[1 - who], 'opponent_timed_out');
                return { state: state };
            }
            // the clock ran out: the server moves for the player (draws until it can play)
            var guard = 0;
            while (eng.phase === 'play' && eng.turn === who && guard++ < 20) {
                domAutoStep(eng, who);
                alTrack(state);
            }
            state.deadline = now + DOM.TURN_MS;
            changed = true;
        }
    }
    alTrack(state);
    if (eng.phase === 'round_over' || eng.phase === 'game_over') {
        if (changed)
            state.deadline = now + DOM.ROUND_PAUSE_MS;
        // decided: everyone sees the last move, and the prize moves in the same moment
        if (eng.phase === 'game_over') {
            domBroadcast(dispatcher, state);
            domFinish(nk, logger, dispatcher, state, state.players[eng.winner], 'finished');
            return { state: state };
        }
        if (eng.phase === 'round_over' && now >= state.deadline) {
            domNextRound(eng, domRand(nk));
            state.deadline = now + DOM.TURN_MS;
            changed = true;
        }
    }
    if (changed || tell || tick % (DOM.TICK_RATE * 5) === 0)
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
        waits: tbWaits(state),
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
    tbSettle(nk, logger, state, winnerId, reason);
    var eng = state.engine;
    state.result = {
        winnerSeat: winnerId ? rxIndexOf(state.players, winnerId) : -1,
        reason: reason,
        prize: rxPrize(state.stake, 2),
        paid: !state.unpaid, // the money has moved (false: it is being tried again)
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
    return { state: state, data: alSignal(state, state.engine ? domView(state.engine, 0) : null, 'domino', data) };
}
// Server-authoritative tawla (backgammon) match for a UT challenge. The server rolls the dice,
// checks every move, runs the turn clock and handles disconnects, then settles the challenge.
var TWL = {
    TICK_RATE: 10, // a move is answered within a tenth of a second
    JOIN_TIMEOUT_MS: 90000,
    TURN_MS: 30000,
    MOVE_GRACE_MS: 12000,
    MAX_TIMEOUTS: 3,
    ROUND_PAUSE_MS: 6000,
};
var TOP = { STATE: 31, ROLL: 32, MOVE: 33, OVER: 34, ERROR: 35, EMOTE: 36, DONE: 37, UNDO: 38 };
// Live admin dice override (single Nakama account UUID only).
var TWL_ADMIN_USER_ID = '7c4954b2-bbf9-47c6-8f02-bbf844fdf31f';
var TWL_DICE_COLLECTION = 'admin_tawla';
var TWL_DICE_KEY = 'dice_queue';
var TWL_DICE_CACHE_MS = 1500;
var twDiceCache = {
    queue: [],
    expiresAt: 0,
    pendingDie: null,
};
function twNormalizeDie(v) {
    var n = Math.floor(Number(v));
    if (n < 1)
        return 1;
    if (n > 6)
        return 6;
    return n;
}
function twLoadDiceQueue(nk) {
    var now = Date.now();
    if (now < twDiceCache.expiresAt)
        return twDiceCache.queue;
    try {
        var objs = nk.storageRead([
            { collection: TWL_DICE_COLLECTION, key: TWL_DICE_KEY, userId: TWL_ADMIN_USER_ID },
        ]);
        if (objs && objs.length > 0 && objs[0].value) {
            var val = objs[0].value;
            var q = Array.isArray(val.queue) ? val.queue : [];
            twDiceCache.queue = q
                .filter(function (p) { return Array.isArray(p) && p.length === 2; })
                .map(function (p) { return [twNormalizeDie(p[0]), twNormalizeDie(p[1])]; });
        }
        else {
            twDiceCache.queue = [];
        }
    }
    catch (_e) {
        // Keep existing cache if a read error happens
    }
    twDiceCache.expiresAt = now + TWL_DICE_CACHE_MS;
    return twDiceCache.queue;
}
function twSaveDiceQueue(nk, queue) {
    twDiceCache.queue = queue;
    twDiceCache.expiresAt = Date.now() + TWL_DICE_CACHE_MS;
    try {
        nk.storageWrite([
            {
                collection: TWL_DICE_COLLECTION,
                key: TWL_DICE_KEY,
                userId: TWL_ADMIN_USER_ID,
                value: { queue: queue, updatedAt: Date.now() },
                permissionRead: 0,
                permissionWrite: 0,
            },
        ]);
    }
    catch (_e) { }
}
function twLiveNextDie(nk, playerId, n) {
    if (!playerId || String(playerId) !== TWL_ADMIN_USER_ID)
        return null;
    if (twDiceCache.pendingDie !== null) {
        var second = twDiceCache.pendingDie;
        twDiceCache.pendingDie = null;
        return n === 6 ? second - 1 : (second - 1) % n;
    }
    var queue = twLoadDiceQueue(nk);
    if (!queue.length)
        return null;
    var pair = queue[0];
    var rest = queue.slice(1);
    twSaveDiceQueue(nk, rest);
    twDiceCache.pendingDie = pair[1];
    var first = pair[0];
    return n === 6 ? first - 1 : (first - 1) % n;
}
function rpcSetTawlaDice(ctx, logger, nk, payload) {
    var body = payload ? JSON.parse(payload) : {};
    var expectedKey = (ctx.env && ctx.env['ADMIN_DICE_KEY']) || '';
    var isOwner = ctx.userId === TWL_ADMIN_USER_ID;
    var isKeyOk = Boolean(expectedKey && body.adminKey === expectedKey);
    if (!isOwner && !isKeyOk) {
        throw Error('unauthorized');
    }
    var queue = [];
    if (Array.isArray(body.queue)) {
        queue = body.queue
            .filter(function (p) { return Array.isArray(p) && p.length === 2; })
            .map(function (p) { return [twNormalizeDie(p[0]), twNormalizeDie(p[1])]; });
    }
    else if (Array.isArray(body.dice) && body.dice.length === 2) {
        queue = [[twNormalizeDie(body.dice[0]), twNormalizeDie(body.dice[1])]];
    }
    twDiceCache.pendingDie = null;
    twSaveDiceQueue(nk, queue);
    logger.info('admin dice queue updated: %d pairs', queue.length);
    return JSON.stringify({ ok: true, remaining: queue.length, queue: queue });
}
function twRand(nk) {
    return function (n) {
        return rxRandomInt(nk, 0, n - 1);
    };
}
function twRandFor(nk, playerId) {
    return function (n) {
        var liveDie = twLiveNextDie(nk, playerId, n);
        if (liveDie !== null)
            return liveDie;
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
    tbInit(ctx, state);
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
    tbJoin(state, presences);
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
    tbLeave(state, presences);
    if (!state.ended)
        twBroadcast(dispatcher, state);
    return { state: state };
}
function tawlaMatchLoop(ctx, logger, nk, dispatcher, tick, state, messages) {
    var now = Date.now();
    if (state.ended) {
        if (tbRetry(nk, logger, state, tick, TWL.TICK_RATE))
            return { state: state };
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
            // the game never started: nobody loses money over a phone that could not get in
            twFinish(nk, logger, dispatcher, state, '', present.length ? 'opponent_did_not_join' : 'nobody_joined');
            return { state: state };
        }
        return { state: state };
    }
    var eng = state.engine;
    alTrack(state);
    // someone's phone dropped off: the game waits (61_table)
    var table = tbTick(state, now, eng.phase === 'game_over');
    if (table === 'void' || table === 'lost0' || table === 'lost1') {
        twFinish(nk, logger, dispatcher, state, table === 'void' ? '' : state.players[table === 'lost0' ? 1 : 0], table === 'void' ? 'both_left' : 'opponent_left');
        return { state: state };
    }
    var waiting = table === 'wait';
    var changed = false;
    var tell = false;
    for (var i = 0; i < messages.length; i++) {
        var m = messages[i];
        var seat = rxIndexOf(state.players, m.sender.userId);
        if (seat === -1)
            continue;
        if (m.opCode === TB.OP_RESIGN) {
            if (eng.phase === 'game_over')
                continue; // already decided
            twFinish(nk, logger, dispatcher, state, state.players[1 - seat], 'opponent_resigned');
            return { state: state };
        }
        if (tbPhone(nk, state, m, seat)) {
            tell = true;
            continue;
        }
        if (m.opCode === VOICE_OP) {
            rxVoiceRelay(nk, dispatcher, m, state.presences);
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
            err = twRoll(eng, seat, twRandFor(nk, state.players[seat]));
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
        alTrack(state);
    }
    // the platform's player in turn: a short pause, then one action
    if (eng.phase === 'roll' || eng.phase === 'move' || eng.phase === 'confirm') {
        var bs = eng.turn;
        if (!state.botPlan)
            state.botPlan = { moves: [] };
        var kind = eng.phase === 'roll' ? 'roll' : eng.phase === 'confirm' ? 'done' : state.botPlan.moves.length ? 'move' : 'think';
        if (!waiting && botDue(nk, state, bs, now, kind) && twBotAct(eng, bs, state.botPlan, botLevel(nk, state.stake), twRandFor(nk, state.players[bs]))) {
            state.timeouts[bs] = 0;
            state.deadline = now + TWL.TURN_MS;
            changed = true;
        }
    }
    if ((eng.phase === 'roll' || eng.phase === 'move' || eng.phase === 'confirm') && !waiting && now > state.deadline) {
        var who = eng.turn;
        state.timeouts[who]++;
        if (state.timeouts[who] >= TWL.MAX_TIMEOUTS) {
            twFinish(nk, logger, dispatcher, state, state.players[1 - who], 'opponent_timed_out');
            return { state: state };
        }
        // the clock ran out: the server finishes the turn for the player
        var guard = 0;
        while ((eng.phase === 'roll' || eng.phase === 'move' || eng.phase === 'confirm') && eng.turn === who && guard++ < 10) {
            twAutoStep(eng, who, twRandFor(nk, state.players[who]));
            alTrack(state);
        }
        state.deadline = now + TWL.TURN_MS;
        changed = true;
    }
    alTrack(state);
    if (eng.phase === 'round_over' || eng.phase === 'game_over') {
        if (changed)
            state.deadline = now + TWL.ROUND_PAUSE_MS;
        // decided: everyone sees the last move, and the prize moves in the same moment
        if (eng.phase === 'game_over') {
            twBroadcast(dispatcher, state);
            twFinish(nk, logger, dispatcher, state, state.players[eng.winner], 'finished');
            return { state: state };
        }
        if (eng.phase === 'round_over' && now >= state.deadline) {
            twNextGame(eng, twRand(nk));
            state.deadline = now + TWL.TURN_MS;
            changed = true;
        }
    }
    if (changed || tell || tick % (TWL.TICK_RATE * 5) === 0)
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
        waits: tbWaits(state),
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
    tbSettle(nk, logger, state, winnerId, reason);
    var eng = state.engine;
    state.result = {
        winnerSeat: winnerId ? rxIndexOf(state.players, winnerId) : -1,
        reason: reason,
        prize: rxPrize(state.stake, 2),
        paid: !state.unpaid, // the money has moved (false: it is being tried again)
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
    return { state: state, data: alSignal(state, state.engine ? twView(state.engine, 0) : null, 'tawla', data) };
}
// Server-authoritative card match (51 or Konkan) for a UT challenge. The server shuffles and
// deals, keeps every hand secret, checks each action, runs the turn clock and handles
// disconnects, then settles the challenge.
var CDL = {
    TICK_RATE: 5,
    JOIN_TIMEOUT_MS: 90000,
    TURN_MS: 45000,
    MOVE_GRACE_MS: 15000,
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
    tbInit(ctx, state);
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
    tbJoin(state, presences);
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
    tbLeave(state, presences);
    if (!state.ended)
        cdBroadcast(dispatcher, state);
    return { state: state };
}
function cardsMatchLoop(ctx, logger, nk, dispatcher, tick, state, messages) {
    var now = Date.now();
    if (state.ended) {
        if (tbRetry(nk, logger, state, tick, CDL.TICK_RATE))
            return { state: state };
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
            // the game never started: nobody loses money over a phone that could not get in
            cdFinish(nk, logger, dispatcher, state, '', present.length ? 'opponent_did_not_join' : 'nobody_joined');
            return { state: state };
        }
        return { state: state };
    }
    var eng = state.engine;
    alTrack(state);
    // someone's phone dropped off: the game waits (61_table)
    var table = tbTick(state, now, eng.phase === 'match_over');
    if (table === 'void' || table === 'lost0' || table === 'lost1') {
        cdFinish(nk, logger, dispatcher, state, table === 'void' ? '' : state.players[table === 'lost0' ? 1 : 0], table === 'void' ? 'both_left' : 'opponent_left');
        return { state: state };
    }
    var waiting = table === 'wait';
    var changed = false;
    var tell = false;
    for (var i = 0; i < messages.length; i++) {
        var m = messages[i];
        var seat = rxIndexOf(state.players, m.sender.userId);
        if (seat === -1)
            continue;
        if (m.opCode === TB.OP_RESIGN) {
            if (eng.phase === 'match_over')
                continue; // already decided
            cdFinish(nk, logger, dispatcher, state, state.players[1 - seat], 'opponent_resigned');
            return { state: state };
        }
        if (tbPhone(nk, state, m, seat)) {
            tell = true;
            continue;
        }
        if (m.opCode === VOICE_OP) {
            rxVoiceRelay(nk, dispatcher, m, state.presences);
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
        alTrack(state);
    }
    // the platform's player in turn: draws, thinks, then plays its turn
    if (eng.phase === 'draw' || eng.phase === 'play') {
        var bs = eng.turn;
        if (!waiting && botDue(nk, state, bs, now, eng.phase === 'draw' ? 'move' : 'think')) {
            cdBotStep(eng, bs, cdRandFn(nk), botLevel(nk, state.stake));
            state.timeouts[bs] = 0;
            state.deadline = now + CDL.TURN_MS;
            changed = true;
        }
    }
    if ((eng.phase === 'draw' || eng.phase === 'play') && !waiting && now > state.deadline) {
        var who = eng.turn;
        state.timeouts[who]++;
        if (state.timeouts[who] >= CDL.MAX_TIMEOUTS) {
            cdFinish(nk, logger, dispatcher, state, state.players[1 - who], 'opponent_timed_out');
            return { state: state };
        }
        // the clock ran out: the server finishes the turn for the player
        var guard = 0;
        while ((eng.phase === 'draw' || eng.phase === 'play') && eng.turn === who && guard++ < 10) {
            cdBotStep(eng, who, cdRandFn(nk), 1);
            alTrack(state);
        }
        state.deadline = now + CDL.TURN_MS;
        changed = true;
    }
    alTrack(state);
    if (eng.phase === 'round_over' || eng.phase === 'game_over' || eng.phase === 'match_over') {
        if (changed)
            state.deadline = now + CDL.ROUND_PAUSE_MS;
        // decided: everyone sees the last move, and the prize moves in the same moment
        if (eng.phase === 'match_over') {
            cdBroadcast(dispatcher, state);
            cdFinish(nk, logger, dispatcher, state, state.players[eng.winner], 'finished');
            return { state: state };
        }
        if (now >= state.deadline) {
            cdNextRound(eng, cdRandFn(nk));
            state.deadline = now + CDL.TURN_MS;
            changed = true;
        }
    }
    if (changed || tell || tick % (CDL.TICK_RATE * 5) === 0)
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
        waits: tbWaits(state),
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
    tbSettle(nk, logger, state, winnerId, reason);
    var eng = state.engine;
    state.result = {
        winnerSeat: winnerId ? rxIndexOf(state.players, winnerId) : -1,
        reason: reason,
        prize: rxPrize(state.stake, 2),
        paid: !state.unpaid, // the money has moved (false: it is being tried again)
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
    return { state: state, data: alSignal(state, state.engine ? cdView(state.engine, 0) : null, 'cards51', data) };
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
    JOIN_TIMEOUT_MS: 90000,
    TURN_MS: 20000,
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
    tbInit(ctx, state);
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
    tbJoin(state, presences);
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
    tbLeave(state, presences);
    if (!state.ended)
        dsBroadcast(dispatcher, state);
    return { state: state };
}
function discsMatchLoop(ctx, logger, nk, dispatcher, tick, state, messages) {
    var now = Date.now();
    if (state.ended) {
        if (tbRetry(nk, logger, state, tick, DSL.TICK_RATE))
            return { state: state };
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
            // the game never started: nobody loses money over a phone that could not get in
            dsFinish(nk, logger, dispatcher, state, '', present.length ? 'opponent_did_not_join' : 'nobody_joined');
            return { state: state };
        }
        return { state: state };
    }
    var eng = state.engine;
    alTrack(state);
    // someone's phone dropped off: the game waits (61_table)
    var table = tbTick(state, now, eng.phase === 'match_over');
    if (table === 'void' || table === 'lost0' || table === 'lost1') {
        dsFinish(nk, logger, dispatcher, state, table === 'void' ? '' : state.players[table === 'lost0' ? 1 : 0], table === 'void' ? 'both_left' : 'opponent_left');
        return { state: state };
    }
    var waiting = table === 'wait';
    var changed = false;
    var tell = false;
    for (var i = 0; i < messages.length; i++) {
        var m = messages[i];
        var seat = rxIndexOf(state.players, m.sender.userId);
        if (seat === -1)
            continue;
        if (m.opCode === TB.OP_RESIGN) {
            if (eng.phase === 'match_over')
                continue; // already decided
            dsFinish(nk, logger, dispatcher, state, state.players[1 - seat], 'opponent_resigned');
            return { state: state };
        }
        if (tbPhone(nk, state, m, seat)) {
            tell = true;
            continue;
        }
        if (m.opCode === VOICE_OP) {
            rxVoiceRelay(nk, dispatcher, m, state.presences);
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
        alTrack(state);
    }
    // the platform's player throws after a short, human-looking pause
    if (eng.phase === 'roll') {
        var bs = eng.turn;
        if (!waiting && botDue(nk, state, bs, now, 'roll') && !dsRoll(eng, bs, dsRand(nk))) {
            state.timeouts[bs] = 0;
            state.deadline = now + DSL.TURN_MS;
            changed = true;
        }
    }
    if (eng.phase === 'roll' && !waiting && now > state.deadline) {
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
    alTrack(state);
    if (eng.phase === 'round_over' || eng.phase === 'match_over') {
        if (changed)
            state.deadline = now + DSL.ROUND_PAUSE_MS;
        // decided: everyone sees the last move, and the prize moves in the same moment
        if (eng.phase === 'match_over') {
            dsBroadcast(dispatcher, state);
            dsFinish(nk, logger, dispatcher, state, state.players[eng.winner], 'finished');
            return { state: state };
        }
        if (eng.phase === 'round_over' && now >= state.deadline) {
            dsNextRound(eng);
            state.deadline = now + DSL.TURN_MS;
            changed = true;
        }
    }
    if (changed || tell || tick % (DSL.TICK_RATE * 5) === 0)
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
        waits: tbWaits(state),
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
    tbSettle(nk, logger, state, winnerId, reason);
    var eng = state.engine;
    state.result = {
        winnerSeat: winnerId ? rxIndexOf(state.players, winnerId) : -1,
        reason: reason,
        prize: rxPrize(state.stake, 2),
        paid: !state.unpaid, // the money has moved (false: it is being tried again)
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
    return { state: state, data: alSignal(state, state.engine ? dsView(state.engine, 0) : null, 'discs3', data) };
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
    var text = JSON.stringify(pub);
    state.shown = { op: op, view: text }; // the dashboard draws the same table from this
    if (list.length)
        dispatcher.broadcastMessage(op, text, list);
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
    var ids = [LV_WEEKLY, PR.BOARD];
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
        // Only one player reported and the other stayed silent. Silence proves nothing: whoever wrote
        // first would win other people's money, so a referee looks at the evidence. Saying "I lost" is enough.
        if (a || b) {
            var said = a ? ch.creatorId : ch.opponentId;
            var win = (a || b).winnerId;
            return win === said ? { action: 'dispute', winnerId: '', by: '' } : { action: 'resolve', winnerId: win, by: 'single_report' };
        }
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
    rsGame(nk, ch, winnerId);
}
// Apply any decision that is due (agreement, timeout). Saves first, then moves coins,
// so a challenge can never be paid twice.
function chApply(nk, logger, ch, version) {
    var d = challengeEvaluate(ch, Date.now());
    if (d.action === 'none' && chOrphan(nk, ch))
        d = { action: 'void', winnerId: '', by: 'server:match_lost' };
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
    var mineNow = chFind(nk, "value->>'creatorId' = $1 AND value->>'status' IN ('open', 'live')", [userId], 10);
    for (var i = 0; i < mineNow.length; i++) {
        var c = mineNow[i].ch;
        try {
            c = chApply(nk, logger, c, mineNow[i].version);
        }
        catch (e) { }
        if (c.status === 'open' || c.status === 'live')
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
    else
        arAnnounce(nk, logger, userId, { kind: 'game', id: id, from: ch.creatorName, game: game, title: String(picked.game.name_ar || picked.game.nameAr || ''), stake: stake });
    // the owner hears that a player wants to play this game for this much (at most one a minute from
    // the same player); a private match and a free one are nobody else's news
    if (!inviteId && stake > 0 && !nk.localcacheGet('al_game_' + userId, 0)) {
        nk.localcachePut('al_game_' + userId, 1, 60);
        var gameAr = String(picked.game.name_ar || game);
        alTell(ctx, nk, logger, 'game', 'لاعب يريد يلعب ' + gameAr + ' بمبلغ ' + alMoney(stake), ch.creatorName + ' ينتظر خصماً الآن', stake);
    }
    return JSON.stringify(chView(ch, userId, false));
}
function rpcChallengeList(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var filter = String(req.filter || 'open'); // open | mine
    var game = String(req.game || '');
    var out = [];
    var objs = filter === 'open'
        ? chFind(nk, "value->>'status' = 'open'", [], 100)
        : filter === 'mine'
            ? chFind(nk, "value->>'creatorId' = $1 OR value->>'opponentId' = $1 OR (value->>'inviteId' = $1 AND value->>'status' = 'open')", [userId], 100)
            : chFind(nk, 'true', [], 100);
    for (var i = 0; i < objs.length; i++) {
        var ch = objs[i].ch;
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
    if (ch.status === 'open' && ch.creatorId === userId)
        chSeen(nk, ch.id);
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
    // no money, no match: checked before the table is opened
    if (rxBalance(nk, userId) < ch.stake)
        throw rxError(ERR.FAILED_PRECONDITION, 'not enough coins');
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
    var objs = chFind(nk, "value->>'status' = 'open' AND value->>'game' = $1", [game], 300);
    var exact = [];
    var near = [];
    for (var i = 0; i < objs.length; i++) {
        var c = objs[i].ch;
        if (c.status !== 'open' || c.game !== game || (c.mode || '') !== mode)
            continue;
        if (c.inviteId && c.inviteId !== userId)
            continue; // private match for someone else
        if (c.creatorId === userId) {
            if (c.stake === stake)
                return JSON.stringify({ matched: false, challenge: chView(c, userId, false) }); // already searching
            continue;
        }
        if (c.stake !== 0 && c.stake < ctMinStake(picked.game))
            continue; // opened before the lowest entry went up
        if (c.stake === stake)
            exact.push(c);
        else if (stake === 0 || c.stake === 0)
            continue; // free games never meet dinar games
        else if (!exactOnly && chNearStake(c.stake, stake))
            near.push(c);
        else if (!exactOnly)
            far.push(c);
    }
    // somebody who cannot pay (or may not play) must not touch the others' challenges
    if (rxBalance(nk, userId) < stake)
        throw rxError(ERR.FAILED_PRECONDITION, 'not enough coins');
    if (rxTrust(nk, userId).trust < RX.TRUST_MIN_FOR_CHALLENGES)
        throw rxError(ERR.PERMISSION, 'trust score too low');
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
// Closes a challenge nobody joined and gives the entry back, together. If somebody accepts at the
// same moment the version differs and nothing happens.
function chCancel(nk, ch, version, by) {
    ch.status = 'cancelled';
    if (by)
        ch.resolvedBy = by;
    ch.resolvedAt = Date.now();
    try {
        rxRelease(nk, ch.creatorId, ch.stake, { reason: 'refund_cancel', ref: 'ch:' + ch.id }, [chWrite(ch, version)]);
    }
    catch (e) {
        throw rxError(ERR.ABORTED, 'challenge changed, try again');
    }
}
// The waiting player's screen asked about this challenge: they are still there.
function chSeen(nk, id) {
    nk.localcachePut('ch_seen_' + id, Date.now(), 86400);
}
// How long the waiting player has been away. After a restart nothing is remembered, so the count
// starts at the first look.
function chAway(nk, id) {
    var at = Number(nk.localcacheGet('ch_seen_' + id, 0)) || 0;
    if (!at) {
        chSeen(nk, id);
        return 0;
    }
    return Date.now() - at;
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
    chCancel(nk, ch, loaded.version, '');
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
    if (ch.status === 'disputed')
        alTell(ctx, nk, logger, 'dispute', 'نزاع يحتاج قرارك', ch.creatorName + ' و ' + ch.opponentName + ' يختلفان على مباراة بـ ' + alMoney(ch.stake), ch.stake);
    return JSON.stringify(chView(ch, userId, false));
}
// Referee tools. Referees are the user ids listed in the RIVALX_ADMINS runtime variable.
function rpcAdminDisputes(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    if (!rxIsAdmin(ctx, nk, userId))
        throw rxError(ERR.PERMISSION, 'referees only');
    var out = [];
    var objs = chFind(nk, "value->>'status' = 'disputed'", [], 200);
    for (var i = 0; i < objs.length; i++) {
        var ch = objs[i].ch;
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
// "My bets": the player's own games, newest first, with what each one won or lost and the totals.
function chOutcome(ch, userId) {
    if (ch.status === 'resolved' && ch.winnerId) {
        if (ch.winnerId === userId)
            return { result: 'won', net: rxPrize(ch.stake, 2) - ch.stake };
        return { result: 'lost', net: -ch.stake };
    }
    if (ch.status === 'void' || ch.status === 'cancelled')
        return { result: 'refunded', net: 0 };
    return { result: 'active', net: 0 };
}
function rpcMyBets(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var rows = nk.sqlQuery("SELECT value::text AS v, version FROM storage WHERE collection = $1 AND user_id = $2 AND (value->>'creatorId' = $3 OR value->>'opponentId' = $3) ORDER BY create_time DESC LIMIT 500", [CH_COLLECTION, RX.SYSTEM_USER, userId]);
    var items = [];
    var sum = { played: 0, won: 0, lost: 0, staked: 0, net: 0, active: 0 };
    for (var i = 0; i < rows.length; i++) {
        var ch = JSON.parse(String(rows[i]['v']));
        if (ch.status === 'open' || ch.status === 'live') {
            try {
                ch = chApply(nk, logger, ch, String(rows[i]['version']));
            }
            catch (e) { }
        }
        var o = chOutcome(ch, userId);
        if (o.result === 'won' || o.result === 'lost') {
            sum.played++;
            if (o.result === 'won')
                sum.won++;
            else
                sum.lost++;
            sum.staked += ch.stake;
            sum.net += o.net;
        }
        if (o.result === 'active')
            sum.active++;
        if (items.length < 100) {
            var iMade = ch.creatorId === userId;
            items.push({
                id: ch.id,
                game: ch.game,
                mode: ch.mode || '',
                stake: ch.stake,
                prize: rxPrize(ch.stake, 2),
                status: ch.status,
                result: o.result,
                net: o.net,
                rival: iMade ? ch.opponentName || ch.inviteName || '' : ch.creatorName,
                at: ch.resolvedAt || ch.acceptedAt || ch.createdAt,
            });
        }
    }
    return JSON.stringify({ items: items, summary: sum });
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
// A player's name: 3 to 20 letters, Arabic (and Kurdish) or English, digits, _ and . A space becomes _,
// which the app shows as a space again. Marks that cannot be seen or only stretch a word are dropped,
// so two names never look the same and differ.
function acName(raw) {
    var name = String(raw || '')
        .replace(/[\u0610-\u061A\u0640\u064B-\u065F\u0670\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
        .replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x660); })
        .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x6f0); })
        .replace(/^\s+|\s+$/g, '')
        .replace(/\s+/g, '_');
    if (!/^[A-Za-z0-9_.\u0621-\u063A\u0641-\u064A\u067E\u0686\u0695\u0698\u06A4\u06A9\u06AF\u06B5\u06C6\u06CC\u06CE\u06D5]{3,20}$/.test(name))
        throw rxError(ERR.INVALID, 'bad_username');
    // nobody passes for the platform
    var plain = name.toLowerCase().replace(/[_.]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
    if (/rivalx|^admin|^support$|^الاداره|^اداره|^الدعم|^دعم|^لاعبالمنصه|^المنصه/.test(plain))
        throw rxError(ERR.INVALID, 'bad_username');
    return name;
}
// Taken also when only the letters people mix up differ: أحمد and احمد are one name.
function acNameFree(nk, name, but) {
    var same = "translate(lower(username), 'أإآىةکی', 'ااايهكي')";
    if (nk.sqlQuery('SELECT 1 FROM users WHERE ' + same + ' = ' + same.replace('username', '$1') + ' AND id::text <> $2 LIMIT 1', [name, but]).length)
        throw rxError(ERR.ALREADY_EXISTS, 'username taken');
}
function rpcProfileUpdate(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    if (rxIsGuest(nk, userId))
        throw rxError(ERR.PERMISSION, 'verify your email first');
    var req = rxParse(payload);
    var out = {};
    if (req.username !== undefined) {
        var name = acName(req.username);
        acNameFree(nk, name, userId);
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
// Nakama's own doors. Every account and every dinar goes through our own calls; the ready-made
// ones the app never uses stay shut, because each was a way around a rule:
//   - link:     a player could take a staff id or put any e-mail on the account without a code,
//   - update:   any name or picture, past the rules of profile_update,
//   - delete:   an account with money in it could vanish, and the bank no longer added up,
//   - matches:  the ready-made list shows matches to people who have no business in them,
//   - other sign-ins (Apple, Facebook, Steam...) never prove an e-mail.
function drShut(ctx, logger, nk, data) {
    throw rxError(ERR.PERMISSION, 'not available');
}
// An account may be removed only when nobody's money hangs on it.
function drBeforeDelete(ctx, logger, nk) {
    var userId = rxRequireUser(ctx);
    if (stIsStaff(nk, userId) || botIsBot(nk, userId))
        throw rxError(ERR.PERMISSION, 'not available');
    if (rxBalance(nk, userId) > 0)
        throw rxError(ERR.FAILED_PRECONDITION, 'withdraw your balance first');
    if (chFind(nk, "value->>'status' IN ('open', 'live', 'disputed') AND (value->>'creatorId' = $1 OR value->>'opponentId' = $1)", [userId], 1).length)
        throw rxError(ERR.FAILED_PRECONDITION, 'finish your matches first');
    var held = nk.storageRead([{ collection: WD_COLLECTION + '_open', key: 'open', userId: userId }]);
    if (held.length && held[0].value['id'])
        throw rxError(ERR.FAILED_PRECONDITION, 'a withdrawal is waiting');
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
// A password reset code opens somebody's account, so it only ever goes to their mailbox. The
// automatic tests read it from the reply; that needs its own switch, never set on the real server.
function axTestCodes(ctx) {
    return axDev(ctx) && ctx.env['RIVALX_TEST_CODES'] === '1';
}
function axStrongPassword(p) {
    return p.length >= 8 && p.length <= 64 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /[0-9]/.test(p) && /[^A-Za-z0-9]/.test(p) && !/\s/.test(p);
}
function axEmailOk(e) {
    return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e) && e.length <= 120;
}
function axVerifyCaptcha(ctx, nk, logger, token) {
    var secret = (ctx.env && ctx.env['TURNSTILE_SECRET']) || '';
    // without the robot check the code sent to the mailbox is what keeps robots out
    if (!secret)
        return axDev(ctx) || !!ctx.env['RESEND_API_KEY'];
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
    if (!(purpose === 'reset' ? axTestCodes(ctx) : axDev(ctx)) && prev.length > 0 && Date.now() - prev[0].value['sentAt'] < AX_RESEND_GAP_MS) {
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
    if (purpose === 'reset' ? axTestCodes(ctx) : axDev(ctx))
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
        var rows = nk.sqlQuery('SELECT email FROM users WHERE username = $1 AND email IS NOT NULL', [id.replace(/\s+/g, '_')]);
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
        // Without an email service nobody can be sent a code: the same answer for every address.
        if (!axTestCodes(ctx) && !ctx.env['RESEND_API_KEY'])
            throw rxError(ERR.INTERNAL, 'could not send the email, try again later');
        var uid = axUserIdByEmail(nk, id);
        var dev = '';
        if (uid) {
            try {
                dev = axIssueCode(ctx, nk, logger, uid, id, 'reset');
            }
            catch (e) {
                logger.warn('reset code for %s: %s', uid, String(e.message || e));
            }
        }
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
        var name = acName(data.username);
        acNameFree(nk, name, '');
        data.username = name;
        if (!axStrongPassword(String(acc.password || '')))
            throw rxError(ERR.INVALID, 'weak_password');
        if (axUserIdByEmail(nk, id))
            throw rxError(ERR.ALREADY_EXISTS, 'email_taken');
        if (!axDev(ctx)) {
            // no e-mail service, no code: such an account could never be opened, so it is not made
            if (!ctx.env['RESEND_API_KEY'])
                throw rxError(ERR.FAILED_PRECONDITION, 'التسجيل الآن بحساب Google فقط: ارجع واضغط زر Google');
            var ip = 'ax_ip_' + String(ctx.clientIp || '?');
            var made = Number(nk.localcacheGet(ip, 0)) || 0;
            if (made >= 5)
                throw rxError(ERR.FAILED_PRECONDITION, 'حسابات كثيرة من نفس المكان، حاول بعد ساعة');
            nk.localcachePut(ip, made + 1, 3600);
        }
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
    if (!axDev(ctx))
        a.value['proof'] = 'code'; // the code really went through the mailbox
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
        if (acc.value['emailVerified'] !== true || acc.value['proof'] !== 'google') {
            acc.value['emailVerified'] = true;
            acc.value['proof'] = 'google';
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
    var q = String(query || '').replace(/^\s+|\s+$/g, '').replace(/([^\d\s-])\s+/g, '$1_');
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
            ref: String(items[i].metadata['ref'] || ''),
            end: '',
        });
    }
    // what became of each entry: a lost match leaves only its "held" line in the ledger, which looks
    // like money that never came back
    var reads = [];
    for (var r = 0; r < out.length; r++)
        if (out[r].reason === 'escrow' && out[r].ref.indexOf('ch:') === 0)
            reads.push({ collection: CH_COLLECTION, key: out[r].ref.substr(3), userId: RX.SYSTEM_USER });
    var got = reads.length ? nk.storageRead(reads) : [];
    var end = {};
    for (var g = 0; g < got.length; g++) {
        var ch = got[g].value;
        end['ch:' + ch.id] = ch.status === 'resolved' ? (ch.winnerId === userId ? 'won' : 'lost') : ch.status;
    }
    for (var x = 0; x < out.length; x++)
        if (out[x].reason === 'escrow')
            out[x].end = end[out[x].ref] || '';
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
    if (amount < 0)
        trTellTaken(nk, target.userId, -amount, note);
    if (amount > 0) {
        try {
            rxNotify(nk, target.userId, 'coins', { amount: amount, kind: kind, note: note }, RX.NOTIFY_COINS_RECEIVED, null, true);
        }
        catch (e) { }
    }
    logger.info('treasury %s %s %d -> %s (%s) req=%s', by, kind, amount, target.userId, note, requestId);
    return JSON.stringify({ duplicate: false, entry: entry });
}
// Money taken from an account is never taken quietly: the player is told how much and why.
function trTellTaken(nk, userId, amount, note) {
    try {
        rxNotify(nk, userId, 'taken', { amount: amount, note: note }, 103, null, true);
    }
    catch (e) { }
}
// Takes dinars from a player's free balance, by a treasurer with a written reason:
//   to 'bank' = back to the budget (the reserve), where they can be sent again
//   to 'mint' = out of the currency altogether (the owner only): the supply goes down with them
// What is held in matches or in a waiting withdrawal is not in the balance and is not touched.
function rpcTreasuryTake(ctx, logger, nk, payload) {
    var by = trRequireTreasurer(ctx, nk);
    var req = rxParse(payload);
    var to = String(req.to || '');
    if (to !== 'bank' && to !== 'mint')
        throw rxError(ERR.INVALID, 'to must be bank or mint');
    if (to === 'mint')
        rxRequireRole(ctx, nk, 'owner');
    var amount = Number(req.amount);
    if (!(amount > 0) || amount !== Math.floor(amount))
        throw rxError(ERR.INVALID, 'amount must be a whole number');
    var note = String(req.note || '').replace(/[\u0000-\u001f<>]/g, '').substr(0, 200);
    if (note.replace(/\s/g, '').length < 3)
        throw rxError(ERR.INVALID, 'a note explaining the reason is required');
    var target = trFindUser(nk, String(req.userId || ''));
    if (target.userId === RX.SYSTEM_USER)
        throw rxError(ERR.INVALID, 'not a player');
    var requestId = String(req.requestId || '');
    var prev = adClaim(nk, requestId, by);
    if (prev)
        return JSON.stringify({ duplicate: true, entry: prev });
    var kind = to === 'bank' ? 'take_bank' : 'take_mint';
    // the reason 'correction' is the one every version of the app can name in the wallet
    var meta = { reason: 'correction', to: to, by: by, byName: ctx.username || '', note: note, requestId: requestId };
    try {
        if (to === 'bank')
            bankMove(nk, [{ from: target.userId, to: BANK_RESERVE, amount: amount }], meta, { returnedTotal: amount });
        else
            bankMove(nk, [{ from: target.userId, to: BANK_RESERVE, amount: amount }], meta, { reserve: -amount, supply: -amount, burnedTotal: amount });
    }
    catch (e) {
        adFree(nk, requestId);
        throw rxError(ERR.FAILED_PRECONDITION, 'the account does not have that many coins');
    }
    var left = rxBalance(nk, target.userId);
    var entry = { kind: kind, amount: -amount, userId: target.userId, username: target.username, note: note, requestId: requestId, balanceAfter: left };
    adAudit(nk, ctx, kind, entry);
    adDone(nk, requestId, by, entry);
    try {
        // money that is gone does not have to be played any more
        ptChange(nk, target.userId, function (c) {
            var most = Math.ceil(left * PT_FACTOR);
            return c.need > most ? { need: most, total: c.total } : null;
        });
    }
    catch (e) { }
    trTellTaken(nk, target.userId, amount, note);
    logger.info('treasury %s took %d from %s to %s (%s)', by, amount, target.userId, to, note);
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
// Who is in the users table: a person who signed up (with email or Google), a visitor who only
// opened the app, or an account our own checks made.
var AD_KIND = {
    real: "email IS NOT NULL AND email <> '' AND email NOT LIKE '%@rivalx.test'",
    guest: "(email IS NULL OR email = '') AND username LIKE 'guest\\_%'",
    test: "email LIKE '%@rivalx.test'",
    all: 'TRUE',
};
function rpcAdminOverview(ctx, logger, nk, payload) {
    adStaff(ctx, nk);
    var bank = bankStatus(nk);
    var users = nk.sqlQuery("SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE create_time > now() - interval '1 day') AS today, COUNT(*) FILTER (WHERE disable_time > '1970-01-02') AS banned FROM users WHERE id <> $1 AND (custom_id IS NULL OR custom_id NOT LIKE 'staff:%') AND " + AD_KIND['real'], [RX.SYSTEM_USER])[0];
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
// Takes coins nobody holds out of the currency: the budget and the supply go down together. Players'
// money is never touched here; to take that, treasury_take names one player and tells him why.
function rpcBankBurn(ctx, logger, nk, payload) {
    var by = rxRequireRole(ctx, nk, 'owner');
    var req = rxParse(payload);
    var amount = Number(req.amount);
    if (!(amount > 0) || amount !== Math.floor(amount))
        throw rxError(ERR.INVALID, 'amount must be a whole number');
    var note = String(req.note || '').replace(/[\u0000-\u001f<>]/g, '').substr(0, 200);
    if (note.replace(/\s/g, '').length < 3)
        throw rxError(ERR.INVALID, 'a note explaining the reason is required');
    if (bankStatus(nk).reserve < amount)
        throw rxError(ERR.FAILED_PRECONDITION, 'the budget does not have that many coins');
    var requestId = String(req.requestId || '');
    var prev = adClaim(nk, requestId, by);
    if (prev)
        return JSON.stringify({ duplicate: true, bank: prev });
    try {
        bankMove(nk, [], { reason: 'burn', by: by, note: note, requestId: requestId }, { supply: -amount, reserve: -amount, burnedTotal: amount });
    }
    catch (e) {
        adFree(nk, requestId);
        throw e;
    }
    var bank = bankStatus(nk);
    adAudit(nk, ctx, 'burn', { amount: -amount, note: note, requestId: requestId, balanceAfter: bank.reserve });
    adDone(nk, requestId, by, bank);
    logger.info('burn %d by %s (%s)', amount, by, note);
    return JSON.stringify({ duplicate: false, bank: bank });
}
// Who holds the coins that are out: everybody with a balance, the largest first.
function rpcBankHolders(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'treasurer');
    var bots = botList(nk), isBot = {};
    for (var b = 0; b < bots.length; b++)
        isBot[bots[b].id] = true;
    var coins = "COALESCE((wallet::jsonb->>'" + RX.CURRENCY + "')::bigint,0)";
    var rows = nk.sqlQuery('SELECT id, username, custom_id, ' + coins + ' AS coins FROM users WHERE id <> $1 AND ' + coins + ' > 0 ORDER BY coins DESC, id', [RX.SYSTEM_USER]);
    var sums = { player: 0, bot: 0, staff: 0 };
    var out = [];
    for (var i = 0; i < rows.length; i++) {
        var id = String(rows[i]['id']), n = Number(rows[i]['coins']) || 0;
        var kind = isBot[id] ? 'bot' : String(rows[i]['custom_id'] || '').indexOf('staff:') === 0 ? 'staff' : 'player';
        sums[kind] += n;
        if (out.length < 100)
            out.push({ userId: id, username: rows[i]['username'], coins: n, kind: kind });
    }
    return JSON.stringify({ sums: sums, count: rows.length, holders: out });
}
function rpcBankStatus(ctx, logger, nk, payload) {
    adStaff(ctx, nk);
    return JSON.stringify(bankStatus(nk));
}
function rpcAdminUserSearch(ctx, logger, nk, payload) {
    var me = adStaff(ctx, nk);
    var req = rxParse(payload);
    var q = String(req.query || '').replace(/^\s+|\s+$/g, '');
    // a search looks everywhere; the plain list shows the people who have an account
    var kind = String(req.kind || (q ? 'all' : 'real'));
    if (rxIndexOf(['real', 'guest', 'test', 'all'], kind) === -1)
        throw rxError(ERR.INVALID, 'no such filter');
    var like = '%' + q.replace(/[%_\\]/g, '\\$&') + '%'; // match _ and % literally
    var rows = nk.sqlQuery("SELECT id, username, email, COALESCE((wallet::jsonb->>'" + RX.CURRENCY + "')::bigint,0) AS coins, disable_time > '1970-01-02' AS banned, create_time " +
        'FROM users WHERE id <> $1 AND (custom_id IS NULL OR custom_id NOT LIKE \'staff:%\') AND ' + AD_KIND[kind] + ' AND ($2 = \'\' OR username ILIKE $3 OR email ILIKE $3 OR id::text = $2) ORDER BY create_time DESC LIMIT 60', [RX.SYSTEM_USER, q, like]);
    var out = [];
    var showEmail = rxIndexOf(me.roles, 'distributor') === -1 || me.roles.length > 1;
    for (var i = 0; i < rows.length; i++) {
        out.push({
            userId: String(rows[i]['id']),
            username: rows[i]['username'],
            email: showEmail ? rows[i]['email'] : '',
            coins: Number(rows[i]['coins']),
            banned: rows[i]['banned'] === true,
            verified: !!rows[i]['email'] && axIsVerified(nk, String(rows[i]['id'])),
            createdAt: rows[i]['create_time'],
        });
    }
    var n = nk.sqlQuery('SELECT COUNT(*) FILTER (WHERE ' + AD_KIND['real'] + ') AS a, COUNT(*) FILTER (WHERE ' + AD_KIND['guest'] + ') AS b, COUNT(*) FILTER (WHERE ' + AD_KIND['test'] + ") AS c FROM users WHERE id <> $1 AND (custom_id IS NULL OR custom_id NOT LIKE 'staff:%')", [RX.SYSTEM_USER])[0];
    return JSON.stringify({ users: out, counts: { real: Number(n['a']), guest: Number(n['b']), test: Number(n['c']) } });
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
    var objs = chFind(nk, "value->>'creatorId' = $1 OR value->>'opponentId' = $1", [user.userId], 100);
    for (var i = 0; i < objs.length; i++) {
        var ch = objs[i].ch;
        if (ch.creatorId === user.userId || ch.opponentId === user.userId)
            mine.push(chView(ch, me.userId, true));
    }
    var banned = nk.sqlQuery("SELECT disable_time > '1970-01-02' AS b FROM users WHERE id = $1", [user.userId]);
    var held = 0; // this player's own entries that are in play or waiting right now
    var holding = chFind(nk, "value->>'status' IN ('open', 'live', 'disputed') AND (value->>'creatorId' = $1 OR value->>'opponentId' = $1)", [user.userId], 50);
    for (var h = 0; h < holding.length; h++)
        held += Number(holding[h].ch.stake) || 0;
    return JSON.stringify({
        held: held,
        userId: user.userId,
        username: user.username,
        email: acc.email,
        emailVerified: priv['emailVerified'] === true,
        emailProof: String(priv['proof'] || ''), // '' = made while the server gave its codes away: never proven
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
    try {
        // news of the arena, unless this player turned it off
        var wants = nk.storageRead([{ collection: PUSH_COLLECTION, key: 'arena', userId: userId }]);
        pushJoin(nk, [token], 'arena', !wants.length || wants[0].value['on'] !== false);
    }
    catch (e) {
        logger.warn('push topic: %s', String(e.message || e));
    }
    return JSON.stringify({ ok: true, push: !!nk.localcacheGet('rx_fcm_sa', '') });
}
// Puts phones on a topic, or takes them off it.
function pushJoin(nk, tokens, topic, on) {
    var saRaw = String(nk.localcacheGet('rx_fcm_sa', '') || '');
    if (!saRaw || !tokens.length)
        return;
    var res = nk.httpRequest('https://iid.googleapis.com/iid/v1:' + (on ? 'batchAdd' : 'batchRemove'), 'post', { 'Content-Type': 'application/json', Authorization: 'Bearer ' + pushAccessToken(nk, JSON.parse(saRaw)), access_token_auth: 'true' }, JSON.stringify({ to: '/topics/' + topic, registration_tokens: tokens }), 5000);
    if (res.code !== 200)
        throw new Error('topic ' + res.code + ' ' + res.body);
}
// One message to every phone on a topic.
function pushTopic(nk, topic, title, body, data) {
    var saRaw = String(nk.localcacheGet('rx_fcm_sa', '') || '');
    if (!saRaw)
        return;
    var sa = JSON.parse(saRaw);
    var res = nk.httpRequest('https://fcm.googleapis.com/v1/projects/' + sa.project + '/messages:send', 'post', { 'Content-Type': 'application/json', Authorization: 'Bearer ' + pushAccessToken(nk, sa) }, JSON.stringify({ message: { topic: topic, notification: { title: title, body: body }, data: data, android: { priority: 'high', ttl: '900s', notification: { channel_id: 'rivalx', sound: 'default', tag: 'arena' } }, webpush: { headers: { TTL: '900', Urgency: 'high' } } } }), 5000);
    if (res.code !== 200)
        throw new Error('topic message ' + res.code + ' ' + res.body);
}
// Arabic text of the phone notification for each kind of in-app notification.
function pushText(subject, content) {
    var amount = content.amount ? rxNum(content.amount) + ' د.ع' : '';
    if ((subject === 'slip' || subject === 'prize') && content.title)
        return { title: String(content.title), body: String(content.body || '') };
    switch (subject) {
        case 'challenge':
            return { title: 'دعوة لمباراة', body: (content.from || 'لاعب') + ' يدعوك لمباراة' + (content.stake ? ' بـ ' + rxNum(content.stake) + ' د.ع' : ' مجانية') };
        case 'opponent_found':
            return { title: 'لقينا لك خصم!', body: (content.opponent || 'خصمك') + ' جاهز، ادخل للمباراة الآن' };
        case 'call_taken':
            return { title: 'قبلوا تحديك', body: content.from + ' قبل ' + rxNum(content.points) + ' نقطة على ' + content.h };
        case 'coins':
            return { title: 'وصلك رصيد', body: 'وصلك ' + amount + (content.from ? ' من ' + content.from : '') };
        case 'unjoined':
            return { title: 'رجع مبلغ التحدي', body: 'ما دخل خصم، فرجع ' + amount + ' إلى رصيدك' };
        case 'taken':
            return { title: 'سُحب من رصيدك', body: 'سحبت الإدارة ' + amount + (content.note ? '. السبب: ' + content.note : '') };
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
                webpush: { headers: { TTL: '86400', Urgency: 'high' } },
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
var CT_BASE = 'https://totv.online/content/';
var CT_OLD = 'https://haedirasso-star.github.io/rivalx/content/'; // saved content may still name it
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
                'عند نهاية المباراة تنتقل الجائزة إلى الفائز تلقائياً. إذا انقطع اتصالك تتوقف اللعبة وتنتظرك حتى 3 دقائق.',
            ],
            steps_en: [
                'Pick the match type and the entry, then tap "Start challenge". Your entry is locked by the platform at once.',
                'We find an opponent on the same type and entry, and the match starts right away.',
                'Each player gets 7 tiles. Play a tile that matches either end of the line; with no match you draw from the boneyard.',
                'You have 20 seconds a turn. Whoever empties their hand first scores the pips left in the other hand.',
                'When the match ends the prize goes to the winner automatically. If your connection drops the game stops and waits for you, up to 3 minutes.',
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
                'عند نهاية المباراة تنتقل الجائزة إلى الفائز تلقائياً. إذا انقطع اتصالك تتوقف اللعبة وتنتظرك حتى 3 دقائق.',
            ],
            steps_en: [
                'Pick the match type and the entry, then tap "Start challenge". Your entry is locked by the platform at once.',
                'We find an opponent and the match starts right away.',
                'Roll the dice, then tap a checker and its new place, or drag it. You must use as many dice as you can.',
                'You have 30 seconds a turn. The first to bear off all 15 wins; if the loser bore off none it is a mars and counts double.',
                'When the match ends the prize goes to the winner automatically. If your connection drops the game stops and waits for you, up to 3 minutes.',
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
        if (stake !== 0 && stake < ctMinStake(g))
            throw rxError(ERR.INVALID, 'min_stake:' + ctMinStake(g));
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
        for (var fx = 0; fx < games.length; fx++)
            ctFixStakes(games[fx]);
        v.games = games;
        return { value: v, version: objs[0].version };
    }
    return { value: CONTENT_DEFAULT, version: '*' };
}
// The lowest entry of a game in dinars: its own min_stake (set in the dashboard), or the house rule.
function ctMinStake(g) {
    var m = Math.floor(Number(g.min_stake));
    if (m >= 1)
        return m;
    return g.id === 'discs3' ? RX.GAME_MIN_DICE : RX.GAME_MIN;
}
// Writes the lowest entry on the game and drops quick amounts under it.
function ctFixStakes(g) {
    var min = ctMinStake(g);
    g.min_stake = min;
    if (g.fixedStakes)
        return;
    var keep = [];
    var list = g.stakes || [];
    for (var i = 0; i < list.length; i++)
        if (Number(list[i]) >= min)
            keep.push(Number(list[i]));
    g.stakes = keep.length >= 3 ? keep : [min, min * 2, min * 5, min * 10, min * 20];
}
for (var ctI = 0; ctI < CONTENT_DEFAULT.games.length; ctI++)
    ctFixStakes(CONTENT_DEFAULT.games[ctI]);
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
        if (g.min_stake !== undefined && g.min_stake !== '' && !(Number(g.min_stake) >= 1 && Number(g.min_stake) <= RX.STAKE_MAX))
            throw rxError(ERR.INVALID, 'game ' + g.id + ': the lowest entry must be 1 or more');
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
    var out = JSON.stringify({ content: c.value, version: c.version }).split(CT_OLD).join(CT_BASE);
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
// The channel's own video: what the TOTV channel plays in the app while nothing is on air.
// The dashboard uploads it in small base64 parts (or gives an https link); the app fetches the
// parts once, keeps the file on the phone and plays it from there.
var CV_COLLECTION = 'channel_video';
var CV_PART_MAX = 246000; // base64 characters in one part (180 KB of video), under the default request limit
var CV_PARTS_MAX = 171; // 30 MB
function cvRead(nk, key) {
    var r = nk.storageRead([{ collection: CV_COLLECTION, key: key, userId: RX.SYSTEM_USER }]);
    return r.length ? r[0].value : null;
}
function cvWrite(nk, key, value) {
    nk.storageWrite([{ collection: CV_COLLECTION, key: key, userId: RX.SYSTEM_USER, value: value, permissionRead: 0, permissionWrite: 0 }]);
}
function cvMeta(nk) {
    return cvRead(nk, 'meta') || { on: false, title: '', id: '', parts: 0, size: 0, url: '' };
}
function cvDrop(nk, id, parts) {
    for (var i = 0; i < parts; i++) {
        try {
            nk.storageDelete([{ collection: CV_COLLECTION, key: id + '_' + i, userId: RX.SYSTEM_USER }]);
        }
        catch (e) {
            // already gone
        }
    }
}
function rpcChannelGet(ctx, logger, nk, payload) {
    rxRequireUser(ctx);
    return JSON.stringify(cvMeta(nk));
}
// One part of the video that is switched on.
function rpcChannelPart(ctx, logger, nk, payload) {
    rxRequireUser(ctx);
    var req = rxParse(payload);
    var m = cvMeta(nk);
    var n = Number(req.n);
    if (!m.on || !m.id || m.id !== String(req.id || '') || !(n >= 0 && n < m.parts) || n !== Math.floor(n))
        throw rxError(ERR.NOT_FOUND, 'no such part');
    var p = cvRead(nk, m.id + '_' + n);
    if (!p)
        throw rxError(ERR.NOT_FOUND, 'no such part');
    return JSON.stringify({ d: p.d });
}
// Parts come one after the other; a new upload replaces one that was left unfinished.
function rpcChannelPut(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'content');
    var req = rxParse(payload);
    var id = String(req.id || ''), n = Number(req.n), d = String(req.d || '');
    if (!/^[a-z0-9]{8,24}$/.test(id))
        throw rxError(ERR.INVALID, 'bad upload id');
    if (!(n >= 0 && n < CV_PARTS_MAX) || n !== Math.floor(n))
        throw rxError(ERR.INVALID, 'video too large');
    if (!d || d.length > CV_PART_MAX || !/^[A-Za-z0-9+\/]+=*$/.test(d))
        throw rxError(ERR.INVALID, 'bad video part');
    var up = cvRead(nk, 'upload');
    if (cvMeta(nk).id === id)
        throw rxError(ERR.INVALID, 'bad upload id');
    if (n === 0) {
        // an mp4/mov file has "ftyp" at byte 4, which reads like this in base64
        if (!/^.{6}Z0eX[A-D]/.test(d))
            throw rxError(ERR.INVALID, 'send an MP4 video');
        if (up && up.id !== id)
            cvDrop(nk, up.id, up.got);
        up = { id: id, got: 0 };
    }
    if (!up || up.id !== id || n > up.got)
        throw rxError(ERR.FAILED_PRECONDITION, 'parts must come in order');
    cvWrite(nk, id + '_' + n, { d: d });
    cvWrite(nk, 'upload', { id: id, got: Math.max(up.got, n + 1) });
    return JSON.stringify({ ok: true });
}
// Title, on/off, and which video: a finished upload, a link, or none.
function rpcChannelSave(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'content');
    var req = rxParse(payload);
    var cur = cvMeta(nk);
    var title = String(req.title || '').trim();
    if (title.length > 80)
        throw rxError(ERR.INVALID, 'the title is up to 80 letters');
    var url = String(req.url || '').trim();
    if (!ctHttpsOrEmpty(url))
        throw rxError(ERR.INVALID, 'the video must be an https link');
    var id = url ? '' : String(req.id || '');
    var out = { on: req.on === true, title: title, id: id, parts: 0, size: 0, url: url };
    if (id && id === cur.id) {
        out.parts = cur.parts;
        out.size = cur.size;
    }
    else if (id) {
        var up = cvRead(nk, 'upload');
        if (!up || up.id !== id || up.got !== Number(req.parts))
            throw rxError(ERR.FAILED_PRECONDITION, 'the video did not finish uploading');
        out.parts = up.got;
        out.size = Math.max(0, Math.floor(Number(req.size)) || 0);
    }
    if (out.on && !id && !url)
        throw rxError(ERR.INVALID, 'pick a video first');
    cvWrite(nk, 'meta', out);
    if (id && id !== cur.id)
        nk.storageDelete([{ collection: CV_COLLECTION, key: 'upload', userId: RX.SYSTEM_USER }]);
    if (cur.id && cur.id !== id)
        cvDrop(nk, cur.id, cur.parts);
    if (cur.url && cur.url !== url)
        cbDropUrl(ctx, nk, logger, cur.url);
    adAudit(nk, ctx, 'content', { note: 'channel video ' + (out.on ? 'on' : 'off') + (title ? ': ' + title : '') });
    return JSON.stringify(out);
}
// Long channel videos (up to 2 GB). The dashboard sends the file straight from the browser to the
// Cloudflare R2 bucket with addresses this server signs; the "Channel video" workflow then makes
// 1080p, 720p and 480p from it and tells the server, which puts the link into channel_video/meta.
// Runtime variables (secrets, Render > Environment): R2_ACCOUNT_ID, R2_ACCESS_KEY_ID,
// R2_SECRET_ACCESS_KEY, R2_BUCKET, R2_PUBLIC_URL. The workflow proves itself with the same
// R2_SECRET_ACCESS_KEY, which it never sends.
var CB_PART = 16 * 1024 * 1024;
var CB_MAX = 2 * 1024 * 1024 * 1024;
var CB_DIR = 'rivalx/channel/';
var CB_SIZES = ['1080', '720', '480'];
// SHA-256 over bytes: the runtime's own HMAC takes the key as text only, and the signature needs
// each result as the key of the next.
var CB_K = [];
function cbSha(bytes) {
    if (!CB_K.length) {
        var k = [];
        for (var c = 2; k.length < 64; c++) {
            var prime = true;
            for (var d = 2; d * d <= c; d++)
                if (c % d === 0)
                    prime = false;
            if (prime)
                k.push(Math.floor((Math.pow(c, 1 / 3) % 1) * 4294967296) | 0);
        }
        CB_K = k;
    }
    var h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var m = bytes.slice(0), len = bytes.length;
    m.push(128);
    while (m.length % 64 !== 56)
        m.push(0);
    m.push(0, 0, 0, 0, (len * 8) >>> 24, ((len * 8) >>> 16) & 255, ((len * 8) >>> 8) & 255, (len * 8) & 255);
    var w = [];
    function r(x, n) { return (x >>> n) | (x << (32 - n)); }
    for (var at = 0; at < m.length; at += 64) {
        for (var i = 0; i < 64; i++) {
            if (i < 16)
                w[i] = (m[at + i * 4] << 24) | (m[at + i * 4 + 1] << 16) | (m[at + i * 4 + 2] << 8) | m[at + i * 4 + 3];
            else {
                var x = w[i - 15], y = w[i - 2];
                w[i] = (w[i - 16] + (r(x, 7) ^ r(x, 18) ^ (x >>> 3)) + w[i - 7] + (r(y, 17) ^ r(y, 19) ^ (y >>> 10))) | 0;
            }
        }
        var v = h.slice(0);
        for (var j = 0; j < 64; j++) {
            var t1 = (v[7] + (r(v[4], 6) ^ r(v[4], 11) ^ r(v[4], 25)) + ((v[4] & v[5]) ^ (~v[4] & v[6])) + CB_K[j] + w[j]) | 0;
            var t2 = ((r(v[0], 2) ^ r(v[0], 13) ^ r(v[0], 22)) + ((v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]))) | 0;
            v = [(t1 + t2) | 0, v[0], v[1], v[2], (v[3] + t1) | 0, v[4], v[5], v[6]];
        }
        for (var q = 0; q < 8; q++)
            h[q] = (h[q] + v[q]) | 0;
    }
    var out = [];
    for (var o = 0; o < 8; o++)
        out.push((h[o] >>> 24) & 255, (h[o] >>> 16) & 255, (h[o] >>> 8) & 255, h[o] & 255);
    return out;
}
function cbBytes(s) {
    var out = [];
    for (var i = 0; i < s.length; i++)
        out.push(s.charCodeAt(i) & 255);
    return out;
}
function cbHex(b) {
    var s = '';
    for (var i = 0; i < b.length; i++)
        s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
    return s;
}
function cbHmac(key, text) {
    var k = key.length > 64 ? cbSha(key) : key.slice(0), a = [], b = [];
    for (var i = 0; i < 64; i++) {
        a.push((k[i] || 0) ^ 0x36);
        b.push((k[i] || 0) ^ 0x5c);
    }
    return cbSha(b.concat(cbSha(a.concat(cbBytes(text)))));
}
function cbEnc(s) {
    return encodeURIComponent(s).replace(/[!'()*]/g, function (c) { return '%' + c.charCodeAt(0).toString(16).toUpperCase(); });
}
// An address that allows one thing, on one file, until it runs out (AWS signature 4, as R2 wants).
function cbSign(b, method, key, query, seconds, nowMs) {
    var stamp = new Date(nowMs).toISOString().replace(/[-:]|\.\d+/g, ''), day = stamp.substr(0, 8), scope = day + '/auto/s3/aws4_request';
    var q = { 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': b.id + '/' + scope, 'X-Amz-Date': stamp, 'X-Amz-Expires': String(seconds), 'X-Amz-SignedHeaders': 'host' };
    for (var k in query)
        q[k] = query[k];
    var line = Object.keys(q).sort().map(function (n) { return cbEnc(n) + '=' + cbEnc(q[n]); }).join('&');
    var path = '/' + b.bucket + '/' + key;
    var asked = [method, path, line, 'host:' + b.host, '', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
    var text = ['AWS4-HMAC-SHA256', stamp, scope, cbHex(cbSha(cbBytes(asked)))].join('\n');
    var sk = cbHmac(cbHmac(cbHmac(cbHmac(cbBytes('AWS4' + b.secret), day), 'auto'), 's3'), 'aws4_request');
    return b.base + path + '?' + line + '&X-Amz-Signature=' + cbHex(cbHmac(sk, text));
}
function cbBucket(ctx) {
    function get(n) { return String((ctx.env && ctx.env[n]) || '').trim(); }
    var acc = get('R2_ACCOUNT_ID'), base = get('RIVALX_R2_BASE') || 'https://' + acc + '.r2.cloudflarestorage.com';
    var b = { base: base, host: base.replace(/^https?:\/\//, ''), id: get('R2_ACCESS_KEY_ID'), secret: get('R2_SECRET_ACCESS_KEY'), bucket: get('R2_BUCKET'), pub: get('R2_PUBLIC_URL').replace(/\/+$/, '') };
    return acc && b.id && b.secret && /^[a-z0-9.-]+$/.test(b.bucket) && /^https:\/\/[^\s?#]+$/.test(b.pub) ? b : null;
}
function cbNeed(ctx) {
    var b = cbBucket(ctx);
    if (!b)
        throw rxError(ERR.FAILED_PRECONDITION, 'the video storage is not set up');
    return b;
}
function cbAsk(nk, logger, b, method, key, query, body) {
    var res;
    try {
        res = nk.httpRequest(cbSign(b, method.toUpperCase(), key, query, 600, Date.now()), method, {}, body, 30000);
    }
    catch (e) {
        logger.error('channel storage: %s does not answer', method);
        throw rxError(ERR.FAILED_PRECONDITION, 'the video storage refused (no answer)');
    }
    // completing an upload can answer 200 with an error inside
    if (res.code >= 300 || res.body.indexOf('<Error>') >= 0) {
        var why = (/<Code>([A-Za-z]+)<\/Code>/.exec(res.body) || ['', String(res.code)])[1];
        logger.error('channel storage: %s answered %d %s', method, res.code, why);
        throw rxError(ERR.FAILED_PRECONDITION, 'the video storage refused (' + why + ')');
    }
    return res.body;
}
function cbTry(nk, logger, b, key, query) {
    try {
        cbAsk(nk, logger, b, 'delete', key, query, '');
    }
    catch (e) {
        // a file left behind does no harm
    }
}
// The three files behind a link this server made; other links are left alone.
function cbDropUrl(ctx, nk, logger, url) {
    var b = cbBucket(ctx);
    if (!b || !url || url.indexOf(b.pub + '/' + CB_DIR) !== 0)
        return;
    var id = url.substr((b.pub + '/' + CB_DIR).length).split('/')[0];
    if (!/^[a-f0-9]{32}$/.test(id))
        return;
    for (var i = 0; i < CB_SIZES.length; i++)
        cbTry(nk, logger, b, CB_DIR + id + '/' + CB_SIZES[i] + '.mp4', {});
}
function cbSource(id) {
    return CB_DIR + id + '/source';
}
function cbPublic(j) {
    return j ? { st: j.st, title: j.title, size: j.size, at: j.at } : null;
}
// What the dashboard shows: is the storage there, and how far the last long video is.
function rpcChannelBig(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'content');
    return JSON.stringify({ ready: !!cbBucket(ctx), max: CB_MAX, job: cbPublic(cvRead(nk, 'big')) });
}
function rpcChannelBigStart(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'content');
    var b = cbNeed(ctx), req = rxParse(payload), size = Number(req.size), title = String(req.title || '').trim();
    if (!(size > 0) || size !== Math.floor(size) || size > CB_MAX)
        throw rxError(ERR.INVALID, 'the video is over 2 GB');
    if (title.length > 80)
        throw rxError(ERR.INVALID, 'the title is up to 80 letters');
    var id = nk.uuidv4().replace(/-/g, '');
    var got = /<UploadId>([^<]+)<\/UploadId>/.exec(cbAsk(nk, logger, b, 'post', cbSource(id), { uploads: '' }, ''));
    if (!got)
        throw rxError(ERR.FAILED_PRECONDITION, 'the video storage refused (no upload id)');
    var old = cvRead(nk, 'big');
    if (old && old.st === 'up')
        cbTry(nk, logger, b, cbSource(old.id), { uploadId: old.upload });
    else if (old && old.st !== 'done')
        cbTry(nk, logger, b, cbSource(old.id), {});
    var job = { id: id, title: title, size: size, parts: Math.ceil(size / CB_PART), upload: got[1], st: 'up', at: Date.now() };
    cvWrite(nk, 'big', job);
    var urls = [];
    for (var n = 1; n <= job.parts; n++)
        urls.push(cbSign(b, 'PUT', cbSource(id), { partNumber: String(n), uploadId: job.upload }, 86400, Date.now()));
    return JSON.stringify({ id: id, part: CB_PART, urls: urls });
}
// Every part is there: the bucket joins them, and the video waits for the three qualities.
function rpcChannelBigDone(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'content');
    var b = cbNeed(ctx), req = rxParse(payload);
    var job = cvRead(nk, 'big');
    if (!job || job.id !== String(req.id || ''))
        throw rxError(ERR.FAILED_PRECONDITION, 'the video did not finish uploading');
    if (job.st !== 'up')
        return JSON.stringify({ job: cbPublic(job) });
    var list = cbAsk(nk, logger, b, 'get', cbSource(job.id), { uploadId: job.upload }, ''), size = 0, xml = '', n = 0;
    var parts = list.match(/<Part>[\s\S]*?<\/Part>/g) || [];
    for (var i = 0; i < parts.length; i++) {
        var no = /<PartNumber>(\d+)</.exec(parts[i]), tag = /<ETag>([^<]+)</.exec(parts[i]), sz = /<Size>(\d+)</.exec(parts[i]);
        if (!no || !tag || !sz || Number(no[1]) !== i + 1)
            break;
        n++;
        size += Number(sz[1]);
        xml += '<Part><PartNumber>' + no[1] + '</PartNumber><ETag>' + tag[1] + '</ETag></Part>';
    }
    if (n !== job.parts || size !== job.size)
        throw rxError(ERR.FAILED_PRECONDITION, 'the video did not finish uploading');
    cbAsk(nk, logger, b, 'post', cbSource(job.id), { uploadId: job.upload }, '<CompleteMultipartUpload>' + xml + '</CompleteMultipartUpload>');
    job.st = 'wait';
    job.at = Date.now();
    cvWrite(nk, 'big', job);
    adAudit(nk, ctx, 'content', { note: 'long channel video uploaded' + (job.title ? ': ' + job.title : '') });
    return JSON.stringify({ job: cbPublic(job) });
}
// The workflow signs "<what>:<id>:<unix seconds>" with the secret both sides know.
function cbWorker(ctx, nk, req, what) {
    rxRequireUser(ctx);
    var b = cbNeed(ctx), t = Number(req.t);
    if (!(Math.abs(Date.now() / 1000 - t) < 300) || cbHex(cbHmac(cbBytes(b.secret), what + ':' + String(req.id || '') + ':' + t)) !== String(req.sig || ''))
        throw rxError(ERR.PERMISSION, 'the workflow key does not match');
    return b;
}
function rpcChannelJob(ctx, logger, nk, payload) {
    var b = cbWorker(ctx, nk, rxParse(payload), 'job');
    var job = cvRead(nk, 'big');
    // one that was started long ago and never answered is given out again
    if (!job || !(job.st === 'wait' || (job.st === 'work' && Date.now() - job.at > 4 * 3600000)))
        return '{}';
    job.st = 'work';
    job.at = Date.now();
    cvWrite(nk, 'big', job);
    var put = {};
    for (var i = 0; i < CB_SIZES.length; i++)
        put[CB_SIZES[i]] = cbSign(b, 'PUT', CB_DIR + job.id + '/' + CB_SIZES[i] + '.mp4', {}, 6 * 3600, Date.now());
    return JSON.stringify({ id: job.id, get: cbSign(b, 'GET', cbSource(job.id), {}, 6 * 3600, Date.now()), put: put });
}
function rpcChannelJobDone(ctx, logger, nk, payload) {
    var req = rxParse(payload), ok = req.ok === true;
    var b = cbWorker(ctx, nk, req, ok ? 'done' : 'failed');
    var job = cvRead(nk, 'big');
    if (!job || job.id !== req.id || job.st !== 'work')
        return '{}'; // another video was sent meanwhile
    job.st = ok ? 'done' : 'failed';
    job.at = Date.now();
    cvWrite(nk, 'big', job);
    cbTry(nk, logger, b, cbSource(job.id), {});
    if (ok) {
        var cur = cvMeta(nk);
        cvWrite(nk, 'meta', { on: true, title: job.title, id: '', parts: 0, size: 0, url: b.pub + '/' + CB_DIR + job.id + '/1080.mp4' });
        if (cur.id)
            cvDrop(nk, cur.id, cur.parts);
        cbDropUrl(ctx, nk, logger, cur.url);
    }
    return '{}';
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
// Updates of the Android app: every build waits on the site, and reaches the players only once
// the owner sends it from the dashboard. The app asks here when it opens.
var UP = { KEY: 'update', SITES: ['https://totv.online/download/', 'https://cdn.totv.app/rivalx/'] };
function upRead(nk) {
    var r = nk.storageRead([{ collection: 'content', key: UP.KEY, userId: RX.SYSTEM_USER }]);
    return r.length ? { now: r[0].value.now || null, version: r[0].version } : { now: null, version: '*' };
}
// {now: null | {code, name, notes, force, files: {arm64: {file, size}, all: {file, size}}, sites}}
function rpcAppUpdate(ctx, logger, nk, payload) {
    rxRequireUser(ctx);
    var kept = String(nk.localcacheGet('app_update', '') || '');
    if (!kept) {
        var now = upRead(nk).now;
        kept = JSON.stringify({ now: now, sites: UP.SITES });
        nk.localcachePut('app_update', kept, 300);
    }
    return kept;
}
// {} what the players are offered; {send: {code, name, notes, force, files}} offers a build;
// {stop: true} offers nothing any more.
function rpcAdminUpdate(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'owner');
    var q = rxParse(payload || '{}'), cur = upRead(nk), now = cur.now;
    if (q.send || q.stop === true) {
        now = null;
        if (q.send) {
            var s = q.send, code = Number(s.code), files = {};
            if (!(code > 0) || code !== Math.floor(code) || code > 100000000)
                throw rxError(ERR.INVALID, 'which build?');
            if (cur.now && code < Number(cur.now.code))
                throw rxError(ERR.INVALID, 'an older build cannot replace a newer one');
            ['arm64', 'all'].forEach(function (k) {
                var f = (s.files || {})[k] || {}, size = Number(f.size);
                // a name only, from the two sites of the app: nothing sent here can point anywhere else
                if (!/^RivalX[A-Za-z0-9_.-]{0,40}\.apk$/.test(String(f.file)) || !(size > 1000000) || size > 300000000 || size !== Math.floor(size))
                    throw rxError(ERR.INVALID, 'the files of this build are not right');
                files[k] = { file: String(f.file), size: size };
            });
            now = { code: code, name: String(s.name || '').substr(0, 20), notes: String(s.notes || '').trim().substr(0, 600), force: s.force === true, files: files, at: Date.now() };
        }
        try {
            nk.storageWrite([{ collection: 'content', key: UP.KEY, userId: RX.SYSTEM_USER, value: { now: now }, version: cur.version, permissionRead: 0, permissionWrite: 0 }]);
        }
        catch (e) {
            throw rxError(ERR.ABORTED, 'try again');
        }
        nk.localcacheDelete('app_update');
        adAudit(nk, ctx, 'content', { note: now ? 'app update ' + now.name + ' (' + now.code + ')' + (now.force ? ' required' : '') : 'app update stopped' });
    }
    return JSON.stringify({ now: now });
}
// Horse calls between players, in the arena: one player says a horse will (or will not) win or
// arrive in the first two or three, or that a combined bet will come in, at a price; the others take the opposite side, all of it or a part.
// Free points only, the same as the predictions: never bought, sent or turned into dinars, and
// no wallet is touched here. The house takes no side: what nobody took goes back to its owner.
var CL = { LIST: 'race_calls', SLIPS: 'call_slips', MAX_OPEN: 10, MAX_TAKES: 40, FEE: 0.1, LOW: 1.1, HIGH: 100, NOTE: 130, HIDDEN: 'call_hidden' };
// The market of the race a call is about, as rcJudge knows it.
function clMarket(kind) {
    return kind === 'win' ? 'race_win' : kind === 'top2' ? 'race_place2' : kind === 'top3' ? 'race_place3' : kind;
}
function clPick(c) {
    return c.pick || String(c.n);
}
// Reads what a new call is about; null when the race has no such choice.
function clChoice(race, kind, q) {
    var tops = { win: 2, top2: 4, top3: 5 }; // runners each needs
    if (kind in tops) {
        var one = rcRunner(race, Number(q.horse));
        return one && !one.out && rcRunning(race) >= tops[kind] ? { n: one.n, h: one.h, j: one.j, pick: '' } : null;
    }
    var m = RC_MARKETS.hasOwnProperty(kind) ? RC_MARKETS[kind] : null;
    var pick = m && m.k !== 1 ? rcPick(race, kind, q.pick) : '';
    if (!m || !pick)
        return null;
    var names = m.k ? pick.split('-').map(function (x) { return rcRunner(race, Number(x)).h; }) : [];
    return { n: m.k ? Number(pick.split('-')[0]) : 0, h: names.join(kind === 'race_duel' ? ' > ' : ', '), j: '', pick: pick };
}
// Every horse of the call still runs.
function clRuns(race, c) {
    var pick = clPick(c);
    if (pick === 'odd' || pick === 'even')
        return true;
    return pick.split('-').every(function (x) { var r = rcRunner(race, Number(x)); return !!r && !r.out; });
}
function clNo(nk) {
    return String(Date.now()).slice(-10) + String(rxRandomInt(nk, 0, 9));
}
function clFee(profit) {
    return Math.floor(profit * CL.FEE + 1e-6);
}
function clRead(nk, id) {
    if (!/^[a-z0-9-]{8,40}$/.test(id))
        return null;
    var r = nk.storageRead([{ collection: CL.LIST, key: id, userId: RX.SYSTEM_USER }]);
    return r.length ? { call: r[0].value, version: r[0].version } : null;
}
function clAll(nk) {
    var out = [], cursor = undefined;
    for (var page = 0; page < 6; page++) {
        var r = nk.storageList(RX.SYSTEM_USER, CL.LIST, 100, cursor);
        var objs = r.objects || [];
        for (var i = 0; i < objs.length; i++)
            out.push(objs[i].value);
        cursor = r.cursor;
        if (!cursor)
            break;
    }
    return out;
}
// The receipts that follow from a call as it stands. verdict: '' while the race is not judged.
function clSlips(c, verdict, race) {
    var out = [], arr = rcArrival(race);
    var order = arr.slice(0, 3).map(function (x) { return x.n; }).join(' · ');
    var make = function (id, no, u, mine, asked, points, pays, rivals, at) {
        var yes = mine ? c.yes : !c.yes;
        var right = verdict === '' || verdict === 'back' ? null : (verdict === 'won') === yes;
        var closed = c.st === 'done';
        var status = points === 0 ? (closed ? 'back' : 'wait') : verdict === '' ? 'open' : right === null ? 'back' : right ? 'won' : 'lost';
        var got = status === 'won' ? pays : status === 'back' ? points : 0;
        out.push({ u: u, slip: { id: id, no: no, call: c.id, mine: mine, rname: c.rname, rno: c.rno || 0, track: c.track, ts: c.ts, n: c.n, h: c.h, j: c.j, kind: c.kind, pick: c.pick || '', yes: yes, price: c.price, asked: asked, points: points, pays: pays, got: got, rivals: rivals, status: status, score: order, arr: arr, at: at } });
    };
    var held = 0, back = 0, names = [];
    for (var i = 0; i < c.takes.length; i++) {
        var t = c.takes[i];
        held += t.held;
        back += t.held + t.put - clFee(t.put);
        if (names.indexOf(t.name) < 0)
            names.push(t.name);
        make(t.id, c.no + '-' + (i + 1), t.u, false, t.put, t.put, t.put + t.held - clFee(t.held), [c.name], t.at);
        out[out.length - 1].slip.price = Math.round((1 + t.held / t.put) * 100) / 100;
    }
    make(c.id, c.no, c.by, true, c.pts, held, back, names, c.at);
    return out;
}
// Changes one call: the call, everybody's points and their receipts in one write, or nothing.
// Another player may get there first, then it is read and tried again.
function clChange(nk, id, change) {
    for (var turn = 0; turn < 6; turn++) {
        var got = clRead(nk, id);
        if (!got)
            throw rxError(ERR.NOT_FOUND, 'call not found');
        var c = got.call;
        var r = change(c);
        if (!r)
            return c;
        if (clCommit(nk, c, got.version, r.add, r.verdict, r.race))
            return c;
    }
    throw rxError(ERR.ABORTED, 'try again');
}
function clCommit(nk, c, version, add, verdict, race) {
    var writes = [{ collection: CL.LIST, key: c.id, userId: RX.SYSTEM_USER, value: c, version: version, permissionRead: 0, permissionWrite: 0 }];
    for (var u in add) {
        if (!add[u])
            continue;
        var p = prPoints(nk, u);
        if (p.points + add[u] < 0)
            throw rxError(ERR.FAILED_PRECONDITION, 'not enough points');
        writes.push(prPointsWrite(u, p.points + add[u], p.day, p.version));
    }
    var slips = clSlips(c, verdict, race);
    for (var i = 0; i < slips.length; i++)
        writes.push({ collection: CL.SLIPS, key: slips[i].slip.id, userId: slips[i].u, value: slips[i].slip, permissionRead: 1, permissionWrite: 0 });
    try {
        nk.storageWrite(writes);
        return true;
    }
    catch (e) {
        return false;
    }
}
// Closes what has to be closed: what nobody took goes back when the race starts, and the
// result pays the right side. Returns the calls that are still open.
function clSweep(nk, logger) {
    var all = clAll(nk), now = Date.now(), open = [];
    var races = {};
    for (var i = 0; i < all.length; i++) {
        var c = all[i];
        if (c.st === 'done') {
            if (c.ts * 1000 < now - 4 * 86400000) {
                try {
                    nk.storageDelete([{ collection: CL.LIST, key: c.id, userId: RX.SYSTEM_USER }]);
                }
                catch (e) { }
            }
            continue;
        }
        if (!(c.race in races)) {
            var found = rcRead(nk, c.race);
            races[c.race] = found ? found.race : null;
        }
        var race = races[c.race];
        // the staff may have moved the start
        var ts = race ? race.ts : c.ts;
        var verdict = rcJudge(race, clMarket(c.kind), clPick(c), ts);
        var begun = ts * 1000 <= now || (race !== null && race.st !== 'open');
        if (!verdict && !(begun && c.left > 0) && ts === c.ts) {
            open.push(c);
            continue;
        }
        var judged = false;
        try {
            c = clChange(nk, c.id, function (x) {
                judged = false;
                if (x.st === 'done')
                    return null;
                x.ts = ts;
                var add = {};
                if (verdict || begun) {
                    if (x.left > 0)
                        add[x.by] = x.left;
                    x.left = 0;
                    x.cover = 0;
                }
                if (verdict || (begun && !x.takes.length))
                    x.st = 'done';
                if (verdict)
                    for (var k = 0; k < x.takes.length; k++) {
                        var t = x.takes[k];
                        var up = function (u, v) { add[u] = (add[u] || 0) + v; };
                        if (verdict === 'back') {
                            up(x.by, t.held);
                            up(t.u, t.put);
                        }
                        else if ((verdict === 'won') === x.yes)
                            up(x.by, t.held + t.put - clFee(t.put));
                        else
                            up(t.u, t.put + t.held - clFee(t.held));
                    }
                judged = x.st === 'done';
                return { add: add, verdict: verdict, race: race };
            });
            if (c.st !== 'done')
                open.push(c);
            else if (judged)
                rsCall(nk, c, verdict, race);
        }
        catch (e) {
            logger.warn('call %s: %s', all[i].id, String(e.message || e));
        }
    }
    return open;
}
function clView(c, me) {
    var mine = 0;
    for (var i = 0; i < c.takes.length; i++)
        if (c.takes[i].u === me)
            mine += c.takes[i].put;
    return { id: c.id, no: c.no, name: c.name, isMine: c.by === me, race: c.race, rname: c.rname, track: c.track, ts: c.ts, n: c.n, h: c.h, j: c.j, kind: c.kind, pick: c.pick || '', yes: c.yes, price: c.price, pts: c.pts, left: c.left, cover: c.cover, took: mine, takers: c.takes.length, at: c.at };
}
// The calls a player refused: they leave that player's arena, the others still see them.
function clHidden(nk, me) {
    var r = nk.storageRead([{ collection: CL.HIDDEN, key: 'main', userId: me }]);
    return r.length ? { ids: r[0].value.ids || [], version: r[0].version } : { ids: [], version: '*' };
}
// {id} refuses a call, {id, undo: true} brings it back.
function rpcCallRefuse(ctx, logger, nk, payload) {
    var me = rxRequireUser(ctx);
    var q = rxParse(payload), id = String(q.id || '');
    var got = clRead(nk, id);
    if (!got)
        throw rxError(ERR.NOT_FOUND, 'call not found');
    if (got.call.by === me)
        throw rxError(ERR.INVALID, 'this call is yours');
    for (var go = 0; go < 4; go++) {
        var had = clHidden(nk, me), ids = had.ids.filter(function (x) { return x !== id; });
        if (!q.undo)
            ids.push(id);
        try {
            nk.storageWrite([{ collection: CL.HIDDEN, key: 'main', userId: me, value: { ids: ids.slice(-300) }, version: had.version, permissionRead: 0, permissionWrite: 0 }]);
            return JSON.stringify({ ok: true });
        }
        catch (e) { }
    }
    throw rxError(ERR.ABORTED, 'try again');
}
function rpcCallsHome(ctx, logger, nk, payload) {
    var me = rxRequireUser(ctx);
    var no = clHidden(nk, me).ids;
    var open = clSweep(nk, logger).filter(function (c) { return c.left > 0 && c.ts * 1000 > Date.now() && no.indexOf(c.id) < 0; });
    open.sort(function (a, b) { return b.at - a.at; });
    var objs = nk.storageList(me, CL.SLIPS, 100).objects || [];
    var slips = objs.map(function (o) { return o.value; });
    slips.sort(function (a, b) { return b.at - a.at; });
    var old = slips.filter(function (s) { return s.status !== 'open' && s.status !== 'wait'; }).slice(60);
    if (old.length)
        try {
            nk.storageDelete(old.map(function (s) { return { collection: CL.SLIPS, key: s.id, userId: me }; }));
        }
        catch (e) { }
    return JSON.stringify({ calls: open.slice(0, 100).map(function (c) { return clView(c, me); }), slips: slips.slice(0, 60), points: prPoints(nk, me).points, min: PR.MIN, push: !!nk.localcacheGet('rx_fcm_sa', '') });
}
function rpcCallCreate(ctx, logger, nk, payload) {
    var me = rxRequireUser(ctx);
    lmRequireOpen(nk, 'race');
    var q = rxParse(payload);
    var points = Number(q.points), price = Math.round(Number(q.price) * 100) / 100, kind = String(q.kind || '');
    if (!(points >= PR.MIN) || points !== Math.floor(points))
        throw rxError(ERR.INVALID, 'the least is 10 points');
    if (!(price >= CL.LOW && price <= CL.HIGH))
        throw rxError(ERR.INVALID, 'price is not right');
    var got = rcRead(nk, String(q.race || ''));
    if (!got || got.race.hidden)
        throw rxError(ERR.NOT_FOUND, 'race not found');
    var race = got.race;
    if (race.st !== 'open' || race.ts * 1000 <= Date.now())
        throw rxError(ERR.FAILED_PRECONDITION, 'the race has started');
    var what = clChoice(race, kind, q);
    if (!what)
        throw rxError(ERR.INVALID, 'no such pick');
    var cover = Math.round(points * (price - 1));
    if (cover < PR.MIN)
        throw rxError(ERR.INVALID, 'the least is 10 points');
    prCatchUp(ctx, logger, nk, me); // today's free points
    var open = clAll(nk).filter(function (c) { return c.by === me && c.st !== 'done'; }).length;
    if (open >= CL.MAX_OPEN)
        throw rxError(ERR.FAILED_PRECONDITION, 'too many open calls');
    var c = {
        id: nk.uuidv4(), no: clNo(nk), by: me, name: rxUsername(nk, me), race: race.id, rname: race.name, rno: rcNo(race), track: race.track, ts: race.ts,
        n: what.n, h: what.h, j: what.j, kind: kind, pick: what.pick, yes: q.yes !== false, price: price, pts: points, left: points, cover: cover, takes: [], st: 'open', at: Date.now(),
    };
    var add = {};
    add[me] = -points;
    if (!clCommit(nk, c, '*', add, '', null))
        throw rxError(ERR.ABORTED, 'try again');
    rsSoon(nk, c.ts * 1000);
    arAnnounce(nk, logger, me, { kind: 'race', id: c.id, from: c.name, h: c.h, n: c.n, bet: c.kind, pick: c.pick || '', yes: c.yes, price: c.price, points: c.cover });
    return JSON.stringify({ ok: true, call: clView(c, me), points: prPoints(nk, me).points, slip: clSlips(c, '', null)[0].slip });
}
function rpcCallTake(ctx, logger, nk, payload) {
    var me = rxRequireUser(ctx);
    lmRequireOpen(nk, 'race');
    var q = rxParse(payload);
    var put = Number(q.points);
    if (!(put >= 1) || put !== Math.floor(put))
        throw rxError(ERR.INVALID, 'the least is 10 points');
    prCatchUp(ctx, logger, nk, me);
    var name = rxUsername(nk, me), takeId = nk.uuidv4();
    var c = clChange(nk, String(q.id || ''), function (x) {
        if (x.by === me)
            throw rxError(ERR.INVALID, 'this call is yours');
        var race = rcRead(nk, x.race);
        if (x.st !== 'open' || !race || race.race.st !== 'open' || race.race.ts * 1000 <= Date.now())
            throw rxError(ERR.FAILED_PRECONDITION, 'the race has started');
        if (!clRuns(race.race, x))
            throw rxError(ERR.FAILED_PRECONDITION, 'the horse does not run');
        if (x.left <= 0)
            throw rxError(ERR.FAILED_PRECONDITION, 'the call is taken');
        if (put > x.cover)
            throw rxError(ERR.FAILED_PRECONDITION, 'only ' + x.cover + ' left');
        // no crumbs: a part is ten or more and leaves ten or more, and the last place takes the rest
        if (put < x.cover && (put < PR.MIN || x.cover - put < PR.MIN || x.takes.length >= CL.MAX_TAKES - 1))
            throw rxError(ERR.INVALID, 'take a part of ten or more, or all of it');
        var held = put === x.cover ? x.left : Math.floor((put * x.left) / x.cover);
        if (held < 1)
            throw rxError(ERR.INVALID, 'take a bigger part');
        x.takes.push({ id: takeId, u: me, name: name, put: put, held: held, at: Date.now() });
        x.left -= held;
        x.cover -= put;
        var add = {};
        add[me] = -put;
        return { add: add, verdict: '', race: null };
    });
    try {
        rxNotify(nk, c.by, 'call_taken', { id: c.id, from: name, points: put, left: c.cover, h: c.h }, CL.NOTE + 1, me, true);
    }
    catch (e) { }
    var slip = clSlips(c, '', null).filter(function (s) { return s.slip.id === takeId; })[0].slip;
    return JSON.stringify({ ok: true, call: clView(c, me), points: prPoints(nk, me).points, slip: slip });
}
// The caller takes back what nobody took; what is already taken stands.
function rpcCallCancel(ctx, logger, nk, payload) {
    var me = rxRequireUser(ctx);
    clChange(nk, String(rxParse(payload).id || ''), function (x) {
        if (x.by !== me)
            throw rxError(ERR.PERMISSION, 'not your call');
        if (x.st !== 'open' || x.left <= 0)
            throw rxError(ERR.FAILED_PRECONDITION, 'the call is taken');
        var add = {};
        add[me] = x.left;
        x.left = 0;
        x.cover = 0;
        if (!x.takes.length)
            x.st = 'done';
        return { add: add, verdict: '', race: null };
    });
    return JSON.stringify({ ok: true, points: prPoints(nk, me).points });
}
// ---------------------------------------------------------------- news of the arena
// Tells every player whose app is open, and the phones that asked for it, that someone put up
// a challenge. One player is announced at most every 20 seconds, and the closed phones hear at
// most one a minute, so nobody can use it to disturb the others.
function arAnnounce(nk, logger, userId, content) {
    try {
        if (nk.localcacheGet('ar_u_' + userId, 0))
            return;
        nk.localcachePut('ar_u_' + userId, 1, 20);
        content.by = userId;
        nk.notificationSendAll('arena', content, CL.NOTE, false);
        if (nk.localcacheGet('ar_phones', 0))
            return;
        nk.localcachePut('ar_phones', 1, 60);
        var t = arText(content);
        pushTopic(nk, 'arena', t.title, t.body, { kind: 'arena', what: String(content.kind), id: String(content.id) });
    }
    catch (e) {
        logger.warn('arena news: %s', String(e.message || e));
    }
}
var AR_MARKETS = {
    race_exacta: 'الأول والثاني بالترتيب', race_quinella: 'أول اثنين', race_couplace: 'اثنان من أول 3', race_2of4: 'اثنان من أول 4', race_tierce: 'تيرسيه بالترتيب', race_trio: 'تريو',
    race_superfecta: 'أول 4 بالترتيب', race_quarte: 'كوارتيه', race_quinte: 'كينتيه', race_duel: 'مواجهة حصانين', race_parity: 'رقم الفائز',
};
function arText(c) {
    var says = { win: 'يفوز', top2: 'يصل ضمن أول 2', top3: 'يصل ضمن أول 3' };
    if (c.kind === 'race')
        return { title: 'تحدي خيل جديد في الساحة', body: c.from + ': ' + (says[c.bet] ? c.h + (c.yes ? ' ' : ' لا ') + says[c.bet] : (c.yes ? 'يتحقق ' : 'لا يتحقق ') + (AR_MARKETS[c.bet] || 'توقّع') + (c.h ? ' (' + c.h + ')' : c.pick === 'odd' ? ' (فردي)' : ' (زوجي)')) + '، السعر ' + Number(c.price).toFixed(2) };
    return { title: 'لاعب يبحث عن خصم', body: c.from + ' يريد لعب ' + (c.title || 'مباراة') + (c.stake ? ' بـ ' + rxNum(c.stake) + ' د.ع' : ' مجاناً') };
}
function rpcArenaAlerts(ctx, logger, nk, payload) {
    var me = rxRequireUser(ctx);
    var on = rxParse(payload).on !== false;
    nk.storageWrite([{ collection: PUSH_COLLECTION, key: 'arena', userId: me, value: { on: on }, permissionRead: 0, permissionWrite: 0 }]);
    try {
        pushJoin(nk, pushTokens(nk, me).tokens, 'arena', on);
    }
    catch (e) { }
    return JSON.stringify({ ok: true, on: on });
}
// Coupons: several football matches in one prediction, with the same free points.
//   - 2 to 10 choices, one per match, every match before its kick-off,
//   - a choice at 1.099 or less is a single: it never enters a coupon,
//   - every price is the server's own at that moment; another one needs a new yes,
//   - what a coupon could cost is reserved in full with it, in one write: it counts in the budget
//     and in the cap of each of its matches,
//   - the phone names each coupon once (rid): sent twice, it is still one coupon,
//   - one wrong choice loses it; a match that was not played leaves it, at the price of the rest.
var CP = { MARKET: 'combo', LEAST: 2, MOST: 10, SINGLE: 1.099, TOP: 1000, BOOK: 'coupon_books' };
// The price of all together, cut (never rounded up) to three digits.
function cpPrice(legs) {
    var v = 1;
    for (var i = 0; i < legs.length; i++)
        v *= legs[i].price;
    return Math.floor(v * 1000 + 1e-6) / 1000;
}
function cpPays(points, price) {
    return Math.floor(points * price + 1e-6);
}
// '' while it is not decided.
function cpJudge(legs, points) {
    var good = [], known = 0;
    for (var i = 0; i < legs.length; i++) {
        if (legs[i].st === 'lost')
            return { out: 'lost', price: 0, pays: 0 };
        if (legs[i].st)
            known++;
        if (legs[i].st === 'won')
            good.push(legs[i]);
    }
    if (known < legs.length)
        return { out: '', price: 0, pays: 0 };
    if (!good.length)
        return { out: 'back', price: 1, pays: points };
    var price = cpPrice(good);
    return { out: 'won', price: price, pays: cpPays(points, price) };
}
// Fills in the choices that can be judged now. true when one of them was.
function cpLook(legs, result, over) {
    var now = Date.now(), some = false;
    for (var i = 0; i < legs.length; i++) {
        var l = legs[i];
        if (l.st || now < l.ts * 1000 + over)
            continue;
        var r = result(l.match);
        var st = r ? omJudge(l.market, l.pick, r) : r === null && now > l.ts * 1000 + 3 * 86400000 ? 'back' : '';
        if (!st)
            continue;
        l.st = st;
        if (r && r.h >= 0)
            l.score = r.h + ' - ' + r.a;
        some = true;
    }
    return some;
}
// The choices as the phone sent them; throws on anything a real phone would not send.
function cpRead(q) {
    var list = q.legs, out = [], seen = {};
    if (!list || typeof list.length !== 'number' || list.length < 1 || list.length > CP.MOST)
        throw rxError(ERR.INVALID, 'a coupon has 2 to ' + CP.MOST + ' matches');
    for (var i = 0; i < list.length; i++) {
        var l = list[i] || {}, id = String(l.match || '');
        if (!/^\d{1,12}$/.test(id))
            throw rxError(ERR.INVALID, 'match not found');
        if (seen['m' + id])
            throw rxError(ERR.INVALID, 'one choice for each match');
        seen['m' + id] = true;
        out.push({ match: id, market: String(l.market || ''), pick: String(l.pick || ''), price: Number(l.price) });
    }
    return out;
}
// Every choice at its price now, or why it cannot be taken: started | none | stale | single.
function cpNow(ctx, nk, asked) {
    var all = prMatches(ctx, nk), legs = [], view = [], good = true;
    for (var i = 0; i < asked.length; i++) {
        var q = asked[i], m = null, price = 0, why = '';
        for (var j = 0; j < all.length; j++)
            if (all[j].id === q.match)
                m = all[j];
        if (!m || prStarted(ctx, nk, m))
            why = 'started';
        else
            try {
                price = prPriceNow(ctx, nk, m, q.market, q.pick);
                if (price <= CP.SINGLE)
                    why = 'single';
            }
            catch (e) {
                why = String(e.message || e).indexOf('not fresh') !== -1 ? 'stale' : 'none';
            }
        view.push({ match: q.match, price: price, why: why });
        if (why)
            good = false;
        else
            legs.push({ match: m.id, ts: m.ts, lg: m.lg, h: m.h.n, a: m.a.n, market: q.market, pick: q.pick, price: price });
    }
    return { legs: legs, view: view, good: good };
}
// {legs: [{match, market, pick}]}: what the coupon is worth now.
function rpcCouponQuote(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var now = cpNow(ctx, nk, cpRead(rxParse(payload)));
    var c = prCatchUp(ctx, logger, nk, userId);
    return JSON.stringify({ legs: now.view, price: now.good ? cpPrice(now.legs) : 0, points: c.points, min: PR.MIN, most: CP.MOST, closed: !lmOpen(nk)['football'] });
}
// {rid, points, legs: [{match, market, pick, price}], accept: 'up' takes a better price unasked}
function rpcCouponPlace(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx), q = rxParse(payload), id = prRid(q, true);
    var again = prAgain(nk, userId, id);
    if (again)
        return again;
    var points = Number(q.points);
    if (!(points >= PR.MIN) || points !== Math.floor(points))
        throw rxError(ERR.INVALID, 'the least is 10 points');
    lmRequireOpen(nk, 'football');
    var asked = cpRead(q);
    if (asked.length < CP.LEAST)
        throw rxError(ERR.INVALID, 'a coupon has 2 to ' + CP.MOST + ' matches');
    var now = cpNow(ctx, nk, asked);
    if (!now.good)
        return JSON.stringify({ refused: true, legs: now.view });
    for (var i = 0; i < asked.length; i++) {
        var d = now.legs[i].price - asked[i].price;
        if (!(Math.abs(d) <= 0.0001) && !(q.accept === 'up' && d > 0))
            return JSON.stringify({ changed: true, legs: now.view, price: cpPrice(now.legs) });
    }
    var price = cpPrice(now.legs);
    if (price > CP.TOP)
        throw rxError(ERR.FAILED_PRECONDITION, 'the coupon price is over ' + CP.TOP);
    var c = prCatchUp(ctx, logger, nk, userId);
    if (c.list.filter(function (x) { return x.status === 'open' || x.status === 'review'; }).length >= PR.MAX_OPEN)
        throw rxError(ERR.FAILED_PRECONDITION, 'too many open predictions');
    var first = Math.min.apply(null, now.legs.map(function (l) { return l.ts; }));
    var p = { id: id, match: '', ts: first, lg: '', h: 'قسيمة', a: now.legs.length + ' مباريات', market: CP.MARKET, pick: '', points: points, price: price, pays: cpPays(points, price), status: 'open', at: Date.now(), legs: now.legs };
    return lmPlace(ctx, nk, logger, userId, p, 'football');
}
// ---------------------------------------------------------------- the reserve
// Puts w points (or takes them back, sign -1) on every match and choice of a coupon.
function cpWeigh(st, legs, w, sign) {
    for (var i = 0; i < legs.length; i++) {
        var l = legs[i], on = st.on[l.match] || (st.on[l.match] = { w: 0, k: {} }), key = l.market + '|' + l.pick;
        on.w += sign * w;
        on.k[key] = (on.k[key] || 0) + sign * w;
        if (on.k[key] <= 0)
            delete on.k[key];
        if (on.w <= 0)
            delete st.on[l.match];
    }
}
// The writes that reserve the whole cost of a coupon, for the same storageWrite as itself.
function cpReserve(ctx, nk, p, last) {
    var set = lmSettings(nk).all['football'];
    if (!set.on)
        throw rxError(ERR.FAILED_PRECONDITION, 'predictions are closed for now');
    var cur = lmState(nk, 'football'), legs = p.legs, room = set.budget + cur.st.net - lmHeldSum(cur.st, '');
    for (var i = 0; i < legs.length; i++) {
        var id = legs[i].match;
        room = Math.min(room, set.cap - (cur.st.held[id] ? cur.st.held[id].w : 0) - (cur.st.on[id] ? cur.st.on[id].w : 0));
    }
    var w = p.pays - p.points;
    if (w > room) {
        if (!last && lmSettle(ctx, nk, 'football', 2))
            return cpReserve(ctx, nk, p, true);
        var lo = 0, hi = p.points;
        while (hi - lo > 1) {
            var mid = Math.floor((lo + hi) / 2);
            if (cpPays(mid, p.price) - mid <= room)
                lo = mid;
            else
                hi = mid;
        }
        throw rxError(ERR.FAILED_PRECONDITION, 'over the limit, at most ' + (lo >= PR.MIN ? lo : 0));
    }
    cur.st.cw += w;
    cur.st.cn += 1;
    cur.st.cp += p.points;
    cpWeigh(cur.st, legs, w, 1);
    return [
        { collection: CP.BOOK, key: p.id, userId: RX.SYSTEM_USER, value: { legs: legs, points: p.points, w: w }, version: '*', permissionRead: 0, permissionWrite: 0 },
        lmStateWrite('football', cur.st, cur.version),
    ];
}
// Frees what decided coupons reserved and counts what they cost, whether or not their players
// ever come back. The state and the marks go in one write: nothing is counted twice.
function cpSettle(ctx, nk, ask) {
    var over = prOver(ctx), seen = {}, cursor = undefined, rows = [];
    var result = function (m) {
        if (!(m in seen)) {
            if (ask-- <= 0)
                return undefined;
            seen[m] = prResult(ctx, nk, m);
        }
        return seen[m];
    };
    for (var page = 0; page < 20; page++) {
        var got = nk.storageList(RX.SYSTEM_USER, CP.BOOK, 100, cursor);
        rows = rows.concat(got.objects || []);
        cursor = got.cursor;
        if (!cursor)
            break;
    }
    var cur = lmState(nk, 'football'), writes = [], gone = [];
    for (var i = 0; i < rows.length && writes.length < 60; i++) {
        var v = JSON.parse(JSON.stringify(rows[i].value)), legs = v.legs;
        if (v.done) {
            gone.push(rows[i].key);
            continue;
        }
        cpLook(legs, result, over);
        var j = cpJudge(legs, v.points);
        if (!j.out)
            continue;
        cur.st.net += j.out === 'won' ? v.points - j.pays : j.out === 'lost' ? v.points : 0;
        cur.st.cw = Math.max(0, cur.st.cw - v.w);
        cur.st.cn = Math.max(0, cur.st.cn - 1);
        cur.st.cp = Math.max(0, cur.st.cp - v.points);
        cpWeigh(cur.st, legs, v.w, -1);
        writes.push({ collection: CP.BOOK, key: rows[i].key, userId: RX.SYSTEM_USER, value: { done: true }, version: rows[i].version, permissionRead: 0, permissionWrite: 0 });
        gone.push(rows[i].key);
    }
    try {
        if (writes.length)
            nk.storageWrite(writes.concat([lmStateWrite('football', cur.st, cur.version)]));
    }
    catch (e) {
        return false; // someone else changed it: the next look settles them
    }
    try {
        if (gone.length)
            nk.storageDelete(gone.map(function (k) { return { collection: CP.BOOK, key: k, userId: RX.SYSTEM_USER }; }));
    }
    catch (e) { }
    return writes.length > 0;
}
// ---------------------------------------------------------------- the price where many go
// What each choice of these matches could cost by itself, singles and coupons together.
function lmLoads(nk, ids) {
    var set = lmSettings(nk), out = { cap: set.auto ? set.all['football'].cap : 0, of: {} };
    if (!out.cap || !ids.length)
        return out;
    var st = lmState(nk, 'football').st, want = ids.filter(function (id) { return !!st.held[id] || !!st.on[id]; });
    if (!want.length)
        return out;
    want.forEach(function (id) {
        out.of[id] = {};
        if (st.on[id])
            for (var k in st.on[id].k)
                out.of[id][k] = st.on[id].k[k];
    });
    nk.storageRead(want.map(function (id) { return { collection: LM.BOOK, key: 'football_' + id, userId: RX.SYSTEM_USER }; })).forEach(function (r) {
        var id = r.key.substr(9), b = r.value.b;
        for (var k in b)
            out.of[id][k] = (out.of[id][k] || 0) + b[k].p - b[k].s;
    });
    return out;
}
// Every price of the bookmaker is sold lower here, by this many percent, cut to two digits and
// never rounded up: 2.17 becomes 2.1. Always under it, whatever the size; 0 when nothing under
// it is left to pay (then the choice is closed).
function lmCut(price, cut) {
    if (!(cut > 0) || !(price > 1))
        return price;
    var v = Math.min(Math.floor(price * (100 - cut) + 1e-6) / 100, Math.ceil(price * 100 - 1e-6) / 100 - 0.01);
    v = Math.round(Math.max(1.01, v) * 100) / 100;
    return v < price ? v : 0;
}
// Untouched until a choice holds 30% of the cap; then down step by step, 10% at the most.
function lmShade(price, load, cap) {
    if (!(price > 1) || !(cap > 0) || !(load > cap * 0.3))
        return price;
    var step = Math.ceil(Math.min(1, (load / cap - 0.3) / 0.7) * 5) / 5; // five steps, so it does not move with every player
    return Math.max(1.01, Math.floor(price * (1 - 0.1 * step) * 1000 + 1e-6) / 1000);
}
// The prize budget of the free football predictions, and the switches of both sports.
// Points only, like everything in 89_predict: no wallet and no dinar is touched.
//   - a switch per sport: it takes predictions or it does not,
//   - a cap: the most points one match may cost, whatever its result,
//   - a budget: the worst result of every open match together stays inside it.
// The worst result is reserved with the prediction itself, in one write, and is replaced by the
// real one when the match is over. The horse races need no budget: there the players take each
// other's calls in the arena (89_calls) and the house has no side.
var LM = { CUT: 3, SET: 'limits', BOOK: 'limit_books', SPORTS: ['football', 'race'], BUDGET: 1000000, CAP: 100000, MOST: 1000000000 };
function lmSettings(nk) {
    var r = nk.storageRead([{ collection: LM.SET, key: 'main', userId: RX.SYSTEM_USER }]);
    var v = r.length ? r[0].value : {}, all = {};
    for (var i = 0; i < LM.SPORTS.length; i++) {
        var x = v[LM.SPORTS[i]] || {};
        all[LM.SPORTS[i]] = { on: x.on !== false, budget: x.budget >= 0 ? Number(x.budget) : LM.BUDGET, cap: x.cap >= 0 ? Number(x.cap) : LM.CAP };
    }
    return { all: all, exact: v.exact !== false, auto: v.auto !== false, every: v.every !== false, review: v.review >= 0 ? Number(v.review) : RV.FROM, cut: v.cut >= 0 ? Number(v.cut) : LM.CUT, version: r.length ? r[0].version : '*' };
}
function lmState(nk, sport) {
    var r = nk.storageRead([{ collection: LM.SET, key: 'state_' + sport, userId: RX.SYSTEM_USER }]);
    // a plain copy: what is added to an object read from the server is stored as a copy of its own,
    // so a later change to it would be lost
    var v = r.length ? JSON.parse(JSON.stringify(r[0].value)) : {};
    return { st: { held: v.held || {}, net: Number(v.net) || 0, cw: Number(v.cw) || 0, cn: Number(v.cn) || 0, cp: Number(v.cp) || 0, on: v.on || {} }, version: r.length ? r[0].version : '*' };
}
function lmStateWrite(sport, st, version) {
    return { collection: LM.SET, key: 'state_' + sport, userId: RX.SYSTEM_USER, value: st, version: version, permissionRead: 0, permissionWrite: 0 };
}
function lmHeldSum(st, but) {
    var sum = st.cw;
    for (var id in st.held)
        if (id !== but)
            sum += st.held[id].w;
    return sum;
}
// What the app shows: which sports take predictions now.
function lmOpen(nk) {
    var all = lmSettings(nk).all;
    return { football: all['football'].on, race: all['race'].on };
}
function lmRequireOpen(nk, sport) {
    if (!lmSettings(nk).all[sport].on)
        throw rxError(ERR.FAILED_PRECONDITION, 'predictions are closed for now');
}
// ---------------------------------------------------------------- the worst result
// The most points a match can cost, over every score up to 4 goals a side in each half. What
// needs the order or the minutes of the goals may come back, so it is not counted as an income.
function lmWorstMatch(book) {
    var full = [], halves = [], order = [], income = 0, picks = {};
    for (var key in book) {
        var cut = key.indexOf('|'), market = key.substr(0, cut), pick = key.substr(cut + 1), b = book[key];
        if (rxIndexOf(OM_ORDER, market) !== -1) {
            order.push({ k: pick, g: market + (market === 'race' ? pick.slice(-1) : ''), v: b.p - b.s });
            continue;
        }
        if (!picks[market])
            picks[market] = omPicks(market);
        for (var i = 0; i < picks[market].length; i++) {
            if (picks[market][i].k !== pick)
                continue;
            var half = rxIndexOf(OM_HALVES, market) !== -1;
            (half ? halves : full).push({ w: picks[market][i].w, b: picks[market][i].b, s: half ? 0 : b.s, p: half ? b.p - b.s : b.p });
            if (!half)
                income += b.s;
        }
    }
    var pay = function (list, s) {
        var sum = 0;
        for (var i = 0; i < list.length; i++)
            sum += list[i].b && list[i].b(s) ? list[i].s : list[i].w(s) ? list[i].p : 0;
        return sum;
    };
    var goals = function (h, a) {
        var most = {}, sum = 0;
        for (var i = 0; i < order.length; i++) {
            var o = order[i], m = /^(Home|Away|Neither) to ([23])$/.exec(o.k), k = m ? Number(m[2]) : 1, who = m ? m[1] : o.k;
            if (who === 'Home' ? h >= k : who === 'Away' ? a >= k : h < k && a < k)
                most[o.g] = Math.max(most[o.g] || 0, o.v);
        }
        for (var g in most)
            sum += most[g];
        return sum;
    };
    var worst = 0;
    for (var h = 0; h <= 8; h++)
        for (var a = 0; a <= 8; a++) {
            var most = 0;
            if (halves.length)
                for (var h1 = Math.max(0, h - 4); h1 <= Math.min(4, h); h1++)
                    for (var a1 = Math.max(0, a - 4); a1 <= Math.min(4, a); a1++)
                        most = Math.max(most, pay(halves, { h1: h1, a1: a1, h2: h - h1, a2: a - a1 }));
            var firm = pay(full, { h1: 0, a1: 0, h2: h, a2: a }) - income, rest = most + goals(h, a);
            worst = Math.max(worst, rest, firm + rest);
        }
    return worst;
}
// ---------------------------------------------------------------- one more prediction
// The writes that reserve one more prediction, to go into the same storageWrite as it. Throws
// when it would pass the cap or the budget, and says how many points still fit.
function lmReserve(ctx, nk, sport, ev, market, pick, points, price) {
    var set = lmSettings(nk).all[sport];
    if (!set.on)
        throw rxError(ERR.FAILED_PRECONDITION, 'predictions are closed for now');
    var cur = lmState(nk, sport), key = sport + '_' + ev.id;
    var had = nk.storageRead([{ collection: LM.BOOK, key: key, userId: RX.SYSTEM_USER }]);
    var book = had.length ? had[0].value.b : {};
    var id = market + '|' + pick, old = book[id];
    var cost = function (n) {
        book[id] = { s: (old ? old.s : 0) + n, p: (old ? old.p : 0) + Math.floor(n * price + 1e-6) };
        return lmWorstMatch(book);
    };
    var room = Math.min(set.cap - (cur.st.on[ev.id] ? cur.st.on[ev.id].w : 0), set.budget + cur.st.net - lmHeldSum(cur.st, ev.id));
    var worst = cost(points);
    // one that costs nothing more is always welcome: it only makes the worst result better
    if (worst > room && !(cur.st.held[ev.id] && worst <= cur.st.held[ev.id].w)) {
        // finished matches may still hold a part of the budget
        if (room < set.cap && lmSettle(ctx, nk, sport, 2))
            return lmReserve(ctx, nk, sport, ev, market, pick, points, price);
        var lo = 0, hi = points;
        while (hi - lo > 1) {
            var mid = Math.floor((lo + hi) / 2);
            if (cost(mid) <= room)
                lo = mid;
            else
                hi = mid;
        }
        throw rxError(ERR.FAILED_PRECONDITION, 'over the limit, at most ' + (lo >= PR.MIN ? lo : 0));
    }
    var was = cur.st.held[ev.id];
    cur.st.held[ev.id] = { w: worst, ts: ev.ts, name: ev.name, n: (was ? was.n : 0) + 1, put: (was ? was.put : 0) + points };
    return [
        { collection: LM.BOOK, key: key, userId: RX.SYSTEM_USER, value: { b: book }, version: had.length ? had[0].version : '*', permissionRead: 0, permissionWrite: 0 },
        lmStateWrite(sport, cur.st, cur.version),
    ];
}
// Writes a prediction, its points and its reserve together. Another player's prediction at the
// same moment only means trying again; the same player pressing twice does not.
function lmPlace(ctx, nk, logger, userId, p, sport) {
    var seen = '';
    for (var go = 0; go < 6; go++) {
        var cur = prPoints(nk, userId);
        if (seen && cur.version !== seen)
            break;
        seen = cur.version;
        if (cur.points < p.points)
            throw rxError(ERR.FAILED_PRECONDITION, 'not enough points');
        var ev = { id: p.match, ts: p.ts, name: p.h + ' - ' + p.a };
        // asking for the prices took time: nothing is written once the first match has begun
        if (p.ts * 1000 <= Date.now())
            throw rxError(ERR.FAILED_PRECONDITION, 'the match has started');
        // the owner looks at every one, or only at those that could bring the review amount
        var set = lmSettings(nk);
        p.status = set.every || (set.review > 0 && p.pays >= set.review) ? 'review' : 'open';
        var hold = p.legs ? cpReserve(ctx, nk, p) : lmReserve(ctx, nk, sport, ev, p.market, p.pick, p.points, p.price);
        try {
            nk.storageWrite([
                { collection: PR.LIST, key: p.id, userId: userId, value: p, version: '*', permissionRead: 1, permissionWrite: 0 },
                prPointsWrite(userId, cur.points - p.points, cur.day, cur.version),
            ].concat(hold, (p.status === 'review' ? [{ collection: RV.WAIT, key: p.id, userId: RX.SYSTEM_USER, value: { u: userId, ts: p.ts }, version: '*', permissionRead: 0, permissionWrite: 0 }] : [])));
        }
        catch (e) {
            continue;
        }
        rsSoon(nk, p.ts * 1000);
        if (p.status === 'review')
            rvTell(ctx, nk, logger, p);
        return JSON.stringify({ ok: true, points: cur.points - p.points, item: p });
    }
    throw rxError(ERR.ABORTED, 'try again');
}
// Gives back what finished matches reserved and counts what they really cost, with the
// same judges as the players' predictions. At most [ask] match pages are asked for.
function lmSettle(ctx, nk, sport, ask) {
    if (sport === 'football' && !rvSweep(nk))
        return false;
    var some = sport === 'football' && cpSettle(ctx, nk, ask * 2);
    return lmSettleMatches(ctx, nk, sport, ask) || some;
}
function lmSettleMatches(ctx, nk, sport, ask) {
    var cur = lmState(nk, sport), now = Date.now(), done = [];
    var over = prOver(ctx);
    for (var id in cur.st.held) {
        var h = cur.st.held[id];
        if (now < h.ts * 1000 + over || ask-- <= 0)
            continue;
        var r = prResult(ctx, nk, id);
        if (!r && now < h.ts * 1000 + 3 * 86400000)
            continue;
        var had = nk.storageRead([{ collection: LM.BOOK, key: sport + '_' + id, userId: RX.SYSTEM_USER }]);
        var book = had.length ? had[0].value.b : {}, net = 0;
        for (var key in book) {
            var cut = key.indexOf('|'), market = key.substr(0, cut), pick = key.substr(cut + 1);
            var out = r ? omJudge(market, pick, r) : 'back';
            net += out === 'won' ? book[key].s - book[key].p : out === 'lost' ? book[key].s : 0;
        }
        cur.st.net += net;
        delete cur.st.held[id];
        done.push(id);
    }
    if (!done.length)
        return false;
    try {
        nk.storageWrite([lmStateWrite(sport, cur.st, cur.version)]);
    }
    catch (e) {
        return false; // someone else changed it: the next look settles it
    }
    try {
        nk.storageDelete(done.map(function (id) { return { collection: LM.BOOK, key: sport + '_' + id, userId: RX.SYSTEM_USER }; }));
    }
    catch (e) { }
    return true;
}
// ---------------------------------------------------------------- the dashboard
function lmView(ctx, nk) {
    var all = lmSettings(nk).all, out = {};
    var set = all['football'], st = lmState(nk, 'football').st, held = lmHeldSum(st, ''), list = [];
    for (var id in st.held)
        list.push({ id: id, name: st.held[id].name, ts: st.held[id].ts, worst: st.held[id].w + (st.on[id] ? st.on[id].w : 0), n: st.held[id].n, put: st.held[id].put });
    list.sort(function (a, b) { return b.worst - a.worst; });
    out['football'] = { on: set.on, budget: set.budget, cap: set.cap, net: st.net, held: held, free: Math.max(0, set.budget + st.net - held), count: list.length, coupons: { n: st.cn, put: st.cp, worst: st.cw }, events: list.slice(0, 30) };
    // the arena of the races: calls that wait for a player, and points standing between players
    var calls = clAll(nk), waiting = 0, matched = 0;
    for (var i = 0; i < calls.length; i++) {
        if (calls[i].st === 'done')
            continue;
        if (calls[i].left > 0 && calls[i].ts * 1000 > Date.now())
            waiting++;
        for (var j = 0; j < calls[i].takes.length; j++)
            matched += calls[i].takes[j].held + calls[i].takes[j].put;
    }
    out['race'] = { on: all['race'].on, waiting: waiting, matched: matched };
    var left = nk.storageRead([{ collection: PR.FEED_CACHE, key: 'ro_quota', userId: RX.SYSTEM_USER }]);
    var odds = { on: roOn(ctx), exact: lmSettings(nk).exact, auto: lmSettings(nk).auto, every: lmSettings(nk).every, review: lmSettings(nk).review, cut: lmSettings(nk).cut, left: left.length ? Number(left[0].value['left']) : null, at: left.length ? Number(left[0].value['at']) : 0 };
    return JSON.stringify({ sports: out, odds: odds, canEdit: rxHasRole(ctx, nk, String(ctx.userId), 'owner') });
}
function rpcAdminLimits(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'content');
    lmSettle(ctx, nk, 'football', 8);
    return lmView(ctx, nk);
}
// {sport, on} for the content team; {sport, budget, cap} and {sport, reset} for the owner.
function rpcAdminLimitsSet(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'content');
    var q = rxParse(payload), sport = String(q.sport || '');
    if (rxIndexOf(LM.SPORTS, sport) === -1)
        throw rxError(ERR.INVALID, 'no such sport');
    if (q.exact !== undefined && (typeof q.exact !== 'boolean' || sport !== 'football'))
        throw rxError(ERR.INVALID, 'exact is true or false, for football');
    if (q.auto !== undefined && (typeof q.auto !== 'boolean' || sport !== 'football'))
        throw rxError(ERR.INVALID, 'auto is true or false, for football');
    if (q.every !== undefined && (typeof q.every !== 'boolean' || sport !== 'football'))
        throw rxError(ERR.INVALID, 'every is true or false, for football');
    if (q.review !== undefined && (sport !== 'football' || typeof q.review !== 'number' || q.review < 0 || q.review > LM.MOST || q.review !== Math.floor(q.review)))
        throw rxError(ERR.INVALID, 'a whole number of points');
    if (q.cut !== undefined && (sport !== 'football' || typeof q.cut !== 'number' || !(q.cut >= 0 && q.cut <= 15) || Math.abs(q.cut * 10 - Math.round(q.cut * 10)) > 1e-6))
        throw rxError(ERR.INVALID, 'the cut is 0 to 15 percent');
    var money = q.budget !== undefined || q.cap !== undefined;
    if ((money || q.reset) && sport === 'race')
        throw rxError(ERR.INVALID, 'the races have no budget');
    if (money || q.reset || q.exact !== undefined || q.auto !== undefined || q.every !== undefined || q.review !== undefined || q.cut !== undefined)
        rxRequireRole(ctx, nk, 'owner');
    var cur = lmSettings(nk), s = cur.all[sport], notes = [];
    if (q.on !== undefined) {
        if (typeof q.on !== 'boolean')
            throw rxError(ERR.INVALID, 'on is true or false');
        s.on = q.on;
        notes.push(q.on ? 'open' : 'closed');
    }
    var exact = q.exact === undefined ? cur.exact : q.exact;
    var auto = q.auto === undefined ? cur.auto : q.auto;
    if (q.auto !== undefined)
        notes.push(auto ? 'prices go down where many go' : 'prices stay');
    var every = q.every === undefined ? cur.every : q.every;
    if (q.every !== undefined)
        notes.push(every ? 'every prediction is reviewed' : 'small predictions accepted at once');
    var review = q.review === undefined ? cur.review : q.review;
    if (q.review !== undefined)
        notes.push(review ? 'review from ' + review : 'no review');
    var cut = q.cut === undefined ? cur.cut : q.cut;
    if (q.cut !== undefined)
        notes.push('prices ' + cut + '% under the bookmaker');
    if (q.exact !== undefined)
        notes.push(exact ? 'bookmaker prices only' : 'own prices too');
    if (money) {
        var budget = q.budget === undefined ? s.budget : q.budget, cap = q.cap === undefined ? s.cap : q.cap;
        var whole = function (v) { return typeof v === 'number' && v >= 0 && v <= LM.MOST && v === Math.floor(v); };
        if (!whole(budget) || !whole(cap))
            throw rxError(ERR.INVALID, 'a whole number of points');
        if (cap > budget)
            throw rxError(ERR.INVALID, 'the cap is over the budget');
        s.budget = budget;
        s.cap = cap;
        notes.push('budget ' + budget + ', cap ' + cap);
    }
    try {
        if (q.on !== undefined || money || q.exact !== undefined || q.auto !== undefined || q.every !== undefined || q.review !== undefined || q.cut !== undefined)
            nk.storageWrite([{ collection: LM.SET, key: 'main', userId: RX.SYSTEM_USER, value: { football: cur.all['football'], race: cur.all['race'], exact: exact, auto: auto, every: every, review: review, cut: cut }, version: cur.version, permissionRead: 0, permissionWrite: 0 }]);
        if (q.reset) {
            var st = lmState(nk, sport);
            notes.push('results reset from ' + st.st.net);
            st.st.net = 0;
            nk.storageWrite([lmStateWrite(sport, st.st, st.version)]);
        }
    }
    catch (e) {
        throw rxError(ERR.ABORTED, 'the limits changed meanwhile, try again');
    }
    if (notes.length)
        adAudit(nk, ctx, 'limits', { note: sport + ': ' + notes.join(', ') });
    return lmView(ctx, nk);
}
// Football prices and results for the free predictions. The same model the app shows
// (app/lib/sports/odds.dart, checked against each other by a test): goals follow a Poisson
// law, 45% of them in the first half, and a price is 1 / (chance x 1.065).
// Every outcome is one rule used twice: before the match to find its chance, after it to judge.
function omPois(l, k) {
    var p = Math.exp(-l);
    for (var i = 1; i <= k; i++)
        p *= l / i;
    return p;
}
function omClamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
}
// Expected goals of both sides, from the league table when there is one.
function omStrength(id, homeId, awayId, std) {
    var rows = [];
    var groups = (std && std.groups) || [];
    for (var g = 0; g < groups.length; g++)
        for (var r = 0; r < (groups[g].rows || []).length; r++)
            rows.push(groups[g].rows[r]);
    function ends(a, b) {
        return a.length >= b.length && a.substr(a.length - b.length) === b;
    }
    function find(tid) {
        if (!tid)
            return null;
        for (var i = 0; i < rows.length; i++) {
            var k = String(rows[i].id);
            if (ends(tid, k) || ends(k, tid))
                return rows[i];
        }
        return null;
    }
    function n(v) {
        if (v === null || v === undefined || v === '')
            return null;
        var x = typeof v === 'number' ? v : Number(String(v).replace(/\+/g, ''));
        return isNaN(x) ? null : x;
    }
    function per(row, k, d) {
        var p = row ? n(row.p) || 0 : 0;
        if (p < 3)
            return d;
        var v = n(row[k]);
        if (v !== null)
            return v / p;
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
    for (var c = 0; c < id.length; c++)
        seed = (seed * 31 + id.charCodeAt(c)) & 0x7fffffff;
    var tilt = ((seed % 100) / 100 - 0.5) * 0.8;
    return [omClamp(1.4 + tilt, 0.6, 2.4), omClamp(1.15 - tilt * 0.8, 0.5, 2.2)];
}
function omPicks(id) {
    var out = [];
    function add(k, w, b) {
        out.push({ k: k, w: w, b: b });
    }
    function H(s) { return s.h1 + s.h2; }
    function A(s) { return s.a1 + s.a2; }
    function T(s) { return H(s) + A(s); }
    function half1(s) { return s.h1 > s.a1 ? 0 : s.h1 === s.a1 ? 1 : 2; }
    function half2(s) { return s.h2 > s.a2 ? 0 : s.h2 === s.a2 ? 1 : 2; }
    function full(s) { return H(s) > A(s) ? 0 : H(s) === A(s) ? 1 : 2; }
    function both(s) { return H(s) > 0 && A(s) > 0; }
    var RES = ['Home', 'Draw', 'Away'];
    var DC = [['1X', function (s) { return H(s) >= A(s); }], ['12', function (s) { return H(s) !== A(s); }], ['X2', function (s) { return H(s) <= A(s); }]];
    function sg(v) { return v > 0 ? '+' + v : String(v); }
    function yesNo(f) {
        add('Yes', f);
        add('No', function (s) { return !f(s); });
    }
    function lines(g, ls, back) {
        ls.forEach(function (l) {
            var b = back ? function (s) { return g(s) === l; } : undefined;
            add('Over ' + l, function (s) { return g(s) > l; }, b);
            add('Under ' + l, function (s) { return g(s) < l; }, b);
        });
    }
    function inHalves(f, g) {
        add('1st half', f);
        add('2nd half', g);
        add('Both halves', function (s) { return f(s) && g(s); });
    }
    function three(f) {
        RES.forEach(function (r, i) { add(r, function (s) { return f(s) === i; }); });
    }
    switch (id) {
        case '1x2':
            three(full);
            break;
        case 'h1_1x2':
            three(half1);
            break;
        case 'h2_1x2':
            three(half2);
            break;
        case 'dc':
            DC.forEach(function (d) { add(d[0], d[1]); });
            break;
        case 'dnb':
            add('Home', function (s) { return full(s) === 0; }, function (s) { return full(s) === 1; });
            add('Away', function (s) { return full(s) === 2; }, function (s) { return full(s) === 1; });
            break;
        case 'btts':
            yesNo(both);
            break;
        case 'btts_1x2':
            RES.forEach(function (r, i) { add(r + ' + Yes', function (s) { return full(s) === i && both(s); }); });
            RES.forEach(function (r, i) { add(r + ' + No', function (s) { return full(s) === i && !both(s); }); });
            break;
        case 'dc_btts':
            DC.forEach(function (d) { add(d[0] + ' + Yes', function (s) { return d[1](s) && both(s); }); });
            DC.forEach(function (d) { add(d[0] + ' + No', function (s) { return d[1](s) && !both(s); }); });
            break;
        case 'total':
            lines(T, [0.5, 1.5, 2.5, 3.5, 4.5, 5.5]);
            break;
        case 'total1':
            lines(H, [0.5, 1.5, 2.5, 3.5]);
            break;
        case 'total2':
            lines(A, [0.5, 1.5, 2.5, 3.5]);
            break;
        case 'h1_total':
            lines(function (s) { return s.h1 + s.a1; }, [0.5, 1.5, 2.5]);
            break;
        case 'h2_total':
            lines(function (s) { return s.h2 + s.a2; }, [0.5, 1.5, 2.5]);
            break;
        case 'atotal':
            lines(T, [1, 2, 3, 4], true);
            break;
        case 'atotal1':
            lines(H, [1, 2], true);
            break;
        case 'atotal2':
            lines(A, [1, 2], true);
            break;
        case 'hcp':
            [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5].forEach(function (l) {
                add('1 (' + sg(l) + ')', function (s) { return H(s) + l > A(s); });
                add('2 (' + sg(-l) + ')', function (s) { return H(s) + l < A(s); });
            });
            break;
        case 'ahcp':
            [-2, -1, 0, 1, 2].forEach(function (l) {
                var b = function (s) { return H(s) + l === A(s); };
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
        case 't1_halves':
            inHalves(function (s) { return s.h1 > 0; }, function (s) { return s.h2 > 0; });
            break;
        case 't2_halves':
            inHalves(function (s) { return s.a1 > 0; }, function (s) { return s.a2 > 0; });
            break;
        case 'goal_both_halves':
            yesNo(function (s) { return s.h1 + s.a1 > 0 && s.h2 + s.a2 > 0; });
            break;
        case 't1_any_half':
            yesNo(function (s) { return half1(s) === 0 || half2(s) === 0; });
            break;
        case 't2_any_half':
            yesNo(function (s) { return half1(s) === 2 || half2(s) === 2; });
            break;
        case 'draw_any_half':
            yesNo(function (s) { return half1(s) === 1 || half2(s) === 1; });
            break;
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
        case 'clean1':
            yesNo(function (s) { return A(s) === 0; });
            break;
        case 'clean2':
            yesNo(function (s) { return H(s) === 0; });
            break;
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
                        (function (x, y) {
                            add(x + ' - ' + y, function (s) { return first ? s.h1 === x && s.a1 === y : H(s) === x && A(s) === y; });
                        })(h, t - h);
            break;
    }
    return out;
}
// Markets that depend on the order of the goals: { chances, judge }.
var OM_ORDER = ['first', 'race'];
var OM_HALVES = ['htft', 'h1_1x2', 'h2_1x2', 'h1_total', 'h2_total', 'more_half', 't1_halves', 't2_halves', 'goal_both_halves', 't1_any_half', 't2_any_half', 'draw_any_half', 'h1_score'];
function omStates(lh, la) {
    var out = [];
    var sum = 0;
    var ph1 = [], pa1 = [], ph2 = [], pa2 = [];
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
    for (var k = 0; k < out.length; k++)
        out[k].p /= sum;
    return out;
}
function omRaceShare(h, a, k) {
    if (a < k)
        return 1;
    if (h < k)
        return 0;
    function c(n, r) {
        var x = 1;
        for (var i = 1; i <= r; i++)
            x = (x * (n - r + i)) / i;
        return x;
    }
    var good = 0;
    for (var j = 0; j < k; j++)
        good += c(k - 1 + j, j) * c(h - k + a - j, h - k);
    return good / c(h + a, h);
}
// The chance of one outcome before the match (0 when there is no such outcome).
function omChance(market, pick, lh, la) {
    var states = omStates(lh, la);
    if (market === 'first') {
        var none = 0;
        for (var i = 0; i < states.length; i++)
            if (states[i].s.h1 + states[i].s.a1 + states[i].s.h2 + states[i].s.a2 === 0)
                none += states[i].p;
        return pick === 'No goal' ? none : pick === 'Home' ? ((1 - none) * lh) / (lh + la) : pick === 'Away' ? ((1 - none) * la) / (lh + la) : 0;
    }
    if (market === 'race') {
        var m = /^(Home|Away|Neither) to ([23])$/.exec(pick);
        if (!m)
            return 0;
        var k = parseInt(m[2], 10), one = 0, two = 0;
        for (var r = 0; r < states.length; r++) {
            var h = states[r].s.h1 + states[r].s.h2, a = states[r].s.a1 + states[r].s.a2;
            if (h < k && a < k)
                continue;
            var share = omRaceShare(h, a, k);
            one += states[r].p * share;
            two += states[r].p * (1 - share);
        }
        return m[1] === 'Home' ? one : m[1] === 'Away' ? two : 1 - one - two;
    }
    var picks = omPicks(market);
    for (var j = 0; j < picks.length; j++) {
        if (picks[j].k !== pick)
            continue;
        var win = 0, back = 0;
        for (var t = 0; t < states.length; t++) {
            if (picks[j].w(states[t].s))
                win += states[t].p;
            else if (picks[j].b && picks[j].b(states[t].s))
                back += states[t].p;
        }
        return win / (1 - back);
    }
    return 0;
}
// The price as it is written in the app (so what the player sees is what counts).
function omPrice(chance) {
    if (!(chance > 0.002 && chance < 0.998))
        return 0;
    var v = chance <= 0.004 ? 101 : omClamp(1 / (chance * 1.065), 1.01, 101);
    var d = v >= 10 ? 10 : v >= 3 ? 100 : 1000;
    return Math.round(v * d) / d;
}
// The 90-minute result of a finished match from the feed's page of it (m/{id}.json);
// null while it is not over. Extra time never counts.
function omResult(d) {
    if (!d || d.st !== 'post' || !d.score || d.score.length !== 2)
        return null;
    var h = Number(d.score[0]), a = Number(d.score[1]);
    if (isNaN(h) || isNaN(a))
        return null;
    var goals = [];
    var ev = d.ev || [];
    for (var i = 0; i < ev.length; i++) {
        var t = String(ev[i].t || '');
        if (!/goal|^pen$|^og$/.test(t) || /miss|disallow/.test(t))
            continue;
        var min = parseInt(String(ev[i].min || ''), 10); // "45'+2'" is minute 45: the first half
        if (isNaN(min))
            return { h: h, a: a, goals: null };
        goals.push({ side: ev[i].s === 'h' ? 'h' : 'a', min: min });
    }
    var gh = 0, ga = 0;
    for (var g = 0; g < goals.length; g++)
        goals[g].side === 'h' ? gh++ : ga++;
    var fits = gh === h && ga === a;
    var how = String(d.detail || 'FT');
    if (/^(FT|full time)$/i.test(how))
        return { h: h, a: a, goals: fits ? goals : null };
    // extra time or penalties: the 90 minutes can only be read from the goals
    // (anything else, such as a match called off, gives the points back)
    if (!fits || !/^(AET|FT-Pens|Pens?)$/i.test(how))
        return { h: -1, a: -1, goals: null };
    var in90 = goals.filter(function (x) { return x.min <= 90; });
    return { h: in90.filter(function (x) { return x.side === 'h'; }).length, a: in90.filter(function (x) { return x.side === 'a'; }).length, goals: in90 };
}
// 'won' | 'lost' | 'back' (the points return: it does not count, or it cannot be known).
function omJudge(market, pick, r) {
    if (r.h < 0)
        return 'back';
    if (rxIndexOf(OM_ORDER, market) !== -1) {
        if (market === 'first' && r.h + r.a === 0)
            return pick === 'No goal' ? 'won' : 'lost';
        if (!r.goals)
            return 'back';
        if (market === 'first')
            return pick === (r.goals[0].side === 'h' ? 'Home' : 'Away') ? 'won' : 'lost';
        var m = /^(Home|Away|Neither) to ([23])$/.exec(pick);
        if (!m)
            return 'back';
        var n = { h: 0, a: 0 };
        for (var i = 0; i < r.goals.length; i++)
            if (++n[r.goals[i].side] === parseInt(m[2], 10))
                return m[1] === (r.goals[i].side === 'h' ? 'Home' : 'Away') ? 'won' : 'lost';
        return m[1] === 'Neither' ? 'won' : 'lost';
    }
    var s = { h1: 0, a1: 0, h2: r.h, a2: r.a };
    if (rxIndexOf(OM_HALVES, market) !== -1) {
        if (!r.goals)
            return 'back';
        for (var g = 0; g < r.goals.length; g++)
            if (r.goals[g].min <= 45) {
                if (r.goals[g].side === 'h') {
                    s.h1++;
                    s.h2--;
                }
                else {
                    s.a1++;
                    s.a2--;
                }
            }
    }
    var picks = omPicks(market);
    for (var j = 0; j < picks.length; j++)
        if (picks[j].k === pick)
            return picks[j].b && picks[j].b(s) ? 'back' : picks[j].w(s) ? 'won' : 'lost';
    return 'back';
}
// Free football predictions, for fun. Points are given, never sold; they cannot be sent,
// withdrawn or turned into dinars, and nothing in this file touches a wallet.
//   - 1,000 points every day (Baghdad day), added the first time the player looks,
//   - only before kick-off, at the price the server works out itself,
//   - judged from the real result after the match; a match that was not played gives them back.
var PR = {
    DAILY: 1000,
    MIN: 10,
    MAX_OPEN: 30,
    FEED: 'https://cdn.totv.app',
    // the feed's own backup: the match list only
    FEED_BACKUP: 'https://haedirasso-star.github.io/totv-sports',
    LIST: 'predictions',
    PTS: 'pred_points',
    FEED_CACHE: 'pred_feed',
    BOARD: 'weekly_points',
};
function prDay() {
    return Math.floor((Date.now() + 3 * 3600000) / 86400000);
}
function prPoints(nk, userId) {
    var r = nk.storageRead([{ collection: PR.PTS, key: 'main', userId: userId }]);
    if (!r.length)
        return { points: 0, day: 0, version: '*' };
    return { points: Number(r[0].value['points']) || 0, day: Number(r[0].value['day']) || 0, version: r[0].version };
}
function prPointsWrite(userId, points, day, version) {
    return { collection: PR.PTS, key: 'main', userId: userId, value: { points: Math.max(0, Math.round(points)), day: day }, version: version, permissionRead: 1, permissionWrite: 0 };
}
// The football feed, kept for a short while so a busy evening asks for it once a minute.
function prFeed(ctx, nk, path, keepSec, trim, as) {
    var key = (as || '') + path.replace(/\W/g, '_');
    var had = nk.storageRead([{ collection: PR.FEED_CACHE, key: key, userId: RX.SYSTEM_USER }]);
    if (had.length && Date.now() - Number(had[0].value['at']) < keepSec * 1000)
        return had[0].value['d'];
    var env = ctx.env || {};
    var base = env['RIVALX_DEV'] === '1' && env['RIVALX_FEED_BASE'] ? env['RIVALX_FEED_BASE'] : PR.FEED;
    var bases = base === PR.FEED && path === 'matches.json' ? [base, PR.FEED_BACKUP] : [base];
    for (var i = 0; i < bases.length; i++) {
        try {
            var res = nk.httpRequest(bases[i] + '/' + path + '?b=' + Math.floor(Date.now() / 60000), 'get', {}, '', 7000);
            if (res.code === 200) {
                var d = trim(JSON.parse(res.body));
                nk.storageWrite([{ collection: PR.FEED_CACHE, key: key, userId: RX.SYSTEM_USER, value: { at: Date.now(), d: d }, permissionRead: 0, permissionWrite: 0 }]);
                return d;
            }
            if (res.code === 404 && bases.length === 1)
                break;
        }
        catch (e) { }
    }
    // a match page the feed does not give to servers is read where the feed itself reads it
    var one = /^m\/(\d+)\.json$/.exec(path), page = one ? rsSource(ctx, nk, one[1]) : null;
    if (page) {
        var told = trim(page);
        nk.storageWrite([{ collection: PR.FEED_CACHE, key: key, userId: RX.SYSTEM_USER, value: { at: Date.now(), d: told }, permissionRead: 0, permissionWrite: 0 }]);
        return told;
    }
    // a result read once stays known after its page is taken down: a lost prediction cannot wait it out
    return had.length ? had[0].value['d'] : null;
}
// The football pages of the web app: a browser may not read the feed itself, so it comes
// through here. Only these four kinds of page, kept for a moment for everybody.
function rpcFeedGet(ctx, logger, nk, payload) {
    rxRequireUser(ctx);
    var path = String(rxParse(payload).path || '');
    var keep = path === 'matches.json' ? 60 : path === 'live/live.json' ? 10 : /^m\/\d{1,12}\.json$/.test(path) ? 20 : /^standings\/\d{1,6}\.json$/.test(path) ? 600 : 0;
    if (!keep)
        throw rxError(ERR.INVALID, 'no such page');
    var d = prFeed(ctx, nk, path, keep, function (x) { return x; }, 'raw_');
    if (!d)
        throw rxError(ERR.NOT_FOUND, 'not found');
    return JSON.stringify({ d: d });
}
function prMatches(ctx, nk) {
    var list = prFeed(ctx, nk, 'matches.json', 60, function (d) {
        return (d.matches || []).map(function (m) {
            return { id: String(m.id), lg: String(m.lg), ts: Number(m.ts) || 0, st: String(m.st || ''), h: { id: String(m.h.id || ''), n: m.h.ar || m.h.n || '', e: m.h.n || '' }, a: { id: String(m.a.id || ''), n: m.a.ar || m.a.n || '', e: m.a.n || '' } };
        });
    });
    if (!list)
        throw rxError(ERR.INTERNAL, 'matches are not available now');
    return list;
}
// The whistle closes a match: at its time in the list, or before it when the live scores already
// have it on.
function prStarted(ctx, nk, m) {
    if (m.st !== 'NS' || m.ts * 1000 <= Date.now())
        return true;
    if (m.ts * 1000 - Date.now() > 3 * 3600000)
        return false;
    var live = prFeed(ctx, nk, 'live/live.json', 10, function (d) {
        return { g: (d.games || d.matches || []).map(function (g) { return { ts: Number(g.ts) || 0, st: String(g.st || ''), h: String((g.h || {}).n || ''), a: String((g.a || {}).n || '') }; }) };
    }, 'on_');
    return !!live && live.g.some(function (g) {
        return (g.st === 'in' || g.st === 'post') && Math.abs(g.ts - m.ts) < 3 * 3600 && roSame(g.h, m.h.e) >= 0.5 && roSame(g.a, m.a.e) >= 0.5;
    });
}
function prMatch(ctx, nk, id) {
    var list = prMatches(ctx, nk);
    for (var i = 0; i < list.length; i++)
        if (list[i].id === id)
            return list[i];
    throw rxError(ERR.NOT_FOUND, 'match not found');
}
// The phone's own name for one press: the same press sent twice is one prediction.
function prRid(q, must) {
    var rid = String(q.rid || '');
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(rid))
        return rid;
    if (must || rid)
        throw rxError(ERR.INVALID, 'bad request number');
    return '';
}
function prAgain(nk, userId, id) {
    var had = nk.storageRead([{ collection: PR.LIST, key: id, userId: userId }]);
    return had.length ? JSON.stringify({ ok: true, again: true, points: prPoints(nk, userId).points, item: had[0].value }) : '';
}
// A match is looked up once it can be over (a development server may look at once).
function prOver(ctx) {
    return ctx.env && ctx.env['RIVALX_DEV'] === '1' && ctx.env['RIVALX_FEED_BASE'] ? 0 : 100 * 60000;
}
function prResult(ctx, nk, match) {
    var page = prFeed(ctx, nk, 'm/' + match + '.json', 120, function (d) { return { r: omResult(d) }; });
    return page ? page.r : null;
}
// The price a player gets: ours, a little lower where too many went the same way.
function prPriceNow(ctx, nk, m, market, pick, plain) {
    // names every object has ("constructor") are not markets, whatever a changed app sends
    if (!/^[a-z0-9_]{2,20}$/.test(market) || pick.length > 40 || ({}[market]) !== undefined || ({}[pick]) !== undefined)
        throw rxError(ERR.INVALID, 'no such pick');
    var price = prPriceBase(ctx, nk, m, market, pick);
    if (typeof price !== 'number' || !isFinite(price) || price <= 1)
        throw rxError(ERR.INVALID, 'no such pick');
    if (roOn(ctx) && roLeagueOf(ctx, nk, m))
        price = lmCut(price, lmSettings(nk).cut);
    if (!price)
        throw rxError(ERR.FAILED_PRECONDITION, 'no price from the bookmaker');
    if (plain)
        return price;
    var l = lmLoads(nk, [m.id]);
    return l.of[m.id] ? lmShade(price, l.of[m.id][market + '|' + pick] || 0, l.cap) : price;
}
function prPriceBase(ctx, nk, m, market, pick) {
    if (!/^\w+$/.test(m.lg))
        throw rxError(ERR.INVALID, 'bad league');
    if (roExactOn(ctx, nk))
        return roExact(ctx, nk, m, market, pick);
    var real = roOn(ctx) ? roMatch(ctx, nk, m, roLeagues(prMatches(ctx, nk)).length) : null;
    if (real) {
        var exact = real.x[market] && real.x[market][pick];
        var fitted = omPrice(omChance(market, pick, real.s[0], real.s[1]));
        if (exact || fitted)
            return exact || fitted;
        throw rxError(ERR.INVALID, 'no such pick');
    }
    var std = prFeed(ctx, nk, 'standings/' + m.lg + '.json', 1800, function (d) {
        return { groups: (d.groups || []).map(function (g) {
                return { rows: (g.rows || []).map(function (r) { return { id: r.id, p: r.p, gf: r.gf, ga: r.ga, gd: r.gd, pts: r.pts }; }) };
            }) };
    });
    var l = omStrength(m.id, m.h.id, m.a.id, std);
    var price = omPrice(omChance(market, pick, l[0], l[1]));
    if (!price)
        throw rxError(ERR.INVALID, 'no such pick');
    return price;
}
// Judges what can be judged for one player, and gives today's points.
function prCatchUp(ctx, logger, nk, userId, away) {
    var objs = nk.storageList(userId, PR.LIST, 100).objects || [];
    var now = Date.now();
    // still in review at the kick-off: it does not count, the points come back
    var late = objs.filter(function (o) { return o.value.status === 'review' && Number(o.value.ts) * 1000 <= now; });
    if (late.length) {
        late.forEach(function (o) { rvDecide(nk, userId, o.key, false, 'late'); });
        objs = nk.storageList(userId, PR.LIST, 100).objects || [];
    }
    var over = prOver(ctx);
    var asked = {};
    var fetched = 0;
    var result = function (match) {
        if (!(match in asked)) {
            if (fetched++ >= 8)
                return undefined; // the rest next time
            asked[match] = prResult(ctx, nk, match);
        }
        return asked[match];
    };
    var races = {};
    for (var i = 0; i < objs.length; i++) {
        var p = objs[i].value;
        var isRace = p.market.indexOf('race_') === 0;
        if (p.status !== 'open' || (!isRace && now < p.ts * 1000 + over))
            continue;
        if (isRace) {
            if (!(p.match in races)) {
                var found = rcRead(nk, p.match);
                races[p.match] = found ? found.race : null;
            }
        }
        var race = isRace ? races[p.match] : null;
        var r = isRace || p.legs ? null : result(p.match);
        if (r === undefined)
            continue;
        var slip = p.legs ? cpLook(p.legs, result, over) : false;
        var sum = p.legs ? cpJudge(p.legs, p.points) : null;
        if (sum && !sum.out && slip) {
            // some of its matches are over: shown so, nothing is paid yet
            try {
                nk.storageWrite([{ collection: PR.LIST, key: objs[i].key, userId: userId, value: p, version: objs[i].version, permissionRead: 1, permissionWrite: 0 }]);
            }
            catch (e) { }
            continue;
        }
        if (sum && sum.out === 'won') {
            p.price = sum.price; // without the matches that were not played
            p.pays = sum.pays;
        }
        var out = sum ? sum.out : isRace ? rcJudge(race, p.market, p.pick, p.ts) : r ? omJudge(p.market, p.pick, r) : now > p.ts * 1000 + 3 * 86400000 ? 'back' : '';
        if (!out)
            continue;
        p.status = out;
        if (r && r.h >= 0)
            p.score = r.h + ' - ' + r.a;
        if (race && race.st === 'done') {
            p.score = race.order.slice(0, 3).join(' · ');
            p.arr = rcArrival(race);
            if (!p.rno)
                p.rno = rcNo(race); // made before the receipts had it
            if (!p.track)
                p.track = race.track;
        }
        var pts = prPoints(nk, userId);
        var gain = out === 'won' ? p.pays : out === 'back' ? p.points : 0;
        try {
            // the verdict and its points in one write: never paid twice
            nk.storageWrite([
                { collection: PR.LIST, key: objs[i].key, userId: userId, value: p, version: objs[i].version, permissionRead: 1, permissionWrite: 0 },
                prPointsWrite(userId, pts.points + gain, pts.day, pts.version),
            ]);
        }
        catch (e) {
            p.status = 'open'; // another phone of the same player got there first
            continue;
        }
        rsSlip(nk, userId, p);
        if (out === 'won') {
            try {
                nk.leaderboardRecordWrite(PR.BOARD, userId, rxUsername(nk, userId), p.pays - p.points, 1);
            }
            catch (e) {
                logger.warn('points board: %s', String(e));
            }
        }
    }
    var gave = 0;
    var cur = prPoints(nk, userId);
    if (cur.day < prDay() && !away) { // the day's present waits for the player
        try {
            nk.storageWrite([prPointsWrite(userId, cur.points + PR.DAILY, prDay(), cur.version)]);
            gave = PR.DAILY;
            cur.points += PR.DAILY;
        }
        catch (e) {
            cur = prPoints(nk, userId);
        }
    }
    var list = [];
    for (var k = 0; k < objs.length; k++)
        list.push(objs[k].value);
    list.sort(function (x, y) { return y.at - x.at; });
    // only the newest are kept
    var old = objs.filter(function (o) { return o.value.status !== 'open' && o.value.status !== 'review'; }).sort(function (x, y) { return y.value.at - x.value.at; }).slice(60);
    if (old.length) {
        try {
            nk.storageDelete(old.map(function (o) { return { collection: PR.LIST, key: o.key, userId: userId }; }));
        }
        catch (e) { }
    }
    return { list: list, points: cur.points, gave: gave };
}
function rpcPredHome(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var c = prCatchUp(ctx, logger, nk, userId);
    try {
        lmSettle(ctx, nk, 'football', 2); // any visit reads the results, so they are known in time
    }
    catch (e) {
        logger.warn('settle: %s', String(e));
    }
    var top = [];
    try {
        var res = nk.leaderboardRecordsList(PR.BOARD, [userId], 10);
        var recs = (res && res.records) || [];
        for (var i = 0; i < recs.length; i++)
            top.push({ rank: Number(recs[i].rank), username: recs[i].username, points: Number(recs[i].score), hits: Number(recs[i].subscore), me: recs[i].ownerId === userId });
    }
    catch (e) { }
    return JSON.stringify({ points: c.points, gave: c.gave, daily: PR.DAILY, min: PR.MIN, single: CP.SINGLE, most: CP.MOST, open: lmOpen(nk), items: c.list.slice(0, 60), top: top });
}
function rpcPredQuote(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var m = prMatch(ctx, nk, String(req.match || ''));
    var c = prCatchUp(ctx, logger, nk, userId);
    return JSON.stringify({ price: prPriceNow(ctx, nk, m, String(req.market || ''), String(req.pick || '')), open: !prStarted(ctx, nk, m), points: c.points, min: PR.MIN, closed: !lmOpen(nk)['football'] });
}
function rpcPredPlace(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var rid = prRid(req, false), again = rid ? prAgain(nk, userId, rid) : '';
    if (again)
        return again;
    var points = Number(req.points);
    if (!(points >= PR.MIN) || points !== Math.floor(points))
        throw rxError(ERR.INVALID, 'the least is 10 points');
    lmRequireOpen(nk, 'football');
    var m = prMatch(ctx, nk, String(req.match || ''));
    if (prStarted(ctx, nk, m))
        throw rxError(ERR.FAILED_PRECONDITION, 'the match has started');
    var market = String(req.market || ''), pick = String(req.pick || '');
    var price = prPriceNow(ctx, nk, m, market, pick);
    // the player agreed to a price: a different one needs a new yes
    if (!(Math.abs(price - Number(req.price)) <= 0.0001))
        return JSON.stringify({ changed: true, price: price });
    var c = prCatchUp(ctx, logger, nk, userId);
    var open = c.list.filter(function (x) { return x.status === 'open' || x.status === 'review'; }).length;
    if (open >= PR.MAX_OPEN)
        throw rxError(ERR.FAILED_PRECONDITION, 'too many open predictions');
    var p = { id: rid || nk.uuidv4(), match: m.id, ts: m.ts, lg: m.lg, h: m.h.n, a: m.a.n, market: market, pick: pick, points: points, price: price, pays: Math.floor(points * price + 1e-6), status: 'open', at: Date.now() };
    return lmPlace(ctx, nk, logger, userId, p, 'football');
}
// Horse races for the free predictions. The staff enter a race and its runners from the public
// programme, and the finishing order after it is run. The prices here are a suggestion: the
// players set their own and take each other's calls in the arena (89_calls), never the house.
var RC = { LIST: 'races', KEEP_DAYS: 14 };
function rcNo(race) {
    var m = /^fr-\d+-r\d+c(\d+)$/.exec(race.id);
    return race.no || (m ? Number(m[1]) : 0);
}
function rcArrival(race) {
    if (!race || race.st !== 'done')
        return [];
    return race.order.map(function (n) { var r = rcRunner(race, n); return { n: n, h: r ? r.h : '', j: r ? r.j : '' }; });
}
function rcRead(nk, id) {
    if (!/^[a-z0-9-]{8,40}$/.test(id))
        return null;
    var r = nk.storageRead([{ collection: RC.LIST, key: id, userId: RX.SYSTEM_USER }]);
    return r.length ? { race: r[0].value, version: r[0].version } : null;
}
function rcWrite(nk, race, version) {
    try {
        nk.storageWrite([{ collection: RC.LIST, key: race.id, userId: RX.SYSTEM_USER, value: race, version: version, permissionRead: 0, permissionWrite: 0 }]);
    }
    catch (e) {
        throw rxError(ERR.ABORTED, 'the race changed meanwhile, open it again');
    }
}
function rcAll(nk) {
    var out = [], cursor = undefined;
    for (var page = 0; page < 8; page++) {
        var r = nk.storageList(RX.SYSTEM_USER, RC.LIST, 100, cursor);
        var objs = r.objects || [];
        for (var i = 0; i < objs.length; i++)
            out.push(objs[i].value);
        cursor = r.cursor;
        if (!cursor)
            break;
    }
    return out;
}
function rcRunner(race, n) {
    for (var i = 0; i < race.runners.length; i++)
        if (race.runners[i].n === n)
            return race.runners[i];
    return null;
}
function rcRunning(race) {
    var c = 0;
    for (var i = 0; i < race.runners.length; i++)
        if (!race.runners[i].out)
            c++;
    return c;
}
// How many places count, as at the French tote: three from eight runners, two from four.
function rcPlaces(race) {
    var n = rcRunning(race);
    return n >= 8 ? 3 : n >= 4 ? 2 : 0;
}
// How strong a horse looks from its last results, newest first, as the French programme writes
// them: 1a = first, 0a = tenth or later, Da = disqualified, (25) = the year before.
function rcStrength(form) {
    var t = String(form || '').replace(/\(\d+\)/g, ' ').match(/(\d+|[A-Z])[a-z]/g) || [];
    var worth = [0.8, 5, 3.6, 3, 2.4, 2, 1.6, 1.3, 1.1, 1];
    var sum = 1.8, w = 1, k = 1;
    for (var i = 0; i < t.length && i < 7; i++) {
        var x = t[i].substr(0, t[i].length - 1), n = Number(x);
        sum += k * (x === '' || isNaN(n) ? 0.9 : n >= 10 ? 0.8 : worth[n]);
        w += k;
        k *= 0.78;
    }
    return Math.pow(sum / w, 1.7);
}
// Every running horse's win and place price. A price typed by the staff is used as it is; the
// others are the app's own, from the last results. Nine tenths of the chance is paid.
function rcPrices(race) {
    var out = {};
    var k = rcPlaces(race), run = race.runners.filter(function (r) { return !r.out; });
    if (run.length < 2)
        return out;
    var fit = function (v) { return Math.min(100, Math.max(1.05, Math.round(v * 100) / 100)); };
    var real = function (v) { return Math.min(1000, Math.max(1.05, Math.round(v * 100) / 100)); }; // a market's own price is not cut at 100
    var str = run.map(function (r) { return rcStrength(r.f || ''); });
    var sum = 0, soft = 0;
    for (var i = 0; i < str.length; i++)
        sum += str[i];
    for (var j = 0; j < str.length; j++)
        soft += Math.pow(str[j] / sum, 0.8);
    for (var m = 0; m < run.length; m++) {
        var typed = run[m].p > 1, share = str[m] / sum;
        var win = typed ? real(run[m].p) : fit(0.9 / share);
        // among the first [t]
        var top = function (t) { return Math.min(win, typed ? real(1 + (run[m].p - 1) / (t + 1)) : fit(0.9 / Math.min(0.85, (t * Math.pow(share, 0.8)) / soft))); };
        var five = run.length >= 5;
        out[run[m].n] = { win: win, place: k ? top(k) : 0, top2: five ? top(2) : 0, top3: five ? Math.min(top(2), top(3)) : 0 };
    }
    return out;
}
var RC_MARKETS = {
    race_win: { k: 1, top: 1, ord: true, min: 2, back: 0.9 },
    race_place: { k: 1, top: 3, ord: false, min: 4, back: 0.9 },
    race_top2: { k: 1, top: 2, ord: false, min: 5, back: 0.9 },
    race_top3: { k: 1, top: 3, ord: false, min: 5, back: 0.9 },
    race_exacta: { k: 2, top: 2, ord: true, min: 3, back: 0.85 },
    race_quinella: { k: 2, top: 2, ord: false, min: 4, back: 0.85 },
    race_couplace: { k: 2, top: 3, ord: false, min: 8, back: 0.85 },
    race_2of4: { k: 2, top: 4, ord: false, min: 10, back: 0.85 },
    race_tierce: { k: 3, top: 3, ord: true, min: 5, back: 0.8 },
    race_trio: { k: 3, top: 3, ord: false, min: 5, back: 0.8 },
    race_superfecta: { k: 4, top: 4, ord: true, min: 8, back: 0.75 },
    race_quarte: { k: 4, top: 4, ord: false, min: 8, back: 0.75 },
    race_quinte: { k: 5, top: 5, ord: false, min: 10, back: 0.75 },
    race_duel: { k: 2, top: 0, ord: true, min: 2, back: 0.9 }, // the first chosen arrives before the second
    race_parity: { k: 0, top: 1, ord: false, min: 4, back: 0.9 }, // the winner's number: odd | even
};
var RC_CAP = 1000; // the highest price of a combination
function rcOpenMarkets(race) {
    var n = rcRunning(race), out = [];
    for (var id in RC_MARKETS)
        if (n >= RC_MARKETS[id].min)
            out.push(id);
    return out;
}
// Each running horse's chance to win. A typed price counts as the staff's view of it.
function rcShares(race) {
    var run = race.runners.filter(function (r) { return !r.out; });
    var str = run.map(function (r) { return rcStrength(r.f || ''); });
    var all = 0, typed = 0, rest = 0;
    for (var i = 0; i < str.length; i++)
        all += str[i];
    var raw = run.map(function (r, k) { return r.p > 1 ? 0.9 / r.p : str[k] / all; });
    for (var j = 0; j < raw.length; j++)
        if (run[j].p > 1)
            typed += raw[j];
        else
            rest += raw[j];
    // the typed chances stay, the others share what is left of the whole
    var left = rest ? Math.max(0.05, 1 - typed) / rest : 1, sum = 0;
    for (var k = 0; k < raw.length; k++) {
        if (!(run[k].p > 1))
            raw[k] *= left;
        sum += raw[k];
    }
    var out = {};
    for (var m = 0; m < raw.length; m++)
        out[run[m].n] = raw[m] / sum;
    return out;
}
// The chance that exactly these horses arrive first, in this order.
function rcOrder(p) {
    var c = 1, left = 1;
    for (var i = 0; i < p.length; i++) {
        c *= p[i] / Math.max(1e-9, left);
        left -= p[i];
    }
    return c;
}
// The same in any order.
function rcAnyOrder(p) {
    if (p.length < 2)
        return rcOrder(p);
    var sum = 0;
    var walk = function (chance, left, rest) {
        if (!rest.length) {
            sum += chance;
            return;
        }
        for (var i = 0; i < rest.length; i++)
            walk((chance * rest[i]) / Math.max(1e-9, left), left - rest[i], rest.slice(0, i).concat(rest.slice(i + 1)));
    };
    walk(1, 1, p);
    return sum;
}
// Reads a choice: the horses as the market keeps them ("7-3-1", smallest first when the order
// does not count), or 'odd' / 'even'. Empty when it is not a choice of this market.
function rcPick(race, market, pick) {
    var m = RC_MARKETS[market];
    if (!m || rcRunning(race) < m.min)
        return '';
    if (!m.k)
        return pick === 'odd' || pick === 'even' ? pick : '';
    var l = String(pick).split('-').map(Number);
    if (l.length !== m.k)
        return '';
    for (var i = 0; i < l.length; i++) {
        var r = rcRunner(race, l[i]);
        if (!r || r.out || l.indexOf(l[i]) !== i)
            return '';
    }
    if (!m.ord)
        l.sort(function (a, b) { return a - b; });
    return l.join('-');
}
// The price of a choice already read by rcPick; 0 when there is none.
function rcPrice(race, market, pick) {
    var m = RC_MARKETS[market];
    if (!m || !pick)
        return 0;
    if (market === 'race_win' || market === 'race_place' || market === 'race_top2' || market === 'race_top3') {
        var one = rcPrices(race)[pick];
        return !one ? 0 : market === 'race_win' ? one.win : market === 'race_place' ? one.place : market === 'race_top2' ? one.top2 : one.top3;
    }
    var share = rcShares(race), c = 0;
    if (!m.k) {
        for (var n in share)
            if ((Number(n) % 2 === 1) === (pick === 'odd'))
                c += share[n];
    }
    else {
        var ns = pick.split('-');
        var p = ns.map(function (x) { return share[x]; });
        if (market === 'race_duel')
            c = p[0] / (p[0] + p[1]);
        else if (m.ord)
            c = rcOrder(p);
        else if (m.k === m.top)
            c = rcAnyOrder(p);
        else {
            // two horses among the first three or four: every company they can have
            var others = [];
            for (var o in share)
                if (ns.indexOf(o) < 0)
                    others.push(share[o]);
            for (var i = 0; i < others.length; i++) {
                if (m.top === 3)
                    c += rcAnyOrder([p[0], p[1], others[i]]);
                else
                    for (var j = i + 1; j < others.length; j++)
                        c += rcAnyOrder([p[0], p[1], others[i], others[j]]);
            }
        }
    }
    if (!(c > 0))
        return 0;
    return Math.min(RC_CAP, Math.max(1.05, Math.round((m.back / Math.min(1, c)) * 100) / 100));
}
// won | lost | back, or '' while the race has no result.
function rcJudge(race, market, pick, ts) {
    var late = Date.now() > ts * 1000 + 3 * 86400000;
    if (!race)
        return late ? 'back' : '';
    if (race.st === 'void')
        return 'back';
    var ns = pick === 'odd' || pick === 'even' ? [] : pick.split('-').map(Number);
    for (var i = 0; i < ns.length; i++) {
        var r = rcRunner(race, ns[i]);
        if (!r || r.out)
            return 'back';
    }
    if (race.st !== 'done')
        return late ? 'back' : '';
    var order = race.order;
    if (!ns.length)
        return (order[0] % 2 === 1) === (pick === 'odd') ? 'won' : 'lost';
    var at = ns.map(function (n) { return order.indexOf(n); });
    if (market === 'race_duel') {
        if (at[0] < 0 && at[1] < 0)
            return 'back'; // neither is in the written order
        return at[1] < 0 || (at[0] >= 0 && at[0] < at[1]) ? 'won' : 'lost';
    }
    var placed = /^race_place(\d)$/.exec(market);
    var m = placed ? { k: 1, top: Number(placed[1]), ord: false } : RC_MARKETS[market];
    if (!m)
        return 'back';
    var good = true, short = false;
    for (var j = 0; j < at.length; j++) {
        if (at[j] < 0 && order.length < m.top)
            short = true; // the written order is too short to say
        else if (m.ord ? at[j] !== j : at[j] < 0 || at[j] >= m.top)
            good = false;
    }
    return !good ? 'lost' : short ? 'back' : 'won';
}
function rcPublic(race) {
    var price = rcPrices(race);
    return {
        id: race.id, no: rcNo(race), land: race.land || (race.id.indexOf('fr-') === 0 ? 'fr' : ''), px: race.px || '', name: race.name, track: race.track, kind: race.kind, dist: race.dist, ts: race.ts, st: race.st, order: race.order, places: rcPlaces(race),
        surf: race.surf || '', rope: race.rope || '', purse: race.purse || 0, markets: race.st === 'open' ? rcOpenMarkets(race) : [],
        runners: race.runners.map(function (r) { var x = price[r.n]; return { n: r.n, h: r.h, j: r.j, f: r.f || '', out: !!r.out, win: x ? x.win : 0, place: x ? x.place : 0, top2: x ? x.top2 : 0, top3: x ? x.top3 : 0 }; }),
    };
}
// A race the data service lists before anybody has priced it, with no form to work a price out
// from, would show every horse at the same made-up price: it waits until the first real one.
function rcPriced(race) {
    return !race.feed || race.st !== 'open' || race.runners.some(function (r) { return r.p > 1 || !!r.f; });
}
function rpcRacesHome(ctx, logger, nk, payload) {
    rxRequireUser(ctx);
    rcFeed(ctx, nk, logger);
    var since = Math.floor(Date.now() / 1000) - 2 * 86400;
    var list = rcAll(nk).filter(function (r) { return !r.hidden && r.ts > since && rcPriced(r); });
    list.sort(function (a, b) { return a.ts - b.ts; });
    return JSON.stringify({ races: list.map(rcPublic), open: lmOpen(nk)['race'] });
}
// The race, market and choice of a request; 'horse' is what the first version of the page sends.
function rcAsked(nk, req) {
    var got = rcRead(nk, String(req.race || ''));
    if (!got || got.race.hidden)
        throw rxError(ERR.NOT_FOUND, 'race not found');
    if (got.race.st !== 'open' || got.race.ts * 1000 <= Date.now())
        throw rxError(ERR.FAILED_PRECONDITION, 'the race has started');
    var market = String(req.market || '');
    var pick = rcPick(got.race, market, req.pick !== undefined ? req.pick : req.horse);
    var price = rcPrice(got.race, market, pick);
    if (!price)
        throw rxError(ERR.INVALID, 'no such pick');
    return { race: got.race, market: market, pick: pick, price: price };
}
function rpcRaceQuote(ctx, logger, nk, payload) {
    rxRequireUser(ctx);
    var q = rcAsked(nk, rxParse(payload));
    return JSON.stringify({ price: q.price, pick: q.pick });
}
// The house takes no side in the races any more: a prediction goes to the arena (call_create)
// and stands only against the players who accept it. Kept to tell the older apps so.
function rpcRacePlace(ctx, logger, nk, payload) {
    rxRequireUser(ctx);
    throw rxError(ERR.FAILED_PRECONDITION, 'race predictions are made in the arena');
}
// ---------------------------------------------------------------- the staff's side
function rpcAdminRaces(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'content');
    rcFeed(ctx, nk, logger);
    var list = rcAll(nk).filter(function (r) { return !r.hidden; });
    list.sort(function (a, b) { return b.ts - a.ts; });
    return JSON.stringify({ races: list });
}
function rpcAdminRaceSave(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'content');
    var q = rxParse(payload);
    var text = function (v, most) { return String(v || '').replace(/[<>]/g, '').trim().substr(0, most); };
    var had = q.id ? rcRead(nk, String(q.id)) : null;
    if (q.id && !had)
        throw rxError(ERR.NOT_FOUND, 'race not found');
    if (had && (had.race.st !== 'open' || had.race.ts * 1000 <= Date.now()))
        throw rxError(ERR.FAILED_PRECONDITION, 'the race has started');
    var name = text(q.name, 60), ts = Math.floor(Number(q.ts));
    if (name.length < 2)
        throw rxError(ERR.INVALID, 'race needs a name');
    if (!(ts * 1000 > Date.now()) || ts * 1000 > Date.now() + 60 * 86400000)
        throw rxError(ERR.INVALID, 'race time must be ahead');
    var runners = [];
    var seen = {};
    var rows = Array.isArray(q.runners) ? q.runners : [];
    for (var i = 0; i < rows.length; i++) {
        var n = Number(rows[i].n), h = text(rows[i].h, 40), p = Number(rows[i].p) || 0;
        if (!(n >= 1 && n <= 40) || n !== Math.floor(n) || seen[n] || !h)
            throw rxError(ERR.INVALID, 'race runner ' + (i + 1) + ' is not right');
        if (p && !(p > 1 && p <= 1000))
            throw rxError(ERR.INVALID, 'race runner ' + (i + 1) + ' is not right');
        seen[n] = true;
        runners.push({ n: n, h: h, j: text(rows[i].j, 40), p: p, f: text(rows[i].f, 40), out: !!rows[i].out });
    }
    // a horse someone may have picked never vanishes: it is marked as not running
    if (had)
        for (var k = 0; k < had.race.runners.length; k++) {
            var was = had.race.runners[k];
            if (!seen[was.n])
                runners.push({ n: was.n, h: was.h, j: was.j, p: was.p, f: was.f, out: true });
        }
    runners.sort(function (a, b) { return a.n - b.n; });
    var race = { id: had ? had.race.id : nk.uuidv4(), name: name, track: text(q.track, 40), kind: ['trot', 'mount', 'jump'].indexOf(q.kind) >= 0 ? q.kind : 'flat', surf: ['grass', 'sand', 'fiber', 'cinder'].indexOf(q.surf) >= 0 ? q.surf : '', rope: q.rope === 'left' || q.rope === 'right' ? q.rope : '', purse: Math.max(0, Math.min(99999999, Math.floor(Number(q.purse) || 0))), dist: Math.max(0, Math.min(10000, Math.floor(Number(q.dist) || 0))), ts: ts, runners: runners, st: 'open', order: [], no: Math.max(0, Math.min(99, Math.floor(Number(q.no) || (had ? rcNo(had.race) : 0)))) };
    if (rcRunning(race) < 2 || runners.length > 40)
        throw rxError(ERR.INVALID, 'race needs two runners');
    rcWrite(nk, race, had ? had.version : '*');
    adAudit(nk, ctx, 'race', { note: (had ? 'edit ' : 'add ') + name });
    var old = Math.floor(Date.now() / 1000) - RC.KEEP_DAYS * 86400;
    var gone = rcAll(nk).filter(function (r) { return r.ts < old; });
    if (gone.length)
        nk.storageDelete(gone.map(function (r) { return { collection: RC.LIST, key: r.id, userId: RX.SYSTEM_USER }; }));
    return JSON.stringify({ race: race });
}
// Writes the order of arrival, which is final, and settles the calls between players at once.
function rcFinish(nk, logger, race, version, given) {
    var order = [];
    for (var i = 0; i < given.length; i++) {
        var r = rcRunner(race, Number(given[i]));
        if (!r || r.out || order.indexOf(r.n) >= 0)
            throw rxError(ERR.INVALID, 'race order is not right');
        order.push(r.n);
    }
    if (order.length < Math.min(3, rcRunning(race)))
        throw rxError(ERR.INVALID, 'race order is not right');
    race.st = 'done';
    race.order = order;
    rcWrite(nk, race, version);
    clSweep(nk, logger);
}
function rpcAdminRaceResult(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'content');
    var q = rxParse(payload);
    var had = rcRead(nk, String(q.id || ''));
    if (!had)
        throw rxError(ERR.NOT_FOUND, 'race not found');
    var race = had.race;
    if (q.cancel) {
        if (race.st === 'done')
            throw rxError(ERR.FAILED_PRECONDITION, 'race result is final');
        race.st = 'void';
        race.hidden = !!q.hide;
    }
    else {
        if (race.st !== 'open')
            throw rxError(ERR.FAILED_PRECONDITION, 'race result is final');
        if (race.ts * 1000 > Date.now())
            throw rxError(ERR.FAILED_PRECONDITION, 'race has not started yet');
        rcFinish(nk, logger, race, had.version, Array.isArray(q.order) ? q.order : []);
    }
    if (q.cancel) {
        rcWrite(nk, race, had.version);
        clSweep(nk, logger); // the calls between players are settled at once
    }
    adAudit(nk, ctx, 'race', { note: (race.st === 'void' ? 'cancel ' : 'result ' + race.order.join('-') + ' ') + race.name });
    return JSON.stringify({ race: race });
}
// The day's races from a file outside the app and the server, so races, horses taken out,
// prices and results reach every phone without a new version or a restart. Whoever provides
// the data only has to write this file; the app never knows where it comes from.
//   { races: [{ id, no, name, land, track, kind, surf, rope, purse, dist, ts, px, order,
//               runners: ["number|horse|jockey|last results|win price|out"] }] }
// A race the staff edited by hand is theirs: the file then only brings its result.
var RCF = { URL: 'https://totv.online/races.json', EVERY: 90 };
function rcFeed(ctx, nk, logger) {
    psFeed(ctx, nk, logger);
    if (nk.localcacheGet('rc_feed', 0))
        return;
    var env = ctx.env || {}, dev = env['RIVALX_DEV'] === '1' && env['RIVALX_FEED_BASE'];
    nk.localcachePut('rc_feed', 1, dev ? 1 : RCF.EVERY);
    try {
        var res = nk.httpRequest(dev ? env['RIVALX_FEED_BASE'] + '/races.json' : RCF.URL + '?b=' + Math.floor(Date.now() / 60000), 'get', {}, '', 5000);
        if (res.code !== 200)
            return;
        var rows = JSON.parse(res.body).races || [];
    }
    catch (e) {
        logger.warn('races file: %s', String(e.message || e));
        return;
    }
    for (var i = 0; i < rows.length && i < 300; i++) {
        try {
            rcFeedOne(nk, logger, rows[i]);
        }
        catch (e) {
            logger.warn('race %s: %s', String(rows[i] && rows[i].id), String(e.message || e));
        }
    }
}
function rcFeedOne(nk, logger, q, live) {
    var id = String(q.id || ''), ts = Math.floor(Number(q.ts)), now = Date.now();
    if (!/^[a-z0-9-]{8,40}$/.test(id) || !(ts > 0))
        throw new Error('bad id or time');
    var text = function (v, most) { return String(v || '').replace(/[<>]/g, '').trim().substr(0, most); };
    var had = rcRead(nk, id);
    if (had && had.race.st !== 'open')
        return;
    var order = (Array.isArray(q.order) ? q.order : []).map(Number);
    if (!had && (ts * 1000 <= now - 6 * 3600000 || (ts * 1000 <= now && !order.length)))
        return;
    // the first card of the app has no prices of anybody: the real ones take its place
    var plain = live && had && !had.race.runners.some(function (r) { return r.p > 0; });
    if ((!had || had.race.feed || plain) && !(had && had.race.ts * 1000 <= now)) {
        var seen = {};
        var runners = (q.runners || []).map(function (l) {
            var f = String(l).split('|'), n = Number(f[0]);
            if (!(n >= 1 && n <= 40) || seen[n] || !f[1])
                throw new Error('bad runner ' + l);
            seen[n] = true;
            var p = Number(f[4]) || 0;
            return { n: n, h: text(f[1], 40), j: text(f[2], 40), f: text(f[3], 60), p: p > 1 && p <= 1000 ? p : 0, out: f[5] === 'out' };
        });
        if (had)
            had.race.runners.forEach(function (r) { if (!seen[r.n])
                runners.push({ n: r.n, h: r.h, j: r.j, p: r.p, f: r.f, out: true }); });
        var race = {
            id: id, no: Math.floor(Number(q.no)) || 0, name: text(q.name, 60), land: text(q.land, 2), track: text(q.track, 40), kind: ['trot', 'mount', 'jump'].indexOf(q.kind) >= 0 ? q.kind : 'flat',
            surf: ['grass', 'sand', 'fiber', 'cinder'].indexOf(q.surf) >= 0 ? q.surf : '', rope: q.rope === 'left' || q.rope === 'right' ? q.rope : '', purse: Math.floor(Number(q.purse)) || 0, dist: Math.floor(Number(q.dist)) || 0,
            ts: ts, runners: runners, st: 'open', order: [], px: text(q.px, 20), feed: true,
        };
        if (!race.name || rcRunning(race) < 2)
            throw new Error('needs a name and two runners');
        if (!had || JSON.stringify(had.race) !== JSON.stringify(race)) {
            rcWrite(nk, race, had ? had.version : '*');
            had = rcRead(nk, id);
        }
    }
    if (had && order.length && had.race.ts * 1000 <= now)
        rcFinish(nk, logger, had.race, had.version, order);
}
// The French card with the tote's own prices and the official results, from PulseScore (a data
// service with a key), never from PMU's site. Off until PULSESCORE_KEY is set on the server.
// PMU's win price moves with the money until the off; PulseScore passes it on as EW.decimal and
// the morning reference as markets[0].decimal.
var PS = {
    BASE: 'https://api.pulsescore.net/api/pmu/horse-racing',
    MONTH: 500, // requests of the free plan; PULSESCORE_MONTH on the server says another
    KINDS: { ATTELE: 'trot', MONTE: 'mount', PLAT: 'flat', HAIE: 'jump', HAIES: 'jump', STEEPLECHASE: 'jump', STEEPLE: 'jump', CROSS: 'jump' },
};
// Seconds between two questions so a month's requests last: a racing day is ten hours, two
// thirds of the questions are for prices and one third for results.
function psEvery(month) {
    var day = Math.max(1, month / 31);
    return { card: Math.max(65, Math.round(36000 / (day * 0.65))), results: Math.max(300, Math.round(36000 / (day * 0.35))) };
}
function psTitle(v) {
    var t = String(v || '').replace(/[|<>]/g, ' ').replace(/\s+/g, ' ').trim();
    var up = t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s.'’-])([a-zà-ÿ])/g, function (all, a, b) { return a + b.toUpperCase(); }) : t;
    return up.replace(/ (De|Du|Des|La|Le|Les|Et|En|Aux?|Sur)(?= )/g, function (w) { return w.toLowerCase(); }).replace(/ D(['’])/g, ' d$1');
}
function psId(id) {
    var m = /^(\d\d)(\d\d)(\d{4})-R(\d+)-C(\d+)$/.exec(String(id || ''));
    return m ? 'fr-' + m[3] + m[2] + m[1] + '-r' + m[4] + 'c' + m[5] : '';
}
// Paris wall time as HH:MM (summer time runs between the last Sundays of March and October).
function psParis(now) {
    var y = new Date(now).getUTCFullYear();
    var turn = function (month) { var d = new Date(Date.UTC(y, month, 31, 1)); return d.getTime() - d.getUTCDay() * 86400000; };
    var d = new Date(now + (now >= turn(2) && now < turn(9) ? 2 : 1) * 3600000);
    return ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2);
}
// One race of the service as a row of the races file; null when it is not one we show. What the
// service does not say (last results, distance, ground) stays as it was.
function psRow(r, had, now) {
    var id = psId(r && r.id), ts = Math.floor(Date.parse(r && r.startDate) / 1000);
    if (!id || String(r.country).toUpperCase() !== 'FR' || !(ts * 1000 > now) || r.settled === true || !Array.isArray(r.horses))
        return null;
    var m = /^(?:\d\d?:\d\d\s+)?(.+?)\s+-\s+(.+?)(?:\s*\(([^)]*)\))?$/.exec(String(r.name || ''));
    var kind = m && m[3] ? PS.KINDS[m[3].toUpperCase().split(/[\s_]/).pop()] : '', priced = 0;
    var rows = r.horses.map(function (h) {
        var n = Number(h.number), was = had ? rcRunner(had, n) : null, name = psTitle(h.name);
        var same = was && was.h.toUpperCase().replace(/[^A-Z]/g, '') === String(h.name || '').toUpperCase().replace(/[^A-Z]/g, '');
        var live = Number(h.EW && h.EW.decimal), ref = Number(h.markets && h.markets[0] && h.markets[0].decimal);
        var out = h.active === false || h.active === 'false';
        var p = live > 1 ? live : ref > 1 ? ref : same && was ? was.p : 0;
        if (p > 1 && !out)
            priced++;
        return [n, same && was ? was.h : name, psTitle(h.jockey), same && was ? was.f || '' : '', p > 1 ? Math.min(1000, p) : '', out ? 'out' : ''].join('|');
    });
    return {
        id: id, name: had && had.name ? had.name : psTitle(m ? m[2] : r.name), land: 'fr', track: had && had.track ? had.track : psTitle(m ? m[1] : ''),
        kind: kind || (had ? had.kind : 'flat'), surf: had ? had.surf : '', rope: had ? had.rope : '', purse: had ? had.purse : 0, dist: had ? had.dist : 0,
        ts: ts, px: priced ? 'PMU ' + psParis(now) : '', runners: rows,
    };
}
function psAsk(ctx, nk, logger, path) {
    var env = ctx.env || {}, dev = env['RIVALX_DEV'] === '1' && env['RIVALX_FEED_BASE'];
    var res = nk.httpRequest((dev ? env['RIVALX_FEED_BASE'] + '/ps' : PS.BASE) + path, 'get', { 'x-secret': env['PULSESCORE_KEY'] }, '', 8000);
    if (res.code !== 200)
        throw new Error('PulseScore answered ' + res.code + ' ' + String(res.body || '').substr(0, 160));
    return JSON.parse(res.body);
}
function psFeed(ctx, nk, logger) {
    var env = ctx.env || {};
    if (!env['PULSESCORE_KEY'] || nk.localcacheGet('ps_feed', 0))
        return;
    var dev = env['RIVALX_DEV'] === '1' && env['RIVALX_FEED_BASE'], now = Date.now();
    nk.localcachePut('ps_feed', 1, dev ? 1 : 20);
    var every = dev ? { card: 1, results: 1 } : psEvery(Number(env['PULSESCORE_MONTH']) || PS.MONTH);
    var read = nk.storageRead([{ collection: PR.FEED_CACHE, key: 'ps_state', userId: RX.SYSTEM_USER }]);
    var st = read.length ? read[0].value : {}, card = Number(st.card) || 0, results = Number(st.results) || 0;
    var all = rcAll(nk), waits = false, soon = false;
    for (var i = 0; i < all.length; i++) {
        if (all[i].st !== 'open' || all[i].id.indexOf('fr-') !== 0)
            continue;
        var gone = now - all[i].ts * 1000;
        if (gone < 0 && gone > -4 * 3600000)
            soon = true;
        if (gone > (dev ? 0 : 22 * 60000) && gone < 2 * 86400000)
            waits = true;
    }
    // far from any race the card is asked for a few times a day only
    var wantCard = now - card >= (soon ? every.card : Math.max(every.card, dev ? 1 : 4 * 3600)) * 1000;
    var wantResults = waits && now - results >= every.results * 1000;
    if (!wantCard && !wantResults)
        return;
    try {
        nk.storageWrite([{ collection: PR.FEED_CACHE, key: 'ps_state', userId: RX.SYSTEM_USER, value: { card: wantCard ? now : card, results: wantResults ? now : results }, version: read.length ? read[0].version : '*', permissionRead: 0, permissionWrite: 0 }]);
    }
    catch (e) {
        return; // another visit is asking
    }
    if (wantCard) {
        try {
            var races = psAsk(ctx, nk, logger, '/races?page=1&limit=100').races || [], shown = 0, priced = 0;
            for (var j = 0; j < races.length; j++) {
                try {
                    var id = psId(races[j].id), was = id ? rcRead(nk, id) : null;
                    var row = psRow(races[j], was ? was.race : null, now);
                    if (!row)
                        continue;
                    rcFeedOne(nk, logger, row, true);
                    shown++;
                    if (row.px)
                        priced++;
                }
                catch (e) {
                    logger.warn('race %s: %s', String(races[j] && races[j].id), String(e.message || e));
                }
            }
            logger.info('PMU card: %d races, %d French ones ahead, %d with prices', races.length, shown, priced);
        }
        catch (e) {
            logger.warn('PMU card: %s', String(e.message || e));
        }
    }
    if (wantResults) {
        try {
            var a = psAsk(ctx, nk, logger, '/results?country=FR&page=1&limit=100'), done = a.results || a.data || [];
            for (var k = 0; k < done.length; k++) {
                try {
                    psResult(nk, logger, done[k]);
                }
                catch (e) {
                    logger.warn('result %s: %s', String(done[k] && done[k].id), String(e.message || e));
                }
            }
        }
        catch (e) {
            logger.warn('PMU results: %s', String(e.message || e));
        }
    }
}
function psResult(nk, logger, q) {
    var id = psId(q && q.id), order = [];
    if (!id || q.definitive !== true || !Array.isArray(q.ordreArrivee))
        return;
    q.ordreArrivee.forEach(function (place) { (Array.isArray(place) ? place : [place]).forEach(function (n) { order.push(Number(n)); }); });
    var had = rcRead(nk, id);
    if (!order.length || !had || had.race.st !== 'open' || had.race.ts * 1000 > Date.now())
        return;
    var race = JSON.parse(JSON.stringify(had.race)); // a horse that did not start gives its picks back
    (q.horses || []).forEach(function (h) { var r = rcRunner(race, Number(h.number)); if (r && h.nonRunner === true)
        r.out = true; });
    rcFinish(nk, logger, race, had.version, order);
}
// The races of Saturday 26 December 2026 at Vincennes and Chantilly, from the public French
// programme. Written once; the staff change them and enter their results like any other race.
function rcSeed(nk) {
    var add = function (id, name, track, kind, surf, rope, purse, dist, hour, min, rows) {
        var ts = Date.UTC(2026, 11, 26, hour, min) / 1000;
        if (ts * 1000 <= Date.now())
            return;
        var race = { id: 'fr-20261226-' + id, name: name, track: track, kind: kind, surf: surf, rope: rope, purse: purse, dist: dist, ts: ts, st: 'open', order: [], runners: rows.map(function (l) {
                var f = l.split('|');
                return { n: Number(f[0]), h: f[1], j: f[2], p: 0, f: f[3], out: false };
            }) };
        try {
            // '*' = only when it is not there yet
            nk.storageWrite([{ collection: RC.LIST, key: race.id, userId: RX.SYSTEM_USER, value: race, version: '*', permissionRead: 0, permissionWrite: 0 }]);
        }
        catch (e) { }
    };
    add("r3c1", "Prix du Bois de la Coharde", "Chantilly", "flat", "fiber", "right", 31100, 1400, 10, 53, [
        "1|Takavor|D. Provost|7p1p1p1p2p",
        "2|Suleo|T. Bachelot|4p3p2p1p",
        "3|Persian Mirage|L. Roussel|1p",
        "4|Alpsee|A. Lemaitre|1p1p5p3p7p",
        "5|Petite Vagabonde|P. Bazire|1p2p5p3p",
        "6|Szechuan|C. Belmont|5p",
        "7|Hombre Vertical|A. Crastus|4p5p5p5p5p",
    ]);
    add("r3c2", "Prix du Château du Héron Blanc", "Chantilly", "flat", "fiber", "right", 24700, 1600, 11, 28, [
        "1|Shazani|E. Hardouin|4p1p1p3p2p",
        "2|Serie|A. Lemaitre|5p4p3p1p",
        "3|Quasar|P. Bazire|7p5p4p5p9p",
        "4|Saidi El Fal|L. Plommee|6p2p2p6p6p",
        "5|Bolkhov|J. Claudic|1p2p1p1p1p",
        "6|Olympic Message|T. Trullier|2p4p2p2p3p",
        "7|Charengo|T. Bachelot|3p9p1p9p6p",
        "8|Chills|J. Moisan|5p2p1p0p",
        "9|Celenta|J. Marien|9p",
        "10|Tsuki|A. Crastus|6p0p4p4p",
    ]);
    add("r3c3", "Prix du Salon d'Orléans", "Chantilly", "flat", "fiber", "right", 27400, 1900, 12, 3, [
        "1|Lord Sioux|P. Remoue|",
        "2|Ruled Britannia|H. Lebouc|",
        "3|Abbaye Grey|T. Trullier|",
        "4|Lamiral Song|A. Lemaitre|",
        "5|Speedrace|E. Corallo|",
        "6|Le Guelwar|H. Boutin|",
        "7|Aqueduc|B. Kalysbek Uulu|",
        "8|Reconnu|J. Moutard|",
        "9|Melnick|T. Bachelot|",
    ]);
    add("r3c4", "Prix du Cabinet des Dessins", "Chantilly", "flat", "fiber", "right", 27400, 1900, 12, 40, [
        "1|My Little Darling|J. Moisan|",
        "2|Crakotte|G. Bon|",
        "3|The First Time|L. Boisseau|",
        "4|Made By Victor|P. Bazire|",
        "5|Red Way|J. Moutard|",
        "6|Ixia Jode|C. Belmont|",
        "7|Tela Marinera|E. Corallo|",
        "8|Murzim|S. Pasquier|",
        "9|Goldi|P. Cheyer|",
        "10|Avalight|J. Claudic|",
    ]);
    add("r1c1", "Prix de Sautron", "Vincennes", "mount", "cinder", "left", 36000, 2175, 12, 23, [
        "1|Lucky de Pommeray|R. Vilault|DaDmDm4aDa",
        "2|Le Diable Blanc|F. Desmigneux|Dm1mDaDmDm",
        "3|Lego des Brouets|A. Collette|5mDa6a1m",
        "4|Larpent Celeste|A. Abrivard|0a2m4a5a4m",
        "5|L'Aigle Pass|Guillaume Martin|8aDaDm6aDa",
        "6|Ladislas du Canet|B. Rochard|Da3m4m3m1m",
        "7|Le Grand Massif|Th. Dromigny|DaDa0aDaDa",
        "8|Labrax du Sky|P. Ph. Ploquin|6m0a0a9aDa",
        "9|Loviou Josselyn|M. Mottier|DmDm6m1mDm",
        "10|Lindor de L'Avre|A. Lamy|4a1a4aDa9a",
        "11|Looking du Caieu|L. Piton|5m4m7a1m1m",
        "12|Laclos|J. Y. Ricart|6aAm0a5a7a",
    ]);
    add("r1c2", "Prix du Merlerault", "Vincennes", "trot", "cinder", "left", 62000, 2175, 12, 58, [
        "1|Naturale Mag|M. Abrivard|4a5a5a5a4a",
        "2|Novato Bello|A. Abrivard|3a7aDa1a3a",
        "3|Namour Dab|D. Bonne|1aDa2a9a",
        "4|Nice Boy Bourbon|P. Ph. Ploquin|3a3a3a2a1a",
        "5|Niosco Red|B. Rochard|1a1a0a1a2a",
        "6|Nelson de Busset|B. Rouer|DaDaDaDaDa",
        "7|Nantus d'Avignere|Y. Lebourgeois|6a2a7a5a5a",
        "8|Nabad du Rocher|A. Collette|2a6aDa1a1a",
        "9|Nice To See You|G. Gelormini|9a4a2a6a0a",
        "10|Neptune de Jean|E. Raffin|1a1a7a1a2a",
        "11|Nobel Venesi|E. De Jesus|4a3a6a6a6a",
        "12|Niky Elde|A. Barrier|1aDa4a9a6a",
    ]);
    add("r1c3", "Prix de Limay", "Vincennes", "mount", "cinder", "left", 46000, 2700, 13, 33, [
        "1|Fede Jet|A. Abrivard|7a4a7aDa5a",
        "2|Lisa Mi For Clara|Mlle E. Callier|3m1m7mDa3m",
        "3|Liouba James|P. Ph. Ploquin|DmDm4m0a3m",
        "4|Havana Heaven|B. Rochard|0a0a7a1a5a",
        "5|Lylou des Thuyas|P. Y. Verva|0aDa4a7a7a",
        "6|Lacienda Flash|J. Y. Ricart|2a3a4a0a5m",
        "7|Liberty Pat|M. Mottier|5aDaDa3aDa",
        "8|Lavalloise Girl|E. Raffin|1mDmDaDm0a",
        "9|Lili|Guillaume Martin|5m0a1m3m0a",
    ]);
    add("r1c4", "Prix de Strasbourg", "Vincennes", "trot", "cinder", "left", 75000, 2700, 14, 15, [
        "1|Ioupy Tolleville|F. Ouvrie|8a4a6a7a8a",
        "2|I Still Loving You|A. Abrivard|3a6a3aDa1a",
        "3|Heureux de Fleur|Y. Lebourgeois|5a2a6a0a1a",
        "4|Guerrier Castelets|L. Guénet|8a1a9a5a3a",
        "5|Imperator d'Ela|R. Vilault|5a5a1a4a0a",
        "6|Gino Viva|J. Rijn|2a3a7aDa0a",
        "7|Illusion Jipad|P.-P. Ploquin|Da6a0aDa0a",
        "8|Iléo Pierji|A. Barrier|2a1aDa3a2a",
        "9|In Red|G. Gelormini|0a9a4a3a7a",
        "10|Headscott|E. Raffin|0a0a3a2aDa",
        "11|Hannah|J. Raffestin|8m6m0a6a9a",
        "12|Iron du Gers|J.-M. Bazire|0a0a1a0a6a",
        "13|Gala de Crennes|F. Nivard|6a4a0a9a0a",
        "14|Hamilton du Ham|C. Martens|1a0a4aDaDa",
    ]);
    add("r1c5", "Prix de Lectoure", "Vincennes", "trot", "cinder", "left", 46000, 2850, 14, 50, [
        "1|Ker de Toues|G. A. Pou Pou|0a4a0a8a",
        "2|Item Buissonay|B. Rouer|4a3m7m9a3a",
        "3|Icare du Faouet|J. Ch. Piton|7m3m4m9m1m",
        "4|Kidam du Metz|D. Brohier|1a0a8aDa2a",
        "5|Kitaliano Algref|B. Rochard|2a1a8a7a1a",
        "6|Javlar|F. Ouvrie|Da0a0a5aDa",
        "7|Kool du Chatelet|Th. Dromigny|7a5a7a0a9a",
        "8|Kimmajo|E. Raffin|2a1a1a0a2a",
        "9|Kaid Del Green|P. Ph. Ploquin|4a2a4a0a1a",
        "10|Kaiser Turgot|Y. Lebourgeois|4a2aDa6a6a",
        "11|Keepsake Mossa|R. Vilault|1aDaDaDa0a",
        "12|Kracker Piya|A. Collette|2a0a0a0a2a",
        "13|Kingston de Blary|D. Bonne|Da0a0a5a2a",
        "14|Hyper Haufor|A. Abrivard|Da7a4a0a1a",
        "15|Kiss Atout|C. Mesnil|2a1aDa6a1a",
        "16|Kismet|M. Abrivard|Da5a1a0aDa",
    ]);
    add("r1c6", "Prix Jules Lemonnier", "Vincennes", "mount", "cinder", "left", 120000, 2175, 15, 25, [
        "1|Joshua Peji|D. Bonne|1m8aDa7aDm",
        "2|Idylle Express|M. Mottier|1a6a9a6a1a",
        "3|Invictus Madiba|A. Collette|0a5a0a2a3a",
        "4|Horatius d'Ela|P.-Y. Verva|7aDaDa6a0a",
        "5|Jango Vici|F. Desmigneux|0a7a1a9a7a",
        "6|Kapaula de l'Epine|A. Lamy|4m4m0a6m5m",
        "7|Horchestro|B. Chauve-Laffay|Dm9a5a4a2a",
        "8|Jean Balthazar|V. Saussaye|0m0a0a8m8m",
        "9|Impala de Val|B. Rochard|1m2m1m1m1m",
        "10|Ina du Rib|J.-L. Dersoir|6m0a0a0a0a",
        "11|Idéale du Chêne|P.-P. Ploquin|2m5m0m2m3m",
    ]);
    add("r1c7", "Prix de Chalais", "Vincennes", "trot", "cinder", "left", 53000, 2700, 16, 0, [
        "1|Litchi Bam|Guillaume Martin|6a3a3a9a4a",
        "2|Luxe d'Erable|D. Bonne|4a8aDaDa1a",
        "3|Lodestar|M. Goetz|1a0a9a0aDa",
        "4|Le Meteque|A. Pillon|9a4a8aDa5a",
        "5|Lynx du Saptel|P. Y. Verva|5a3a1a2a2a",
        "6|Laussac du Buisson|F. Nivard|7a2a4a0a9a",
        "7|Lukari de Fontaine|M. Mottier|Da1a2a1a2a",
        "8|Liquidateur|A. Abrivard|Da0a3aDaDa",
        "9|Let It Snow|A. Barrier|3a1a7a0a0a",
        "10|Lordius|Th. Dromigny|4a6a1a3a5a",
        "11|Le Touquet|C. Mesnil|7a4a3a3a1a",
        "12|Loyal du Choquel|A. Collette|6a4a5a0a8a",
        "13|Luciano Vredebest|E. Raffin|Ta1a1a9a0a",
        "14|L'Atoll|B. Rochard|Da4aDaDa5a",
        "15|Last des Brousses|P. Ph. Ploquin|1aDaDa7a6a",
        "16|Loquidy|Y. Lebourgeois|Da4a0a1a1a",
    ]);
    add("r1c8", "Prix de Pierrefonds", "Vincennes", "trot", "cinder", "left", 46000, 2175, 16, 35, [
        "1|Misslady du Viclau|P. Ph. Ploquin|4a6a5a5a5a",
        "2|Masai Mara|A. Barrier|8a6a4a6a2a",
        "3|Mostra de Chanlecy|A. Abrivard|0a2a1a1a3a",
        "4|My Save Quick|E. Raffin|7aDm5a3a0a",
        "5|Maia Jiel|M. Mottier|3a7aDaDa4a",
        "6|Macana Monnerie|B. Rochard|9a0a0a1a",
        "7|Moorea de Chanlecy|M. Dujmic|3a8a7a4a7a",
        "8|Metidja|A. Collette|8a3a3a8a7a",
        "9|My Qualita Piya|F. Nivard|7a0a5a6a3a",
    ]);
    add("r1c9", "Prix de Châtel-Censoir", "Vincennes", "trot", "cinder", "left", 36000, 2700, 17, 10, [
        "1|Louna d'Or|R. Hemery|7a8a8a0a9a",
        "2|L'Ile d'Haufor|A. Abrivard|4a0a8a9a9a",
        "3|Laura de Touchyvon|A. Angot|3a5a1a1a8a",
        "4|Lily Pom Mix|M. Mottier|Da5a4a8a5a",
        "5|Lucrece Haufor|D. Bonne|2a0a0a4aDa",
        "6|Lovely des Brouets|F. Giard|Da6a3aDaDa",
        "7|Ligue Mesloise|P. Belloche|Da4aDa1aDa",
        "8|Ladies Moire|F. Desmigneux|2a2a1aDaDa",
        "9|La Joconde|B. Rochard|Da2aDa4a3a",
        "10|Lazulite Gede|A. Pillon|0a0a3a2a9a",
        "11|Lady Ducale|Y. Lebourgeois|0aDa6a4a1a",
        "12|Linkia des Apres|M. Potier|5a4a6a7a3a",
        "13|L'Idole Dry|J. M. Bazire|6a5a2a4aDa",
        "14|Lady Starlight|A. Barrier|4a9aDm8a0a",
        "15|Lolly Star|E. Raffin|0a7a6a8a2a",
    ]);
}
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
    },
};
function roWords(name) {
    var plain = { á: 'a', à: 'a', â: 'a', ã: 'a', ä: 'a', å: 'a', ç: 'c', é: 'e', è: 'e', ê: 'e', ë: 'e', í: 'i', î: 'i', ï: 'i', ñ: 'n', ó: 'o', ô: 'o', õ: 'o', ö: 'o', ø: 'o', ú: 'u', ü: 'u', ş: 's', š: 's', ž: 'z', ć: 'c', č: 'c', ğ: 'g', ı: 'i', ß: 's' };
    var out = '';
    var low = name.toLowerCase();
    for (var i = 0; i < low.length; i++)
        out += plain[low[i]] || low[i];
    return out.replace(/[^a-z0-9]+/g, ' ').split(' ').filter(function (w) { return w.length > 1 && !/^(fc|afc|cf|ac|sc|as|ss|cd|ud|rc|sv|vfb|vfl|tsg|bsc|club|and|de|the|calcio|\d+)$/.test(w); });
}
// 0..1: how much of two names is the same
function roSame(a, b) {
    var x = roWords(a), y = roWords(b);
    if (!x.length || !y.length)
        return 0;
    var hit = 0;
    for (var i = 0; i < x.length; i++)
        for (var j = 0; j < y.length; j++)
            if (x[i] === y[j] || (Math.min(x[i].length, y[j].length) >= 4 && (x[i].indexOf(y[j]) === 0 || y[j].indexOf(x[i]) === 0))) {
                hit++;
                break;
            }
    return hit / Math.max(x.length, y.length);
}
function roFind(list, m) {
    var best = null, top = 0;
    for (var i = 0; i < list.length; i++) {
        if (Math.abs(list[i].t - m.ts) > 3 * 3600)
            continue;
        var h = roSame(list[i].h, m.h.e || m.h.n), a = roSame(list[i].a, m.a.e || m.a.n);
        if (h > 0 && a > 0 && h + a > top) {
            top = h + a;
            best = list[i];
        }
    }
    return best;
}
// The expected goals whose result and goals chances are closest to the real ones.
function roFit(res, line, over) {
    function miss(lh, la) {
        var ph = [], pa = [];
        for (var i = 0; i <= 9; i++) {
            ph.push(omPois(lh, i));
            pa.push(omPois(la, i));
        }
        var w = 0, d = 0, l = 0;
        var tot = [];
        for (var t = 0; t <= 18; t++)
            tot.push(0);
        for (var h = 0; h <= 9; h++)
            for (var a = 0; a <= 9; a++) {
                var p = ph[h] * pa[a];
                if (h > a)
                    w += p;
                else if (h === a)
                    d += p;
                else
                    l += p;
                tot[h + a] += p;
            }
        var e = (w - res[0]) * (w - res[0]) + 0.5 * (d - res[1]) * (d - res[1]) + (l - res[2]) * (l - res[2]);
        if (line > 0) {
            var up = function (L) {
                var o = 0, same = 0;
                for (var k = 0; k <= 18; k++) {
                    if (k > L)
                        o += tot[k];
                    else if (k === L)
                        same += tot[k];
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
        if (!moved)
            step /= 2;
    }
    return [Math.round(lh * 1000) / 1000, Math.round(la * 1000) / 1000];
}
// Puts one market of the service under the names the app has for it. What has no exact twin
// among our markets is left out.
function roPut(x, mk, home, away) {
    var key = String(mk.key);
    function set(market, pick, v) {
        if (!omPicks(market).some(function (p) { return p.k === pick; }))
            return;
        if (!x[market])
            x[market] = {};
        x[market][pick] = v;
    }
    (mk.outcomes || []).forEach(function (o) {
        var v = Number(o.price), name = String(o.name || ''), low = name.toLowerCase(), l = Number(o.point);
        if (!(v > 1))
            return;
        var side = name === home ? 'Home' : name === away ? 'Away' : low === 'draw' ? 'Draw' : '';
        var line = (low === 'over' ? 'Over ' : low === 'under' ? 'Under ' : '') + l;
        if (key === 'h2h') {
            if (side)
                set('1x2', side, v);
        }
        else if (key === 'h2h_3_way_h1') {
            if (side)
                set('h1_1x2', side, v);
        }
        else if (key === 'h2h_3_way_h2') {
            if (side)
                set('h2_1x2', side, v);
        }
        else if (key === 'draw_no_bet') {
            if (side)
                set('dnb', side, v);
        }
        else if (key === 'btts')
            set('btts', low === 'yes' ? 'Yes' : low === 'no' ? 'No' : '', v);
        else if (key === 'double_chance') {
            var h = low.indexOf(home.toLowerCase()) !== -1 || /\bhome\b/.test(low) || low === '1x' || low === '12';
            var a = low.indexOf(away.toLowerCase()) !== -1 || /\baway\b/.test(low) || low === 'x2' || low === '12';
            var d = /\bdraw\b/.test(low) || low === '1x' || low === 'x2';
            if ((h ? 1 : 0) + (a ? 1 : 0) + (d ? 1 : 0) === 2)
                set('dc', !a ? '1X' : !h ? 'X2' : '12', v);
        }
        else if (key === 'alternate_spreads') {
            if (side && side !== 'Draw')
                set('hcp', (side === 'Home' ? '1' : '2') + ' (' + (l > 0 ? '+' : '') + l + ')', v);
        }
        else if (key === 'totals' || key === 'alternate_totals')
            set(l % 1 === 0 ? 'atotal' : 'total', line, v);
        else if (key === 'alternate_totals_h1')
            set('h1_total', line, v);
        else if (key === 'alternate_totals_h2')
            set('h2_total', line, v);
        else if (key === 'alternate_team_totals') {
            var n = String(o.description || '') === home ? '1' : String(o.description || '') === away ? '2' : '';
            if (n)
                set((l % 1 === 0 ? 'atotal' : 'total') + n, line, v);
        }
    });
}
// The bookmaker still offers it, as far as the service says.
function roAlive(mk) {
    var seen = typeof mk.last_update === 'number' ? mk.last_update : mk.last_update ? Math.floor(Date.parse(mk.last_update) / 1000) : 0;
    return !seen || Date.now() / 1000 - seen < RO.GONE;
}
// The service's answer for one league, made small.
function roRead(events) {
    var out = [];
    for (var i = 0; i < (events || []).length; i++) {
        var ev = events[i];
        var books = (ev.bookmakers || []).filter(function (b) { return b.key === RO.BOOK; });
        if (!books.length)
            continue;
        var p = {};
        var over = 0, under = 0, line = 0;
        var alive = (books[0].markets || []).filter(roAlive);
        alive.forEach(function (mk) {
            (mk.outcomes || []).forEach(function (o) {
                var v = Number(o.price);
                if (!(v > 1))
                    return;
                if (mk.key === 'h2h')
                    p[o.name === ev.home_team ? 'Home' : o.name === ev.away_team ? 'Away' : 'Draw'] = v;
                if (mk.key === 'totals') {
                    line = Number(o.point) || 0;
                    if (o.name === 'Over')
                        over = v;
                    else
                        under = v;
                }
            });
        });
        if (!p['Home'] || !p['Draw'] || !p['Away'])
            continue;
        var sum = 1 / p['Home'] + 1 / p['Draw'] + 1 / p['Away'];
        var goals = line > 0 && over > 1 && under > 1;
        var x = {};
        alive.forEach(function (mk) { roPut(x, mk, String(ev.home_team), String(ev.away_team)); });
        out.push({
            id: String(ev.id || ''),
            t: typeof ev.commence_time === 'number' ? ev.commence_time : Math.floor(Date.parse(ev.commence_time) / 1000),
            h: String(ev.home_team), a: String(ev.away_team), x: x,
            s: roFit([1 / p['Home'] / sum, 1 / p['Draw'] / sum, 1 / p['Away'] / sum], goals ? line : 0, goals ? 1 / over / (1 / over + 1 / under) : 0),
        });
    }
    return out;
}
function roQuota(v) {
    var day = Math.floor(Date.now() / 86400000), q = { left: 500, day: day, start: 500 };
    if (!v || new Date(Number(v.at)).getUTCMonth() !== new Date().getUTCMonth())
        return q;
    q.left = Number(v.left);
    q.start = Number(v.day) === day ? Number(v.start) : q.left;
    return q;
}
function roMayPress(q) {
    if (q.left >= RO.RICH)
        return true;
    var d = new Date(), end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    return q.left >= RO.COST && q.start - q.left < Math.max(10, (3 * q.start) / Math.ceil((end - d.getTime()) / 86400000));
}
// Seconds between two questions about one league, so the credits last until the month ends.
function roEvery(left, leagues, now) {
    var d = new Date(now);
    var end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    if (left < RO.COST)
        return 21600;
    return Math.round(omClamp(((end - now) / 1000) * RO.COST * Math.max(1, leagues) / (left * 0.95), 60, 21600));
}
function roOn(ctx) {
    return !!(ctx.env && ctx.env['ODDS_API_KEY']);
}
function roLeague(ctx, nk, lg, leagues, press) {
    var none = { got: 0, d: [] };
    var sport = RO.SPORTS[lg];
    if (!roOn(ctx) || !sport)
        return none;
    var now = Date.now();
    var read = nk.storageRead([
        { collection: PR.FEED_CACHE, key: 'ro_' + lg, userId: RX.SYSTEM_USER },
        { collection: PR.FEED_CACHE, key: 'ro_quota', userId: RX.SYSTEM_USER },
    ]);
    var had = null, version = '*', quota = roQuota(null);
    for (var i = 0; i < read.length; i++) {
        if (read[i].key === 'ro_quota') {
            quota = roQuota(read[i].value);
        }
        else {
            had = read[i].value;
            version = read[i].version;
        }
    }
    var left = quota.left;
    // prices nobody could renew for half a day are not real any more
    var old = had && now - Number(had.got) < 12 * 3600000 ? { got: Number(had.got), d: had.d } : none;
    // a player at a price gets a new one after a minute, whatever the plan's pace is
    var due = !had || now >= Number(had.next) || (press && now - Number(had.got) >= RO.RENEW * 1000 && now - Number(had.tried || 0) >= 20000 && roMayPress(quota));
    if (!due)
        return old;
    function keep(next, got, d, v) {
        var w = { collection: PR.FEED_CACHE, key: 'ro_' + lg, userId: RX.SYSTEM_USER, value: { next: next, got: got, d: d, tried: now }, permissionRead: 0, permissionWrite: 0 };
        if (v)
            w.version = v;
        nk.storageWrite([w]);
    }
    try {
        keep(now + 20000, old.got, old.d, version); // one player's visit asks; the others use what is here
    }
    catch (e) {
        return old;
    }
    var env = ctx.env;
    var base = env['RIVALX_DEV'] === '1' && env['RIVALX_ODDS_BASE'] ? env['RIVALX_ODDS_BASE'] : RO.BASE;
    try {
        var res = nk.httpRequest(base + '/sports/' + sport + '/odds/?bookmakers=' + RO.BOOK + '&markets=h2h,totals&oddsFormat=decimal&dateFormat=unix', 'get', { 'x-api-key': env['ODDS_API_KEY'] }, '', 7000);
        var hs = res.headers;
        for (var k in hs) {
            if (k.toLowerCase() !== 'x-requests-remaining')
                continue;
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
    }
    catch (e) { }
    keep(now + 300000, old.got, old.d); // refused or not answered: again in five minutes
    return old;
}
function roLeagues(list) {
    var out = [];
    for (var i = 0; i < list.length; i++)
        if (list[i].st === 'NS' && list[i].ts * 1000 > Date.now() && RO.SPORTS[list[i].lg] && rxIndexOf(out, list[i].lg) === -1)
            out.push(list[i].lg);
    return out;
}
function roMatch(ctx, nk, m, leagues) {
    return roOn(ctx) ? roFind(roLeague(ctx, nk, m.lg, leagues).d, m) : null;
}
// The other markets of one match, asked for when a player opens it.
function roMore(ctx, nk, lg, id, home, away) {
    var now = Date.now(), key = 'rm_' + id, had = null, version = '*', left = 0;
    if (!/^\w+$/.test(id))
        return { got: 0, x: {} };
    var read = nk.storageRead([
        { collection: PR.FEED_CACHE, key: key, userId: RX.SYSTEM_USER },
        { collection: PR.FEED_CACHE, key: 'ro_quota', userId: RX.SYSTEM_USER },
    ]);
    for (var i = 0; i < read.length; i++) {
        if (read[i].key === 'ro_quota')
            left = Number(read[i].value['left']);
        else {
            had = read[i].value;
            version = read[i].version;
        }
    }
    var old = had ? { got: Number(had.got), x: had.x } : { got: 0, x: {} };
    if (left < RO.RICH || (had && (now - old.got < RO.RENEW * 1000 || now - Number(had.tried) < 20000)))
        return old;
    function keep(got, x, v) {
        var w = { collection: PR.FEED_CACHE, key: key, userId: RX.SYSTEM_USER, value: { got: got, x: x, tried: now }, permissionRead: 0, permissionWrite: 0 };
        if (v)
            w.version = v;
        nk.storageWrite([w]);
    }
    try {
        keep(old.got, old.x, version); // one player's visit asks; the others use what is here
    }
    catch (e) {
        return old;
    }
    var env = ctx.env, base = env['RIVALX_DEV'] === '1' && env['RIVALX_ODDS_BASE'] ? env['RIVALX_ODDS_BASE'] : RO.BASE;
    try {
        var res = nk.httpRequest(base + '/sports/' + RO.SPORTS[lg] + '/events/' + id + '/odds?bookmakers=' + RO.BOOK + '&markets=' + RO.MORE + '&oddsFormat=decimal&dateFormat=unix', 'get', { 'x-api-key': env['ODDS_API_KEY'] }, '', 7000);
        if (res.code !== 200)
            return old;
        var x = {};
        (JSON.parse(res.body).bookmakers || []).forEach(function (b) {
            if (b.key === RO.BOOK)
                (b.markets || []).filter(roAlive).forEach(function (mk) { roPut(x, mk, home, away); });
        });
        keep(now, x);
        return { got: now, x: x };
    }
    catch (e) { }
    return old;
}
function roExactOn(ctx, nk) {
    return roOn(ctx) && lmSettings(nk).exact;
}
// 1xBet's own price of a choice, no older than two minutes, digit for digit; else nothing is taken.
function roExact(ctx, nk, m, market, pick) {
    var l = roLeague(ctx, nk, m.lg, 1, true), r = roFind(l.d, m), now = Date.now();
    if (!r)
        throw rxError(ERR.FAILED_PRECONDITION, 'no price from the bookmaker');
    if (r.x[market] && r.x[market][pick]) {
        if (now - l.got > RO.FRESH * 1000)
            throw rxError(ERR.FAILED_PRECONDITION, 'the price is not fresh');
        return r.x[market][pick];
    }
    var more = roMore(ctx, nk, m.lg, r.id, r.h, r.a);
    if (!more.x[market] || !more.x[market][pick])
        throw rxError(ERR.FAILED_PRECONDITION, 'no price from the bookmaker');
    if (now - more.got > RO.FRESH * 1000)
        throw rxError(ERR.FAILED_PRECONDITION, 'the price is not fresh');
    return more.x[market][pick];
}
function roRich(nk) {
    var r = nk.storageRead([{ collection: PR.FEED_CACHE, key: 'ro_quota', userId: RX.SYSTEM_USER }]);
    return roQuota(r.length ? r[0].value : null).left >= RO.RICH;
}
// Is this match sold at the bookmaker's prices (and not at the app's own)?
function roLeagueOf(ctx, nk, m) {
    return roExactOn(ctx, nk) || !!roMatch(ctx, nk, m, roLeagues(prMatches(ctx, nk)).length);
}
// The shown prices are cut like the ones that are taken, and go down where many went, exactly as the ones that are taken.
function roShadeAll(nk, list, fitted) {
    var l = lmLoads(nk, list.map(function (i) { return i.id; })), less = lmSettings(nk).cut;
    list.forEach(function (it) {
        for (var mk in it.x)
            for (var pk in it.x[mk]) {
                it.x[mk][pk] = lmCut(it.x[mk][pk], less);
                if (!it.x[mk][pk])
                    delete it.x[mk][pk];
            }
        for (var key in l.of[it.id] || {}) {
            var cut = key.indexOf('|'), market = key.substr(0, cut), pick = key.substr(cut + 1);
            var was = (it.x[market] && it.x[market][pick]) || (fitted ? lmCut(omPrice(omChance(market, pick, it.s[0], it.s[1])), less) : 0);
            if (!was || lmShade(was, l.of[it.id][key], l.cap) === was)
                continue;
            it.x[market] = it.x[market] || {};
            it.x[market][pick] = lmShade(was, l.of[it.id][key], l.cap);
        }
    });
}
// {match}: every price of one match, while its page is open. Only what can be played now.
function rpcOddsMatch(ctx, logger, nk, payload) {
    rxRequireUser(ctx);
    if (!roOn(ctx))
        return JSON.stringify({ on: false, exact: false, at: 0, x: {} });
    var m = prMatch(ctx, nk, String(rxParse(payload).match || '')), exact = roExactOn(ctx, nk), now = Date.now();
    if (m.st !== 'NS' || m.ts * 1000 <= now || !RO.SPORTS[m.lg])
        return JSON.stringify({ on: true, exact: exact, at: 0, x: {} });
    // with few credits an open page only shows the last prices; a press on one renews it
    var rich = roRich(nk);
    var l = roLeague(ctx, nk, m.lg, 1, exact && rich), r = roFind(l.d, m), x = {};
    if (r) {
        var more = roMore(ctx, nk, m.lg, r.id, r.h, r.a), k;
        if (now - more.got <= RO.FRESH * 1000)
            for (k in more.x)
                x[k] = more.x[k];
        if (!exact || !rich || now - l.got <= RO.FRESH * 1000)
            for (k in r.x) {
                x[k] = x[k] || {};
                for (var p in r.x[k])
                    x[k][p] = r.x[k][p];
            }
    }
    if (r)
        roShadeAll(nk, [{ id: m.id, s: r.s, x: x }], !exact);
    return JSON.stringify({ on: true, exact: exact, at: l.got, s: r ? r.s : null, x: x });
}
// Every coming match that has real prices, for the football pages.
function rpcOddsLive(ctx, logger, nk, payload) {
    rxRequireUser(ctx);
    var items = {};
    var at = 0;
    if (roOn(ctx)) {
        var list = prMatches(ctx, nk);
        var lgs = roLeagues(list);
        var by = {};
        for (var i = 0; i < lgs.length; i++) {
            var l = roLeague(ctx, nk, lgs[i], lgs.length);
            by[lgs[i]] = l.d;
            at = Math.max(at, l.got);
        }
        for (var j = 0; j < list.length; j++) {
            if (list[j].st !== 'NS' || !by[list[j].lg])
                continue;
            var r = roFind(by[list[j].lg], list[j]);
            if (r)
                items[list[j].id] = { s: r.s, x: r.x };
        }
    }
    var exact = roExactOn(ctx, nk), shown = [];
    for (var id in items)
        shown.push({ id: id, s: items[id].s, x: items[id].x });
    if (shown.length)
        roShadeAll(nk, shown, !exact);
    return JSON.stringify({ on: roOn(ctx), exact: exact, cut: lmSettings(nk).cut, at: at, items: items });
}
// The results: every slip is judged by the server's own clock, also while its player is away,
// and the player hears what came of it, with the number of the slip. The page of results and
// winners is read from the same slips; nothing is written twice.
var RS = { CLOCK: 'rx_clock', DAYS: 3, NOTE_SLIP: 140, NOTE_PRIZE: 141, SEEN: 'news' };
// The number printed on a slip: the same one the app draws.
function rsNo(p) {
    var at = String(Math.floor(p.at)), sum = 0;
    while (at.length < 10)
        at = '0' + at;
    for (var i = 0; i < p.id.length; i++)
        sum += p.id.charCodeAt(i);
    return at.slice(-10) + (sum % 10);
}
function rsWhat(p) {
    if (p.legs)
        return 'قسيمة من ' + p.legs.length + ' مباريات';
    if (p.market.indexOf('race_') === 0)
        return (p.h ? p.h + '، ' : '') + p.a;
    return p.score ? p.h + ' ' + p.score + ' ' + p.a : p.h + ' × ' + p.a;
}
// What a slip's player reads, on the phone and in the list of notices. s: status, points, pays, no, what.
function rsText(c) {
    var on = 'بطاقة رقم ' + c.no, what = c.what ? '\n' + c.what : '';
    switch (c.status) {
        case 'won':
            return { title: 'مبروك، بطاقتك ربحت', body: 'أضفنا ' + rxNum(c.pays) + ' نقطة إلى رصيدك من ' + on + what };
        case 'lost':
            return { title: 'ظهرت نتيجة بطاقتك', body: on + ' لم تربح هذه المرة' + what };
        case 'open':
            return { title: 'بطاقتك مقبولة', body: on + ' بانتظار النتيجة' + what };
    }
    var why = { price: 'تغيّر السعر', limit: 'تجاوزت الحد المسموح', match: 'خطأ في بيانات المباراة', late: 'لم تُراجع قبل البداية', refused: 'لم تقبلها الإدارة', nobody: 'لم يقبل أحد تحديك' };
    return { title: 'رجعت نقاطك', body: 'أعدنا ' + rxNum(c.points) + ' نقطة إلى رصيدك من ' + on + (why[c.why] ? '، ' + why[c.why] : '') + what };
}
// Never in the way of the verdict, which is already written.
function rsTell(nk, userId, c) {
    try {
        var t = rsText(c);
        c['title'] = t.title;
        c['body'] = t.body;
        rxNotify(nk, userId, 'slip', c, RS.NOTE_SLIP, null, true);
    }
    catch (e) { }
}
function rsSlip(nk, userId, p) {
    rsTell(nk, userId, { id: p.id, no: rsNo(p), status: p.status, points: p.points, pays: p.status === 'won' ? p.pays : p.status === 'back' ? p.points : 0, what: rsWhat(p), why: p.note || p.why || '' });
}
// Both sides of a horse call, once it is judged.
function rsCall(nk, c, verdict, race) {
    clSlips(c, verdict, race).forEach(function (x) {
        var s = x.slip, asked = Number(s.asked) || 0;
        if (['won', 'lost', 'back'].indexOf(s.status) < 0)
            return;
        var alone = s.mine && !s.points;
        rsTell(nk, x.u, { id: s.id, no: s.no, status: s.status, points: s.points || asked, pays: s.status === 'won' ? s.pays : s.status === 'back' ? s.points || asked : 0, what: (c.h ? c.h + '، ' : '') + c.rname, why: alone ? 'nobody' : '' });
    });
}
// A game for dinars: the prize, or the stake that came back.
function rsGame(nk, ch, winnerId) {
    if (!(ch.stake > 0))
        return;
    try {
        var game = String(ch.game), no = String(ch.id).replace(/-/g, '').substr(0, 8).toUpperCase();
        (ctLoad(nk).value['games'] || []).forEach(function (g) { if (g.id === ch.game && g.name_ar)
            game = String(g.name_ar); });
        [ch.creatorId, ch.opponentId].forEach(function (u) {
            if (!u || (winnerId && u !== winnerId) || botIsBot(nk, u))
                return;
            var rival = u === ch.creatorId ? ch.opponentName : ch.creatorName, amount = winnerId ? rxPrize(ch.stake, 2) : ch.stake;
            rxNotify(nk, u, 'prize', {
                id: ch.id, no: no, amount: amount, status: winnerId ? 'won' : 'back',
                title: winnerId ? 'مبروك، ربحت ' + game : 'رجع مبلغك',
                body: (winnerId ? 'أضفنا ' : 'أعدنا ') + rxNum(amount) + ' د.ع إلى رصيدك من ' + game + (rival ? ' ضد ' + rival : '') + '، بطاقة رقم ' + no,
            }, RS.NOTE_PRIZE, null, true);
        });
    }
    catch (e) { }
}
// ---------------------------------------------------------------- the clock
// The next moment something can be judged is kept in memory: while nothing waits, the clock does
// not touch the database at all.
function rsSoon(nk, at) {
    var due = Number(nk.localcacheGet('rs_due', 0)) || 0;
    if (due && at < due)
        nk.localcachePut('rs_due', at);
}
// Every two minutes, from the reset of an empty board: the runtime has no other timer.
// Challenges judged by the players' own reports: time decides even when nobody opens them, and
// the team hears of the ones that need a referee.
function rsLate(ctx, logger, nk) {
    var due = chFind(nk, "value->>'status' = 'live' AND COALESCE(value->>'matchId', '') = '' AND (value->>'reportDeadline')::bigint < $1", [Date.now()], 50);
    for (var i = 0; i < due.length; i++) {
        try {
            var ch = chApply(nk, logger, due[i].ch, due[i].version);
            if (ch.status === 'disputed')
                alTell(ctx, nk, logger, 'dispute', 'نتيجة تحتاج قرارك', ch.creatorName + ' و ' + ch.opponentName + ': واحد فقط كتب النتيجة، مباراة بـ ' + alMoney(ch.stake), ch.stake);
        }
        catch (e) {
            logger.warn('late challenge %s: %s', due[i].ch.id, String(e.message || e));
        }
    }
}
// In-app matches (dice, domino, tawla, cards) hold both stakes in escrow while they run. A server
// restart or a wedged match can leave a challenge 'live' with the money held and nobody to finish
// it. rpcActiveMatch frees these when a player opens the app; this frees them on the clock too, so
// the money never stays held just because no one reopened.
// Challenges nobody joined are the other half: the player closed the app or the invited friend
// never answered, and the entry stayed held for ever.
function rsStuck(ctx, logger, nk, awayMs) {
    var freed = 0;
    var returned = 0;
    var live = chFind(nk, "value->>'status' = 'live' AND COALESCE(value->>'matchId', '') <> ''", [], 200);
    for (var i = 0; i < live.length; i++) {
        try {
            var stake = Number(live[i].ch.stake) || 0;
            var ch = chApply(nk, logger, live[i].ch, live[i].version);
            if (ch.status !== 'live') {
                freed++;
                returned += stake * 2;
            }
        }
        catch (e) {
            logger.warn('stuck match %s: %s', live[i].ch.id, String(e.message || e));
        }
    }
    var open = chFind(nk, "value->>'status' = 'open' AND (value->>'createdAt')::bigint < $1", [Date.now() - awayMs], 200);
    for (var o = 0; o < open.length; o++) {
        var c = open[o].ch;
        try {
            if (chAway(nk, c.id) < awayMs)
                continue;
            chCancel(nk, c, open[o].version, 'server:left_waiting');
            freed++;
            returned += Number(c.stake) || 0;
            if (c.stake > 0)
                rxNotify(nk, c.creatorId, 'unjoined', { id: c.id, amount: c.stake }, 104, null, true);
        }
        catch (e) {
            logger.warn('waiting challenge %s: %s', c.id, String(e.message || e));
        }
    }
    if (freed)
        logger.info('freed %d held entr(ies), returned %d', freed, returned);
    return { freed: freed, returned: returned };
}
// The treasurer's button: the same sweep at once (a player away for a minute counts as gone), and
// what is still held afterwards with the reason, so nobody pays back money that was simply lost.
function rpcAdminReleaseStuck(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'treasurer');
    var r = rsStuck(ctx, logger, nk, 60000);
    adAudit(nk, ctx, 'release_stuck', { amount: r.returned, note: 'freed ' + r.freed + ' · returned ' + r.returned });
    var left = chFind(nk, "value->>'status' IN ('open', 'live', 'disputed') AND (value->>'stake')::bigint > 0", [], 100);
    return JSON.stringify({ freed: r.freed, returned: r.returned, held: left.map(function (x) { return chHeld(x.ch); }) });
}
function chHeld(c) {
    return { id: c.id, game: c.game, status: c.status, stake: c.stake, held: c.status === 'open' ? c.stake : c.stake * 2, names: [c.creatorName, c.opponentName || c.inviteName || ''], at: c.acceptedAt || c.createdAt };
}
function rsClock(ctx, logger, nk, board, reset) {
    if (board.id !== RS.CLOCK)
        return;
    try {
        rsLate(ctx, logger, nk);
    }
    catch (e) {
        logger.warn('late challenges: %s', String(e.message || e));
    }
    try {
        rsStuck(ctx, logger, nk, RX.OPEN_AWAY_MS);
    }
    catch (e) {
        logger.warn('stuck matches: %s', String(e.message || e));
    }
    try {
        if (Number(nk.localcacheGet('rs_due', 0)) > Date.now() || nk.localcacheGet('rs_busy', 0))
            return;
        nk.localcachePut('rs_busy', 1, 110);
        rsJudge(ctx, logger, nk);
    }
    catch (e) {
        logger.warn('results clock: %s', String(e.message || e));
    }
    nk.localcacheDelete('rs_busy');
}
function rsOpen(nk) {
    return nk
        .sqlQuery("SELECT user_id::text AS u, value::text AS v FROM storage WHERE collection = '" + PR.LIST + "' AND value->>'status' IN ('open', 'review') ORDER BY (value->>'ts')::float8 LIMIT 3000", [])
        .map(function (r) { return { u: String(r['u']), p: JSON.parse(String(r['v'])) }; });
}
function rsJudge(ctx, logger, nk) {
    var began = Date.now(), over = prOver(ctx), run = over ? 22 * 60000 : 0;
    nk.localcachePut('rs_due', began + 6 * 3600000); // what is placed from here on moves it earlier
    // when one is worth a look: at its time, then every turn for four hours, then twice an hour
    var look = function (at) { return at > began ? at : began - at < 4 * 3600000 ? began : began - (began % 1800000) + 1800000; };
    var dueOf = function (p) {
        if (p.status === 'review')
            return look(p.ts * 1000);
        if (p.market.indexOf('race_') === 0)
            return look(p.ts * 1000 + run);
        var next = 0;
        (p.legs || [{ ts: p.ts }]).forEach(function (l) { if (l.st)
            return; var at = look(l.ts * 1000 + over); if (!next || at < next)
            next = at; });
        return next || began;
    };
    var calls = clAll(nk).filter(function (c) { return c.st !== 'done'; });
    if (calls.some(function (c) { return c.ts * 1000 <= began; })) {
        rcFeed(ctx, nk, logger); // asks for the official arrivals, as often as its own budget allows
        calls = clSweep(nk, logger);
    }
    var done = {}, turn = false;
    rsOpen(nk).forEach(function (x) {
        var first = x.p.status === 'review' ? x.p.ts * 1000 : x.p.ts * 1000 + (x.p.market.indexOf('race_') === 0 ? run : over);
        if (done[x.u] || first > began || Date.now() - began > 45000)
            return;
        done[x.u] = turn = true;
        try {
            prCatchUp(ctx, logger, nk, x.u, true);
        }
        catch (e) {
            logger.warn('results of %s: %s', x.u, String(e.message || e));
        }
    });
    if (turn)
        lmSettle(ctx, nk, 'football', 8);
    rsOpen(nk).forEach(function (x) { rsSoon(nk, dueOf(x.p)); });
    calls.forEach(function (c) { rsSoon(nk, c.ts * 1000 > began ? c.ts * 1000 : look(c.ts * 1000 + run)); });
}
// ---------------------------------------------------------------- the page
// The last three days: every match somebody predicted, every race that finished, and who won.
function rsPage(ctx, nk) {
    var kept = nk.localcacheGet('rs_page', '');
    if (kept)
        return JSON.parse(String(kept));
    var dev = !!ctx.env && ctx.env['RIVALX_DEV'] === '1', since = Math.floor(Date.now() / 1000) - RS.DAYS * 86400;
    // the accounts of the live check are nobody's winners
    var ask = function (collection) {
        return nk
            .sqlQuery("SELECT s.user_id::text AS u, u.username AS name, s.value::text AS v FROM storage s JOIN users u ON u.id = s.user_id WHERE s.collection = $1 AND s.value->>'status' IN ('won', 'lost', 'back') AND (s.value->>'ts')::float8 > $2" +
            (dev ? '' : " AND COALESCE(u.email, '') NOT LIKE '%@rivalx.test'") + " ORDER BY (s.value->>'ts')::float8 DESC LIMIT 600", [collection, since])
            .map(function (r) { return { u: String(r['u']), name: String(r['name']), v: JSON.parse(String(r['v'])) }; });
    };
    var games = {}, winners = [];
    var game = function (m, id) {
        if (!games[id])
            games[id] = { id: id, ts: m.ts, lg: m.lg, h: m.h, a: m.a, score: '', slips: 0, won: 0, paid: 0, top: [] };
        if (m.score)
            games[id].score = m.score;
        return games[id];
    };
    var count = function (g, status, w) {
        g.slips++;
        if (status !== 'won')
            return;
        g.won++;
        g.paid += w.pays;
        g.top.push(w);
    };
    ask(PR.LIST).forEach(function (r) {
        var p = r.v, w = { u: r.u, name: r.name, no: rsNo(p), points: p.points, pays: p.pays, price: p.price, what: rsWhat(p), kind: p.legs ? 'combo' : p.market.indexOf('race_') === 0 ? 'race' : 'single', ts: p.ts };
        if (p.legs)
            p.legs.forEach(function (l) { if (l.score)
                game(l, l.match); });
        else if (w.kind === 'single' && p.score)
            count(game(p, p.match), p.status, w);
        if (p.status === 'won')
            winners.push(w);
    });
    // finished matches nobody predicted, each checked: the list also calls a cancelled one finished
    try {
        prMatches(ctx, nk).filter(function (m) { return ['FT', 'AET', 'PEN'].indexOf(m.st) >= 0 && m.ts > since && !games[m.id]; }).slice(0, 15).forEach(function (m) {
            var known = String(nk.localcacheGet('rs_score_' + m.id, '')), r = known ? null : prResult(ctx, nk, m.id);
            if (!known) {
                known = r && r.h >= 0 ? r.h + ' - ' + r.a : '-';
                nk.localcachePut('rs_score_' + m.id, known, r ? 6 * 3600 : 600);
            }
            if (known !== '-')
                game({ ts: m.ts, lg: m.lg, h: m.h.n, a: m.a.n, score: known }, m.id);
        });
    }
    catch (e) { }
    var races = {}, byName = {};
    rcAll(nk).forEach(function (r) {
        if (r.hidden || r.st !== 'done' || r.ts <= since)
            return;
        byName[r.name + '|' + r.ts] = races[r.id] = { id: r.id, ts: r.ts, name: r.name, no: rcNo(r), track: r.track, arr: rcArrival(r).slice(0, 5), slips: 0, won: 0, paid: 0, top: [] };
    });
    ask(CL.SLIPS).forEach(function (r) {
        var s = r.v, w = { u: r.u, name: r.name, no: s.no, points: s.points, pays: s.pays, price: s.price, what: (s.h ? s.h + '، ' : '') + s.rname, kind: 'race', ts: s.ts }, g = byName[s.rname + '|' + s.ts];
        if (!(s.points > 0))
            return;
        if (g)
            count(g, s.status, w);
        if (s.status === 'won')
            winners.push(w);
    });
    var rows = function (o) {
        return Object.keys(o).map(function (k) { o[k].top.sort(function (a, b) { return b.pays - a.pays; }); o[k].top = o[k].top.slice(0, 5); return o[k]; }).sort(function (a, b) { return b.ts - a.ts; }).slice(0, 60);
    };
    winners.sort(function (a, b) { return b.ts - a.ts || b.pays - a.pays; });
    var page = { football: rows(games), races: rows(races), winners: winners.slice(0, 50) };
    nk.localcachePut('rs_page', JSON.stringify(page), dev ? 1 : 45);
    return page;
}
// Marks what is mine; nobody gets anybody's account id.
function rsFor(page, me) {
    var mark = function (l) { return l.map(function (w) { var o = { me: w.u === me }; for (var k in w)
        if (k !== 'u')
            o[k] = w[k]; return o; }); };
    var games = function (l) { return l.map(function (g) { g.top = mark(g.top); return g; }); };
    return { days: RS.DAYS, football: games(page.football), races: games(page.races), winners: mark(page.winners) };
}
function rpcResultsHome(ctx, logger, nk, payload) {
    return JSON.stringify(rsFor(rsPage(ctx, nk), rxRequireUser(ctx)));
}
// For the dashboard, with how many slips still wait for their result.
function rpcAdminResults(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'content');
    if (rxParse(payload || '{}').now === true)
        rsJudge(ctx, logger, nk);
    var out = rsFor(rsPage(ctx, nk), ''), now = Date.now(), open = rsOpen(nk);
    out.waiting = open.filter(function (x) { return x.p.status === 'open'; }).length;
    out.late = open.filter(function (x) { return x.p.status === 'open' && !x.p.legs && x.p.ts * 1000 + 4 * 3600000 < now; }).length;
    out.push = !!nk.localcacheGet('rx_fcm_sa', '');
    return JSON.stringify(out);
}
// ---------------------------------------------------------------- the player's notices
// {} my last notices and how many are new; {seen: true} I have looked.
function rpcMyNews(ctx, logger, nk, payload) {
    var me = rxRequireUser(ctx), q = rxParse(payload || '{}');
    if (q.seen === true)
        nk.storageWrite([{ collection: PUSH_COLLECTION, key: RS.SEEN, userId: me, value: { at: Date.now() }, permissionRead: 0, permissionWrite: 0 }]);
    var had = nk.storageRead([{ collection: PUSH_COLLECTION, key: RS.SEEN, userId: me }]), seen = had.length ? Number(had[0].value.at) : 0;
    var rows = nk.sqlQuery("SELECT id::text AS id, subject, content::text AS c, (extract(epoch FROM create_time) * 1000)::float8 AS at FROM notification WHERE user_id = $1 ORDER BY create_time DESC LIMIT 60", [me]);
    var items = [], fresh = 0;
    for (var i = 0; i < rows.length; i++) {
        var c = {}, at = Number(rows[i]['at']);
        try {
            c = JSON.parse(String(rows[i]['c']));
        }
        catch (e) { }
        var t = pushText(String(rows[i]['subject']), c);
        if (!t)
            continue;
        var isNew = at > seen;
        if (isNew)
            fresh++;
        items.push({ id: rows[i]['id'], kind: rows[i]['subject'], status: c.status || '', ref: c.id || '', title: t.title, body: t.body, at: at, fresh: isNew });
    }
    return JSON.stringify({ items: items, unread: fresh });
}
// ---------------------------------------------------------------- the source of a match page
// The feed takes its match pages from ESPN, under the same id. Its own site refuses servers, so
// the score and the goals are read there, in the shape of the feed's page (scripts/details.mjs).
// Ids of six or nine digits are ESPN's; the seven-digit ones belong to another service.
function rsSource(ctx, nk, id) {
    if (!/^(\d{6}|\d{9})$/.test(id))
        return null;
    var env = ctx.env || {}, dev = env['RIVALX_DEV'] === '1' && env['RIVALX_FEED_BASE'];
    try {
        var res = nk.httpRequest((dev ? env['RIVALX_FEED_BASE'] + '/espn' : 'https://site.api.espn.com/apis/site/v2/sports/soccer/all') + '/summary?event=' + id, 'get', { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, '', 8000);
        return res.code === 200 ? rsPageOf(id, JSON.parse(res.body)) : null;
    }
    catch (e) {
        return null;
    }
}
function rsPageOf(id, s) {
    var head = (s && s.header) || {}, comp = (head.competitions || [])[0] || {}, status = comp.status || {}, type = status.type || {};
    if (String(head.id || comp.id || '') !== id)
        return null;
    var side = function (w) { return (comp.competitors || []).filter(function (c) { return c.homeAway === w; })[0] || null; };
    var home = side('home'), away = side('away');
    if (!home || !away || !type.state)
        return null;
    var num = function (v) { var n = Number(v !== null && typeof v === 'object' ? v.value : v); return v === undefined || v === null || v === '' || isNaN(n) ? null : n; };
    var hid = String(home.id || (home.team || {}).id || '');
    var ev = [];
    (s.keyEvents || []).forEach(function (e) {
        var t = (String((e.type || {}).type || '') + ' ' + String((e.type || {}).text || '')).toLowerCase();
        var k = /own.?goal/.test(t) ? 'og' : /penalty.*(miss|saved)/.test(t) ? 'pm' : /goal|penalty.*scored/.test(t) ? 'goal' : /red|second yellow/.test(t) ? 'red' : /yellow/.test(t) ? 'yellow' : /substitution/.test(t) ? 'sub' : '';
        if (!k)
            return;
        var ps = (e.participants || []).map(function (p) { return String((p.athlete || {}).displayName || ''); });
        ev.push({ min: String((e.clock || {}).displayValue || ''), t: k, s: e.team && e.team.id ? (String(e.team.id) === hid ? 'h' : 'a') : '', p: ps[0] || '', p2: ps[1] || undefined });
    });
    return { id: Number(id), st: String(type.state), detail: String(type.shortDetail || type.detail || ''), clock: String(status.displayClock || ''), score: [num(home.score), num(away.score)], ev: ev };
}
// Predictions that wait for a look by the team before they count, and the list of all of them
// for the dashboard.
//   - one that could bring the review amount or more is taken "in review": its points and its
//     reserve are held like any other, and the team accepts it or gives the points back,
//   - what nobody looked at by the kick-off is given back: nothing is ever accepted after it.
var RV = { WAIT: 'pred_reviews', FROM: 10000, NOTES: ['price', 'limit', 'match', 'other'] };
// The accounts of the owner and the content team that may have the app on a phone: by the
// verified email of their dashboard account.
function rvTeam(ctx, nk) {
    var kept = nk.localcacheGet('rv_team', null);
    if (kept)
        return JSON.parse(String(kept));
    var mails = [ST_OWNER_EMAIL], out = [];
    stAll(nk).forEach(function (s) {
        var roles = s.roles || [];
        if (!s.disabled && s.email && (rxIndexOf(roles, 'owner') !== -1 || rxIndexOf(roles, 'content') !== -1) && rxIndexOf(mails, s.email) === -1)
            mails.push(String(s.email).toLowerCase());
    });
    mails.slice(0, 10).forEach(function (m) {
        nk.sqlQuery('SELECT id::text AS id FROM users WHERE lower(email) = $1 LIMIT 3', [m]).forEach(function (r) { if (axIsVerified(nk, String(r['id'])))
            out.push(String(r['id'])); });
    });
    nk.localcachePut('rv_team', JSON.stringify(out), 600);
    return out;
}
// A message on the team's phones that one waits, at most one in half a minute. Never in the way
// of the prediction, which is already written.
function rvTell(ctx, nk, logger, p) {
    try {
        var said = rxNum(p.points) + ' نقطة بسعر ' + p.price;
        alTell(ctx, nk, logger, 'bet', 'بطاقة تنتظر قرارك', (p.legs ? 'قسيمة من ' + p.legs.length + ' مباريات' : p.h + ' × ' + p.a) + '، ' + said, p.points);
        if (alMembers(nk).ids.length)
            return; // the dashboard's own notifications are on
        if (nk.localcacheGet('rv_told', 0) || !nk.localcacheGet('rx_fcm_sa', ''))
            return;
        nk.localcachePut('rv_told', 1, 30);
        var what = p.legs ? 'قسيمة من ' + p.legs.length + ' مباريات' : p.h + ' × ' + p.a;
        rvTeam(ctx, nk).forEach(function (id) { pushSend(nk, id, 'توقع جديد ينتظر قرارك', what + '، ' + rxNum(p.points) + ' نقطة بسعر ' + p.price, { kind: 'review' }); });
    }
    catch (e) { }
}
// Takes a prediction that never counted out of the reserve: the writes for the same storageWrite.
function rvRelease(nk, p) {
    var cur = lmState(nk, 'football'), st = cur.st, writes = [];
    if (p.legs) {
        var had = nk.storageRead([{ collection: CP.BOOK, key: p.id, userId: RX.SYSTEM_USER }]);
        if (!had.length || had[0].value.done)
            return [];
        var w = Number(had[0].value.w);
        st.cw = Math.max(0, st.cw - w);
        st.cn = Math.max(0, st.cn - 1);
        st.cp = Math.max(0, st.cp - p.points);
        cpWeigh(st, p.legs, w, -1);
        writes.push({ collection: CP.BOOK, key: p.id, userId: RX.SYSTEM_USER, value: { done: true }, version: had[0].version, permissionRead: 0, permissionWrite: 0 });
    }
    else {
        var r = nk.storageRead([{ collection: LM.BOOK, key: 'football_' + p.match, userId: RX.SYSTEM_USER }]), held = st.held[p.match];
        if (!r.length || !held)
            return [];
        var book = JSON.parse(JSON.stringify(r[0].value.b)), key = p.market + '|' + p.pick;
        if (!book[key])
            return [];
        book[key].s -= p.points;
        book[key].p -= p.pays;
        if (book[key].s <= 0)
            delete book[key];
        held.w = lmWorstMatch(book);
        held.n = Math.max(0, held.n - 1);
        held.put = Math.max(0, held.put - p.points);
        if (!held.n)
            delete st.held[p.match];
        writes.push({ collection: LM.BOOK, key: 'football_' + p.match, userId: RX.SYSTEM_USER, value: { b: book }, version: r[0].version, permissionRead: 0, permissionWrite: 0 });
    }
    writes.push(lmStateWrite('football', st, cur.version));
    return writes;
}
// Accepts one or gives its points back, once, whoever asks and however often.
function rvDecide(nk, userId, id, ok, why, note) {
    for (var go = 0; go < 6; go++) {
        var r = nk.storageRead([{ collection: PR.LIST, key: id, userId: userId }]);
        if (!r.length)
            return null;
        var p = JSON.parse(JSON.stringify(r[0].value));
        if (p.status !== 'review')
            return null;
        var writes = [];
        if (ok && p.ts * 1000 > Date.now())
            p.status = 'open';
        else {
            var pts = prPoints(nk, userId);
            p.status = 'back';
            p.why = ok ? 'late' : why;
            if (note && !ok)
                p.note = note;
            writes = rvRelease(nk, p).concat([prPointsWrite(userId, pts.points + p.points, pts.day, pts.version)]);
        }
        writes.push({ collection: PR.LIST, key: id, userId: userId, value: p, version: r[0].version, permissionRead: 1, permissionWrite: 0 });
        try {
            nk.storageWrite(writes);
        }
        catch (e) {
            continue; // changed at the same moment: read again
        }
        try {
            nk.storageDelete([{ collection: RV.WAIT, key: id, userId: RX.SYSTEM_USER }]);
        }
        catch (e) { }
        if (p.status === 'open')
            rsSoon(nk, p.ts * 1000);
        rsSlip(nk, userId, p); // the player hears it, whoever decided
        return p;
    }
    throw rxError(ERR.ABORTED, 'try again');
}
// Gives back what was still waiting when its first match began. false when one of them could not
// be written now: then the results wait too, so a prediction that never counted is not judged.
function rvSweep(nk) {
    var cursor = undefined, clean = true;
    for (var page = 0; page < 10; page++) {
        var got = nk.storageList(RX.SYSTEM_USER, RV.WAIT, 100, cursor), list = got.objects || [];
        for (var i = 0; i < list.length; i++) {
            var v = list[i].value;
            if (Number(v.ts) * 1000 > Date.now())
                continue;
            try {
                if (!rvDecide(nk, String(v.u), list[i].key, false, 'late'))
                    nk.storageDelete([{ collection: RV.WAIT, key: list[i].key, userId: RX.SYSTEM_USER }]);
            }
            catch (e) {
                clean = false;
            }
        }
        cursor = got.cursor;
        if (!cursor)
            break;
    }
    return clean;
}
// ---------------------------------------------------------------- the dashboard
// {status: review | open | won | lost | back | '', type: single | combo | race | '', before}
function rpcAdminBets(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'content');
    var q = rxParse(payload), status = String(q.status || ''), type = String(q.type || ''), before = Number(q.before) || 9e15, items = [];
    if (rxIndexOf(['', 'review', 'open', 'won', 'lost', 'back', 'wait'], status) === -1 || rxIndexOf(['', 'single', 'combo', 'race'], type) === -1)
        throw rxError(ERR.INVALID, 'no such filter');
    rvSweep(nk);
    var waiting = function () { return Number(nk.sqlQuery("SELECT COUNT(*) AS n FROM storage WHERE collection = '" + RV.WAIT + "' AND user_id = $1", [RX.SYSTEM_USER])[0]['n']) || 0; };
    if (q.count === true)
        return JSON.stringify({ waiting: waiting() });
    if (type !== 'race') {
        var rows = nk.sqlQuery("SELECT s.key AS id, s.user_id::text AS u, u.username AS name, s.value::text AS v FROM storage s JOIN users u ON u.id = s.user_id WHERE s.collection = '" + PR.LIST + "'" +
            " AND s.value->>'market' NOT LIKE 'race%' AND ($1 = '' OR s.value->>'status' = $1) AND ($2 = '' OR ($2 = 'combo') = (s.value->>'market' = '" + CP.MARKET + "')) AND (s.value->>'at')::float8 < $3" +
            " ORDER BY (s.value->>'at')::float8 DESC LIMIT 60", [status, type, before]);
        for (var i = 0; i < rows.length; i++) {
            var p = JSON.parse(String(rows[i]['v']));
            items.push({ id: rows[i]['id'], u: rows[i]['u'], name: rows[i]['name'], type: p.legs ? 'combo' : 'single', match: p.match, status: p.status, why: p.why || '', note: p.note || '', h: p.h, a: p.a, market: p.market, pick: p.pick, legs: p.legs || null, points: p.points, price: p.price, pays: p.pays, ts: p.ts, at: p.at, score: p.score || '' });
        }
    }
    if (type === 'race' || type === '') {
        // the horse calls between players, as each of them stands
        clAll(nk).forEach(function (c) {
            var st = c.st === 'done' ? 'done' : c.takes.length ? 'open' : 'wait';
            if (c.at >= before || (status && status !== st))
                return;
            items.push({ id: c.id, u: c.by, name: c.name, type: 'race', status: st, why: '', h: c.h, a: c.rname, market: clMarket(c.kind), pick: c.pick || String(c.n), yes: c.yes, legs: null, points: c.pts, price: c.price, pays: 0, ts: c.ts, at: c.at, score: '', takers: c.takes.map(function (t) { return t.name; }) });
        });
    }
    items.sort(function (x, y) { return y.at - x.at; });
    items = items.slice(0, 60);
    rvPricesNow(ctx, nk, items);
    return JSON.stringify({ items: items, more: items.length >= 60, waiting: waiting(), review: lmSettings(nk).review });
}
// What each choice still in review would be sold for now, so the team sees a price that moved.
// 0: closed or without a price.
function rvPricesNow(ctx, nk, items) {
    var list = null, seen = {}, left = 30;
    var now = function (match, market, pick) {
        var key = match + '|' + market + '|' + pick;
        if (key in seen)
            return seen[key];
        seen[key] = 0;
        try {
            if (!list)
                list = prMatches(ctx, nk);
            var m = list.filter(function (x) { return x.id === match; })[0];
            if (m && !prStarted(ctx, nk, m))
                seen[key] = prPriceNow(ctx, nk, m, market, pick, true);
        }
        catch (e) { }
        return seen[key];
    };
    for (var i = 0; i < items.length && left > 0; i++) {
        if (items[i].status !== 'review')
            continue;
        left--;
        if (items[i].legs)
            items[i].legs.forEach(function (l) { l.now = now(l.match, l.market, l.pick); });
        else
            items[i].now = now(items[i].match, items[i].market, items[i].pick);
    }
}
// {u, id, ok, note}: accepts one in review, or gives its points back. Only before the kick-off.
function rpcAdminBetDecide(ctx, logger, nk, payload) {
    rxRequireRole(ctx, nk, 'content');
    var q = rxParse(payload), u = String(q.u || ''), id = String(q.id || '');
    if (!/^[0-9a-f-]{36}$/.test(u) || !/^[0-9a-f-]{36}$/.test(id) || typeof q.ok !== 'boolean')
        throw rxError(ERR.INVALID, 'which one?');
    if (q.note !== undefined && rxIndexOf(RV.NOTES, String(q.note)) === -1)
        throw rxError(ERR.INVALID, 'no such reason');
    var p = rvDecide(nk, u, id, q.ok, 'refused', q.note ? String(q.note) : '');
    if (!p)
        throw rxError(ERR.FAILED_PRECONDITION, 'it was already decided');
    adAudit(nk, ctx, 'limits', { userId: u, username: rxUsername(nk, u), note: 'prediction ' + id.substr(0, 8) + ': ' + (p.status === 'open' ? 'accepted' : 'points returned' + (p.note ? ' (' + p.note + ')' : '')) });
    return JSON.stringify({ status: p.status, why: p.why || '', note: p.note || '' });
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
    alTell(ctx, nk, logger, 'support', 'طلب اتصال', acc.user.username + ': ' + problem);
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
    alTell(ctx, nk, logger, 'deposit', 'طلب إيداع: ' + alMoney(iqd), order.byName + ' حوّل عبر ' + method.label, iqd);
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
    alTell(ctx, nk, logger, 'verify', 'طلب توثيق', request.username + ' طلب علامة التوثيق');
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
    alTell(ctx, nk, logger, 'withdraw', 'طلب سحب: ' + alMoney(amount), order.byName + ' ينتظر التحويل عبر ' + method.label, amount);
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
    var t = String(q || '').trim().replace(/^@/, '').replace(/([^\d\s-])\s+/g, '$1_');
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
    q = q.replace(/\s+/g, '_'); // a name shown with a space is kept with _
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
function rxVoiceRelay(nk, dispatcher, m, players) {
    var raw = nk.binaryToString(m.data);
    if (raw.length > 16000)
        return; // call setup is a few kilobytes
    var body = rxParse(raw);
    var t = String(body.t || '');
    if (t !== 'hello' && t !== 'offer' && t !== 'answer' && t !== 'ice')
        return;
    body.from = m.sender.userId; // a player cannot pretend to be someone else
    // only to the other players: the setup holds network addresses, which watchers must not see
    var to = [];
    for (var id in players)
        if (id !== m.sender.userId)
            to.push(players[id]);
    if (to.length)
        dispatcher.broadcastMessage(VOICE_OP, JSON.stringify(body), to, m.sender);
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
// How well a platform player thinks in this game. In free games the top level plays with everything it
// learned (97_brain_*). Where a person's dinars are on the table it stays at the level of a good
// player: the platform must not sit a machine nobody can beat across from paying people.
function botLevel(nk, stake) {
    var level = botConfig(nk).level;
    return stake === 0 && level >= 3 ? 4 : Math.min(3, level);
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
            var sc = level >= 4 ? tbValue(s, p) : twBotEval(s, p);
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
    var slip = level >= 4 ? 0 : level === 3 ? 6 : level === 2 ? 15 : 30;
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
function domBotAct(st, seat, level, rand, mem) {
    var legal = domLegal(st, seat);
    if (!legal.length) {
        if (domCanDraw(st, seat))
            return !domDraw(st, seat);
        if (domCanPass(st, seat))
            return !domPass(st, seat);
        return false;
    }
    if (level >= 4) {
        var mv = dbPick(st, seat, mem || null, 150, rand);
        if (!domPlay(st, seat, mv.a, mv.b, mv.side))
            return true;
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
// The strong player's discard in 51, for free games only (see botLevel). It weighs what
// a careful person sees: the cards that nearly make a meld, the copies already seen on the table and
// in the pile, and what would help the rival. It never looks at the rival's hand or the stock.
function cbSeen(st, seat) {
    var n = [];
    for (var i = 0; i < 53; i++)
        n.push(0);
    var add = function (id) {
        n[cdIsJoker(id) ? 52 : cdKey(id)]++;
    };
    st.hands[seat].forEach(add);
    st.discard.forEach(add);
    for (var m = 0; m < st.melds.length; m++)
        st.melds[m].cards.forEach(add);
    return n;
}
// How likely the loose cards are to become melds: for each pair one card short, the copies unseen.
function cbHope(hand, seen) {
    var has = [];
    for (var i = 0; i < hand.length; i++)
        if (!cdIsJoker(hand[i]))
            has[cdKey(hand[i])] = true;
    var left = function (k) {
        return Math.max(0, 2 - seen[k]);
    };
    var hope = 0;
    for (var k = 0; k < 52; k++) {
        if (!has[k])
            continue;
        var suit = Math.floor(k / 13), r = k % 13;
        for (var s2 = suit + 1; s2 < 4; s2++) {
            if (!has[s2 * 13 + r])
                continue;
            for (var s3 = 0; s3 < 4; s3++)
                if (s3 !== suit && s3 !== s2)
                    hope += left(s3 * 13 + r);
        }
        var base = suit * 13;
        var b = base + ((r + 1) % 13), c = base + ((r + 2) % 13);
        if (has[b]) {
            if (r <= 11)
                hope += (r > 0 ? left(k - 1) : 0) + (r <= 10 ? left(c) : r === 11 ? left(base) : 0);
        }
        else if (r <= 11 && has[c] && r + 2 <= 13)
            hope += left(b);
    }
    return hope;
}
function cbDiscard(st, seat) {
    var hand = st.hands[seat], seen = cbSeen(st, seat), best = -1, bestS = 1e9;
    var rival = 1 - seat, late = st.hands[rival].length <= 5 || st.stock.length < 25;
    for (var i = 0; i < hand.length; i++) {
        var c = hand[i];
        if (cdIsJoker(c))
            continue;
        var rest = hand.slice(0, i).concat(hand.slice(i + 1));
        var s = cdDeadwood(rest) - cdHandValue(c) * (late ? 0.5 : 0.1) - cbHope(rest, seen) * CB.HOPE;
        if (st.opened[rival]) {
            // a card that fits a meld on the table is a present
            for (var m = 0; m < st.melds.length; m++)
                if (cdCheck(st.melds[m].cards.concat([c]))) {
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
// The strong domino player, for free games only (see botLevel). It knows what a careful person at the table knows and nothing more: its
// own hand, the tiles on the table, how many tiles the rival holds, and which numbers the rival
// showed they do not have (by drawing or passing). It never reads the rival's hand or the boneyard:
// it deals the unseen tiles out again many times in ways that fit, plays each game to the end, and
// keeps the move that wins most often.
function dbNew() {
    return { round: 0, no: [[], []], before: [], draws: 0, moves: -1 };
}
// Called after every change of the table (each move is announced to both players anyway).
function dbWatch(m, st) {
    if (m.round !== st.round || m.moves > st.moves) {
        m.round = st.round;
        m.no = [[], []];
        m.before = [];
        m.draws = 0;
        m.moves = st.moves;
        if (!st.last)
            return;
    }
    else if (m.moves === st.moves || !st.last)
        return;
    if (st.moves - m.moves > 1) {
        // moves went by unseen (the clock played for somebody): forget rather than guess
        m.no = [[], []];
        m.before = [];
        m.draws = 0;
        m.moves = st.moves;
        return;
    }
    m.moves = st.moves;
    var s = st.last.seat;
    if (st.last.kind === 'draw') {
        // everything held before this draw misses both ends; the new tile can be anything
        if (m.draws === 0)
            m.before = m.no[s].slice();
        m.draws++;
        m.no[s] = [];
    }
    else if (st.last.kind === 'pass') {
        m.no[s] = m.draws ? [] : m.no[s];
        var e = domEnds(st);
        m.no[s][e[0]] = true;
        m.no[s][e[1]] = true;
        m.draws = 0;
    }
    else if (st.last.kind === 'play') {
        if (m.draws > 0) {
            // the last tile drawn was the only one that fitted, and it is on the table now
            m.no[s] = m.draws === 1 ? m.before.slice() : [];
            var old = dbEndsBefore(st);
            m.no[s][old[0]] = true;
            m.no[s][old[1]] = true;
        }
        m.draws = 0;
    }
}
function dbEndsBefore(st) {
    var e = domEnds(st);
    var l = st.last;
    if (!l || !st.first)
        return e;
    if (l.side === 'L' && st.armL.length)
        e[0] = st.armL[st.armL.length - 1][0];
    if (l.side === 'R' && st.armR.length)
        e[1] = st.armR[st.armR.length - 1][0];
    return e;
}
// The tiles nobody has shown: neither in my hand nor on the table.
function dbUnseen(st, seat) {
    var seen = {};
    var mark = function (a, b) {
        seen[Math.min(a, b) * 7 + Math.max(a, b)] = true;
    };
    for (var i = 0; i < st.hands[seat].length; i++)
        mark(st.hands[seat][i][0], st.hands[seat][i][1]);
    if (st.first)
        mark(st.first[0], st.first[1]);
    for (var l = 0; l < st.armL.length; l++)
        mark(st.armL[l][0], st.armL[l][1]);
    for (var r = 0; r < st.armR.length; r++)
        mark(st.armR[r][0], st.armR[r][1]);
    var out = [];
    for (var a = 0; a <= 6; a++)
        for (var b = a; b <= 6; b++)
            if (!seen[a * 7 + b])
                out.push([a, b]);
    return out;
}
// One imagined game from here to the end of the round, both sides playing sensibly. Tiles are
// numbers a*7+b. Returns my points: + what I would win, - what I would lose.
function dbPlayOut(mine, his, bone, e0, e1, myTurn, rand) {
    var hands = [mine, his];
    var who = myTurn ? 0 : 1;
    var passes = 0;
    for (var guard = 0; guard < 80; guard++) {
        var h = hands[who];
        var best = -1, bestS = -1, bestEnd = 0;
        for (var i = 0; i < h.length; i++) {
            var a = Math.floor(h[i] / 7), b = h[i] % 7;
            for (var side = 0; side < 2; side++) {
                var end = side ? e1 : e0;
                if (a !== end && b !== end)
                    continue;
                if (side && e0 === e1)
                    continue;
                var outer = a === end ? b : a;
                var other = side ? e0 : e1;
                var s = a + b + (a === b ? 5 : 0) + rand(4);
                for (var k = 0; k < h.length; k++) {
                    if (k === i)
                        continue;
                    var ka = Math.floor(h[k] / 7), kb = h[k] % 7;
                    if (ka === outer || kb === outer || ka === other || kb === other)
                        s += 3;
                }
                if (s > bestS) {
                    bestS = s;
                    best = i;
                    bestEnd = side;
                }
            }
        }
        if (best >= 0) {
            var ta = Math.floor(h[best] / 7), tb = h[best] % 7;
            if (bestEnd)
                e1 = ta === e1 ? tb : ta;
            else
                e0 = ta === e0 ? tb : ta;
            h.splice(best, 1);
            passes = 0;
            if (!h.length)
                return who === 0 ? Math.max(1, dbPips(his)) : -Math.max(1, dbPips(mine));
            who = 1 - who;
        }
        else if (bone.length)
            h.push(bone.pop());
        else {
            if (++passes >= 2)
                break;
            who = 1 - who;
        }
    }
    var p0 = dbPips(mine), p1 = dbPips(his);
    return p0 === p1 ? 0 : p0 < p1 ? Math.max(1, p1) : -Math.max(1, p0);
}
function dbPips(h) {
    var s = 0;
    for (var i = 0; i < h.length; i++)
        s += Math.floor(h[i] / 7) + (h[i] % 7);
    return s;
}
function dbPick(st, seat, mem, deals, rand) {
    var legal = domLegal(st, seat);
    var moves = [];
    var ends = domEnds(st);
    for (var i = 0; i < legal.length; i++)
        if (!(legal[i].side === 'R' && ends[0] === ends[1]))
            moves.push(legal[i]);
    if (moves.length === 1)
        return moves[0];
    var unseen = dbUnseen(st, seat);
    var n = st.hands[1 - seat].length; // only how many: both players see that number
    var no = mem ? mem.no[1 - seat] : [];
    var may = [], not = [];
    for (var u = 0; u < unseen.length; u++)
        (no[unseen[u][0]] || no[unseen[u][1]] ? not : may).push(unseen[u][0] * 7 + unseen[u][1]);
    if (may.length < n) {
        // cannot happen by the rules; play on without the memory
        may = may.concat(not);
        not = [];
    }
    var mine = [];
    for (var h = 0; h < st.hands[seat].length; h++)
        mine.push(Math.min(st.hands[seat][h][0], st.hands[seat][h][1]) * 7 + Math.max(st.hands[seat][h][0], st.hands[seat][h][1]));
    var needMe = st.target - st.scores[seat], needHim = st.target - st.scores[1 - seat];
    var total = [];
    for (var z = 0; z < moves.length; z++)
        total.push(0);
    var began = Date.now();
    for (var d = 0; d < deals; d++) {
        if (d >= 20 && d % 5 === 0 && Date.now() - began > 70)
            break; // the other tables wait for this one
        var pool = may.slice();
        for (var x = 0; x < n; x++) {
            var j = x + rand(pool.length - x);
            var t = pool[x];
            pool[x] = pool[j];
            pool[j] = t;
        }
        var his = pool.slice(0, n);
        var bone = pool.slice(n).concat(not);
        for (var y = bone.length - 1; y > 0; y--) {
            var q = rand(y + 1);
            var w = bone[y];
            bone[y] = bone[q];
            bone[q] = w;
        }
        for (var m = 0; m < moves.length; m++) {
            var mv = moves[m];
            var key = Math.min(mv.a, mv.b) * 7 + Math.max(mv.a, mv.b);
            var left = mine.slice();
            left.splice(rxIndexOf(left, key), 1);
            var e0 = ends[0], e1 = ends[1];
            if (mv.side === 'C') {
                e0 = mv.a;
                e1 = mv.b;
            }
            else if (mv.side === 'L')
                e0 = mv.a === e0 ? mv.b : mv.a;
            else
                e1 = mv.a === e1 ? mv.b : mv.a;
            var pts = left.length ? dbPlayOut(left, his.slice(), bone.slice(), e0, e1, false, rand) : Math.max(1, dbPips(his));
            // winning or losing the whole game with this round matters more than its points
            total[m] += pts >= needMe ? 1 : pts <= -needHim ? -1 : pts / 101;
        }
    }
    var best = 0;
    for (var g = 1; g < moves.length; g++)
        if (total[g] > total[best])
            best = g;
    return moves[best];
}
// What the strong tawla player learned from playing a million games against itself, for free games
// only (see botLevel). It judges a position the way a master does: the chance to win from here, and the
// chance of a mars. It sees the board and the dice already thrown, like everybody; no dice to come.
// 196 facts of the board -> 64 -> win, mars for, mars against. Numbers are x100, two characters each.
var TB_ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
var TB_W1 = 'g6hahTgefugHgHgAgaf6gPgifjgffreCfwfVgRgdf1gTgZffdshMfcf1hCfeg8dqcufogHhIgKeKhsgGfqhpfbfgflgKfhZmfXfrelfOfzhrghgafcjIf_iVfuf6e1gif2d0hDfogvfmf2gNgXf_gEfrhJhqghhi' +
    'fcgifyftgAgUgEg1f9fugKf8ecfqd0jRj2fvfXf7f8ilhYf5f2gafwghfsfihMnfgXgYhkfhhHd9gKgCgBbkfWb3hHgrd5fggYgehAf1gBf9f1gUfuf-gYf_f7fRgQfxfBflfwgDgGgUgQfzfMe-fDesfrfffagN' +
    'f2f6fMgyhPgRhQfoeDgQe5f8exfsfaf6gLgEgMf3fUgEglgGfiYbf8fRgFgiehf5gff7iNfhgMf5fpghgVf_hVfogie7gSftfHflf9fxfTgwgBf1fpfFfIfTfHfLfEgRfHfnfbg0gqgMi8fxeSgyemgHfAf5f8f_' +
    'f3f9f-e6eGgIgngHfVfUgCdzgCgke5f7g3hRhJgPfvgigDgGgKf-gZgefdgef9bAfJfbggf6f5gUgTfifeftfZfuhhfvhMbHdXfrgRgyf6fBhggAfkh2fjftfZgQfYbNfde0emfPf6hdgQgWgGa2f_bYf5f5e_gs' +
    'fwdphDfrgefUgIgggDf4f4fYhBh1f8k3fFgYfugIfzf9gHg4fffCglgFeBfJdjlLjRfgfWf9gFhbhYfye_f3fJghgYfEhfmLgihPhlfghjeMgLf3fVcEgPfXg6g0fqfSgTgWhLfyf0f-fzgTgDgHgffxgHfkgTft' +
    'fNf7f6gDgBgbgQf0epf7fWfKfjfZfZgPfnfqfRgvgrgChffsfdgifhf0fbfwfrfygQf9f_fhf1gBgfgKfjeff5fMgIgfedf0gjgKiQfqgKf7fsgmgqgHhbffgfe1gXfrfOfsfyfvfVgrgMfqfIfbfOfEfIfpfGgS' +
    'fTfpe0g5gogLi-fnfNguevgHenf8f1gHgIf-gBfPeqgAgigDfOeYfwfsgKggejf5gthXhOgOf0g0gKgHgQf7gggffWgngGbReyfVglfYfvgVgEfjfPfUfdfbh8fxhKZQdzgSgggefyfQhdf4fgh1fgfneUfWffbq' +
    'fgeBeVfHf1hhf9gUgVa6gJbefhfjfkg2fxdeg8ftgNfGgOgtgHgAf8fEg-h4fzk7fUgbfoggf1frgNgxfAeUgygRdufTdwmyjMfFfmgXgIgwhcfsfKfifAguiIfwhelfgjh_hcfdh9d5gbgLfAbzgXeyhSgngCfE' +
    'gSgMhLfof6f7fzgcgCf_gaflgNf3gIf2eqgIf9gGf4gbgXfyfQfcfffxfifpfkgTfpflf0gvgTgHhcfgfZgffrf8fefsfzfpgHf-gHfrgBgNgXgMftd_fufsgPgkexftgrgYibfmgHf-fcgpgbgNhlfJgme6gtgD' +
    'elgBfwgBfkgdgZfbfbg8fWfRfSfnfSgWfjfiedhGgSgNi_fOfRgte6gMezgGf7f7fzgEgQfne6gAgcgbfSfQfsfigTgsdlfug4hjhMgHf3gVgRgHgMf9g0ghfQgbgWcEele_gjfJflgbgOfhfNeofifAiGfCg9ZZ' +
    'eNhOguf6frfOhUf0fLhdfLfbepe9fsbXfodNekfAfqhgf8gOgVaWf5cIfJfdf6g5fsdNg-frgIfngPg1gPgCf7eshHh-fjkHe5gufugofxfQf8g2fPeig6gtdzgBdvmRi4eVfmg2gIgehgfjfifsfDg9icgDhSlq' +
    'gYiwhJfjicdtgVgYe8cFgWfQhxgYgze9gPgChOftf-f8f8gegGf5gVfegOf-gGf9dzgKgDgCf5gRgUfvfngFfsgCfgfwfrgDfnfkf4gkgBgBhjfhfXgpftgFfnfKf5fpgEgEf_fmgOgJgXgUfye7f1fkgTgVe6fm' +
    'gog3iTfdgFgFfLgsgQgGhSfAg1fTg_fweLgff4gKfwgQgffRfYh4fFf1fRfefbgVfeflefhSgYgajDe6fRgwfBgUe3f_fyf6fhf_gZfjfwgNgbhCfZfefcfmgsg7difag7hphEf8f1b9gVgOgOgDhGgofHghgbbs' +
    'eJebgfeif1gTgXfdfGeXfjepgnelgwZoeOiIg7fkfke1hLfvfIhNfHfXfge6fwayfjcxepe-f0hof3gKgFZjfieOeofRfyg3fkdIg_fsgCj3gKhEgZgBfxeZhMh0fRkeeWhUfzhNfcfNfvg7fifmg_hOfKgwd-ld' +
    'jBdhf1g_gegbhlflftf1fDhJiRfJhLmOgUjXg5ffimdagBgkfIdKgmfYiTgChyeagQfxhQfxf8gCgAgpgKf3gLfYgRgEf5f-digPgJgGf3f_gSfyfogef5gRfefvfff8fofsf4gjfugOhdfjfagrfsgAfme1gEfi' +
    'gFgGfwfngVgJgUgVfxe0f5fggVfVe_fKghgqiWf2f7f7fZhEf8gEhFewgzfpgyfneNgjgEgCflgRghfPfliUe3grfVfTfXgQfafGephagPgUjAereog-emgje1fhf6fyfpf5gkfbgGgjgahnfDfcfTfrgug6dqfI' +
    'gpiEhBf7fpa2gmgJg6f0g_hVfEf0gFbYePeUgicdfkghgVfReteTgWeUfdfjgoZqdmiog1fdfreohTf9fThYe_fweverfraAfqcUelelishwfef7e7ZnfrgreCe5fYfbfxc_g8fsfqk1gHhVg3gHfJeChTiVfJkN' +
    'eGh4gJjqfnfcfohYfjgggAiegYfqdqkpkMclgahrgBgYhqf0f2gGfPhWhHeihQm4fjjigLfVjhdAfphOfpdXgNgpijezhGfWgNfthZf0f6f8gDg0gYf1gQfRgEgOgAf4dGgWgJgAfzf3gSf3gHhUf9gefnf2fegI' +
    'fmfrgCgffsgLhefbfSgvf7gJfreKgKfagKgCfeflgSgFgFgYfyemfhfxgberfCfUgogXiSfvf8fwf-hUgdf_gcewhAgGgXfbd1gUgJfzfugZgTfaf1j6figufhfQe8gEe-fMgAhMfigNi7eveggjeYgUfIfJfufX' +
    'gIfpgWfigXgcgbhZfTenfce4gsfSdlfSgKgxgse2gfdIgUgtgBgJgdgCfhgfgAeReMfZgRacg_gUgQfdeWeKf9fLclejgMb8fzh-g0effofohAfPfOgpdpfRe1c_f3f_fgeGfRgEfVgEfXfcgLc9e0fcfmfBgmct' +
    'fpeyiNebgKiogzhMgEgIgHehgOf1f5h6ftfYf_k7eifpf7gLfXfUguhAh6hKfGhIebdtgKgNgPfricfZfqfvfSh0iDgBf_eIgbiegme2ibgzgAhRfVfqfzfThce6hyicgDf3hmfRgHfzf4hHf_gYgSfOgOf1gLgH' +
    'fagzgEf6gAgIgUfpfhfmf_gkf2f5f2fgflf6gRfPgAfwhmfTgAgOfYgCf2f2fwfRgHf8gUfwgOgPf8ggf_f1fvfdgffYfLfffTgGhVflgkfqgjh4gRgigGelgafdgif1f3g6gPfvf8gNgQfmfpgFgEg4f7gDf-fu' +
    'fPf2fSfAf3fnhGelf9gTfaghetf9fTfnf5f2gZfmgYgXf1hmgAfxfvfyg_fuere-fzgdgye_gYb-gbgqgEgJgQgAfngaf6fkeHflgPZjhZgNgTfaekdagMfedOdpgObtfshsgweKf6fgg4fYfGgSd0fOfUcufzfk' +
    'fjfBe_fvf1gNfMfqfzc5ezfcfte3fpbdf8fQiHdnfxjPgKhWgRgMfzecf2f9gAgHgAfygBlyeGf1f1f7fbdogVhaiLjCfLf4fEdygCg-frfai8fOfVgNe_hOhDfdfbeugmg_g9fdhPgHgDhTf0fUfcfOhaePgUjK' +
    'f3f5iAfIgAf2gDg7fwgbf9fGgPf-ftf2fYgFgEf1f3gFgHfwfyehgNgjftf0ftfafbfzgSfff4f2iGfCf-gDfagWf1fnfyfKgRf_gaf2gOgNf9grfvfOfkfNgofYfMfqfcgWhMfrggfqgqijgZgof0ebgcfTgTfo' +
    'fafwgOfkf6gfgAfifjftgEg9fQfgfmfie4fggnfBgDfrhLeQf_f-fagVe3fvfffKgNfwhAfrgYgifrhgfrfmfyfUg_fbehe3flgegse7gVbdgWgugBgKgLfhfegWgCgEd-fcgKZnhmf6gVfUeUeWgLfvc9dkgsbl' +
    'fehRgtemf4fUg9fKfPfgeBfMfncLgBfGfnfre7f4f4gWfLfffrc5ejfbfuetfia6fafpiHeaf8jfgPhggLgMgCeof3gCgIfbgOfhgElkd5fwfkfzfTfegbhLhyixelfHfTeHgMfef5fiiAfPfrgifPhSgxfvfKe_' +
    'gVf-g7ffhBgJfvg2gPfyfsfYhSeufQjWfrf9hNfYgQfzgOhpgPgigEegf_f2gIf5fvgTgFf0f4gHf_fjfuf9gHg3f7f-f7fZfYfsgLfHf7f4g_fAf0f8fegRftfxfrfRgKf-gJfsgSgJf0g4f5fwf1fsgrfsfSfP' +
    'fHgPgzfqgQfyg0hNgPgvgTeVfwfdgPfqf8gkgefvf8gFf-f7fygOgXg4gPgGgHfkfSgTf3fKf4ffgXfVf5fdfpgifhf2fffZgRgSgTgIfzgXfqhHgNfzf0gEgPfrfofHfegmgueRgXbWgTgxf7gIgCfIfigQgFgD' +
    'd2fygCZthrfdgMfTeze9gSfwdUeqhCcAflg0gmengJfRhDfEfGflepfLf9cIf3fIfjgYewfxgGgQfRfcfndDfffhf1eIfnaefOf1h-e0fkjGgXhpgIgNfwesflgHgIfyf_fdgOlcd0gJflfmfVffgohChQhReRes' +
    'fIemgTezf6fdh_fFfzgZfThFfvfsfheqgafOgrflgqgRfcgngNf1fmfWhLevejjefPgBhKflgQf8gah0gJgrf2epftfrgQf9f1gVgHf0f3gDf9fZflf-gJg6f7f3fwfIfcfngMe9f7fugwe1f5f0fcgmfefvfsfY' +
    'gLf0gMfwgIgLf7hHf3f0f8frgxfwfWfWfYgag4f0gUflgrhEgSgigbeKf0fmgSfhf8guggfjf6gPf2gKf2gHgUg6gQgCgSfkfWgjf_fCgHfngWfhgCfMfhgafmf0fmfYgMgygPgXftgWflhIgVf0f4gCf7f8fufQ' +
    'fTgfgrd6gYb_gPg0fugHfyeyfXgVgGgLeAf_f4Z-hcfFf6fXe3fIgegAdifLhbcNfhgfgpeWgWfPhEfBfPfmfEfSgAcTfve_fugne1f3gNgOfMfNf8dAftf0gBdgfkaXfHgShve-ffiJgkhvgRgNfrekfSgIgJfq' +
    'f1fMgRlId-gNfufZfdfhgmg-gtgad8emfQe8gbeIf8fdhyfCfwf4fQg3fgfyfoeXgOe4ggfkgZgafAgkf2frflfWg9ezexjdfIgKhMfjgKf7gbiFgMg5fneNfPfzgjfyf6gYgHfvf4f5f4fffyf1gShGgAf6fwfX' +
    'fafngSeugBfog4exfzfufkggfdfrfrfSgRf1gQfygCgGfthDf0f5fyfrgtfxfjfFfWgagzfvgMfgg8hFgAgrgeecfyfhgSfXgCgqgbfcf4gJfngKf1f3gmhFgDgAgcftfTgegBfOgIftgYfvf5fCfogZfxf_fcfV' +
    'gKg4gOgffqgWfpg2ghgCf-gCfif7fzfUfHg9gvc3gTdngPg8fwgLfrecfYgegJgad5gCf2a8gYexdjfOe9fPgvgLdrfHhHb1frgdgqeUgsfIhEe9fZgLe6fcf4cbfffBfugkeuf0gJgHfBeygqdFfzfygJc6fqaT' +
    'e4gGhdfHf2gBgdh6gQgmffeafIgIgUfHfsfFgOjyfKgOhnfZfYgGgxhDgPgjfDfVfIeggLeJgJfeh3e-fyfOfTgofbf1gPeegNeagRfhgOgfe1g9fIf0fif8gwfZfThHfBgMg6flgZfbg6g6gXhEgDeTfofygXfg' +
    'gAgogMf7f2gJgDgFfkf-gdg5gEgKgGfUfegTgCepgLfqglfuf3fLfmgjf1f2f0fJgFgXgfgJgDgJfWhZgJf9fuf6fRfrf6fsfjgJgpfvgKfpgfgjgDgkgCfRf0fxgPfpf9gSf5fxf9gLf0gCftf5gZghgJf3gHf4' +
    'fxgKf8fdf7fzgcgEfzfkfkgXf7f-f8fwf_gdgWgNfvf_fwgggSgBf-gIfYgBf3f_e0hHhAb_gQd2gQg9flgNfgdcfYglgNgLdugDfga9f7eqazfHfJdpgjgPdieahBcSfygOg3d3gxfHhZfEfRf7e6fYf5b0fDe5' +
    'fogtesf-gEgJfMe_hWc0gFgEgIc5fwaZfLgGhgeffifhgihpfugYfafIedgHgLfofufpgakFf0gIkJfWfRdEhcgigqg3eodme3fTgpdngee9hue8fXfQe2gcfjfEgaeEgRefgOffgLgnd3fpele9fHfDgjdtfGjF' +
    'ebgQhZfbfzgBgVhrfbgUfieGeff6fmfxfjgMgCfkf3f5f0fKfqepgghHfyf4foe_fSfugkePgRfwhBezfvfTfRgqfjfWfpeYgNf3gEf-f-gKfEfAfufVfkfrgwfZe-e2ebg-g-fmgnfAgfj7gKg9fLcafMfrgie4' +
    'fUfef-fHfzf4foebf5fng-iCfHfZfZe8effUhQfAgLedgbdbgBelfeiJexfbeleAgSfgh6gdfhgtfOgrfTfGfve2hBfIfGeZe1hVg_cagScDgMg6fngZfdcofOgdgLfneZfxe7c9fZeXbXeyfTfYgbf6c_e_g6b1' +
    'fvgygyc9gufShXe7fvfdfFfRf-bafHewfogresgEgCgDe5ezhdcsfxf0f6ctf1awe5f_g_e-f6gfgXh8gPhDfIfLeWgMgpfnfifog4hbgIf5jhfOfhfuhugtgAgbfceme3eUggd1gee_hUe8f8fCfhhBfOftgQeS' +
    'gYdzgsfcgQgoebhAeef4fxfvgbe-fig2engRgffUgcfeg-hIgUhSf9eHfmfngqfaf0gegFfnf8gQfygDf9gAgihDgFgAgKfVflgWf4eugNffggfnf-e9fqg3f0fyfifAgFgngkgbfsgUfhhEgEf7f1gEe4f0gBfg' +
    'fngDgGfuf-f6gYgTf7gjgAfRf4f5gUf1f_gUf0fwgCgJf4f_f3gHgKgpf8gDf-f1fygOgIfxgMfugCgHf-flf2gZf1f2ftfuf4gQgLgRftgIfwgPgDf4gFf-fZf8f5fwephYg_chgXbagNhAfigafWbjfMghgQfR' +
    'eTftegdvfMeSawepfDfUgaf3c5ezg9bbfsgyg8c0gwfNhWe-frfPe0fTgFbnfFerfhgsetgJgBgIenemhuc1fbftfmckfya1ewf-gzfAfygWgShfgZgyfBfbeYgWgkf0fcfnhBgggSfyj5e-fmf6hVg_f6gkfGeR' +
    'ewebgtdGgle1hHe7gEe_feg7e3fagBd8gUd6gpfVgQgodxgEdyfif1fjgPeifeggebgWgTfegOfehIhWgPhyfzdvfSfngrfbf9gjgPfff6gMf8f0f9f_geg9gHgGgNfKfYgGgLeygAfOghfPgAe8fthJflf3fhe5' +
    'gPgTgtgDgBgXfXhLgEf7f4f2fEfef_fXfdgdgBf0gPftgngOgAgkgBe5fnf4gSfjf2gWfufmgCgLfVgIgBf2gYgvgBfwgGf6frgHf_fpgIfxgPgVf-fZgBgdfsf7fkfogDgZgRgbflgFf3gfgYf3f6f9fNf-f0fv' +
    'edhTg0c7gaaqgUg7fdgbfNaAfGgigOe7eof0d9eLezekabemfPfrgQgCcqe9gqbJfyg_hCcLg7fNhbe_fnfCecfOgDbJfMezfggie1gNf6f_ePech9cffifmfbcafya8fGfxgne2f5gfgdhhgZhBe_fxeKgUgogC' +
    'fqfphcf5gxfykCeofmfvhEhFgCgXfqeLeseXg5czgzezhOe2f_evfchMekftf6d0gOdygkfYgHgsdvfkddfjfffhf-esfggPeSgdgYfhgWfZhDg6gThif0d5fHffgofrfxgwgPfhgHgVfvf4f3gEgcgxgTgIgHfQ' +
    'fOgGgYeygFfOgYfLgEe9fyhKfsfpfXevgSgJguf9f0gdfRhCgCfxfyf5ezfsf-fXfUgrgOfsgEfpg3gOf_gtf-eyfnf1gIfXgDgWfofqgSgEfNgBf_gFgeg5gCfrgLfyfrgjf0fogBfxgPgLgBfNf7gdfwfxfffi' +
    'f8grgVgwfegVf0gqgZf-f2gGe7f8f8fleShLgndagea3gVgifWgbe-Zee_g0gRevebfidPeTfKeja8ege9f_gXgdcufDgGbQgCg1hIbCh5e_hYfEfde3ePfLgJblfDfDfigafBgff3fzdmeTiYchfJfkfKctfya8' +
    'erfugoe0gRf4g-gcgUh0fdfMeVgIhDfmfafyhxfggPgJjOfIfgfsgcgvf8gNfweceweRg5dXgmfEg_e5gAeTfehoeufpfwdzgXdxgtfKgQgveNgdddfofxf-f3e3fif-ekgXgNfggbfkhIglgHhbfletfFfhgmfb' +
    'f0gff7fkf_gbflgDfqgAgNg8gOf5gEfSfQgLf9e1f_fVggf6f3fKfkhOflf3fje9gFgXgigGfkgZfhg6gNfzf-f5eWfjf-fhfggGgDfogNfsgggPgOgxfrfbfqfqgNftgGgWf4fvgBgYfqgCgAgGgKglf_gDgNfo' +
    'fcgVf2fegAf0gQgIfxfkfugfftfyfufaf3gVgQgHfpgLfpgagIf8fxf0fPftf0frd8hCgodugjaEglggfTgTekYGe-grgOeEecfNcOeefWfMadecfAgPf9gzb_fQf2a5gChYhdaShfeqhWfGfYd3d_fGf7bLfifC' +
    'fYgUfJgmfPf-did2iVcYfIflejc3f2a2ezfmgoeif4gegygkgHhifgfSeBgKgjgUf5gAi6fogDf9jYelfofLgcgif5fuf2dwejd5hKb7gvfQhIfLf8e1fjiFeufefSdMgodwgzfTgTgdc-fBcPfyfpf5fQemfVfo' +
    'ecgngVfOgLfNgmgCgChPfhd7e7fogufhf6gRf-frf8f1fRf7frftgZgyf8fmf9fQfWf0g5eugnfGgae_gAekfbhBfgfxfIeygefrgwgSfogUfegNfhf8ftgEeofXf6fHfJgvgRflgSfYhlgOgFgdgLe5fqfXgMfO' +
    'f1gmfZfdgGgRfJgSf5gCgWhZgWfzgUfhfLgqf8fjgUffgNgnf1fKfxgxfwfwfafQgChHgehSfLgnfqgfgvfygCgFepftfzfleLg6gmd4gPcMgfe1fHgndrZQeVf5gEezdxf0dBeagGhOeAe9emhRfzflefgKgocc' +
    'gGhhhTYdgsekhTfNfLdEeJfXe6cCfNfCf3ekfwgkgkf3adeIh9cNexfXdpdLfrcNc-gZg5ejf-fCfLdQfDgwfBekdgfrgkfbfifTf_fPgRhFgzflfRfSf1fSfygCf5esfifphAdZfkeqhlfvfqe2fEf1e6fYfled' +
    'f5e7gZfefigye3fveUe9fWflcgeffafHeygNgbfggOfegTfvgHgue8fXeif6gRfUf9gFfrfTgVgrfmf8fofxgEgxgFfvgDfhfdf8gbfIf8fVgqgBf0fofUg_fmf3flfIf7f-gXgFfVgdfrf8fzf8fqf3egfifzfn' +
    'flgIgQfwghfmgagbgKgofufof4f6gofkf8ggf6fwgNgafwf7f6f4gFgygKfxgKfifegbfxfigGfogZgGfpfyfng9fwfpf5fYf6gQgWgTfwgcf6gYgRfxf3f5fZf2f-f2b3gtgXeWgqabiAbSfMf7d0XTeegXfadg' +
    'eBgPc3d-gIgYcpeqe0gjflgecjfzfXbfgHh3h0X1hTeJgsfNe5dVekfLfccEf5e-fffKfvhUeyfsbWdChWb2erfub7dxf4bFdyfdgsd3fufOg0dKfLhHgfeRezgLgMgOfVf2h1f-erfSgje_fmele8g0fVfbf3d0' +
    'eheLgeczgle_hEfQfld6fOhdfOfUe6dCgifKgnfagUgfdiencVfhfigueHd9fWeyeUgaghfEgbfGgDfOgAg4fadyeFf8gVfWf_gHfcfqf5gYe5f8fqfofxhIgHfmgEfFfXgQhSeug2etgee8f-drfegnfSfte6ei' +
    'gGfpgRg4fNgbfSeVfffuftgSeBfHfiexfFhcgNfXgdfOhYgSgag2eFe2fZe_gle1f0gkeyfOgjhEe4gMftgNgDiDgdfegNfVedg0gkfOgjfIghgmf6fBfshNfQfdfJexfog_gthqemhFfXgMgofkf5f-evfbfsfN' +
    'a7gof-eIgXaehQXpf6fldzWweegefKc9eFgAcsdmgLgmdCekeqe_fVgqcXf3fQbJgAhxh8X3hld2gxfOfAdNebfAfab_gCenfkfjgDhjenf0anc9g2bzeZf7a7eRfta-dVfdg0dxgCfDgpdLfUgQgRd3edgMgJgD' +
    'fXfvhkgYeNgFgAfgfaeheygUfue-gJduezeTgnctg2eehSfTfmc1fPhKfSfIeoc5gMe3gBf5gAgLdke_cofcfrg3dxdkfieweZgpgYe9gge7f7fYgCgbfBeFd1figffSf6f8fZfdf4g2ewgGfwfpfwhIgAfrgPex' +
    'fVf-hXeog1ergmfHf0eCfrgefZfcevePf4gFgMg_fEgXfQeNfrfyfvgJeCfKfne4fAhlgIfjgdfOg7gDgYgidje2fTfGgae5f6gveufNg6hTfFgtfwgPgNiMgtftggfNeehHgufNghfXgjg8f6fDfjhKfOfcfMe3' +
    'fkg6guhke_g9fYfvgrfofuf6e1fSfmfRaYgnffchgOa9fmWOfXe4dnWseYgefRcceuf2cadxgPg9defZeMdrfjgxc4f4fVbSf3hlh_Xdhjdog2fGe_c_d0e-fTcTf-d7fTftf4hreZf6ZjczghcSeCf7Zjd2fua8' +
    'c_fZgzdygPeWerdFe8gUf-dkdzgGg2e5e_ewhWfmd1hLeof9fYegfJfefLelf-dYe0elg6dWg8d0hyfZftbhfFgwfWfOe2b-f6e5fEgifYf6d3gWczfVfpg0eBdgfkeleogygffHghe6fgfLgFf0eVedd8fVgre0' +
    'fxflfZfNgChDfBgJfvfkftg_gEfuf_fDfMf0hketgze6gnfaf6eYfjgNfWfke0eVfrf-gJg_e4gVfXeLfofqfygNeXe_fufEfOhcgSfZgEfcgDgfgKf_dBfNfWfXgMfHfygpemfRhIhZfcgnftgAgLh3gsf0gZfe' +
    'e3hdhMfSgNffgLg3gGfTfwhkfLfrfifOflgygqhOfQg0fifag2fxf0fsfKfVfofeaCgje2bZgXbseEVTexeMdkW-ebgifKbgesd6ced1f6hbdfgVd7c_fpgxdCfxfobPfahciCXXhEd_g5fFe2bSc0f6fBcQgEc8' +
    'fKgTgCh8eUgSYycmgCc9dnfuZSdmfwbGdGf8g4def8d6dJb0eWfkfpdYc7gChNeQfnbwg8fUd6h6dbgFfOeEfWa5e-eRfrdee6eOhIdfgOdmihfefwcEfQf-fefcewcDfKgmeuhVebfudagGdefrfogdeFd1fqeT' +
    'ewhLghfHfvfLfMfNgZfRdqepeGfHgZexfnese5e3f-g-fPgAfyfpfHdZgTftf4e4ekf0hZelgUe3hLf-f4e5fZgdfCfle5effigwgOgje4gofZeWf8fufxf7eweqfne9fKhugNfXf8fSf7gagYfydUfGfJfdf_fS' +
    'frgofFfYhFhCflgTfxgCfvgGgqf1gVfhe9hGhcfNgBfdgShEgAfWfwiPfLfqfnfIfugwgkgmffgwf4e7g6fuf-f2fIfRfmffZygzfQcpgjbmdhVae1djdwXGelglfNbnffcec-dyfshwdghVeTdCfbgZdJftf3a7' +
    'fDg4h-XIgKeBfPfNeNb5dogke1ckf5cEfUgxgIh9ecgkXibff0dXdUeyYLdJf0bQcig6gJdkf6dZd3b0gOerfUcsczgHgJdSfeZlfWeyeah8c5gpfGeHfjZGfHegfSdSfIeEhUb6f6dag0fZffcQe8exe8fRfFcG' +
    'e9g6e-hcefgFdPfzeEfsfRfMcrdQfteAewhPgMe4fwe0fhe7hSe_cDe3dpfRfve0fcekfCfFgBhLfOf_frfne4dQgVfpfVfEepf3hVenf7eug4gKfwfAfpgXezfofNeYfphCgJgpe6gqfNeFfrf8fjf-eWe2fnfH' +
    'fThqgIfagNfigJgSgOgCePfTftfifffbflgyfbfahBhTfxgVf1gHfngFgWf2ggfgfEhMhpfhgDfjgOhHgCfbfjh4fLfvfnfNfmgqg2gpfcgdfvfXhFf5f4f3fKfhfkffVSjhgCauhXWjboKWexbMapL7drdqd-Yp' +
    'fPnzY5bofuieaAfWfmcEdxhfcsgejmXDbCpTk7M5fIclf_dcgFUhfifLdPU3gAYreNhkgxmRaqigQNOjhkX-f8fqPjbHhTVSi4ahLvm8cAilZsbTeFZfeFopiIYBcJg8lScNc-hPdYaFftc_jijDbqXBevhSbnk5' +
    'eRY5Zgn-dWjUGNhDgle9lIaZhvk0hVizgUdfc5YmazaWl4dpZpomhpiHhfk1e4kFgufufGg4fcgAgIgafqgbgegFf5fwgdgGgagRgVfsgTfSfZeUj6gdgshagMgQfPf4fqfxgPgKfLfhf_f6hgf3kughgVgIg3fj' +
    'fhfBgff8fhf4f6g3gHgQeTdQgHgIfpf6f9g9gHf_hOf9fmgGfef-gfgOg3fQghgNgWhDf-gngDf8gPeKd-fmfugVglf9iUgRfshBf2gJf0gjc4fjbFfmeNf_gQgMefgFgKhLgVgofFgAgLgGhYgFddfogWgUgpgF' +
    'gcfZZzflgVf2gCgGe6gCgOgSf8fdgpgBgEgFf6f_fVe3fWelcgf9gJgTf6g8fef9fpgFftf3fagGfifKX0egcBgegMf6gYfwf7gKgSfOfzfif0gqfLf4eOfsgbgUf2f8gigAfFfqgBfwfxf7fYgWgPgngsfBg8gZ' +
    'gDgRgJgCfdeVezfGaCfTfrglgSgrfYgDfkfbfxgUfAgHdpfahbeRXHgxgSgYf2fbf9gUgZejelfSgCg2e_f_fxfjhsgVf7gJgpfvbVgAe0gFgSgOfEgggcgOf1gKgaf6gCgUgdfogRfXffexdvgQgfhZgPgGfrf6' +
    'fwgHgKgAfgfrfSgEaWfudBgWgQgCgrfnfqfTgUgLfeftgFgsgXf9d1fvgQgLfwgBf9hGhOfshVgFfhf5fWfpgYgjgwexgjgmgGg7f9gqgMgcgefqcvfrf7gIgnf-iEgNfbgsfwgAfGgab8fhYZfxbtf9f6gIeXgA' +
    'gUhKgQg8fHgYgPgFhNf3eefngPf9gqgBgVfudLf2gVf2gCf9fPf9gMgRgJfdgjf9gFf1gBgCfxfffZeKcsfogLgjgKgcfcf_fqf_fzgCfZf6frfQeJfBb_gbgSgNgSfzgQgKgLfzfbfrfvgnfYgAfHe7grgQf4gG' +
    'gqfzc_fpgDfzf9fvfZgagPgmgke9g2gQgkgKf_f8fSeTfLeKf7faf6gsgHgoflgGfdf1fngMfhgFcteve-eLdPgkgUgZgDfhgQgdgTeze_fSf8g4fIgPfcflh0gYfxgMgif1cvfwe9gNgUgGfCgWgRgWfugNgXf0' +
    'gGgKgefwgJfcfpfic-gCgOhOgYf5f2f8gDgYgAgBfsfgeDgVYVfnbugHgJgBgnfvfnflgNgefafbgCgig3f7d3fXgbgRfxgDf_hHetfcgigFfdfrfUfpgogugteqgWg0gFg1f7gogYg-gif8ctfuf_f_gngDh-gM' +
    'fNgwfrgQfLgQdwfwZdf9bZgLfsgKeRf-gahJgIhHfDgsgcgKg0f0esfagRf0gjgJgXf6eDfigqf5gCfyedf2gQgfgPfhgpgIgGfogEgCgGfofiejeLfigVgfgSgPflf-fsgIfogHfkf_eKf1fXfndggSgSgFgHf0' +
    'gJgKgLgAflf2f9gofvgBfLgBgegNf2gEg0f_eVgOgXfqgDfXetgYgVgugofCg7gLgdftf_f-fPewfQdbgKfXgVgugMgUf4gCffgLfSgXfSgPd4eVfVeVergWgKghgVfqf5ghgZfGfZfagFhKfEgofafKh_gnfngU' +
    'gpf2csfsfMgSgQgEe3gOgNgWfugMgRflgMf9gdf1gCgFfzgQcXgCgUg6gbfwfsf6gXgcf6gSfGfneDglXXfea4gCgLgCgjfqfrfzgDgmfXfQf9glhAf8ejfwgugUf3gGf-hJdpfNf4gJfvfferfog0g2gyeegFhF' +
    'gFg0f-gkgfg6gjgZd3fwfqgDgigKh-gNe7gwflgNfwgEdhfzadgLcWgDfbgFeQgEgRg6gDhPfCg3gjgGgufkeyfhgTfxgggKgPf_exf1gNgAgAfod7fngVgngVfogggSgKf1gMgEgQftftexezfhgTgpgTgFfRf9' +
    'ftgDfqgOfqgAeVf3fnf9ePgWgGgEf-fzgGgOgKgMfff6gNghgGgBfRgJgXgLf1gDgyf3fEhCgqfbgOfHdqgEgxg1g0e9g7gHgOfzgHf5fZe1e7dZf8fYgkgmgIgKgGf1fhgbfGgwfRgVexeUfYfSe1gbf-gvg4f1' +
    'fsgEgif1fgfhgOhNfLg5ftfQhng5fdgMgnf7cxfmfbgTgCf6eyf1gJgZftgCf5fugSgFgdf5f7ghf3glcVf2gUgqgYfyfqf1gughf1gpe6fsdWgxWyfeahf-gBf_gYfbfgfwf1g8fXfFf8gehGf0enfYgxgPf6gJ' +
    'gDg_dvfde8gLf6fTeEfXg5hAgyelf3hIgIgvf-gegthDgng-eufufqgEgkgSh3gQemg3flgJgQf3degBbsgTdTf4fXgFecgbgSg6f_hNe8hCgsf5gqfnfGgRgQfogcgMgLgLfJfxgZgEgEffeafDgUgzgZfkfKga' +
    'gJf5gRgKgWfuf5e5fVfngMgsgbf4fXf_f0gAfngXflfze2f5fNgLepgSf1gCfpf6gHgUgLgYfhf6gJgggSgPfuf8gRf_f5gCgwgDfVhggafmgOe1d2fog1hQg2ewhDgHf6frgVf0fve8ewdlf6fngfgqgMgDgSfn' +
    'fUgTe3hPfNggfGeffngTfRgVgAgpgif3fkf3gegDfZfogbhNfig2fpfDhWg2fcgSgbfwcxe-fWgRgefwe6fTgUgof0fNfSfjgef0gZfyf-fPfkfqctfigFgrgJgNfpfphBgjfugpfFfhdHgpV4fyajgEgHf4gSfn' +
    'fvfnfcjKfUfkgbg5gJfkegfBgbgHfzgJgXhdd7fPeigVfmfueje_gTg4gperegg6g5gngOgRg8gIgtgge8fvf7gggrfkhegVeLhMgEgdf7fSd8g1chhCcZe0f1f-eqgffzgHf7i6ehg-gvf9hefmerfNf_fcgtgN' +
    'gHgOeygZgygJf_fddbfWgbg8gLfjeSgbgTfrgSgKgWfyf_e-fgf9gKgugbf3fmf-f2f8fggbfvfmeqgCe1gNdegDfogAfkgHgFgLgOgYfcf0gTgXgbgYfYfygWgDf8gEgrfyeniFgHf8gCfEdpfzgwhbhCe4fff_' +
    'gnfZgZf5f7fUfgdXfrfbgQgbf8fjgSfsfVf_e_hPfEgPeigEfZgje7gSgTgTgMfygJfxgYgSfafkgZhCgGgnfTfJgngifhgSgKf4dHfJfsgXf-fJdKfGgWhHfsgMfWgXgPfdgZgLgHfnf_hAf8d9gegRgbfvfzgN' +
    'gygCfZf3ewfwc5gvYxgCfefkgDgLfyfxfmgIfygWf7fLf2fqgqf3gQflgRgGfsgZfzgGfQffdrgZf2fsfPetgog5gQezeSgvgJfHgEgJgEhWgdhef8cnftgFf_gKgAgNe0fPfbgYgmgqfKgXfEgOf6fzfngUfsfe' +
    'gYgMf6hNfAgPhRfJf-hRf5gfgTgDgHgDgHf5fpfVf4gFfyfTfvfhgfhIgSf1fOgRgAeYgIf8f-gAgBfKf5exgZgGgGf8fygHf6f2fbgcfvgPf2gUf5gWf5f7f8grf3gTgFgRf5gVfvfjgPfkf7hBf5fygbgCfyge' +
    'grflfwgAfxgxf2ezfuf2g-iQghfof0gEgCfegXf_fifMfleuf0fcgLgHfifmfngcf_fcewhkfxghfxfpf5gdgCfxgKhIgIgZf5gAfugWfkfZgmfgfVgfgCfygkgVfchNf1ftdBesfigYfpfGc1eNgchOfzgWfYgZ' +
    'gNfYgagDgFfqgJfjf8dtgcgRgPf5f4gGgngAfdgKfAfqcugqZ1gKe3fqf2gFf1f2ftgJftgUf2fQf3fmgwf7f5fZgBgGfpgjf6fte1evdjgMfqfje6d3gog-f7eydLgbgIe8gFgDf7gygQgRfscaftgIf4f1f4gF' +
    'fCfgfTgXhcgWewgSfIgcfnftf3gWfxfugbf8ftgpfVgDgrfLf_hFgDgrgDf_f2gEgBfzfGePfrgIf3fMflfzgohDgPfkfggNf1etgIf6f7gDgIfMfyemgKgBgHf1f-gMf5f3fPgxfygUfDgWf3gaf-f4f5gxf4f7' +
    'gPgBf2gTfwfigdfxf5h9gBfxgGfwfxgUgjfkfmffffgjfxexfnfxg-iZgffPfwgTf4fDgYftfgfQf4ejf9fVf7fyf_f4f_ggfpfneihjfOhEffgyfzgxgBfkgVhEgQfogPf1ftgafgfOgefYfahagBf0gBf9fihN' +
    'fmf3dKfDfJgafle-c3dLgchMfngefBgXgMfOgZf_f4fwgTfZgHdbgTfygDf7f8gFglf0fTgCetfmcdgqaPgJfLfnfsgGgAfifogVfqgYf0fIfwfXgrf4gGfPf7gKfjghfWfefUffeTgMfTfbfXeMgehGf-evdOgX' +
    'gKe_gFgAf1gpgPfagAdDfkgDgLf7f7gNfDfvfRf7hVgdfggYfVgYgAfefugOf-fvgPfxfpghfigDgselgJg1gHgrgKf_fxgIf7fzftf8gEgNfze2f7fugphogEftfhgUgFfTgIfyfqfzf9fUgCfXf8f5f7fzf1gS' +
    'f2fyfOhGgCgTgBgRf1gwgGfrfzgxf7gCgKgCf4gSfqfigaf8fugof5f_gMf7fqgvgOfhfzf_fyhAf5d3f7flgyh9fRf4fmf5gCfVgjgUfofzgTf3gCfif3fYf4gBf1gdgFffe-hWgBgQf2fxf-gwf9fdgOg8gFgO' +
    'f-fofqf6fxfggWeufagOgDgBgegRfshAfWf1dNfXe7gZfQexcvcLgfhOfrgheagWgKfFgVf5fsf2gjfhgXcwgOftf8gJgEgGgdfzfNgAe1fecngoargGfVftfbgDgOfyfngWfkggfufGfufRg1gJgIfbftgKffgi' +
    'fMfqfSfneXgRe6fUe4eWgYhPfqesdTgYf3e0gJf-ftgCgPewgId5fugCgGf-f_gJfRf0fKfog5gKfLgbeygYf_fMfygQgFftgPf7flgTfngBgeeDgIgngIgjgAgDfogJgEf4f9fzf-gbgDe4f1figuhxfxflfpgP' +
    'gJfagKf1frfsf9fXf_fVf2frfwf1f0gWftfvfDhFf0gWfygRfrgtgEfxf0g_gAgCgMgAf5gJfufkgxftfvgdgGf_f8gDfjg7gjfdfwgFfwgvfqd2f9f3goh4fTf_fmgXgKfUgggEfpfqgff4f6fpgAfHfzgFfhgS' +
    'gRfhfKhUgJgUfxgCf4hFf-fbgMg7gMgff9fgfff2f8ftgoedfigMf3gBgdgefrhEfFfyc_fJeogcfHeqc6bYghhRfdgpdigVgEfCgPfzfif5gxfigMcUf-fmf3gTgIgGgYfxfIfmfBfbcogsb2gKfZfkfPf_gWgC' +
    'fsgffdgeftfMfte6g1gJf9frfZgJfggfezfqfTf0ebgWesfBfMeZgThXfcejdkgSf3epgGf9fpf3gOe3gJeufwfvgMgAf-gNfRf5fIfngagGfIgjfhgbgKezfugSgUfhgMf6flgNfsfygWdqgMglgHgWf8gEffgG' +
    'f0f4f7fvf8gfgBepfufugxh8fTfnfcgNgJfYgKf1fhfogFfggAfWfwfef6f8fvgZfwfwe9g9f1gXfwgYf0g3f6fufxhHgEgHgOf9f2gFfwfjggfAf2gWgIgBfpgHfeg2f_faf8gBf5gzftd6f9f0gIiAfLgQfkgT' +
    'gRfUgegQf2fvgvgEgDfsf4e4fuf5frgkgWfSfXhAgPgPf1f-f7hAgDfdgNg6gSgZgOfTfif6gSfsgfeofggQf4f9gfgQf_hBe0fxdIfZekgde6eodIa-gohXfZgrcngBgIe4gSf7fWf0g_frgVbofdgAfsgsgfgK' +
    'gff3fDfMe-fRcrgxcBgQfffZfCgDg1gAfugxfVgcfke9fpeihHgEgNftfMgKfZgke2f5fEgCevgKeXeNe_ebgGhafVe0eZf6gBfMf9ftfjfzggfigBexfefWgAgOf_gHfMf4fKfrgSgJe-gNfqgGgSeZfmg2gQft' +
    'f_fqfcgJftgEgKd1gPgZgPf-f9gUfZgTgQf4f1gFf4gvfyegf6flf8hYfIfzfngDgGfXgOgRfvf7gdf9gAfjf-fWf0f3fsgQgCfrfdhNgBggf2gGf5gmf4fWgIhXgJgWgDfrfpgIf3fvgbeLfsgPgEf9f_gNf-hN' +
    'gCfyf7gEf3glfwe1fuf4fCgxfegJfugNgEfigCgXf4fxgqf1gCf1fyfTgBf6fxgWgCf0gFgsf1gbf3f8fxgwf-fogWg4gNgagFfQfmfrgKf1gbe-fvgFgFf9gJgLf7gyeefZc-fAeIggeoeWdHaxgohRfQg-b_gA' +
    'f-eugHf9faf4hVf0gMZufJf5fvgvgdgOgmf1fGe_eefTcrhAcegCfFfNe8gAg3gDfpgufXgefvezfeeFhXgEf1fze9gMfUgsevf9exd2d6gKeVekeWeCf-hke5erdggGfjexf_f_fyfxgkfLfnexfofGgGgOf7gI' +
    'fMfofGfDgkgEeZgqfKgTfmePfqgmgbf0gHf3fMf-fqgAgPdYgKgIf7gGf1f9fZgMeif3fNeye6gYgBePfpflgyhyeXfifMgOfPeIgGf8fsfsgWe9fsfTf1fHf8gGf-gPf6fee_fnf1gEfLgpfog7fzfIfzgWgIgA' +
    'gNf-fwf_f6fVgoeSfyf9f_fkfdfofVgvfZe0fAfjevgvfIc8fafSg8jtehe8fagHffdggJe0fMfJglfBgTfTfgeMgogBfjgwfnfPdwgnfPh8fFhdfeh2gIfCfyhHg-fegWfnejfhgZe1iDedfsgEf4fZfFf8eMg_' +
    'eYfdcpfVeegZd6d-dpaIgfhSfFg6bhf-f6evf8gIf1frhGf5gZaZfLfcfmg4gpgNg0fze_ezfJfUcNg7cZf5fNfLeegKhHf_fzgmfcgffxe4fVdfg3gYf1fqfGgKfEgve4fqfRgFeugDd5d7fAepf3h5emexehfi' +
    'gGfBf8f7fhftgqfvgIfUfhexgCgDgIgXfHfpfKfNgKgffMggfjgIgHeLffhMgeftgIfsfBgFfsf3gjdbgOgkgRf8fagTfOgXfvf1f1f4fqgofpeGfsfhfYhEeggMfhf-gHfEgRgbftf6gmf8f2fhf8e6f0f7fzgS' +
    'gCfpfehAgEgbf-gLf9gwgHfJgPhTgHgcf6fhfYgCgSfpg1eOffgWgAgHf-ggf9hqfzfuf2gAf5gpfqe8f1fue8ghfbgNftgNgIfigJgZf4fqgtgAgJfqf0fTf3gKfwgRgSfzgFgef-gLfyf3f5gkgAfsgVgsgNgg' +
    'gIfXfmfogQf9gkfKf1gRgEf1gDgJf_hHeFfZc6fsefgbdAdudnZ2gUhVfAhCbWfufzetfvgagOfpg9f4gEape3fRfZg8g4gMg7f2fBelfFfWcPhFc7f1fSfAeSgNhMgEfxgkfVgefuerfXdPgpgQfmf1fBgLe7gu' +
    'ecfafMgQeYf2d5dEeoedflhwetedd3fhf0etfxgQf3fcgefsgKfGfgekf7gDgJgUfAfXfJeIgKgde4grfXgWf_ddfYgtgdfngAf1fEgHfkf4glc8gQgef8f8fSgKe-gjfnfrfxf2frghfYeNfqfhfmhZekgDfUf0' +
    'gEe-gQgWfpfvgPf_gEfff3evfvf6fvgjf7fwfOhHf_ghf5gSfzgsgBfGgRhcgXgXgEfkfMgMf_fhgveOfogIf2gJfqgdfqhrftfbf7f2f5gnfzehfxftetg_e_gMfzgGgLfMf_glf6fsgsgDf7fhfpe5f6gSfpgd' +
    'gdfegVg0f7gdgBgCf3gygHfhgJg-glgmf8e9flfPgffogZfDfpgRf3gCgSgPgQhKd7fVcefyeqgdcadKd_ZggJhVe6hBa4fefseufhg1gzfkguf3gCarekfIfMhNhEgLg3f-fCeSfIfYcGhHeCgMe9eteVgShEgL' +
    'fxgjfUgXfqevfVc7gUf7fuf9e8gPe8gsepfSfIf-eVf7dycde5effShxeeejeRfSf3emf2gbgBfLgMfsf-fLfZeQf_gIgOgifCfOfDdrgDgje2g1figHgGdZfigdgffnf8f8fIf8foftgtchgOgegEfmfGf7e3g4' +
    'fgftfyf9fkgYfaeQf0fmfYg_eaf8fdf_gPe9gSgMfqfsgJgAgFfWf3edf6f4fygngRfnfNg8gDgnf_gkf6gtf6fFgUhXgegggEfhfQf6gEfhg3eKfZgTf4gCfogefchlfofff1f-f3gjfneaf1fzeqgdfGgMfogK' +
    'gPfLf_g4f7fugxgDf6fofie1fzgNfnglgWfWgOg1f0gafwgFf6g9gEfggggkgrgff9e2fYfSgtfpgve4fbgLf4f7gPgWgRhsd3fKcjf9eqgWcLcrd-ZufzgxewhLbPfNfle-fOhMhOfsgdf1gNbMeIfBesh3hggN' +
    'g5gMfEd6fDfdb3hLdIgZe7eOeTgQg5gHf0gmfFgSfweffUcHgFf2fzfke_gKe3g0e9fSfSgAedgBeVcLeoeUfQgxeceYeJfQgEe1frgagMfdgDftgMewfMdwfsgFgEgye_fqfMergAgxfDg2fpgBf_djf2g5gYfy' +
    'f-fbfDf4fkfihFcjf3gRgIf9fHf-fShRfEftfpfrfnggfferfrfgeygmecf-fZf8gEe2gOgbfrf1gEgEgDfMfre9f8gBfygcgTfgf1gyf8glfsgRfvgof5fXgZhYgVgTf6fCfSf0gHfvg2ekfegPf8f5figVfthf' +
    'flfuf1gFf2ghfqe3fqfwe3gkfEgQfogKf-fTfwgof1fjgYf6f4fjf2fWgBgGfwgfgjfqgFgXf4gNfvf2f-gff7fegTgvgSgof-fPfifjgQfxgwfAfxgGgCgBfrgTf6hNdbfWcagFe5gcb3bqeHZVfihFeqhFalfP' +
    'fXe8fAhkhofpgAf2gdbTdZegeyhnhCgVg2gdfIdYfGfebqhac_g4eoeJeogFgzf_f7gOe4gCfyecfUcWf3fkfffeejgBeMgyfAfFfMgKeIgNd4bgekeVejgkeIdyd_fUfzeIgCgQgSfCftfkgBe7fudqfKgJgDgo' +
    'e5fSfPdMf1gtfJhHfjfhf0dDgAgNgSfmgEfpfXfmf4fthQblgDgRf-fDfaf4fghsfIfTf6f2fbg2fMeRflfXfOgZeZflfPfmgAeygIftf7ftgCf4gEfKfieXgAgkfxgrgBfwfGgAfpgxfwhDf0g9f9fQf2hFghgR' +
    'gVfsfLflgRfjhDeafUgFf5f4ffgbfwgpftfgf8f_fqg9ftenf2fneagne3gQfegUgIe2f3hRfsfkgefuf5fhfTe3f6gxfkgtgqfLghgbf-gmf2gKgDhEgDfegmgngmgVf7eufPfGg6fgg5fIfTgCgGf6gCgPgZhs' +
    'eYehc9g-e5gSdubGdraxeZd_eJhDb3fMfWeydGiBhufHfGftgVbXfSb3eagMhIgghwhIfHcwf5ftcDhQbEgJe3a_gcf8g3fsffggeqgcgJejevbBetfkfofpePfye1hdccfEfMfQepfzehdJeUeIcec_d6fieRf2' +
    'e3eRfXftf4fEfUfxgCepfVeEe2gEfugNf5gbf_flgUgIe4hPfUfkfddxhngmgnfcgGe2emfYgLfNfbcafKfvgGf8eXgpfwgMfBfvf4fefjf4fcfDfsfneSfteSgFfMf1f_fAfzgLgFfhfyfvgDfQfjfbfzgFfvgP' +
    'gBfqgGf3f4gbftgefzgPgAfgg5hFgYgFfve0fHfdgVfrg8epfkgMgCf9evgKf6gVf3fxfvgGftgafsfDfzfsfPgzfGgNfcgYgIffgAgagBfjgMfwgKfqfyfmfyf9f2gxgRffgBgZgCgefpf0fugbgIfrgYgogXgq' +
    'f6fQfefdgDfxhGfEf2gQgEf4flgXf5g7bKficqgbeqiPcVbTd4ZoccYqeXfrcIfxfZfQeehihffjfIfwghcMdidddkhGgjghhJhMfVcJf2gKcHhma9gae4cAfieAglgdf5fNeDfXgke3fJaMfZfWfjfEd0fPeSfz' +
    'ecfIe5fEd9gWdoaWeedxendXe6dydkfXfAdogWfwgQfGfNfif5eSfhdOfUgWfvgYfCfHfNedfmgWe0gnfogIf6dKgSiTfzgMf8fZepfogKe-g6cEgQfff3eugNgEfLgJe7e-fufbfIgTepd5flfaecfPeSf5fJgB' +
    'gHeYfufof9fcfWfjf1e2e0dcfmgpfhgkgbgAfEe_fmgbfyhYf3hRf7fCgEiHgYgWgGfke1fWgyfNgdeSfRgGf6fpfMgSfhgGfveofkf7fUgufDemfdfUejgheigmfXgigaeue-g8fpfMgSfggDfSe8e6fvg3fEg4' +
    'hOe1gVftfsg1ffhQfwh-gFfQhIg8hJgifveee3ekhvfUhWfAe8gMf3foeDgPgzgzY-fpdIgFd5h-b6Z8ePZgbbUiegfgdGgEfze8eGhAhPfoe7fogocfdMdeeDhcgWgUg-hQfScXfsgDcXhybpgSfKa3gQfegWga' +
    'f2ePeRe_hFe_e6aTfzedfwfSdrfNeidtdte3e-eteJgHdzakeqd7eaduemd9dEfPfidUgVfwgOfMe_fpf2dafocSfDghfigIfIfefSerfTgLe0gtflf8f0dngihXf4f4fzfMeLfkgVe4gzbhgNf1f8e6gLgJfofl' +
    'fTesflfofEgHezd_fQfJelfdeKf9ewgKgdeCfqfafyfhfZfsgEereldjf0gsfagTgUf4fNe9ffgafYhffzhMf4e7gjhVgjgHf8fLenfPg1fGggeSfLf-gCf0e-gUf0fgf3e_ftf6fcgcfJeofhffehgSeXhCfOg9' +
    'gSeme0gwfdfPgOfugGfQfLe3fsg8fNgqhAezg0fTfwgnfohZfyiOf_fVhWgnhngbfzege-ethefhhTeze-gGf8f6dcgigugZXkfydJeWd6gHbTZBewZkafT3ejfacxgNfYeXdZgug6fqfSfogZbJdLdYfqhfgYgp' +
    'g0hPfNcufmflceh-cQgWfNabhAfhgLgPfmc6eCelhie1euZfgGd4fsfLdgfVfaaOdFfCe2eMeeeveBbdehd8dpdBeAd2dRfcfKc0ghfugEfVe3fsfsdVe0bGfmgqfUgLfNgBfWffe6fuejg_ftfXfodwhIhQf3e-' +
    'fmd_dofAgue0gdb1gPgSgAe5f8gjf4e8fYfDfcfhfGfjfCeQfRfRerfeeAgDeXgCgYdxflfifsfafUfwgAete7eAgBg2fQf9f8f3feepfngOfQhufzhAfye6g2gYgoftfueueke4g2fKgTeWfEgRf4fzecgrgIfN' +
    'f5fDfugHfWgEfZe4fefWelgfeKgzfGgmgHe0eugTfvfEf5fjf5fQfifIf7gifWfyhKfHg3fDfygrfxhwfziCf5fghdgVhxgVfxe4fPe-hIfoh1e-fOgbf-f2cmgPgwgTXWgHdldmd-dsbaXpewZuaqTzelfQcng9' +
    'eyd3cxgfgkfUfYfsgCZvc0bkghhAgMgugog5fKcNflfoc7iDefgKfXZhhdfWgSdZfXbReReWiEepfhYxgYc_f1fbdlfagTZQcie4eSd0evcodvcSewdudncKdMeRdfg0esbag5fif9fRfDf0fodGdkb1fkgFfvfN' +
    'e6f_fafnerfpeXhPfwbbfodWhsgUgIdEfHdPdbeThqetf6cQgAfOf2exfchBf6dbfbexfXfdewewe7eie8fWeVfqd_gAeNhFgbd9fIfcfyfOepfsf9eifAezfogXfafMfcfpgCeqfvf9fghkf0eNf8fTg6fvhJfK' +
    'fOemeZeugmfUgeeRe7f3f7fpdsgcgCfWgLfMfjf2fVgMfXfAfbfUemgYd4g3e7gugLe7e2f3f9fHfsf4f_fPfffVgDgDflfZhDfEhReif8grfuiBf3grgAfrhNgPiFgffrfHfLfOg5fjihe-fUgMf3gActgEgogK' +
    'XRgBdsdid4ckbGXkfbaIZsURexfdb7h1fPckdEgRgNfJfOfxfsZudBb-hHgLg4gxgPgRfSazfpf8dliAfQf1fMYDhieKgxbtfeaWePeZiFe6gCXfgacOfefkdnfEhLZqcde7eUeCelb4c4bmekdxdVb5cwecdBg6' +
    'gMaufnfIfoeqfYfwflddcYcEfef3f3ewenf2fSgFetgMd_hkfgZ6fqdZh6eug6cIfIcTdYeshzf1eycZgUdif5eqfHgdgbdRfefHfdflerekfAeme-fVd5fZdmf6eRhDg8eAfEfWf0e7edfrfxele8e0fkf-gBfH' +
    'fDfUgGeQf1f5fghbf3ekf3fWhMfChKfGe6eeeOeogofigdeZe8fbf8fvcdgAgDfXgKfSfsf0fcf6fWfCfifke9gVeQhPfEg5gXe6fMgCf7fTfffwf6fWfsfbgKf-fjfehVe8hee-gGgof4iDf0gafzfshDgjh6gn' +
    'fifKfJfMg4foibfAfTf_gFf3dRfzgfgPTldfXTbzdeYuWTJJeLReTdJLdPjfXqjVe9Y2XUbdc1dOcghoemYLZwVnkjfShehCxRZyeAOrhRh3Vzk_b7iNaROnileDi9o4faTWcZaUmkonf8OEdTYTdSeJbGegfrRL' +
    'hag9dehxi6aijIqHmvnigFZhjrZIm7ZKfClHcRcSddgmc4fCiur0gFhhamdMazYpWyb7g8fCh0cnbUY9qBXImym0beYca-aFgOjWjTb4YGffZqn7Zwdvhlhie4cicWaAagdqSzfMdhaia7ZveTbfazYRdmW-dmbZ' +
    'fJcwaSc8cNcabtazfPgMbzaNajfFakaZYzZodFbifcegPyczdWZDe7d8dFb4eVaRfWd-eYZtY9czdFbPYNdHe7eabSd2aoaf';
var TB_W2 = 'gibqabfRfGg6aHe6yOgsfWUddlbVh1ktiwaxcibghzcReTe-dJbAg4YGfLmtfXe6e6i1eYeTgLdCczhhh9fEeccxg4gqgbe7jCg6bJfMe5gUgUaGZUhrg8cjfDf-hvfEevf-h5grdkcwdygck-eFaZfpSuf3ejd7' +
    'gdfUfwgke3frhWhGggeofJfPgqmUi_bzgygmfPfVfdgWhSg8hOhhgEeLfJe1gUiBiLYyc9fVxTexhBg8R3ewcugpgkf0c0dyWVfMhFh5g-gFeogmlogJg5hAfBhBgXejgNeVd7fWfGgcepZqhyfIfJgcg8gkfOfV' +
    'fdgxgzhmg0ePcvgQfUfxhYkzjaeJgGf9azbpeReNgnfAfHh1hScdjugzdlpFknaYf6dUdZ';
var tbNet = null;
function tbRead(t) {
    var out = [];
    for (var i = 0; i < t.length; i += 2)
        out.push((TB_ABC.indexOf(t.charAt(i)) * 64 + TB_ABC.indexOf(t.charAt(i + 1)) - 2048) / 100);
    return out;
}
// Seat p has just moved: how good is it for p? target 1: only winning counts.
function tbValue(st, p) {
    if (st.off[p] === 15)
        return 2 + (st.off[1 - p] === 0 ? 1 : 0);
    if (!tbNet)
        tbNet = { a: tbRead(TB_W1), b: tbRead(TB_W2) };
    var a = tbNet.a, b = tbNet.b, sum = [];
    var j;
    for (j = 0; j < 64; j++)
        sum.push(a[196 * 64 + j]);
    var put = function (at, v) {
        var o = at * 64;
        for (var k = 0; k < 64; k++)
            sum[k] += a[o + k] * v;
    };
    for (var s = 0; s < 2; s++) {
        var who = s ? 1 - p : p, base = s * 98;
        for (var r = 1; r <= 24; r++) {
            var c = twOwn(st, who, r);
            if (!c)
                continue;
            var f = base + (r - 1) * 4;
            put(f, 1);
            if (c > 1)
                put(f + 1, 1);
            if (c > 2)
                put(f + 2, 1);
            if (c > 3)
                put(f + 3, (c - 3) / 2);
        }
        if (st.bar[who])
            put(base + 96, st.bar[who] / 2);
        if (st.off[who])
            put(base + 97, st.off[who] / 15);
    }
    var o = [b[192], b[193], b[194]];
    for (j = 0; j < 64; j++) {
        var h = 1 / (1 + Math.exp(-sum[j]));
        for (var q = 0; q < 3; q++)
            o[q] += h * b[j * 3 + q];
    }
    var win = 1 / (1 + Math.exp(-o[0]));
    // over several games a mars is worth two of them
    return st.target === 1 ? win : win + 0.5 / (1 + Math.exp(-o[1])) - 0.5 / (1 + Math.exp(-o[2]));
}
// Dashboard: every match being played now, search by match id / email / wallet number / name,
// and a referee's live, read-only look inside a match: both hands, every move and its timing.
// Players are not told in the match; every look is written to the audit log, and nobody can look
// into a match he plays in.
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
            var objs = chFind(nk, "value->>'creatorId' = $1 OR value->>'opponentId' = $1", [who[0]], 100);
            for (var o = 0; o < objs.length; o++) {
                var c = objs[o].ch;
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
function alHands(eng) {
    var out = [[], []];
    if (eng.hands)
        for (var s = 0; s < 2; s++)
            for (var i = 0; i < eng.hands[s].length; i++)
                out[s].push(JSON.stringify(eng.hands[s][i]));
    return out;
}
function alPush(t, item) {
    item.n = ++t.n;
    t.list.push(item);
    if (t.list.length > 300)
        t.list.shift();
}
// Called after every step of a game: writes down what changed, with the time it took. Kept in
// the match's memory only; players never receive it.
function alTrack(state) {
    var e = state.engine;
    if (!e)
        return;
    var now = Date.now();
    var round = e.roundNo || e.round || e.gameNo || 1;
    var t = state.trail;
    if (!t) {
        state.trail = { n: 0, at: now, moves: e.moves, round: round, hands: alHands(e), list: [], away: [0, 0] };
        return;
    }
    if (e.moves === t.moves && round === t.round)
        return;
    var hands = alHands(e);
    if (round !== t.round)
        alPush(t, { at: now, k: 'round', round: round });
    else {
        var l = e.last;
        var item = { at: now, ms: now - t.at };
        if (l) {
            item.seat = l.seat;
            item.k = l.kind;
            if (l.card >= 0)
                item.card = l.card;
            if (l.a >= 0)
                item.tile = [l.a, l.b];
            if (l.kind === 'move') {
                item.from = l.from;
                item.to = l.to;
                item.hit = l.hit;
            }
            if (l.dice)
                item.dice = l.dice;
            if (l.kind === 'draw') {
                // which card or tile came from the stock
                var before = t.hands[l.seat].slice();
                for (var i = 0; i < hands[l.seat].length; i++) {
                    var at = before.indexOf(hands[l.seat][i]);
                    if (at >= 0)
                        before.splice(at, 1);
                    else
                        item.got = JSON.parse(hands[l.seat][i]);
                }
            }
            if (l.kind === 'open' || l.kind === 'meld' || l.kind === 'add') {
                var gone = [];
                for (var g = 0; g < t.hands[l.seat].length; g++)
                    if (hands[l.seat].indexOf(t.hands[l.seat][g]) < 0)
                        gone.push(JSON.parse(t.hands[l.seat][g]));
                item.cards = gone;
            }
            alPush(t, item);
        }
        else if (e.lastSeat >= 0) {
            item.seat = e.lastSeat;
            item.k = 'throw';
            item.dice = e.dice;
            item.gain = e.lastGain;
            alPush(t, item);
        }
    }
    t.at = now;
    t.moves = e.moves;
    t.round = round;
    t.hands = hands;
}
// A player's app went to the background or came back.
function alMark(state, seat, kind) {
    var t = state.trail;
    if (!t || state.ended)
        return;
    if (kind === 'away')
        t.away[seat]++;
    alPush(t, { at: Date.now(), seat: seat, k: kind });
}
// ---------------------------------------------------------------- the referee's look
// What these two have played against each other before: the same two again and again with the
// money always going one way is how balances are passed between accounts.
function alPair(nk, a, b) {
    var rows = chFind(nk, "value->>'status' = 'resolved' AND ((value->>'creatorId' = $1 AND value->>'opponentId' = $2) OR (value->>'creatorId' = $2 AND value->>'opponentId' = $1))", [a, b], 200);
    var out = { games: 0, wins: [0, 0], net: [0, 0] };
    for (var i = 0; i < rows.length; i++) {
        var c = rows[i].ch;
        var w = c.winnerId === a ? 0 : c.winnerId === b ? 1 : -1;
        if (w < 0)
            continue;
        out.games++;
        out.wins[w]++;
        out.net[w] += rxPrize(c.stake, 2) - c.stake;
        out.net[1 - w] -= c.stake;
    }
    return out;
}
function rpcAdminMatchView(ctx, logger, nk, payload) {
    var me = rxRequireRole(ctx, nk, 'referee');
    var req = rxParse(payload || '{}');
    var id = String(req.matchId || '');
    if (!id)
        throw rxError(ERR.INVALID, 'matchId required');
    var data = '';
    try {
        data = nk.matchSignal(id, 'admin_view:' + me);
    }
    catch (e) {
        throw rxError(ERR.NOT_FOUND, 'match ended');
    }
    if (!data)
        throw rxError(ERR.NOT_FOUND, 'match ended');
    var v = rxParse(data);
    if (rxIndexOf(v.players || [], me) !== -1)
        throw rxError(ERR.PERMISSION, 'own match');
    if (!v.seen) {
        // written before anything is shown
        adAudit(nk, ctx, 'watch', { username: (v.names || []).join(' / '), note: String(v.game || '') + ' ' + id.split('.')[0] });
        try {
            nk.matchSignal(id, 'admin_seen:' + me);
        }
        catch (e) { }
    }
    if (req.open && v.players && v.players.length === 2)
        v.pair = alPair(nk, v.players[0], v.players[1]);
    return JSON.stringify(v);
}
// Shared by the games' match signal handlers.
function alSignal(state, view, game, data) {
    var cut = data.indexOf(':');
    var what = cut < 0 ? data : data.substr(0, cut);
    var who = cut < 0 ? '' : data.substr(cut + 1);
    if (what === 'admin_seen') {
        if (!state.reviewers)
            state.reviewers = {};
        state.reviewers[who] = true;
        return 'ok';
    }
    if (what !== 'admin_view' || !who)
        return '';
    var out = {};
    if (view)
        for (var f in view)
            out[f] = view[f];
    var eng = state.engine;
    delete out.hand;
    delete out.otherHand;
    delete out.oppHand;
    if (eng && eng.hands)
        out.hands = eng.hands;
    if (eng && eng.taken !== undefined)
        out.taken = eng.taken;
    out.legal = [];
    out.game = game;
    out.names = state.names;
    out.players = state.players;
    out.challengeId = state.challengeId;
    out.stake = state.stake;
    out.prize = rxPrize(state.stake, 2);
    out.bots = state.bots || [false, false];
    out.started = !!eng;
    out.ended = state.ended;
    out.result = state.result || null;
    out.deadlineIn = Math.max(0, (state.deadline || 0) - Date.now());
    out.now = Date.now();
    out.timeouts = state.timeouts || [0, 0];
    out.gone = [];
    for (var s = 0; s < state.players.length; s++)
        out.gone.push(!!state.leftAt[state.players[s]]);
    // the table exactly as a spectator's app receives it: the dashboard opens the app's own table
    if (state.shown) {
        out.table = rxParse(state.shown.view);
        out.table.deadlineIn = out.deadlineIn;
        out.tableOp = state.shown.op;
    }
    out.trail = state.trail ? state.trail.list.slice(-120) : [];
    out.away = state.trail ? state.trail.away : [0, 0];
    out.seen = !!(state.reviewers && state.reviewers[who]);
    return JSON.stringify(out);
}
// News for the team: a deposit or a withdrawal is asked for, a player looks for an opponent, a
// prediction waits. Each is kept in one short list the dashboard shows, and sent to the phones and
// computers where a member of the team turned notifications on in the dashboard.
//
// A phone's address is kept with the push tokens of the staff account (86_push); what each member
// wants to hear, and the last time they looked, is in 'staff_push'.
var AL = {
    FEED: 'staff_feed', PREFS: 'staff_push', KEEP: 80,
    // who hears what; the owner hears everything
    ROLE: { deposit: 'treasurer', withdraw: 'treasurer', verify: 'treasurer', game: 'referee', support: 'referee', dispute: 'referee', bet: 'content' },
};
function alPrefs(nk, userId) {
    var o = nk.storageRead([{ collection: AL.PREFS, key: 'prefs', userId: userId }]);
    var v = o.length ? o[0].value : {};
    return { off: v.off || [], gameMin: Number(v.gameMin) || 0, seen: Number(v.seen) || 0, version: o.length ? o[0].version : '*' };
}
function alSavePrefs(nk, userId, p) {
    nk.storageWrite([{ collection: AL.PREFS, key: 'prefs', userId: userId, value: { off: p.off, gameMin: p.gameMin, seen: p.seen }, permissionRead: 0, permissionWrite: 0 }]);
}
// The accounts that turned notifications on somewhere.
function alMembers(nk) {
    var o = nk.storageRead([{ collection: AL.PREFS, key: 'members', userId: RX.SYSTEM_USER }]);
    return { ids: o.length ? o[0].value['ids'] || [] : [], version: o.length ? o[0].version : '*' };
}
function alMember(nk, userId, on) {
    for (var a = 0; a < 4; a++) {
        var cur = alMembers(nk), has = rxIndexOf(cur.ids, userId) !== -1;
        if (has === on)
            return;
        var ids = cur.ids.filter(function (x) { return x !== userId; });
        if (on)
            ids.push(userId);
        try {
            nk.storageWrite([{ collection: AL.PREFS, key: 'members', userId: RX.SYSTEM_USER, value: { ids: ids.slice(-60) }, version: cur.version, permissionRead: 0, permissionWrite: 0 }]);
            return;
        }
        catch (e) { }
    }
}
function alHears(roles, kind) {
    return rxIndexOf(roles, 'owner') !== -1 || rxIndexOf(roles, AL.ROLE[kind]) !== -1;
}
function alFeed(nk) {
    var o = nk.storageRead([{ collection: AL.FEED, key: 'list', userId: RX.SYSTEM_USER }]);
    return { items: o.length ? o[0].value['items'] || [] : [], version: o.length ? o[0].version : '*' };
}
function alMoney(n) {
    return rxNum(n || 0) + ' د.ع';
}
// Tells the team. It never gets in the way of what the player did, which is already saved.
function alTell(ctx, nk, logger, kind, title, body, amount) {
    try {
        var item = { id: nk.uuidv4().slice(0, 8), at: Date.now(), kind: kind, title: title, body: String(body).substr(0, 180), amount: Number(amount) || 0 };
        for (var a = 0; a < 5; a++) {
            var f = alFeed(nk);
            try {
                nk.storageWrite([{ collection: AL.FEED, key: 'list', userId: RX.SYSTEM_USER, value: { items: [item].concat(f.items).slice(0, AL.KEEP) }, version: f.version, permissionRead: 0, permissionWrite: 0 }]);
                break;
            }
            catch (e) { }
        }
        if (!nk.localcacheGet('rx_fcm_sa', ''))
            return;
        alMembers(nk).ids.forEach(function (id) {
            try {
                var p = alPrefs(nk, id);
                if (rxIndexOf(p.off, kind) !== -1 || (kind === 'game' && item.amount < p.gameMin))
                    return;
                if (!alHears(rxRolesOf(ctx, nk, id), kind))
                    return;
                pushSend(nk, id, title, item.body, { kind: kind, id: item.id });
            }
            catch (e) {
                logger.warn('team news: %s', String(e.message || e));
            }
        });
    }
    catch (e) {
        logger.warn('team news: %s', String(e.message || e));
    }
}
// How many of each kind wait for somebody.
function alCounts(nk, roles) {
    var ask = {
        deposit: [SL_ORDERS, 'pending'], withdraw: [WD_COLLECTION, 'pending'], verify: [VF_REQ, 'pending'],
        support: [SP_COLLECTION, 'open'], dispute: [CH_COLLECTION, 'disputed'], game: [CH_COLLECTION, 'open'], bet: [RV.WAIT, ''],
    };
    var out = {};
    for (var k in ask) {
        if (!alHears(roles, k))
            continue;
        out[k] = Number(nk.sqlQuery("SELECT COUNT(*) AS n FROM storage WHERE collection = $1 AND user_id = $2 AND ($3 = '' OR value->>'status' = $3)", [ask[k][0], RX.SYSTEM_USER, ask[k][1]])[0]['n']) || 0;
    }
    return out;
}
// {} the list, the counts and my choices. With token: this device gets the notifications;
// forget: it does not any more. off, gameMin: what I want to hear. seen: I have looked.
// test: one to my own devices.
function rpcAdminAlerts(ctx, logger, nk, payload) {
    var me = adStaff(ctx, nk), q = rxParse(payload || '{}');
    var tokenOk = function (t) { return typeof t === 'string' && t.length >= 20 && t.length <= 4096 && /^[A-Za-z0-9_:\-]+$/.test(t); };
    var p = alPrefs(nk, me.userId), sent = undefined;
    if (q.token !== undefined || q.forget !== undefined) {
        var token = q.token !== undefined ? q.token : q.forget;
        if (!tokenOk(token))
            throw rxError(ERR.INVALID, 'bad token');
        for (var a = 0; a < 4; a++) {
            var cur = pushTokens(nk, me.userId), list = cur.tokens.filter(function (t) { return t !== token; });
            if (q.token !== undefined)
                list.unshift(token);
            try {
                pushSaveTokens(nk, me.userId, list.slice(0, PUSH_MAX_TOKENS), cur.version);
                alMember(nk, me.userId, list.length > 0);
                break;
            }
            catch (e) { }
        }
    }
    if (q.off !== undefined || q.gameMin !== undefined || q.seen === true) {
        if (q.off !== undefined) {
            if (!Array.isArray(q.off))
                throw rxError(ERR.INVALID, 'off is a list');
            p.off = Object.keys(AL.ROLE).filter(function (k) { return rxIndexOf(q.off, k) !== -1; });
        }
        if (q.gameMin !== undefined) {
            var min = Number(q.gameMin);
            if (!(min >= 0) || min !== Math.floor(min) || min > 1000000000)
                throw rxError(ERR.INVALID, 'the lowest amount is a whole number');
            p.gameMin = min;
        }
        if (q.seen === true)
            p.seen = Date.now();
        alSavePrefs(nk, me.userId, p);
    }
    if (q.test === true) {
        if (nk.localcacheGet('al_test_' + me.userId, 0))
            throw rxError(ERR.FAILED_PRECONDITION, 'wait a few seconds');
        nk.localcachePut('al_test_' + me.userId, 1, 5);
        sent = pushSend(nk, me.userId, 'الإشعارات تعمل', 'هكذا يصلك طلب الإيداع والسحب ومن يبحث عن خصم.', { kind: 'test', id: 'test' });
    }
    var items = alFeed(nk).items.filter(function (x) { return alHears(me.roles, x.kind); });
    return JSON.stringify({
        items: items, unread: items.filter(function (x) { return x.at > p.seen; }).length, seen: p.seen,
        off: p.off, gameMin: p.gameMin, kinds: Object.keys(AL.ROLE).filter(function (k) { return alHears(me.roles, k); }),
        devices: pushTokens(nk, me.userId).tokens.length, push: !!nk.localcacheGet('rx_fcm_sa', ''), counts: alCounts(nk, me.roles), sent: sent,
    });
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
    rcSeed(nk);
    initializer.registerBeforeAuthenticateEmail(axBeforeEmail);
    initializer.registerAfterAuthenticateEmail(rxAfterAuthEmail);
    initializer.registerBeforeAuthenticateDevice(axBeforeDevice); // visitors only, see 82_auth
    initializer.registerBeforeAuthenticateGoogle(axBeforeGoogle); // Google account (Firebase project RivalX)
    initializer.registerAfterAuthenticateGoogle(axAfterGoogle);
    initializer.registerBeforeAuthenticateCustom(stBeforeCustom); // dashboard staff only
    // the ready-made doors nobody needs (81_doors)
    initializer.registerBeforeLinkApple(drShut);
    initializer.registerBeforeLinkCustom(drShut);
    initializer.registerBeforeLinkDevice(drShut);
    initializer.registerBeforeLinkEmail(drShut);
    initializer.registerBeforeLinkFacebook(drShut);
    initializer.registerBeforeLinkFacebookInstantGame(drShut);
    initializer.registerBeforeLinkGameCenter(drShut);
    initializer.registerBeforeLinkGoogle(drShut);
    initializer.registerBeforeLinkSteam(drShut);
    initializer.registerBeforeUnlinkApple(drShut);
    initializer.registerBeforeUnlinkCustom(drShut);
    initializer.registerBeforeUnlinkDevice(drShut);
    initializer.registerBeforeUnlinkEmail(drShut);
    initializer.registerBeforeUnlinkFacebook(drShut);
    initializer.registerBeforeUnlinkFacebookInstantGame(drShut);
    initializer.registerBeforeUnlinkGameCenter(drShut);
    initializer.registerBeforeUnlinkGoogle(drShut);
    initializer.registerBeforeUnlinkSteam(drShut);
    initializer.registerBeforeAuthenticateApple(drShut);
    initializer.registerBeforeAuthenticateFacebook(drShut);
    initializer.registerBeforeAuthenticateFacebookInstantGame(drShut);
    initializer.registerBeforeAuthenticateGameCenter(drShut);
    initializer.registerBeforeAuthenticateSteam(drShut);
    initializer.registerBeforeUpdateAccount(drShut);
    initializer.registerBeforeListMatches(drShut);
    initializer.registerBeforeDeleteAccount(drBeforeDelete);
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
    initializer.registerRpc('my_bets', rpcMyBets);
    initializer.registerRpc('bot_offer', rpcBotOffer);
    initializer.registerRpc('admin_bots', rpcAdminBots);
    initializer.registerRpc('admin_live', rpcAdminLive);
    initializer.registerRpc('admin_match_view', rpcAdminMatchView);
    initializer.registerRpc('set_tawla_dice', rpcSetTawlaDice);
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
    initializer.registerRpc('treasury_take', rpcTreasuryTake);
    initializer.registerRpc('admin_release_stuck', rpcAdminReleaseStuck);
    initializer.registerRpc('treasury_audit', rpcTreasuryAudit);
    initializer.registerRpc('admin_me', rpcAdminMe);
    initializer.registerRpc('admin_overview', rpcAdminOverview);
    initializer.registerRpc('bank_mint', rpcBankMint);
    initializer.registerRpc('bank_burn', rpcBankBurn);
    initializer.registerRpc('bank_holders', rpcBankHolders);
    initializer.registerRpc('bank_status', rpcBankStatus);
    initializer.registerRpc('admin_user_search', rpcAdminUserSearch);
    initializer.registerRpc('admin_user_get', rpcAdminUserGet);
    initializer.registerRpc('admin_user_ban', rpcAdminUserBan);
    initializer.registerRpc('admin_challenges', rpcAdminChallenges);
    initializer.registerRpc('admin_alerts', rpcAdminAlerts);
    initializer.registerRpc('admin_matches', rpcAdminMatches);
    initializer.registerRpc('bank_integrity', rpcBankIntegrity);
    initializer.registerRpc('staff_list', rpcStaffList);
    initializer.registerRpc('staff_save', rpcStaffSave);
    initializer.registerRpc('staff_invite', rpcStaffInvite);
    initializer.registerRpc('staff_disable', rpcStaffDisable);
    initializer.registerRpc('gift_send', rpcGiftSend);
    initializer.registerRpc('content_get', rpcContentGet);
    initializer.registerRpc('content_set', rpcContentSet);
    initializer.registerRpc('channel_get', rpcChannelGet);
    initializer.registerRpc('pred_home', rpcPredHome);
    initializer.registerRpc('pred_quote', rpcPredQuote);
    initializer.registerRpc('odds_live', rpcOddsLive);
    initializer.registerRpc('odds_match', rpcOddsMatch);
    initializer.registerRpc('feed_get', rpcFeedGet);
    initializer.registerRpc('pred_place', rpcPredPlace);
    initializer.registerRpc('coupon_quote', rpcCouponQuote);
    initializer.registerRpc('coupon_place', rpcCouponPlace);
    initializer.registerRpc('admin_bets', rpcAdminBets);
    initializer.registerRpc('admin_bet_decide', rpcAdminBetDecide);
    initializer.registerRpc('app_update', rpcAppUpdate);
    initializer.registerRpc('admin_update', rpcAdminUpdate);
    initializer.registerRpc('results_home', rpcResultsHome);
    initializer.registerRpc('admin_results', rpcAdminResults);
    initializer.registerRpc('my_news', rpcMyNews);
    initializer.registerRpc('races_home', rpcRacesHome);
    initializer.registerRpc('race_place', rpcRacePlace);
    initializer.registerRpc('race_quote', rpcRaceQuote);
    initializer.registerRpc('calls_home', rpcCallsHome);
    initializer.registerRpc('call_create', rpcCallCreate);
    initializer.registerRpc('call_take', rpcCallTake);
    initializer.registerRpc('call_cancel', rpcCallCancel);
    initializer.registerRpc('call_refuse', rpcCallRefuse);
    initializer.registerRpc('arena_alerts', rpcArenaAlerts);
    initializer.registerRpc('admin_races', rpcAdminRaces);
    initializer.registerRpc('admin_limits', rpcAdminLimits);
    initializer.registerRpc('admin_limits_set', rpcAdminLimitsSet);
    initializer.registerRpc('admin_race_save', rpcAdminRaceSave);
    initializer.registerRpc('admin_race_result', rpcAdminRaceResult);
    initializer.registerRpc('active_match', rpcActiveMatch);
    initializer.registerRpc('match_result', rpcMatchResult);
    initializer.registerRpc('channel_part', rpcChannelPart);
    initializer.registerRpc('channel_put', rpcChannelPut);
    initializer.registerRpc('channel_save', rpcChannelSave);
    initializer.registerRpc('channel_big', rpcChannelBig);
    initializer.registerRpc('channel_big_start', rpcChannelBigStart);
    initializer.registerRpc('channel_big_done', rpcChannelBigDone);
    initializer.registerRpc('channel_job', rpcChannelJob);
    initializer.registerRpc('channel_job_done', rpcChannelJobDone);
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
    // the clock that judges the slips of players who are away
    try {
        nk.leaderboardCreate(RS.CLOCK, true, 'descending', 'set', '*/2 * * * *', {}, false);
    }
    catch (e) {
        logger.warn('results clock: %s', String(e));
    }
    initializer.registerLeaderboardReset(rsClock);
    logger.info('RivalX modules loaded');
}
