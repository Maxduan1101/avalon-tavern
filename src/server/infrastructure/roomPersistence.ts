import { snapshotRoom, type RoomSnapshot } from "./roomSnapshot";
import { RoomStorageError, RoomStore } from "./roomStore";
import { CommandCapacityError, type CommandReceipt } from "../commandReceipt";
import type { RoomInternal } from "../roomTypes";

export interface RoomPersistenceRoomPort {
  restoreRooms(snapshots: RoomSnapshot[], checkpointAt: number): string[];
  roomCodes(): string[];
  getRoom(code: string): RoomInternal | null;
  halt(): void;
}

export class RoomPersistence {
  healthy = true;
  constructor(private rooms: RoomPersistenceRoomPort, private origins: Map<string, string>, private store = new RoomStore(":memory:")) {
    const saved = store.load();
    const expired = rooms.restoreRooms(saved.rooms, saved.checkpointAt);
    for (const code of expired) store.remove(code);
    for (const snapshot of saved.rooms) {
      if (!rooms.getRoom(snapshot.code)) continue;
      if (snapshot.origin) origins.set(snapshot.code, snapshot.origin);
      this.save(snapshot.code);
    }
  }

  save(code: string): void {
    this.protect(() => {
      const room = this.rooms.getRoom(code);
      if (!room) return this.store.remove(code);
      this.store.save(snapshotRoom(room, this.origins.get(code) ?? null), room.pendingScores);
      room.pendingScores = undefined;
    });
  }

  leaderboard(page: number) {
    // A failed optional read shouldn't pause play in every room.
    if (!this.healthy) throw new RoomStorageError();
    return this.store.leaderboard(page);
  }

  checkpoint(): void {
    if (!this.healthy || !this.rooms.roomCodes().length) return;
    try { this.store.checkpoint(); }
    catch { this.fail(); }
  }

  receipt(owner: string, requestId: string): CommandReceipt | null {
    return this.protect(() => this.store.receipt(owner, requestId));
  }

  ensureCommandCapacity(owner: string): void {
    this.protect(() => this.store.ensureCommandCapacity(owner));
  }

  commit(codes: Iterable<string>, receipt: CommandReceipt): void {
    this.protect(() => {
      const changed = [...codes];
      this.store.commit(changed.map(code => {
        const room = this.rooms.getRoom(code);
        return { code, snapshot: room ? snapshotRoom(room, this.origins.get(code) ?? null) : null, scores: room?.pendingScores };
      }), receipt);
      for (const code of changed) {
        const room = this.rooms.getRoom(code);
        if (room) room.pendingScores = undefined;
      }
    });
  }

  close(): void {
    try {
      if (this.healthy) {
        for (const code of this.rooms.roomCodes()) this.save(code);
        this.store.checkpoint();
      }
    } catch { this.fail(); }
    finally { this.store.close(); }
  }

  private fail(): void {
    if (!this.healthy) return;
    this.healthy = false;
    this.rooms.halt();
    console.error("Room storage failed; game commands and timers have been paused. Check disk space, permissions and database integrity.");
  }

  private protect<T>(action: () => T): T {
    if (!this.healthy) throw new RoomStorageError();
    try { return action(); }
    catch (error) {
      if (error instanceof CommandCapacityError) throw error;
      this.fail();
      throw new RoomStorageError();
    }
  }
}
