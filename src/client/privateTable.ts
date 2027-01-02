import { icon } from "./icons";
import { countRoles, profile, profileSchema, type Preset, type TableProfile } from "../shared/tableProfile";
import { ROLE_DEFS, type RoleKey } from "../shared/game";
import { HOUSE_RULES, HOUSE_RULE_IDS, settleHouse, type HouseRuleId } from "../shared/houseRules";
import { nightPlan } from "../shared/night";
export const privateTable = import.meta.env.VITE_PRIVATE_TABLE === "1";
const roleKeys=Object.keys(ROLE_DEFS) as RoleKey[];

/** Every profile kind, including the standard table that has been the default since house rules arrived. */
export const PRESET_LABELS:Record<TableProfile["kind"],string>={standard:"标准",classic:"经典",original:"原版变体",custom:"自定义"};
const PRESET_BLURB:Record<TableProfile["kind"],string>={
 standard:"官方标准阵容，投票也按官方规则。",
 classic:"只留梅林、刺客、亚瑟忠臣和莫德雷德的爪牙。",
 original:"标准阵容，投票沿用原项目的变体规则，五人局的任务人数也按原项目。",
 custom:"房主自己搭配的阵容与任务。",
};
const isPreset=(kind:string):kind is Preset=>kind==="standard"||kind==="classic"||kind==="original";
/** The rules on the board, in a fixed order so the same table always reads the same. */
const activeHouse=(house:readonly HouseRuleId[]):HouseRuleId[]=>HOUSE_RULE_IDS.filter(id=>house.includes(id));

export function ruleSummary(r: TableProfile) {
  const evil = r.roles.filter(key => ROLE_DEFS[key].side === "evil").length;
  const cast = countRoles(r).map(({role,count}) => `${ROLE_DEFS[role].name}${count>1?`×${count}`:""}`).join("、");
  const house = activeHouse(r.house).map(id => HOUSE_RULES[id].name).join("、") || "无";
  return `<div class="inn-rules-summary">
    <strong>${PRESET_LABELS[r.kind]} · ${r.n - evil} 位好人，${evil} 位坏人</strong>
    <p>${PRESET_BLURB[r.kind]}阵容：${cast}。</p>
    <div class="inn-rule-row"><span>任务</span>${r.sizes.map((_, i) => `<b>${i + 1}</b>`).join("")}</div>
    <div class="inn-rule-row"><span>队伍人数</span>${r.sizes.map(n => `<b>${n}</b>`).join("")}</div>
    <div class="inn-rule-row"><span>失败票门槛</span>${r.fails.map(n => `<b>${n}</b>`).join("")}</div>
    <p>${r.tiePass ? "平票通过" : "平票否决"}，${r.leaderYes ? "队长自动赞成" : "队长正常投票"}，${r.anyQuest ? "可任选剩余任务" : "顺序执行任务"}。${r.rejection === "lose" ? "连续 " + r.attempts + " 次否决后反方获胜" : "第 " + r.attempts + " 次提案强制出队"}。</p>
    <p>${r.seconds ? "每阶段 " + r.seconds + " 秒后提醒" : "阶段不限时"}，系统不会自动投票。</p>
    <p>酒馆规矩：${house}。</p>
  </div>`;
}

export interface HouseChoice { id: HouseRuleId; name: string; blurb: string; checked: boolean; disabled: boolean; because: string | null }

/**
 * The house rules exactly as the board would settle them: a rule the roles
 * cannot carry is off and says why, and a narrower rule a wider one already
 * covers is off too. The server settles the same way when the match starts.
 */
export function houseChoices(roles:readonly RoleKey[],asked:readonly HouseRuleId[]):HouseChoice[]{
 const {active}=settleHouse({roles},asked);
 return HOUSE_RULE_IDS.map(id=>{
  const rule=HOUSE_RULES[id];
  const wider=active.find(other=>HOUSE_RULES[other].covers?.includes(id));
  const because=rule.needs?.({roles})??(wider?`已包含在「${HOUSE_RULES[wider].name}」里`:null);
  return {id,name:rule.name,blurb:rule.blurb,checked:active.includes(id),disabled:because!==null,because};
 });
}

/** A preset as the server keeps it: preset roles and voting, plus only the house rules those roles can carry. */
export function presetProfile(n:number,kind:Preset,asked:readonly HouseRuleId[]):TableProfile{
 const base=profile(n,kind);
 return {...base,house:settleHouse({roles:base.roles},asked).active};
}

