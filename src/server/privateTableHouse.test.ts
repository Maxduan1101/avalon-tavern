import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { missionResultDuration, revealedAt } from "../shared/dealClock";
import type { RoleKey, RoomPhase } from "../shared/game";
import type { HouseRuleId } from "../shared/houseRules";
import { DAWN_MS, type NightStep } from "../shared/night";
import { profile, type TableProfile } from "../shared/tableProfile";
import type { JoinResult as Seat } from "./domain/roomContracts";
import { parseRoomSnapshot, snapshotRoom, type RoomSnapshot } from "./infrastructure/roomSnapshot";
import { RoomManager } from "./roomManager";

const HOUR = 3_600_000;
/** Six standard seats: Merlin, Percival, two villagers, the assassin and Morgana. */
const standard = profile(6, "standard");
const chalk = (house: HouseRuleId[], changes: Partial<TableProfile> = {}): TableProfile => ({ ...standard, kind: "custom", house, ...changes });
const seeded = (seed: number) => () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };

let m: RoomManager, changed: Mock<(code: string) => void>;
const open = () => new RoomManager([], changed, { resultDurationMs: 5, proposalResultDurationMs: 5 }, { privateTable: true }, seeded(6));
beforeEach(() => { vi.useFakeTimers(); changed = vi.fn<(code: string) => void>(); m = open(); });
afterEach(() => { m.close(); vi.useRealTimers(); });

/** Friends take their seats, the host sets the table and every guest is ready. */
function sit(rules: TableProfile = standard) {
  const seats = Array.from({ length: rules.n }, (_, i) => m.createRoom(`Seat${i}`));
  const [host, ...guests] = seats, code = host.roomCode;
  const room = () => m.getRoom(code)!;
  const table = () => m.getPublicState(code);
  const secret = (seat: Seat) => m.getPrivateState(code, seat.playerId);
  const ready = (...who: Seat[]) => who.forEach(seat => m.setPlayerReady(code, seat.playerId, seat.sessionToken, true));
  const start = () => m.startRoom(code, host.playerId, host.sessionToken);
  const restart = () => m.restartRoom(code, host.playerId, host.sessionToken);
  const rejoin = (...who: Seat[]) => who.forEach(seat => m.rejoinRoom(code, seat.playerId, seat.sessionToken));

  const roleOf = (id: string) => room().players.find(player => player.id === id)!.role!;
  const nameOf = (seat: Seat) => room().players.find(player => player.id === seat.playerId)!.name;
  const playing = (role: RoleKey) => seats.filter(seat => roleOf(seat.playerId) === role);
  const the = (role: RoleKey) => playing(role)[0];

  const act = (seat: Seat, action: "peek" | "bow" | "rise" | "lower") => m.nightAct(code, seat.playerId, seat.sessionToken, action);
  const draw = (seat = the("assassin")) => m.drawGun(code, seat.playerId, seat.sessionToken);
  const shoot = (target: Seat, seat = the("assassin")) => m.chooseAssassinTarget(code, seat.playerId, seat.sessionToken, target.playerId);

  /** Every step waits for explicit answers except dawn. */
  function sleep(look: (step: NightStep) => void = () => {}): NightStep[] {
    const steps: NightStep[] = [];
    while (table().night && steps.length < 12) {
      const { step } = table().night!;
      steps.push(step);
      if (step === "peek" || step === "bow") seats.forEach(seat => act(seat, step));
      else {
        const called = seats.filter(seat => secret(seat).night?.called);
        called.forEach(seat => act(seat, "rise"));
        look(step);
        called.forEach(seat => act(seat, "lower"));
        if (step === "dawn") vi.advanceTimersByTime(DAWN_MS);
      }
    }
    return steps;
  }
  /** Sends a crew the leader picked. The saboteur, if any, is on it. */
  function propose(saboteur?: Seat): Seat[] {
    const { leaderId, teamSize } = table(), leader = seats.find(seat => seat.playerId === leaderId)!;
    const crew = [...saboteur ? [saboteur] : [], ...seats.filter(seat => seat !== saboteur)].slice(0, teamSize);
    m.proposeTeam(code, leader.playerId, leader.sessionToken, crew.map(seat => seat.playerId));
    return crew;
  }
  const vote = (approve: boolean) => seats.forEach(seat => m.submitVote(code, seat.playerId, seat.sessionToken, approve));
  const quest = (saboteur?: Seat) => {
    const crew = propose(saboteur);
    vote(true);
    crew.forEach(seat => m.submitMission(code, seat.playerId, seat.sessionToken, seat === saboteur));
  };
  /** The short pause that shows how a vote or a quest went. */
  const pause = () => vi.advanceTimersByTime(5);

  m.configureTable(code, host.playerId, host.sessionToken, rules);
  ready(...guests);
  return {
    seats, host, guests, code, room, table, secret, ready, start, restart, rejoin, roleOf, nameOf, playing, the,
    act, draw, shoot, sleep, propose, vote, quest, pause,
  };
}
function deal(rules?: TableProfile) { const game = sit(rules); game.start(); return game; }
/** A match that has just reached its first team pick. */
function wake(rules?: TableProfile) { const game = deal(rules); game.sleep(); expect(game.table().phase).toBe("team"); return game; }
type Game = ReturnType<typeof sit>;

const save = ({ room }: Game): RoomSnapshot => parseRoomSnapshot(JSON.parse(JSON.stringify(snapshotRoom(room(), null))));
/** The server goes down and comes back with nothing but the save. */
function reboot(saved: RoomSnapshot) { m.close(); changed.mockClear(); m = open(); m.restoreRooms([saved], Date.now()); }

