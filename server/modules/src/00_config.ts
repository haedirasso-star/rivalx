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
var RX_GAMES: { [id: string]: { name: string; level: number; mode: string; players: number } } = {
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
