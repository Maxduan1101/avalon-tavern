import { CASKS, GIRTH, ROOM, TABLE, caskAt, settle } from "./floorPlan";

/** Movement timing shared by the client simulation and its tests. */
export const HOP_MS = 560;
/** Table top height, where a card rests and a hand reaches over. */
export const DECK = TABLE.top;

/** World units per second. The packet coordinate span is independent of walking speed. */
export const WALK_SPEED = 5.2;
export const JUMP_HEIGHT = .92;
// Keep the physical arc in sync with the hop seen by other players at any frame rate.
const hopSeconds = HOP_MS / 1000;
const gravity = 8 * JUMP_HEIGHT / (hopSeconds * hopSeconds);
export const JUMP_V = gravity * hopSeconds / 2;

/** Height of whatever is underfoot: a cask lid when standing on one, else the floor. */
export function underfoot(x: number, z: number): number {
  const cask = caskAt(x, z);
  return cask < 0 ? 0 : CASKS[cask].h;
}

export type Move = { x: number; z: number; vx: number; vz: number; y: number; vy: number; grounded: boolean };

/** Advance one step in world units. Only a jump high enough to clear a lid can land on it. */
export function step(m: Move, wishX: number, wishZ: number, dt: number, speed = WALK_SPEED): Move {
  const len = Math.hypot(wishX, wishZ);
  const tx = len > 0 ? wishX / len * speed : 0, tz = len > 0 ? wishZ / len * speed : 0;
  const blend = 1 - Math.exp(-dt * 14);
  let vx = m.vx + (tx - m.vx) * blend, vz = m.vz + (tz - m.vz) * blend;
  const nx = m.x + vx * dt, nz = m.z + vz * dt;
  const y = m.y + (m.vy - gravity * dt / 2) * dt;
  const elevated = !m.grounded || m.y > 0;
  let { x, z } = settle(nx, nz, elevated);
  if (elevated) {
    // The floor solver ignores all barrels in the air. Restore only those sides
    // that are higher than our feet; a supporting lid must stay walkable.
    for (const cask of CASKS) {
      if (Math.max(y, m.y) >= cask.h) continue;
      const dx = x - cask.x, dz = z - cask.z, d = Math.hypot(dx, dz);
      const radius = cask.r + GIRTH;
      if (d >= radius) continue;
      const scale = radius / (d || 1);
      ({ x, z } = settle(cask.x + dx * scale, cask.z + dz * scale, true));
    }
  }
  // Drop only the velocity into the wall, retaining the tangential slide.
  const dx = x - nx, dz = z - nz, correction = dx * dx + dz * dz;
  if (correction > 1e-10) {
    const into = Math.min(0, (vx * dx + vz * dz) / correction);
    vx -= dx * into;
    vz -= dz * into;
  }
  const top = underfoot(x, z);
  const grounded = y <= top + 1e-8 && m.vy - gravity * dt <= 0;
  return { x, z, vx, vz, y: grounded ? top : y, vy: grounded ? 0 : m.vy - gravity * dt, grounded };
}

export const insideRoom = (x: number, z: number) =>
  x >= ROOM.west + .2 && x <= ROOM.east - .2 && z >= ROOM.north + .2 && z <= ROOM.south - .2;
