import { DOOR, ROOM, SIDE_TABLES } from "./floorPlan";

export interface Fixture {
  readonly id: number;
  readonly kind: "window" | "main" | "lantern" | "door";
  readonly x: number;
  readonly z: number;
  /** Inward normal is local +Z. */
  readonly rotation: number;
  readonly width: number;
  readonly height: number;
  readonly sill: number;
  readonly reach: number;
}

// Stable ids travel on the wire. The wall cutouts, moving parts and reach
// checks all use the same coordinates. Room occupants stay inside the sill.
const windows: Fixture[] = [-8, 0, 8].flatMap((z, row) => ([-1, 1] as const).map((side, i) => ({
  id: row * 2 + i, kind: "window", x: side < 0 ? ROOM.east - .04 : ROOM.west + .04,
  z, rotation: side * Math.PI / 2, width: 3.78, height: 3.43, sill: 1.38, reach: 2.32,
})));
for (const [i, x] of [-9.8, -5.8, 5.8, 9.8].entries()) {
  windows.push({ id: 6 + i, kind: "window", x, z: ROOM.south - .05, rotation: Math.PI,
    width: 3.12, height: 3.28, sill: 1.41, reach: 2.16 });
}

export const MAIN_SWITCH: Fixture = {
  id: 10, kind: "main", x: -2.28, z: ROOM.south - .12, rotation: Math.PI,
  width: .46, height: 2.42, sill: 1.68, reach: 1.9,
};
export const LANTERNS = SIDE_TABLES.map<Fixture>(({ x, z }, i) => ({
  id: 11 + i, kind: "lantern", x: x-.36, z: z-.36, rotation: 0,
  width: .3, height: .64, sill: 1.136, reach: 3.24,
}));
export const FRONT_DOOR: Fixture = {
  id: 19, kind: "door", x: DOOR.x, z: ROOM.south - .08, rotation: Math.PI,
  width: 2.42, height: 3.68, sill: 0, reach: 2.15,
};
export const FIXTURES: readonly Fixture[] = [...windows, MAIN_SWITCH, ...LANTERNS, FRONT_DOOR];
export const DEFAULT_FIXTURES: readonly number[] = [MAIN_SWITCH.id];

export function canReachFixture(id: number, x: number, z: number, slack = 0): boolean {
  const prop = FIXTURES[id];
  return !!prop && Math.hypot(prop.x - x, prop.z - z) <= prop.reach + slack;
}

/** Resolve overlapping reach zones, especially where the door meets the switch. */
export function nearestFixture(x: number, z: number): Fixture | undefined {
  let nearest: Fixture | undefined, best = Infinity;
  for (const f of FIXTURES) {
    const d = Math.hypot(x - f.x, z - f.z);
    if (d <= f.reach && d < best) { nearest = f; best = d; }
  }
  return nearest;
}
