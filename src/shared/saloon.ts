import { z } from "zod";
import { POURS, type DrinkEffects, type Kick, type Seal } from "./drinks";
import { FIXTURES } from "./fixtures";

export interface CupState { mix: number[]; left: number; seal?: Seal }
export type RestingGlass = { id:number; x:number; z:number; cup:CupState };
export interface TableScene {
  cups: Record<string, CupState>;
  effects?: Record<string, DrinkEffects>;
  placed?: RestingGlass[];
  /** Active fixture ids. Omitted for the default lighting, [] for all off and closed. */
  fixtures?: number[];
  revision: number;
}

/** Send the desired state once. Animations and aiming stay local. */
export const sceneOpSchema = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("glass") }),
  z.strictObject({ op: z.literal("pour"), pour: z.int().min(0).lt(POURS.length) }),
  z.strictObject({ op: z.literal("sip") }),
  z.strictObject({ op: z.literal("put") }),
  z.strictObject({ op: z.literal("place"), x:z.number().finite(), z:z.number().finite() }),
  z.strictObject({ op: z.literal("collect"), id:z.int().positive() }),
  z.strictObject({ op: z.literal("fixture"), id: z.int().min(0).lt(FIXTURES.length), on: z.boolean() }),
]);
export type SceneOp = z.infer<typeof sceneOpSchema>;

export type SceneEcho =
  | { k: "fixture"; playerId: string; id: number; on: boolean }
  | { k: "cup"; playerId: string; cup: CupState | null }
  | { k: "pour"; playerId: string; pour: number }
  | { k: "place"; playerId: string; glass: RestingGlass }
  | { k: "collect"; playerId: string; id:number; cup:CupState }
  | { k: "sip"; playerId: string; left: number; kick: Kick; color: number; mix: number[]; effects: DrinkEffects };

export const SCENE_COOLDOWN_MS = 220;
export const SIP_COOLDOWN_MS = 900;
