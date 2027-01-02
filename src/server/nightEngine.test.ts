import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { PrivateNight, RoleKey } from "../shared/game";
import type { HouseRuleId } from "../shared/houseRules";
import { DAWN_MS, calledStep, type NightStep } from "../shared/night";
import { avatarForSeat } from "../shared/tavern";
import { NightEngine, privateNight, publicNight, type SavedNight } from "./nightEngine";
import type { RoomInternal } from "./roomTypes";

const HOUR = 3_600_000;
// The public view is searched for these ids, so none of them may be part of a step name.
const CAST: Record<string, RoleKey> = {
  id_mer: "merlin", id_per: "percival", id_ann: "servant", id_ben: "servant", id_cat: "servant",
  id_ass: "assassin", id_mog: "morgana", id_mdr: "mordred", id_obe: "oberon",
};
const IDS = Object.keys(CAST);
const NOBODY: PrivateNight = { called: false, raised: false, lit: [], flame: null };
/** What each role sees on a night where all villagers know each other. */
const SIGHTS: Record<string, Pick<PrivateNight, "flame" | "lit">> = {
  id_mer: { flame: "red", lit: ["id_ass", "id_mog", "id_obe"] },
  id_per: { flame: "blue", lit: ["id_mer", "id_mog"] },
  id_ann: { flame: "gold", lit: ["id_ben", "id_cat"] },
  id_ben: { flame: "gold", lit: ["id_ann", "id_cat"] },
  id_cat: { flame: "gold", lit: ["id_ann", "id_ben"] },
  id_ass: { flame: "red", lit: ["id_mog", "id_mdr"] },
  id_mog: { flame: "red", lit: ["id_ass", "id_mdr"] },
  id_mdr: { flame: "red", lit: ["id_ass", "id_mog"] },
};

