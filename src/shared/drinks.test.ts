import { describe, expect, it } from "vitest";
import { brew } from "../server/drinkBook";
import { MEASURES, POURS, SIPS, validMix, type Kick } from "./drinks";

const pours = POURS.map((_, i) => i);
/** Every glass the bar can fill, pours in ascending order. */
const GLASSES = pours.flatMap(a => pours.filter(b => b >= a).flatMap(b => pours.filter(c => c >= b).map(c => [a, b, c])));
const shuffles = ([a, b, c]: number[]) => [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]];
const digits = (mix: string) => [...mix].map(Number);
const channels = (color: number) => [color >> 16 & 255, color >> 8 & 255, color & 255];

/** The bar's secret list. A recipe keeps the colour of its blend unless one is given. */
const RECIPES: [mix: string, name: string, kick: Kick, color?: number][] = [
  ["000", "修士三麦", "blush"],
  ["111", "心口血", "blush"],
  ["222", "湖中仙", "glow"],
  ["333", "女巫的早餐", "smoke"],
  ["444", "摇篮曲", "sober"],
  ["555", "送行酒", "flame"],
  ["001", "黄昏", "blush"],
  ["005", "铁匠铺", "hiccup"],
  ["012", "三王会盟", "bubbles"],
  ["015", "断剑", "flame"],
  ["024", "晨雾", "smoke"],
  ["035", "叛徒的握手", "smoke", 0x59611f],
  ["044", "金色绵羊", "sparkle"],
  ["112", "紫袍", "glow", 0x6b2290],
  ["114", "玫瑰谎言", "sparkle", 0xdf7c96],
  ["122", "湖底淤青", "frost", 0x3f3aa8],
  ["135", "红袍刺客", "flame", 0x7a1420],
  ["224", "初雪", "frost", 0xa9d8f0],
  ["233", "圣杯赝品", "glow", 0x21b6a0],
  ["245", "渡鸦之眼", "smoke", 0x27324a],
  ["334", "沼泽奶昔", "bubbles", 0x9dbb6a],
  ["345", "梅林的胡子", "sparkle", 0xb8b39a],
];

const NAMELESS = GLASSES.filter(mix => !brew(mix).named);

describe("the self-service bar", () => {
  it("has eighteen pours, three to a glass, four sips", () => {
    expect([POURS.length, MEASURES, SIPS]).toEqual([18, 3, 4]);
    expect(GLASSES).toHaveLength(1140);
  });

  it.each(RECIPES)("%s is %s", (mix, name, kick, color) => {
    const cup = brew(digits(mix));
    expect(cup).toMatchObject({ name, kick, named: true, ...(color === undefined ? {} : { color }) });
    expect(cup.note).not.toBe("");
  });

  it("tells every named drink apart", () => {
    expect(new Set(RECIPES.map(([mix]) => brew(digits(mix)).name)).size).toBe(RECIPES.length);
  });

  it("calls everything else a nameless special without side effects", () => {
    expect(NAMELESS.length).toBeGreaterThan(0);
    const named = GLASSES.map(brew).filter(d=>d.named);
    expect(new Set(named.map(d=>d.name)).size).toBeGreaterThan(320);
    expect(new Set(named.map(d=>d.grade))).toEqual(new Set([2,3,4,5]));
    for (const mix of NAMELESS) {
      const cup = brew(mix);
      expect(cup, mix.join("")).toMatchObject({ kick: "none", named: false });
      expect(cup.name).toMatch(/^无名特调/);
      expect(cup.note).not.toBe("");
    }
  });

  it("names a nameless special after its main pour and describes each taste once", () => {
    const cup = brew([2, 0, 2]);
    expect(cup.name).toBe("无名特调 · 湖水蓝酿底");
    expect(cup.note.split("，").sort()).toEqual([POURS[0].note, POURS[2].note].sort());
    expect(brew([5, 5, 4]).name).toBe("无名特调 · 黑麦烈酒底");
  });

  it("pours the same drink in any order", () => {
    expect(brew([2, 0, 1])).toEqual(brew([0, 1, 2]));
    for (const mix of GLASSES) {
      const { name, color, kick, named } = brew(mix);
      for (const order of shuffles(mix)) expect(brew(order), order.join("")).toMatchObject({ name, color, kick, named });
    }
  });

  it("leaves the glass it was given alone", () => {
    const mix = [5, 0, 3];
    brew(mix);
    expect(mix).toEqual([5, 0, 3]);
  });

  it("always has a real colour", () => {
    for (const mix of GLASSES) {
      const { color } = brew(mix);
      expect(Number.isInteger(color) && color >= 0 && color <= 0xffffff, `${mix.join("")}: ${color}`).toBe(true);
    }
  });

  it("keeps a pure glass the colour of its bottle and a blend between its ingredients", () => {
    for (const pour of pours) expect(brew([pour, pour, pour]).color).toBe(POURS[pour].color);
    for (const mix of NAMELESS) {
      const parts = mix.map(pour => channels(POURS[pour].color));
      channels(brew(mix).color).forEach((value, i) => {
        expect(value, mix.join("")).toBeGreaterThanOrEqual(Math.min(...parts.map(part => part[i])));
        expect(value, mix.join("")).toBeLessThanOrEqual(Math.max(...parts.map(part => part[i])));
      });
    }
  });
});

describe("a valid order", () => {
  it("is exactly three bottles from the shelf", () => {
    for (const mix of GLASSES) expect(validMix(mix)).toBe(true);
  });

  it.each<[string, unknown[]]>([
    ["an empty glass", []],
    ["a short measure", [0, 1]],
    ["an overflowing glass", [0, 1, 2, 3]],
    ["a bottle past the shelf", [0, 1, POURS.length]],
    ["a bottle before the shelf", [-1, 0, 0]],
    ["half a bottle", [.5, 0, 0]],
    ["no number", [NaN, 0, 0]],
    ["text", ["0", "1", "2"]],
  ])("is not %s", (_, mix) => {
    expect(validMix(mix as number[])).toBe(false);
  });
});
