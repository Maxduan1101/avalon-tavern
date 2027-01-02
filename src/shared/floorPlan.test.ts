import { describe, expect, it } from "vitest";
import type { RoomPhase } from "./game";
import {
  BAR, BOXES, CASKS, DISCS, GIRTH, ROOM, SIDE_TABLES, SPOTS, TABLE, caskAt, findPath, mustSit, near, seatSpot, settle, toUnit, toWorld, type Spot,
} from "./floorPlan";

type Place = { x: number; z: number };
const SIZES = [5, 6, 7, 8, 9, 10];
/** How close to the middle of the table a walker's own middle gets. */
const ROUND_TABLE = TABLE.seat + .58 + GIRTH;
const gap = (a: Place, b: Place) => Math.hypot(a.x - b.x, a.z - b.z);

/** How deep a walker at this point stands in a wall or a piece of furniture. Zero or less is free floor. */
function depth({ x, z }: Place, discs: readonly (Place & { r: number })[] = [...DISCS, ...CASKS]): number {
  return GIRTH + Math.max(
    ROOM.west - x, x - ROOM.east, ROOM.north - z, z - ROOM.south,
    ...discs.map(disc => disc.r - gap(disc, { x, z })),
    ...BOXES.map(box => Math.min(x - box.x0, box.x1 - x, z - box.z0, box.z1 - z)),
  );
}

// Pockets between the barrels and the wall behind the coat rack.
const GAPS = [{ x: -13.5, z: 11.8, r: 3.5 }, { x: 3.5, z: ROOM.south - .8, r: 1.2 }];

const FLOOR: Place[] = [];
for (let x = ROOM.west; x <= ROOM.east + 1e-9; x += .1) for (let z = ROOM.north; z <= ROOM.south + 1e-9; z += .1) {
  FLOOR.push({ x: +x.toFixed(2), z: +z.toFixed(2) });
}
const OPEN_FLOOR = FLOOR.filter(place => GAPS.every(hole => gap(place, hole) > hole.r));
const moves = ({ x, z }: Place) => { const once = settle(x, z); return gap(once, settle(once.x, once.z)) > 1e-6; };

describe("chairs", () => {
  it.each(SIZES)("%i friends sit evenly around the table, clockwise from the bar", count => {
    const seats = Array.from({ length: count }, (_, i) => seatSpot(i, count));
    expect(seats[0].x).toBeCloseTo(0, 10);
    expect(seats[0].z).toBeCloseTo(-TABLE.seat, 10);
    seats.forEach((seat, i) => {
      const next = seats[(i + 1) % count];
      expect(Math.hypot(seat.x, seat.z)).toBeCloseTo(TABLE.seat, 10);
      expect(gap(seat, next)).toBeCloseTo(2 * TABLE.seat * Math.sin(Math.PI / count), 10);
      // North is -z and east is +x, so from above a clockwise turn has a positive cross product.
      expect(seat.x * next.z - seat.z * next.x).toBeGreaterThan(0);
    });
  });

  it("puts the quarter turns east, south and west", () => {
    const [east, south, west] = [1, 2, 3].map(i => seatSpot(i, 4, 2));
    expect([east.x, south.z, west.x].map(n => +n.toFixed(10))).toEqual([2, 2, -2]);
    expect([east.z, south.x, west.z].map(n => +n.toFixed(10) + 0)).toEqual([0, 0, 0]);
  });
});

describe("packet units", () => {
  it("turn into world units and back without loss", () => {
    for (const { x, z } of FLOOR) {
      const unit = toUnit(x, z), world = toWorld(unit);
      expect(Math.abs(world.x - x) + Math.abs(world.z - z)).toBeLessThan(1e-12);
      const again = toUnit(world.x, world.z);
      expect(Math.abs(again.x - unit.x) + Math.abs(again.y - unit.y)).toBeLessThan(1e-12);
    }
  });

  it("have the table in the middle and the whole room inside the square", () => {
    expect(toUnit(0, 0)).toEqual({ x: .5, y: .5 });
    expect(toWorld({ x: .5, y: .5 })).toEqual({ x: 0, z: 0 });
    for (const unit of [toUnit(ROOM.west, ROOM.north), toUnit(ROOM.east, ROOM.south)]) {
      for (const n of [unit.x, unit.y]) { expect(n).toBeGreaterThan(0); expect(n).toBeLessThan(1); }
    }
    // North and west come first, like on the screen.
    expect(toUnit(-1, -2).x).toBeLessThan(.5);
    expect(toUnit(-1, -2).y).toBeLessThan(.5);
  });
});

