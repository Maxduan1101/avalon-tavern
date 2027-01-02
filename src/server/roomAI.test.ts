import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dealDuration, LIGHTS_MS } from "../shared/dealClock";
import { profile } from "../shared/tableProfile";
import { AVATARS, HOUSE_AVATARS, avatarForSeat } from "../shared/tavern";
import { npcProposal, npcSabotage, npcTarget, npcVote } from "./domain/npcStrategy";
import { RoomManager } from "./roomManager";
import { parseRoomSnapshot, snapshotRoom } from "./roomSnapshot";

function seeded(seed: number) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

let manager: RoomManager;
function newTable(tavernRooms: boolean, n = 5, npcBallotDelayMs?: number, animalPack = false) {
  manager = new RoomManager([], undefined, { resultDurationMs: 50, proposalResultDurationMs: 50, npcBallotDelayMs },
    { privateTable: true, tavernRooms, animalPack }, seeded(n));
  const host = manager.createRoom("店长", n, "moss");
  const auth = [host.roomCode, host.playerId, host.sessionToken] as const;
  const room = manager.getRoom(host.roomCode)!;
  return { auth, room, host };
}

function captainTable(npcBallotDelayMs?: number) {
  const { auth, room } = newTable(true, 5, npcBallotDelayMs);
  manager.configureTable(...auth, { ...profile(5), kind: "custom", leaderYes: true, rejection: "force" });
  manager.addAIPlayers(...auth, 4);
  manager.startRoom(...auth);
  room.phase = "team";
  room.night = undefined;
  room.leaderIndex = 0;
  return { auth, room };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { manager.close(); vi.useRealTimers(); });

