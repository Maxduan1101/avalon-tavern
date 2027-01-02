import { cast, outfits as AVATARS, visibleOutfit } from "./animals";
import { DEFAULT_AVATAR, normalizeAvatar, type Avatar } from "../shared/tavern";
import { display } from "./display";
import { displayButton } from "./displayControls";
import { icon } from "./icons";
import { seatPortraitMarkup } from "./portraits";
import { escapeHtml } from "./viewHelpers";

const AVATAR_KEY = "avalon-tavern-avatar";
const names: Record<Avatar, string> = {
  pig: cast.pig[1], fox: cast.fox[1], dog: cast.dog[1], goat: cast.goat[1], rabbit: cast.rabbit[1], shark: cast.shark[1],
  moss: "薄荷黑猫", kid: "小悟空", phone: "白衫少年", bun: "团子和橘子",
  ice: "琪露诺 Fumo", penguin: "雪团企鹅", snowcat: "奶盖白猫", rose: "蔷薇", blush: "浅绯",
};

export function savedAvatar(): Avatar {
  const stored = localStorage.getItem(AVATAR_KEY);
  const choice = normalizeAvatar(stored);
  if (choice && choice !== stored) saveAvatar(choice);
  return visibleOutfit(choice ?? DEFAULT_AVATAR);
}

export function saveAvatar(avatar: Avatar) {
  localStorage.setItem(AVATAR_KEY, avatar);
}

export function avatarPicker(active: Avatar): string {
  active = visibleOutfit(active);
  return `<div class="guise" role="group" aria-label="选择造型">
    <div class="guise-title"><span>选择造型</span><strong data-avatar-name>${names[active]}</strong></div>
    <div class="guise-grid">${AVATARS.map((avatar, i) =>
      `<button type="button" data-avatar="${avatar}" title="${names[avatar]}" aria-label="${names[avatar]}" aria-pressed="${active === avatar}">
        ${seatPortraitMarkup(i,"",avatar)}<span class="guise-name">${names[avatar]}</span><i>${icon("check", 13)}</i>
      </button>`).join("")}</div>
  </div>`;
}

/** Browse locally. Only choosing a thumbnail or wearing the preview changes the seat. */
export function wardrobe(active: Avatar) {
  active = visibleOutfit(active);
  return `<div class="modal-overlay" data-action="close-modal">
    <section class="modal-content inn-wardrobe" data-modal-panel aria-label="换个造型">
      <div class="modal-header"><h2>换个造型</h2><button class="modal-close" data-action="close-modal" aria-label="关闭">${icon("close")}</button></div>
      <div class="modal-body">
        <div class="guise-folio" data-look="${active}">
          <div class="guise-print">
            <span class="guise-figure" aria-hidden="true"></span>
          </div>
          <div class="guise-leaf">
            <button type="button" data-turn="-1" aria-label="上一张立绘">${icon("left",18)}</button>
            <button type="button" data-wear aria-live="polite">${icon("shirt",16)}<span>${names[active]}</span></button>
            <button type="button" data-turn="1" aria-label="下一张立绘">${icon("right",18)}</button>
          </div>
        </div>
        ${avatarPicker(active)}
      </div>
    </section>
  </div>`;
}

