import type { MovePose } from "./tavern";

export type Point = { x: number; y: number };
export type Route = Point & { ms: number };
export interface WalkPlan { origin: Point; target: Route; at: number }

// Positions are thousandths of the floor square in floorPlan.ts. The walker's
// own screen has already cut the route short at walls and furniture, so every
// other screen can replay it as a straight line.
export type WalkPacket = [number, number, number] | [number, number, number, number, number, number];
export const MAX_TRAVEL_MS = 2500;
const unit = (n: number) => Math.max(0, Math.min(1, n));

export function along(plan: WalkPlan, now: number): Point {
  const { origin, target, at } = plan;
  const p = unit((now - at) / target.ms);
  return { x: unit(origin.x + (target.x - origin.x) * p), y: unit(origin.y + (target.y - origin.y) * p) };
}

const thousandth = (n: number) => Math.round(unit(n) * 1000);

export function encodeWalk(pose: MovePose): WalkPacket {
  const flags = pose.flying && !pose.seated ? 4 : Number(pose.jump) + 2 * Number(pose.seated);
  const x = thousandth(pose.x), y = thousandth(pose.y), to = pose.route;
  if (!to || pose.seated) return [x, y, flags];
  return [x, y, flags, thousandth(to.x), thousandth(to.y), Math.round(to.ms)];
}

export function decodeWalk(packet: WalkPacket): MovePose {
  const [x, y, flags] = packet;
  const pose: MovePose = { x: x / 1000, y: y / 1000, jump: !!(flags & 1), seated: !!(flags & 2) };
  if (flags === 4) pose.flying = true;
  if (packet.length === 6) pose.route = { x: packet[3] / 1000, y: packet[4] / 1000, ms: packet[5] };
  return pose;
}