describe("the board at the private table", () => {
  it("is settled as soon as the host chalks it up", () => {
    const { table } = sit(chalk(["kin", "kinAll", "quickDraw"]));
    expect(table()).toMatchObject({ phase: "lobby", house: ["kin", "quickDraw"], tableRules: { house: ["kin", "quickDraw"] } });
  });

  it("is settled again when the cards are dealt, so a stale table cannot bring a contradiction", () => {
    const { room, start, table, playing } = sit(chalk(["kin", "quickDraw"]));
    room().tableRules!.house = ["quickDraw", "kinAll", "kin"];
    room().house = ["quickDraw", "kinAll", "kin"];
    start();
    expect(table()).toMatchObject({ phase: "reveal", house: ["kin", "quickDraw"], tableRules: { house: ["kin", "quickDraw"] } });
    const [ann, ben] = playing("servant").map(seat => seat.playerId);
    expect(room().kin).toEqual({ [ann]: [ben], [ben]: [ann] });
  });

  it("only keeps what the seated roles can carry", () => {
    const { table, room } = deal(chalk(["kinAll", "quickDraw", "notes"], { roles: ["minion", "minion", "servant", "servant", "servant", "servant"] }));
    expect(table().house).toEqual(["kinAll", "notes"]);
    expect(room().night!.plan).toEqual(["peek", "bow", "evil", "kin", "dawn"]);
  });
});

describe("the opening night at the table", () => {
  it("leads six friends through every call to the first team pick", () => {
    const { seats, room, secret, table, sleep, roleOf, start } = sit();
    const lobby = table().phaseId;
    start();
    const { phaseId } = table();
    expect(phaseId).not.toBe(lobby);
    const seen: Record<string, Set<string>> = {}, called: [NightStep, RoleKey[]][] = [];
    const steps = sleep(step => {
      if (step === "dawn") return;
      const awake = seats.filter(seat => secret(seat).night!.raised);
      called.push([step, awake.map(seat => roleOf(seat.playerId)).sort()]);
      for (const seat of awake) {
        const { lit, flame } = secret(seat).night!;
        expect(lit).not.toContain(seat.playerId);
        for (const id of lit) (seen[roleOf(seat.playerId)] ??= new Set()).add(`${flame} ${roleOf(id)}`);
      }
      // One phase for the whole night: an answer stays valid while the raven moves on.
      expect(table()).toMatchObject({ phase: "reveal", phaseId, revealedRoles: [] });
    });
    expect(steps).toEqual(["peek", "bow", "evil", "gun", "merlin", "percival", "kin", "dawn"]);
    expect(called).toEqual([
      ["evil", ["assassin", "morgana"]], ["gun", ["assassin"]], ["merlin", ["merlin"]], ["percival", ["percival"]], ["kin", ["servant", "servant"]],
    ]);
    expect(Object.fromEntries(Object.entries(seen).map(([role, sights]) => [role, [...sights].sort()]))).toEqual({
      assassin: ["red morgana"], morgana: ["red assassin"],
      merlin: ["red assassin", "red morgana"], percival: ["blue merlin", "blue morgana"],
      servant: ["gold servant"],
    });

    expect(table()).toMatchObject({ phase: "team", night: null, gun: null });
    expect(table().phaseId).not.toBe(phaseId);
    expect(room().night).toBeUndefined();
    for (const seat of seats) {
      expect(secret(seat)).toMatchObject({ night: null, canPropose: seat.playerId === table().leaderId });
    }
  });

  it("is over in two looks on a quick night", () => {
    const { sleep, table } = deal(chalk(["kin", "quickNight"]));
    expect(sleep()).toEqual(["peek", "bow", "together", "dawn"]);
    expect(table().phase).toBe("team");
  });

  it("only notifies autonomously at dawn", () => {
    const { table, code, sleep } = deal();
    const heard: (NightStep | RoomPhase)[] = [];
    changed.mockImplementation(() => heard.push(table().night?.step ?? table().phase));
    vi.advanceTimersByTime(HOUR);
    expect(heard).toEqual([]);
    sleep();
    expect(heard).toEqual(["team"]);
    expect(changed).toHaveBeenLastCalledWith(code);
  });

  it("keeps a head raised out of turn to itself", () => {
    const { seats, act, the, table, secret } = deal();
    for (const action of ["peek", "bow"] as const) seats.forEach(seat => act(seat, action));
    const everything = () => structuredClone([table(), ...seats.map(secret)]);
    const before = everything();
    changed.mockClear();
    act(the("merlin"), "rise");
    expect(everything()).toEqual(before);
    expect(changed).not.toHaveBeenCalled();
  });

  it("stands still while a chair is empty and goes on when the friend is back", () => {
    const { seats, guests, act, table, rejoin, sleep } = deal();
    for (const action of ["peek", "bow"] as const) seats.forEach(seat => act(seat, action));
    vi.advanceTimersByTime(4_000);
    m.disconnectPlayer(guests[2].playerId);
    expect(table()).toMatchObject({ timer: null, night: { step: "evil", paused: true } });
    vi.advanceTimersByTime(HOUR);
    for (const seat of seats.filter(seat => seat !== guests[2])) expect(() => act(seat, "rise")).toThrow();
    expect(table()).toMatchObject({ phase: "reveal", timer: null, night: { step: "evil", paused: true, raised: 0 } });

    rejoin(guests[2]);
    expect(table()).toMatchObject({ timer: null, night: { step: "evil", paused: false } });
    expect(sleep().at(-1)).toBe("dawn");
    expect(table().phase).toBe("team");
  });

  it("stops waiting for someone who pressed leave, and does not take them back into the night", () => {
    const { seats, guests, code, table, rejoin, act } = deal();
    const gone = guests[0];
    for (const seat of seats.filter(seat => seat !== gone)) act(seat, "peek");
    m.leaveRoom(code, gone.playerId, gone.sessionToken);
    // Everyone still at the table has looked, so the night moves on to bowing.
    expect(table()).toMatchObject({ night: { step: "bow", paused: false } });
    for (const seat of seats.filter(seat => seat !== gone)) act(seat, "bow");
    expect(table()).toMatchObject({ night: { step: "evil", paused: false } });
    // Coming back does not put them back into a night they already left.
    rejoin(gone);
    expect(table()).toMatchObject({ night: { step: "evil", paused: false } });
    expect(m.getPrivateState(code, gone.playerId).night).toBeNull();
    // The rest of the night runs to dawn for the five who stayed.
    for (let i = 0; i < 8 && table().night; i++) {
      const { step } = table().night!;
      if (step === "peek" || step === "bow") seats.filter(seat => seat !== gone).forEach(seat => act(seat, step));
      else {
        const called = seats.filter(seat => seat !== gone && m.getPrivateState(code, seat.playerId).night?.called);
        called.forEach(seat => act(seat, "rise"));
        called.forEach(seat => act(seat, "lower"));
        if (step === "dawn") vi.advanceTimersByTime(DAWN_MS);
      }
    }
    expect(table().phase).toBe("team");
    expect(table().night).toBeNull();
    expect(m.getRoom(code)!.night).toBeUndefined();
  });

  it("takes no answers before the cards are dealt, after dawn, or from a stranger's token", () => {
    const { host, act, start, sleep, code } = sit();
    expect(() => act(host, "peek")).toThrow();
    start();
    expect(() => m.nightAct(code, host.playerId, "s_forged", "peek")).toThrow("会话已失效");
    expect(() => act(host, "stare" as "peek")).toThrow("动作无效");
    sleep();
    for (const action of ["peek", "bow", "rise", "lower"] as const) expect(() => act(host, action)).toThrow();
  });
});

