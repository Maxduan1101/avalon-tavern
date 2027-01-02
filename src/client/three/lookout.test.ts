import { expect, it, vi } from "vitest";
import { Vector3 } from "three";
import { FIXTURES, MAIN_SWITCH, nearestFixture } from "../../shared/fixtures";
import { settle } from "../../shared/floorPlan";
import { View } from "./camera";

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
