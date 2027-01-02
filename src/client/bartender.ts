import { ROLE_DEFS, type PublicRoomState } from "../shared/game";
import { isCalled, type NightStep } from "../shared/night";

type Cue = NightStep | "allEvil" | "team" | "vote" | "mission" | "shuffle" | "reject" |
  "success" | "fail" | "speech" | "assassin" | "result";

export interface Direction { line: string; cue: Cue }

/** This announcement is heard by the whole room. Only public rules may affect it. */
export function direction(state: PublicRoomState): Direction | undefined {
  if (state.recovery || state.night?.paused) return;
  const roles = state.tableRules?.roles;
  const step = state.night?.step;
  if (step) {
    switch (step) {
      case "peek": return { cue: step, line: "请看自己的身份牌" };
      case "bow": return { cue: step, line: "所有人请闭眼" };
      case "evil": {
        const called = [...new Set(roles?.filter(role => isCalled("evil", role)))];
        const who = called.map(role => role === "minion" ? "爪牙" : ROLE_DEFS[role].name).join("、");
        return { cue: called.includes("assassin") ? "evil" : "allEvil", line: (who || "坏人") + "请睁眼，互相确认" };
      }
      case "gun": return { cue: step, line: "刺客请睁眼，拿好你的枪" };
      case "merlin": return { cue: step, line: "梅林请睁眼，红烛标出你能看见的坏人" };
      case "percival": return { cue: step, line: roles && !roles.includes("morgana") ? "派西维尔请睁眼，蓝烛前是梅林" :
        "派西维尔请睁眼，蓝烛前是梅林和莫甘娜" };
      case "kin": return { cue: step, line: "平民请睁眼，看看你的同伴" };
      case "together": return { cue: step, line: "所有人请睁眼，记住各自的线索" };
      case "dawn": return { cue: step, line: "天亮了，大家请睁眼" };
    }
  }
  switch (state.phase) {
    case "team": return {cue:"team",line:"队长请选人"};
    case "vote": return {cue:"vote",line:"全员表决"};
    case "proposalResult": return {cue:"reject",line:"队伍未通过"};
    case "mission": return {cue:"mission",line:"队员请出牌"};
    case "missionResult": return state.history.at(-1)?.result === "success"
      ? {cue:"success",line:"任务成功"} : {cue:"fail",line:"任务失败"};
    case "speech": return {cue:"speech",line:"请依次发言"};
    case "assassin": return {cue:"assassin",line:"刺客，请找出梅林"};
    case "result": return {cue:"result",line:"对局结束"};
  }
}
