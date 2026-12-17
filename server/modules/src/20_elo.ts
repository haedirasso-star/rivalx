// Elo rating maths. Pure functions, no server calls, so they are unit-tested directly.

function eloExpected(ratingA: number, ratingB: number): number {
  return 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
}

// New players move faster so they reach their true level quickly.
function eloK(gamesPlayed: number): number {
  return gamesPlayed < 30 ? 40 : 20;
}

// Returns the new ratings for a single game. scoreA: 1 win, 0 loss, 0.5 draw.
function eloUpdate(
  ratingA: number,
  gamesA: number,
  ratingB: number,
  gamesB: number,
  scoreA: number
): { a: number; b: number } {
  var expA = eloExpected(ratingA, ratingB);
  var expB = 1 - expA;
  var newA = Math.round(ratingA + eloK(gamesA) * (scoreA - expA));
  var newB = Math.round(ratingB + eloK(gamesB) * (1 - scoreA - expB));
  return { a: Math.max(100, newA), b: Math.max(100, newB) };
}

// Tier names shown in the app.
function eloTier(rating: number): string {
  if (rating >= 2000) return 'legend';
  if (rating >= 1700) return 'diamond';
  if (rating >= 1450) return 'platinum';
  if (rating >= 1250) return 'gold';
  if (rating >= 1100) return 'silver';
  return 'bronze';
}
