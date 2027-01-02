export const AVATARS = ["moss", "kid", "phone", "bun", "ice", "penguin", "snowcat", "rose", "blush"] as const;
export type Avatar = typeof AVATARS[number];
export const DEFAULT_AVATAR: Avatar = "penguin";

// Old saves and stored browser choices can outlive a costume change.
const retired = new Set(["pig", "frog", "cat", "fox", "panda", "rabbit", "shark", "owl", "dog", "goat"]);
export function normalizeAvatar(value: unknown): Avatar | undefined {
  if (typeof value !== "string") return undefined;
  if (value === "twin") return "penguin";
  if (retired.has(value)) return "moss";
  return AVATARS.find(avatar => avatar === value);
}

export function avatarForSeat(position: number): Avatar {
  return AVATARS[position % AVATARS.length];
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

/** Normalized stage coordinates. A jump is a one-shot event, never replayed. */
export interface MovePose {
  x: number;
  y: number;
  jump: boolean;
  seated: boolean;
  route?: import("./walkPlan").Route;
}

export interface TableMove extends MovePose {
  playerId: string;
}
