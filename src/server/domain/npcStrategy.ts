import { ALIGNMENT_COUNTS, ROLE_DEFS, getRequiredFails, type PrivatePlayerState, type PublicRoomState } from "../../shared/game";

// The entire policy runs on a player's two views. No RoomInternal, ballots in
// progress, session tokens, role assignments, or knowledge of other seats.
type Seat = Pick<PrivatePlayerState, "playerId" | "role" | "side" | "knowledgeInfo">;
type Board = Pick<PublicRoomState, "players" | "tableRules" | "history" | "teamSize" | "questIndex" | "requiredFails" |
  "proposal" | "rejectCount" | "score" | "revealedRoles" | "leaderId">;
type Random = () => number;
const size = new Uint8Array(1 << 10);
for (let i = 1; i < size.length; i++) size[i] = size[i >> 1] + (i & 1);

function assignments(board: Board, me: Seat) {
  const { players, tableRules } = board;
  const count = tableRules ? tableRules.roles.filter(role => ROLE_DEFS[role].side === "evil").length
    : ALIGNMENT_COUNTS[players.length].evil;
  const seat = new Map(players.map((p, i) => [p.id, 1 << i]));
  const bit = (id: string) => seat.get(id) ?? 0;
  const mask = (ids: string[]) => ids.reduce((m, id) => m | bit(id), 0);
  const clues = me.knowledgeInfo;
  const known = mask(clues?.playerIds ?? []);
  const self = bit(me.playerId);
  const evil = (me.side === "evil" ? self : 0) |
    (clues?.kind === "evilCompanions" || clues?.kind === "evilPlayers" ? known : 0);
  const good = (me.side === "good" ? self : 0) | (clues?.kind === "kin" ? known : 0);
  const evidence = board.history.map(entry => ({
    team: mask(entry.team), fails: entry.type === "mission" ? entry.fails : undefined,
    needed: tableRules?.fails[entry.quest - 1] ?? getRequiredFails(players.length, entry.quest - 1),
    votes: entry.voteDetails?.filter(v => v.playerId !== me.playerId &&
      (v.playerId !== entry.leader || tableRules?.leaderYes === false)),
  }));
  // C(10,5) <= 252 possible sides, fewer once the player's own clues are applied.
  // A failure card proves at least that many enemies boarded. A clean result is
  // only weak evidence since saboteurs may deliberately play a success card.
  const possibilities: { enemies: number; weight: number }[] = [];
  let total = 0;
  for (let enemies = 0; enemies < (1 << players.length); enemies++) {
    if (size[enemies] !== count || (enemies & evil) !== evil || (enemies & good)) continue;
    if (clues?.kind === "merlinCandidates" && size[known & enemies] !==
        (tableRules && !tableRules.roles.includes("morgana") ? 0 : 1)) continue;
    let weight = 1;
    for (const event of evidence) {
      const spies = size[event.team & enemies];
      if (event.fails !== undefined) {
        if (event.fails > spies) { weight = 0; break; }
        weight *= (spies >= event.needed ? .48 : .86) ** (spies - event.fails);
      } else if (event.votes) {
        for (const vote of event.votes) {
          if (!(enemies & bit(vote.playerId))) continue;
          weight *= vote.approved === (spies >= event.needed) ? 1.14 : .88;
        }
      }
    }
    if (weight > 0) { possibilities.push({ enemies, weight }); total += weight; }
  }
  function risk(team: number, needed = board.requiredFails) {
    let unsafe = 0;
    for (const { enemies, weight } of possibilities) {
      if (size[enemies & team] >= needed) unsafe += weight;
    }
    return total ? unsafe / total : .5;
  }
  return { self, mask, risk, evil };
}

/** Prefer a safe team as good, or one with just enough accomplices as evil.
 * Modest noise avoids identical opening teams and predictable tie breaking. */
export function npcProposal(board: Board, me: Seat, random: Random) {
  const { mask, self, risk, evil } = assignments(board, me);
  const pool = mask(board.players.filter(p => p.connected || board.tableRules).map(p => p.id));
  const quests = board.tableRules?.anyQuest
    ? board.tableRules.sizes.map((_, i) => i).filter(i => !board.history.some(e => e.type === "mission" && e.quest === i + 1))
    : [board.questIndex];
  let best = -Infinity, choice = 0, questIndex = board.questIndex;
  for (const i of quests) {
    const needed = board.tableRules?.fails[i] ?? board.requiredFails;
    const teamSize = board.tableRules?.sizes[i] ?? board.teamSize;
    for (let team = pool; team > 0; team = (team - 1) & pool) {
      if (size[team] !== teamSize) continue;
      const p = risk(team, needed);
      const exposure = .12 * Math.max(0, size[team & evil] - needed);
      const value = (me.side === "evil" ? p - exposure : 1 - p) + (team & self ? .09 : 0) + random() * .17;
      if (value > best) { best = value; choice = team; questIndex = i; }
    }
  }
  return { team: board.players.filter((_, index) => choice & (1 << index)).map(p => p.id), questIndex };
}

export function npcVote(board: Board, me: Seat, random: Random) {
  const { mask, risk } = assignments(board, me);
  const p = risk(mask(board.proposal));
  const last = board.tableRules?.rejection === "lose" && board.rejectCount + 1 >= board.tableRules.attempts;
  if (last) return me.side === "good";
  if (board.leaderId === me.playerId) return true;
  const chance = me.side === "evil" ? .15 + p * .78 : .88 - p * .65 +
    (board.proposal.includes(me.playerId) ? .10 : 0) + board.rejectCount * .04;
  return random() > 1 - Math.min(.97, chance);
}

export function npcSabotage(board: Board, me: Seat, random: Random) {
  if (me.side !== "evil") return false;
  const known = [me.playerId, ...(me.knowledgeInfo?.kind === "evilCompanions" ? me.knowledgeInfo.playerIds : [])];
  // Public seat order breaks ties amongst recognised NPC teammates. Never look
  // at a human's current card, or assume a human accomplice will sabotage.
  const bots = board.players.filter(p => p.isAI && known.includes(p.id) && board.proposal.includes(p.id));
  if (bots.findIndex(p => p.id === me.playerId) >= board.requiredFails) return false;
  if (board.requiredFails > 1 || board.score.success >= 2 || board.score.fail >= 2) return true;
  return random() > (board.history.some(e => e.type === "mission") ? .09 : .23);
}

/** At the finale only evil seats are revealed. Score each legal target by how
 * often their teams and public votes avoided the spies visible to Merlin. */
export function npcTarget(board: Board, random: Random) {
  const exposed = board.revealedRoles.filter(r => r.side === "evil");
  const visible = new Set(exposed.filter(r => r.role !== "mordred").map(r => r.playerId));
  let best = -Infinity, target = "";
  for (const player of board.players) {
    if (exposed.some(r => r.playerId === player.id)) continue;
    let score = random() * 1.65;
    for (const entry of board.history) {
      if (entry.type !== "vote") continue;
      const needed = board.tableRules?.fails[entry.quest - 1] ?? getRequiredFails(board.players.length, entry.quest - 1);
      const safe = entry.team.filter(id => visible.has(id)).length < needed;
      if (entry.leader === player.id) score += safe ? .65 : -.48;
      else {
        const vote = entry.voteDetails?.find(v => v.playerId === player.id);
        if (vote) score += vote.approved === safe ? .27 : -.22;
      }
    }
    if (score > best) { best = score; target = player.id; }
  }
  return target;
}