describe("what people remember", () => {
  it.each([false, true])("keeps card clues private until that player's call (notes %s)", notes => {
    const { seats, secret, the, act, playing } = deal(chalk(notes ? ["kin", "notes"] : ["kin"]));
    const hidden = { knowledge: "", knowledgeInfo: { kind: "none", playerIds: [] } };
    for (const action of ["peek", "bow"] as const) {
      for (const seat of seats) expect(secret(seat)).toMatchObject(hidden);
      seats.forEach(seat => act(seat, action));
    }
    const assassin = the("assassin"), morgana = the("morgana");
    act(assassin, "rise");
    expect(secret(assassin)).toMatchObject(hidden);
    act(morgana, "rise");
    expect(secret(assassin).knowledgeInfo?.playerIds).toEqual([morgana.playerId]);
    expect(secret(the("merlin"))).toMatchObject(hidden);
    act(morgana, "lower");
    act(assassin, "lower");
    if (notes) expect(secret(morgana).knowledgeInfo?.playerIds).toEqual([assassin.playerId]);
    else expect(secret(morgana)).toMatchObject(hidden);
    act(assassin, "rise");
    expect(secret(the("merlin"))).toMatchObject(hidden);
    act(assassin, "lower");
    act(the("merlin"), "rise");
    expect(secret(the("merlin")).knowledgeInfo?.playerIds).toHaveLength(2);
    for (const seat of playing("servant")) expect(secret(seat)).toMatchObject(hidden);
  });

  it("leaves each manual night action to its command transaction", () => {
    const { seats, act, the, table } = deal();
    const revision = table().revision;
    changed.mockClear();
    for (const action of ["peek", "bow"] as const) seats.forEach(seat => act(seat, action));
    for (const action of ["rise", "lower"] as const) {
      act(the("assassin"), action);
      act(the("morgana"), action);
    }
    expect(table().night?.step).toBe("gun");
    expect(changed).not.toHaveBeenCalled();
    expect(table().revision).toBe(revision);
  });

  it("shows a villager their friend when the raven calls", () => {
    const { playing, secret, sleep, nameOf } = deal();
    const [ann, ben] = playing("servant");
    sleep(step => {
      if (step !== "kin") return;
      expect(secret(ann).night).toEqual({ called: true, raised: true, flame: "gold", lit: [ben.playerId] });
      expect(secret(ben).night!.lit).toEqual([ann.playerId]);
      expect(secret(ann).knowledge).toContain(nameOf(ben));
      expect(secret(ann).knowledgeInfo).toEqual({ kind: "kin", playerIds: [ben.playerId] });
    });
    expect.assertions(4);
  });

  it("leaves the table to its own memory after dawn", () => {
    const { seats, secret, roleOf, quest } = wake();
    const forgotten = () => {
      for (const seat of seats) {
        expect(secret(seat)).toMatchObject({ role: roleOf(seat.playerId), night: null, knowledge: "", knowledgeInfo: { kind: "none", playerIds: [] } });
      }
    };
    forgotten();
    quest();
    forgotten();
  });

  it("writes it down for those who allowed notes", () => {
    const { playing, the, secret, nameOf, quest } = wake(chalk(["kin", "notes"]));
    const [ann, ben] = playing("servant");
    quest();
    expect(secret(ann).knowledge).toContain(nameOf(ben));
    expect(secret(ann).knowledge).not.toContain(nameOf(ann));
    expect(secret(ben).knowledgeInfo).toEqual({ kind: "kin", playerIds: [ann.playerId] });
    for (const evil of [the("assassin"), the("morgana")]) expect(secret(the("merlin")).knowledge).toContain(nameOf(evil));
  });

  it("gives everyone their card back once the match is over", () => {
    const { the, draw, shoot, secret, nameOf, playing } = wake();
    draw();
    expect(secret(the("merlin")).knowledge).toBe("");
    shoot(the("percival"));
    expect(secret(the("merlin")).knowledge).toContain(nameOf(the("assassin")));
    const [ann, ben] = playing("servant");
    expect(secret(ann).knowledge).toContain(nameOf(ben));
  });
});