/** The same table with the ticked house rules, minus whatever its roles cannot support. */
export function withHouse(current:TableProfile,asked:readonly HouseRuleId[]):TableProfile{
 return {...current,house:settleHouse({roles:current.roles},asked).active};
}

export function renderTableRules(r: TableProfile) {
  const plan = nightPlan(r.roles, r.house);
  const calls = [["evil","坏人互认"],["gun","刺客取枪"],["merlin","梅林看红烛"],["percival","派西维尔看蓝烛"],["kin","平民认亲"]].filter(([step]) => plan.includes(step as (typeof plan)[number])).map(([,label]) => label);
  const house = activeHouse(r.house);
  return `<div class="modal-overlay" data-action="close-modal">
    <article class="modal-content inn-help" data-modal-panel>
      <div class="modal-header"><h2>本桌规则</h2>
        <button class="modal-close" data-action="close-modal" aria-label="关闭">${icon("close")}</button>
      </div>
      <div class="modal-body">
        ${ruleSummary(r)}
        <h3>入夜仪式</h3>
        ${plan.includes("together")
          ? "<p>本桌开了「速夜」。看牌、闭眼后，所有人一起睁眼，各自看烛火。每个人都点完「看完，闭眼」才天亮。</p>"
          : `<p>点牌翻开身份，点「看完了」扣回去。等大家看完，一起闭眼。${calls.length ? `酒保依次叫醒大家，顺序为${calls.join("、")}。` : ""}轮到你时点「抬头睁眼」。红烛标出坏人，蓝烛标出可能的梅林，金烛标出同伴。每位睁眼的人都点完「看完，闭眼」后，酒保才会继续。</p>`}
        ${r.roles.includes("assassin") ? `<h3>左轮</h3>
        <p>三个任务成功后进入终局：藏锋者讨论，刺客掏出左轮指一个人。打中梅林，反方翻盘；指错了，正方获胜。之后公开全员身份。</p>
        ${r.house.includes("quickDraw") ? "<p>本桌开了「随时掏枪」：入夜仪式结束后，刺客想好了就能掏枪，不必等到终局。早开枪打中梅林，反方立刻获胜；打错则左轮炸膛，刺客倒在自己的枪下，正方获胜。</p>" : ""}
        <p>三个任务失败${r.rejection === "lose" ? "或连续否决达到上限" : ""}，反方已经赢了，这一枪不再改变胜负。</p>` : "<p>本桌没有刺客和左轮。三个任务成功则正方胜，三个任务失败则反方胜。</p>"}
        <h3>酒馆里走动</h3>
        <p>暖灯下的圆桌是你们的主桌，周围还有八张空桌。等人或组队时，点「离座」后用 WASD、方向键或摇杆走动，也可以点地面走过去。手机上按住左半边空白处，向任意方向拖动。推得越远，走得越快。</p>
        <p>坐着时按 W 伸头，S 收短，方向键平移或升降。松手停住，R 收回。在「动作」里可以关闭「移动脖子」。1 举手，2 摇头，3 点头，4 挑衅。摇杆推得越远，走得越快。</p>
        <p>单击场景或按 V 自由环视，Esc 释放鼠标。右手拖动环视，走近门窗或灯具可以点一下，电脑按 E。离座后按空格跳跃，R 回座，F 看全桌。手机上点「跳跃」「回座」「全桌」即可。</p>
        <h3>吧台调酒</h3>
        <p>走到吧台旁点「吧台」。拖动视角，点酒架上的瓶子，再点杯子。点台面归瓶。空手点酒杯就能拿起。</p>
        <p>E 取用，R 归瓶或洗杯，Esc 离开吧台。</p>
        <h3>酒馆规矩</h3>
        ${house.length ? house.map(id => `<p><strong>${HOUSE_RULES[id].name}</strong> ${HOUSE_RULES[id].blurb}</p>`).join("") : "<p>本桌没有额外规矩。</p>"}
        <p>玩家离线或切到后台时，系统会等玩家回来操作。</p>
        <h3>组队与出牌</h3>
        <p>队长点选小人填满空位。绿灯赞成，红灯反对。${r.house.includes("secretBallot") ? "暗票只公布票数。" : "全员投完后一起亮灯。"}</p>
        <p>队员看清两张牌再点选一张。好人只能出成功。酒保收齐后洗牌，逐张翻开。</p>
        <p>投票结束前队长可以撤销车队，已投选票作废。强制发车后，打出首张任务牌前仍可撤销。</p>
      </div>
    </article>
  </div>`;
}

