import { GESTURES, type Gesture, type TableGesture } from "../../shared/tavern";
import { icon } from "../icons";

const reactions: Record<Gesture, string> = { fart: "放屁", dice: "掷骰" };
export function tavernControls(): string {
  return `<div class="inn-controls" data-render-key="tavern-controls" aria-label="酒馆互动">
    <div class="inn-stick" data-stick role="group" aria-label="全向移动摇杆" title="拖动摇杆移动，推得越远跑得越快">
      <i aria-hidden="true"><svg viewBox="0 0 32 32"><path d="M16 3 19 13 29 16 19 19 16 29 13 19 3 16 13 13Z"/></svg></i>
    </div>
    <div class="inn-tricks">
      <button data-move="dash" title="按 Shift 冲刺"><span></span>${icon("dash",22)}冲刺</button>
      <button data-move="jump" title="空格跳跃">${icon("jump",22)}跳跃</button>
      <button data-move="sit" title="按 R 回座">${icon("sit",22)}回座</button>
      ${GESTURES.map(key => `<button data-gesture="${key}">${icon(key,22)}${reactions[key]}</button>`).join("")}
      <button data-camera="follow" aria-pressed="false" title="跟随我的角色">${icon("focus",22)}跟随</button>
    </div>
  </div>`;
}

const fx: Record<Gesture, () => string> = {
  fart: () => "<i></i><i></i><i></i><b>噗～</b>",
  dice: () => icon("dice",40),
};
const effects = new Map<string, number>();

export function playGesture(root: HTMLElement, event: TableGesture): void {
  const { playerId, gesture } = event;
  if (!GESTURES.includes(gesture)) return;
  const actors = () => Array.from(root.querySelectorAll<HTMLElement>("[data-actor]")).filter(el => el.dataset.actor === playerId);
  // Keep the actor at the seat and its walking copy in sync, including during a jump.
  for (const actor of actors()) {
    actor.dataset.fx = gesture;
    const el=actor.querySelector<HTMLElement>(".inn-fx")!;
    el.innerHTML = fx[gesture]();
    if (gesture === "dice") {
      const value = document.createElement("b");
      value.textContent = String(event.value);
      el.append(value);
    }
  }
  window.clearTimeout(effects.get(playerId));
  effects.set(playerId, window.setTimeout(() => {
    for (const actor of actors()) {
      delete actor.dataset.fx;
      actor.querySelector(".inn-fx")?.replaceChildren();
    }
    effects.delete(playerId);
  }, gesture === "dice" ? 3000 : 1480));
}
