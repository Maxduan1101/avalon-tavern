import { describe, expect, it } from "vitest";
import type { MovePose } from "./tavern";
import { MAX_TRAVEL_MS, along, decodeWalk, encodeWalk, type WalkPacket } from "./walkPlan";

const still: MovePose = { x: .5, y: .25, jump: false, seated: false };
const route = { x: .75, y: .125, ms: 900 };

describe("walk packets", () => {
  it.each<[string, MovePose, WalkPacket]>([
    ["standing", still, [500, 250, 0]],
    ["hovering", { ...still, flying: true }, [500, 250, 4]],
    ["jumping on the spot", { ...still, jump: true }, [500, 250, 1]],
    ["sitting", { ...still, seated: true }, [500, 250, 2]],
    ["bouncing in the chair", { ...still, jump: true, seated: true }, [500, 250, 3]],
    ["walking", { ...still, route }, [500, 250, 0, 750, 125, 900]],
    ["jumping along the way", { ...still, jump: true, route }, [500, 250, 1, 750, 125, 900]],
  ])("%s survives the trip unchanged", (_, pose, packet) => {
    expect(encodeWalk(pose)).toEqual(packet);
    expect(decodeWalk(packet)).toEqual(pose);
  });

  it("drops the route of someone who is seated", () => {
    const packet = encodeWalk({ ...still, seated: true, jump: true, route });
    expect(packet).toEqual([500, 250, 3]);
    expect(decodeWalk(packet)).toEqual({ ...still, seated: true, jump: true });
  });

  it("keeps both ends on the floor square", () => {
    expect(encodeWalk({ ...still, x: -.3, y: 1.7, route: { x: 4, y: -4, ms: 300 } })).toEqual([0, 1000, 0, 1000, 0, 300]);
    expect(encodeWalk({ ...still, x: 1.0004, y: -.0004 })).toEqual([1000, 0, 0]);
  });

  it("sends whole milliseconds and whole thousandths", () => {
    expect(encodeWalk({ ...still, x: .12344, y: .12356, route: { ...route, ms: 812.4 } })).toEqual([123, 124, 0, 750, 125, 812]);
    expect(encodeWalk({ ...still, route: { ...route, ms: 812.6 } })).toEqual([500, 250, 0, 750, 125, 813]);
    expect(encodeWalk({ ...still, route: { ...route, ms: MAX_TRAVEL_MS } })[5]).toBe(2500);
  });

  it("never moves anyone by more than half a thousandth", () => {
    for (let i = 0; i <= 500; i++) {
      const pose = { ...still, x: (i * .6180339887) % 1, y: (i * .7548776662) % 1, route: { x: (i * .5698402910) % 1, y: i / 500, ms: 400 } };
      const back = decodeWalk(encodeWalk(pose));
      for (const [sent, got] of [[pose.x, back.x], [pose.y, back.y], [pose.route.x, back.route!.x], [pose.route.y, back.route!.y]]) {
        expect(Math.abs(sent - got)).toBeLessThanOrEqual(.0005 + 1e-12);
      }
    }
  });

  it("can be passed on by a peer without drifting", () => {
    for (let n = 0; n <= 1000; n++) {
      const packet: WalkPacket = [n, 1000 - n, n % 2, 1000 - n, n, 1 + n];
      expect(encodeWalk(decodeWalk(packet))).toEqual(packet);
    }
  });
});

describe("replaying a walk", () => {
  const plan = { origin: { x: .2, y: .8 }, target: { x: .6, y: .4, ms: 1000 }, at: 5000 };

  it.each([
    [5000, .2, .8],
    [5250, .3, .7],
    [5500, .4, .6],
    [6000, .6, .4],
  ])("at %i ms", (now, x, y) => {
    const point = along(plan, now);
    expect(point.x).toBeCloseTo(x, 10);
    expect(point.y).toBeCloseTo(y, 10);
  });

  it("waits at the start and rests at the end", () => {
    expect(along(plan, 0)).toEqual(plan.origin);
    const rest = along(plan, 60_000);
    expect(rest.x).toBeCloseTo(.6, 10);
    expect(rest.y).toBeCloseTo(.4, 10);
  });

  it("stays on the floor square even if an end lies beyond it", () => {
    const wild = { origin: { x: -1, y: .5 }, target: { x: 3, y: 2, ms: 100 }, at: 0 };
    expect(along(wild, 0)).toEqual({ x: 0, y: .5 });
    expect(along(wild, 100)).toEqual({ x: 1, y: 1 });
  });
});
