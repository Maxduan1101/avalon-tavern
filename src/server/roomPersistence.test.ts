import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { RoomManager, type JoinResult } from "./roomManager";
import { RoomStore, RoomStorageError } from "./roomStore";
import { snapshotRoom, roomSnapshotSchema } from "./roomSnapshot";
import { RoomPersistence } from "./roomPersistence";
import { DAWN_MS } from "../shared/night";
import { SPOTS } from "../shared/floorPlan";
import { MAIN_SWITCH } from "../shared/fixtures";
import { SCENE_COOLDOWN_MS } from "../shared/saloon";
import { profile } from "../shared/tableProfile";
import { CommandCapacityError, RECEIPTS_PER_OWNER, type CommandReceipt } from "./commandReceipt";

const stores: RoomStore[] = [];
const managers: RoomManager[] = [];
let directory: string;
let file: string;
const open = () => { const store = new RoomStore(file); stores.push(store); return store; };
const manager = (changed?: (code: string) => void) => {
  const rooms = new RoomManager(["http://current.test"], changed, { revealDurationMs: 1000, resultDurationMs: 1000, proposalResultDurationMs: 1000 });
  managers.push(rooms);
  return rooms;
};
const game = (rooms: RoomManager) => {
  const host = rooms.createRoom("Host");
  const players = [host, ...Array.from({ length: 4 }, (_, index) => rooms.joinRoom(host.roomCode, `Player${index}`))];
  players.slice(1).forEach(player => rooms.setPlayerReady(host.roomCode, player.playerId, player.sessionToken, true));
  rooms.startRoom(host.roomCode, host.playerId, host.sessionToken);
  vi.advanceTimersByTime(1000);
  return { host, players, code: host.roomCode, room: rooms.getRoom(host.roomCode)! };
};
function restore(rooms: RoomManager, store: RoomStore) {
  const saved = store.load();
  rooms.restoreRooms(saved.rooms, saved.checkpointAt);
  return saved;
}
function rejoin(rooms: RoomManager, players: JoinResult[]) {
  players.forEach(player => rooms.rejoinRoom(player.roomCode, player.playerId, player.sessionToken));
}
function passMission(rooms: RoomManager, players: JoinResult[], code: string) {
  const state = rooms.getPublicState(code);
  const leader = players.find(player => player.playerId === state.leaderId)!;
  const team = players.slice(0, state.teamSize);
  rooms.proposeTeam(code, leader.playerId, leader.sessionToken, team.map(player => player.playerId));
  players.filter(player => player !== leader).forEach(player => rooms.submitVote(code, player.playerId, player.sessionToken, true));
  team.forEach(player => rooms.submitMission(code, player.playerId, player.sessionToken, false));
  vi.advanceTimersByTime(1000);
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-22T00:00:00Z"));
  directory = mkdtempSync(join(tmpdir(), "awalong-store-"));
  file = join(directory, "rooms.sqlite");
});
afterEach(() => {
  managers.splice(0).forEach(rooms => rooms.close());
  stores.splice(0).forEach(store => store.close());
  vi.clearAllTimers(); vi.useRealTimers();
  const target = resolve(directory);
  if (dirname(target) !== resolve(tmpdir()) || !basename(target).startsWith("awalong-store-")) throw new Error("Unsafe test cleanup path.");
  rmSync(target, { recursive: true, force: true });
});

