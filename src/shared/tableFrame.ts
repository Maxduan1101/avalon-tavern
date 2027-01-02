import type { PlayerPublic, PrivatePlayerState, PublicRoomState, QuestHistoryEntry } from "./game";

/** Ordered, zero-based seats on the captain's rack. Never a submitted proposal. */
export interface TeamDraft {
  phaseId: string;
  questIndex: number;
  seats: number[];
}

// Personal data never goes to a room channel. Both sides keep a matched pair
// from a single ordered connection, replaced on entry, resync and reconnect.
export interface TableView {
  room: PublicRoomState;
  personal: PrivatePlayerState;
}

export interface TableDelta {
  base: number;
  room: Partial<PublicRoomState>;
  personal?: Partial<PrivatePlayerState>;
  seats?: [number, Partial<PlayerPublic>][];
  append?: QuestHistoryEntry[];
}

export type TableFrame = TableView | TableDelta;

export function restoreView(frame: TableFrame, room: PublicRoomState | null,
                            personal: PrivatePlayerState | null): TableView | null {
  if (!("base" in frame)) return frame;
  if (!room || !personal || frame.base !== room.revision) return null;
  const next = { ...room, ...frame.room };
  if (frame.seats) {
    next.players = room.players.slice();
    for (const [index, changes] of frame.seats) {
      if (!next.players[index]) return null;
      next.players[index] = { ...next.players[index], ...changes };
    }
  }
  if (frame.append) next.history = room.history.concat(frame.append);
  return { room: next, personal: frame.personal ? { ...personal, ...frame.personal } : personal };
}
