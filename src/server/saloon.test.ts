import { describe, expect, it } from "vitest";
import { brew, seal } from "./drinkBook";
import { MEASURES, POURS, SIPS } from "../shared/drinks";
import { BAR, ROOM, SPOTS, TABLE, settle } from "../shared/floorPlan";
import { DEFAULT_FIXTURES, FIXTURES, FRONT_DOOR, MAIN_SWITCH } from "../shared/fixtures";
import type { RoomPhase } from "../shared/game";
import { SCENE_COOLDOWN_MS, SIP_COOLDOWN_MS, sceneOpSchema, type SceneEcho, type SceneOp } from "../shared/saloon";
import { GameError } from "../shared/errors";
import { RoomSaloon, emptyScene, seatPoint } from "./saloon";

const A = "id_ann", B = "id_ben", C = "id_cat";
const MIX = SPOTS.mix;
const FREE: RoomPhase = "lobby";
const SEATED: RoomPhase = "vote";
const T0 = 1_000_000;

function fail(run: () => unknown): GameError {
  let caught: unknown;
  try { run(); } catch (error) { caught = error; }
  expect(caught).toBeInstanceOf(GameError);
  return caught as GameError;
}

/** Fill a glass with three measures from one bottle; the third pour puts it in hand. */
function handed(saloon: RoomSaloon, playerId: string, pour = 0, now = T0, phase: RoomPhase = FREE) {
  let reply: SceneEcho | undefined, t = now;
  for (let i = 0; i < MEASURES; i++) { reply = saloon.act(playerId, MIX, { op: "pour", pour }, t, phase); t += SCENE_COOLDOWN_MS; }
  return { reply: reply!, next: t };
}

