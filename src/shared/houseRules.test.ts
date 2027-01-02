import { describe, expect, it } from "vitest";
import { ROLE_DEFS, type RoleKey } from "./game";
import { DEFAULT_HOUSE, HOUSE_RULES, HOUSE_RULE_IDS, evilRole, houseSchema, settleHouse, type HouseRuleId } from "./houseRules";
import { profile, type Preset } from "./tableProfile";

/** A table with this many plain villagers beside the named roles. */
const cast = (villagers: number, ...named: RoleKey[]): RoleKey[] => [...named, ...Array<RoleKey>(villagers).fill("servant")];
const settle = (roles: readonly RoleKey[], ...asked: HouseRuleId[]) => settleHouse({ roles }, asked);

const TABLES: [string, RoleKey[]][] = [
  ["one villager", cast(1, "merlin", "percival", "assassin", "morgana")],
  ["two villagers", cast(2, "merlin", "assassin", "minion")],
  ["three villagers", cast(3, "merlin", "assassin", "minion")],
  ["no assassin", cast(3, "minion", "minion")],
];
/** Every combination a host could tick. */
const TICKED = Array.from({ length: 2 ** HOUSE_RULE_IDS.length }, (_, bits) => HOUSE_RULE_IDS.filter((_, i) => bits & 1 << i));

const orders = <T>(items: readonly T[]): T[][] => items.length < 2 ? [[...items]] :
  items.flatMap((item, i) => orders(items.filter((_, j) => j !== i)).map(rest => [item, ...rest]));

describe.each(TABLES)("settling the board for a table with %s", (_, roles) => {
  it("changes nothing the second time", () => {
    for (const asked of TICKED) {
      const { active } = settleHouse({ roles }, asked);
      expect(settleHouse({ roles }, active)).toEqual({ active, dropped: [] });
    }
  });

  it("does not care in which order, or how often, a rule was ticked", () => {
    const expected = settleHouse({ roles }, HOUSE_RULE_IDS);
    const outcomes = new Set(orders(HOUSE_RULE_IDS).map(asked => JSON.stringify(settleHouse({ roles }, asked))));
    expect(outcomes).toEqual(new Set([JSON.stringify(expected)]));
    for (const asked of TICKED) {
      expect(settleHouse({ roles }, [...asked, ...asked].reverse())).toEqual(settleHouse({ roles }, asked));
    }
  });

  it("keeps every ticked rule or crosses it out with a reason, and adds none of its own", () => {
    for (const asked of TICKED) {
      const before = [...asked];
      const { active, dropped } = settleHouse({ roles }, asked);
      expect([...active, ...dropped.map(rule => rule.id)].sort()).toEqual([...asked].sort());
      expect(dropped.every(rule => rule.because.length > 0)).toBe(true);
      expect(asked).toEqual(before);
    }
  });

  it("never leaves a rule next to a wider one that already covers it", () => {
    for (const asked of TICKED) {
      const { active } = settleHouse({ roles }, asked);
      const covered = active.flatMap(id => HOUSE_RULES[id].covers ?? []);
      expect(active.filter(id => covered.includes(id))).toEqual([]);
    }
  });

  it("always allows the rules that ask nothing of the cast", () => {
    expect(settle(roles, "notes", "secretBallot", "quickNight"))
      .toEqual({ active: ["notes", "secretBallot", "quickNight"], dropped: [] });
  });
});

describe("what each rule needs", () => {
  it.each([[0, false], [1, false], [2, true], [3, true]])("villagers recognising one friend: %i villagers → %s", (villagers, possible) => {
    const { active, dropped } = settle(cast(villagers, "merlin", "assassin"), "kin");
    expect(active).toEqual(possible ? ["kin"] : []);
    expect(dropped).toEqual(possible ? [] : [{ id: "kin", because: expect.stringContaining("两位平民") }]);
  });

  it.each([[0, false], [2, false], [3, true], [6, true]])("villagers all knowing each other: %i villagers → %s", (villagers, possible) => {
    const { active, dropped } = settle(cast(villagers, "merlin", "assassin"), "kinAll");
    expect(active).toEqual(possible ? ["kinAll"] : []);
    expect(dropped).toEqual(possible ? [] : [{ id: "kinAll", because: expect.stringContaining("三位平民") }]);
  });

  it("drawing early: someone has to be the assassin", () => {
    expect(settle(cast(3, "merlin", "assassin", "minion"), "quickDraw")).toEqual({ active: ["quickDraw"], dropped: [] });
    expect(settle(cast(3, "minion", "minion"), "quickDraw"))
      .toEqual({ active: [], dropped: [{ id: "quickDraw", because: expect.stringContaining("没有刺客") }] });
  });

  it("counts plain villagers only, not everyone on the good side", () => {
    expect(settle(["merlin", "percival", "servant", "assassin", "morgana"], "kin").active).toEqual([]);
  });
});