describe("Tavern NPC seats", () => {
  it("casts NPC votes on the lights after 1.5s without waiting for a card deal", () => {
    const { auth, room } = captainTable();
    manager.proposeTeam(...auth, room.players.slice(-2).map(p => p.id));
    manager.simulateAI(room.code);
    vi.advanceTimersByTime(1499);
    expect(room.phase).toBe("vote");
    expect([...room.votes.keys()]).toEqual([room.hostId]);
    vi.advanceTimersByTime(1);
    expect(room.phase).not.toBe("vote");
  });

  it.each([true, false])("finishes the deal before an all-NPC mission, forced=%s", forced => {
    const { auth, room } = captainTable();
    const seats = [4, 1];
    if (forced) room.rejectCount = room.tableRules!.attempts - 1;
    manager.proposeTeam(...auth, seats.map(i => room.players[i].id));
    if (!forced) {
      for (const bot of room.players.slice(1)) manager.submitVote(room.code, bot.id, bot.sessionToken, true);
    }
    manager.simulateAI(room.code);
    const lights = forced ? 0 : LIGHTS_MS;
    vi.advanceTimersByTime(lights + dealDuration(5, { seats }) + 199);
    expect(room.phase).toBe("mission");
    expect(room.missionVotes.size).toBe(0);
    vi.advanceTimersByTime(1);
    expect(room.phase).toBe("missionResult");
  });

  it("supports short headless NPC delays and cancels the old turn on withdrawal", () => {
    const { auth, room } = captainTable(10);
    const team = room.players.slice(-2).map(p => p.id);
    manager.proposeTeam(...auth, team);
    manager.simulateAI(room.code);
    vi.advanceTimersByTime(5);
    manager.withdrawTeam(...auth);
    manager.proposeTeam(...auth, team);
    manager.simulateAI(room.code);
    vi.advanceTimersByTime(9);
    expect(room.phase).toBe("vote");
    vi.advanceTimersByTime(1);
    expect(room.phase).not.toBe("vote");
  });

  describe.each([false, true])("NPC outfits with animal pack=%s", animalPack => {
    it.each([5, 6, 7, 8, 9, 10])("uses every available look before repeating at %i seats", n => {
      const { auth, room } = newTable(true, n, undefined, animalPack);
      const roster = animalPack ? AVATARS : HOUSE_AVATARS;
      manager.addAIPlayers(...auth, 1);
      manager.addAIPlayers(...auth, n - 2);
      const outfits = room.players.map(p => p.avatar);
      for (const id of outfits) expect(roster).toContain(id);
      expect(new Set(outfits.slice(0, roster.length)).size).toBe(Math.min(n, roster.length));
    });
  });

  it("counts a saved animal's visible fallback when filling seats without optional art", () => {
    const { auth, room } = newTable(true, 9);
    manager.setPlayerAvatar(...auth, "fox");
    manager.addAIPlayers(...auth, 8);
    expect(room.players[0].avatar).toBe("fox");
    const outfits = [avatarForSeat(0), ...room.players.slice(1).map(p => p.avatar)];
    expect(new Set(outfits)).toEqual(new Set(HOUSE_AVATARS));
  });

  it.each([true, false])("allows only the lobby host to seat or dismiss guests, rooms=%s", tavern => {
    const { auth, room } = newTable(tavern);
    const friend = manager.joinRoom(room.code, "旅人");
    const guest = [room.code, friend.playerId, friend.sessionToken] as const;
    expect(() => manager.addAIPlayers(...guest, 1)).toThrow("只有房主");
    expect(() => manager.addAIPlayers(...auth, 4)).toThrow("空座不足");
    manager.addAIPlayers(...auth, 3);
    const npc = manager.getPublicState(room.code).players[2];
    expect(npc).toMatchObject({ ready: true, isAI: true, connected: true });
    expect(npc).not.toHaveProperty("sessionToken");
    expect(npc).not.toHaveProperty("role");
    expect(new Set(room.players.map(p => p.avatar)).size).toBe(5);
    expect(() => manager.kickPlayer(...guest, npc.id)).toThrow("只有房主");
    manager.kickPlayer(...auth, npc.id);
    expect(manager.roomCodeOf(npc.id)).toBeNull();
    manager.setTargetPlayerCount(...auth, 6);
    manager.addAIPlayers(...auth, 2);
    manager.configureTable(...auth, profile(6, "classic"));
    expect(room.players.filter(p => p.isAI).every(p => p.ready)).toBe(true);
    manager.setPlayerReady(...guest, true);
    manager.startRoom(...auth);
    expect(() => manager.addAIPlayers(...auth, 1)).toThrow("大厅");
    expect(() => manager.kickPlayer(...auth, room.players.at(-1)!.id)).toThrow("大厅");
  });

  it("releases the NPCs when the last offline human expires, retaining fixed table rules", () => {
    const { auth, room, host } = newTable(false);
    manager.configureTable(...auth, profile(5, "classic"));
    manager.addAIPlayers(...auth, 4);
    const ids = room.players.map(p => p.id);
    manager.disconnectPlayer(host.playerId);
    vi.advanceTimersByTime(300_001);
    expect(room.players).toHaveLength(0);
    expect(ids.map(id => manager.roomCodeOf(id))).toEqual(ids.map(() => null));
    expect(manager.getRoom(room.code)?.tableRules?.kind).toBe("classic");
  });

  it("waits for the human on reconnect and after a saved night, then resumes NPC turns", () => {
    const { auth, host, room } = newTable(true);
    manager.addAIPlayers(...auth, 4);
    manager.startRoom(...auth);
    manager.simulateAI(room.code);
    manager.disconnectPlayer(host.playerId);
    vi.advanceTimersByTime(3000);
    expect(room.night!.done).toHaveLength(0);
    manager.rejoinRoom(...auth);
    vi.advanceTimersByTime(1500);
    expect(room.night!.done).toHaveLength(4);
    manager.nightAct(...auth, "peek");
    const stored = parseRoomSnapshot(snapshotRoom(room, null));
    manager.close();
    manager = new RoomManager([], undefined, {}, { privateTable: true, tavernRooms: true });
    manager.restoreRooms([stored], Date.now());
    expect(manager.getPublicState(room.code).recovery?.expected).toBe(1);
    manager.rejoinRoom(...auth);
    vi.advanceTimersByTime(1500);
    expect(manager.getPublicState(room.code).night?.step).toBe("bow");
    expect(manager.getPublicState(room.code).night?.done).toHaveLength(4);
    manager.restartRoom(...auth);
    vi.advanceTimersByTime(120_000);
    expect(manager.getPublicState(room.code).phase).toBe("lobby");
  });

  it.each([5, 6, 7, 8, 9, 10])("plays a full %i-seat tavern with one human from night through the shot", n => {
    const { auth, room } = newTable(n % 2 === 0, n);
    manager.addAIPlayers(...auth, n - 1);
    const rules = profile(n, n === 6 ? "classic" : n === 8 ? "original" : "standard");
    rules.house = n % 2 ? ["secretBallot", "quickNight"] : [];
    if (n === 10) {
      rules.kind = "custom";
      rules.sizes = [4, 5, 6, 3, 4];
      rules.fails = [2, 2, 2, 1, 2];
      rules.leaderYes = false;
      rules.anyQuest = true;
    }
    manager.configureTable(...auth, rules);
    manager.startRoom(...auth);
    room.leaderIndex = 1;
    manager.simulateAI(room.code);
    const turns = new Set<string>();
    // Drive only the human. All other moves must be made by the production clock.
    let raised = "";
    for (let i = 0; i < 720 && room.phase !== "result"; i++) {
      const board = manager.getPublicState(room.code), me = manager.getPrivateState(room.code, room.hostId);
      turns.add(board.phase);
      if (board.night) {
        const { step, done, looking } = board.night;
        if ((step === "peek" || step === "bow") && !done.includes(room.hostId)) manager.nightAct(...auth, step);
        else if (me.night?.called && !looking && raised !== step) {
          manager.nightAct(...auth, "rise"); raised = step;
        } else if (me.night?.raised) manager.nightAct(...auth, "lower");
      } else if (me.canPropose) manager.proposeTeam(...auth, board.players.slice(0, board.teamSize).map(p => p.id));
      else if (me.canVote) manager.submitVote(...auth, true);
      else if (me.canMission) manager.submitMission(...auth, me.canFailMission);
      else if (me.canAssassinate) {
        const target = board.players.find(p => !board.revealedRoles.some(r => r.playerId === p.id))!;
        manager.chooseAssassinTarget(...auth, target.id);
      }
      manager.simulateAI(room.code);
      vi.advanceTimersByTime(500);
    }
    expect([...turns]).toEqual(expect.arrayContaining(["reveal", "team", "vote", "assassin"]));
    expect(room.phase).toBe("result");
    expect(room.winnerDetails?.targetPlayerId).toBeTruthy();
    if (n % 2) expect(manager.getPublicState(room.code).history.every(e => !e.voteDetails)).toBe(true);
    expect(room.players.slice(1).every(p => p.ready)).toBe(true);
    manager.restartRoom(...auth);
    manager.startRoom(...auth);
    expect(room.night?.plan[0]).toBe("peek");
  });
});

