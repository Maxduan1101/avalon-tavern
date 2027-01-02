import { describe, expect, it } from "vitest";
import { ROLE_DEFS, type RoleKey } from "./game";
import { HOUSE_RULE_IDS, type HouseRuleId } from "./houseRules";
import { NIGHT_STEPS, calledStep, drawKin, isCalled, nightPlan, nightSight, type Kin, type NightPlayer, type NightStep } from "./night";
import { profile, type Preset } from "./tableProfile";

const ROLES = Object.keys(ROLE_DEFS) as RoleKey[];
const PRESETS: Preset[] = ["standard", "classic", "original"];
const HOUSES = Array.from({ length: 2 ** HOUSE_RULE_IDS.length }, (_, bits) => HOUSE_RULE_IDS.filter((_, i) => bits & 1 << i));
const FULL: NightStep[] = ["peek", "bow", "evil", "gun", "merlin", "percival", "kin", "dawn"];
const without = (...steps: NightStep[]) => FULL.filter(step => !steps.includes(step));

describe("the raven's list", () => {
  it.each<[Preset, number, NightStep[]]>([
    ["classic", 5, without("percival")],
    ["classic", 10, without("percival")],
    // Five standard players seat a single villager, who has nobody to recognise.
    ["standard", 5, without("kin")],
    ["standard", 6, FULL],
    ["standard", 7, FULL],
    ["standard", 8, FULL],
    ["standard", 9, FULL],
    ["standard", 10, FULL],
  ])("%s cast, %i players", (kind, n, steps) => {
    const { roles, house } = profile(n, kind);
    expect(nightPlan(roles, house)).toEqual(steps);
  });

  it("does not wake a conspirator who is alone", () => {
    const plan = nightPlan(["merlin", "assassin", "servant", "servant", "servant"], ["kin"]);
    expect(plan).toEqual(["peek", "bow", "gun", "merlin", "kin", "dawn"]);
  });

  it("does not count Oberon among the conspirators", () => {
    expect(nightPlan(["merlin", "assassin", "oberon", "servant", "servant"], [])).not.toContain("evil");
    expect(nightPlan(["merlin", "assassin", "oberon", "morgana", "servant"], [])).toContain("evil");
  });

  it.each<[string, RoleKey[], HouseRuleId[], boolean]>([
    ["two villagers and the rule", ["merlin", "assassin", "minion", "servant", "servant"], ["kin"], true],
    ["three villagers who all know each other", ["minion", "minion", "servant", "servant", "servant"], ["kinAll"], true],
    ["a single villager", ["merlin", "percival", "servant", "assassin", "morgana"], ["kin"], false],
    ["no villager at all", ["merlin", "percival", "assassin", "morgana"], ["kin", "kinAll"], false],
    ["the rule switched off", ["merlin", "assassin", "minion", "servant", "servant"], ["quickDraw", "notes"], false],
  ])("calls the villagers only if it means something: %s", (_, roles, house, called) => {
    expect(nightPlan(roles, house).includes("kin")).toBe(called);
  });

  it("wakes everyone at once on a quick night, whoever is playing", () => {
    for (const kind of PRESETS) for (let n = 5; n <= 10; n++) {
      expect(nightPlan(profile(n, kind).roles, ["kin", "quickNight", "quickDraw"])).toEqual(["peek", "bow", "together", "dawn"]);
    }
  });

  it("starts with the card, ends at dawn, and never makes a call that nobody answers", () => {
    for (const kind of PRESETS) for (let n = 5; n <= 10; n++) for (const house of HOUSES) {
      const { roles } = profile(n, kind);
      const plan = nightPlan(roles, house);
      expect(plan.slice(0, 2)).toEqual(["peek", "bow"]);
      expect(plan.at(-1)).toBe("dawn");
      expect(plan).toEqual(NIGHT_STEPS.filter(step => plan.includes(step)));
      for (const step of plan.filter(calledStep)) expect(roles.some(role => isCalled(step, role)), step).toBe(true);
    }
  });
});

describe("who is called", () => {
  const answers: Record<NightStep, RoleKey[]> = {
    peek: [], bow: [], dawn: [],
    evil: ["assassin", "morgana", "mordred", "minion"],
    gun: ["assassin"],
    merlin: ["merlin"],
    percival: ["percival"],
    kin: ["servant"],
    together: ROLES,
  };
  it.each(NIGHT_STEPS)("%s", step => {
    expect(ROLES.filter(role => isCalled(step, role)).sort()).toEqual([...answers[step]].sort());
    expect(calledStep(step)).toBe(answers[step].length > 0);
  });
});

