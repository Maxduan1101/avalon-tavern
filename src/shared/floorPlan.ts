import type { RoomPhase } from "./game";
import type { Point } from "./walkPlan";

/**
 * The tavern floor, in world units with the table on the origin.
 * One unit is about 60 cm. North (-z) is the bar, west (-x) the booths,
 * east the snowy woods, south the front door.
 *
 * Both sides read this file: the browser builds and walks the room from it, the
 * server checks that someone really stands where a prop is before it works.
 */
export const ROOM = { west: -15.8, east: 15.8, north: -12.3, south: 14.5, height: 7.8 } as const;
export const TABLE = { radius: 3.25, top: 1.16, seat: 3.87 } as const;
export const BAR = { west: -6.6, east: 6.6, front: -8.2, back: -9.55, top: 1.32 } as const;
export const DOOR = { x: 0, z: ROOM.south - .8 } as const;

/** Packets carry thousandths of this square, so a step is about 2 cm. */
export const SPAN = 34;
export const toWorld = (p: Point) => ({ x: (p.x - .5) * SPAN, z: (p.y - .5) * SPAN });
export const toUnit = (x: number, z: number): Point => ({ x: x / SPAN + .5, y: z / SPAN + .5 });

/** Seat 0 has its back to the bar. Everyone shares this order, clockwise from above. */
export function seatSpot(index: number, count: number, radius: number = TABLE.seat) {
  const angle = 2 * Math.PI * index / count;
  return { x: radius * Math.sin(angle), z: -radius * Math.cos(angle), angle };
}

/** Radius that keeps a walker's shoulders out of walls and furniture. */
export const GIRTH = .42;
export interface Disc { x: number; z: number; r: number }
export interface Box { x0: number; x1: number; z0: number; z1: number }

/** Casks by the cellar wall. They can be jumped onto, which nothing advertises. */
export const CASKS = [
  { x: -12.3, z: 12.5, r: .64, h: .52 },
  { x: -13.9, z: 12.35, r: .68, h: .98 },
  { x: -14.2, z: 10.75, r: .66, h: 1.42 },
] as const;

/** Table centres and the chair envelope are shared by rendering, routing and walking. */
export const SIDE_TABLES = [
  { x: -10.6, z: -7.6 }, { x: 10.6, z: -7.6 },
  { x: -8.9, z: -.6 }, { x: 9.2, z: -.4 },
  { x: -11.4, z: 6.4 }, { x: 11.1, z: 7.8 },
  { x: -4.6, z: 8.9 }, { x: 4.4, z: 9.2 },
] as const;
export const DISCS: readonly Disc[] = [
  { x: 0, z: 0, r: TABLE.seat + .58 },
  ...SIDE_TABLES.map(place => ({ ...place, r: 2.12 })),
  { x: 3.5, z: ROOM.south - .82, r: .38 },
];
export const BOXES: readonly Box[] = [
  { x0: BAR.west - .1, x1: BAR.east + .1, z0: ROOM.north, z1: BAR.front },
];
const furniture = [...DISCS, ...CASKS];

export const SPOTS = { mix: { x: 1.5, z: BAR.front + .5, reach: 1.22 } } as const;
export type Spot = keyof typeof SPOTS;

/** Reach the nearest point along the counter, allowing for the last movement packet. */
export function near(spot: Spot, x: number, z: number, slack = 0): boolean {
  const target = SPOTS[spot];
  return Math.hypot(x - clamp(x, BAR.west, BAR.east), z - target.z) <= target.reach + slack;
}

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

/** Cask under this point, or -1. Only someone who jumped can be up there. */
export const caskAt = (x: number, z: number) =>
  CASKS.findIndex(cask => Math.hypot(x - cask.x, z - cask.z) <= cask.r);

/** The walls and back bar remain solid even above the tables. */
export function airspace(x: number, z: number): { x: number; z: number } {
  x = clamp(x, ROOM.west + GIRTH, ROOM.east - GIRTH);
  z = clamp(z, ROOM.north + GIRTH, ROOM.south - GIRTH);
  for (const box of BOXES) {
    const x0 = box.x0 - GIRTH, x1 = box.x1 + GIRTH, z0 = box.z0 - GIRTH, z1 = box.z1 + GIRTH;
    if (x <= x0 || x >= x1 || z <= z0 || z >= z1) continue;
    // Leave through the closest side that is still inside the room.
    const exits = [
      { cost: x - x0, x: x0, z, open: x0 > ROOM.west + GIRTH },
      { cost: x1 - x, x: x1, z, open: x1 < ROOM.east - GIRTH },
      { cost: z - z0, x, z: z0, open: z0 > ROOM.north + GIRTH },
      { cost: z1 - z, x, z: z1, open: z1 < ROOM.south - GIRTH },
    ].filter(exit => exit.open).sort((a, b) => a.cost - b.cost);
    ({ x, z } = exits[0]);
  }
  return { x, z };
}

function push(x: number, z: number, climbing: boolean): { x: number; z: number } {
  ({ x, z } = airspace(x, z));
  for (const disc of climbing ? DISCS : furniture) {
    const r = disc.r + GIRTH, dx = x - disc.x, dz = z - disc.z, d = Math.hypot(dx, dz);
    if (d >= r) continue;
    const nx = d < 1e-6 ? 0 : dx / d, nz = d < 1e-6 ? 1 : dz / d;
    x = disc.x + nx * r;
    z = disc.z + nz * r;
  }
  return { x, z };
}

