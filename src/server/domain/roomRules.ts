import { getProposalRejectionThreshold, getRequiredFails, lockedEvilWin, type PublicRoomState, type QuestHistoryEntry, type RoomPhase } from "../../shared/game";

// Private tables let the assassin finish a live game before the usual endgame,
// but only after drawing the revolver. The finale hands the gun over by itself.
export function assassinationOpen(room: Pick<PublicRoomState, "phase" | "score" | "rejectCount" | "tableRules" | "gun">): boolean {
  return room.phase === "assassin" || (!!room.tableRules && !!room.gun && room.phase !== "lobby" &&
    room.phase !== "result" && !lockedEvilWin(room));
}

export interface ProposalVoteDecision {
  accepted: boolean;
  approvals: number;
  rejections: number;
  voteDetails: { playerId: string; approved: boolean }[];
  history: QuestHistoryEntry;
}

export interface MissionDecision {
  questFailed: boolean;
  fails: number;
  requiredFails: number;
  history: QuestHistoryEntry;
}

export function evaluateProposalVote(input: {
  playerCount: number;
  questIndex: number;
  leaderId?: string;
  team: readonly string[];
  tiePass?: boolean;
  votes: ReadonlyMap<string, boolean>;
}): ProposalVoteDecision | null {
  if (input.votes.size !== input.playerCount) return null;

  const voteDetails = [...input.votes.entries()].map(([playerId, approved]) => ({ playerId, approved }));
  const approvals = voteDetails.filter(vote => vote.approved).length;
  const rejections = voteDetails.length - approvals;
  const accepted = input.tiePass === false ? approvals > rejections : rejections < getProposalRejectionThreshold(input.playerCount);

  return {
    accepted,
    approvals,
    rejections,
    voteDetails,
    history: {
      type: "vote",
      quest: input.questIndex + 1,
      leader: input.leaderId,
      team: [...input.team],
      approvals,
      rejections,
      voteDetails,
      result: accepted ? "success" : "fail",
    },
  };
}

/** A normal vote is final when revealed. Forced launches skip voting entirely. */
export function canWithdrawProposal(room: {
  phase: RoomPhase;
  history: readonly QuestHistoryEntry[];
  missionVotes: ReadonlyMap<string, boolean>;
}): boolean {
  if (room.phase === "vote") return true;
  const last = room.history.at(-1);
  return room.phase === "mission" && room.missionVotes.size === 0 && last?.type === "vote" && last.forced === true;
}

export function forcedProposalHistory(input: {
  questIndex: number;
  leaderId?: string;
  team: readonly string[];
}): QuestHistoryEntry {
  return {
    type: "vote",
    quest: input.questIndex + 1,
    leader: input.leaderId,
    team: [...input.team],
    approvals: 0,
    rejections: 0,
    voteDetails: [],
    result: "success",
    forced: true,
  };
}

export function evaluateMission(input: {
  playerCount: number;
  questIndex: number;
  leaderId?: string;
  team: readonly string[];
  requiredFails?: number;
  missionVotes: ReadonlyMap<string, boolean>;
}): MissionDecision | null {
  if (input.missionVotes.size !== input.team.length) return null;

  const fails = [...input.missionVotes.values()].filter(Boolean).length;
  const requiredFails = input.requiredFails ?? getRequiredFails(input.playerCount, input.questIndex);
  const questFailed = fails >= requiredFails;

  return {
    questFailed,
    fails,
    requiredFails,
    history: {
      type: "mission",
      quest: input.questIndex + 1,
      leader: input.leaderId,
      team: [...input.team],
      fails,
      result: questFailed ? "fail" : "success",
    },
  };
}
