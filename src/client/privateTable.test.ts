import { afterEach, describe, expect, it, vi } from "vitest";
import { ROLE_DEFS, type RoleKey } from "../shared/game";
import { HOUSE_RULES, HOUSE_RULE_IDS, settleHouse, type HouseRuleId } from "../shared/houseRules";
import { profile, profileSchema, type Preset, type TableProfile } from "../shared/tableProfile";
import { PRESET_LABELS, bindRuleEditor, houseChoices, presetProfile, readEditor, renderTableRules, ruleEditor, ruleSummary, withHouse } from "./privateTable";

vi.mock("./icons", () => ({ icon: () => "" }));

const roleKeys = Object.keys(ROLE_DEFS) as RoleKey[];
const PRESETS: Preset[] = ["standard", "classic", "original"];

/** The editor as the browser holds it: one input per id, plus the ticked house boxes. */
function editorDom(options: { preset: string; rules: TableProfile; house: readonly HouseRuleId[] }) {
  const { preset, rules, house } = options;
  const inputs: Record<string, { value: string; checked: boolean }> = {
    "private-preset": { value: preset, checked: false },
    "private-sizes": { value: rules.sizes.join(","), checked: false },
    "private-fails": { value: rules.fails.join(","), checked: false },
    "private-attempts": { value: String(rules.attempts), checked: false },
    "private-seconds": { value: String(rules.seconds), checked: false },
    "private-rejection": { value: rules.rejection, checked: false },
  };
  for (const key of roleKeys) inputs[`role-${key}`] = { value: String(rules.roles.filter(role => role === key).length), checked: false };
  for (const key of ["tiePass", "leaderYes", "anyQuest"] as const) inputs[`private-${key}`] = { value: "on", checked: rules[key] };
  const ticked = house.map(id => ({ value: id, checked: true }));
  return {
    inputs,
    document: {
      querySelector: (selector: string) => inputs[selector.slice(1)] ?? null,
      querySelectorAll: () => ticked,
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("Rule summary", () => {
  it("names every preset, standard included", () => {
    for (const n of [5, 6, 7, 9]) {
      for (const kind of PRESETS) expect(ruleSummary(profile(n, kind))).toContain(`<strong>${PRESET_LABELS[kind]} · `);
    }
    const custom = { ...profile(6, "standard"), kind: "custom" as const };
    expect(ruleSummary(custom)).toContain("<strong>自定义 · ");
  });

  it("describes the cast the preset really deals", () => {
    expect(ruleSummary(profile(5, "standard"))).toContain("阵容：梅林、派西维尔、刺客、莫甘娜、亚瑟忠臣。");
    expect(ruleSummary(profile(9, "standard"))).toContain("莫德雷德");
    expect(ruleSummary(profile(9, "standard"))).toContain("奥伯伦");
    expect(ruleSummary(profile(7, "classic"))).toContain("阵容：梅林、刺客、亚瑟忠臣×3、莫德雷德的爪牙×2。");
    expect(ruleSummary(profile(6, "standard"))).not.toContain("undefined");
  });

  it("lists the house rules on the board", () => {
    expect(ruleSummary(profile(6, "standard"))).toContain("酒馆规矩：平民互认、随时掏枪。");
    expect(ruleSummary({ ...profile(6, "standard"), house: [] })).toContain("酒馆规矩：无。");
  });
});

describe("House rule choices", () => {
  it("crosses out a rule the roles cannot carry and says why", () => {
    const choices = houseChoices(profile(5, "standard").roles, ["kin", "quickDraw"]);
    expect(choices.find(choice => choice.id === "kin")).toMatchObject({ checked: false, disabled: true, because: "至少要有两位平民" });
    expect(choices.find(choice => choice.id === "quickDraw")).toMatchObject({ checked: true, disabled: false, because: null });
  });

  it("shows a covered rule as superseded by the wider one", () => {
    const roles = profile(8, "standard").roles;
    const choices = houseChoices(roles, ["kin", "kinAll"]);
    expect(choices.find(choice => choice.id === "kin")).toMatchObject({ checked: false, disabled: true, because: "已包含在「平民一家」里" });
    expect(choices.find(choice => choice.id === "kinAll")).toMatchObject({ checked: true, disabled: false });
    // With only two villagers the wider rule cannot apply, so the narrower one stands.
    const two = houseChoices(profile(6, "standard").roles, ["kin", "kinAll"]);
    expect(two.find(choice => choice.id === "kinAll")).toMatchObject({ checked: false, disabled: true });
    expect(two.find(choice => choice.id === "kin")).toMatchObject({ checked: true, disabled: false });
  });

  it("needs an assassin for the revolver", () => {
    const roles = profile(6, "standard").roles.filter(role => role !== "assassin" && role !== "merlin");
    expect(houseChoices(roles, ["quickDraw"]).find(choice => choice.id === "quickDraw")).toMatchObject({ disabled: true, because: "本局没有刺客" });
  });

  it("offers every rule with its name and blurb", () => {
    const choices = houseChoices(profile(8, "standard").roles, []);
    expect(choices.map(choice => choice.id)).toEqual([...HOUSE_RULE_IDS]);
    for (const choice of choices) expect(choice.blurb).toBe(HOUSE_RULES[choice.id].blurb);
  });
});

describe("Payloads", () => {
  it("keeps the preset and sends only the house rules its roles support", () => {
    for (const n of [5, 6, 7, 8, 9, 10]) {
      for (const kind of PRESETS) {
        const sent = presetProfile(n, kind, HOUSE_RULE_IDS);
        expect(profileSchema.safeParse(sent).success).toBe(true);
        expect(sent).toMatchObject({ kind, n, roles: profile(n, kind).roles, sizes: profile(n, kind).sizes, fails: profile(n, kind).fails });
        expect(sent.house).toEqual(settleHouse({ roles: sent.roles }, HOUSE_RULE_IDS).active);
        for (const id of sent.house) expect(HOUSE_RULES[id].needs?.({ roles: sent.roles }) ?? null).toBeNull();
      }
    }
    expect(presetProfile(5, "standard", ["kin", "quickDraw"]).house).toEqual(["quickDraw"]);
    expect(presetProfile(6, "standard", ["kin", "quickDraw"]).house).toEqual(["kin", "quickDraw"]);
  });

  it("keeps the current table when only a house rule changes", () => {
    const current = profile(8, "original");
    const sent = withHouse({ ...current, house: ["kin"] }, ["kinAll", "notes", "secretBallot", "quickNight"]);
    expect(sent).toEqual({ ...current, house: ["kinAll", "notes", "secretBallot", "quickNight"] });
  });
});

describe("Editor markup", () => {
  it("offers the four kinds and one box per house rule", () => {
    const html = ruleEditor(profile(6, "standard"), true);
    for (const [kind, label] of Object.entries(PRESET_LABELS)) expect(html).toContain(`<option value="${kind}" ${kind === "standard" ? "selected" : ""}>${label}</option>`);
    for (const id of HOUSE_RULE_IDS) expect(html).toContain(`data-house-rule="${id}"`);
    expect(html).toContain("data-private-save");
    expect(html).toContain("至少要有三位平民");
  });

  it("is read-only for everyone but the host", () => {
    const html = ruleEditor(profile(6, "standard"), false);
    expect(html).not.toContain("data-private-save");
    expect(html).toContain('<select id="private-preset" disabled>');
    expect(html).toContain("只有房主可以改。");
    const boxes = html.match(/<input type="checkbox"[^>]*>/g) ?? [];
    expect(boxes).toHaveLength(HOUSE_RULE_IDS.length + 3);
    for (const box of boxes) expect(box).toContain(" disabled");
  });

  it("keeps the editor open across a rules change", () => {
    expect(ruleEditor(profile(6, "standard"), true)).toContain('data-render-key="private-rules"');
  });
});

describe("Reading the editor", () => {
  it("returns the preset with the ticked house rules for every player count", () => {
    for (const n of [5, 6, 7, 8, 9, 10]) {
      for (const kind of PRESETS) {
        const dom = editorDom({ preset: kind, rules: profile(n, kind), house: ["kin", "kinAll", "quickDraw", "notes"] });
        vi.stubGlobal("document", dom.document);
        const sent = readEditor(n);
        expect(profileSchema.safeParse(sent).success).toBe(true);
        expect(sent).toEqual(presetProfile(n, kind, ["kin", "kinAll", "quickDraw", "notes"]));
      }
    }
  });

  it("reads a custom table and settles its house rules against the typed roles", () => {
    const rules: TableProfile = { ...profile(6, "standard"), kind: "custom", roles: ["merlin", "servant", "servant", "servant", "assassin", "minion"] };
    const dom = editorDom({ preset: "custom", rules, house: ["kin", "kinAll", "quickDraw"] });
    vi.stubGlobal("document", dom.document);
    const sent = readEditor(6);
    expect(profileSchema.safeParse(sent).success).toBe(true);
    expect(sent).toEqual({ ...rules, house: ["kinAll", "quickDraw"] });
  });

  it("refuses a custom table the server would not take", () => {
    const rules = { ...profile(6, "standard"), kind: "custom" as const, roles: ["merlin", "servant", "servant", "servant", "servant", "servant"] as RoleKey[] };
    const dom = editorDom({ preset: "custom", rules, house: [] });
    vi.stubGlobal("document", dom.document);
    expect(() => readEditor(6)).toThrow("请检查牌数、阵营、配对角色及任务人数。");
    dom.inputs["role-merlin"].value = "x";
    expect(() => readEditor(6)).toThrow("角色数量无效");
  });
});

describe("Sending on change", () => {
  function root() {
    const click = vi.fn();
    const listeners: Record<string, (event: { target: unknown }) => void> = {};
    const target = (id: string, house: boolean) => ({
      id,
      closest: (selector: string) => (selector === ".table-rules" ? {} : null),
      matches: (selector: string) => house && selector === "input[data-house-rule]",
    });
    bindRuleEditor({
      addEventListener: (type: string, listener: (event: { target: unknown }) => void) => { listeners[type] = listener; },
      querySelector: () => ({ click }),
    } as unknown as Document);
    return { click, change: (element: unknown) => listeners.change({ target: element }), target };
  }

  it("saves when the preset or a house rule changes", () => {
    const { click, change, target } = root();
    change(target("private-preset", false));
    change(target("house-notes", true));
    expect(click).toHaveBeenCalledTimes(2);
  });

  it("leaves every other field to the save button", () => {
    const { click, change, target } = root();
    change(target("role-merlin", false));
    change(target("private-tiePass", false));
    change({ id: "lobbyPlayerCount", closest: () => null });
    expect(click).not.toHaveBeenCalled();
  });
});

describe("Rules modal", () => {
  it("describes the tavern as it is now", () => {
    const html = renderTableRules(profile(6, "standard"));
    expect(html).toContain("入夜仪式");
    expect(html).toContain("渡鸦按顺序点名：藏锋者互认、刺客取枪、梅林看红烛、派西维尔看蓝烛、平民认亲。");
    expect(html).toContain("左轮");
    expect(html).toContain("随时掏枪");
    expect(html).toContain("左轮炸膛");
    expect(html).toContain(HOUSE_RULES.kin.blurb);
    expect(html).toContain(HOUSE_RULES.quickDraw.blurb);
    expect(html).not.toContain("出刀");
  });

  it("explains how to walk, look around and return to the main table", () => {
    const html = renderTableRules(profile(6, "standard"));
    expect(html).toContain("八张空桌");
    expect(html).toContain("WASD、方向键或摇杆");
    expect(html).toContain("拖动画面自由环视");
    expect(html).toContain("空格跳跃，R 回座，F 看全桌");
    expect(html).toContain("「跳跃」「回座」「全桌」");
    expect(html).not.toMatch(/冲刺|跳台|跑酷|掷骰|放屁/);
  });

  it("distinguishes bar controls from walking controls for touch and keyboard", () => {
    const html = renderTableRules(profile(6, "standard"));
    expect(html).toContain("左上角「吧台」自动走过去");
    expect(html).toContain("走到吧台前，按 E");
    expect(html).toContain("再点自己的杯子");
    expect(html).toContain("把酒瓶拖到杯中");
    expect(html).toContain("1–6 选瓶，按 E 或点底部按钮倒入一份");
    expect(html).toContain("倒满三份后，按 E 或点「端起酒杯 · 离开吧台」");
    expect(html).toContain("再按 E 或点「抿一口」");
    expect(html).toContain("调酒时按 R 放下杯子，按 Esc 离开吧台");
    expect(html).not.toMatch(/留声机|壁炉|摸猫|飞镖|拉灯/);
  });

  it("only promises what the table has", () => {
    const quiet = renderTableRules({ ...profile(6, "standard"), house: ["quickNight"] });
    expect(quiet).toContain("本桌开了「速夜」");
    expect(quiet).not.toContain("随时掏枪");
    expect(quiet).not.toContain(HOUSE_RULES.kin.blurb);
    const bare = renderTableRules({ ...profile(6, "classic"), house: [] });
    expect(bare).toContain("本桌没有额外规矩。");
    expect(bare).toContain("渡鸦按顺序点名：藏锋者互认、刺客取枪、梅林看红烛。");
    expect(bare).not.toContain("平民认亲");
    expect(bare).not.toContain("派西维尔看蓝烛");
    const noGun = renderTableRules({ ...profile(5, "standard"), roles: ["servant", "servant", "servant", "servant", "minion"], house: [] });
    expect(noGun).toContain("本桌没有刺客和左轮。");
    expect(noGun).not.toContain("渡鸦按顺序点名");
  });
});
