import { POURS, blend, type Brew, type Kick, type Grade, type Seal } from "../shared/drinks";

// Only the resulting seal travels to the table. Repeated measures are significant.
const house: Record<string, { name: string; note: string; kick: Kick; color?: number; grade?: Grade }> = {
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
  "224": { grade: 4, name: "初雪", note: "杯壁结了层霜", kick: "frost", color: 0xa9d8f0 },
  "233": { name: "圣杯赝品", note: "发光，但不显灵", kick: "glow", color: 0x21b6a0 },
  "245": { grade: 5, name: "渡鸦之眼", note: "酒保自己喝这个", kick: "smoke", color: 0x27324a },
  "334": { name: "沼泽奶昔", note: "勇气可嘉", kick: "bubbles", color: 0x9dbb6a },
  "345": { name: "梅林的胡子", note: "喝完嘴边一圈白", kick: "sparkle", color: 0xb8b39a },
};

// One base-36 digit per ingredient, sorted before lookup (so 1,1,12 and 1,11,2 cannot collide).
const key = (mix: readonly number[]) => mix.map(p => p.toString(36)).sort().join("");
const specials: [string, string, Kick, Grade, number?][] = [
  ["6ac","白花信","sparkle",4], ["6ch","银汤力","bubbles",4], ["6ce","蜂后","glow",5,0xeabb3e],
  ["6ag","晚祷","smoke",4], ["6af","旧日情书","blush",4], ["69c","白衣夫人","frost",5],
  ["6cg","松林雪","frost",4], ["6ah","白昼焰火","sparkle",4], ["16c","野莓荆棘","glow",4],
  ["26c","蓝丝带","frost",4], ["36d","绿骑士","smoke",4], ["56f","老朋友","hiccup",3],
  ["7cg","哈瓦那","frost",4], ["7ce","海明威的午后","sparkle",5], ["7ch","帆影","bubbles",3],
  ["79c","南十字星","sparkle",4], ["7de","黑珍珠","glow",4], ["47b","码头夜班","sober",4],
  ["17c","珊瑚礁","blush",4], ["27g","夏末潮汐","frost",4,0x39b7ad], ["37e","海妖之歌","smoke",4],
  ["89c","边车","flame",5], ["48b","丝绒亚历山大","sparkle",5], ["8de","樱桃木","glow",4],
  ["8df","红舞鞋","blush",4], ["8ef","炉边信笺","flame",4], ["18a","庄园晨露","bubbles",3],
  ["08e","黄铜马镫","hiccup",3], ["28f","雨后教堂","smoke",4], ["58b","末班车","sober",4],
  ["59d","旧曼哈顿","glow",4], ["5ce","黑麦酸","sparkle",4], ["5eg","银杯薄荷","frost",5],
  ["5ef","老式玫瑰","glow",4], ["5dh","午夜快车","bubbles",4], ["45b","爱尔兰晨钟","flame",4],
  ["05e","金灯","glow",3], ["15f","绯红斗篷","smoke",4], ["35g","深林猎手","flame",3],
  ["4be","焦糖云","sparkle",4], ["4bd","黑森林","blush",5,0x9d6553], ["4bg","薄荷拿铁","frost",4],
  ["4ae","月下花园","glow",4], ["4af","蔷薇花冠","sparkle",4], ["44b","雪顶","sober",3],
  ["4bb","暮色双份","sober",3], ["4dg","冬日糖果","frost",4], ["14d","樱花落","blush",3],
  ["0ch","浅滩","bubbles",3], ["09e","面包房","hiccup",3], ["0eg","丰收节","glow",4],
  ["0ad","红谷","blush",3], ["1af","五月女王","sparkle",5], ["1dh","石榴石","bubbles",4],
  ["1eg","春日野餐","blush",4], ["1cf","胭脂雪","frost",4], ["29h","霞光","bubbles",3],
  ["2gh","北极光","glow",5,0x14c5c2], ["2af","风铃草","sparkle",4,0x8c88da], ["2bg","寒夜","frost",3],
  ["3eh","迷迭香","smoke",4], ["39d","禁果","flame",4], ["3ag","精灵的口哨","sparkle",4],
  ["9cd","红日","flame",3], ["9eh","橙花汽水","bubbles",3], ["ach","接骨木之夏","bubbles",4],
  ["ceg","风穿绿篱","frost",4], ["cgh","无酒精莫吉托","bubbles",4], ["dfh","花神","blush",4],
  ["afh","仲夏夜之梦","sparkle",5], ["bde","烛台","smoke",4], ["bfh","夜航","bubbles",3],
];
for (const [code,name,kick,grade,color] of specials) house[code] = {name,kick,grade,color,note:POURS[parseInt(code[2],36)].note};

// Beyond the house list, use the structure of a mixed drink: spirit, modifier and finish.
// A liqueur can also be a base. Herbs sharpen citrus, cream softens roast, soda adds lift.
const bodies = ["麦田","荆棘","蓝湖","苦艾","白月","黑麦","杜松","蔗岛","橡木"];
const modifiers = ["橙","花","焙","青柠","樱","蜜","蔷薇","薄荷","苏打"];
const endings = ["金霞","露","余烬","微酸","暮雨","糖霜","微醺","清风","气泡"];
const finishes: Kick[] = ["flame","sparkle","sober","frost","blush","glow","smoke","frost","bubbles"];
const pairs = new Set(["9c","9d","ac","af","ag","ah","bd","be","ce","cg","ch","de","df","dh","eg","fh","gh"]);
export function brew(mix: readonly number[]): Brew {
  const id = key(mix), recipe = house[id];
  const color = recipe?.color ?? blend(mix);
  if (recipe) return { ...recipe, grade:recipe.grade ?? (id[0] === id[2] ? 2 : 3), color, named:true };
  const [base,m,f] = [...mix].sort((a,b) => a-b);
  const note = [...new Set([base,m,f].map(p=>POURS[p].note))].join("，");
  if (base < 9 && m >= 9 && m !== f && !(base === 4 && (m === 12 || f === 12))) {
    const grade = pairs.has(id.slice(1)) ? 3 : 2;
    return { name:bodies[base]+" · "+modifiers[m-9]+endings[f-9], note, grade,
      color, kick:finishes[f-9], named:true };
  }
  const main = m === f ? m : base;
  return { name:"无名特调 · "+POURS[main].name+"底", note, color, grade:1, kick:"none", named:false };
}

export function seal(mix: readonly number[]): Seal {
  const {name,grade,kick,color} = brew(mix);
  return {name,grade,kick,color};
}
