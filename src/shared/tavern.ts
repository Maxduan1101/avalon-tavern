export const AVATARS = ["pig", "frog", "cat", "fox", "panda", "rabbit", "shark", "owl", "dog", "goat",
  "moss", "kid", "phone", "bun", "ice", "twin"] as const;
export type Avatar = typeof AVATARS[number];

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
  dash?: boolean;
  seated: boolean;
  route?: import("./walkPlan").Route;
}

export interface TableMove extends MovePose {
  playerId: string;
}