describe("Private transactional room storage", () => {
  it("seeds once, combines matching names across rooms and keeps the hats local", () => {
    writeFileSync(join(directory, "leaderboard.seed.json"), JSON.stringify([
      { name: " HOST ", avatar: "penguin", wins: 8, losses: 2 },
    ]));
    const rooms = manager(), persistence = new RoomPersistence(rooms, new Map(), open());
    let wins = 8, losses = 2;
    for (let n = 0; n < 2; n++) {
      const { players, code, room } = game(rooms);
      expect(room.players[0].record?.wins ?? 0).toBe(0);
      expect(room.players[0].record?.losses ?? 0).toBe(0);
      for (let i = 0; i < 3; i++) {
        passMission(rooms, players, code);
        while (room.phase === "speech") {
          const speaker = players.find(p => p.playerId === rooms.getPublicState(code).timer?.speakerId)!;
          rooms.endSpeech(code, speaker.playerId, speaker.sessionToken);
        }
      }
      const killer = room.players.find(p => p.role === "assassin")!;
      rooms.chooseAssassinTarget(code, killer.id, killer.sessionToken, room.players.find(p => p.role === "merlin")!.id);
      const record = room.players[0].record!;
      expect(record.wins + record.losses).toBe(1);
      wins += record.wins;
      losses += record.losses;
      persistence.commit([code], {
        owner: "b".repeat(64), requestId: "r_" + String(n).repeat(32), event: "assassin:choose",
        fingerprint: "a".repeat(64), expiresAt: Date.now() + 60000, result: { ok: true },
      });
      persistence.save(code);
      expect(persistence.leaderboard(0).entries[0]).toMatchObject({ name: "HOST", rank: 1, wins, losses });
    }
    persistence.close();
    const restored = new RoomPersistence(manager(), new Map(), open());
    expect(restored.leaderboard(0).entries).toHaveLength(5);
    expect(restored.leaderboard(0).entries[0]).toMatchObject({ name: "HOST", rank: 1, wins, losses });
    restored.close();
  });

  it("orders the board by wins then fewer losses and keeps tied ranks across pages", () => {
    const seed = Array.from({ length: 21 }, (_, i) => ({ name: "Guest" + i, avatar: "penguin", wins: 3, losses: i ? 2 : 1 }));
    writeFileSync(join(directory, "leaderboard.seed.json"), JSON.stringify(seed));
    const store = open(), first = store.leaderboard(0), last = store.leaderboard(1);
    expect(first.more).toBe(true);
    expect(first.entries[0]).toEqual({ ...seed[0], rank: 1 });
    expect(first.entries[1].rank).toBe(2);
    expect(last.more).toBe(false);
    expect(last.entries[0].rank).toBe(2);
    expect(new Set([...first.entries, ...last.entries].map(row => row.name)).size).toBe(21);
  });

  it("restores drink effects across reconnect and restart, leaving glassware and lighting behind", () => {
    const rooms = manager();
    const persistence = new RoomPersistence(rooms, new Map(), open());
    const host = rooms.createRoom("Host", 5), code = host.roomCode;
    const guest = rooms.joinRoom(code, "Guest"), id = guest.playerId;
    const effects = { [id]: { kinds: ["glow"], grade: 2 } };
    for (let i = 0; i < 3; i++) {
      rooms.saloonAct(code, id, SPOTS.mix, { op: "pour", pour: 2 });
      vi.advanceTimersByTime(SCENE_COOLDOWN_MS);
    }
    rooms.saloonAct(code, id, SPOTS.mix, { op: "sip" });
    rooms.saloonAct(code, host.playerId, MAIN_SWITCH, { op: "fixture", id: MAIN_SWITCH.id, on: false });
    rooms.disconnectPlayer(id);
    rejoin(rooms, [guest]);
    expect(rooms.getPublicState(code).scene).toMatchObject({ effects, cups: { [id]: { left: 3 } }, fixtures: [] });
    rooms.addAIPlayers(code, host.playerId, host.sessionToken, 3);
    rooms.setPlayerReady(code, id, guest.sessionToken, true);
    rooms.startRoom(code, host.playerId, host.sessionToken);
    persistence.close();
    rooms.close();
    const second = manager();
    restore(second, open());
    rejoin(second, [host, guest]);
    expect(second.getPublicState(code).phase).toBe("reveal");
    expect(second.getPublicState(code).scene).toEqual({ effects, cups: {}, revision: expect.any(Number) });
    expect(second.getRoom(code)?.saloon?.effects(id)).toEqual(effects[id]);
    second.restartRoom(code, host.playerId, host.sessionToken);
    expect(second.getPublicState(code).scene?.effects).toEqual(effects);
    second.leaveRoom(code, id, guest.sessionToken);
    second.joinRoom(code, "Guest");
    expect(second.getPublicState(code).scene?.effects).toBeUndefined();
    expect(snapshotRoom(second.getRoom(code)!, null).drinkEffects).toBeUndefined();
  });

  it("rejects unknown drink effects, duplicates, invalid grades and departed owners", () => {
    const rooms = manager(), host = rooms.createRoom("Host");
    const snapshot = snapshotRoom(rooms.getRoom(host.roomCode)!, null);
    for (const drinkEffects of [
      { [host.playerId]: { kinds: ["invalid"], grade: 1 } },
      { [host.playerId]: { kinds: ["glow", "glow"], grade: 5 } },
      { [host.playerId]: { kinds: ["glow"], grade: 6 } },
      { ["p_" + "0".repeat(24)]: { kinds: ["glow"], grade: 3 } },
    ]) expect(roomSnapshotSchema.safeParse({ ...snapshot, drinkEffects }).success).toBe(false);
  });

  it("restores chosen avatars and gives old private seats a stable default", () => {
    const table = () => {
      const rooms = new RoomManager([], undefined, {}, { privateTable: true });
      managers.push(rooms);
      return rooms;
    };
    const first = table();
    const host = first.createRoom("Host", 10, "ice");
    const guest = first.createRoom("Guest", 10, "kid");
    first.createRoom("Rose", 10, "rose");
    first.createRoom("Blush", 10, "blush");
    for (let i = 4; i < 10; i++) first.createRoom(`Guest${i}`);
    expect(first.getPublicState(host.roomCode).players[1].avatar).toBe("kid");
    first.setPlayerAvatar(host.roomCode, guest.playerId, guest.sessionToken, "snowcat");
    const snapshot = snapshotRoom(first.getRoom(host.roomCode)!, null);
    expect(snapshot.players.slice(4).every(p => p.avatar === "penguin")).toBe(true);
    delete snapshot.players[9].avatar;
    const store = open();
    store.save(snapshot);
    store.close();
    const second = table();
    restore(second, open());
    expect(second.getPublicState(host.roomCode).players.map(p => p.avatar)).toEqual(
      ["ice", "snowcat", "rose", "blush", "penguin", "penguin", "penguin", "penguin", "penguin", "moss"]);
  });

  it("migrates only known retired avatars while preserving seat data", () => {
    const { room } = game(manager());
    const snapshot = snapshotRoom(room, null);
    const legacy = (avatar: unknown) => ({
      ...snapshot, players: [{ ...snapshot.players[0], avatar }, ...snapshot.players.slice(1)],
    });
    for (const avatar of ["pig", "fox", "rabbit", "shark", "dog", "goat"]) {
      expect(roomSnapshotSchema.parse(legacy(avatar)).players[0]).toEqual({ ...snapshot.players[0], avatar });
    }
    for (const avatar of ["frog", "cat", "panda", "owl", "twin", "forest", "frost", "cloud", "peony", "nocturne", "bubble", "honey"]) {
      expect(roomSnapshotSchema.parse(legacy(avatar)).players[0])
        .toEqual({ ...snapshot.players[0], avatar: avatar === "twin" ? "penguin" : "moss" });
    }
    for (const invalid of [null, "missing", "__proto__", 3, ["twin"]]) {
      expect(roomSnapshotSchema.safeParse(legacy(invalid)).success).toBe(false);
    }
  });

  it("migrates a v1 database without changing player tokens, roles, timers or the entrance signing key", () => {
    const rooms = manager(); const { room } = game(rooms); const store = open();
    const key = store.accessKey("migration-secret");
    const current = snapshotRoom(room, null);
    store.save(current); store.close(); rooms.close();
    const { phaseId: _phase, ...legacy } = current;
    const db = new DatabaseSync(file);
    db.prepare("UPDATE rooms SET snapshot=? WHERE code=?").run(JSON.stringify({ ...legacy, version: 1 }), current.code);
    db.exec("PRAGMA user_version=1"); db.close();
    const migrated = open(); const saved = migrated.load().rooms[0];
    expect(saved).toMatchObject(JSON.parse(JSON.stringify({ version: 2, players: current.players, timer: current.timer, history: current.history })));
    expect(saved.phaseId).toMatch(/^phase_[a-f0-9]{32}$/);
    expect(migrated.accessKey("migration-secret")).toEqual(key);
  });

  it("commits room changes and their receipt in one transaction, rolling both back if receipt insertion fails", () => {
    const rooms = manager(); const host = rooms.createRoom("Host"); const store = open();
    const original = snapshotRoom(rooms.getRoom(host.roomCode)!, null); store.save(original);
    const receipt: CommandReceipt = { owner: "a".repeat(64), requestId: `r_${"b".repeat(32)}`, fingerprint: "c".repeat(64), event: "room:setPlayerCount", expiresAt: Date.now() + 600000, result: { ok: true } };
    (store as unknown as { db: DatabaseSync }).db.exec("CREATE TRIGGER reject_receipts BEFORE INSERT ON commands BEGIN SELECT RAISE(ABORT,'test failure'); END");
    expect(() => store.commit([{ code: original.code, snapshot: { ...original, targetPlayerCount: 6 },
      scores: [{ name: "Host", avatar: "penguin", wins: 1, losses: 0 }] }], receipt)).toThrow(RoomStorageError);
    expect(store.leaderboard(0).entries).toHaveLength(0);
    expect(store.load().rooms).toEqual([original]);
    expect(store.receipt(receipt.owner, receipt.requestId)).toBeNull();
  });

  it("bounds command receipts without pausing unrelated games when a caller reaches its quota", () => {
    const rooms = manager(); const store = open(); const persistence = new RoomPersistence(rooms, new Map(), store);
    for (let index = 0; index < RECEIPTS_PER_OWNER; index++) {
      store.commit([], { owner: "a".repeat(64), requestId: `r_${index.toString(16).padStart(32, "0")}`, fingerprint: "c".repeat(64), event: "room:create", expiresAt: Date.now() + 600000, result: { ok: false, error: "test" } });
    }
    expect(() => persistence.ensureCommandCapacity("a".repeat(64))).toThrow(CommandCapacityError);
    expect(persistence.healthy).toBe(true);
    expect(() => persistence.ensureCommandCapacity("b".repeat(64))).not.toThrow();
    vi.advanceTimersByTime(600000);
    expect(() => persistence.ensureCommandCapacity("a".repeat(64))).not.toThrow();
  });

  it("uses a single-writer database and keeps the signing key across restart but rotates it on passcode change", () => {
    const first = open();
    const key = first.accessKey("private-passcode");
    expect(() => open()).toThrow(RoomStorageError);
    first.close();
    const second = open();
    expect(second.accessKey("private-passcode")).toEqual(key);
    expect(second.accessKey("different-passcode")).not.toEqual(key);
  });
  it("round-trips real sessions and role allocation, without persisting timer handles or stale deployment URLs", () => {
    const rooms = manager(); const { code, room } = game(rooms); const store = open();
    const original = snapshotRoom(room, "127.0.0.1");
    expect(original.timer).not.toHaveProperty("timeout");
    expect(original).not.toHaveProperty("localUrls");
    store.save(original); store.close();
    const saved = open().load();
    expect(saved.rooms).toEqual([original]);
    expect(saved.checkpointAt).toBe(Date.now());
    expect(saved.rooms[0].code).toBe(code);
  });
  it.each([
    ["an early shot that jams the revolver", { house: ["quickDraw"], aim: "good" }, "assassinMiss"],
    ["the finale shot that finds Merlin", { house: [], aim: "merlin" }, "assassinHit"],
  ] as const)("keeps the shooter and target through a real save after %s", (_name, { house, aim }, kind) => {
    const rng = (() => { let seed = 6; return () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; }; })();
    const rooms = new RoomManager([], undefined, { revealDurationMs: 5, resultDurationMs: 5, proposalResultDurationMs: 5 }, { privateTable: true }, rng);
    managers.push(rooms);
    const rules = { ...profile(5, "standard"), kind: "custom" as const, house: [...house] };
    const seats = Array.from({ length: 5 }, (_, i) => rooms.createRoom(`Seat${i}`)), [host] = seats, code = host.roomCode;
    rooms.configureTable(code, host.playerId, host.sessionToken, rules);
    seats.slice(1).forEach(seat => rooms.setPlayerReady(code, seat.playerId, seat.sessionToken, true));
    rooms.startRoom(code, host.playerId, host.sessionToken);
    for (let guard = 0; guard < 40 && rooms.getRoom(code)!.phase === "reveal"; guard++) {
      const night = rooms.getPublicState(code).night;
      if (!night) break;
      if (night.step === "peek" || night.step === "bow") { const step = night.step; seats.forEach(seat => rooms.nightAct(code, seat.playerId, seat.sessionToken, step)); }
      else if (night.step === "dawn") vi.advanceTimersByTime(DAWN_MS + 1);
      else {
        seats.forEach(seat => { const mine = rooms.getPrivateState(code, seat.playerId).night; if (mine?.called && !mine.raised) rooms.nightAct(code, seat.playerId, seat.sessionToken, "rise"); });
        seats.filter(seat => rooms.getPrivateState(code, seat.playerId).night?.raised).forEach(seat => rooms.nightAct(code, seat.playerId, seat.sessionToken, "lower"));
      }
    }
    const room = rooms.getRoom(code)!, assassin = room.players.find(player => player.role === "assassin")!;
    let target = room.players.find(player => player.role === (aim === "merlin" ? "merlin" : "servant"))!;
    if (aim === "good") rooms.drawGun(code, assassin.id, assassin.sessionToken);
    else {
      // Straight to the finale: three successful quests, then the revolver decides.
      for (let round = 0; round < 3; round++) {
        const state = rooms.getPublicState(code), leader = seats.find(seat => seat.playerId === state.leaderId)!;
        const team = room.players.slice(0, state.teamSize).map(player => player.id);
        rooms.proposeTeam(code, leader.playerId, leader.sessionToken, team);
        seats.forEach(seat => rooms.submitVote(code, seat.playerId, seat.sessionToken, true));
        expect(rooms.getRoom(code)!.phase).toBe("mission");
        team.forEach(id => rooms.submitMission(code, id, seats.find(seat => seat.playerId === id)!.sessionToken, false));
        vi.advanceTimersByTime(60000);
      }
      expect(room.phase).toBe("assassin");
      target = room.players.find(player => player.role === "merlin")!;
    }
    rooms.chooseAssassinTarget(code, assassin.id, assassin.sessionToken, target.id);
    expect(room.phase).toBe("result");
    expect(room.winnerDetails).toEqual({ kind, targetPlayerId: target.id, shooterId: assassin.id });
    const store = open();
    expect(() => store.save(snapshotRoom(room, null))).not.toThrow();
    store.close();
    const saved = open().load().rooms.find(snapshot => snapshot.code === code);
    expect(saved?.winnerDetails).toEqual({ kind, targetPlayerId: target.id, shooterId: assassin.id });
    expect(saved?.phase).toBe("result");
  });
  it("rejects malformed snapshots without replacing the last committed state", () => {
    const rooms = manager(); const host = rooms.createRoom("Host"); const store = open();
    const good = snapshotRoom(rooms.getRoom(host.roomCode)!, null); store.save(good);
    expect(() => store.save({ ...good, hostId: "fake" })).toThrow(RoomStorageError);
    expect(store.load().rooms).toEqual([good]);
    expect(roomSnapshotSchema.safeParse({ ...good, players: [...good.players, good.players[0]] }).success).toBe(false);
  });
  it("fails closed for a newer schema or corrupt persisted room instead of silently starting an empty game", () => {
    const store = open(); store.close();
    const db = new DatabaseSync(file); db.exec("PRAGMA user_version=3"); db.close();
    expect(() => open()).toThrow(RoomStorageError);
    const repair = new DatabaseSync(file); repair.exec("PRAGMA user_version=1; INSERT INTO rooms VALUES('ABCDE','not-json')"); repair.close();
    expect(() => open().load()).toThrow(RoomStorageError);
  });
  it("pauses operations and timers after a write failure, without leaking backend error details", () => {
    const rooms = manager(); const store = open();
    const attached = new RoomPersistence(rooms, new Map(), store);
    const { code, room, host } = game(rooms);
    attached.save(code);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(store, "save").mockImplementationOnce(() => { throw new Error("private database details"); });
    expect(() => attached.save(code)).toThrow(RoomStorageError);
    expect(attached.healthy).toBe(false);
    expect(() => rooms.startRoom(code, host.playerId, host.sessionToken)).toThrow("已暂停");
    expect(room.timer).toBeNull();
    expect(JSON.stringify(logged.mock.calls)).not.toContain("private database details");
    logged.mockRestore();
    expect(room.phase).toBe("team");
  });
});

