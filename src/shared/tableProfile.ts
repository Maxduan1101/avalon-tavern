import { z } from "zod";
import { ALIGNMENT_COUNTS, ROLE_DEFS, TEAM_SIZES, getRequiredFails, getRoleCounts, type RoleKey } from "./game";
import { DEFAULT_HOUSE, houseSchema } from "./houseRules";
export const TABLE_CODE = "A1CA10";
const range=(a:number,b:number)=>z.number().int().min(a).max(b);
export const profileSchema=z.strictObject({
  kind:z.enum(["standard","classic","original","custom"]), n:range(5,10), roles:z.array(z.enum(Object.keys(ROLE_DEFS) as [RoleKey,...RoleKey[]])).min(5).max(10),
  sizes:z.array(range(1,10)).length(5), fails:z.array(range(1,10)).length(5), tiePass:z.boolean(), leaderYes:z.boolean(), anyQuest:z.boolean(),
  rejection:z.enum(["lose","force"]), attempts:range(1,10), seconds:range(0,120),
  // Tables saved before house rules existed simply have none.
  house:houseSchema.default([])
}).superRefine((r,c)=>{
 const evil=r.roles.filter(k=>ROLE_DEFS[k].side==="evil").length;
 if(r.roles.length!==r.n||!evil||evil===r.n||r.roles.includes("merlin")!==r.roles.includes("assassin")||r.roles.some((k,i)=>!["minion","servant"].includes(k)&&r.roles.indexOf(k)!==i)||r.sizes.some((v,i)=>v>r.n||r.fails[i]>v))c.addIssue({code:"custom",message:"请检查身份总数、阵营、特殊角色配对和各轮任务人数／失败门槛。"});
});
export type TableProfile=z.infer<typeof profileSchema>;
export type Preset = "standard" | "classic" | "original";
/** Percival and Morgana at the table, decided by the official voting rules. */
export const DEFAULT_PRESET: Preset = "standard";
export function profile(n:number,kind:Preset=DEFAULT_PRESET):TableProfile{
 const orig=kind==="original",cast=kind!=="classic",evil=cast?ALIGNMENT_COUNTS[n].evil:({5:2,6:2,7:3,8:3,9:3,10:4} as Record<number,number>)[n];
 const roles:RoleKey[]=cast?getRoleCounts(n).flatMap(a=>Array(a.count).fill(a.role)):["merlin","assassin",...Array(n-evil-1).fill("servant"),...Array(evil-1).fill("minion")];
 return {kind,n,roles,sizes:!orig&&n===5?[2,3,2,3,3]:[...TEAM_SIZES[n]],fails:[0,1,2,3,4].map(i=>getRequiredFails(n,i)),tiePass:orig,leaderYes:orig,anyQuest:orig,rejection:orig?"force":"lose",attempts:orig?n:5,seconds:0,house:[...DEFAULT_HOUSE]};
}
export const countRoles=(r:TableProfile)=>[...new Set(r.roles)].map(role=>({role,count:r.roles.filter(x=>x===role).length}));
export const sideCounts=(r:TableProfile)=>({good:r.roles.filter(k=>ROLE_DEFS[k].side==="good").length,evil:r.roles.filter(k=>ROLE_DEFS[k].side==="evil").length});
export const force=(r:TableProfile,previous:number)=>r.rejection==="force"&&previous>=r.attempts-1;