function bindFolio(folio: HTMLElement, buttons: NodeListOf<HTMLButtonElement>, signal?: AbortSignal) {
  const print = folio.querySelector<HTMLElement>(".guise-print")!;
  const wear = folio.querySelector<HTMLButtonElement>("[data-wear]")!;
  const label = wear.querySelector("span")!;
  let index = AVATARS.indexOf(folio.dataset.look as Avatar);
  function show(i: number) {
    index = (i+buttons.length)%buttons.length;
    const avatar = AVATARS[index];
    const sprite = buttons[index].querySelector<HTMLElement>(".inn-art")!;
    print.classList.toggle("animal-art",sprite.classList.contains("animal-art"));
    for (const axis of ["--animal","--portrait-x","--portrait-y"]) {
      print.style.setProperty(axis,sprite.style.getPropertyValue(axis));
    }
    folio.dataset.look = avatar;
    wear.setAttribute("aria-label", "换上" + names[avatar]);
    label.textContent = names[avatar];
  }
  show(index);
  buttons.forEach((button, i) => {
    // Opening the wardrobe beneath a stationary cursor must keep the current outfit.
    button.addEventListener("pointermove", event => {
      if (event.pointerType === "mouse" && index !== i) show(i);
    }, {signal});
    button.addEventListener("focus", () => show(i), {signal});
  });
  wear.addEventListener("click", () => buttons[index].click(), {signal});
  for (const turn of folio.querySelectorAll<HTMLButtonElement>("[data-turn]")) {
    turn.addEventListener("click", () => show(index+Number(turn.dataset.turn)), {signal});
  }
  folio.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    show(index+(event.key === "ArrowLeft" ? -1 : 1));
  }, {signal});
  let start = 0;
  print.addEventListener("pointerdown", event => {
    if (!event.isPrimary) return;
    start = event.clientX;
    print.setPointerCapture(event.pointerId);
  }, {signal});
  print.addEventListener("pointerup", event => {
    if (!print.hasPointerCapture(event.pointerId)) return;
    const dx = event.clientX-start;
    if (Math.abs(dx)>32) show(index+(dx>0 ? -1 : 1));
  }, {signal});
}

// Test the actual context before fetching Three. Some devices expose the API
// while disabling WebGL, and a successful context can be reused by the renderer.
export function webglCanvas(): HTMLCanvasElement | null {
  if (typeof WebGL2RenderingContext === "undefined") return null;
  try {
    const canvas = document.createElement("canvas");
    const powerPreference = display.profile === "low" ? "low-power" : display.profile === "auto" ? "default" : "high-performance";
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: true, powerPreference });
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
    hero.classList.toggle("animal-art", !!sprite?.classList.contains("animal-art"));
    hero.classList.toggle("fumo-art", !!sprite?.classList.contains("fumo-art"));
    if (sprite) for (const prop of ["--animal","--portrait-x", "--portrait-y"]) {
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
  const folio = root.querySelector<HTMLElement>(".guise-folio");
  if (folio) bindFolio(folio, buttons, signal);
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

/** No seat or placeholder room is allocated while looking around the hall. */
export function tavernFoyer(draft: { name: string; roomCode: string }, dressing: boolean, flat: boolean, rejoining: boolean) {
  const avatar = savedAvatar();
  return `<main class="tavern-foyer" data-render-key="foyer" ${flat ? "data-flat" : ""}>
    <div class="inn-world" data-render-key="foyer-scene" aria-hidden="true"></div>
    ${flat ? "" : displayButton()}
    <header class="foyer-title">
      <h1>阿瓦隆酒馆</h1>
      <p>AVALON TAVERN</p>
    </header>
    <div class="foyer-dock">
      ${rejoining ? '<button class="inn-enter" data-action="rejoin">回到座位</button>' : `
        <div class="foyer-caption">${icon("users", 16)} 好友圆桌 · 5–10 人</div>
        <form id="seat-form" class="foyer-form">
          <button type="submit" hidden></button>
          <div class="foyer-profile">
            <button type="button" data-action="wardrobe" aria-label="换造型" title="换造型">
              ${seatPortraitMarkup(0, "", avatar)}<span>${icon("shirt", 14)}</span>
            </button>
            <div class="inn-field">
              <input id="nameInput" aria-label="你的昵称" value="${escapeHtml(draft.name)}" placeholder="你的昵称" maxlength="16" autocomplete="nickname" required>
              <button title="随机昵称" aria-label="随机昵称" type="button" data-random-name>${icon("dice", 19)}</button>
            </div>
          </div>
          <div class="inn-field foyer-code">
            <input id="roomInput" aria-label="房间码" placeholder="输入房间码" maxlength="8" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go" value="${escapeHtml(draft.roomCode)}">
            <button type="button" data-action="join">加入${icon("right", 16)}</button>
          </div>
          <button type="button" class="inn-enter" data-action="create">${icon("plus",19)}创建房间</button>
        </form>`}
    </div>
  </main>
  ${dressing ? wardrobe(avatar) : ""}`;
}
