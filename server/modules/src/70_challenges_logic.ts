// Judging games played outside RivalX (PUBG Mobile, eFootball, Free Fire).
// These rules are pure so they are unit-tested; the RPC layer only loads, applies and saves.
//
//  open      -> created, creator's stake in escrow, waiting for an opponent
//  live      -> accepted, both stakes in escrow, room details shared, players report
//  disputed  -> reports disagree: a referee decides from the evidence
//  resolved  -> winner paid
//  cancelled -> creator cancelled before anyone accepted: refunded
//  void      -> nobody reported in time, or the referee voided it: both refunded

interface ChallengeReport {
  winnerId: string;
  note: string;
  evidenceUrl: string;
  at: number;
}

interface Challenge {
  id: string;
  game: string;
  mode?: string;
  matchId?: string; // in-app games (domino): the server match that decides the result
  inviteId?: string; // private match: only this player can accept (found by name or ID)
  inviteName?: string;
  stake: number;
  status: string;
  creatorId: string;
  creatorName: string;
  opponentId: string;
  opponentName: string;
  roomName: string;
  roomPassword: string;
  createdAt: number;
  acceptedAt: number;
  reportDeadline: number;
  reports: { [userId: string]: ChallengeReport };
  winnerId: string;
  resolvedBy: string; // agreement | single_report | referee | no_reports | referee_void
  resolvedAt: number;
}

interface ChallengeDecision {
  action: string; // none | resolve | dispute | void
  winnerId: string;
  by: string;
}

function challengeEvaluate(ch: Challenge, now: number): ChallengeDecision {
  var none: ChallengeDecision = { action: 'none', winnerId: '', by: '' };
  if (ch.status !== 'live') return none;
  var a = ch.reports[ch.creatorId];
  var b = ch.reports[ch.opponentId];
  if (a && b) {
    if (a.winnerId === b.winnerId) return { action: 'resolve', winnerId: a.winnerId, by: 'agreement' };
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
    if (now > ch.reportDeadline + RX.VOID_AFTER_MS) return { action: 'void', winnerId: '', by: 'no_reports' };
  }
  return none;
}

// Who lied? Used after a referee decision to lower the trust score of a false reporter.
function challengeFalseReporters(ch: Challenge, trueWinnerId: string): string[] {
  var out: string[] = [];
  var ids = [ch.creatorId, ch.opponentId];
  for (var i = 0; i < ids.length; i++) {
    var r = ch.reports[ids[i]];
    if (r && r.winnerId !== trueWinnerId) out.push(ids[i]);
  }
  return out;
}

// Short private room details the creator types into the game's custom room.
function challengeRoomCode(nk: nkruntime.Nakama): { name: string; password: string } {
  var letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var name = 'RX-';
  for (var i = 0; i < 5; i++) name += letters.charAt(rxRandomInt(nk, 0, letters.length - 1));
  var pass = '';
  for (var j = 0; j < 6; j++) pass += String(rxRandomInt(nk, 0, 9));
  return { name: name, password: pass };
}
