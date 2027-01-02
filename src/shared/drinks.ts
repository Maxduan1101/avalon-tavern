/**
 * The self-service end of the bar. Three pours make a glass, in any order.
 * A few combinations have names worth finding; nothing in the room says which.
 */
export const POURS = [
  { name: "琥珀麦酒", color: 0xd58a24, note: "麦芽香" },
  { name: "荆棘莓酒", color: 0xa31638, note: "酸得皱眉" },
  { name: "湖水蓝酿", color: 0x1f7fc4, note: "凉丝丝" },
  { name: "苦艾", color: 0x5f9c2e, note: "发苦" },
  { name: "月光奶", color: 0xf0e6d2, note: "绵密" },
  { name: "黑麦烈酒", color: 0x3a1c12, note: "烧喉咙" },
] as const;
export const MEASURES = 3;
export const SIPS = 4;

/** Small visible consequences. They are jokes, never information. */
export type Kick = "none" | "glow" | "smoke" | "bubbles" | "blush" | "hiccup" | "sparkle" | "frost" | "flame" | "sober";
export interface Cup { mix: number[]; left: number }
export interface Brew { name: string; note: string; color: number; kick: Kick; named: boolean }

const named: Record<string, { name: string; note: string; kick: Kick; color?: number }> = {
  "000": { name: "修士三麦", note: "规规矩矩的一大杯", kick: "blush" },
  "111": { name: "心口血", note: "颜色比味道吓人", kick: "blush" },
  "222": { name: "湖中仙", note: "杯底好像有人看你", kick: "glow" },
  "333": { name: "女巫的早餐", note: "不建议空腹", kick: "smoke" },
  "444": { name: "摇篮曲", note: "小孩才喝的，你也喝", kick: "sober" },
  "555": { name: "送行酒", note: "喝完记得付账", kick: "flame" },
  "001": { name: "黄昏", note: "先甜后酸", kick: "blush" },
  "005": { name: "铁匠铺", note: "一口下去打铁声", kick: "hiccup" },
  "012": { name: "三王会盟", note: "谁也不服谁", kick: "bubbles" },
  "015": { name: "断剑", note: "要么醉，要么吵", kick: "flame" },
  "024": { name: "晨雾", note: "像没睡醒", kick: "smoke" },
  "035": { name: "叛徒的握手", note: "笑着递给你的那种", kick: "smoke", color: 0x59611f },
  "044": { name: "金色绵羊", note: "甜到心软", kick: "sparkle" },
  "112": { name: "紫袍", note: "喝了会想当国王", kick: "glow", color: 0x6b2290 },
  "114": { name: "玫瑰谎言", note: "很好入口，所以可疑", kick: "sparkle", color: 0xdf7c96 },
  "122": { name: "湖底淤青", note: "凉得发紫", kick: "frost", color: 0x3f3aa8 },
  "135": { name: "红袍刺客", note: "后劲在三分钟后", kick: "flame", color: 0x7a1420 },
  "224": { name: "初雪", note: "杯壁结了层霜", kick: "frost", color: 0xa9d8f0 },
  "233": { name: "圣杯赝品", note: "发光，但不显灵", kick: "glow", color: 0x21b6a0 },
  "245": { name: "渡鸦之眼", note: "酒保自己喝这个", kick: "smoke", color: 0x27324a },
  "334": { name: "沼泽奶昔", note: "勇气可嘉", kick: "bubbles", color: 0x9dbb6a },
  "345": { name: "梅林的胡子", note: "喝完嘴边一圈白", kick: "sparkle", color: 0xb8b39a },
};

const key = (mix: readonly number[]) => [...mix].sort((a, b) => a - b).join("");
const channels = (color: number) => [color >> 16 & 255, color >> 8 & 255, color & 255];

/** Mix in linear light so blue and amber turn murky rather than neon. */
function blend(mix: readonly number[]): number {
  const sum = [0, 0, 0];
  for (const pour of mix) channels(POURS[pour].color).forEach((value, i) => { sum[i] += (value / 255) ** 2.2; });
  return sum.reduce((color, value) => color * 256 + Math.round(255 * (value / mix.length) ** (1 / 2.2)), 0);
}

export function brew(mix: readonly number[]): Brew {
  const recipe = named[key(mix)];
  const color = recipe?.color ?? blend(mix);
  if (recipe) return { ...recipe, color, named: true };
  const counts = POURS.map((_, i) => mix.filter(pour => pour === i).length);
  const main = counts.indexOf(Math.max(...counts));
  return { name: `无名特调 · ${POURS[main].name}底`, note: [...new Set(mix.map(pour => POURS[pour].note))].join("，"), color, kick: "none", named: false };
}

export const validMix = (mix: readonly number[]) =>
  mix.length === MEASURES && mix.every(pour => Number.isInteger(pour) && pour >= 0 && pour < POURS.length);