describe("standing somewhere free", () => {
  it("leaves a free spot alone", () => {
    for (const place of [{ x: 0, z: 5 }, { x: 5, z: 4 }, { x: -5, z: -4 }, { x: 0, z: -(ROUND_TABLE + .55) }]) {
      expect(settle(place.x, place.z)).toEqual(place);
    }
  });

  it("pushes out of the table on the side they came from", () => {
    for (let degrees = 0; degrees < 360; degrees += 15) {
      const angle = degrees * Math.PI / 180;
      for (const r of [.5, TABLE.radius, TABLE.seat, ROUND_TABLE - .01]) {
        const spot = settle(r * Math.sin(angle), -r * Math.cos(angle));
        expect(Math.hypot(spot.x, spot.z)).toBeGreaterThanOrEqual(ROUND_TABLE - 1e-9);
        expect(spot.x).toBeCloseTo(ROUND_TABLE * Math.sin(angle), 6);
        expect(spot.z).toBeCloseTo(-ROUND_TABLE * Math.cos(angle), 6);
      }
    }
    expect(Math.hypot(...Object.values(settle(0, 0)))).toBeCloseTo(ROUND_TABLE, 9);
  });

  it("leaves the bar by the nearest side that is not a wall", () => {
    const front = BAR.front + GIRTH, side = BAR.east + .1 + GIRTH;
    expect(settle(0, BAR.front - .4)).toEqual({ x: 0, z: front });
    expect(settle(BAR.east, -10)).toEqual({ x: expect.closeTo(side, 9), z: -10 });
    expect(settle(-BAR.east, -10)).toEqual({ x: expect.closeTo(-side, 9), z: -10 });
    // Right against the back wall the wall is closest, but there is no way through it.
    expect(settle(0, ROOM.north)).toEqual({ x: 0, z: front });
  });

  it("slides around all eight side tables", () => {
    for (const table of SIDE_TABLES) expect(gap(settle(table.x, table.z), table)).toBeGreaterThan(2.5);
  });

  it("keeps shoulders off all four walls", () => {
    expect(settle(100, 100)).toEqual({ x: ROOM.east - GIRTH, z: ROOM.south - GIRTH });
    expect(settle(-100, -100)).toEqual({ x: ROOM.west + GIRTH, z: ROOM.north + GIRTH });
  });

  it("slides along furniture instead of sticking to it", () => {
    const atBar = settle(-3, BAR.front + GIRTH);
    expect(settle(atBar.x + .2, atBar.z - .2)).toEqual({ x: atBar.x + .2, z: atBar.z });

    // Walking half into the table: they keep nearly all of the sideways half of the step.
    let spot = settle(0, ROUND_TABLE);
    for (let step = 1; step <= 10; step++) {
      const before = spot;
      spot = settle(spot.x + .1, spot.z - .03);
      expect(spot.x - before.x).toBeGreaterThan(.09);
      expect(Math.hypot(spot.x, spot.z)).toBeCloseTo(ROUND_TABLE, 6);
    }
  });

  it("is free and final anywhere on the open floor", () => {
    expect(OPEN_FLOOR.length).toBeGreaterThan(20_000);
    expect(OPEN_FLOOR.filter(({ x, z }) => depth(settle(x, z)) > 1e-6).slice(0, 5)).toEqual([]);
    expect(OPEN_FLOOR.filter(moves).slice(0, 5)).toEqual([]);
  });

  it("never lets anyone walk into a wall or a piece of furniture", () => {
    // The way a walking loop uses it: small steps in every direction, from all over the room.
    let deepest = -Infinity;
    for (const start of [[0, 5], [0, -(ROUND_TABLE + .55)], [-4.5, 3], [4.5, 3], [6, -6], [-6, -5.5], [6, 5], [-5, 5]]) {
      for (let degrees = 0; degrees < 360; degrees += 5) {
        const dx = .06 * Math.cos(degrees * Math.PI / 180), dz = .06 * Math.sin(degrees * Math.PI / 180);
        let spot = settle(start[0], start[1]);
        for (let step = 0; step < 300; step++) {
          spot = settle(spot.x + dx, spot.z + dz);
          deepest = Math.max(deepest, depth(spot));
        }
      }
    }
    expect(deepest).toBeLessThan(.02);
  });

  // Regression: a tap into one of GAPS used to be pushed from one obstacle into the next for three
  // passes without checking the last push. settle(4.5, 7) ended at z = 7.57, behind the south wall
  // (7.4); settle(-7.3, 5.5) ended on top of a cask nobody jumped onto.
  it("finds free floor even for a tap into a gap too narrow to stand in", () => {
    expect(FLOOR.filter(({ x, z }) => depth(settle(x, z)) > .02).slice(0, 5)).toEqual([]);
  });
  it("is final in those gaps too, so nobody drifts while standing still", () => {
    expect(FLOOR.filter(moves).slice(0, 5)).toEqual([]);
  });
});