describe("one big family covers recognising one friend", () => {
  it("keeps only the wider rule and says which one that is", () => {
    expect(settle(cast(3, "merlin", "assassin", "minion"), "kin", "kinAll")).toEqual({
      active: ["kinAll"],
      dropped: [{ id: "kin", because: expect.stringContaining("平民一家") }],
    });
  });

  it("falls back to the narrower rule when the wider one is impossible", () => {
    // A crossed-out rule covers nothing, otherwise two villagers would lose both.
    expect(settle(cast(2, "merlin", "assassin", "minion"), "kin", "kinAll")).toEqual({
      active: ["kin"],
      dropped: [{ id: "kinAll", because: expect.stringContaining("三位平民") }],
    });
  });

  it("drops both when nobody has a friend to recognise", () => {
    const { active, dropped } = settle(cast(1, "merlin", "assassin"), "kin", "kinAll", "notes");
    expect(active).toEqual(["notes"]);
    expect(dropped.map(rule => rule.id).sort()).toEqual(["kin", "kinAll"]);
  });
});

describe("the default board", () => {
  it("is one friend per villager and a revolver that may come out early", () => {
    expect(DEFAULT_HOUSE).toEqual(["kin", "quickDraw"]);
  });

  it.each<[Preset, number[]]>([
    ["classic", [5, 6, 7, 8, 9, 10]],
    ["standard", [6, 7, 8, 9, 10]],
    ["original", [6, 7, 8, 9, 10]],
  ])("suits the %s cast without crossing anything out", (kind, sizes) => {
    for (const n of sizes) {
      const { roles, house } = profile(n, kind);
      expect(house).toEqual(DEFAULT_HOUSE);
      expect(settleHouse({ roles }, house), `${n} players`).toEqual({ active: DEFAULT_HOUSE, dropped: [] });
    }
  });

  it.each<Preset>(["standard", "original"])("only loses the villagers' rule with the lone villager of a five-player %s cast", kind => {
    const { active, dropped } = settleHouse(profile(5, kind), DEFAULT_HOUSE);
    expect(active).toEqual(["quickDraw"]);
    expect(dropped.map(rule => rule.id)).toEqual(["kin"]);
  });

  it("is copied to each table, so one host cannot rewrite it for the next", () => {
    profile(6).house.push("notes");
    expect(profile(6).house).toEqual(DEFAULT_HOUSE);
    expect(DEFAULT_HOUSE).not.toContain("notes");
  });
});

describe("the board itself", () => {
  it("names and explains every rule, and only refers to rules that exist", () => {
    expect(Object.keys(HOUSE_RULES).sort()).toEqual([...HOUSE_RULE_IDS].sort());
    for (const id of HOUSE_RULE_IDS) {
      const { name, blurb, covers = [] } = HOUSE_RULES[id];
      expect(name && blurb, id).toBeTruthy();
      expect(covers).not.toContain(id);
      expect(covers.every(other => HOUSE_RULE_IDS.includes(other))).toBe(true);
    }
  });

  it("refuses unknown rules and lists longer than the board", () => {
    expect(houseSchema.parse(["notes", "kin"])).toEqual(["notes", "kin"]);
    expect(houseSchema.safeParse(["kin", "freeBeer"]).success).toBe(false);
    expect(houseSchema.safeParse([...HOUSE_RULE_IDS, "kin"]).success).toBe(false);
  });
});

it("knows which roles are evil", () => {
  const roles = Object.keys(ROLE_DEFS) as RoleKey[];
  expect(roles.filter(evilRole).sort()).toEqual(["assassin", "minion", "mordred", "morgana", "oberon"]);
  expect(roles.filter(role => !evilRole(role)).sort()).toEqual(["merlin", "percival", "servant"]);
});
