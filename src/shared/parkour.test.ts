import { describe, expect, it } from "vitest";
import { CASKS, DISCS, GIRTH, ROOM, SIDE_TABLES, TABLE } from "./floorPlan";
import { HOP_MS, JUMP_HEIGHT, JUMP_V, WALK_SPEED, insideRoom, step, underfoot, type Move } from "./parkour";

const rest = (x: number, z: number): Move => ({ x, z, vx: 0, vz: 0, y: 0, vy: 0, grounded: true });

describe("tavern walking physics", () => {
  it("knows the floor and the cask lids", () => {
    expect(underfoot(0, 0)).toBe(0);
    CASKS.forEach(cask => expect(underfoot(cask.x, cask.z)).toBe(cask.h));
    expect(underfoot(CASKS[0].x + CASKS[0].r + .01, CASKS[0].z)).toBe(0);
  });

  it("reaches roughly JUMP_HEIGHT and comes back down", () => {
    let m: Move = { ...rest(0, 1.5), vy: JUMP_V, grounded: false };
    let peak = 0;
    for (let i = 0; i < 240; i++) {
      m = step(m, 0, 0, 1 / 60);
      peak = Math.max(peak, m.y);
    }
    expect(peak).toBeGreaterThan(JUMP_HEIGHT * .95);
    expect(peak).toBeLessThan(JUMP_HEIGHT * 1.08);
    expect(m.y).toBe(0);
    expect(m.grounded).toBe(true);
  });

  it("can jump onto the lowest cask but not walk through it", () => {
    const cask = CASKS[0];
    // Walking straight at it from the open floor is stopped at its rim.
    let walker = rest(cask.x + 1.4, cask.z);
    for (let i = 0; i < 120; i++) walker = step(walker, -1, 0, 1 / 60);
    expect(walker.y).toBe(0);
    expect(Math.hypot(walker.x - cask.x, walker.z - cask.z)).toBeGreaterThan(cask.r);
    // Jumping from beside it lands on the lid.
    let jumper: Move = { ...rest(cask.x + cask.r + .3, cask.z), vy: JUMP_V, grounded: false };
    let landed = false;
    for (let i = 0; i < 120 && !landed; i++) {
      jumper = step(jumper, -1, 0, 1 / 60);
      if (jumper.grounded && jumper.y > 0) landed = true;
    }
    expect(landed).toBe(true);
    expect(jumper.y).toBe(cask.h);
  });

  it.each([20, 60, 120])("keeps the same airtime and peak at %i fps", fps => {
    let m: Move = { ...rest(5, 0), vy: JUMP_V, grounded: false };
    const half = HOP_MS / 2000;
    const frames = Math.ceil(half * fps);
    for (let i = 0; i < frames; i++) m = step(m, 0, 0, half / frames);
    expect(m.y).toBeCloseTo(JUMP_HEIGHT, 6);
    for (let i = 0; i < frames; i++) m = step(m, 0, 0, half / frames);
    expect(m).toEqual(rest(5, 0));
  });

  it("can stand still after landing on each lid", () => {
    for (const { x, z, h } of CASKS) {
      let m = { ...rest(x, z), y: h + .1, grounded: false };
      for (let i = 0; i < 90; i++) m = step(m, 0, 0, 1 / 60);
      expect(m).toEqual({ ...rest(x, z), y: h });
    }
  });

  it("blocks a direct jump through the side of a tall cask", () => {
    const cask = CASKS[2];
    let m: Move = { ...rest(cask.x, cask.z - 1.5), vy: JUMP_V, grounded: false };
    for (let i = 0; i < 60; i++) m = step(m, 0, 1, 1 / 60);
    expect(m.z).toBeLessThan(cask.z - cask.r);
    expect(m.y).toBe(0);
    expect(m.vz).toBeCloseTo(0);
  });

  it.each([WALK_SPEED / 2, WALK_SPEED])("walks at the requested pace of %f world units per second", speed => {
    let m = rest(-4.5, -TABLE.seat - 1.5), settled = 0;
    for (let i = 0; i < 90; i++) {
      m = step(m, 1, 0, 1 / 60, speed);
      if (i === 29) settled = m.x;
    }
    expect(m.vx).toBeCloseTo(speed, 2);
    expect(m.x - settled).toBeCloseTo(speed, 1);
  });

  it("slides along walls and cannot leave the room", () => {
    let m = rest(ROOM.east - 1, 0);
    for (let i = 0; i < 240; i++) m = step(m, 1, -.4, 1 / 60);
    expect(insideRoom(m.x, m.z)).toBe(true);
    expect(m.x).toBeLessThanOrEqual(ROOM.east);
    expect(m.z).toBeLessThan(0);
  });

  it("keeps the other tables and their chairs solid, even during a jump", () => {
    const east = SIDE_TABLES.find(table => table.x > 0 && Math.abs(table.z) < TABLE.radius)!;
    const obstacle = DISCS.find(disc => disc.x === east.x && disc.z === east.z)!;
    const edge = east.x - obstacle.r - GIRTH;
    let m = { ...rest(edge - 1, east.z), vy: JUMP_V, grounded: false };
    for (let i = 0; i < 60; i++) {
      m = step(m, 1, 0, 1 / 60);
      expect(m.x).toBeLessThanOrEqual(edge + .001);
    }
    expect(m.x).toBeCloseTo(edge);
    expect(m.grounded).toBe(true);
  });

  it("keeps the table solid", () => {
    let m = rest(0, TABLE.seat);
    for (let i = 0; i < 240; i++) m = step(m, 0, -1, 1 / 60);
    expect(Math.hypot(m.x, m.z)).toBeGreaterThan(TABLE.radius);
  });
});
