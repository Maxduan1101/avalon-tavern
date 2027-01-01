import { icon } from "./icons";
import "./base-theme.css";
import "./tavernEntry.css";
import { bindAvatarPicker, tavernEntry } from "./tavernEntry";

export function bindAccessForm(root: Document, submit: typeof fetch, enter: () => void): void {
  const form = root.querySelector<HTMLFormElement>("#access-form");
  const input = root.querySelector<HTMLInputElement>("#access-code");
  const button = form?.querySelector<HTMLButtonElement>("button[type=submit]");
  const error = root.querySelector<HTMLElement>("#access-error");
  if (!form || !input || !button || !error) return;
  let pending = false;
  input.addEventListener("input", () => {
    error.textContent = "";
    input.removeAttribute("aria-invalid");
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (pending) return;
    if (!input.value.trim()) {
      error.textContent = "请输入入场暗号。";
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    pending = true;
    button.disabled = true;
    button.textContent = "验证中…";
    form.setAttribute("aria-busy", "true");
    error.textContent = "";
    input.removeAttribute("aria-invalid");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await submit("/api/access", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: input.value }), signal: controller.signal,
      });
      const result: { ok?: boolean; error?: string } = await response.json();
      if (response.ok && result.ok === true) {
        enter();
        return;
      }
      error.textContent = result.error ?? "验证失败，请重试。";
      input.setAttribute("aria-invalid", "true");
      input.focus();
    } catch {
      error.textContent = "暂时无法连接服务器，请重试。";
    } finally {
      clearTimeout(timeout);
      pending = false;
      button.disabled = false;
      button.textContent = "入座酒馆";
      form.removeAttribute("aria-busy");
    }
  });
}

const entrance = document.querySelector("#access");
if (entrance) {
  entrance.innerHTML = tavernEntry("", true);
  bindAvatarPicker(entrance);
  entrance.querySelector("[data-random-name]")?.addEventListener("click", () => {
    const nick = entrance.querySelector<HTMLInputElement>("#private-nickname")!;
    const pick = (letters: string) => letters[Math.floor(Math.random() * letters.length)];
    nick.value = pick("星青长北云暮江月凌夜") + pick("河禾风辰舟雪岚霜川影");
  });
}
const toggle = document.querySelector<HTMLButtonElement>("#toggle-code");
const code = document.querySelector<HTMLInputElement>("#access-code");
if (toggle && code) {
  toggle.innerHTML = icon("eye", 22);
  toggle.addEventListener("click", () => {
    const show = code.type === "password";
    code.type = show ? "text" : "password";
    toggle.innerHTML = icon(show ? "hidden" : "eye", 22);
    toggle.title = show ? "隐藏暗号" : "显示暗号";
    toggle.setAttribute("aria-label", toggle.title);
    code.focus();
  });
}
bindAccessForm(document, fetch, () => {
  const nick=document.querySelector<HTMLInputElement>("#private-nickname");if(nick?.value.trim())sessionStorage.setItem("avalon-first-nickname",nick.value.trim());
  // Keep invitation parameters, but never leave the user on the standalone gate document.
  if (window.location.pathname === "/access.html") window.location.replace(`/${window.location.search}${window.location.hash}`);
  else window.location.reload();
});