describe("the revolver", () => {
  it("belongs to the assassin, and only by day", () => {
    const { seats, the, draw, shoot, start, sleep, secret } = sit();
    for (const seat of seats) expect(() => draw(seat)).toThrow();
    start();
    sleep(() => {
      expect(() => draw()).toThrow("入夜");
      expect(() => shoot(the("merlin"))).toThrow();
    });
    for (const seat of seats.filter(seat => seat !== the("assassin"))) {
      expect(() => draw(seat)).toThrow("只有刺客");
      expect(secret(seat)).toMatchObject({ armed: false, canDraw: false });
    }
    expect(secret(the("assassin"))).toMatchObject({ armed: false, canDraw: true, canAssassinate: false });
  });

  it("stays in the drawer until the finale unless the board allows a quick draw", () => {
    const { the, draw, shoot, secret, table } = wake(chalk(["kin"]));
    expect(secret(the("assassin")).canDraw).toBe(false);
    expect(() => draw()).toThrow("随时掏枪");
    expect(() => shoot(the("merlin"))).toThrow("左轮");
    expect(table()).toMatchObject({ phase: "team", gun: null });
  });

  it.each<RoomPhase>(["team", "vote", "proposalResult", "mission", "missionResult"])("can come out during %s and stops everything else", phase => {
    const { seats, the, draw, shoot, secret, table, propose, vote, quest, roleOf } = wake();
    if (phase === "missionResult") quest();
    else if (phase !== "team") {
      propose();
      if (phase !== "vote") vote(phase === "mission");
    }
    expect(table()).toMatchObject({ phase, gun: null, revealedRoles: [] });
    const assassin = the("assassin"), { phaseId } = table();
    expect(secret(assassin)).toMatchObject({ canDraw: true, armed: false, canAssassinate: false });
    expect(() => shoot(the("merlin"))).toThrow("左轮还没掏出来");

    draw();
    expect(table()).toMatchObject({ phase: "assassin", gun: { holder: assassin.playerId, early: true } });
    expect(table().phaseId).not.toBe(phaseId);
    expect(table().revealedRoles.map(seat => [seat.playerId, seat.role]).sort())
      .toEqual(seats.filter(seat => ["assassin", "morgana"].includes(roleOf(seat.playerId))).map(seat => [seat.playerId, roleOf(seat.playerId)]).sort());
    for (const seat of seats) {
      const holding = seat === assassin;
      expect(secret(seat)).toMatchObject({ armed: holding, canAssassinate: holding, canDraw: false, canPropose: false, canVote: false, canMission: false });
    }
    // The result screen's own clock must not sweep the gun off the table.
    vi.advanceTimersByTime(HOUR);
    expect(table()).toMatchObject({ phase: "assassin", gun: { early: true }, winner: null });
  });

  it("comes out once and never points at oneself or at a known friend", () => {
    const { the, draw, shoot, table } = wake();
    draw();
    expect(() => draw()).toThrow("枪已经在你手里");
    expect(() => shoot(the("assassin"))).toThrow("不能选择自己");
    expect(() => shoot(the("morgana"))).toThrow("藏锋者");
    expect(() => shoot(the("merlin"), the("morgana"))).toThrow("只有刺客");
    expect(table()).toMatchObject({ phase: "assassin", winner: null });
  });

  it("is out of reach while the assassin is away", () => {
    const { the, draw, secret, rejoin, table } = wake();
    m.disconnectPlayer(the("assassin").playerId);
    expect(secret(the("assassin")).canDraw).toBe(false);
    expect(() => draw()).toThrow("不在线");
    rejoin(the("assassin"));
    expect(secret(the("assassin")).canDraw).toBe(true);
    expect(table().gun).toBeNull();
  });

  it("wins the match at once when it finds Merlin, and goes back in the drawer", () => {
    const { the, draw, shoot, table, nameOf, secret } = wake();
    draw();
    shoot(the("merlin"));
    expect(secret(the("assassin")).canDraw).toBe(false);
    for (const again of [draw, () => shoot(the("percival"))]) expect(again).toThrow();
    expect(table()).toMatchObject({
      phase: "result", winner: "evil", winnerDetails: { kind: "assassinHit", targetPlayerId: the("merlin").playerId },
    });
    expect(table().winnerReason).toContain(nameOf(the("merlin")));
  });

  it.each<RoleKey>(["percival", "servant"])("jams when it is fired too soon at a %s, and good wins", role => {
    const { the, draw, shoot, table, nameOf } = wake();
    draw();
    shoot(the(role));
    expect(table()).toMatchObject({
      phase: "result", winner: "good", winnerDetails: { kind: "assassinMiss", targetPlayerId: the(role).playerId },
    });
    const { winnerReason } = table();
    for (const word of ["炸膛", nameOf(the("assassin")), nameOf(the(role))]) expect(winnerReason).toContain(word);
  });

  it("follows the table's own clock, which only reminds", () => {
    const { draw, table } = wake(chalk(["quickDraw"], { seconds: 10 }));
    draw();
    // Drawing early is the gun's own two minutes, not the table's discussion clock.
    expect(table().timer).toMatchObject({ kind: "assassin", durationMs: 120_000, deadline: Date.now() + 120_000 });
    vi.advanceTimersByTime(HOUR);
    expect(table()).toMatchObject({ phase: "assassin", timer: null, winner: null });
  });

  describe("in the finale", () => {
    function finale() {
      const game = wake();
      for (let i = 0; i < 3; i++) { game.quest(); game.pause(); }
      return game;
    }

    it("is handed over without being drawn", () => {
      const { the, draw, table, secret } = finale();
      expect(table()).toMatchObject({ phase: "assassin", score: { success: 3 }, gun: { holder: the("assassin").playerId, early: false } });
      expect(secret(the("assassin"))).toMatchObject({ armed: true, canDraw: false, canAssassinate: true });
      expect(() => draw()).toThrow("枪已经在你手里");
    });

    it("misses the ordinary way, without jamming", () => {
      const { the, shoot, table, nameOf } = finale();
      const target = the("servant");
      shoot(target);
      expect(table()).toMatchObject({
        winner: "good", winnerReason: `刺客选择了 ${nameOf(target)}，梅林安全。`, winnerDetails: { kind: "assassinMiss", targetPlayerId: target.playerId },
      });
    });

    it("hits the ordinary way", () => {
      const { the, shoot, table, nameOf } = finale();
      shoot(the("merlin"));
      expect(table()).toMatchObject({ winner: "evil", winnerReason: `刺客命中 ${nameOf(the("merlin"))}，梅林阵亡。`, winnerDetails: { kind: "assassinHit" } });
    });
  });

  it.each([
    ["missionFailure", "三个任务失败，反方获胜。"],
    ["vetoLoss", "连续提案被否决，反方获胜。"],
  ])("cannot be drawn early once evil has already won by %s, and no shot changes that", (kind, winnerReason) => {
    const { the, draw, shoot, table, secret, quest, propose, vote, pause } = wake();
    const rounds = kind === "missionFailure" ? 3 : standard.attempts;
    for (let i = 0; i < rounds; i++) {
      if (i) pause();
      if (kind === "missionFailure") quest(the("assassin"));
      else { propose(); vote(false); }
    }
    expect(table().phase).toBe(kind === "missionFailure" ? "missionResult" : "proposalResult");
    expect(secret(the("assassin")).canDraw).toBe(false);
    expect(() => draw()).toThrow("胜负已定");
    expect(table().gun).toBeNull();

    pause();
    expect(table()).toMatchObject({ phase: "assassin", gun: { holder: the("assassin").playerId, early: false } });
    shoot(the("servant"));
    expect(table()).toMatchObject({ winner: "evil", winnerReason, winnerDetails: { kind } });
  });
});

