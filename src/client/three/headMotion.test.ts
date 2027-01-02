import { describe, expect, it } from "vitest";
import { HeadMotion } from "./headMotion";
import { MAX_REACH, headAllowed } from "../../shared/tavern";
import { validateEvent } from "../../server/security";

describe("Seated movement", () => {
  it("retracts on switch-off and drops held touches and keys until pressed again", () => {
    const motion = new HeadMotion();
    expect(motion.movementEnabled).toBe(true);
    motion.press("KeyW", 0);
    motion.press("ArrowUp", 0, "touch1");
    motion.update(.3, 300, 0, 0);
    expect(motion.packet(300)!.z).toBeGreaterThan(0);
    motion.movementEnabled = false;
    expect(motion.update(.05, 350, 1, .3).z).toBeGreaterThan(0);
    motion.update(.6, 950, 1, .3);
    expect(motion.packet(950)).toEqual({ x:0, y:0, z:0, yaw:0, pitch:0, mouth:0, wave:0 });
    for (const code of ["KeyW","KeyA","KeyS","KeyD","ArrowLeft","ArrowRight","ArrowUp","ArrowDown"]) {
      expect(motion.press(code, 1000)).toBe(true);
      expect(motion.update(.2, 1200, -1, -.3)).toMatchObject({ x:0, y:0, z:0 });
    }
    expect(motion.packet(2200)).toBeUndefined();
    motion.movementEnabled = true;
    expect(motion.update(.1, 2300, 0, 0)).toMatchObject({ x:0, y:0, z:0 });
    motion.press("KeyW", 2300);
    expect(motion.update(.1, 2400, 0, 0).z).toBeGreaterThan(0);
  });

  it("keeps the switch off across seat resets without muting deliberate gestures", () => {
    const motion = new HeadMotion();
    motion.movementEnabled = false;
    motion.reset();
    motion.press("ArrowRight", 0, "touch1");
    motion.press("KeyO", 0, "touch2");
    motion.press("Digit1", 0);
    expect(motion.update(.3, 300, .8, .3)).toMatchObject({ x:0, y:0, z:0, yaw:0, pitch:0, wave:1, mouth:1 });
    motion.press("Digit3", 500);
    expect(Math.abs(motion.update(.05, 850, 0, 0).pitch)).toBeGreaterThan(.25);
  });

  it("extends in the gaze direction, holds on release and retracts independently of gaze", () => {
    const motion = new HeadMotion();
    motion.press("KeyW",0);
    const pose = motion.update(.24,240,.66,-.25);
    const {x,y,z} = pose;
    expect(x).toBeGreaterThan(0);
    expect(y).toBeGreaterThan(0);
    expect(z).toBeGreaterThan(x);
    motion.release("KeyW");
    expect(motion.update(.2,440,-1,.3)).toMatchObject({x,y,z});
    motion.press("KeyS",450);
    expect(motion.update(.1,550,-1,.3).x).toBeLessThan(x);
    motion.release("KeyS");
    motion.press("KeyR",560);
    expect(motion.update(1,1560,0,0)).toMatchObject({x:0,y:0,z:0});
  });
  it("compresses a downward reach only inside the shoulder area",()=>{
    const motion=new HeadMotion();
    motion.press("ArrowDown",0);
    const below=motion.update(.3,300,0,0);
    expect(below.y).toBeGreaterThan(-.1);
    expect(below.y).toBeLessThan(0);
    expect(below.x).toBe(0);
    expect(below.z).toBe(0);
    motion.release("ArrowDown");
    motion.press("KeyW",300);
    expect(motion.update(.3,600,0,0).y).toBeCloseTo(-.58);
    motion.release("KeyW");
    motion.press("KeyR",600);
    expect(motion.update(1,1600,0,0)).toMatchObject({x:0,y:0,z:0});
  });
  it("limits reach, validates packets and permits no identity or room overrides", () => {
    const motion = new HeadMotion();
    motion.press("KeyW",0,"12");
    motion.press("ArrowUp",0,"13");
    for (let i=0; i<180; i++) motion.update(1/60,i*1000/60,1.25,-.3);
    const first = motion.packet(3000)!;
    expect(Math.hypot(first.x,first.y,first.z)).toBeCloseTo(MAX_REACH,2);
    expect(validateEvent("h",first)).toEqual(first);
    expect(validateEvent("h",{...first,playerId:"other"})).toBeNull();
    expect(validateEvent("h",{...first,roomCode:"00000000"})).toBeNull();
    expect(validateEvent("h",{...first,z:10})).toBeNull();
    expect(validateEvent("h",{...first,x:NaN})).toBeNull();
    motion.release("12");
    motion.release("13");
    motion.update(.4,3400,0,0);
    expect(motion.packet(3100)).toBeUndefined();
    expect(motion.packet(3400)).toMatchObject({x:first.x,y:first.y,z:first.z});
    expect(motion.packet(4500)).toBeDefined();
  });
  it("confines gestures to the head and never enables them in private phases", () => {
    const motion = new HeadMotion();
    motion.press("Digit2",0);
    expect(Math.abs(motion.update(.05,350,0,0).yaw)).toBeGreaterThan(.5);
    motion.press("Digit3",500);
    expect(Math.abs(motion.update(.05,850,0,0).pitch)).toBeGreaterThan(.25);
    expect(motion.update(.05,1500,0,0)).toMatchObject({x:0,y:0,z:0,yaw:0,pitch:0});
    expect(headAllowed("lobby")).toBe(true);
    expect(headAllowed("team")).toBe(true);
    expect(headAllowed("reveal")).toBe(false);
    expect(headAllowed("assassin")).toBe(false);
    expect(headAllowed("result")).toBe(false);
  });
});
