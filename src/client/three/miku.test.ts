import { describe, expect, it } from "vitest";
import * as T from "three";
import { Actor, costume } from "./actor";

describe("twin costume", () => {
  const model = costume("twin");
  function eyes(actor: Actor) {
    return actor.root.getObjectByName("twin")!.children
      .filter(part => part.visible && part.userData.eye)
      .map(part => part.userData.closed);
  }
  function mouths(actor: Actor) {
    return actor.root.getObjectByName("twin")!.children
      .filter(part => part.visible && part.userData.mouth)
      .map(part => part.userData.mouth);
  }
  function folds(actor: Actor) {
    const mesh = actor.root.getObjectByProperty("geometry", model.skirt!.geometry) as T.Mesh;
    return mesh.morphTargetInfluences!;
  }

  it("keeps expressions, hair and the skirt independent between players sharing a model", () => {
    const standing = new Actor(model), seated = new Actor(model);
    standing.animate(0, .1, 0, false, 0, 0, 0, 0);
    seated.animate(800, .1, 0, true, 0, 0, 0, 0);
    expect(eyes(standing)).toEqual([false, false]);
    expect(eyes(seated)).toEqual([true, true]);
    expect(mouths(seated)).toEqual(["smile"]);
    expect(folds(standing)).toEqual([0, 0]);
    expect(folds(seated).every(v => v > 0)).toBe(true);
    const tails = (a: Actor) => a.root.getObjectByName("twin")!.children.filter(c => c.userData.ponytail);
    expect(tails(standing)).toHaveLength(2);
    const x = tails(standing)[0].rotation.x;
    seated.animate(1150, .1, 0, false, 1, 1, .9, 0);
    expect(eyes(seated)).toEqual([false, true]);
    expect(mouths(seated)).toEqual(["laugh"]);
    expect(mouths(standing)).toEqual(["smile"]);
    expect(tails(seated)[0].rotation.x).toBeGreaterThan(x);
    expect(tails(standing)[0].rotation.x).toBe(x);
    expect(folds(standing)).toEqual([0, 0]);
    seated.animate(1860, .16, 0, false, 0, 0, 0, 0);
    expect(mouths(seated)).toEqual(["smile"]);
    standing.dispose();
    seated.dispose();
  });

  it("brings the glass to the face and restores the model's own shoulder after a sip", () => {
    const actor = new Actor(model);
    const arm = actor.root.getObjectByProperty("geometry", (model.leftSleeve!.children[0] as T.Mesh).geometry)!.parent!;
    const rest = arm.position.clone();
    actor.carrying = true;
    actor.animate(0, .016, 0, false, 0, 0, 0, 0);
    expect(arm.position.equals(rest)).toBe(true);
    const glass = actor.grip(new T.Vector3());
    actor.sip = 1;
    actor.animate(430, .016, 0, false, 0, 0, 0, 0);
    const raised = actor.grip(new T.Vector3());
    expect(raised.y).toBeGreaterThan(glass.y);
    expect(Math.abs(raised.x)).toBeLessThan(Math.abs(glass.x));
    actor.sip = 0;
    actor.animate(860, .016, 0, true, 0, 0, 0, 0);
    expect(arm.position.equals(rest)).toBe(true);
    actor.dispose();
  });

  it("keeps the painted hair gradient and finite mesh attributes after batching", () => {
    const tail = model.head.children.find(c => c.userData.ponytail)!;
    const mesh = tail.children[0] as T.Mesh;
    const colors = mesh.geometry.getAttribute("color");
    const values = new Set<number>();
    for (let i = 0; i < colors.count; i++) values.add(colors.getY(i));
    expect(values.size).toBeGreaterThan(15);
    for (const root of Object.values(model)) root.traverse(obj => {
      if (!(obj instanceof T.Mesh)) return;
      const geo: T.BufferGeometry = obj.geometry;
      const surfaces = [...Object.values(geo.attributes), ...Object.values(geo.morphAttributes).flat()];
      for (const attr of surfaces) {
        expect(attr.count).toEqual(geo.getAttribute("position").count);
        expect(attr.array.every(Number.isFinite)).toBe(true);
      }
    });
  });
});