describe("the room's win and loss tally", () => {
  function evilFinale() {
    const game = wake();
    for (let i = 0; i < 3; i++) { game.quest(game.the("assassin")); if (i < 2) game.pause(); }
    // No side-channel before the public faction reveal.
    expect(game.table().players.every(player => !player.record)).toBe(true);
    return game;
  }

  it("keeps an NPC's hat in the room and its nickname off the shared board", () => {
    const game = evilFinale();
    const bot = game.room().players.find(p => p.role === "servant")!;
    bot.isAI = true;
    game.pause();
    expect(bot.record).toEqual({ wins: 0, losses: 1 });
    const scores = game.room().pendingScores!;
    expect(scores).toHaveLength(game.seats.length - 1);
    expect(scores.some(p => p.name === bot.name)).toBe(false);
  });

  it.each(["merlin", "servant"] as const)("preserves the base win over recovery and counts a shot at %s only once", role => {
    const game = evilFinale();
    game.pause();
    const tally = (earn: number) => {
      for (const seat of game.table().players) {
        const evil = ["assassin", "morgana"].includes(game.roleOf(seat.id));
        expect(seat.record).toEqual(evil ? { wins: earn, losses: 0 } : { wins: 0, losses: 1 });
      }
    };
    tally(1);
    expect(game.room().pendingScores).toHaveLength(game.seats.length);
    game.table().players[0].record!.wins = 100;
    tally(1);
    const saved = save(game);
    reboot(saved);
    game.rejoin(...game.seats);
    tally(1);
    game.shoot(game.the(role));
    expect(() => game.shoot(game.the(role))).toThrow();
    const bonus = game.room().pendingScores ?? [];
    expect(bonus).toHaveLength(role === "merlin" ? 2 : 0);
    expect(bonus.every(entry => entry.wins === 1 && entry.losses === 0)).toBe(true);
    tally(role === "merlin" ? 2 : 1);
    expect(saved.players.every(p => p.record!.wins <= 1)).toBe(true);
    reboot(save(game));
    game.rejoin(...game.seats);
    tally(role === "merlin" ? 2 : 1);
  });

  it("carries personal scores across a new deal, but not to a replacement in the same chair", () => {
    const game = evilFinale();
    game.pause();
    game.shoot(game.the("merlin"));
    const old = game.table().players;
    game.restart();
    game.ready(...game.guests);
    game.start();
    game.sleep();
    for (let i = 0; i < 3; i++) { game.quest(); game.pause(); }
    expect(game.table().players.map(p => p.record)).toEqual(old.map(p => p.record));
    game.shoot(game.the("servant"));
    game.table().players.forEach((p, i) => {
      const won = game.secret(game.seats[i]).side === "good";
      expect(p.record).toEqual({ wins: old[i].record!.wins + Number(won), losses: old[i].record!.losses + Number(!won) });
    });
    game.restart();
    const last = game.guests.at(-1)!;
    const name = game.nameOf(last);
    const total = game.table().players.at(-1)!.record;
    m.leaveRoom(game.code, last.playerId, last.sessionToken);
    const other = m.createRoom("Different");
    expect(game.table().players.at(-1)?.record).toBeUndefined();
    m.leaveRoom(game.code, other.playerId, other.sessionToken);
    const next = m.createRoom(name);
    expect(next.playerId).not.toBe(last.playerId);
    expect(game.table().players.at(-1)?.record).toEqual(total);
    expect(game.table().players[0].record).toBeDefined();
    m.dissolveRoom(game.code, game.host.playerId, game.host.sessionToken);
    const host = m.createRoom(name);
    expect(m.getPublicState(host.roomCode).players[0].record).toBeUndefined();
  });

  it.each(["leave", "kick", "expire"])("restores only the nickname's score across %s and a reboot", reason => {
    const game = evilFinale();
    game.pause();
    game.shoot(game.the("merlin"));
    game.restart();
    const gone = game.guests[0];
    const name = game.nameOf(gone);
    const score = game.table().players.find(p => p.id === gone.playerId)!.record;
    expect(score).toBeDefined();
    if (reason === "kick") m.kickPlayer(game.code, game.host.playerId, game.host.sessionToken, gone.playerId);
    else if (reason === "expire") {
      m.disconnectPlayer(gone.playerId);
      vi.advanceTimersByTime(300_001);
    } else m.leaveRoom(game.code, gone.playerId, gone.sessionToken);
    expect(game.table()).not.toHaveProperty("awayRecords");
    expect(game.table().players.some(p => p.name === name)).toBe(false);
    reboot(save(game));
    game.rejoin(...game.seats.filter(p => p !== gone));
    const back = m.joinRoom(game.code, " " + name.toUpperCase() + " ");
    expect(back.playerId).not.toBe(gone.playerId);
    expect(back.sessionToken).not.toBe(gone.sessionToken);
    expect(() => game.rejoin(gone)).toThrow();
    expect(game.table().players.at(-1)).toMatchObject({ record: score, ready: false, isHost: false });
    expect(game.room().players.at(-1)?.role).toBeNull();
    expect(save(game).awayRecords).toBeUndefined();
    expect(() => m.joinRoom(game.code, name)).toThrow("同名");
    m.leaveRoom(game.code, back.playerId, back.sessionToken);
    m.joinRoom(game.code, name);
    expect(game.table().players.at(-1)?.record).toEqual(score);
  });

  it.each([false,true])("awards a decided game if the host skips the shot, after reveal=%s", revealed => {
    const game = evilFinale();
    if (revealed) game.pause();
    game.restart();
    game.restart();
    expect(game.table().players.filter(p => p.record?.wins === 1)).toHaveLength(2);
    expect(game.table().players.filter(p => p.record?.losses === 1)).toHaveLength(4);
  });

  it("keeps a winning early shot to one win and an abandoned deal to none", () => {
    const game = wake(chalk(["quickDraw"]));
    game.restart();
    expect(game.table().players.every(p => !p.record)).toBe(true);
    game.ready(...game.guests);
    game.start(); game.sleep(); game.draw(); game.shoot(game.the("merlin"));
    expect(game.table().players.filter(p => p.record?.wins === 1)).toHaveLength(2);
    expect(game.table().players.filter(p => p.record?.losses === 1)).toHaveLength(4);
  });
});

