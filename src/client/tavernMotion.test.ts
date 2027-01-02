import { afterEach, describe, expect, it, vi } from "vitest";
import { TavernMotion, stickVector, walk } from "./tavernMotion";
import { strideFactor } from "../shared/drinks";
import { TABLE, toUnit } from "../shared/floorPlan";
import { FLIGHT_HEIGHT, HOP_MS, WALK_SPEED } from "../shared/parkour";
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
  function setup(frameMs = 16, allowWalking = true) {
    vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
    vi.stubGlobal("window", Object.assign(new EventTarget(), {
      setTimeout, clearTimeout, innerWidth: 600,
      requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), frameMs),
      cancelAnimationFrame: clearTimeout,
    }));
    vi.stubGlobal("document", { hidden: false, querySelector: () => null });
    vi.stubGlobal("Element", class {});
    const stage = {
      offsetWidth: 600, querySelector: () => ({}),
      querySelectorAll: () => [{ dataset: { body: "me" }, classList: { remove: vi.fn() } }],
      setAttribute: vi.fn(), removeAttribute: vi.fn(),
      contains: () => true, setPointerCapture: vi.fn(), hasPointerCapture: () => true, releasePointerCapture: vi.fn(),
    };
    const root = { querySelector: (s: string) => s === ".inn-stage" ? stage : null, contains: () => true };
    const packets: MovePose[] = [];
    const motion = new TavernMotion(root as unknown as HTMLElement, pose => packets.push(pose));
    const roster = [{ id: "me", name: "me", position: 0, connected: true, ready: true, isHost: false }];
    const view = { live: true, yaw: 0, heading: Math.PI, seat: () => toUnit(TABLE.seat, 0), mode: "seat",
      pinching: false, releasePointer: vi.fn(), tap: vi.fn() };
    const connect = () => { motion.sync("me", roster); motion.world = view; if (allowWalking) motion.enableWalking(); };
    connect();
    const key = (code: string, type = "keydown") =>
      window.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code }));
    return { motion, view, packets, key, connect, stage };
  }

  function touchSetup() {
    const controls = setup();
    const style = new Map<string, string>();
    const stick = {
      dataset: {}, getBoundingClientRect: () => ({ left: 30, top: 500, width: 100, height: 100 }),
      style: { setProperty: style.set.bind(style), removeProperty: style.delete.bind(style) },
    };
    const play = { querySelector: (selector: string) => selector === "[data-stick]" ? stick : null };
    const floor = Object.assign(new Element(), { closest: (selector: string) => selector === ".inn-play" ? play : null });
    const pointer = (type: string, clientX: number, clientY: number, pointerId = 1, target: Element = floor, pointerType = "touch") => {
      const event = Object.assign(new Event(type, { cancelable: true }), { button: 0, pointerId, clientX, clientY, pointerType, detail: type === "click" ? 1 : 0 });
      Object.defineProperty(event, "target", { value: target });
      return window.dispatchEvent(event);
    };
    return { ...controls, stick, style, pointer };
  }

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("requires an explicit departure and locks the chair again on return", () => {
    const {motion,key,packets}=setup(16,false);
    key("KeyW");
    key("ArrowRight");
    key("Space");
    motion.jump();
    motion.push(1,0);
    motion.roamTo(4,4);
    vi.advanceTimersByTime(200);
    expect(motion.roaming).toBe(false);
    expect(packets).toHaveLength(0);
    motion.stand();
    expect(motion.roaming).toBe(true);
    motion.sit();
    motion.roamTo(5,0);
    expect(motion.roaming).toBe(false);
  });

  it("keeps the walking controls in place until the tap on Sit completes", () => {
    const { motion, pointer, packets } = touchSetup();
    const sit = Object.assign(new Element(), {
      closest: (selector: string) => selector.includes("[data-move]") ? { dataset: { move: "sit" } } : null,
    });
    motion.stand();
    pointer("pointerdown", 255, 624, 1, sit);
    pointer("pointerup", 255, 624, 1, sit);
    expect(motion.roaming).toBe(true);
    expect(packets.filter(p => p.seated)).toHaveLength(0);
    pointer("click", 255, 624, 1, sit);
    expect(motion.roaming).toBe(false);
    expect(packets.filter(p => p.seated)).toHaveLength(1);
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

  it("keeps the quality boost after waiting and sitting, and stacks fire with flight", () => {
    const { motion, key, packets } = setup();
    motion.setEffects({ grade: 5, kinds: ["sparkle"] });
    vi.advanceTimersByTime(3_600_000);
    motion.push(0,-.5);
    vi.advanceTimersByTime(560);
    expect(motion.localPose!.vz).toBeCloseTo(.5 * WALK_SPEED * strideFactor(5), 2);
    motion.sit();
    motion.setEffects({ grade: 5, kinds: ["sparkle", "flame", "glow"] });
    motion.stand();
    key("Space");
    expect(packets.at(-1)?.flying).toBe(true);
    const sent = packets.length;
    vi.advanceTimersByTime(60_000);
    expect(motion.localPose!.y).toBe(FLIGHT_HEIGHT);
    expect(packets.length).toBe(sent);
    motion.push(0, -.5);
    vi.advanceTimersByTime(560);
    expect(motion.localPose!.vz).toBeGreaterThan(1.5 * WALK_SPEED);
    motion.setRules({ seated: true, free: false });
    expect(motion.roaming).toBe(false);
    expect(motion.pose("me")?.flying).toBe(false);
    motion.setRules({ seated: false, free: true });
    motion.stand();
    motion.push(0, -.5);
    vi.advanceTimersByTime(560);
    expect(motion.localPose!.vz).toBeGreaterThan(1.3 * WALK_SPEED);
  });

  it("flies over the table and glides to a safe landing, then resets on room exit", () => {
    const { motion, connect, packets } = setup();
    motion.setEffects({ grade: 1, kinds: ["bubbles"] });
    motion.jump();
    vi.advanceTimersByTime(500);
    motion.roamTo(0, 0);
    vi.advanceTimersByTime(2000);
    expect(motion.localPose!.x).toBeCloseTo(0);
    const count = packets.length;
    motion.jump();
    expect(packets.length).toBe(count + 1);
    expect(packets.at(-1)?.flying).toBeFalsy();
    vi.advanceTimersByTime(1200);
    const landed = motion.localPose!;
    expect(landed.grounded).toBe(true);
    expect(Math.hypot(landed.x, landed.z)).toBeGreaterThan(TABLE.seat);
    motion.reset();
    connect();
    motion.jump();
    expect(packets.at(-1)?.jump).toBe(true);
    expect(packets.at(-1)?.flying).toBeFalsy();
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

  it("floats under a left touch, ignores jitter, then follows long swipes for quick reversals", () => {
    const { motion, view, stage, stick, style, pointer } = touchSetup();
    expect(pointer("pointerdown", 233, 210)).toBe(false);
    expect(stage.setPointerCapture).toHaveBeenCalledWith(1);
    expect(stick.dataset).toMatchObject({ active: "", floating: "" });
    expect(style.get("--stick-left")).toBe("153px");
    expect(style.get("--stick-top")).toBe("-340px");
    pointer("pointermove", 234, 208);
    expect(motion.roaming).toBe(false);
    pointer("pointermove", 233, 210 - .545 * 34.5);
    vi.advanceTimersByTime(560);
    expect(motion.localPose!.vz).toBeCloseTo(.5 * WALK_SPEED, 2);
    expect(view.releasePointer).toHaveBeenCalledWith(1);
    pointer("pointermove", 233, 90);
    expect(parseFloat(style.get("--stick-y")!)).toBeCloseTo(-34.5);
    pointer("pointermove", 233, 160);
    expect(parseFloat(style.get("--stick-y")!)).toBeCloseTo(34.5);
    expect(pointer("pointerdown", 508, 220, 2)).toBe(true);
    pointer("pointerup", 520, 200, 2);
    expect(stick.dataset).toHaveProperty("active");
    pointer("pointercancel", 233, 160);
    vi.advanceTimersByTime(500);
    expect(stage.releasePointerCapture).toHaveBeenCalledWith(1);
    expect(style.size).toBe(0);
    expect(stick.dataset).toEqual({});
    expect(view.tap).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("hands pinches and quick floor taps to the camera, ignoring a resting thumb", () => {
    const { motion, view, stage, stick, pointer } = touchSetup();
    pointer("pointerdown", 120, 210);
    view.pinching = true;
    pointer("pointerdown", 460, 210, 2);
    expect(stick.dataset).toEqual({});
    expect(stage.releasePointerCapture).not.toHaveBeenCalled();
    pointer("pointermove", 200, 210);
    pointer("pointerup", 200, 210);
    expect(view.tap).not.toHaveBeenCalled();
    expect(motion.roaming).toBe(false);
    view.pinching = false;
    pointer("pointerdown", 105, 220);
    pointer("pointerup", 105, 220);
    expect(view.tap).toHaveBeenCalledWith(105, 220);
    pointer("pointerdown", 110, 230);
    vi.advanceTimersByTime(300);
    pointer("pointerup", 110, 230);
    expect(view.tap).toHaveBeenCalledTimes(1);
    expect(motion.roaming).toBe(false);
  });

  it("keeps mouse, right-side, UI, blocked phases and modal input away from the floating stick", () => {
    const { motion, view, stage, pointer } = touchSetup();
    pointer("pointerdown", 130, 200, 1, undefined, "mouse");
    pointer("pointerdown", 300, 200);
    const button = Object.assign(new Element(), { closest: (s: string) => s.includes("[role=button]") ? {} : null });
    pointer("pointerdown", 130, 200, 1, button);
    for (const mode of ["mix", "aim"]) {
      view.mode = mode;
      pointer("pointerdown", 130, 200);
    }
    view.mode = "seat";
    motion.setRules({ seated: true, free: false });
    pointer("pointerdown", 130, 200);
    motion.setRules({ seated: false, free: true });
    vi.stubGlobal("document", { hidden: false, querySelector: () => ({}) });
    pointer("pointerdown", 130, 200);
    expect(stage.setPointerCapture).not.toHaveBeenCalled();
    expect(motion.roaming).toBe(false);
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
    expect(motion.roaming).toBe(false);
    motion.stand();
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