describe("casks", () => {
  it.each(CASKS.map((cask, i) => [i, cask] as const))("cask %i is solid on foot and a place to land after a jump", (i, cask) => {
    // From the room's side: .3 into the cask on the line to the table.
    const reach = Math.hypot(cask.x, cask.z), from = { x: cask.x * (1 - .3 / reach), z: cask.z * (1 - .3 / reach) };
    expect(settle(from.x, from.z, true)).toEqual(from);
    expect(settle(cask.x, cask.z, true)).toEqual({ x: cask.x, z: cask.z });
    const onFoot = settle(from.x, from.z);
    expect(gap(onFoot, cask)).toBeGreaterThanOrEqual(cask.r + GIRTH - 1e-6);
    expect(caskAt(onFoot.x, onFoot.z)).toBe(-1);
  });

  it("knows which cask is underfoot", () => {
    CASKS.forEach((cask, i) => {
      expect(caskAt(cask.x, cask.z)).toBe(i);
      expect(caskAt(cask.x + cask.r - .001, cask.z)).toBe(i);
      expect(caskAt(cask.x + cask.r + .001, cask.z)).not.toBe(i);
    });
    expect(caskAt(0, 5)).toBe(-1);
  });

  it("a jump passes over casks only, not over the table, the bar or a wall", () => {
    expect(Math.hypot(...Object.values(settle(1, 1, true)))).toBeCloseTo(ROUND_TABLE, 9);
    expect(settle(0, BAR.front - .4, true)).toEqual({ x: 0, z: BAR.front + GIRTH });
    expect(settle(-100, 5, true).x).toBe(ROOM.west + GIRTH);
  });
});