describe("an ordinary room without a private table", () => {
  it("has neither a night nor a revolver", () => {
    const plain = new RoomManager([], undefined, { revealDurationMs: 5 });
    try {
      const host = plain.createRoom("Seat0"), code = host.roomCode;
      const guests = [1, 2, 3, 4].map(i => plain.joinRoom(code, `Seat${i}`));
      for (const guest of guests) plain.setPlayerReady(code, guest.playerId, guest.sessionToken, true);
      plain.startRoom(code, host.playerId, host.sessionToken);
      expect(plain.getPublicState(code)).toMatchObject({ phase: "reveal", timer: { label: "身份揭晓", durationMs: 5 } });
      for (const part of ["night", "house", "gun"]) expect(plain.getPublicState(code)).not.toHaveProperty(part);
      expect(() => plain.nightAct(code, host.playerId, host.sessionToken, "peek")).toThrow();

      vi.advanceTimersByTime(5);
      expect(plain.getPublicState(code).phase).toBe("team");
      const assassin = [host, ...guests].find(seat => plain.getPrivateState(code, seat.playerId).role === "assassin")!;
      expect(() => plain.drawGun(code, assassin.playerId, assassin.sessionToken)).toThrow("这里没有左轮");
      // Nobody closed their eyes here, so everyone keeps what the card told them.
      expect(plain.getPrivateState(code, assassin.playerId).knowledgeInfo).toMatchObject({ kind: "evilCompanions" });
      expect(plain.getPrivateState(code, assassin.playerId)).not.toHaveProperty("canDraw");
    } finally { plain.close(); }
  });
});

describe("another round", () => {
  function finished(rules?: TableProfile) {
    const game = wake(rules);
    game.draw();
    game.shoot(game.the("percival"));
    expect(game.table().phase).toBe("result");
    return game;
  }
  const cleared = ({ table, room, seats, secret }: Game) => {
    expect(table()).toMatchObject({
      phase: "lobby", night: null, gun: null, winner: null, winnerReason: "", revealedRoles: [], history: [], rejectCount: 0, score: { success: 0, fail: 0 },
    });
    expect(table().winnerDetails).toBeUndefined();
    expect(room().players.map(player => [player.role, player.ready])).toEqual(seats.map(() => [null, false]));
    expect(room().kin).toBeUndefined();
    for (const seat of seats) expect(secret(seat)).toMatchObject({ role: null, night: null, armed: false, canDraw: false, knowledge: "" });
  };

  it("begins when the last guest puts down their glass, at the same table", () => {
    const rules = chalk(["kin", "quickDraw", "notes"], { seconds: 45 });
    const game = finished(rules), { guests, ready, table, seats, start } = game;
    // Everybody was ready for the match that just ended. That does not count again.
    expect(table().players.map(player => player.ready)).toEqual(seats.map(() => false));
    guests.forEach((guest, i) => {
      expect(table().phase).toBe("result");
      ready(guest);
      if (i < guests.length - 1) expect(table().players.find(player => player.id === guest.playerId)!.ready).toBe(true);
    });
    cleared(game);
    expect(table().tableRules).toEqual(rules);
    expect(table().players.map(player => player.id)).toEqual(seats.map(seat => seat.playerId));

    ready(...guests);
    start();
    expect(table()).toMatchObject({ phase: "reveal", house: rules.house, night: { step: "peek", done: [] } });
  });

  it("is not for the host alone to begin by being ready", () => {
    const { host, guests, ready, table, code } = finished();
    ready(host);
    expect(table().phase).toBe("result");
    ready(...guests.slice(1));
    expect(table().phase).toBe("result");
    // Changing one's mind counts too.
    m.setPlayerReady(code, guests[1].playerId, guests[1].sessionToken, false);
    ready(guests[0]);
    expect(table().phase).toBe("result");
    ready(guests[1]);
    expect(table().phase).toBe("lobby");
  });

  it("does not wait for a guest who already went home", () => {
    const game = finished(), { guests: [gone, ...rest], ready, table, code } = game;
    m.disconnectPlayer(gone.playerId);
    expect(() => m.setPlayerReady(code, gone.playerId, gone.sessionToken, true)).toThrow("不在线");
    ready(...rest);
    cleared(game);
    expect(table().players.find(player => player.id === gone.playerId)).toMatchObject({ connected: false });
  });

  it.each(["drops out", "leaves"])("begins when the only guest still reading %s", way => {
    const game = finished(), { guests: [last, ...rest], ready, table, code } = game;
    ready(...rest);
    expect(table().phase).toBe("result");
    if (way === "leaves") m.leaveRoom(code, last.playerId, last.sessionToken);
    else m.disconnectPlayer(last.playerId);
    cleared(game);
  });

  it("does not begin by itself when every guest is gone", () => {
    const { guests, host, ready, table } = finished();
    for (const guest of guests) m.disconnectPlayer(guest.playerId);
    ready(host);
    expect(table().phase).toBe("result");
  });

  it.each<[string, (game: Game) => void]>([
    ["during the night", () => {}],
    ["while the night waits for a friend", ({ guests: [guest] }) => { m.disconnectPlayer(guest.playerId); }],
    ["with the gun on the table", ({ sleep, draw }) => { sleep(); draw(); }],
  ])("can be called by the host %s, and nothing of the old match lingers", (_, play) => {
    const game = deal(), { table, restart } = game;
    play(game);
    restart();
    cleared(game);
    const { phaseId } = table();
    vi.advanceTimersByTime(60_000);
    expect(table()).toMatchObject({ phase: "lobby", phaseId, night: null, timer: null });
  });

  it("wipes a stray gun and old friendships even from the lobby", () => {
    const game = sit(), { room, host, guests, restart } = game;
    room().gun = { holder: host.playerId, early: true };
    room().kin = { [host.playerId]: [guests[0].playerId] };
    restart();
    cleared(game);
  });
});

