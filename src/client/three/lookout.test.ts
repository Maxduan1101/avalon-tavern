import { expect, it, vi } from "vitest";
import { Vector3 } from "three";
import { FIXTURES, MAIN_SWITCH, nearestFixture } from "../../shared/fixtures";
import { ROOM, settle } from "../../shared/floorPlan";
import { View } from "./camera";
import { candleSignals } from "./candles";

it("keeps the captain under the ceiling through a vertical drag and ignores taps on empty felt", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  try {
    const view = new View(), lock = vi.spyOn(view, "lockLook").mockImplementation(() => {});
    view.setSeat(3, 7);
    view.drafting = true;
    view.raise(true);
    for (const dy of [0, 5000, -5000]) {
      view.turnOverview(0, dy);
      view.update({ left: 0, top: 0, width: 390, height: 844 } as DOMRect, undefined, 1 / 60);
      expect(view.camera.position.y).toBeLessThan(ROOM.height);
      expect(view.camera.position.y).toBeGreaterThan(4);
    }
    view.raise(false);
    view.tap(100, 100, true);
    expect(lock).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});

it("distinguishes visible team picks from private night candles and clears stale clues", () => {
  const night = { step: "merlin" as const, looking: true, raised: 1, paused: false, done: [], restless: 0 };
  const state = { phase: "reveal" as const, night };
  const mine = { called: true, raised: true, lit: ["a", "b"], flame: "red" as const };
  expect([...candleSignals(state, mine, "a", [])]).toEqual([["b", "red"]]);
  expect(candleSignals(state, undefined, "c", []).size).toBe(0);
  expect(candleSignals(state, { ...mine, raised: false }, "a", []).size).toBe(0);
  expect(candleSignals({ ...state, night: { ...night, looking: false } }, mine, "a", []).size).toBe(0);
  expect([...candleSignals({ phase: "team" }, mine, "a", ["c"])]).toEqual([["c", "team"]]);
  expect(candleSignals({ phase: "vote" }, mine, "a", ["c"]).size).toBe(0);
});

it("prioritizes picking pieces over mouse look and requires leaving the chair before walking", () => {
  vi.stubGlobal("matchMedia", () => ({matches:true}));
  try {
    const view=new View();
    view.update({left:0,top:0,width:1280,height:720} as DOMRect,undefined,1/60);
    const lock=vi.spyOn(view,"lockLook").mockImplementation(()=>{});
    const walk=view.onFloor=vi.fn();
    view.canWalk=()=>false;
    view.onTap=()=>true;
    view.tap(640,500,true);
    expect(lock).not.toHaveBeenCalled();
    view.onTap=()=>false;
    view.tap(640,500);
    expect(lock).not.toHaveBeenCalled();
    view.tap(640,500,true);
    expect(lock).toHaveBeenCalledTimes(1);
    expect(walk).not.toHaveBeenCalled();
    view.turn(120,40);
    const gaze=view.gaze;
    view.update({left:0,top:0,width:1280,height:720} as DOMRect,undefined,1/60);
    expect(view.gaze).toEqual(gaze);
    view.canWalk=()=>true;
    view.tap(640,500,true);
    expect(walk).toHaveBeenCalledTimes(1);
    expect(lock).toHaveBeenCalledTimes(1);
  } finally { vi.unstubAllGlobals(); }
});

it("exposes each fixture from walkable floor, even between a lamp and a window", () => {
  for (const f of FIXTURES) {
    const p = settle(f.x,f.z);
    expect(nearestFixture(p.x,p.z)?.id).toBe(f.id);
  }
  expect(nearestFixture(MAIN_SWITCH.x+.65, MAIN_SWITCH.z-1)).toBe(MAIN_SWITCH);
  expect(nearestFixture(0,0)).toBeUndefined();
});

it("looks out through every opening and releases the camera on sitting", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  try {
    const view = new View();
    const rect = {left:0,top:0,width:390,height:660} as DOMRect;
    for (const f of FIXTURES.filter(({kind}) => kind === "window" || kind === "door")) {
      view.setMode("follow");
      view.lookOutside(f);
      view.update(rect, new Vector3(f.x,0,f.z), 1/30);
      const eye = view.camera.position;
      const direction = view.camera.getWorldDirection(new Vector3());
      expect(eye.y).toBeGreaterThan(f.sill);
      expect(eye.y).toBeLessThan(f.sill+f.height);
      const inward = new Vector3(Math.sin(f.rotation),0,Math.cos(f.rotation));
      expect(eye.clone().sub(new Vector3(f.x,0,f.z)).dot(inward)).toBeGreaterThan(0);
      expect(direction.dot(inward)).toBeLessThan(-.98);
      expect(direction.y).toBeLessThan(-.12);
      view.setMode("seat");
      expect(view.lookout).toBeUndefined();
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
