import { z } from "zod";
import { ROLE_DEFS, type RoleKey } from "./game";

/**
 * House rules a host can chalk up before a match.
 *
 * A rule only says what it needs from the table and which narrower rules it
 * already covers. Nobody has to know every combination: `settleHouse` turns
 * whatever was ticked into a set that cannot contradict itself. The server
 * settles it again when the match starts, so a stale page cannot sneak in a
 * combination the board would have crossed out.
 */
export const HOUSE_RULE_IDS = ["kin", "kinAll", "quickDraw", "notes", "secretBallot", "quickNight"] as const;
export type HouseRuleId = typeof HOUSE_RULE_IDS[number];
export const houseSchema = z.array(z.enum(HOUSE_RULE_IDS)).max(HOUSE_RULE_IDS.length);

/** What a rule may look at. Kept narrow so rules stay independent of the room. */
export interface HouseTable { roles: readonly RoleKey[] }

export interface HouseRule {
  name: string;
  blurb: string;
  /** Returns the reason this rule cannot apply at this table. */
  needs?: (table: HouseTable) => string | null;
  /** Rules that say less than this one. Both on means this one counts. */
  covers?: readonly HouseRuleId[];
}

const plain = (table: HouseTable) => table.roles.filter(role => role === "servant").length;

export const HOUSE_RULES: Record<HouseRuleId, HouseRule> = {
  kin: {
    name: "平民互认",
    blurb: "每位平民夜里额外认出一位随机的其他平民。六人局的两位平民可以互保。",
    needs: table => plain(table) < 2 ? "至少要有两位平民" : null,
  },
  kinAll: {
    name: "平民一家",
    blurb: "所有平民夜里互相认识。",
    needs: table => plain(table) < 3 ? "至少要有三位平民，两位时与「平民互认」相同" : null,
    covers: ["kin"],
  },
  quickDraw: {
    name: "随时掏枪",
    blurb: "刺客想好了就能掏枪，不必等到终局。打中梅林立刻获胜，打错当场炸膛。",
    needs: table => table.roles.includes("assassin") ? null : "本局没有刺客",
  },
  notes: {
    name: "留张小抄",
    blurb: "看自己的牌时，能再看到夜里见过的人。默认关闭，全凭记性。",
  },
  secretBallot: {
    name: "暗票",
    blurb: "表决只公布赞成和反对的票数，不公布谁投了什么。",
  },
  quickNight: {
    name: "速夜",
    blurb: "所有人同时睁眼，各看各的烛火。每个人确认看完后天亮。",
  },
};

export const DEFAULT_HOUSE: HouseRuleId[] = ["kin", "quickDraw"];

export interface SettledHouse {
  active: HouseRuleId[];
  dropped: { id: HouseRuleId; because: string }[];
}

/** Order of the input never matters, and settling twice changes nothing. */
export function settleHouse(table: HouseTable, asked: readonly HouseRuleId[]): SettledHouse {
  const dropped: SettledHouse["dropped"] = [];
  const possible = HOUSE_RULE_IDS.filter(id => {
    if (!asked.includes(id)) return false;
    const because = HOUSE_RULES[id].needs?.(table);
    if (because) dropped.push({ id, because });
    return !because;
  });
  const active = possible.filter(id => {
    const wider = possible.find(other => HOUSE_RULES[other].covers?.includes(id));
    if (wider) dropped.push({ id, because: `已包含在「${HOUSE_RULES[wider].name}」里` });
    return !wider;
  });
  return { active, dropped };
}

export const evilRole = (role: RoleKey) => ROLE_DEFS[role].side === "evil";
