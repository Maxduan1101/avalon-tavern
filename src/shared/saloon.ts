import { z } from "zod";
import { POURS, type Kick } from "./drinks";

/** A personal glass. Partial mixes stay at the counter until the third measure. */
export interface CupState { mix: number[]; left: number }

export interface TableScene {
  cups: Record<string, CupState>;
  revision: number;
}

/** Only completed actions cross the wire. Picking up and tipping the bottle are local. */
export const sceneOpSchema = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("pour"), pour: z.int().min(0).lt(POURS.length) }),
  z.strictObject({ op: z.literal("sip") }),
  z.strictObject({ op: z.literal("put") }),
]);
export type SceneOp = z.infer<typeof sceneOpSchema>;

export type SceneEcho =
  | { k: "cup"; playerId: string; cup: CupState | null }
  | { k: "pour"; playerId: string; pour: number }
  | { k: "sip"; playerId: string; left: number; kick: Kick; color: number; mix: number[] };

export const SCENE_COOLDOWN_MS = 220;
export const SIP_COOLDOWN_MS = 900;
