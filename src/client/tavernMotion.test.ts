import { describe, expect, it } from "vitest";
import { stickVector, walk } from "./tavernMotion";
import { along, encodeWalk, decodeWalk, MAX_TRAVEL_MS } from "../shared/walkPlan";

describe("Tavern movement", () => {
  const center = { x: 0.5, y: 0.5 };
  for (const [width, height] of [[280, 340], [840, 500]]) {
    it(`moves at a consistent visible speed on a ${width}×${height} stage`, () => {
      const straight = walk(center, new Set(["right"]), width, height, 0.04);
      const diagonal = walk(center, new Set(["right", "up"]), width, height, 0.04);
      expect(straight.x).toBeGreaterThan(center.x);
      expect(straight.y).toBe(center.y);
      expect(diagonal.y).toBeLessThan(center.y);
      expect(Math.hypot((diagonal.x - center.x) * width, (diagonal.y - center.y) * height))
        .toBeCloseTo((straight.x - center.x) * width);
    });
  }

  it("clamps at all edges and can walk along the edge", () => {
    expect(walk({ x: 0, y: 0 }, new Set(["up", "left"]), 400, 400, 0.04)).toEqual({ x: 0, y: 0 });
    expect(walk({ x: 1, y: 1 }, new Set(["down", "right"]), 400, 400, 0.04)).toEqual({ x: 1, y: 1 });
    const edge = walk({ x: 0, y: 1 }, new Set(["up", "left"]), 400, 400, 0.04);
    expect(edge.x).toBe(0);
    expect(edge.y).toBeLessThan(1);
  });

  it("cancels opposing keys, ignores hidden surfaces and limits travel after a stall", () => {
    const left = new Set(["left"]);
    expect(walk(center, new Set(["left", "right"]), 320, 320, 0.02)).toEqual(center);
    expect(walk(center, left, 0, 0, 0.02)).toEqual(center);
    expect(walk(center, left, 320, 320, 1)).toEqual(walk(center, left, 320, 320, 0.05));
  });
});


describe("continuous joystick", () => {
  it("has a dead zone, proportional speed and continuous angle at full travel", () => {
    expect(stickVector(2,-2,40)).toEqual({x:0,y:0});
    for (const angle of [.03,.31,.9,2.28,3.83,5.9]) {
      const x=Math.cos(angle), y=Math.sin(angle);
      const half=stickVector(21.8*x,21.8*y,40), full=stickVector(100*x,100*y,40);
      expect(Math.hypot(half.x,half.y)).toBeCloseTo(.5);
      expect(full.x).toBeCloseTo(x);
      expect(full.y).toBeCloseTo(y);
    }
  });

  it("replays the same route locally and remotely, including jumps and clamped edges", () => {
    const origin={ x:.4412,y:.27134 }, target={ x:1.3416,y:-.2633,circle:true,ms:MAX_TRAVEL_MS };
    const pose=decodeWalk(encodeWalk({...origin,jump:true,seated:false,route:target}));
    expect(pose.jump).toBe(true);
    for (const t of [0,400,1380,2300,8000]) {
      const local=along({ origin,target,at:0 },t);
      const remote=along({origin:pose,target:pose.route!,at:350},t+350);
      expect(Math.hypot(remote.x-local.x,remote.y-local.y)).toBeLessThan(.001);
      expect(Math.hypot(remote.x-.5,remote.y-.5)).toBeLessThan(.496);
    }
    expect(encodeWalk({...pose,seated:true})).toEqual([441,271,3]);
  });
});
