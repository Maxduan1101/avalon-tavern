import type { MovePose } from "./tavern";

export type Point = { x: number; y: number };
export type Route = Point & { ms: number; circle: boolean };
export interface WalkPlan { origin: Point; target: Route; at: number }

// Positions are in thousandths of the play area, not screen pixels. A keyboard
// ray may extend outside the room. Both screens project it onto the same edge.
export type WalkPacket = [number, number, number] | [number, number, number, number, number, number];
export const MAX_TRAVEL_MS = 2500;
const unit = (n: number) => Math.max(0, Math.min(1, n));

export function inBounds(x: number, y: number): Point {
  const d = Math.max(1, Math.hypot(x - .5, y - .5) / .495);
  return { x: .5 + (x - .5) / d, y: .5 + (y - .5) / d };
}

export function along(plan: WalkPlan, now: number): Point {
  const { origin, target, at } = plan;
  const p = unit((now - at) / target.ms);
  const x = origin.x + (target.x - origin.x) * p;
  const y = origin.y + (target.y - origin.y) * p;
  return target.circle ? inBounds(x, y) : { x: unit(x), y: unit(y) };
}

export function encodeWalk(pose: MovePose): WalkPacket {
  const flags = Number(pose.jump) + 2 * Number(pose.seated);
  const x = Math.round(pose.x * 1000), y = Math.round(pose.y * 1000);
  const to = pose.route;
  if (!to || pose.seated) return [x, y, flags];
  return [x, y, flags + 4 * Number(to.circle) + (pose.dash ? 8 : 0), Math.round(to.x * 1000), Math.round(to.y * 1000), Math.round(to.ms)];
}

export function decodeWalk(packet: WalkPacket): MovePose {
  const [x, y, flags] = packet;
  const pose: MovePose = { x: x / 1000, y: y / 1000, jump: !!(flags & 1), seated: !!(flags & 2) };
  if (packet.length === 6) {
    if (flags & 8) pose.dash = true;
    pose.route = { x: packet[3] / 1000, y: packet[4] / 1000, ms: packet[5], circle: !!(flags & 4) };
  }
  return pose;
}
