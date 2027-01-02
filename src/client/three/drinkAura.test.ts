import * as T from "three";
import { describe, expect, it } from "vitest";
import { KICKS } from "../../shared/drinks";
import { DrinkAura } from "./drinkAura";

describe("drink auras", () => {
  it("fits every drink in one reusable draw through takeoff and landing", () => {
    const aura = new DrinkAura();
    const scene = new T.Scene();
    scene.add(aura.root);
    const shape = (aura.root.children[0] as T.Mesh<T.InstancedBufferGeometry>).geometry;
    const source = shape.getAttribute("source");
    const pos = new T.Vector3();
    for (let i = 0; i < 180; i++) {
      const flying = i >= 30 && i < 120;
      aura.update(i*16, .016, pos.set(.21*i, flying ? 2.85 : 0, 0), Math.PI/2, 1, flying, KICKS);
      expect(shape.instanceCount).toBeLessThanOrEqual(source.count);
      expect(shape.instanceCount).toBeGreaterThan(0);
    }
    expect(aura.root.children).toHaveLength(1);
    expect(shape.getAttribute("source")).toBe(source);
    expect(source.array.every(Number.isFinite)).toBe(true);
    aura.update(3000, .016, pos, 0, 0, false, ["none"]);
    expect(aura.root.visible).toBe(false);
    aura.dispose();
    expect(scene.children).toHaveLength(0);
  });

  it("leaves flames behind when turning but drops the trail after sitting", () => {
    const aura = new DrinkAura();
    const pos = new T.Vector3();
    const shape = (aura.root.children[0] as T.Mesh<T.InstancedBufferGeometry>).geometry;
    const back = () => Math.min(...Array.from({length:shape.instanceCount}, (_,i) => shape.getAttribute("source").getZ(i)));
    for (let i = 0; i < 60; i++) aura.update(16*i, .016, pos.setZ(.22*i), 0, 1, false, ["flame"]);
    aura.update(960, .016, pos, Math.PI/2, 1, false, ["flame"]);
    expect(back()).toBeLessThan(-1.5);
    aura.root.visible = false;
    aura.update(976, .016, pos, Math.PI/2, 1, false, ["flame"]);
    expect(back()).toBeGreaterThan(-1);
    aura.dispose();
  });
});
