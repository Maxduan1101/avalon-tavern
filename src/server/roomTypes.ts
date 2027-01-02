import type { QuestHistoryEntry, RoleKey, RoomPhase, ServantVariant, TimerKind, Winner, WinnerDetails } from "../shared/game";
import type { RoomRecoveryState } from "./roomRecovery";
import type { HouseRuleId } from "../shared/houseRules";
import type { NightInternal } from "./nightEngine";

export interface PlayerInternal {
  id: string;
  record?: import("../shared/game").RoomRecord;
  sessionToken: string;
  name: string;
  avatar: import("../shared/tavern").Avatar;
  isHost: boolean;
  isAI: boolean;
  connected: boolean;
  /** First observed disconnection while in a private lobby; null while online/not in a lobby. */
  lobbyOfflineSince?: number | null;
  position: number;
  ready: boolean;
  role: RoleKey | null;
  servantVariant: ServantVariant | null;
}

// Bound the dormant score list to keep long-running rooms within the snapshot byte limit.
export const MAX_AWAY_RECORDS = 1024;

export interface RoomInternal {
  /** Only new human results awaiting the same SQLite commit as this room. Never restored or broadcast. */
  pendingScores?: import("../shared/leaderboard").ScoreEntry[];
  /** Scores for vacated human seats only. Never part of a player's public or private view. */
  awayRecords?: { name: string; record: NonNullable<PlayerInternal["record"]> }[];
  tableRules?: import("../shared/tableProfile").TableProfile;
  profiles?: Record<string, import("../shared/tableProfile").TableProfile>;
  /** House rules settled for the current match (table rooms only). */
  house?: HouseRuleId[];
  /** Opening night in progress. Table rooms only; cleared at dawn or on restart. */
  night?: NightInternal;
  /** Who each plain villager recognises (house rule "kin"/"kinAll"). Lives for one match. */
  kin?: import("../shared/night").Kin;
  /** Who is holding the revolver and whether it came out before the finale. */
  gun?: { holder: string; early: boolean } | null;
  /** Only the effects already earned by seated players survive a server restart. */
  saloon?: import("./saloon").RoomSaloon;
  /** Live preview only, excluded from snapshots, votes and mission history. */
  teamDraft?: import("../shared/tableFrame").TeamDraft;
  phaseId: string;
  revision: number;
  instanceId?: string;
  recovery?: RoomRecoveryState;
  code: string;
  hostId: string;
  targetPlayerCount: number;
  phase: RoomPhase;
  players: PlayerInternal[];
  leaderIndex: number;
  questIndex: number;
  rejectCount: number;
  score: { success: number; fail: number };
  proposal: string[];
  votes: Map<string, boolean>;
  missionVotes: Map<string, boolean>;
  history: QuestHistoryEntry[];
  winner: Winner | null;
  winnerReason: string;
  winnerDetails?: WinnerDetails;
  /** The base win was already awarded on entering a post-victory assassination. */
  victoryCredited?: boolean;
  localUrls: string[];
  aiSimulating?: boolean;
  aiTimeout?: NodeJS.Timeout;
  timer?: RoomTimerInternal | null;
  speechOrder: string[];
  speechIndex: number;
  speechNextLeaderIndex: number | null;
  idleSince: number | null;
  completedAt: number | null;
}

export interface RoomTimerInternal {
  kind: Exclude<TimerKind, "recovery">;
  label: string;
  deadline: number;
  durationMs: number;
  timeout: NodeJS.Timeout;
  speakerId?: string;
}
