import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomManager } from "./roomManager";
import { TABLE_CODE } from "../shared/tableProfile";
import { RoomStore } from "./roomStore";
import { RoomPersistence } from "./roomPersistence";
import { snapshotRoom } from "./roomSnapshot";

let manager: RoomManager;
beforeEach(() => { vi.useFakeTimers(); manager = new RoomManager([], undefined, {}, { maxRooms: 2, offlineTtlMs: 1000, resultTtlMs: 2000, codeLength: 8 }); });
afterEach(() => { manager.close(); vi.clearAllTimers(); vi.useRealTimers(); });

describe("Room resource lifecycle", () => {
  it("caps rooms and uses longer public invitation codes", () => {
    expect(manager.createRoom("A").roomCode).toMatch(/^[A-F0-9]{8}$/);
    manager.createRoom("B");
    expect(() => manager.createRoom("C")).toThrow("房间已达上限");
  });
  it("expires all-human-offline games even when AI players remain connected", () => {
    const host = manager.createRoom("Host");
    manager.addAIPlayers(host.roomCode, host.playerId, host.sessionToken, 4);
    manager.startRoom(host.roomCode, host.playerId, host.sessionToken);
    manager.disconnectPlayer(host.playerId);
    vi.advanceTimersByTime(999);
    expect(manager.cleanupExpiredRooms()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(manager.cleanupExpiredRooms()).toMatchObject([{ code: host.roomCode, playerIds: expect.arrayContaining([host.playerId]) }]);
    expect(manager.getRoom(host.roomCode)).toBeNull();
    expect(() => manager.rejoinRoom(host.roomCode, host.playerId, host.sessionToken)).toThrow("房间不存在");
    expect(manager.createRoom("Replacement")).toBeDefined();
  });
  it("cancels offline expiry when a real player reconnects", () => {
    const host = manager.createRoom("Host");
    manager.disconnectPlayer(host.playerId);
    vi.advanceTimersByTime(500);
    manager.syncPlayerSession(host.roomCode, host.playerId, host.sessionToken);
    vi.advanceTimersByTime(1000);
    expect(manager.cleanupExpiredRooms()).toEqual([]);
    expect(manager.getRoom(host.roomCode)).not.toBeNull();
  });
  it("expires completed rooms even if players remain online", () => {
    const host = manager.createRoom("Host");
    const room = manager.getRoom(host.roomCode)!;
    room.phase = "result";
    room.completedAt = Date.now();
    vi.advanceTimersByTime(2000);
    expect(manager.cleanupExpiredRooms()).toHaveLength(1);
    expect(manager.getRoom(host.roomCode)).toBeNull();
  });
  it("does not expire a restarted lobby using the previous game's completion time", () => {
    const host = manager.createRoom("Host");
    const room = manager.getRoom(host.roomCode)!;
    room.phase = "result";
    room.completedAt = Date.now();
    vi.advanceTimersByTime(1500);
    manager.restartRoom(host.roomCode, host.playerId, host.sessionToken);
    vi.advanceTimersByTime(1000);
    expect(manager.cleanupExpiredRooms()).toEqual([]);
    expect(manager.getRoom(host.roomCode)).toMatchObject({ phase: "lobby", completedAt: null });
  });
  it("rejects non-boolean domain choices without coercion", () => {
    const host = manager.createRoom("Host");
    expect(() => manager.setPlayerReady(host.roomCode, host.playerId, host.sessionToken, "false" as never)).toThrow("状态无效");
    expect(() => manager.submitVote(host.roomCode, host.playerId, host.sessionToken, "false" as never)).toThrow("选项无效");
    expect(() => manager.submitMission(host.roomCode, host.playerId, host.sessionToken, {} as never)).toThrow("选项无效");
  });
});

describe("Taverns with invitation codes", () => {
  const open = () => new RoomManager([], undefined, {}, { privateTable: true, tavernRooms: true, codeLength: 8, maxRooms: 2 });
  beforeEach(() => { manager.close(); manager = open(); });

  const start = () => {
    const host = manager.createRoom("Host");
    const guests = Array.from({ length: 4 }, (_, i) => manager.joinRoom(host.roomCode, "Guest" + i));
    for (const guest of guests) manager.setPlayerReady(host.roomCode, guest.playerId, guest.sessionToken, true);
    manager.startRoom(host.roomCode, host.playerId, host.sessionToken);
    return host;
  };

  it("assigns independent hosts and rejects unknown codes or another room's session", () => {
    const first = manager.createRoom("Host", 5), second = manager.createRoom("Host", 6);
    expect(first.roomCode).toMatch(/^[A-F0-9]{8}$/);
    expect(second.roomCode).not.toEqual(first.roomCode);
    expect(() => manager.createRoom("Third")).toThrow("房间已达上限");
    expect(() => manager.joinRoom(TABLE_CODE, "Guest")).toThrow("房间不存在");
    expect(() => manager.rejoinRoom(first.roomCode, second.playerId, second.sessionToken)).toThrow();
    const guest = manager.joinRoom(first.roomCode.toLowerCase(), "Guest");
    expect(manager.getPublicState(first.roomCode)).toMatchObject({
      hostId: first.playerId, tableRules: { n: 5 }, players: [{ id: first.playerId }, { id: guest.playerId }],
    });
    expect(manager.getPublicState(second.roomCode)).toMatchObject({
      hostId: second.playerId, tableRules: { n: 6 }, players: [{ id: second.playerId }],
    });
    manager.leaveRoom(first.roomCode, first.playerId, first.sessionToken);
    expect(manager.getPublicState(first.roomCode).hostId).toEqual(guest.playerId);
    manager.leaveRoom(first.roomCode, guest.playerId, guest.sessionToken);
    expect(manager.roomCodes()).toEqual([second.roomCode]);
  });

  it("keeps simultaneous opening confirmations independent on pause, reconnect and dissolution", () => {
    const a = start(), b = start();
    manager.disconnectPlayer(b.playerId);
    vi.advanceTimersByTime(120_000);
    expect(manager.getPublicState(a.roomCode).night).toMatchObject({ step: "peek", paused: false });
    for (const p of manager.getRoom(a.roomCode)!.players) manager.nightAct(a.roomCode, p.id, p.sessionToken, "peek");
    expect(manager.getPublicState(a.roomCode).night?.step).toBe("bow");
    expect(manager.getPublicState(b.roomCode).night).toMatchObject({ step: "peek", paused: true });
    manager.rejoinRoom(b.roomCode, b.playerId, b.sessionToken);
    manager.dissolveRoom(a.roomCode, a.playerId, a.sessionToken);
    vi.advanceTimersByTime(120_000);
    expect(manager.getPublicState(b.roomCode).night).toMatchObject({ step: "peek", paused: false });
    for (const p of manager.getRoom(b.roomCode)!.players) manager.nightAct(b.roomCode, p.id, p.sessionToken, "peek");
    expect(manager.getPublicState(b.roomCode).night?.step).toBe("bow");
    vi.advanceTimersByTime(180_000);
    expect(manager.getPublicState(b.roomCode).night?.step).toBe("bow");
  });

  it("frees empty lobbies after five minutes and abandoned games after ten", () => {
    const host = manager.createRoom("Host"), game = start();
    manager.disconnectPlayer(host.playerId);
    for (const { id } of manager.getPublicState(game.roomCode).players) manager.disconnectPlayer(id);
    vi.advanceTimersByTime(5 * 60_000);
    expect(manager.roomCodes()).toEqual([game.roomCode]);
    expect(manager.cleanupExpiredRooms()).toEqual([]);
    vi.advanceTimersByTime(5 * 60_000);
    expect(manager.cleanupExpiredRooms()).toMatchObject([{ code: game.roomCode }]);
    expect(manager.roomCodeOf(game.playerId)).toBeNull();
    expect(manager.roomCodes()).toEqual([]);
  });

  it("restores the right tables from SQLite without exposing or erasing a fixed table", () => {
    const legacy = new RoomManager([], undefined, {}, { privateTable: true });
    const old = legacy.createRoom("Legacy");
    const game = start(), other = manager.createRoom("Other");
    const store = new RoomStore(":memory:");
    store.save(snapshotRoom(legacy.getRoom(old.roomCode)!, null));
    for (const code of manager.roomCodes()) store.save(snapshotRoom(manager.getRoom(code)!, null));
    legacy.close();
    manager.close();
    manager = open();
    const persistence = new RoomPersistence(manager, new Map(), store);
    manager.setRoomChangeListener(code => persistence.save(code));
    try {
      expect(() => manager.joinRoom(old.roomCode, "Unknown")).toThrow("房间不存在");
      expect(() => manager.rejoinRoom(old.roomCode, old.playerId, old.sessionToken)).toThrow("房间不存在");
      for (const player of manager.getRoom(game.roomCode)!.players) {
        manager.rejoinRoom(game.roomCode, player.id, player.sessionToken);
      }
      expect(manager.getPublicState(game.roomCode).night).toMatchObject({ step: "peek", paused: false });
      manager.rejoinRoom(other.roomCode, other.playerId, other.sessionToken);
      manager.disconnectPlayer(other.playerId);
      vi.advanceTimersByTime(5 * 60_000);
      expect(manager.roomCodes()).toEqual([game.roomCode]);
      expect(store.load().rooms.map(room => room.code).sort()).toEqual([old.roomCode, game.roomCode].sort());
    } finally {
      persistence.close();
    }
  });
});