describe("NPC decision information", () => {
  it("cannot distinguish hidden role swaps or changes to anonymous ballots", () => {
    const { auth, room } = newTable(true);
    manager.addAIPlayers(...auth, 4);
    const rules = profile(5);
    rules.house = ["secretBallot"];
    manager.configureTable(...auth, rules);
    manager.startRoom(...auth);
    const [host, bot, a, b, c] = room.players;
    bot.role = "servant"; a.role = "assassin"; b.role = "merlin"; host.role = "morgana"; c.role = "percival";
    room.phase = "team";
    room.night = undefined;
    room.leaderIndex = 1;
    const voteDetails = room.players.map((p, i) => ({ playerId: p.id, approved: i < 2 }));
    room.history = [{ type: "vote", quest: 1, team: [a.id, c.id], approvals: 2, rejections: 3, voteDetails }];
    const decide = () => {
      const board = manager.getPublicState(room.code);
      expect(board.history[0].voteDetails).toBeUndefined();
      const me = manager.getPrivateState(room.code, bot.id);
      expect(me.knowledgeInfo?.playerIds).toEqual([]);
      return npcProposal(board, me, seeded(106));
    };
    const before = decide();
    [a.role, b.role] = [b.role, a.role];
    voteDetails[0].approved = false;
    voteDetails[4].approved = true;
    expect(decide()).toEqual(before);
  });

  it("excludes a proven spy from a good proposal, honours custom thresholds and uses a reproducible RNG", () => {
    const { auth, room } = newTable(true);
    manager.addAIPlayers(...auth, 4);
    const board = manager.getPublicState(room.code);
    const [me, spy] = board.players;
    const good = { playerId: me.id, role: "servant", side: "good" } as const;
    board.history = [{ type: "mission", quest: 1, team: [me.id, spy.id], fails: 1, result: "fail" }];
    board.questIndex = 1;
    board.teamSize = board.tableRules!.sizes[1];
    board.requiredFails = 1;
    const proposal = npcProposal(board, good, seeded(7));
    expect(proposal).toEqual(npcProposal(board, good, seeded(7)));
    expect(proposal.team).not.toContain(spy.id);
    board.proposal = [me.id, spy.id];
    expect(npcVote(board, good, () => .5)).toBe(false);
    board.requiredFails = 2;
    expect(npcVote(board, good, () => .5)).toBe(true);
    board.rejectCount = board.tableRules!.attempts - 1;
    expect(npcVote(board, good, () => 0)).toBe(true);
    expect(npcVote(board, { ...good, side: "evil" }, () => .99)).toBe(false);
  });

  it("coordinates known allies by seat order, and targets by public behaviour without revealing Merlin", () => {
    const { auth, room } = newTable(true);
    manager.addAIPlayers(...auth, 4);
    const board = manager.getPublicState(room.code);
    const [host, a, b, c] = board.players;
    const evil: Parameters<typeof npcSabotage>[1] = { playerId: b.id, role: "assassin", side: "evil", knowledgeInfo: { kind: "evilCompanions", playerIds: [a.id] } };
    board.proposal = [a.id, b.id];
    board.requiredFails = 1;
    board.score.success = 2;
    expect(npcSabotage(board, evil, () => .9)).toBe(false);
    board.requiredFails = 2;
    expect(npcSabotage(board, evil, () => 0)).toBe(true);
    board.revealedRoles = [a, b].map(p => ({ playerId: p.id, side: "evil", role: "minion", roleName: "爪牙", servantVariant: null }));
    board.history = [
      { type: "vote", quest: 1, team: [host.id, a.id], leader: host.id },
      { type: "vote", quest: 2, team: [c.id, host.id], leader: c.id },
    ];
    expect(npcTarget(board, () => .5)).toBe(c.id);
  });
});
