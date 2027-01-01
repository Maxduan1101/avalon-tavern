import { icon } from "./icons";
import { profile, profileSchema, type TableProfile } from "../shared/tableProfile";
import { ROLE_DEFS, type RoleKey } from "../shared/game";
export const privateTable = import.meta.env.VITE_PRIVATE_TABLE === "1";
const roleKeys=Object.keys(ROLE_DEFS) as RoleKey[];
export function ruleSummary(r: TableProfile) {
  const evil = r.roles.filter(key => ROLE_DEFS[key].side === "evil").length;
  const kind = { classic: "经典", original: "原项目变体", custom: "自定义" }[r.kind];
  return `<div class="inn-rules-summary">
    <strong>${kind} · ${r.n - evil} 位好人，${evil} 位坏人</strong>
    <div class="inn-rule-row"><span>任务</span>${r.sizes.map((_, i) => `<b>${i + 1}</b>`).join("")}</div>
    <div class="inn-rule-row"><span>队伍人数</span>${r.sizes.map(n => `<b>${n}</b>`).join("")}</div>
    <div class="inn-rule-row"><span>失败票门槛</span>${r.fails.map(n => `<b>${n}</b>`).join("")}</div>
    <p>${r.tiePass ? "平票通过" : "平票否决"}，${r.leaderYes ? "队长自动赞成" : "队长正常投票"}，${r.anyQuest ? "可任选剩余任务" : "顺序执行任务"}。${r.rejection === "lose" ? "连续 " + r.attempts + " 次否决后反方获胜" : "第 " + r.attempts + " 次提案强制出队"}。</p>
    <p>${r.seconds ? "每阶段 " + r.seconds + " 秒后提醒" : "阶段不限时"}，系统不会自动投票。</p>
  </div>`;
}

export function renderTableRules(r: TableProfile) {
  return `<div class="modal-overlay" data-action="close-modal">
    <article class="modal-content inn-help" data-modal-panel>
      <div class="modal-header"><h2>本桌规则</h2>
        <button class="modal-close" data-action="close-modal" aria-label="关闭">${icon("close")}</button>
      </div>
      <div class="modal-body">
        ${ruleSummary(r)}
        ${r.roles.includes("assassin") ? `<h3>刺杀梅林</h3>
        <p>胜负未定时，刺客可以提前出刀，也可以等三个任务成功后再选人。命中梅林反方胜，选错正方胜。</p>
        <p>三个任务失败${r.rejection === "lose" ? "或连续否决达到上限" : ""}，反方已胜。刺客仍要选人出刀，猜错也不改变胜负。出刀后再公开全员身份。</p>` : "<p>本局没有刺客。三个任务成功则正方胜，三个任务失败则反方胜。</p>"}
        <p>玩家离线或切到后台时，系统会等玩家回来操作。</p>
        <h3>撤销车队</h3>
        <p>投票结束前队长可以撤销车队，已投选票作废。强制发车后，打出首张任务牌前仍可撤销。</p>
        <h3>酒馆互动</h3>
        <p>用方向键或 WASD 走动，Shift 冲刺，空格跳跃，R 回座。拖动圆形摇杆可以向任意方向走，推得越远跑得越快，另一只手可以同时点跳跃。冲刺和跳跃可以连用。右上角可开启动作音效。</p>
        <p>3D 圆桌离座后可以玩跳台挑战。依次跳上 1、2、3 号台，或点目标台自动助跑起跳。回座重置进度，不影响对局。</p>
      </div>
    </article>
  </div>`;
}

export function ruleEditor(r:TableProfile,host:boolean){
 const x=(value:string,txt:string,current:string)=>`<option value="${value}" ${value===current?"selected":""}>${txt}</option>`;
 return `<details class="table-rules" data-render-key="private-rules:${r.n}:${JSON.stringify(r).length}"><summary>本桌规则 · ${r.n} 人档</summary>${ruleSummary(r)}${host?`<label>预设 <select id="private-preset">${x("classic","经典",r.kind)}${x("original","原项目变体",r.kind)}${x("custom","自定义",r.kind)}</select></label><div class="profile-grid" id="private-custom">${roleKeys.map(k=>`<label>${ROLE_DEFS[k].name}<input type="number" min="0" max="${["minion","servant"].includes(k)?10:1}" id="role-${k}" value="${r.roles.filter(x=>x===k).length}"></label>`).join("")}<label>五轮任务人数<input id="private-sizes" value="${r.sizes.join(",")}"></label><label>逐轮失败牌门槛<input id="private-fails" value="${r.fails.join(",")}"></label><label>否决结局<select id="private-rejection">${x("lose","连续否决反方胜",r.rejection)}${x("force","末次强制出发",r.rejection)}</select></label><label>第几次提案<input id="private-attempts" type="number" value="${r.attempts}" min="1" max="10"></label><label>提醒秒数（0 不限）<input id="private-seconds" type="number" value="${r.seconds}" min="0" max="120"></label>${([["tiePass","平票通过"],["leaderYes","队长自动赞成"],["anyQuest","不按顺序选任务"]] as const).map(([k,t])=>`<label><input type="checkbox" id="private-${k}" ${r[k]?"checked":""}>${t}</label>`).join("")}</div><button class="btn btn-secondary" data-private-save>保存规则并重新准备</button>`:""}</details>`;
}
export function readEditor(n:number):TableProfile{
 const input=(id:string)=>document.querySelector<HTMLInputElement>("#"+id)!;
 const k=input("private-preset").value;if(k==="classic"||k==="original")return profile(n,k);
 const r=profile(n);r.kind="custom";r.roles=roleKeys.flatMap(k=>{const v=Number(input("role-"+k).value);if(!Number.isInteger(v)||v<0||v>10)throw Error("角色数量无效");return Array<RoleKey>(v).fill(k)});
 for(const k of ["sizes","fails"] as const)r[k]=input("private-"+k).value.trim().split(/[，、,/\s]+/).map(Number);
 r.attempts=Number(input("private-attempts").value);r.seconds=Number(input("private-seconds").value);r.rejection=input("private-rejection").value==="force"?"force":"lose";
 for(const k of ["tiePass","leaderYes","anyQuest"] as const)r[k]=input("private-"+k).checked;
 if(!profileSchema.safeParse(r).success)throw Error("请检查牌数、阵营、配对角色及任务人数。");return r;
}
