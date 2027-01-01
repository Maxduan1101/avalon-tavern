import { AVATARS, type Avatar } from "../shared/tavern";
import { icon } from "./icons";
import { seatPortraitMarkup } from "./portraits";
import { escapeHtml } from "./viewHelpers";

const AVATAR_KEY = "avalon-tavern-avatar";
const names: Record<Avatar, string> = {
  moss: "薄荷黑猫", kid: "小悟空", phone: "白衫少年", bun: "团子和橘子", ice: "琪露诺 Fumo", twin: "初音未来",
  pig: "歪冠猪王", frog: "豆芽蛙", cat: "星帽猫巫", fox: "狐狸游侠", panda: "熊猫师父",
  rabbit: "垂耳兔", shark: "鲨鱼船长", owl: "猫头鹰学者", dog: "金毛骑士", goat: "山羊长老",
};

export function savedAvatar(): Avatar {
  const choice = localStorage.getItem(AVATAR_KEY) as Avatar;
  return AVATARS.includes(choice) ? choice : "moss";
}

export function saveAvatar(avatar: Avatar) {
  localStorage.setItem(AVATAR_KEY, avatar);
}

export function avatarPicker(active: Avatar): string {
  return `<div class="guise" role="group" aria-label="选择造型">
    <div class="guise-title"><span>选择造型</span><strong data-avatar-name>${names[active]}</strong></div>
    <div class="guise-grid">${[...AVATARS.slice(10),...AVATARS.slice(0,10)].map((avatar, i) =>
      `<button type="button" data-avatar="${avatar}" title="${names[avatar]}" aria-label="${names[avatar]}" aria-pressed="${active === avatar}">
        ${seatPortraitMarkup(i,"",avatar)}<i>${icon("check", 13)}</i>
      </button>`).join("")}</div>
  </div>`;
}

// Test the actual context before fetching Three. Some devices expose the API
// while disabling WebGL, and a successful context can be reused by the renderer.
export function webglCanvas(): HTMLCanvasElement | null {
  if (typeof WebGL2RenderingContext === "undefined") return null;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: true, powerPreference: "low-power" });
    return gl && !gl.isContextLost() ? canvas : null;
  } catch {
    return null;
  }
}

async function launchPreview(host: HTMLElement) {
  if (!host.isConnected) return;
  const canvas = webglCanvas();
  if (canvas) {
    try {
      const { preview } = await import("./three/preview");
      if (host.isConnected) preview(host, canvas);
      return;
    } catch {
      // A renderer or bundle failure should still leave a usable entrance.
    }
  }
  host.dataset.preview = "flat";
}

export function bindAvatarPicker(root: ParentNode, signal?: AbortSignal, change: (avatar: Avatar) => void = saveAvatar) {
  const hero = root.querySelector<HTMLElement>(".inn-picture");
  function syncPortrait() {
    if (!hero || hero.dataset.preview !== "pending") return;
    const sprite = root.querySelector<HTMLElement>("[data-avatar][aria-pressed=true] .inn-art");
    for (const art of ["fumo-art", "miku-art"]) hero.classList.toggle(art, !!sprite?.classList.contains(art));
    if (sprite) for (const prop of ["--portrait-x", "--portrait-y"]) {
      hero.style.setProperty(prop, sprite.style.getPropertyValue(prop));
    }
  }
  if (hero && !hero.dataset.preview) {
    hero.dataset.preview = "pending";
    syncPortrait();
    // The seat form is briefly mounted during automatic entry and reconnects.
    const entering = root.querySelector("#seat-form") &&
      (sessionStorage.getItem("avalon-first-nickname") || root.querySelector("[data-action=rejoin]"));
    if (entering) window.setTimeout(() => void launchPreview(hero), 1200);
    else requestAnimationFrame(() => void launchPreview(hero));
  }
  const buttons = root.querySelectorAll<HTMLButtonElement>("[data-avatar]");
  for (const button of buttons) button.addEventListener("click", () => {
    const avatar = button.dataset.avatar as Avatar;
    for (const item of buttons) item.setAttribute("aria-pressed", String(button === item));
    syncPortrait();
    const title = root.querySelector("[data-avatar-name]");
    if (title) title.textContent = names[avatar];
    change(avatar);
  }, { signal });
}

export function tavernEntry(name: string, gate: boolean, rejoin = false): string {
  const nickname = gate ? "private-nickname" : "nameInput";
  return `<div class="inn-entry">
    <div class="inn-picture" aria-hidden="true"></div>
    <section class="inn-welcome" aria-labelledby="access-title">
      <header><h1 id="access-title">阿瓦隆酒馆</h1>
        <p><i></i>AVALON TAVERN<i></i></p>
      </header>
      <form id="${gate ? "access-form" : "seat-form"}">
        ${avatarPicker(savedAvatar())}
        <label class="inn-field" for="${nickname}">${icon("user", 20)}
          <input id="${nickname}" aria-label="你的昵称" value="${escapeHtml(name)}" placeholder="你的昵称" maxlength="16" autocomplete="nickname" required>
          <button title="随机昵称" aria-label="随机昵称" type="button" data-random-name>${icon("dice", 21)}</button>
        </label>
        ${gate ? `<label class="inn-field" for="access-code">${icon("lock", 20)}
          <input id="access-code" aria-label="入场暗号" name="code" type="password" autocomplete="current-password" maxlength="128" required aria-describedby="access-error" placeholder="入场暗号">
          <button type="button" id="toggle-code" aria-label="显示暗号" title="显示暗号"></button>
        </label><p id="access-error" role="alert" aria-live="polite"></p>` : ""}
        <button class="inn-enter" ${gate ? 'type="submit"' : 'type="button" data-action="create"'}>入座酒馆</button>
        ${rejoin ? '<button type="button" class="btn btn-secondary" data-action="rejoin">回到座位</button>' : ""}
      </form>
      <footer>${icon("users", 16)} 5–10 人 <b>◆</b> 好友圆桌 <b>◆</b> 语音请用 QQ 电话</footer>
    </section>
  </div>`;
}