describe("a fresh saloon", () => {
  it("starts empty with nothing held", () => {
    const saloon = new RoomSaloon();
    expect(saloon.view()).toEqual({ cups: {}, revision: 0 });
    expect(saloon.cup(A)).toBeNull();
  });

  it("matches the empty scene the room view falls back to", () => {
    expect(new RoomSaloon().view()).toEqual(emptyScene());
    expect(emptyScene(4)).toEqual({ cups: {}, revision: 4 });
  });

  it("hands out a view that cannot be written back into the hall", () => {
    const saloon = new RoomSaloon();
    const { reply } = handed(saloon, A);
    const view = saloon.view();
    expect(Object.keys(view).sort()).toEqual(["cups", "revision"]);
    view.cups[A].left = 0;
    view.cups[A].mix.push(5);
    view.cups[B] = { mix: [1, 2, 3], left: SIPS, seal:seal([1, 2, 3]) };
    if (reply.k !== "cup" || !reply.cup) throw Error("Expected a full glass");
    reply.cup.mix.length = 0;
    expect(saloon.view()).toEqual({ cups: { [A]: { mix: [0, 0, 0], left: SIPS, seal:seal([0, 0, 0]) } }, revision: 3 });
  });

  it("accepts every documented scene op and nothing else", () => {
    expect(sceneOpSchema.safeParse({ op: "sip", effects: { kinds: ["glow"], grade: 5 } }).success).toBe(false);
    for (const op of [{ op: "sip" }, { op: "put" }, { op: "pour", pour: 0 }, { op: "pour", pour: 5 }]) {
      expect(sceneOpSchema.safeParse(op).success, JSON.stringify(op)).toBe(true);
    }
    for (const bad of [{ op: "lamp" }, { op: "record" }, { op: "fire" }, { op: "cat" }, { op: "darts" }, { op: "take" }, { op: "pour" }, { op: "pour", pour: POURS.length }, { op: "pour", pour: -1 }, { op: "pour", pour: 1.5 }, { op: "pour", pour: "0" }, { op: "pour", pour: 0, extra: 1 }, { op: "dance" }, { kind: "lamp" }, null, "lamp"]) {
      expect(sceneOpSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("room fixtures", () => {
  const open = { op: "fixture", id: FRONT_DOOR.id, on: true } as const;
  const doorway = settle(FRONT_DOOR.x, FRONT_DOOR.z);

  it("accepts a bounded integer id and a boolean only", () => {
    const room = new RoomSaloon();
    for (const bad of [
      ...[-1, .5, FIXTURES.length, NaN, Infinity, "0"].map(id => ({ ...open, id })),
      ...[undefined, null, 0, "false"].map(on => ({ ...open, on })),
    ]) {
      expect(sceneOpSchema.safeParse(bad).success).toBe(false);
      expect(fail(() => room.act(A, doorway, bad as SceneOp, T0, FREE)).code).toBe("INVALID_ACTION");
    }
    for (const extra of [{ playerId: B }, { x: 1 }, { z: 1 }, { roomCode: "ABCDE" }]) {
      expect(sceneOpSchema.safeParse({ ...open, ...extra }).success).toBe(false);
    }
    expect(room.view()).toEqual(emptyScene());
  });

  it("lets a walker operate every fixture and sends sorted active ids only for nondefault states", () => {
    const room = new RoomSaloon();
    const active = new Set(DEFAULT_FIXTURES);
    let n = 0;
    for (const target of [MAIN_SWITCH, ...FIXTURES.filter(f => f.kind !== "main").reverse(), ...FIXTURES]) {
      const { id } = target, on = !active.has(id);
      const op = sceneOpSchema.parse({ op: "fixture", id, on });
      const spot = settle(target.x, target.z);
      expect(room.act(A, spot, op, T0 + n++ * SCENE_COOLDOWN_MS, FREE)).toEqual({ k: "fixture", id, on, playerId: A });
      if (on) active.add(id);
      else active.delete(id);
      const view = room.view();
      expect(view.revision).toBe(n);
      expect(view.fixtures ?? DEFAULT_FIXTURES).toEqual([...active].sort((a, b) => a - b));
      view.fixtures?.push(-1);
      expect(room.view().fixtures ?? DEFAULT_FIXTURES).not.toContain(-1);
    }
    expect(room.view()).toEqual(emptyScene(n));
  });

  it("rejects distant, outside and seated actions before spending the cooldown", () => {
    const room = new RoomSaloon();
    for (const phase of ["reveal", "vote", "mission", "missionResult", "assassin"] as const) {
      expect(fail(() => room.act(A, doorway, open, T0, phase)).code).toBe("WRONG_PHASE");
    }
    const edge = FRONT_DOOR.z - FRONT_DOOR.reach;
    for (const pos of [seatPoint(0, 6), { x: 0, z: ROOM.south + .1 }, { x: 0, z: NaN }, { x: 0, z: edge - .61 }]) {
      expect(fail(() => room.act(A, pos, open, T0, FREE)).code).toBe("NOT_AUTHORIZED");
    }
    expect(room.view()).toEqual(emptyScene());
    expect(room.act(A, { x: 0, z: edge - .59 }, open, T0, "speech").k).toBe("fixture");
  });

  it("prevents stale writes and rapid flips, retaining shared changes when players leave or cups clear", () => {
    const room = new RoomSaloon(), close = { ...open, on: false };
    room.act(A, doorway, open, T0, FREE);
    expect(fail(() => room.act(B, doorway, open, T0, FREE)).code).toBe("REQUEST_CONFLICT");
    expect(fail(() => room.act(B, doorway, close, T0 + SCENE_COOLDOWN_MS - 1, FREE)).code).toBe("RATE_LIMITED");
    expect(fail(() => room.act(A, MIX, { op: "glass" }, T0, FREE)).code).toBe("RATE_LIMITED");
    room.drop(A);
    room.clearCups();
    expect(room.view()).toEqual({ ...emptyScene(1), fixtures: [MAIN_SWITCH.id, FRONT_DOOR.id] });
    room.act(B, doorway, close, T0 + SCENE_COOLDOWN_MS, FREE);
    expect(room.view()).toEqual(emptyScene(2));
  });
});

describe("pouring", () => {
  it("adds one measure per pour and fills the glass on the third", () => {
    const saloon = new RoomSaloon();
    const first = saloon.act(A, MIX, { op: "pour", pour: 1 }, T0, FREE);
    expect(first).toEqual({ k: "pour", playerId: A, pour: 1 });
    expect(saloon.cup(A)).toEqual({ mix: [1], left: 0 });

    const second = saloon.act(A, MIX, { op: "pour", pour: 3 }, T0 + SCENE_COOLDOWN_MS, FREE);
    expect(second).toEqual({ k: "pour", playerId: A, pour: 3 });
    expect(saloon.cup(A)).toEqual({ mix: [1, 3], left: 0 });

    const third = saloon.act(A, MIX, { op: "pour", pour: 1 }, T0 + 2 * SCENE_COOLDOWN_MS, FREE);
    // Three measures make a glass you can drink; the order is kept as poured.
    expect(third).toEqual({ k: "cup", playerId: A, cup: { mix: [1, 3, 1], left: SIPS, seal:seal([1, 3, 1]) } });
    expect(saloon.cup(A)).toEqual({ mix: [1, 3, 1], left: SIPS, seal:seal([1, 3, 1]) });
    expect(saloon.view().cups[A]).toEqual({ mix: [1, 3, 1], left: SIPS, seal:seal([1, 3, 1]) });
  });

  it("fills a glass from any three of the bottles, in any order", () => {
    for (const a of POURS.keys()) for (const b of POURS.keys()) for (const c of POURS.keys()) {
      const saloon = new RoomSaloon(), mix = [a, b, c], label = mix.join("");
      let t = T0;
      mix.forEach((pour, i) => {
        const reply = saloon.act(A, MIX, { op: "pour", pour }, t, FREE);
        t += SCENE_COOLDOWN_MS;
        if (i < MEASURES - 1) {
          expect(reply, label).toEqual({ k: "pour", playerId: A, pour });
          expect(saloon.cup(A), label).toEqual({ mix: mix.slice(0, i + 1), left: 0 });
        } else {
          expect(reply, label).toEqual({ k: "cup", playerId: A, cup: { mix, left: SIPS, seal:seal(mix) } });
          expect(saloon.cup(A), label).toEqual({ mix, left: SIPS, seal:seal(mix) });
        }
      });
      const drink = brew(mix);
      expect(saloon.act(A, seatPoint(0, 6), { op: "sip" }, t, SEATED), label)
        .toEqual({ k: "sip", playerId: A, left: SIPS - 1, kick: drink.kick, color: drink.color, mix,
          effects: { kinds: [drink.kick], grade: drink.grade } });
    }
  });

  it("keeps each drinker's glass to themselves", () => {
    const saloon = new RoomSaloon();
    saloon.act(A, MIX, { op: "pour", pour: 2 }, T0, FREE);
    expect(saloon.cup(B)).toBeNull();
    expect(saloon.view().cups).toEqual({ [A]: { mix: [2], left: 0 } });
    saloon.act(B, MIX, { op: "pour", pour: 5 }, T0, FREE);
    expect(saloon.cup(A)).toEqual({ mix: [2], left: 0 });
    expect(saloon.cup(B)).toEqual({ mix: [5], left: 0 });
  });

  it("counts every pour as a public change, even one that started a fresh glass", () => {
    const saloon = new RoomSaloon();
    const before = saloon.view().revision;
    const reply = saloon.act(A, MIX, { op: "pour", pour: 0 }, T0, FREE);
    expect(reply.k).toBe("pour");
    expect(saloon.view().revision).toBe(before + 1);
  });

  it("refuses to pour before the mixer is within reach", () => {
    const saloon = new RoomSaloon();
    const far = fail(() => saloon.act(A, { x: BAR.west - SPOTS.mix.reach - .61, z: MIX.z }, { op: "pour", pour: 0 }, T0, FREE));
    expect(far.code).toBe("NOT_AUTHORIZED");
    expect(saloon.cup(A)).toBeNull();
    // Within reach plus the lag slack is close enough.
    const edge = { x: BAR.east + SPOTS.mix.reach + .55, z: MIX.z };
    expect(saloon.act(A, edge, { op: "pour", pour: 0 }, T0, FREE)).toEqual({ k: "pour", playerId: A, pour: 0 });
  });

  it("has no bottle outside the on the shelf", () => {
    const saloon = new RoomSaloon();
    for (const pour of [-1, POURS.length, 2.5, Number.NaN]) {
      expect(fail(() => saloon.act(A, MIX, { op: "pour", pour }, T0, FREE)).code).toBe("INVALID_ACTION");
    }
    expect(saloon.cup(A)).toBeNull();
  });

  it("will not pour into a glass already in hand, nor past three measures", () => {
    const saloon = new RoomSaloon();
    handed(saloon, A);
    const busy = fail(() => saloon.act(A, MIX, { op: "pour", pour: 0 }, T0 + 4 * SCENE_COOLDOWN_MS, FREE));
    expect(busy.code).toBe("REQUEST_CONFLICT");
    expect(saloon.cup(A)).toEqual({ mix: [0, 0, 0], left: SIPS, seal:seal([0, 0, 0]) });
  });

  it("starts a fresh glass once a finished one has been set down or drunk", () => {
    const saloon = new RoomSaloon();
    saloon.act(A, MIX, { op: "pour", pour: 4 }, T0, FREE);
    saloon.act(A, MIX, { op: "pour", pour: 4 }, T0 + SCENE_COOLDOWN_MS, FREE);
    saloon.act(B, MIX, { op: "pour", pour: 1 }, T0 + 2 * SCENE_COOLDOWN_MS, FREE);
    // Two measures waiting on the counter are topped up, not discarded.
    saloon.act(A, MIX, { op: "pour", pour: 2 }, T0 + 3 * SCENE_COOLDOWN_MS, FREE);
    expect(saloon.cup(A)).toEqual({ mix: [4, 4, 2], left: SIPS, seal:seal([4, 4, 2]) });
    expect(saloon.cup(B)).toEqual({ mix: [1], left: 0 });
    // A departing player leaves no partial glass behind.
    saloon.drop(B);
    saloon.act(B, MIX, { op: "pour", pour: 5 }, T0 + 4 * SCENE_COOLDOWN_MS, FREE);
    expect(saloon.cup(B)).toEqual({ mix: [5], left: 0 });
  });

  it("spaces pours by the cooldown", () => {
    const saloon = new RoomSaloon();
    saloon.act(A, MIX, { op: "pour", pour: 0 }, T0, FREE);
    expect(fail(() => saloon.act(A, MIX, { op: "pour", pour: 1 }, T0 + SCENE_COOLDOWN_MS - 1, FREE)).code).toBe("RATE_LIMITED");
    expect(saloon.cup(A)).toEqual({ mix: [0], left: 0 });
    expect(saloon.act(A, MIX, { op: "pour", pour: 1 }, T0 + SCENE_COOLDOWN_MS, FREE)).toEqual({ k: "pour", playerId: A, pour: 1 });
  });

  it("does not let a refused pour start the cooldown", () => {
    const saloon = new RoomSaloon();
    fail(() => saloon.act(A, { x: 0, z: 0 }, { op: "pour", pour: 0 }, T0, FREE));
    expect(saloon.act(A, MIX, { op: "pour", pour: 0 }, T0, FREE)).toEqual({ k: "pour", playerId: A, pour: 0 });
  });
});

describe("sipping and putting down", () => {
  it("stacks tasted effects, keeps the highest grade and removes them when the player leaves", () => {
    const saloon = new RoomSaloon();
    let t = T0;
    const act = (op: SceneOp) => saloon.act(A, MIX, op, t += SIP_COOLDOWN_MS, FREE);
    const pourGlass = (mix: number[]) => mix.forEach(pour => act({ op: "pour", pour }));
    pourGlass([5, 5, 5]);
    expect(saloon.effects(A)).toBeUndefined();
    const first = act({ op: "sip" });
    if (first.k !== "sip") throw Error("Expected a sip");
    expect(first.effects).toEqual({ kinds: ["flame"], grade: 2 });
    first.effects.kinds.push("glow");
    saloon.effects(A)!.grade = 5;
    saloon.view().effects![A].kinds.length = 0;
    expect(act({ op: "sip" })).toMatchObject({ effects: { kinds: ["flame"], grade: 2 } });
    act({ op: "put" });
    pourGlass([8, 9, 12]); // A second, higher-quality flame.
    expect(act({ op: "sip" })).toMatchObject({ effects: { kinds: ["flame"], grade: 5 } });
    for (const bottle of [2, 4]) {
      act({ op: "put" });
      pourGlass([bottle, bottle, bottle]);
      act({ op: "sip" });
    }
    t += 24 * 60 * 60 * 1000;
    const effects = { kinds: ["flame", "glow", "sober"], grade: 5 };
    expect(act({ op: "sip" })).toMatchObject({ effects });
    saloon.clearCups();
    const { revision } = saloon.view();
    expect(saloon.view().effects).toEqual({ [A]: effects });
    expect(saloon.effects(B)).toBeUndefined();
    saloon.drop(A);
    expect(saloon.view()).toEqual(emptyScene(revision + 1));
    expect(saloon.effects(A)).toBeUndefined();
  });

  it("keeps a half-made glass on the counter until the third measure", () => {
    const saloon = new RoomSaloon();
    saloon.act(A, MIX, { op: "pour", pour: 0 }, T0, FREE);
    expect(saloon.cup(A)).toEqual({ mix: [0], left: 0 });
    saloon.act(A, MIX, { op: "pour", pour: 0 }, T0 + SCENE_COOLDOWN_MS, FREE);
    expect(saloon.cup(A)).toEqual({ mix: [0, 0], left: 0 });
    // A half glass cannot be drunk from.
    expect(fail(() => saloon.act(A, seatPoint(0, 6), { op: "sip" }, T0 + 2 * SCENE_COOLDOWN_MS, FREE)).code).toBe("REQUEST_CONFLICT");
    const third = saloon.act(A, MIX, { op: "pour", pour: 0 }, T0 + 2 * SCENE_COOLDOWN_MS, FREE);
    expect(third).toEqual({ k: "cup", playerId: A, cup: { mix: [0, 0, 0], left: SIPS, seal:seal([0, 0, 0]) } });
    expect(saloon.cup(A)).toEqual({ mix: [0, 0, 0], left: SIPS, seal:seal([0, 0, 0]) });
  });

  it("shares a complete copy of the glass in the final pour event", () => {
    const saloon = new RoomSaloon();
    saloon.act(A, MIX, { op: "pour", pour: 2 }, T0, FREE);
    saloon.act(A, MIX, { op: "pour", pour: 2 }, T0 + SCENE_COOLDOWN_MS, FREE);
    const reply = saloon.act(A, MIX, { op: "pour", pour: 2 }, T0 + 2 * SCENE_COOLDOWN_MS, FREE);
    expect(saloon.view().cups[A]).toEqual({ mix: [2, 2, 2], left: SIPS, seal:seal([2, 2, 2]) });
    expect(reply).toEqual({ k: "cup", playerId: A, cup: { mix: [2, 2, 2], left: SIPS, seal:seal([2, 2, 2]) } });
  });

  it("does not finish a glass when the pour is out of reach", () => {
    const saloon = new RoomSaloon();
    saloon.act(A, MIX, { op: "pour", pour: 1 }, T0, FREE);
    saloon.act(A, MIX, { op: "pour", pour: 1 }, T0 + SCENE_COOLDOWN_MS, FREE);
    expect(fail(() => saloon.act(A, seatPoint(0, 6), { op: "pour", pour: 1 }, T0 + 2 * SCENE_COOLDOWN_MS, FREE)).code).toBe("NOT_AUTHORIZED");
    expect(saloon.cup(A)).toEqual({ mix: [1, 1], left: 0 });
  });

  it("lets a glass be sipped anywhere, including while everyone is seated", () => {
    const saloon = new RoomSaloon();
    const { next } = handed(saloon, A, 3, T0, "lobby");
    const seat = seatPoint(0, 6);
    const reply = saloon.act(A, seat, { op: "sip" }, next + 10_000, SEATED);
    const drink = brew([3, 3, 3]);
    expect(reply).toEqual({ k: "sip", playerId: A, left: SIPS - 1, kick: drink.kick, color: drink.color, mix: [3, 3, 3],
      effects: { kinds: [drink.kick], grade: drink.grade } });
    expect(saloon.cup(A)).toEqual({ mix: [3, 3, 3], left: SIPS - 1, seal:seal([3, 3, 3]) });
  });

  it("reports the named drink's colour and kick as the glass empties", () => {
    const saloon = new RoomSaloon();
    // 2, 4, 5 is 渡鸦之眼, a named house drink with its own colour.
    let t = T0;
    for (const pour of [2, 4, 5]) { saloon.act(A, MIX, { op: "pour", pour }, t, FREE); t += SCENE_COOLDOWN_MS; }
    expect(saloon.cup(A)?.left).toBe(SIPS);
    t += SIP_COOLDOWN_MS;
    const drink = brew([2, 4, 5]);
    expect(drink.named).toBe(true);
    const seen: number[] = [];
    for (let left = SIPS - 1; left >= 0; left--) {
      const reply = saloon.act(A, seatPoint(1, 6), { op: "sip" }, t, SEATED);
      expect(reply).toMatchObject({ k: "sip", playerId: A, left, kick: drink.kick, color: drink.color, mix: [2, 4, 5] });
      seen.push((reply as { left: number }).left);
      t += SIP_COOLDOWN_MS;
    }
    expect(seen).toEqual([SIPS - 1, SIPS - 2, SIPS - 3, 0]);
    // The last sip empties the glass.
    expect(saloon.cup(A)).toBeNull();
  });

  it("paces sips and refuses to sip from nothing", () => {
    const saloon = new RoomSaloon();
    expect(fail(() => saloon.act(A, MIX, { op: "sip" }, T0, FREE)).code).toBe("REQUEST_CONFLICT");
    const { next } = handed(saloon, A);
    expect(next).toBe(T0 + 3 * SCENE_COOLDOWN_MS);
    saloon.act(A, MIX, { op: "sip" }, next, FREE);
    expect(fail(() => saloon.act(A, MIX, { op: "sip" }, next + SIP_COOLDOWN_MS - 1, FREE)).code).toBe("RATE_LIMITED");
    expect(saloon.cup(A)?.left).toBe(SIPS - 1);
    expect(saloon.act(A, MIX, { op: "sip" }, next + SIP_COOLDOWN_MS, FREE)).toMatchObject({ k: "sip", left: SIPS - 2 });
  });

  it("puts the glass down only at the counter, and only a glass in hand", () => {
    const saloon = new RoomSaloon();
    expect(fail(() => saloon.act(A, MIX, { op: "put" }, T0, FREE)).code).toBe("REQUEST_CONFLICT");
    // A glass that is still only half poured is in hand too: it can be tipped away and started again clean.
    saloon.act(A, MIX, { op: "pour", pour: 1 }, T0, FREE);
    expect(saloon.cup(A)).toEqual({ mix: [1], left: 0 });
    const tipped = saloon.act(A, MIX, { op: "put" }, T0 + SCENE_COOLDOWN_MS, FREE);
    expect(tipped).toEqual({ k: "cup", playerId: A, cup: null });
    expect(saloon.cup(A)).toBeNull();
    expect(saloon.view().cups).toEqual({});
    saloon.act(A, MIX, { op: "pour", pour: 1 }, T0 + 2 * SCENE_COOLDOWN_MS, FREE);
    expect(saloon.cup(A)).toEqual({ mix: [1], left: 0 });
    // A glass in hand can be put down, but only back at the counter.
    saloon.drop(A);
    const { next } = handed(saloon, A, 1, T0 + 3 * SCENE_COOLDOWN_MS);
    expect(saloon.cup(A)).toEqual({ mix: [1, 1, 1], left: SIPS, seal:seal([1, 1, 1]) });
    expect(fail(() => saloon.act(A, { x: 0, z: 0 }, { op: "put" }, next, FREE)).code).toBe("NOT_AUTHORIZED");
    expect(saloon.cup(A)).toEqual({ mix: [1, 1, 1], left: SIPS, seal:seal([1, 1, 1]) });
    const reply = saloon.act(A, MIX, { op: "put" }, next + SCENE_COOLDOWN_MS, FREE);
    expect(reply).toEqual({ k: "cup", playerId: A, cup: null });
    expect(saloon.cup(A)).toBeNull();
    expect(saloon.view().cups).toEqual({});
  });

  it("spills nothing onto the table while everyone is seated", () => {
    const saloon = new RoomSaloon();
    const { next } = handed(saloon, A, 0, T0, "lobby");
    // Sip while seated is the one thing allowed; pouring and putting down are not.
    expect(fail(() => saloon.act(A, MIX, { op: "put" }, next, SEATED)).code).toBe("WRONG_PHASE");
    expect(saloon.act(A, MIX, { op: "sip" }, next, SEATED)).toMatchObject({ k: "sip", left: SIPS - 1 });
    const res = fail(() => saloon.act(B, MIX, { op: "pour", pour: 0 }, next + 10_000, SEATED));
    expect(res.code).toBe("WRONG_PHASE");
    expect(saloon.cup(B)).toBeNull();
    expect(saloon.cup(A)?.left).toBe(SIPS - 1);
  });

  it("lets a held glass be sipped through every seated phase", () => {
    const saloon = new RoomSaloon();
    let t = T0;
    for (const pour of [0, 1, 5]) { saloon.act(A, MIX, { op: "pour", pour }, t, FREE); t += SCENE_COOLDOWN_MS; }
    const drink = brew([0, 1, 5]);
    (["reveal", "vote", "mission", "missionResult"] as const).forEach((phase, i) => {
      const reply = saloon.act(A, seatPoint(2, 6), { op: "sip" }, t, phase);
      expect(reply, phase).toEqual({ k: "sip", playerId: A, left: SIPS - 1 - i, kick: drink.kick, color: drink.color, mix: [0, 1, 5],
        effects: { kinds: [drink.kick], grade: drink.grade } });
      t += SIP_COOLDOWN_MS;
    });
    expect(saloon.cup(A)).toBeNull();
    expect(saloon.view().cups).toEqual({});
    // The glass is gone, so the next one has nothing to sip.
    expect(fail(() => saloon.act(A, seatPoint(2, 6), { op: "sip" }, t, "assassin")).code).toBe("REQUEST_CONFLICT");
  });

  it("starts a clean glass once the last sip has emptied the old one", () => {
    const saloon = new RoomSaloon();
    let t = T0;
    for (const pour of [1, 1, 2]) { saloon.act(A, MIX, { op: "pour", pour }, t, FREE); t += SCENE_COOLDOWN_MS; }
    const drink = brew([1, 1, 2]);
    let last: SceneEcho | undefined;
    for (let left = SIPS - 1; left >= 0; left--) { last = saloon.act(A, MIX, { op: "sip" }, t, FREE); t += SIP_COOLDOWN_MS; }
    expect(last).toEqual({ k: "sip", playerId: A, left: 0, kick: drink.kick, color: drink.color, mix: [1, 1, 2],
      effects: { kinds: [drink.kick], grade: drink.grade } });
    expect(saloon.cup(A)).toBeNull();
    // Nothing of the old mix carries over.
    saloon.act(A, MIX, { op: "pour", pour: 4 }, t, FREE);
    expect(saloon.cup(A)).toEqual({ mix: [4], left: 0 });
    saloon.act(A, MIX, { op: "pour", pour: 5 }, t + SCENE_COOLDOWN_MS, FREE);
    const third = saloon.act(A, MIX, { op: "pour", pour: 5 }, t + 2 * SCENE_COOLDOWN_MS, FREE);
    expect(third).toEqual({ k: "cup", playerId: A, cup: { mix: [4, 5, 5], left: SIPS, seal:seal([4, 5, 5]) } });
  });

  it("puts a half-drunk glass down and starts the next one clean", () => {
    const saloon = new RoomSaloon();
    const { next } = handed(saloon, A, 2);
    saloon.act(A, MIX, { op: "sip" }, next, FREE);
    expect(saloon.cup(A)).toEqual({ mix: [2, 2, 2], left: SIPS - 1, seal:seal([2, 2, 2]) });
    const put = saloon.act(A, MIX, { op: "put" }, next + SCENE_COOLDOWN_MS, FREE);
    expect(put).toEqual({ k: "cup", playerId: A, cup: null });
    saloon.act(A, MIX, { op: "pour", pour: 3 }, next + 2 * SCENE_COOLDOWN_MS, FREE);
    expect(saloon.cup(A)).toEqual({ mix: [3], left: 0 });
    expect(saloon.view().cups).toEqual({ [A]: { mix: [3], left: 0 } });
  });

  it("holds the whole hand back after a sip, and says which limit spoke", () => {
    const saloon = new RoomSaloon();
    const { next } = handed(saloon, A);
    saloon.act(A, MIX, { op: "sip" }, next, FREE);
    // The quick limit speaks first, even for the glass itself.
    expect(fail(() => saloon.act(A, MIX, { op: "sip" }, next + SCENE_COOLDOWN_MS - 1, FREE)).message).toBe("慢一点。");
    expect(fail(() => saloon.act(A, MIX, { op: "sip" }, next + SCENE_COOLDOWN_MS, FREE)).message).toBe("一口一口来。");
    // It covers the bottles as well as the glass; past it, the full glass is what stops the pour.
    expect(fail(() => saloon.act(A, MIX, { op: "pour", pour: 0 }, next + SCENE_COOLDOWN_MS - 1, FREE)).code).toBe("RATE_LIMITED");
    expect(fail(() => saloon.act(A, MIX, { op: "pour", pour: 0 }, next + SCENE_COOLDOWN_MS, FREE)).code).toBe("REQUEST_CONFLICT");
    expect(saloon.cup(A)?.left).toBe(SIPS - 1);
    expect(saloon.act(A, MIX, { op: "sip" }, next + SIP_COOLDOWN_MS, FREE)).toMatchObject({ left: SIPS - 2 });
  });
});

describe("counter access", () => {
  it("lets players reach the bottles all along the bar", () => {
    for (const x of [BAR.west, (BAR.west + BAR.east) / 2, BAR.east]) {
      const saloon = new RoomSaloon();
      const pos = { x, z: BAR.front + .5 };
      expect(saloon.act(A, pos, { op: "pour", pour: 3 }, T0, FREE)).toMatchObject({ k: "pour", pour: 3 });
      expect(saloon.act(A, pos, { op: "put" }, T0 + SCENE_COOLDOWN_MS, FREE)).toMatchObject({ k: "cup", cup: null });
    }
  });

  it("keeps the cooldown separate for each player", () => {
    const saloon = new RoomSaloon();
    saloon.act(A, MIX, { op: "pour", pour: 1 }, T0, FREE);
    expect(fail(() => saloon.act(A, MIX, { op: "put" }, T0 + 50, FREE)).code).toBe("RATE_LIMITED");
    expect(saloon.act(B, MIX, { op: "pour", pour: 2 }, T0 + 50, FREE)).toMatchObject({ k: "pour" });
    expect(saloon.view().revision).toBe(2);
  });

  it("closes the bottles and the counter too while the table is in session", () => {
    const saloon = new RoomSaloon();
    const { next } = handed(saloon, A);
    for (const phase of ["reveal", "vote", "mission", "missionResult", "assassin"] as const) {
      expect(fail(() => saloon.act(A, MIX, { op: "pour", pour: 0 }, next, phase)).code, phase).toBe("WRONG_PHASE");
      expect(fail(() => saloon.act(A, MIX, { op: "put" }, next, phase)).code, phase).toBe("WRONG_PHASE");
      expect(fail(() => saloon.act(B, MIX, { op: "pour", pour: 0 }, next, phase)).code, phase).toBe("WRONG_PHASE");
    }
    // A's glass is still in hand and B has none: nothing was spilled on the way.
    expect(saloon.cup(A)).toEqual({ mix: [0, 0, 0], left: SIPS, seal:seal([0, 0, 0]) });
    expect(saloon.cup(B)).toBeNull();
    // The lobby, the talk and the results are free time.
    for (const phase of ["lobby", "team", "proposalResult", "speech", "result"] as const) {
      const hall = new RoomSaloon();
      const { next: t } = handed(hall, A);
      expect(hall.act(B, MIX, { op: "pour", pour: 1 }, t, phase), phase).toEqual({ k: "pour", playerId: B, pour: 1 });
      expect(hall.act(A, MIX, { op: "put" }, t, phase), phase).toEqual({ k: "cup", playerId: A, cup: null });
    }
  });

  it("fails closed when a position is not a point on the floor", () => {
    const saloon = new RoomSaloon();
    for (const pos of [{ x: Number.NaN, z: MIX.z }, { x: MIX.x, z: Number.NaN }, { x: Infinity, z: MIX.z }, { x: -Infinity, z: -Infinity }]) {
      expect(fail(() => saloon.act(A, pos, { op: "pour", pour: 0 }, T0, FREE)).code).toBe("NOT_AUTHORIZED");
    }
    expect(saloon.view()).toEqual(emptyScene());
  });

  it("draws the line at the reach plus the lag slack", () => {
    const saloon = new RoomSaloon();
    // The server accepts slightly delayed position updates at the edge of the counter.
    expect(saloon.act(A, { x: MIX.x, z: MIX.z + SPOTS.mix.reach + .59 }, { op: "pour", pour: 0 }, T0, FREE).k).toBe("pour");
    expect(fail(() => saloon.act(B, { x: MIX.x, z: MIX.z + SPOTS.mix.reach + .61 }, { op: "pour", pour: 0 }, T0, FREE)).code).toBe("NOT_AUTHORIZED");
    expect(fail(() => saloon.act(C, { x: MIX.x, z: MIX.z - SPOTS.mix.reach - .61 }, { op: "pour", pour: 0 }, T0, FREE)).code).toBe("NOT_AUTHORIZED");
  });

  it("shrugs off an action the hall does not have", () => {
    const saloon = new RoomSaloon();
    for (const op of [{ op: "take" }, { op: "knock" }, { op: "" }]) {
      expect(fail(() => saloon.act(A, MIX, op as unknown as SceneOp, T0, FREE)).code, op.op).toBe("INVALID_ACTION");
    }
    expect(saloon.view()).toEqual(emptyScene());
  });

  it("holds the hand while the clock is behind the last action", () => {
    const saloon = new RoomSaloon();
    saloon.act(A, MIX, { op: "pour", pour: 1 }, T0, FREE);
    expect(fail(() => saloon.act(A, MIX, { op: "pour", pour: 1 }, T0 - 1, FREE)).code).toBe("RATE_LIMITED");
    expect(saloon.act(A, MIX, { op: "pour", pour: 1 }, T0 + SCENE_COOLDOWN_MS, FREE)).toMatchObject({ k: "pour", pour: 1 });
  });
});

describe("leaving and starting over", () => {
  it("drops a departing player's glass and forgets their seat", () => {
    const saloon = new RoomSaloon();
    handed(saloon, A);
    saloon.act(B, MIX, { op: "pour", pour: 1 }, T0, FREE);
    const before = saloon.view().revision;
    saloon.drop(A);
    expect(saloon.cup(A)).toBeNull();
    expect(saloon.view().cups).toEqual({ [B]: { mix: [1], left: 0 } });
    expect(saloon.view().revision).toBe(before + 1);
    // Dropping someone without a glass, or twice, is silent.
    saloon.drop(A);
    saloon.drop(C);
    expect(saloon.view().revision).toBe(before + 1);
  });

  it("lets a departed player come back as a stranger with no cooldown held over", () => {
    const saloon = new RoomSaloon();
    saloon.act(A, MIX, { op: "pour", pour: 1 }, T0, FREE);
    saloon.drop(A);
    expect(saloon.act(A, MIX, { op: "pour", pour: 1 }, T0, FREE)).toMatchObject({ k: "pour", pour: 1 });
  });

  it("clears every glass for a fresh match but leaves the room as it was", () => {
    const saloon = new RoomSaloon();
    handed(saloon, A);
    saloon.act(B, MIX, { op: "pour", pour: 2 }, T0, FREE);
    const before = saloon.view();
    saloon.clearCups();
    const after = saloon.view();
    expect(after.cups).toEqual({});
    expect(after.revision).toBe(before.revision + 1);
    expect({ ...after, cups: before.cups, revision: before.revision }).toEqual(before);
    // Nothing to clear, nothing to bump.
    saloon.clearCups();
    expect(saloon.view().revision).toBe(after.revision);
  });

  it("clears a half-poured glass too, and leaves a hall with no glasses alone", () => {
    const saloon = new RoomSaloon();
    saloon.act(A, MIX, { op: "pour", pour: 1 }, T0, FREE);
    const before = saloon.view();
    saloon.clearCups();
    expect(saloon.view().cups).toEqual({});
    expect(saloon.view().revision).toBe(before.revision + 1);
    expect(saloon.cup(A)).toBeNull();
    saloon.clearCups();
    expect(saloon.view().revision).toBe(before.revision + 1);
  });

  it("screens each player by their own id", () => {
    const saloon = new RoomSaloon();
    saloon.act(A, MIX, { op: "pour", pour: 0 }, T0, FREE);
    saloon.act(B, MIX, { op: "pour", pour: 0 }, T0, FREE);
    saloon.act(A, MIX, { op: "pour", pour: 3 }, T0 + SCENE_COOLDOWN_MS, FREE);
    expect(saloon.view().cups).toEqual({ [A]: { mix: [0, 3], left: 0 }, [B]: { mix: [0], left: 0 } });
    expect(saloon.cup(A)).not.toBe(saloon.cup(B));
  });
});

describe("seatPoint", () => {
  it("hands out the world position of a chair and survives an empty or odd count", () => {
    for (let count = 1; count <= 10; count++) for (let i = 0; i < count; i++) {
      const point = seatPoint(i, count);
      expect(Math.hypot(point.x, point.z)).toBeCloseTo(TABLE.seat, 5);
      expect(Object.keys(point).sort()).toEqual(["x", "z"]);
    }
    expect(Number.isFinite(seatPoint(0, 0).x)).toBe(true);
    expect(seatPoint(0, 6)).toEqual(seatPoint(0, 1));
    expect(seatPoint(0, 4).x).toBeCloseTo(0, 6);
    expect(seatPoint(1, 4)).toEqual({ x: TABLE.seat, z: expect.closeTo(0, 6) });
  });
});

describe("loose glassware",()=>{
  it("takes an empty glass and shares it without losing the partial mix or a single sip",()=>{
    const bar=new RoomSaloon();
    const rest={x:5,z:2};
    const act=(id:string,op:SceneOp,n:number,point:{x:number;z:number}=MIX)=>bar.act(id,point,op,T0+n*1000,FREE);
    expect(act(A,{op:"glass"},0)).toMatchObject({k:"cup",cup:{mix:[],left:0}});
    expect(()=>act(A,{op:"glass"},1)).toThrow();
    act(A,{op:"pour",pour:6},2);
    act(A,{op:"place",...rest},3,rest);
    const first=bar.view().placed![0];
    expect(first.cup.mix).toEqual([6]);
    expect(bar.cup(A)).toBeNull();
    const pick={op:"collect",id:first.id} as const;
    expect(()=>act(C,pick,4)).toThrow();
    expect(()=>bar.act(C,rest,pick,T0+4000,SEATED)).toThrow();
    expect(act(B,pick,4,rest)).toMatchObject({k:"collect",cup:{mix:[6]}});
    expect(()=>act(C,pick,5,rest)).toThrow();
    expect(bar.view().placed).toBeUndefined();
    act(B,{op:"pour",pour:12},6);
    act(B,{op:"pour",pour:14},7);
    act(B,{op:"sip"},8,rest);
    expect(bar.cup(B)).toMatchObject({left:3,seal:{grade:5}});
    act(B,{op:"place",...rest},9,rest);
    const g=bar.view().placed![0];
    g.cup.mix.length=0;g.cup.seal!.grade=1;
    expect(g.id).not.toBe(first.id);
    bar.drop(B);
    act(A,{op:"collect",id:g.id},10,rest);
    expect(bar.cup(A)).toMatchObject({left:3,mix:[6,12,14],seal:{grade:5}});
    expect(bar.cup(C)).toBeNull();
    act(A,{op:"place",...rest},11,rest);
    bar.clearCups();
    expect(bar.view().placed).toBeUndefined();
  });
  it("validates pickup ids and computes legal rests from the tavern layout",()=>{
    const bar=new RoomSaloon();
    const pos={x:5,z:3};
    const place={op:"place",...pos} as const;
    for(const bad of [{...place,x:NaN},{...place,y:25},{op:"collect",id:1.2},{op:"collect",id:-1},
      {op:"glass",mix:[1,1,1]},{op:"pour",pour:17,grade:5}])expect(sceneOpSchema.safeParse(bad).success).toBe(false);
    for(const item of [place,{op:"glass"},{op:"collect",id:2},{op:"pour",pour:17}])
      expect(sceneOpSchema.safeParse(item).success).toBe(true);
    expect(()=>bar.act(A,pos,place,T0,FREE)).toThrow();
    expect(()=>bar.act(A,pos,{op:"glass"},T0,FREE)).toThrow();
    bar.act(A,MIX,{op:"glass"},T0,FREE);
    expect(()=>bar.act(A,MIX,place,T0+1000,FREE)).toThrow();
    expect(()=>bar.act(A,pos,place,T0+1000,SEATED)).toThrow();
    expect(()=>bar.act(A,{x:15,z:2},{...place,x:16},T0+1000,FREE)).toThrow();
    expect(bar.view().placed).toBeUndefined();
    bar.act(A,pos,place,T0+2000,FREE);
    bar.act(B,MIX,{op:"glass"},T0+2100,FREE);
    expect(()=>bar.act(B,pos,place,T0+2500,FREE)).toThrow();
    expect(bar.view().placed).toHaveLength(1);
    expect(bar.cup(B)).toEqual({mix:[],left:0});
  });
});
