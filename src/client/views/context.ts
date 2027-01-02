import type { PublicRoomState, PrivatePlayerState } from "../../shared/game";

export interface GameViewContext {
  publicState: PublicRoomState;
  privateState: PrivatePlayerState | null;
  identity: { playerId: string } | null;
  pendingTeam: ReadonlySet<string>;
  pendingQuestIndex: number;
  pendingAssassinTarget: string | null;
  pendingActions: ReadonlySet<string>;
  serverConnected: boolean;
  roleConfigurationExpanded: boolean;
  hidePrivateRole: boolean;
  expandedVoteRecords: ReadonlySet<string>;
  /** The 3D world is unavailable, so the HTML table carries the night sights itself. */
  flat?: boolean;
  /** During the opening night: this player has already looked at their own card. */
  peeked?: boolean;
  reading?: boolean;
  /** During a called night step: this player has already raised their head. */
  raised?: boolean;
}