/** How deep a point stands in walls or furniture. Zero or less is free floor. */
function depth(x: number, z: number, climbing: boolean): number {
  let value = Math.max(ROOM.west - x, x - ROOM.east, ROOM.north - z, z - ROOM.south);
  for (const box of BOXES) value = Math.max(value, Math.min(x - box.x0, box.x1 - x, z - box.z0, box.z1 - z));
  for (const d of climbing ? DISCS : furniture) value = Math.max(value, d.r - Math.hypot(x - d.x, z - d.z));
  return value + GIRTH;
}

/** Pushes until nothing moves, so a spot found here is a spot the walker stays at. */
function converge(x: number, z: number, climbing: boolean): { x: number; z: number; settled: boolean } {
  let p = { x, z };
  for (let pass = 0; pass < 24; pass++) {
    const next = push(p.x, p.z, climbing);
    if (Math.hypot(next.x - p.x, next.z - p.z) < 1e-12) return { ...next, settled: depth(next.x, next.z, climbing) <= .02 };
    p = next;
  }
  return { ...p, settled: false };
}

let freeFloor: { x: number; z: number }[] | undefined;

const cell = .4;
const columns = Math.round((ROOM.east - ROOM.west) / cell) + 1;
const rows = Math.round((ROOM.south - ROOM.north) / cell) + 1;
const center = (index: number) => ({ x: ROOM.west + (index % columns) * cell, z: ROOM.north + Math.floor(index / columns) * cell });

/** Nearest open floor that holds still under `push`, for taps into gaps too narrow to stand in. */
function nearestFree(x: number, z: number): { x: number; z: number } {
  freeFloor ??= Array.from({ length: columns * rows }, (_, i) => center(i))
    .map(point => converge(point.x, point.z, false))
    .filter(point => point.settled)
    .map(point => ({ x: point.x, z: point.z }));
  let best = freeFloor[0], distance = Infinity;
  for (const point of freeFloor) {
    const d = Math.hypot(point.x - x, point.z - z);
    if (d < distance) { best = point; distance = d; }
  }
  return best;
}

/**
 * Nearest free position. Walking into furniture slides along it instead of
 * sticking. `climbing` lets a jump pass over the casks.
 */
export function settle(x: number, z: number, climbing = false): { x: number; z: number } {
  const first = converge(x, z, climbing);
  if (first.settled) return { x: first.x, z: first.z };
  const base = nearestFree(x, z);
  const last = converge(base.x, base.z, climbing);
  return { x: last.x, z: last.z };
}

const isFree = (x: number, z: number) => depth(x, z, false) < .01;
let open: boolean[] | undefined;

function clear(a: { x: number; z: number }, b: { x: number; z: number }): boolean {
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / .16);
  for (let i = 1; i < steps; i++) {
    if (!isFree(a.x + (b.x - a.x) * i / steps, a.z + (b.z - a.z) * i / steps)) return false;
  }
  return true;
}

/** Corner points from one free spot to another, so a tap walks around the table. */
export function findPath(from: { x: number; z: number }, to: { x: number; z: number }): { x: number; z: number }[] {
  const start = settle(from.x, from.z), goal = settle(to.x, to.z);
  if (clear(start, goal)) return [goal];
  open ??= Array.from({ length: columns * rows }, (_, i) => isFree(center(i).x, center(i).z));
  const nearest = (p: { x: number; z: number }) => {
    let best = -1, distance = Infinity;
    for (let i = 0; i < open!.length; i++) {
      if (!open![i]) continue;
      const c = center(i), d = Math.hypot(c.x - p.x, c.z - p.z);
      if (d < distance) { best = i; distance = d; }
    }
    return best;
  };
  const first = nearest(start), last = nearest(goal);
  // A few hundred cells: a plain frontier scan is fast enough for one tap.
  const cost = new Map([[first, 0]]), parent = new Map<number, number>(), frontier = new Set([first]), closed = new Set<number>();
  const end = center(last);
  while (frontier.size) {
    let current = -1, score = Infinity;
    for (const i of frontier) {
      const c = center(i), estimate = cost.get(i)! + Math.hypot(c.x - end.x, c.z - end.z);
      if (estimate < score) { current = i; score = estimate; }
    }
    if (current === last) break;
    frontier.delete(current);
    closed.add(current);
    const column = current % columns, row = Math.floor(current / columns);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const c = column + dx, r = row + dz, next = r * columns + c;
      if (c < 0 || r < 0 || c >= columns || r >= rows || !open[next] || closed.has(next)) continue;
      const total = cost.get(current)! + Math.hypot(dx, dz);
      if (total >= (cost.get(next) ?? Infinity)) continue;
      cost.set(next, total);
      parent.set(next, current);
      frontier.add(next);
    }
  }
  const trail = [goal];
  for (let i: number | undefined = last; i !== undefined; i = parent.get(i)) trail.unshift(center(i));
  trail.unshift(start);
  // Pull the string tight: drop every corner the walker can see past.
  const path: { x: number; z: number }[] = [];
  for (let i = 0; i < trail.length - 1;) {
    let j = trail.length - 1;
    while (j > i + 1 && !clear(trail[i], trail[j])) j--;
    path.push(trail[j]);
    i = j;
  }
  return path;
}

/**
 * Talking is free time. Anything secret or decisive happens with everyone in
 * their own chair, so the server calls the room back and nobody can stand up.
 */
export function mustSit(phase: RoomPhase): boolean {
  return phase === "reveal" || phase === "vote" || phase === "mission" || phase === "missionResult" || phase === "assassin";
}
