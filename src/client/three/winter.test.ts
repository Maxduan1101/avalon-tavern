import { Raycaster, Vector3, Mesh } from "three";
import { expect, it, vi } from "vitest";
import { DEFAULT_FIXTURES, FIXTURES } from "../../shared/fixtures";
import { winterView } from "./winter";

it("blocks the view behind every closed shutter and admits light only through the opened bay", () => {
  // Exercise real hinges, opaque geometry and rays without rasterizing the wood grain.
  const noop = () => {};
  const ctx = {
    save: noop, restore: noop, translate: noop, fillRect: noop, stroke: noop, beginPath: noop, moveTo: noop,
    lineTo: noop, quadraticCurveTo: noop, createLinearGradient: () => ({ addColorStop: noop }),
  };
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => ctx }) });
  try {
    const winter = winterView();
    const windows = FIXTURES.filter(f => f.kind === "window");
    const active = new Set(DEFAULT_FIXTURES);
    const advance = () => {
      winter.update(1,1,id => active.has(id));
      winter.root.updateMatrixWorld(true);
    };
    const blocked = (f: typeof windows[number], offset: number) => {
      const dir = new Vector3(-Math.sin(f.rotation),0,-Math.cos(f.rotation));
      const eye = new Vector3(f.x,f.sill+f.height*.58,f.z).addScaledVector(dir,-1);
      eye.x -= dir.z*offset;
      eye.z += dir.x*offset;
      return new Raycaster(eye,dir,.01,1.6).intersectObject(winter.root).some(({object}) =>
        object instanceof Mesh && !object.material.transparent);
    };
    advance();
    for (const f of windows) {
      for (const offset of [-.64,.64]) expect(blocked(f,offset)).toBe(true);
      expect(winter.apertures.value[f.id]).toBe(0);
    }
    const selected = windows[0];
    active.add(selected.id);
    advance();
    for (const f of windows) {
      expect(blocked(f,.4)).toBe(f !== selected);
      expect(winter.apertures.value[f.id]).toBe(Number(f === selected));
    }
    active.delete(selected.id);
    advance();
    expect(blocked(selected,.4)).toBe(true);
    expect(winter.apertures.value[selected.id]).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});