describe("walking to a tapped spot", () => {
  /** Distance from a point to the straight line walked between two corners. */
  function passing(a: Place, b: Place, { x, z }: Place): number {
    const dx = b.x - a.x, dz = b.z - a.z, t = ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1);
    const p = Math.max(0, Math.min(1, t));
    return Math.hypot(a.x + dx * p - x, a.z + dz * p - z);
  }
  const legs = (from: Place, path: Place[]) => path.map((corner, i) => [i ? path[i - 1] : settle(from.x, from.z), corner] as const);
  const length = (from: Place, path: Place[]) => legs(from, path).reduce((sum, [a, b]) => sum + gap(a, b), 0);
  /** The worst brush with a wall or furniture on the straight line between two corners. */
  const brush = (a: Place, b: Place) => Math.max(...Array.from({ length: 101 }, (_, i) =>
    depth({ x: a.x + (b.x - a.x) * i / 100, z: a.z + (b.z - a.z) * i / 100 })));

  it("goes straight there when nothing is in the way", () => {
    expect(findPath({ x: 5, z: 4 }, { x: 5, z: -1 })).toEqual([{ x: 5, z: -1 }]);
    expect(findPath({ x: 5, z: 4 }, { x: 5, z: 4 })).toEqual([{ x: 5, z: 4 }]);
  });

  it.each(SIZES)("gets from any of %i chairs to the mixing corner without touching the table", count => {
    for (let i = 0; i < count; i++) {
      const chair = seatSpot(i, count), path = findPath(chair, SPOTS.mix);
      expect(path.at(-1)).toEqual(settle(SPOTS.mix.x, SPOTS.mix.z));
      for (const [a, b] of legs(chair, path)) {
        expect(passing(a, b, { x: 0, z: 0 }), `chair ${i}`).toBeGreaterThan(ROUND_TABLE - .03);
      }
    }
  });

  it.each(Object.keys(SPOTS) as Spot[])("reaches the %s from every chair past all the other furniture", spot => {
    for (const count of SIZES) for (let i = 0; i < count; i++) {
      const chair = seatSpot(i, count), path = findPath(chair, SPOTS[spot]), goal = path.at(-1)!;
      expect(goal).toEqual(settle(SPOTS[spot].x, SPOTS[spot].z));
      expect(near(spot, goal.x, goal.z)).toBe(true);
      const walk = legs(chair, path);
      expect(Math.max(...walk.map(([a, b]) => brush(a, b))), `chair ${i} of ${count}`).toBeLessThan(.05);
      // Every corner is there for a reason: cutting it would mean walking into something.
      walk.slice(1).forEach(([, b], leg) => expect(brush(walk[leg][0], b), `chair ${i} of ${count}`).toBeGreaterThan(.01));
    }
  });

  it("goes around the table the short way", () => {
    const across = findPath({ x: 0, z: ROUND_TABLE + .55 }, { x: 0, z: -(ROUND_TABLE + .55) });
    expect(across.length).toBeGreaterThan(1);
    expect(length({ x: 0, z: ROUND_TABLE + .55 }, across)).toBeLessThan(Math.PI * (ROUND_TABLE + .55));
    expect(findPath({ x: ROUND_TABLE, z: 1 }, SPOTS.mix).every(corner => corner.x > 0)).toBe(true);
    expect(findPath({ x: -ROUND_TABLE, z: 1 }, { x: -2.5, z: -4.9 }).every(corner => corner.x < 0)).toBe(true);
  });

  it("stops at the edge of furniture that was tapped", () => {
    const edge = findPath({ x: 5, z: 4 }, { x: 1, z: .5 }).at(-1)!;
    expect(edge).toEqual(settle(1, .5));
    expect(Math.hypot(edge.x, edge.z)).toBeCloseTo(ROUND_TABLE, 9);
    expect(findPath({ x: 6, z: -4 }, { x: 0, z: BAR.front - 1 }).at(-1)).toEqual({ x: 0, z: BAR.front + GIRTH });
  });
});

describe("things that need someone beside them", () => {
  it("serves along the counter and allows for movement packet latency", () => {
    const { z, reach } = SPOTS.mix;
    for (const x of [BAR.west, -2, 0, 1, BAR.east]) {
      expect(near("mix", x, z + reach - .01)).toBe(true);
      expect(near("mix", x, z + reach + .01)).toBe(false);
      expect(near("mix", x, z + reach + .01, .02)).toBe(true);
      expect(near("mix", x, z + reach + .5, .4)).toBe(false);
    }
    expect(near("mix", BAR.east + reach + .01, z)).toBe(false);
  });

  it("nobody reaches the bar from their chair", () => {
    for (const count of SIZES) for (let i = 0; i < count; i++) {
      const { x, z } = seatSpot(i, count);
      expect((Object.keys(SPOTS) as Spot[]).filter(spot => near(spot, x, z))).toEqual([]);
    }
  });
});

describe("when everyone has to sit", () => {
  const seated: Record<RoomPhase, boolean> = {
    reveal: true, vote: true, mission: true, missionResult: true, assassin: true,
    lobby: false, team: false, proposalResult: false, speech: false, result: false,
  };
  it.each(Object.entries(seated) as [RoomPhase, boolean][])("%s: %s", (phase, sit) => {
    expect(mustSit(phase)).toBe(sit);
  });
});
