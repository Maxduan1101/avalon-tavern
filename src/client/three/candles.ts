import * as T from "three";
import type { PrivateNight, PublicRoomState } from "../../shared/game";
import type { Flame } from "../../shared/night";

type Candle = Flame | "team";
export const candleColours = { red: "#ff5446", blue: "#4cbfff", gold: "#ffbe39", team: "#40edc7" };

export function candleSignals(state: Pick<PublicRoomState, "phase" | "night" | "recovery"> | undefined,
                              mine: PrivateNight | null | undefined, me: string, draft: readonly string[]) {
  const signals = new Map<string, Candle>();
  if (!state || state.recovery) return signals;
  if (state.phase === "team") {
    for (const id of draft) signals.set(id, "team");
  } else if (state.phase === "reveal" && state.night?.looking && mine?.raised && mine.flame) {
    for (const id of mine.lit) if (id !== me) signals.set(id, mine.flame);
  }
  return signals;
}

// A single camera-facing quad keeps the flame readable from above and at eye level.
// Bake the glow into its texture so that no extra dynamic lights are needed.
export function makeCandle(kind: Candle) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  const colour = candleColours[kind];
  const glow = ctx.createRadialGradient(64, 60, 4, 64, 60, 62);
  glow.addColorStop(0, colour);
  glow.addColorStop(.42, colour + "88");
  glow.addColorStop(1, colour + "00");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = "#37251e";
  ctx.fillRect(46, 109, 36, 7);
  ctx.fillStyle = "#f9d29a";
  ctx.fillRect(49, 108, 30, 3);
  ctx.fillStyle = colour;
  ctx.fillRect(53, 82, 22, 26);
  ctx.fillStyle = "#ffeed7ce";
  ctx.fillRect(56, 82, 6, 24);
  ctx.beginPath();
  ctx.moveTo(70, 14);
  ctx.bezierCurveTo(66, 38, 91, 47, 83, 68);
  ctx.bezierCurveTo(74, 93, 37, 84, 43, 56);
  ctx.bezierCurveTo(46, 39, 63, 38, 70, 14);
  ctx.shadowBlur = 10;
  ctx.shadowColor = ctx.fillStyle = colour;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(61, 43);
  ctx.bezierCurveTo(69, 53, 87, 74, 64, 79);
  ctx.bezierCurveTo(44, 75, 63, 55, 61, 43);
  ctx.fillStyle = "#fffbd9";
  ctx.fill();
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  const sprite = new T.Sprite(new T.SpriteMaterial({ map, depthWrite: false, toneMapped: false }));
  sprite.center.set(.5, .1);
  sprite.name = kind;
  return sprite;
}
