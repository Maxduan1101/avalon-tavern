import { afterEach, describe, expect, it, vi } from "vitest";
import { TavernMotion, stickVector, walk } from "./tavernMotion";
import { TABLE, toUnit } from "../shared/floorPlan";
import { HOP_MS, WALK_SPEED } from "../shared/parkour";
import type { MovePose } from "../shared/tavern";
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
    const origin={ x:.4412,y:.27134 }, target={ x:.5416,y:.3633,ms:MAX_TRAVEL_MS };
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

describe("3D movement input and packets", () => {
  function setup(frameMs = 16) {
    vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
    vi.stubGlobal("window", Object.assign(new EventTarget(), {
      setTimeout, clearTimeout,
      requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), frameMs),
      cancelAnimationFrame: clearTimeout,
    }));
    vi.stubGlobal("document", { hidden: false, querySelector: () => null });
    vi.stubGlobal("Element", class {});
    const stage = {
      offsetWidth: 600, querySelector: () => ({}),
      querySelectorAll: () => [{ dataset: { body: "me" }, classList: { remove: vi.fn() } }],
      setAttribute: vi.fn(), removeAttribute: vi.fn(),
    };
    const root = { querySelector: (s: string) => s === ".inn-stage" ? stage : null, contains: () => true };
    const packets: MovePose[] = [];
    const motion = new TavernMotion(root as unknown as HTMLElement, pose => packets.push(pose));
    const roster = [{ id: "me", name: "me", position: 0, connected: true, ready: true, isHost: false }];
    const view = { live: true, yaw: 0, heading: Math.PI, seat: () => toUnit(TABLE.seat, 0), mode: "seat" };
    const connect = () => { motion.sync("me", roster); motion.world = view; };
    connect();
    const key = (code: string, type = "keydown") =>
      window.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code }));
    return { motion, view, packets, key, connect };
  }

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("jumps from a chair and then from rest without a movement key", () => {
    const { motion, packets, key } = setup();
    for (let n = 1; n <= 2; n++) {
      expect(key("Space")).toBe(false);
      vi.advanceTimersByTime(HOP_MS / 2);
      expect(motion.localPose?.y).toBeGreaterThan(.8);
      key("Space");
      vi.advanceTimersByTime(HOP_MS / 2 + 16);
      expect(motion.localPose).toMatchObject({ grounded: true, y: 0 });
      expect(packets.filter(p => p.jump)).toHaveLength(n);
      expect(packets).toHaveLength(n);
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps walking and jumping in real time on slow frames without flooding the room", () => {
    const { motion, packets, key } = setup(300);
    key("KeyW");
    motion.jump();
    vi.advanceTimersByTime(300);
    expect(motion.localPose?.y).toBeGreaterThan(.8);
    key("KeyW", "keyup");
    vi.advanceTimersByTime(900);
    expect(motion.localPose).toMatchObject({ grounded: true, y: 0, vz: 0 });
    expect(motion.localPose!.z).toBeCloseTo(.3 * WALK_SPEED, 1);
    expect(packets.filter(p => p.jump)).toHaveLength(1);
    expect(packets.length).toBeLessThanOrEqual(5);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves both Shift keys to the browser without moving the player", () => {
    const { motion, packets, key } = setup();
    expect(key("ShiftLeft")).toBe(true);
    expect(key("ShiftRight")).toBe(true);
    expect(motion.roaming).toBe(false);
    expect(packets).toHaveLength(0);
  });

  it("honours a partial diagonal push and caps keyboard diagonals at the walking pace", () => {
    const { motion, key } = setup();
    motion.push(-.3, -.4);
    vi.advanceTimersByTime(560);
    expect(motion.localPose!.vx).toBeCloseTo(.3 * WALK_SPEED, 2);
    expect(motion.localPose!.vz).toBeCloseTo(.4 * WALK_SPEED, 2);
    motion.push(0, 0);
    key("KeyA");
    key("KeyW");
    vi.advanceTimersByTime(520);
    const { vx, vz } = motion.localPose!;
    expect(vx).toBeCloseTo(vz, 2);
    expect(Math.hypot(vx, vz)).toBeCloseTo(WALK_SPEED, 2);
  });

  it("follows the actual camera heading and lets a released thumb finish a jump", () => {
    const { motion } = setup();
    const stick = Object.assign(new Element(), {
      closest: (s: string) => s === "[data-stick]" ? stick : null,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
      dataset: {}, style: { setProperty: vi.fn(), removeProperty: vi.fn() },
      setPointerCapture: vi.fn(), hasPointerCapture: () => false,
    });
    const down = Object.assign(new Event("pointerdown"), { button: 0, pointerId: 1, clientX: 50, clientY: 10 });
    Object.defineProperty(down, "target", { value: stick });
    window.dispatchEvent(down);
    vi.advanceTimersByTime(320);
    expect(motion.localPose!.z).toBeGreaterThan(1);
    motion.jump();
    vi.advanceTimersByTime(80);
    window.dispatchEvent(Object.assign(new Event("pointerup"), { pointerId: 1 }));
    expect(stick.dataset).not.toHaveProperty("active");
    expect(motion.localPose?.grounded).toBe(false);
    vi.advanceTimersByTime(HOP_MS);
    expect(motion.localPose).toMatchObject({ grounded: true, y: 0 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops at a tapped destination and cancels a second route on manual input", () => {
    const { motion, key } = setup();
    motion.roamTo(5, -2);
    vi.advanceTimersByTime(2000);
    expect(motion.localPose).toMatchObject({ x: 5, z: -2, vx: 0, vz: 0 });
    expect(motion.destination).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    motion.roamTo(-5, -2);
    key("KeyW");
    vi.advanceTimersByTime(180);
    key("KeyW", "keyup");
    expect(motion.destination).toBeUndefined();
    expect(motion.localPose!.z).toBeGreaterThan(-2);
  });

  it("walks around the table and comes to rest on the opposite side", () => {
    const { motion, packets } = setup(50);
    motion.roamTo(-5, 0);
    vi.advanceTimersByTime(6000);
    expect(motion.localPose).toMatchObject({ x: -5, z: 0, vx: 0, vz: 0 });
    expect(motion.destination).toBeUndefined();
    expect(packets.at(-1)).toMatchObject(toUnit(-5, 0));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("drops held input and routes across reconnect", () => {
    const { motion, packets, key, connect } = setup();
    key("KeyW");
    vi.advanceTimersByTime(60);
    motion.roamTo(5, 4);
    motion.reset();
    const sent = packets.length;
    connect();
    vi.advanceTimersByTime(2000);
    expect(motion.roaming).toBe(false);
    expect(motion.destination).toBeUndefined();
    expect(packets).toHaveLength(sent);
    expect(vi.getTimerCount()).toBe(0);
    key("KeyW");
    expect(packets).toHaveLength(sent + 1);
  });

  it("respects table and view controls, with no outgoing echo for forced seating", () => {
    const { motion, packets, key, view } = setup();
    for (const mode of ["aim", "mix"]) {
      view.mode = mode;
      expect(key("Space")).toBe(true);
      expect(key("KeyR")).toBe(true);
      motion.push(.5, 0);
    }
    expect(motion.roaming).toBe(false);
    view.mode = "seat";
    motion.jump();
    motion.receive({ x: 0, y: 0, seated: true, jump: false, playerId: "me" });
    expect(motion.localPose).toBeUndefined();
    motion.receive({ x: .7, y: .4, seated: false, jump: false, playerId: "peer" });
    motion.push(.5, 0);
    motion.setRules({ seated: true, free: false });
    expect(motion.pose("peer")?.position).toBeUndefined();
    expect(motion.roaming).toBe(false);
    expect(key("Space")).toBe(true);
    motion.roamTo(5, 5);
    vi.advanceTimersByTime(500);
    expect(packets).toHaveLength(2);
    expect(packets.some(p => p.seated)).toBe(false);
  });

  it("lands on blur and drops pending movement when switching out of 3D", () => {
    const { motion, packets } = setup();
    motion.jump();
    vi.advanceTimersByTime(80);
    window.dispatchEvent(new Event("blur"));
    expect(motion.localPose).toMatchObject({ grounded: true, y: 0, vy: 0 });
    motion.push(.5, 0);
    vi.advanceTimersByTime(80);
    motion.world = undefined;
    expect(motion.localPose).toBeUndefined();
    expect(motion.roaming).toBe(false);
    vi.advanceTimersByTime(2000);
    expect(packets.at(-1)?.seated).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
