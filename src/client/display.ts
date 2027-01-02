/** Display choices never leave this browser. Keep this module independent of
 * Three so the entry screen can use it before WebGL has been negotiated. */
export const profiles = { auto: "自动", low: "流畅", high: "高清", ultra: "极致" } as const;
export type Profile = keyof typeof profiles;
export type Display = { profile: Profile; brightness: number; shadows?: boolean };
const key = "avalon-display";
export const defaults: Display = { profile: "auto", brightness: 100 };

export function readDisplay(): Display {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "{}");
    return {
      profile: typeof value.profile === "string" && Object.hasOwn(profiles, value.profile) ? value.profile : defaults.profile,
      brightness: Number.isInteger(value.brightness) && value.brightness >= 70 && value.brightness <= 140
        ? value.brightness : defaults.brightness,
      shadows: typeof value.shadows === "boolean" ? value.shadows : undefined,
    };
  } catch {
    return { ...defaults };
  }
}

export let display = readDisplay();
export function saveDisplay(next: Display) {
  display = next;
  try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Private webviews can be memory-only. */ }
}

export function shadowsOn(prefs: Display, coarse: boolean) {
  return prefs.shadows ?? (prefs.profile === "auto" ? !coarse : prefs.profile !== "low");
}

/** A 2x supersampled frame uses four times as many pixels. Limit both the
 * pixel budget and the longest edge, including on ultrawide monitors. */
export function renderRatio(profile: Profile, coarse: boolean, w: number, h: number, dpr: number, maxEdge: number) {
  const [ratio, megapixels] = {
    low: [1, 1.65],
    auto: [Math.min(1.92, Math.max(dpr, 1.65)), coarse ? 1.85 : 4.6],
    high: [coarse ? 2.35 : 2, coarse ? 2.6 : 6.4],
    ultra: [coarse ? 3 : 2.65, coarse ? 3.45 : 8.9],
  }[profile];
  return Math.min(ratio, Math.sqrt(megapixels * 1e6 / (w * h)), maxEdge / Math.max(w, h));
}

/** Fast devices may opt into softer and more finely sampled contact shadows.
 * On touch devices leave room in GPU memory for the multisampled framebuffer. */
export function shadowSize(prefs: Display, coarse: boolean) {
  if (!shadowsOn(prefs, coarse)) return 0;
  if (prefs.profile === "ultra") return coarse ? 2048 : 3072;
  if (prefs.profile === "low" || coarse) return 1024;
  return 2048;
}
