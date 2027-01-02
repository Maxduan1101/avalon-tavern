export const POURS = [
  { name: "琥珀麦酒", color: 0xd58a24, note: "麦芽香" },
  { name: "荆棘莓酒", color: 0xa31638, note: "酸得皱眉" },
  { name: "湖水蓝酿", color: 0x1f7fc4, note: "凉丝丝" },
  { name: "苦艾", color: 0x5f9c2e, note: "发苦" },
  { name: "月光奶", color: 0xf0e6d2, note: "绵密" },
  { name: "黑麦烈酒", color: 0x3a1c12, note: "烧喉咙" },
  { name: "伦敦干金", color: 0xa7c6ba, note: "杜松" },
  { name: "白朗姆", color: 0xe2d4aa, note: "甘蔗" },
  { name: "陈年白兰地", color: 0xa34b1b, note: "橡木" },
  { name: "香橙力娇", color: 0xee7613, note: "橙皮" },
  { name: "接骨木花露", color: 0xc8d967, note: "白花" },
  { name: "冷萃咖啡", color: 0x532516, note: "烘焙" },
  { name: "青柠汁", color: 0x90c94b, note: "清酸" },
  { name: "黑樱桃酒", color: 0x681033, note: "熟果" },
  { name: "蜂蜜糖浆", color: 0xf0ac37, note: "花蜜" },
  { name: "玫瑰苦精", color: 0xdb5474, note: "玫瑰" },
  { name: "薄荷露", color: 0x1cb18c, note: "清凉" },
  { name: "苏打水", color: 0x83c0e2, note: "气泡" },
] as const;
export const MEASURES = 3;
export const SIPS = 4;


export const KICKS = ["none", "glow", "smoke", "bubbles", "blush", "hiccup", "sparkle", "frost", "flame", "sober"] as const;
export type Kick = typeof KICKS[number];
export interface Cup { mix: number[]; left: number }
export type Grade = 1 | 2 | 3 | 4 | 5;
/** In order of first sip, with the highest quality tasted in this room. */
export interface DrinkEffects { kinds: Kick[]; grade: Grade }
export interface Seal { name: string; color: number; kick: Kick; grade: Grade }
export interface Brew extends Seal { note: string; named: boolean }
export const strideFactor = (grade: Grade) => 1 + grade * .065;

const channels = (color: number) => [color >> 16 & 255, color >> 8 & 255, color & 255];

/** Mix in linear light so blue and amber turn murky rather than neon. */
export function blend(mix: readonly number[]): number {
  if (!mix.length) return 0xffffff;
  const sum = [0, 0, 0];
  for (const pour of mix) channels(POURS[pour].color).forEach((value, i) => { sum[i] += (value / 255) ** 2.2; });
  return sum.reduce((color, value) => color * 256 + Math.round(255 * (value / mix.length) ** (1 / 2.2)), 0);
}

export const validMix = (mix: readonly number[]) =>
  mix.length === MEASURES && mix.every(pour => Number.isInteger(pour) && pour >= 0 && pour < POURS.length);
