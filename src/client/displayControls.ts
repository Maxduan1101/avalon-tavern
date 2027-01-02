import { defaults, display, profiles, saveDisplay, shadowsOn, type Profile } from "./display";
import { icon } from "./icons";
import type { TavernSound } from "./tavernSound";
import "./displayControls.css";

export function displayButton() {
  return `<button type="button" class="icon-btn display-button" data-action="settings" title="设置" aria-label="设置" aria-haspopup="dialog">${icon("settings",20)}</button>`;
}

export function bindDisplay(root: HTMLElement, signal: AbortSignal, sound?: TavernSound) {
  root.querySelector("[data-action=settings]")?.addEventListener("click", () => {
    const panel = document.createElement("dialog");
    panel.className = "display-settings";
    panel.setAttribute("aria-label","设置");
    const coarse = matchMedia("(pointer: coarse)").matches;
    panel.innerHTML = `<header><h2>设置</h2><button type="button" data-close aria-label="关闭">${icon("close",20)}</button></header>
      <fieldset><legend>画质</legend><div>${Object.entries(profiles).map(([id, label]) =>
        `<button type="button" data-profile="${id}">${label}</button>`).join("")}</div></fieldset>
      <label>亮度<input type="range" min="70" max="140" step="1" aria-label="亮度"><output></output></label>
      <label>动态阴影<input type="checkbox" data-shadows></label>
      ${sound ? `<label>酒保配音与音效<input type="checkbox" data-action="effects" ${sound.enabled ? "checked" : ""}></label>` : ""}
      <button type="button" data-reset>恢复默认画面</button>`;
    const brightness = panel.querySelector<HTMLInputElement>("input[type=range]")!;
    const shadows = panel.querySelector<HTMLInputElement>("[data-shadows]")!;
    const choices = panel.querySelectorAll<HTMLButtonElement>("[data-profile]");
    const sync = () => {
      for (const choice of choices) choice.setAttribute("aria-pressed", String(choice.dataset.profile === display.profile));
      shadows.checked = shadowsOn(display,coarse);
      brightness.value = String(display.brightness);
      panel.querySelector("output")!.value = display.brightness + "%";
    };
    for (const button of choices) button.onclick = () => {
      saveDisplay({ brightness:display.brightness, profile:button.dataset.profile as Profile });
      sync();
    };
    brightness.oninput = () => { saveDisplay({ ...display, brightness:brightness.valueAsNumber }); sync(); };
    shadows.onchange = () => saveDisplay({ ...display, shadows:shadows.checked });
    if (sound) {
      const effect = panel.querySelector<HTMLInputElement>("[data-action=effects]")!;
      effect.onchange = async () => {
        effect.disabled = true;
        try { await sound.toggle(); }
        catch { effect.parentElement!.append("（不可用）"); return; }
        finally { effect.checked = !!sound.enabled; }
        effect.disabled = false;
      };
    }
    panel.querySelector<HTMLButtonElement>("[data-reset]")!.onclick = () => { saveDisplay(defaults); sync(); };
    panel.querySelector<HTMLButtonElement>("[data-close]")!.onclick = () => panel.close();
    panel.onclose = () => panel.remove();
    panel.onclick = event => {
      if (event.target !== panel) return;
      const rect = panel.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) panel.close();
    };
    sync();
    document.body.appendChild(panel);
    panel.showModal();
  }, { signal });
}