let editorBoundTo:Document|null=null;
/**
 * main.ts only wires the save button, so a preset or house-rule change borrows
 * that click: the editor stays the one place that reads itself, and the server
 * settles the same set again.
 */
export function bindRuleEditor(root:Document=document):void{
 if(editorBoundTo===root)return;
 editorBoundTo=root;
 root.addEventListener("change",event=>{
  const target=event.target as Element|null;
  if(!target?.closest?.(".table-rules"))return;
  if(target.id!=="private-preset"&&!target.matches?.("input[data-house-rule]"))return;
  root.querySelector<HTMLButtonElement>("[data-private-save]")?.click();
 });
}

export function ruleEditor(r:TableProfile,host:boolean){
 if(typeof document!=="undefined"&&typeof document.addEventListener==="function")bindRuleEditor();
 const off=host?"":" disabled";
 const x=(value:string,txt:string,current:string)=>`<option value="${value}" ${value===current?"selected":""}>${txt}</option>`;
 const presets=(["standard","classic","original","custom"] as const).map(kind=>x(kind,PRESET_LABELS[kind],r.kind)).join("");
 const house=houseChoices(r.roles,r.house).map(c=>`<label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" id="house-${c.id}" value="${c.id}" data-house-rule="${c.id}" ${c.checked?"checked":""}${c.disabled||!host?" disabled":""}><span><strong>${c.name}</strong><small style="display:block">${c.blurb}</small>${c.because?`<small style="display:block" data-house-because="${c.id}">${c.because}</small>`:""}</span></label>`).join("");
 return `<details class="table-rules" data-render-key="private-rules" data-private-n="${r.n}"><summary>本桌规则 · ${r.n} 人档</summary>${ruleSummary(r)}<label>预设 <select id="private-preset"${off}>${presets}</select></label><div class="profile-grid" id="private-custom">${roleKeys.map(k=>`<label>${ROLE_DEFS[k].name}<input type="number" min="0" max="${["minion","servant"].includes(k)?10:1}" id="role-${k}" value="${r.roles.filter(x=>x===k).length}"${off}></label>`).join("")}<label>五轮任务人数<input id="private-sizes" value="${r.sizes.join(",")}"${off}></label><label>逐轮失败牌门槛<input id="private-fails" value="${r.fails.join(",")}"${off}></label><label>否决结局<select id="private-rejection"${off}>${x("lose","连续否决反方胜",r.rejection)}${x("force","末次强制出发",r.rejection)}</select></label><label>第几次提案<input id="private-attempts" type="number" value="${r.attempts}" min="1" max="10"${off}></label><label>提醒秒数（0 不限）<input id="private-seconds" type="number" value="${r.seconds}" min="0" max="120"${off}></label>${([["tiePass","平票通过"],["leaderYes","队长自动赞成"],["anyQuest","不按顺序选任务"]] as const).map(([k,t])=>`<label><input type="checkbox" id="private-${k}" ${r[k]?"checked":""}${off}>${t}</label>`).join("")}</div><p><strong>酒馆规矩</strong> ${host?"勾选后立即生效。":"只有房主可以改。"}</p><div class="profile-grid" id="private-house" style="grid-template-columns:minmax(0,1fr)">${house}</div>${host?`<button class="btn btn-secondary" data-private-save>保存规则并重新准备</button>`:""}</details>`;
}
export function readEditor(n:number):TableProfile{
 const input=(id:string)=>document.querySelector<HTMLInputElement>("#"+id)!;
 const asked=[...document.querySelectorAll<HTMLInputElement>("input[data-house-rule]:checked")].map(box=>box.value as HouseRuleId);
 const k=input("private-preset").value;
 if(isPreset(k))return presetProfile(n,k,asked);
 const base=profile(n);base.kind="custom";base.roles=roleKeys.flatMap(k=>{const v=Number(input("role-"+k).value);if(!Number.isInteger(v)||v<0||v>10)throw Error("角色数量无效");return Array<RoleKey>(v).fill(k)});
 for(const k of ["sizes","fails"] as const)base[k]=input("private-"+k).value.trim().split(/[，、,/\s]+/).map(Number);
 base.attempts=Number(input("private-attempts").value);base.seconds=Number(input("private-seconds").value);base.rejection=input("private-rejection").value==="force"?"force":"lose";
 for(const k of ["tiePass","leaderYes","anyQuest"] as const)base[k]=input("private-"+k).checked;
 const r=withHouse(base,asked);
 if(!profileSchema.safeParse(r).success)throw Error("请检查牌数、阵营、配对角色及任务人数。");return r;
}
