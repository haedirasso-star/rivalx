"use strict";
// RivalX server configuration.
// Every value here is read by the server only; clients never decide coins or results.
var RX = {
    SYSTEM_USER: '00000000-0000-0000-0000-000000000000',
    // Economy
    CURRENCY: 'coins',
    WELCOME_COINS: 500,
    DAILY_COINS: 100,
    RAKE_PERCENT: 10, // platform fee burned from every pot (keeps the coin supply healthy)
    ALLOWED_STAKES: [0, 50, 100, 250, 500, 1000],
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
    ludo: { name: 'Ludo', level: 1, mode: 'realtime', players: 2 },
    domino: { name: 'Domino', level: 1, mode: 'coming_soon', players: 2 },
    cards: { name: 'Cards', level: 1, mode: 'coming_soon', players: 4 },
    pubgm: { name: 'PUBG Mobile', level: 3, mode: 'challenge', players: 2 },
    efootball: { name: 'eFootball', level: 3, mode: 'challenge', players: 2 },
    freefire: { name: 'Free Fire', level: 3, mode: 'challenge', players: 2 },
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
function rxIsAdmin(ctx, userId) {
    return rxInEnvList(ctx, 'RIVALX_ADMINS', userId);
}
function rxIsTreasurer(ctx, userId) {
    return rxInEnvList(ctx, 'RIVALX_TREASURERS', userId);
}
function rxInEnvList(ctx, name, userId) {
    var raw = (ctx.env && ctx.env[name]) || '';
    var ids = raw.split(',');
    for (var i = 0; i < ids.length; i++) {
        if (ids[i].replace(/\s/g, '') === userId)
            return true;
    }
    return false;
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
// Coins. Every change goes through nk.walletUpdate, which is atomic, refuses a negative
// balance and writes a ledger entry. The app can read balances but can never write them.
function rxBalance(nk, userId) {
    var acc = nk.accountGetId(userId);
    var w = acc.wallet || {};
    return typeof w[RX.CURRENCY] === 'number' ? w[RX.CURRENCY] : 0;
}
function rxCredit(nk, userId, amount, meta) {
    if (amount <= 0)
        return;
    var cs = {};
    cs[RX.CURRENCY] = amount;
    nk.walletUpdate(userId, cs, meta, true);
}
// Throws when the balance is too low (Nakama rejects a negative result).
function rxDebit(nk, userId, amount, meta) {
    if (amount <= 0)
        return;
    var cs = {};
    cs[RX.CURRENCY] = -amount;
    nk.walletUpdate(userId, cs, meta, true);
}
function rxStakeAllowed(stake) {
    return rxIndexOf(RX.ALLOWED_STAKES, stake) !== -1;
}
// Prize for the winner: the pot minus the platform fee.
function rxPrize(stake, players) {
    var pot = stake * players;
    return pot - Math.floor((pot * RX.RAKE_PERCENT) / 100);
}
// Pay the winner of a finished game and update everyone's rating.
function rxSettle(nk, logger, ref, game, stake, players, winnerId) {
    var prize = rxPrize(stake, players.length);
    if (stake > 0)
        rxCredit(nk, winnerId, prize, { reason: 'prize', ref: ref, game: game });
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
    logger.info('settled %s game=%s stake=%d winner=%s prize=%d', ref, game, stake, winnerId, prize);
    return prize;
}
function rxRefundAll(nk, ref, stake, paid, reason) {
    for (var i = 0; i < paid.length; i++)
        rxCredit(nk, paid[i], stake, { reason: reason, ref: ref });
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
                rxDebit(nk, p.userId, state.stake, { reason: 'escrow', ref: matchId, game: 'ludo' });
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
        chSave(nk, ch, version);
        rxSettle(nk, logger, 'ch:' + ch.id, ch.game, ch.stake, [ch.creatorId, ch.opponentId], ch.winnerId);
        return ch;
    }
    if (d.action === 'void') {
        ch.status = 'void';
        ch.resolvedBy = d.by;
        ch.resolvedAt = Date.now();
        chSave(nk, ch, version);
        rxRefundAll(nk, 'ch:' + ch.id, ch.stake, [ch.creatorId, ch.opponentId], 'refund_void');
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
        stake: ch.stake,
        prize: rxPrize(ch.stake, 2),
        status: ch.status,
        creator: { userId: ch.creatorId, username: ch.creatorName },
        opponent: ch.opponentId ? { userId: ch.opponentId, username: ch.opponentName } : null,
        room: isPlayer && ch.status === 'live' ? { name: ch.roomName, password: ch.roomPassword } : null,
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
    if (!RX_GAMES[game] || RX_GAMES[game].mode !== 'challenge')
        throw rxError(ERR.INVALID, 'game not available for challenges');
    if (!rxStakeAllowed(stake))
        throw rxError(ERR.INVALID, 'stake not allowed');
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
    var id = nk.uuidv4();
    try {
        rxDebit(nk, userId, stake, { reason: 'escrow', ref: 'ch:' + id, game: game });
    }
    catch (e) {
        throw rxError(ERR.FAILED_PRECONDITION, 'not enough coins');
    }
    var ch = {
        id: id,
        game: game,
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
    try {
        chSave(nk, ch, '*');
    }
    catch (e) {
        rxCredit(nk, userId, stake, { reason: 'refund_error', ref: 'ch:' + id });
        throw e;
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
        var mine = ch.creatorId === userId || ch.opponentId === userId;
        if (game && ch.game !== game)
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
    return JSON.stringify(chView(ch, userId, rxIsAdmin(ctx, userId)));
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
    try {
        rxDebit(nk, userId, ch.stake, { reason: 'escrow', ref: 'ch:' + ch.id, game: ch.game });
    }
    catch (e) {
        throw rxError(ERR.FAILED_PRECONDITION, 'not enough coins');
    }
    try {
        chSave(nk, ch, loaded.version); // fails if two people accept at the same moment
    }
    catch (e) {
        rxCredit(nk, userId, ch.stake, { reason: 'refund_race', ref: 'ch:' + ch.id });
        throw e;
    }
    return JSON.stringify(chView(ch, userId, false));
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
    chSave(nk, ch, loaded.version);
    rxCredit(nk, userId, ch.stake, { reason: 'refund_cancel', ref: 'ch:' + ch.id });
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
    if (ch.reports[userId])
        throw rxError(ERR.ALREADY_EXISTS, 'you already reported');
    var other = userId === ch.creatorId ? ch.opponentId : ch.creatorId;
    var who = String(req.winner || '');
    if (who !== 'me' && who !== 'opponent')
        throw rxError(ERR.INVALID, "winner must be 'me' or 'opponent'");
    var evidence = String(req.evidenceUrl || '').substr(0, 500);
    if (evidence && evidence.indexOf('https://') !== 0)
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
    if (!rxIsAdmin(ctx, userId))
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
    if (!rxIsAdmin(ctx, userId))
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
        chSave(nk, ch, loaded.version);
        rxRefundAll(nk, 'ch:' + ch.id, ch.stake, [ch.creatorId, ch.opponentId], 'refund_referee');
    }
    else {
        if (winner !== ch.creatorId && winner !== ch.opponentId)
            throw rxError(ERR.INVALID, 'winnerId must be a player or void');
        ch.status = 'resolved';
        ch.winnerId = winner;
        ch.resolvedBy = 'referee';
        ch.resolvedAt = Date.now();
        chSave(nk, ch, loaded.version);
        rxSettle(nk, logger, 'ch:' + ch.id, ch.game, ch.stake, [ch.creatorId, ch.opponentId], winner);
        var liars = challengeFalseReporters(ch, winner);
        for (var i = 0; i < liars.length; i++)
            rxAdjustTrust(nk, liars[i], -RX.TRUST_FALSE_REPORT_PENALTY);
    }
    logger.info('referee %s resolved %s -> %s', userId, ch.id, winner);
    return JSON.stringify(chView(ch, userId, true));
}
// Accounts, profile, daily reward, wallet history and leaderboards.
function rxAfterAuthDevice(ctx, logger, nk, data, request) {
    rxWelcome(ctx, logger, nk, data);
}
function rxAfterAuthCustom(ctx, logger, nk, data, request) {
    rxWelcome(ctx, logger, nk, data);
}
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
function rxWelcome(ctx, logger, nk, data) {
    if (!data.created || !ctx.userId)
        return;
    try {
        nk.storageWrite([
            { collection: 'profile', key: 'main', userId: ctx.userId, value: { trust: RX.TRUST_START }, version: '*', permissionRead: 2, permissionWrite: 0 },
        ]);
        rxCredit(nk, ctx.userId, RX.WELCOME_COINS, { reason: 'welcome' });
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
        isReferee: target === userId && rxIsAdmin(ctx, userId),
        isTreasurer: target === userId && rxIsTreasurer(ctx, userId),
    };
    if (target === userId) {
        out.coins = rxBalance(nk, userId);
        out.daily = rxDailyStatus(nk, userId);
    }
    return JSON.stringify(out);
}
function rpcProfileUpdate(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var req = rxParse(payload);
    var name = String(req.username || '').replace(/^\s+|\s+$/g, '');
    if (!/^[A-Za-z0-9_\.]{3,20}$/.test(name))
        throw rxError(ERR.INVALID, 'username must be 3-20 letters, digits, _ or .');
    try {
        nk.accountUpdateId(userId, name, null, null, null, null, null, null);
    }
    catch (e) {
        throw rxError(ERR.ALREADY_EXISTS, 'username taken');
    }
    return JSON.stringify({ username: name });
}
function rxToday() {
    return new Date().toISOString().substr(0, 10);
}
function rxDailyStatus(nk, userId) {
    var objs = nk.storageRead([{ collection: 'economy', key: 'daily', userId: userId }]);
    var last = objs.length > 0 ? objs[0].value['lastDay'] : '';
    return { available: last !== rxToday(), amount: RX.DAILY_COINS };
}
function rpcDailyClaim(ctx, logger, nk, payload) {
    var userId = rxRequireUser(ctx);
    var objs = nk.storageRead([{ collection: 'economy', key: 'daily', userId: userId }]);
    var version = objs.length > 0 ? objs[0].version : '*';
    var today = rxToday();
    if (objs.length > 0 && objs[0].value['lastDay'] === today)
        throw rxError(ERR.FAILED_PRECONDITION, 'already claimed today');
    try {
        nk.storageWrite([
            { collection: 'economy', key: 'daily', userId: userId, value: { lastDay: today }, version: version, permissionRead: 1, permissionWrite: 0 },
        ]);
    }
    catch (e) {
        throw rxError(ERR.FAILED_PRECONDITION, 'already claimed today');
    }
    rxCredit(nk, userId, RX.DAILY_COINS, { reason: 'daily', day: today });
    return JSON.stringify({ claimed: RX.DAILY_COINS, coins: rxBalance(nk, userId) });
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
// Treasury: the only way coins are created by people. Treasurers can
//  - look up any account and see whether it really holds coins on our servers (balance + full ledger check)
//  - send coins as a gift, award a winner, or correct a mistake
// Every action is idempotent (a retried request is never paid twice), capped, written to an
// append-only audit log that clients cannot read or write, and visible in the player's wallet history.
var TR_AUDIT = 'treasury_audit';
var TR_REQUESTS = 'treasury_requests';
var TR_STATS = 'treasury_stats';
function trRequireTreasurer(ctx) {
    var userId = rxRequireUser(ctx);
    if (!rxIsTreasurer(ctx, userId))
        throw rxError(ERR.PERMISSION, 'treasurers only');
    return userId;
}
function trFindUser(nk, query) {
    var q = String(query || '').replace(/^\s+|\s+$/g, '');
    if (!q)
        throw rxError(ERR.INVALID, 'username or user id required');
    var users = [];
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q)) {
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
    trRequireTreasurer(ctx);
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
    var by = trRequireTreasurer(ctx);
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
        if (amount > 0)
            rxCredit(nk, target.userId, amount, meta);
        else {
            try {
                rxDebit(nk, target.userId, -amount, meta);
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
    // Audit keys sort by time; entries are written once and never updated.
    var auditKey = String(9999999999999 - entry.at) + '-' + entry.id.substr(0, 8);
    nk.storageWrite([
        { collection: TR_AUDIT, key: auditKey, userId: RX.SYSTEM_USER, value: entry, version: '*', permissionRead: 0, permissionWrite: 0 },
        { collection: TR_REQUESTS, key: requestId, userId: RX.SYSTEM_USER, value: { by: by, at: entry.at, state: 'done', entry: entry }, permissionRead: 0, permissionWrite: 0 },
    ]);
    if (amount > 0) {
        try {
            nk.notificationSend(target.userId, 'coins', { amount: amount, kind: kind, note: note }, RX.NOTIFY_COINS_RECEIVED, null, true);
        }
        catch (e) { }
    }
    logger.info('treasury %s %s %d -> %s (%s) req=%s', by, kind, amount, target.userId, note, requestId);
    return JSON.stringify({ duplicate: false, entry: entry });
}
function rpcTreasuryAudit(ctx, logger, nk, payload) {
    var by = trRequireTreasurer(ctx);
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
// Entry point. Nakama calls InitModule once when the server starts.
// Handlers must be top-level functions passed by name (a Nakama JavaScript runtime rule).
function InitModule(ctx, logger, nk, initializer) {
    rxEnsureLeaderboards(nk, logger);
    initializer.registerAfterAuthenticateDevice(rxAfterAuthDevice);
    initializer.registerAfterAuthenticateCustom(rxAfterAuthCustom);
    initializer.registerAfterAuthenticateEmail(rxAfterAuthEmail);
    initializer.registerBeforeWriteStorageObjects(rxBlockClientStorageWrite);
    initializer.registerBeforeDeleteStorageObjects(rxBlockClientStorageDelete);
    initializer.registerRpc('games', rpcGames);
    initializer.registerRpc('profile_get', rpcProfileGet);
    initializer.registerRpc('profile_update', rpcProfileUpdate);
    initializer.registerRpc('daily_claim', rpcDailyClaim);
    initializer.registerRpc('wallet_ledger', rpcWalletLedger);
    initializer.registerRpc('leaderboard', rpcLeaderboard);
    initializer.registerRpc('challenge_create', rpcChallengeCreate);
    initializer.registerRpc('challenge_list', rpcChallengeList);
    initializer.registerRpc('challenge_get', rpcChallengeGet);
    initializer.registerRpc('challenge_accept', rpcChallengeAccept);
    initializer.registerRpc('challenge_cancel', rpcChallengeCancel);
    initializer.registerRpc('challenge_report', rpcChallengeReport);
    initializer.registerRpc('admin_disputes', rpcAdminDisputes);
    initializer.registerRpc('admin_resolve', rpcAdminResolve);
    initializer.registerRpc('treasury_lookup', rpcTreasuryLookup);
    initializer.registerRpc('treasury_grant', rpcTreasuryGrant);
    initializer.registerRpc('treasury_audit', rpcTreasuryAudit);
    initializer.registerMatch('ludo', {
        matchInit: ludoMatchInit,
        matchJoinAttempt: ludoMatchJoinAttempt,
        matchJoin: ludoMatchJoin,
        matchLeave: ludoMatchLeave,
        matchLoop: ludoMatchLoop,
        matchTerminate: ludoMatchTerminate,
        matchSignal: ludoMatchSignal,
    });
    initializer.registerMatchmakerMatched(rxMatchmakerMatched);
    logger.info('RivalX modules loaded');
}