describe("a server restart", () => {
  it("can save the table at any moment of the night", () => {
    const game = deal(), { seats, act, secret, table, rejoin, guests: [guest] } = game;
    const moments: string[] = [];
    const check = () => {
      const { night, timer, phase } = save(game), { step, paused, looking } = table().night!;
      expect({ step: night!.plan[night!.index], paused: night!.frozen, looking: night!.lowerIn !== null }).toEqual({ step, paused, looking });
      expect(night!.kin).toEqual(game.room().kin);
      expect([phase, timer === null]).toEqual(["reveal", paused || step !== "dawn"]);
      moments.push(`${step}${looking ? "!" : ""}${paused ? "?" : ""}`);
    };
    const checkBoth = () => { check(); m.disconnectPlayer(guest.playerId); check(); rejoin(guest); };
    for (let i = 0; i < 12 && table().night; i++) {
      checkBoth();
      const { step } = table().night!;
      if (step === "peek" || step === "bow") { seats.forEach(seat => act(seat, step)); continue; }
      if (step === "dawn") vi.advanceTimersByTime(DAWN_MS);
      else {
        const called = seats.filter(seat => secret(seat).night!.called);
        called.forEach(seat => act(seat, "rise"));
        checkBoth();
        called.forEach(seat => act(seat, "lower"));
      }
    }
    expect(moments.join(" ")).toBe("peek peek? bow bow? evil evil? evil! evil!? gun gun? gun! gun!? merlin merlin? merlin! merlin!? " +
      "percival percival? percival! percival!? kin kin? kin! kin!? dawn dawn?");
  });

  // Regression: restoreRooms used to skip NightEngine.fromSave, so the night was gone after a restart.
  // Both paused and active calls resume without installing a timeout.
  it.each(["running", "paused"])("brings back a %s night, parked until every seat is taken again", state => {
    const game = deal(), { seats, guests, act, table, rejoin, sleep, room, playing, secret } = game;
    for (const action of ["peek", "bow"] as const) seats.forEach(seat => act(seat, action));
    vi.advanceTimersByTime(4_000);
    if (state === "paused") m.disconnectPlayer(guests[1].playerId);
    const friends = structuredClone(room().kin);

    reboot(save(game));
    expect(table().night).toMatchObject({ step: "evil", paused: true });
    for (const seat of seats) {
      vi.advanceTimersByTime(30_000);
      expect(table()).toMatchObject({ phase: "reveal", night: { step: "evil", paused: true, looking: false } });
      rejoin(seat);
    }
    expect(table().recovery).toBeUndefined();
    expect(table()).toMatchObject({ night: { step: "evil", paused: false }, timer: null });

    const met: Record<string, string[]> = {};
    const steps = sleep(step => { if (step === "kin") for (const seat of playing("servant")) met[seat.playerId] = secret(seat).night!.lit; });
    expect(steps).toEqual(["evil", "gun", "merlin", "percival", "kin", "dawn"]);
    expect(met).toEqual(friends);
    expect(table().phase).toBe("team");
  });

  it("finds the revolver where it was", () => {
    const game = wake(), { seats, the, draw, shoot, table, secret, rejoin } = game;
    draw();
    const gun = { holder: the("assassin").playerId, early: true };
    reboot(save(game));
    rejoin(...seats);
    expect(table()).toMatchObject({ phase: "assassin", gun });
    expect(secret(the("assassin"))).toMatchObject({ armed: true, canDraw: false, canAssassinate: true });
    shoot(the("percival"));
    expect(table()).toMatchObject({ winner: "good", winnerDetails: { kind: "assassinMiss" }, winnerReason: expect.stringContaining("炸膛") });
  });

  it("still knows the board and everyone's notes", () => {
    const game = wake(chalk(["kin", "notes"])), { seats, playing, secret, table, nameOf, rejoin } = game;
    const notes = seats.map(seat => secret(seat).knowledge);
    reboot(save(game));
    rejoin(...seats);
    expect(table()).toMatchObject({ phase: "team", house: ["kin", "notes"] });
    expect(seats.map(seat => secret(seat).knowledge)).toEqual(notes);
    const [ann, ben] = playing("servant");
    expect(secret(ann).knowledge).toContain(nameOf(ben));
  });

  it("opens a table saved before there were house rules, without adding any", () => {
    const game = sit(), { seats, guests, ready, start, sleep, draw, table, rejoin, room } = game;
    const { house: _house, gun: _gun, night: _night, kin: _kin, tableRules, ...rest } = snapshotRoom(room(), null);
    const { house: _rules, ...oldRules } = tableRules!;
    reboot(parseRoomSnapshot({ ...rest, tableRules: oldRules, profiles: {} }));
    rejoin(...seats);
    ready(...guests);
    start();
    expect(table().house).toEqual([]);
    expect(sleep()).toEqual(["peek", "bow", "evil", "gun", "merlin", "percival", "dawn"]);
    expect(() => draw()).toThrow("随时掏枪");
  });
});

