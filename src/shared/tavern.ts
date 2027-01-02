export const HOUSE_AVATARS = ["moss", "kid", "phone", "bun", "ice", "penguin", "snowcat", "rose", "blush"] as const;
export const ANIMALS = ["pig","fox","dog","goat","rabbit","shark"] as const;
export type Animal = typeof ANIMALS[number];
export type HouseAvatar = typeof HOUSE_AVATARS[number];
export const AVATARS = [...HOUSE_AVATARS,...ANIMALS] as const;
export const isAnimal = (id: Avatar): id is Animal => (ANIMALS as readonly string[]).includes(id);
export type Avatar = typeof AVATARS[number];
export const DEFAULT_AVATAR: Avatar = "penguin";

// Old saves and stored browser choices can outlive a costume change.
const retired = new Set(["frog","cat","panda","owl","forest","frost","cloud","peony","nocturne","bubble","honey"]);
export function normalizeAvatar(value: unknown): Avatar | undefined {
  if (typeof value !== "string") return undefined;
  if (value === "twin") return "penguin";
  if (retired.has(value)) return "moss";
  return AVATARS.find(avatar => avatar === value);
}

export function avatarForSeat(position: number): Avatar {
  return HOUSE_AVATARS[position % HOUSE_AVATARS.length];
}

export const GESTURES = ["fart", "dice"] as const;
export type Gesture = typeof GESTURES[number];
export const GESTURE_COOLDOWN_MS = 1500;

export interface TableGesture {
  playerId: string;
  gesture: Gesture;
  /** Only present on a die roll, generated once by the server for the whole table. */
  value?: number;
}

/** Cosmetic, seat-relative only. Never part of a room snapshot or a vote. */
export interface HeadPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  wave: number;
  mouth: number;
}
export interface HeadEvent { playerId: string; pose: HeadPose }
export const MAX_REACH = 5.85;
export const headAllowed = (phase: import("./game").RoomPhase) =>
  phase !== "reveal" && phase !== "assassin" && phase !== "result";

/** Normalized stage coordinates. A jump is a one-shot event, never replayed. */
export interface MovePose {
  x: number;
  y: number;
  jump: boolean;
  flying?: boolean;
  seated: boolean;
  route?: import("./walkPlan").Route;
}

export interface TableMove extends MovePose {
  playerId: string;
}
