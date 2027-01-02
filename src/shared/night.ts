import type { RoleKey } from "./game";
import { evilRole, type HouseRuleId } from "./houseRules";

/**
 * The opening night, hosted by the raven behind the bar.
 *
 * Everyone looks at their card, then everyone lowers their head. The raven
 * calls one group at a time and a called player raises their own head. They see
 * candles burning in front of the people they should know, once. Nothing about
 * who was called or what they saw ever reaches another player's screen.
 */
export const NIGHT_STEPS = ["peek", "bow", "evil", "gun", "merlin", "percival", "kin", "together", "dawn"] as const;
export type NightStep = typeof NIGHT_STEPS[number];
/** Candle colours carry the meaning: red is evil, blue may be Merlin, gold is a friend. */
export type Flame = "red" | "blue" | "gold";

/** Generous limits, so one distracted friend never blocks the whole table. */
export const PEEK_MS = 45_000;
export const BOW_MS = 15_000;
export const CALL_MS = 10_000;
export const LOOK_MS = 6_500;
export const TAKE_MS = 7_000;
export const DAWN_MS = 5_000;

export interface NightPlayer { id: string; role: RoleKey }
/** Who each plain villager recognises. Empty unless a house rule says so. */
export type Kin = Readonly<Record<string, readonly string[]>>;
export interface NightSight { flame: Flame; lit: string[] }

export const calledStep = (step: NightStep) => step !== "peek" && step !== "bow" && step !== "dawn";

/** Oberon neither knows nor is known, so he sleeps through this call. */
const conspirator = (role: RoleKey) => evilRole(role) && role !== "oberon";

/** Built only from public facts: the roles in play and the rules on the board. */
export function nightPlan(roles: readonly RoleKey[], house: readonly HouseRuleId[]): NightStep[] {
  if (house.includes("quickNight")) return ["peek", "bow", "together", "dawn"];
  const steps: NightStep[] = ["peek", "bow"];
  if (roles.filter(conspirator).length > 1) steps.push("evil");
  if (roles.includes("assassin")) steps.push("gun");
  if (roles.includes("merlin")) steps.push("merlin");
  if (roles.includes("percival")) steps.push("percival");
  // One villager has nobody to recognise, and a call nobody answers would leak that.
  if ((house.includes("kin") || house.includes("kinAll")) && roles.filter(role => role === "servant").length >= 2) steps.push("kin");
  return [...steps, "dawn"];
}

/** What this role learns at night, or null when there is nothing to see. */
export function nightSight(me: NightPlayer, players: readonly NightPlayer[], kin: Kin): NightSight | null {
  const pick = (test: (player: NightPlayer) => boolean) => players.filter(test).map(player => player.id);
  if (me.role === "merlin") return { flame: "red", lit: pick(p => evilRole(p.role) && p.role !== "mordred") };
  if (me.role === "percival") return { flame: "blue", lit: pick(p => p.role === "merlin" || p.role === "morgana") };
  if (conspirator(me.role)) return { flame: "red", lit: pick(p => p.id !== me.id && conspirator(p.role)) };
  const friends = me.role === "servant" ? kin[me.id] : undefined;
  return friends?.length ? { flame: "gold", lit: [...friends] } : null;
}

export function isCalled(step: NightStep, role: RoleKey): boolean {
  switch (step) {
    case "evil": return conspirator(role);
    case "gun": return role === "assassin";
    case "merlin": return role === "merlin";
    case "percival": return role === "percival";
    case "kin": return role === "servant";
    case "together": return true;
    default: return false;
  }
}

/**
 * Each villager draws independently, so with three or more the recognition can
 * be one-sided. `random` must be unpredictable and return values in [0, 1).
 */
export function drawKin(players: readonly NightPlayer[], house: readonly HouseRuleId[], random: () => number): Record<string, string[]> {
  const everyone = house.includes("kinAll");
  if (!everyone && !house.includes("kin")) return {};
  const villagers = players.filter(player => player.role === "servant");
  if (villagers.length < 2) return {};
  return Object.fromEntries(villagers.map(me => {
    const others = villagers.filter(player => player.id !== me.id).map(player => player.id);
    return [me.id, everyone ? others : [others[Math.floor(random() * others.length)]]];
  }));
}
