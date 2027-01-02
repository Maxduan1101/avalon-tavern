import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TavernSound } from "./tavernSound";

const node = () => ({ connect: (other: unknown) => other, disconnect: vi.fn() });

class TestContext {
  state = "suspended";
  currentTime = 8;
  destination = node();
  onstatechange?: () => void;
  resume() { this.state = "running"; this.onstatechange?.(); }
  suspend() { this.state = "suspended"; this.onstatechange?.(); }
  createWaveShaper = () => ({ ...node(), curve: new Float32Array() });
  createBuffer = vi.fn((_channels: number, length: number) => {
    const samples = new Float32Array(length);
    return { getChannelData: () => samples };
  });
  createBufferSource = vi.fn(() => ({
    ...node(), start: vi.fn(), stop: vi.fn(), buffer: null, playbackRate: { value: 1 }, onended: () => {},
  }));
  createGain = vi.fn(() => ({ ...node(), gain: { value: 1 } }));
  createStereoPanner = vi.fn(() => ({ ...node(), pan: { value: 0 } }));
}

describe("TavernSound", () => {
  let ctx: TestContext;
  let tab: EventTarget & { hidden: boolean };
  let sound: TavernSound;

  beforeEach(() => {
    tab = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal("document", tab);
    ctx = new TestContext();
    vi.stubGlobal("AudioContext", vi.fn(function () { return ctx; }));
    sound = new TavernSound();
  });

  afterEach(() => { vi.unstubAllGlobals(); });

  it("starts muted, discards input while silent and never replays old bounces after resuming", async () => {
    expect(sound.enabled).toBe(false);
    sound.play("fart");
    expect(AudioContext).not.toHaveBeenCalled();
    await sound.toggle();
    expect(sound.enabled).toBe(true);
    expect(ctx.createBufferSource).not.toHaveBeenCalled();
    sound.play("dice");
    const die = ctx.createBufferSource.mock.results[0].value;
    await sound.toggle();
    expect(sound.enabled).toBe(false);
    expect(die.stop).toHaveBeenCalledOnce();
    expect(die.disconnect).toHaveBeenCalledOnce();
    sound.play("land");
    await sound.toggle();
    expect(ctx.createBufferSource).toHaveBeenCalledOnce();
  });

  it("clears voices on page hide and audio interruption, dropping actions until active", async () => {
    await sound.toggle();
    sound.play("jump");
    tab.hidden = true;
    tab.dispatchEvent(new Event("visibilitychange"));
    expect(ctx.createBufferSource.mock.results[0].value.stop).toHaveBeenCalledOnce();
    sound.play("land");
    tab.hidden = false;
    sound.play("land");
    ctx.suspend();
    expect(ctx.createBufferSource.mock.results[1].value.stop).toHaveBeenCalledOnce();
    sound.play("step");
    ctx.resume();
    expect(ctx.createBufferSource).toHaveBeenCalledTimes(2);
  });

  it("clamps spatial controls and speed, rotates cached variants and separates surfaces", async () => {
    await sound.toggle();
    sound.play("step", { gain: -1 });
    sound.play("step", { gain: 0 });
    expect(ctx.createBuffer).not.toHaveBeenCalled();
    for (let i = 0; i < 4; i++) {
      sound.play("step", { pan: i ? 10 : -10, speed: i ? 10 : -10, gain: 9 });
      ctx.createBufferSource.mock.results[i].value.onended();
    }
    expect(ctx.createBuffer).toHaveBeenCalledTimes(3);
    const [first, second, third, fourth] = ctx.createBufferSource.mock.results.map(result => result.value);
    expect(first.buffer).not.toBe(second.buffer);
    expect(second.buffer).not.toBe(third.buffer);
    expect(fourth.buffer).toBe(first.buffer);
    expect(first.playbackRate.value).toBeLessThan(second.playbackRate.value);
    expect(ctx.createGain.mock.results[1].value.gain.value).toBe(1);
    expect(ctx.createStereoPanner.mock.results[0].value.pan.value).toBe(-1);
    expect(ctx.createStereoPanner.mock.results[1].value.pan.value).toBe(1);
    sound.play("step", { surface: "felt" });
    sound.play("step", { surface: "crate" });
    expect(ctx.createBuffer).toHaveBeenCalledTimes(5);
  });

  it("bounds simultaneous voices and leaves room for gestures under a burst of footsteps", async () => {
    await sound.toggle();
    for (let i = 0; i < 40; i++) sound.play("step");
    expect(ctx.createBufferSource).toHaveBeenCalledTimes(5);
    for (let i = 0; i < 40; i++) sound.play("fart");
    expect(ctx.createBufferSource).toHaveBeenCalledTimes(14);
    ctx.createBufferSource.mock.results[5].value.onended();
    sound.play("dice");
    expect(ctx.createBufferSource).toHaveBeenCalledTimes(15);
  });

  it("schedules the stream after the bottle tips and cancels it on mute", async () => {
    sound.play("pick");
    expect(ctx.createBuffer).not.toHaveBeenCalled();
    await sound.toggle();
    sound.play("pick");
    sound.play("pour");
    const [pick, pour] = ctx.createBufferSource.mock.results.map(result => result.value);
    expect(pick.start).toHaveBeenCalledWith();
    expect(pour.start).toHaveBeenCalledExactlyOnceWith(ctx.currentTime + .4712);
    await sound.toggle();
    expect(pour.stop).toHaveBeenCalledOnce();
    await sound.toggle();
    expect(ctx.createBufferSource).toHaveBeenCalledTimes(2);
    sound.play("clink");
    expect(ctx.createBufferSource.mock.results[2].value.start).toHaveBeenCalledWith();
  });

  it("reuses the same quiet bar clips regardless of the floor surface", async () => {
    await sound.toggle();
    for (const surface of ["wood", "felt", "crate", "wood"] as const) {
      for (const action of ["pick", "pour", "clink"] as const) {
        sound.play(action, { surface });
        ctx.createBufferSource.mock.results.at(-1)!.value.onended();
      }
    }
    expect(ctx.createBuffer).toHaveBeenCalledTimes(9);
    for (const result of ctx.createBuffer.mock.results) {
      const samples: Float32Array = result.value.getChannelData();
      expect(samples.length).toBeLessThanOrEqual(24000 * .7);
      expect(samples.every(sample => Math.abs(sample) < .12)).toBe(true);
    }
  });

  it("builds finite, level-controlled clips with a quiet tail for every action", async () => {
    await sound.toggle();
    for (const action of ["step", "jump", "land", "fart", "dice", "pick", "pour", "clink"] as const) {
      sound.play(action);
      const samples: Float32Array = ctx.createBuffer.mock.results.at(-1)!.value.getChannelData();
      const peak = samples.reduce((value, sample) => Math.max(value, Math.abs(sample)), 0);
      expect(peak).toBeGreaterThan(.03);
      expect(peak).toBeLessThan(.37);
      expect(Math.abs(samples.at(-1)!)).toBeLessThan(.0001);
    }
  });
});