type Hook = (room: RoomInternal) => void;
let finish: Mock<Hook>, engine: NightEngine;
beforeEach(() => {
  vi.useFakeTimers();
  finish = vi.fn<Hook>();
  engine = new NightEngine({ finish });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

/** An ordinary match that has just been dealt. The night only looks at the seats and the board. */
function table(house: HouseRuleId[] = ["kinAll"], cast = CAST): RoomInternal {
  const players = Object.entries(cast).map(([id, role], position) => ({
    id, role, position, name: id, sessionToken: `s_${id}`, avatar: avatarForSeat(position), isHost: position === 0,
    isAI: false, connected: true, ready: true, servantVariant: null,
  }));
  return {
    phaseId: "phase_night", revision: 0, code: "ABCDE", hostId: players[0].id, targetPlayerCount: players.length,
    phase: "reveal", house, players, leaderIndex: 0, questIndex: 0, rejectCount: 0, score: { success: 0, fail: 0 },
    proposal: [], votes: new Map(), missionVotes: new Map(), history: [], winner: null, winnerReason: "", localUrls: [],
    timer: null, speechOrder: [], speechIndex: 0, speechNextLeaderIndex: null, idleSince: null, completedAt: null,
  };
}
function begin(house?: HouseRuleId[], cast?: Record<string, RoleKey>): RoomInternal {
  const room = table(house, cast);
  engine.begin(room, () => 0);
  return room;
}

const stepOf = (room: RoomInternal) => publicNight(room)?.step;
const view = (room: RoomInternal, id: string) => privateNight(room, id);
const views = (room: RoomInternal) => Object.fromEntries(room.players.map(player => [player.id, view(room, player.id)]));
const everyone = (room: RoomInternal, action: "peek" | "bow" | "rise") => room.players.map(player => engine.act(room, player.id, action));
const runOut = (room: RoomInternal) => vi.advanceTimersByTime(room.timer!.deadline - Date.now());
const seat = (room: RoomInternal, id: string, connected: boolean) => { room.players.find(player => player.id === id)!.connected = connected; };
function skipTo(room: RoomInternal, step: NightStep): RoomInternal {
  for (let i = 0; i < 20 && stepOf(room) !== step; i++) {
    const night = publicNight(room)!;
    if (night.step === "peek" || night.step === "bow") everyone(room, night.step);
    else if (night.step === "dawn") runOut(room);
    else for (const id of IDS) {
      const mine = view(room, id);
      if (mine?.raised) engine.act(room, id, "lower");
      else if (!night.looking && mine?.called && !mine.waiting) engine.act(room, id, "rise");
    }
  }
  expect(stepOf(room)).toBe(step);
  return room;
}

describe("looking at the card, then bowing", () => {
  it("starts quietly, with time for slow readers", () => {
    const room = begin();
    expect(publicNight(room)).toEqual({ step: "peek", done: [], paused: false, raised: 0, looking: false, restless: 0 });
    expect(room.timer).toBeNull();
    expect(Object.values(views(room))).toEqual(IDS.map(() => null));
  });

  it("waits for every card and then for every head, showing who is done", () => {
    const room = begin();
    for (const [action, next] of [["peek", "bow"], ["bow", "evil"]] as const) {
      expect(stepOf(room)).toBe(action);
      IDS.slice(0, -1).forEach((id, i) => {
        expect(engine.act(room, id, action)).toEqual({ accepted: true, changed: true });
        expect(publicNight(room)).toMatchObject({ step: action, done: IDS.slice(0, i + 1) });
      });
      expect(Object.values(views(room))).toEqual(IDS.map(() => null));
      expect(engine.act(room, IDS.at(-1)!, action)).toEqual({ accepted: true, changed: true });
      expect(publicNight(room)).toMatchObject({ step: next, done: [] });
    }
  });

  it("counts a second look at the same card once", () => {
    const room = begin();
    engine.act(room, "id_ann", "peek");
    expect(engine.act(room, "id_ann", "peek")).toEqual({ accepted: true, changed: false });
    expect(publicNight(room)!.done).toEqual(["id_ann"]);
  });

  it("refuses an action that belongs to another step, and anyone who is not at the table", () => {
    const refused = { accepted: false, changed: false };
    const wrong = { peek: ["bow", "rise", "lower"], bow: ["peek", "rise", "lower"], evil: ["peek", "bow"], dawn: ["peek", "bow", "rise", "lower"] } as const;
    const room = begin();
    for (const step of ["peek", "bow", "evil", "dawn"] as const) {
      skipTo(room, step);
      const before = publicNight(room);
      for (const action of wrong[step]) expect(engine.act(room, "id_ass", action), `${action} during ${step}`).toEqual(refused);
      expect(engine.act(room, "id_stranger", "rise")).toEqual(refused);
      expect(publicNight(room)).toEqual(before);
    }
  });

  it.each(["peek", "bow"] as const)("never answers %s on behalf of a slow player", step => {
    const room = skipTo(begin(), step);
    for (const id of IDS.slice(1)) engine.act(room, id, step);
    vi.advanceTimersByTime(HOUR);
    expect(publicNight(room)).toMatchObject({ step, done: IDS.slice(1) });
    expect(room.timer).toBeNull();
    engine.act(room, IDS[0], step);
    expect(stepOf(room)).not.toBe(step);
  });
});

describe("answering the raven", () => {
  it("lights no candle until every conspirator has raised their head", () => {
    const room = skipTo(begin(), "evil");
    const conspirators = ["id_ass", "id_mog", "id_mdr"];
    const dark = () => Object.values(views(room)).every(night => !night!.lit.length && night!.flame === null);
    for (const id of IDS) expect(view(room, id)).toEqual({ ...NOBODY, called: conspirators.includes(id) });

    for (const [i, id] of ["id_ass", "id_mog"].entries()) {
      expect(engine.act(room, id, "rise")).toEqual({ accepted: true, changed: true });
      expect(publicNight(room)).toMatchObject({ raised: i + 1, looking: false });
      expect(dark()).toBe(true);
    }
    expect(engine.act(room, "id_mdr", "rise")).toEqual({ accepted: true, changed: true });
    expect(publicNight(room)).toMatchObject({ step: "evil", raised: 3, looking: true });
    for (const id of IDS) {
      expect(view(room, id)).toEqual(conspirators.includes(id) ? { called: true, raised: true, ...SIGHTS[id] } : NOBODY);
    }
  });

  it.each<[NightStep, string[]]>([
    ["merlin", ["id_mer"]],
    ["percival", ["id_per"]],
    ["kin", ["id_ann", "id_ben", "id_cat"]],
  ])("%s: each caller sees their own candles, everyone else sees none", (step, called) => {
    const room = skipTo(begin(), step);
    for (const id of called) {
      expect(view(room, id)).toEqual({ ...NOBODY, called: true });
      engine.act(room, id, "rise");
    }
    for (const id of IDS) expect(view(room, id)).toEqual(called.includes(id) ? { called: true, raised: true, ...SIGHTS[id] } : NOBODY);
  });

  it("only the assassin reaches for the gun", () => {
    const room = skipTo(begin(), "gun");
    expect(room.timer).toBeNull();
    expect(IDS.filter(id => view(room, id)!.called)).toEqual(["id_ass"]);
    engine.act(room, "id_ass", "rise");
    expect(publicNight(room)).toMatchObject({ raised: 1, looking: true });
  });

  it("never tells the table who was called or who looked up", () => {
    const room = begin();
    everyone(room, "peek");
    everyone(room, "bow");
    const told: string[] = [];
    for (let call = 0; call < 5; call++) {
      expect(calledStep(stepOf(room)!)).toBe(true);
      told.push(JSON.stringify(publicNight(room)));
      for (const id of IDS.filter(id => view(room, id)!.called)) {
        engine.act(room, id, "rise");
        told.push(JSON.stringify(publicNight(room)), JSON.stringify(view(room, "id_obe")));
      }
      expect(publicNight(room)).toMatchObject({ looking: true, done: [] });
      for (const id of IDS.filter(id => view(room, id)?.raised)) engine.act(room, id, "lower");
    }
    expect(stepOf(room)).toBe("dawn");
    expect(told.length).toBeGreaterThan(15);
    for (const id of IDS) expect(told.join()).not.toContain(id);
  });

  it("keeps a look open until that player confirms", () => {
    const room = skipTo(begin(), "merlin");
    engine.act(room, "id_mer", "rise");
    expect(room.timer).toBeNull();
    vi.advanceTimersByTime(HOUR);
    engine.act(room, "id_ann", "lower");
    expect(view(room, "id_mer")).toMatchObject({ raised: true, ...SIGHTS.id_mer });
    expect(publicNight(room)).toMatchObject({ step: "merlin", raised: 1, looking: true });
    engine.act(room, "id_mer", "lower");
    expect(publicNight(room)).toMatchObject({ step: "percival", raised: 0, looking: false });
  });

  it("moves on at once when the one who was looking lowers their head", () => {
    const room = skipTo(begin(), "merlin");
    engine.act(room, "id_mer", "rise");
    vi.advanceTimersByTime(1_000);
    expect(engine.act(room, "id_mer", "lower")).toEqual({ accepted: true, changed: true });
    expect(publicNight(room)).toMatchObject({ step: "percival", raised: 0, looking: false });
    expect(view(room, "id_mer")).toEqual(NOBODY);
    vi.advanceTimersByTime(HOUR);
    expect(publicNight(room)).toMatchObject({ step: "percival", looking: false });
  });

  it("waits again for a head that went back down before the look began", () => {
    const room = skipTo(begin(), "evil");
    engine.act(room, "id_ass", "rise");
    expect(engine.act(room, "id_ass", "lower")).toEqual({ accepted: true, changed: true });
    expect(publicNight(room)).toMatchObject({ raised: 0, looking: false });
    engine.act(room, "id_mog", "rise");
    engine.act(room, "id_mdr", "rise");
    expect(publicNight(room)).toMatchObject({ raised: 2, looking: false });
    engine.act(room, "id_ass", "rise");
    expect(publicNight(room)).toMatchObject({ raised: 3, looking: true });
  });

  it("ignores lowering a head that is already down", () => {
    const room = skipTo(begin(), "merlin");
    const before = publicNight(room);
    for (const id of ["id_mer", "id_ann"]) expect(engine.act(room, id, "lower")).toEqual({ accepted: true, changed: false });
    expect(publicNight(room)).toEqual(before);
  });

  it("takes each raised head once, before and during the look", () => {
    const room = skipTo(begin(), "evil");
    const raiseAgain = () => {
      const before = publicNight(room);
      expect(engine.act(room, "id_ass", "rise")).toEqual({ accepted: false, changed: false });
      expect(publicNight(room)).toEqual(before);
    };
    engine.act(room, "id_ass", "rise");
    raiseAgain();
    for (const id of ["id_mog", "id_mdr"]) engine.act(room, id, "rise");
    expect(publicNight(room)!.looking).toBe(true);
    raiseAgain();
  });
});

describe("raising a head out of turn", () => {
  it("goes unnoticed until dawn, which tells how many but never who", () => {
    const room = skipTo(begin(), "merlin");
    const quietly = (id: string, outcome: object) => {
      const before = [publicNight(room), views(room), room.timer?.deadline];
      expect(engine.act(room, id, "rise")).toEqual(outcome);
      expect([publicNight(room), views(room), room.timer?.deadline]).toEqual(before);
    };
    quietly("id_ann", { accepted: true, changed: false });
    quietly("id_ann", { accepted: false, changed: false });
    quietly("id_ass", { accepted: true, changed: false });
    skipTo(room, "percival");
    quietly("id_obe", { accepted: true, changed: false });
    // The same person again on another call is still one restless sleeper.
    quietly("id_ann", { accepted: false, changed: false });
    skipTo(room, "kin");
    expect(publicNight(room)!.restless).toBe(0);

    skipTo(room, "dawn");
    expect(publicNight(room)).toEqual({ step: "dawn", done: [], paused: false, raised: 0, looking: false, restless: 3 });
    expect(Object.values(views(room))).toEqual(IDS.map(() => null));
  });

  it("reports a calm night as calm", () => {
    expect(publicNight(skipTo(begin(), "dawn"))).toMatchObject({ restless: 0 });
  });
});

describe("manual turns and permanent departures", () => {
  it("never raises a missing response, and sends waiting only to the person who answered", () => {
    const room = skipTo(begin(), "evil");
    engine.act(room, "id_ass", "rise");
    vi.advanceTimersByTime(HOUR);
    expect(publicNight(room)).toMatchObject({ step: "evil", raised: 1, looking: false });
    expect(view(room, "id_ass")).toEqual({ ...NOBODY, called: true, waiting: true });
    expect(view(room, "id_mog")).toEqual({ ...NOBODY, called: true });
    expect(view(room, "id_per")).toEqual(NOBODY);
  });

  it("keeps the last player's look open, even when the others confirm or leave", () => {
    const room = skipTo(begin(), "evil");
    for (const id of ["id_ass", "id_mog", "id_mdr"]) engine.act(room, id, "rise");
    engine.act(room, "id_ass", "lower");
    engine.leave(room, "id_mdr");
    vi.advanceTimersByTime(HOUR);
    expect(publicNight(room)).toMatchObject({ step: "evil", raised: 1, looking: true });
    expect(view(room, "id_ass")).toEqual({ ...NOBODY, called: true });
    expect(view(room, "id_mog")).toMatchObject(SIGHTS.id_mog);
    engine.act(room, "id_mog", "lower");
    expect(stepOf(room)).toBe("gun");
  });

  it("skips empty calls, including later ones, but retains the last present participant", () => {
    const room = skipTo(begin(), "evil");
    for (const id of ["id_ass", "id_mog", "id_mer"]) engine.leave(room, id);
    expect(publicNight(room)).toMatchObject({ step: "evil", looking: false });
    engine.act(room, "id_mdr", "rise");
    expect(view(room, "id_mdr")?.raised).toBe(true);
    engine.leave(room, "id_mdr");
    expect(stepOf(room)).toBe("percival");
    engine.leave(room, "id_per");
    expect(stepOf(room)).toBe("kin");
  });

  it("cannot skip a disconnected player when someone else leaves permanently", () => {
    const room = begin();
    for (const id of IDS.slice(2)) engine.act(room, id, "peek");
    seat(room, "id_mer", false);
    engine.pause(room);
    engine.leave(room, "id_per");
    expect(publicNight(room)).toMatchObject({ step: "peek", paused: true });
    seat(room, "id_mer", true);
    engine.resume(room);
    expect(publicNight(room)).toMatchObject({ step: "peek", paused: false });
    engine.act(room, "id_mer", "peek");
    expect(stepOf(room)).toBe("bow");
  });

  it("hands over exactly once at dawn even when paused and resumed", () => {
    const room = skipTo(begin(), "dawn");
    vi.advanceTimersByTime(DAWN_MS - 1);
    seat(room, "id_per", false);
    engine.pause(room);
    vi.advanceTimersByTime(HOUR);
    expect(finish).not.toHaveBeenCalled();
    seat(room, "id_per", true);
    engine.resume(room);
    vi.advanceTimersByTime(1);
    expect(finish).toHaveBeenCalledWith(room);
    expect([room.night, room.timer, publicNight(room), view(room, "id_mer")]).toEqual([undefined, null, null, null]);
    vi.advanceTimersByTime(HOUR);
    expect(finish).toHaveBeenCalledTimes(1);
  });
});

describe("an empty chair", () => {
  it("resumes the same call after everyone is back", () => {
    const room = skipTo(begin(), "evil");
    engine.act(room, "id_ass", "rise");
    vi.advanceTimersByTime(4_000);
    seat(room, "id_cat", false);
    engine.pause(room);
    expect(publicNight(room)).toMatchObject({ step: "evil", paused: true, raised: 1, looking: false });
    expect(room.timer).toBeNull();

    vi.advanceTimersByTime(HOUR);
    expect(stepOf(room)).toBe("evil");
    for (const id of ["id_mog", "id_ann"]) expect(engine.act(room, id, "rise")).toEqual({ accepted: false, changed: false });

    seat(room, "id_cat", true);
    engine.resume(room);
    expect(publicNight(room)).toMatchObject({ step: "evil", paused: false, raised: 1 });
    vi.advanceTimersByTime(HOUR);
    expect(publicNight(room)!.looking).toBe(false);
    for (const id of ["id_mog","id_mdr"]) engine.act(room, id, "rise");
    expect(publicNight(room)).toMatchObject({ raised: 3, looking: true });
  });

  it("covers the candles while paused and gives back the rest of the look", () => {
    const room = skipTo(begin(), "merlin");
    engine.act(room, "id_mer", "rise");
    vi.advanceTimersByTime(2_000);
    seat(room, "id_ann", false);
    engine.pause(room);
    expect(view(room, "id_mer")).toEqual({ ...NOBODY, called: true });
    vi.advanceTimersByTime(HOUR);

    seat(room, "id_ann", true);
    engine.resume(room);
    expect(view(room, "id_mer")).toEqual({ called: true, raised: true, ...SIGHTS.id_mer });
    vi.advanceTimersByTime(HOUR);
    expect(stepOf(room)).toBe("merlin");
    engine.act(room, "id_mer", "lower");
    expect(stepOf(room)).toBe("percival");
  });

  it("waits for the last of several, and remembers who had already bowed", () => {
    const room = skipTo(begin(), "bow");
    engine.act(room, "id_mer", "bow");
    for (const id of ["id_ann", "id_ben"]) { seat(room, id, false); engine.pause(room); }
    seat(room, "id_ann", true);
    engine.resume(room);
    expect(publicNight(room)).toMatchObject({ step: "bow", paused: true, done: ["id_mer"] });
    seat(room, "id_ben", true);
    engine.resume(room);
    expect(publicNight(room)).toMatchObject({ step: "bow", paused: false, done: ["id_mer"] });
  });

  it("leaves a full table's clock alone", () => {
    const room = skipTo(begin(), "dawn");
    const { deadline } = room.timer!;
    vi.advanceTimersByTime(1_000);
    for (const call of ["pause", "resume"] as const) {
      engine[call](room);
      expect(publicNight(room)!.paused, call).toBe(false);
      expect(room.timer?.deadline, call).toBe(deadline);
    }
  });
});

describe("a saved night", () => {
  const rise = (room: RoomInternal, ...ids: string[]) => ids.forEach(id => engine.act(room, id, "rise"));
  const moments: [string, NightStep, number, (room: RoomInternal) => void][] = [
    ["during dawn", "dawn", DAWN_MS - 1_000, () => { vi.advanceTimersByTime(1_000); }],
    ["while heads are bowing", "bow", 0, room => { engine.act(room, "id_mer", "bow"); vi.advanceTimersByTime(3_000); }],
    ["during a call", "evil", 0, room => { rise(room, "id_ass"); vi.advanceTimersByTime(3_000); }],
    ["during the look", "merlin", 0, room => { rise(room, "id_mer", "id_ann"); vi.advanceTimersByTime(3_000); }],
    ["while waiting for a friend", "merlin", 0, room => {
      rise(room, "id_mer", "id_ann");
      vi.advanceTimersByTime(3_000);
      seat(room, "id_cat", false);
      engine.pause(room);
      vi.advanceTimersByTime(HOUR);
    }],
  ];

  it.each(moments)("continues %s once every seat is taken again", (_, step, remaining, play) => {
    const before = skipTo(begin(), step);
    play(before);
    const saved: SavedNight = JSON.parse(JSON.stringify(engine.toSave(before)));
    expect(saved).toMatchObject({ remaining, frozen: publicNight(before)!.paused });
    // For comparison, let the original go on as soon as its table is full.
    seat(before, "id_cat", true);
    engine.resume(before);
    const expected = { table: publicNight(before), seats: views(before) };
    engine.cancel(before);

    vi.advanceTimersByTime(HOUR);
    const room = table();
    for (const id of IDS) seat(room, id, false);
    engine = new NightEngine({ finish });
    engine.fromSave(saved, room);
    engine.resume(room);
    for (const id of IDS) {
      expect(publicNight(room)).toMatchObject({ step, paused: true });
      expect(room.timer).toBeNull();
      vi.advanceTimersByTime(HOUR);
      seat(room, id, true);
      engine.resume(room);
    }
    expect({ table: publicNight(room), seats: views(room) }).toEqual(expected);
    expect(room.timer ? room.timer.deadline - Date.now() : 0).toBe(remaining);

    skipTo(room, "dawn");
    expect(publicNight(room)!.restless).toBe(saved.restless.length);
    runOut(room);
    expect(finish.mock.calls).toEqual([[room]]);
  });

  it("restores old timed looks without reinstating their deadline", () => {
    const before = skipTo(begin(), "merlin");
    engine.act(before, "id_mer", "rise");
    const room = table();
    engine.fromSave({ ...engine.toSave(before)!, lowerIn: 500, remaining: 500 }, room);
    engine.resume(room);
    vi.advanceTimersByTime(HOUR);
    expect(view(room, "id_mer")).toMatchObject({ raised: true, ...SIGHTS.id_mer });
    expect(room.timer).toBeNull();
    engine.act(room, "id_mer", "lower");
    expect(stepOf(room)).toBe("percival");
  });

  it("is a copy that the running night cannot change", () => {
    const room = skipTo(begin(), "bow");
    const saved = engine.toSave(room)!, copy = structuredClone(saved);
    everyone(room, "bow");
    engine.act(room, "id_ann", "rise");
    expect(saved).toEqual(copy);
  });

  it("does not exist by day", () => {
    expect(engine.toSave(table())).toBeNull();
  });
});

describe("a quick night", () => {
  it("wakes everyone together, each to their own candles", () => {
    const room = begin(["kinAll", "quickNight"]);
    everyone(room, "peek");
    everyone(room, "bow");
    expect(stepOf(room)).toBe("together");
    for (const id of IDS) expect(view(room, id)).toEqual({ ...NOBODY, called: true });
    expect(everyone(room, "rise")).toEqual(IDS.map(() => ({ accepted: true, changed: true })));
    expect(publicNight(room)).toMatchObject({ raised: IDS.length, looking: true });
    // Oberon looks up as well, into the dark.
    for (const id of IDS) expect(view(room, id)).toEqual({ called: true, raised: true, ...SIGHTS[id] ?? { lit: [], flame: null } });
    vi.advanceTimersByTime(HOUR);
    expect(stepOf(room)).toBe("together");
    for (const id of IDS) engine.act(room, id, "lower");
    expect(stepOf(room)).toBe("dawn");
    vi.advanceTimersByTime(DAWN_MS);
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it("shows a villager nothing when the villagers do not know each other", () => {
    const room = skipTo(begin(["quickNight"]), "together");
    everyone(room, "rise");
    expect(view(room, "id_ann")).toEqual({ called: true, raised: true, lit: [], flame: null });
    expect(view(room, "id_mer")).toMatchObject(SIGHTS.id_mer);
  });
});

describe("the room around the night", () => {
  it("keeps the friends drawn for the rest of the match", () => {
    expect(begin().kin).toEqual({ id_ann: SIGHTS.id_ann.lit, id_ben: SIGHTS.id_ben.lit, id_cat: SIGHTS.id_cat.lit });
    expect(begin(["kin"]).kin).toEqual({ id_ann: ["id_ben"], id_ben: ["id_ann"], id_cat: ["id_ann"] });
    expect(begin([]).kin).toEqual({});
  });

  it("can be called off without a late echo", () => {
    const room = skipTo(begin(), "percival");
    engine.cancel(room);
    expect([room.night, room.timer, publicNight(room)]).toEqual([undefined, null, null]);
    vi.advanceTimersByTime(HOUR);
    expect(finish).not.toHaveBeenCalled();
    expect(engine.act(room, "id_per", "rise")).toEqual({ accepted: false, changed: false });
  });
});