describe("what the candles show", () => {
  const seat = (id: string, role: RoleKey): NightPlayer => ({ id, role });
  const table = [
    seat("mer", "merlin"), seat("per", "percival"), seat("ann", "servant"), seat("ben", "servant"), seat("cat", "servant"),
    seat("ass", "assassin"), seat("mog", "morgana"), seat("mdr", "mordred"), seat("obe", "oberon"), seat("min", "minion"),
  ];
  const sight = (id: string, kin: Kin = {}) => nightSight(table.find(player => player.id === id)!, table, kin);

  it("Merlin sees evil in red, Oberon included, but never Mordred", () => {
    expect(sight("mer")).toEqual({ flame: "red", lit: ["ass", "mog", "obe", "min"] });
  });

  it("Percival sees Merlin and Morgana in the same blue", () => {
    expect(sight("per")).toEqual({ flame: "blue", lit: ["mer", "mog"] });
    const noMorgana = table.filter(player => player.role !== "morgana");
    expect(nightSight(table[1], noMorgana, {})).toEqual({ flame: "blue", lit: ["mer"] });
  });

  it("lists candles by seat, so the order never tells Percival who is who", () => {
    const swapped = [seat("mog", "morgana"), seat("per", "percival"), seat("mer", "merlin")];
    expect(nightSight(swapped[1], swapped, {})!.lit).toEqual(["mog", "mer"]);
  });

  it.each([
    ["ass", ["mog", "mdr", "min"]],
    ["mog", ["ass", "mdr", "min"]],
    ["mdr", ["ass", "mog", "min"]],
    ["min", ["ass", "mog", "mdr"]],
  ])("conspirator %s sees the others, not themselves and not Oberon", (id, lit) => {
    expect(sight(id)).toEqual({ flame: "red", lit });
  });

  it("Oberon sees nobody", () => {
    expect(sight("obe")).toBeNull();
  });

  it("a villager sees the friend they drew in gold, and nothing without one", () => {
    expect(sight("ann", { ann: ["ben"], ben: ["cat"] })).toEqual({ flame: "gold", lit: ["ben"] });
    expect(sight("ann")).toBeNull();
    expect(sight("ann", { ann: [] })).toBeNull();
    expect(sight("cat", { ann: ["cat"] })).toBeNull();
  });

  it("friendship among villagers adds nothing to anyone else's sight", () => {
    const kin = Object.fromEntries(table.map(player => [player.id, ["ann"]]));
    for (const { id, role } of table) if (role !== "servant") expect(sight(id, kin)).toEqual(sight(id));
  });

  it("hands out a copy, so a view cannot rewrite who knows whom", () => {
    const kin = { ann: ["ben"] };
    sight("ann", kin)!.lit.push("cat");
    expect(kin).toEqual({ ann: ["ben"] });
  });
});

describe("drawing friends", () => {
  const players = (villagers: string[], others: RoleKey[] = ["merlin", "percival", "assassin", "morgana"]): NightPlayer[] =>
    [...others.map((role, i) => ({ id: `other${i}`, role })), ...villagers.map(id => ({ id, role: "servant" as const }))];
  const scripted = (...values: number[]) => () => values.shift()!;
  const seeded = (seed: number) => () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };

  it("gives each villager one other villager, and can reach every one of them", () => {
    const villagers = ["ann", "ben", "cat", "dan"];
    const random = seeded(7);
    const seen = new Set<string>();
    for (let game = 0; game < 300; game++) {
      const kin = drawKin(players(villagers), ["kin"], random);
      expect(Object.keys(kin)).toEqual(villagers);
      for (const [me, friends] of Object.entries(kin)) {
        expect(friends).toHaveLength(1);
        seen.add(`${me}-${friends[0]}`);
      }
    }
    expect([...seen].sort()).toEqual(villagers.flatMap(me => villagers.filter(id => id !== me).map(id => `${me}-${id}`)));
  });

  it("is decided by the random source alone", () => {
    const draw = (seed: number) => drawKin(players(["ann", "ben", "cat", "dan", "eve"]), ["kin"], seeded(seed));
    expect(draw(42)).toEqual(draw(42));
    expect(new Set([1, 2, 3, 4, 5, 6, 7, 8].map(seed => JSON.stringify(draw(seed)))).size).toBeGreaterThan(1);
  });

  it("stays on the list at both ends of the random range", () => {
    const table = players(["ann", "ben", "cat"]);
    expect(drawKin(table, ["kin"], () => 0)).toEqual({ ann: ["ben"], ben: ["ann"], cat: ["ann"] });
    expect(drawKin(table, ["kin"], () => 1 - Number.EPSILON)).toEqual({ ann: ["cat"], ben: ["cat"], cat: ["ben"] });
  });

  it("can be one-sided among three, but two villagers always vouch for each other", () => {
    expect(drawKin(players(["ann", "ben", "cat"]), ["kin"], scripted(0, .9, 0))).toEqual({ ann: ["ben"], ben: ["cat"], cat: ["ann"] });
    for (const value of [0, .3, .5, .99]) {
      expect(drawKin(players(["ann", "ben"]), ["kin"], () => value)).toEqual({ ann: ["ben"], ben: ["ann"] });
    }
  });

  it("introduces the whole family without drawing lots", () => {
    const noLots = () => { throw new Error("nothing to draw"); };
    expect(drawKin(players(["ann", "ben", "cat"]), ["kinAll"], noLots))
      .toEqual({ ann: ["ben", "cat"], ben: ["ann", "cat"], cat: ["ann", "ben"] });
  });

  it.each<[string, string[], HouseRuleId[]]>([
    ["a lone villager", ["ann"], ["kin"]],
    ["a lone villager in one big family", ["ann"], ["kinAll"]],
    ["no villagers", [], ["kin", "kinAll"]],
    ["an empty board", ["ann", "ben", "cat"], []],
    ["a board without the rule", ["ann", "ben", "cat"], ["quickDraw", "notes", "secretBallot", "quickNight"]],
  ])("draws nothing for %s", (_, villagers, house) => {
    expect(drawKin(players(villagers), house, () => 0)).toEqual({});
  });
});