describe("anonymous mission cards", () => {
  it("shuffles the tally exactly once, independent of submission order and the quest threshold", () => {
    const game = wake(chalk(["secretBallot"], { sizes: [3, 3, 4, 3, 4], fails: [2, 1, 1, 1, 1] }));
    const saboteur = game.the("assassin");
    const crew = game.propose(saboteur);
    game.vote(true);
    const pending = save(game);
    const play = (order: Seat[], draw: number) => {
      m.close();
      const random = vi.fn(() => draw);
      m = new RoomManager([], changed, {}, { privateTable: true }, random);
      m.restoreRooms([pending], Date.now());
      game.rejoin(...game.seats);
      for (const seat of order) {
        expect(game.table().history.some(entry => entry.cards)).toBe(false);
        m.submitMission(game.code, seat.playerId, seat.sessionToken, seat === saboteur);
      }
      expect(game.table().history[0]).not.toHaveProperty("voteDetails");
      expect(game.table().history[1]).toMatchObject({ type: "mission", fails: 1, result: "success" });
      const cards = game.table().history[1].cards;
      for (const seat of game.seats) {
        m.disconnectPlayer(seat.playerId);
        game.rejoin(seat);
        expect(game.table().history[1].cards).toEqual(cards);
      }
      expect(random).toHaveBeenCalledTimes(crew.length - 1);
      return cards;
    };
    expect(play(crew, 0)).toEqual(["success", "success", "fail"]);
    expect(play([...crew].reverse(), 0)).toEqual(["success", "success", "fail"]);
    expect(play(crew, .99)).toEqual(["fail", "success", "success"]);
  });

  it("persists the draw, accepts pre-card saves and rejects inconsistent card counts", () => {
    const game = wake();
    game.quest(game.the("assassin"));
    const saved = save(game);
    const cards = saved.history[1].cards!;
    expect([...cards].sort()).toEqual(["fail", "success"]);
    reboot(saved);
    game.rejoin(...game.seats);
    expect(game.table().history[1].cards).toEqual(cards);
    expect(game.table().timer?.durationMs).toBe(5);
    game.pause();
    expect(game.table().phase).toBe("team");
    expect(game.table().history[1].cards).toEqual(cards);
    saved.history[1].cards = ["fail"];
    expect(() => parseRoomSnapshot(saved)).toThrow();
    saved.history[1].cards = ["success", "success"];
    expect(() => parseRoomSnapshot(saved)).toThrow();
    delete saved.history[1].cards;
    expect(parseRoomSnapshot(saved).history[1].cards).toBeUndefined();
  });

  it.each([2, 5, 10])("allows a full reveal and a pause for a team of %i", size => {
    m.close();
    m = new RoomManager([], changed, {}, { privateTable: true }, seeded(6));
    const game = wake({ ...profile(10), kind: "custom", sizes: [size, 3, 4, 5, 5] });
    game.quest();
    const duration = game.table().timer!.durationMs;
    expect(duration).toBe(missionResultDuration(size));
    expect(duration).toBeGreaterThanOrEqual(8_000);
    expect(duration - revealedAt(size)).toBeGreaterThanOrEqual(2_000);
    expect(game.table().history.at(-1)?.cards).toEqual(Array(size).fill("success"));
    vi.advanceTimersByTime(duration - 1);
    expect(game.table().phase).toBe("missionResult");
    vi.advanceTimersByTime(1);
    expect(game.table().phase).toBe("team");
  });
});

describe("the secret ballot and a growing table", () => {
  it.each([[["kin", "secretBallot"], false], [["kin"], true]] as const)("house %j publishes vote counts, and the roll call only when open (%s)", (house, open) => {
    const game = wake(chalk([...house]));
    const { seats, propose, quest, pause } = game;
    const crew = propose(), [first] = seats;
    seats.forEach(seat => m.submitVote(game.code, seat.playerId, seat.sessionToken, seat !== first));
    expect(game.table().phase).toBe("mission");
    crew.forEach(seat => m.submitMission(game.code, seat.playerId, seat.sessionToken, false));
    pause();
    const vote = game.table().history.find(entry => entry.type === "vote")!;
    expect(vote).toMatchObject({ approvals: 5, rejections: 1 });
    if (open) expect(vote.voteDetails).toHaveLength(6);
    else expect(vote).not.toHaveProperty("voteDetails");
    quest();
  });

  it("keeps the host's house rules when a seat is added or the lobby target changes", () => {
    const { code, host, table, room } = sit(chalk(["notes"]));
    expect(table()).toMatchObject({ targetPlayerCount: 6, house: ["notes"] });
    m.setTargetPlayerCount(code, host.playerId, host.sessionToken, 7);
    expect(table()).toMatchObject({ targetPlayerCount: 7, house: ["notes"], tableRules: { n: 7, house: ["notes"] } });
    // With six seated and a target of six, the seventh guest grows the table to seven.
    m.setTargetPlayerCount(code, host.playerId, host.sessionToken, 6);
    expect(table()).toMatchObject({ targetPlayerCount: 6, house: ["notes"] });
    m.joinRoom(code, "Late");
    expect(table()).toMatchObject({ targetPlayerCount: 7, house: ["notes"], tableRules: { n: 7, house: ["notes"] } });
    expect(room().players).toHaveLength(7);
    // The house rules are the settled ones carried over, not stale ticks the new role list cannot carry.
    expect(table().tableRules?.house).toEqual(["notes"]);
  });
});