describe("Restart recovery with a bounded reconnect window", () => {
  it("restores a partially voted proposal, preserves private roles, and resumes only the remaining time", () => {
    const original = manager(); const { code, room, players } = game(original);
    const leader = players.find(player => player.playerId === original.getPublicState(code).leaderId)!;
    original.proposeTeam(code, leader.playerId, leader.sessionToken, players.slice(0, 2).map(player => player.playerId));
    const voter = players.find(player => player !== leader)!;
    original.submitVote(code, voter.playerId, voter.sessionToken, false);
    vi.advanceTimersByTime(7000);
    const expectedRoles = players.map(player => original.getPrivateState(code, player.playerId).role);
    const saved = snapshotRoom(room, null); const store = open(); store.save(saved); store.checkpoint();
    original.close(); store.close(); vi.advanceTimersByTime(30000);
    const restored = manager(); restore(restored, open());
    expect(restored.getPublicState(code).timer?.kind).toBe("recovery");
    expect(() => restored.submitVote(code, voter.playerId, voter.sessionToken, true)).toThrow("恢复连接");
    expect(() => restored.rejoinRoom(code, voter.playerId, "invalid-token")).toThrow("会话已失效");
    rejoin(restored, players);
    const state = restored.getPublicState(code);
    expect(state.recovery).toBeUndefined(); expect(state.phase).toBe("vote");
    expect(state.proposal).toEqual(saved.proposal); expect(state.voteSubmitted).toEqual(saved.votes.map(vote => vote[0]));
    expect(state.timer?.deadline).toBe(Date.now() + 23000);
    expect(state.revealedRoles).toEqual([]); expect(state.players[0]).not.toHaveProperty("role");
    expect(players.map(player => restored.getPrivateState(code, player.playerId).role)).toEqual(expectedRoles);
    expect(restored.getPrivateState(code, voter.playerId).canVote).toBe(false);
    vi.advanceTimersByTime(22999); expect(restored.getPublicState(code).phase).toBe("vote");
    vi.advanceTimersByTime(1); expect(restored.getPublicState(code).phase).toBe("mission");
    expect(restored.getPublicState(code).history.filter(entry => entry.type === "vote")).toHaveLength(1);
  });
  it("keeps submitted mission cards secret and prevents duplicate cards after recovery", () => {
    const original = manager(); const { code, players, room } = game(original);
    const leader = players.find(player => player.playerId === original.getPublicState(code).leaderId)!;
    const team = players.slice(0, 2);
    original.proposeTeam(code, leader.playerId, leader.sessionToken, team.map(player => player.playerId));
    players.filter(player => player !== leader).forEach(player => original.submitVote(code, player.playerId, player.sessionToken, true));
    original.submitMission(code, team[0].playerId, team[0].sessionToken, false);
    const store = open(); store.save(snapshotRoom(room, null)); original.close(); store.close();
    const restored = manager(); restore(restored, open()); rejoin(restored, players);
    expect(restored.getPublicState(code).missionSubmitted).toEqual([team[0].playerId]);
    expect(restored.getPublicState(code)).not.toHaveProperty("missionVotes");
    expect(() => restored.submitMission(code, team[0].playerId, team[0].sessionToken, false)).toThrow("已经提交");
    restored.submitMission(code, team[1].playerId, team[1].sessionToken, false);
    expect(restored.getPublicState(code).score.success).toBe(1);
    expect(restored.getPublicState(code).history.filter(entry => entry.type === "mission")).toHaveLength(1);
  });
  it("waits the full reconnect window for missing players before applying their normal offline defaults", () => {
    const original = manager(); const { code, players, room } = game(original);
    const leader = players.find(player => player.playerId === original.getPublicState(code).leaderId)!;
    const teammate = players.find(player => player !== leader)!;
    original.proposeTeam(code, leader.playerId, leader.sessionToken, [leader.playerId, teammate.playerId]);
    const store = open(); store.save(snapshotRoom(room, null)); original.close(); store.close();
    const restored = manager(); restore(restored, open()); rejoin(restored, [leader]);
    vi.advanceTimersByTime(59999);
    expect(restored.getPublicState(code).recovery).toBeDefined();
    expect(restored.getPublicState(code).phase).toBe("vote");
    expect(restored.getPublicState(code).voteSubmitted).toEqual([leader.playerId]);
    vi.advanceTimersByTime(1);
    const state = restored.getPublicState(code);
    expect(state.recovery).toBeUndefined();
    expect(state.phase).toBe("mission");
    expect(state.players.filter(player => player.connected).map(player => player.id)).toEqual([leader.playerId]);
    expect(state.missionSubmitted).toEqual([teammate.playerId]);
    expect(restored.getPrivateState(code, leader.playerId).canMission).toBe(true);
    expect(state.history.filter(entry => entry.type === "vote")).toHaveLength(1);
  });
  it("preserves the current speaker and the assassination discussion clock", () => {
    const original = manager(); const { code, players, room } = game(original);
    passMission(original, players, code);
    const speaker = players.find(player => player.playerId === original.getPublicState(code).timer?.speakerId)!;
    original.endSpeech(code, speaker.playerId, speaker.sessionToken);
    const currentSpeaker = original.getPublicState(code).timer?.speakerId;
    const store = open(); store.save(snapshotRoom(room, null)); original.close(); store.close();
    const restored = manager(); const reopened = open(); restore(restored, reopened); rejoin(restored, players);
    expect(restored.getPublicState(code).timer?.speakerId).toBe(currentSpeaker);
    while (restored.getPublicState(code).phase === "speech") {
      const speaking = players.find(player => player.playerId === restored.getPublicState(code).timer?.speakerId)!;
      restored.endSpeech(code, speaking.playerId, speaking.sessionToken);
    }
    for (let quest = 1; quest < 3; quest++) {
      passMission(restored, players, code);
      while (restored.getPublicState(code).phase === "speech") {
        const speaking = players.find(player => player.playerId === restored.getPublicState(code).timer?.speakerId)!;
        restored.endSpeech(code, speaking.playerId, speaking.sessionToken);
      }
    }
    expect(restored.getPublicState(code).phase).toBe("assassin");
    vi.advanceTimersByTime(15000); reopened.save(snapshotRoom(restored.getRoom(code)!, null)); restored.close(); reopened.close();
    vi.advanceTimersByTime(20000);
    const last = manager(); restore(last, open()); rejoin(last, players);
    expect(last.getPublicState(code).timer?.deadline).toBe(Date.now() + 105000);
    expect(last.getPublicState(code).revealedRoles.every(role => role.side === "evil")).toBe(true);
  });
  it("does not reset the reconnect window after another restart, and removes stale rooms", () => {
    const original = manager(); const host = original.createRoom("Host"); const store = open();
    store.save(snapshotRoom(original.getRoom(host.roomCode)!, null)); original.close(); store.close();
    const second = manager(); const secondStore = open(); restore(second, secondStore);
    const deadline = second.getPublicState(host.roomCode).recovery!.deadline;
    vi.advanceTimersByTime(20000); secondStore.save(snapshotRoom(second.getRoom(host.roomCode)!, null)); second.close(); secondStore.close();
    const third = manager(); const thirdStore = open(); restore(third, thirdStore);
    expect(third.getPublicState(host.roomCode).recovery!.deadline).toBe(deadline);
    vi.advanceTimersByTime(40000); expect(third.getRoom(host.roomCode)).toBeNull();
    third.close(); thirdStore.close(); vi.advanceTimersByTime(600000);
    const fourth = manager(); const saved = open().load();
    expect(fourth.restoreRooms(saved.rooms, saved.checkpointAt)).toEqual([host.roomCode]);
    expect(fourth.roomCodes()).toEqual([]);
  });
});
