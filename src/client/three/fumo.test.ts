import { describe, expect, it } from "vitest";
import { Box3 } from "three";
import { Actor, costume } from "./actor";

describe("Cirno Fumo", () => {
  it("keeps articulated eyes and hair after batching and cloning", () => {
    const outfit = costume("ice");
    const first = new Actor(outfit);
    const second = new Actor(outfit);
    const head = first.root.getObjectByName("ice")!;
    const eyes = head.children.filter(child => child.userData.blink);
    expect(eyes).toHaveLength(2);
    expect(head.children.filter(child => child.userData.wiggle)).toHaveLength(2);
    first.animate(800, .016, 0, true, 0, 0, 0, 0);
    expect(eyes[0].scale.y).toBeLessThan(.1);
    const otherHead = second.root.getObjectByName("ice")!;
    expect(otherHead.children.find(child => child.userData.blink)?.scale.y).toBe(1);
    first.dispose();
    second.dispose();
  });

  it("keeps both boots on the floor when standing and points them forward when seated", () => {
    const outfit = costume("ice");
    outfit.boot.userData.part = "boot";
    const actor = new Actor(outfit);
    const boots = actor.root.children.flatMap(leg =>
      leg.children.filter(child => child.userData.part === "boot")
    );
    expect(boots).toHaveLength(2);
    actor.animate(0, .016, 0, false, 0, 0, 0, 0);
    actor.root.updateMatrixWorld(true);
    for (const boot of boots) expect(Math.abs(new Box3().setFromObject(boot).min.y)).toBeLessThan(.02);
    actor.animate(0, .016, 0, true, 0, 0, 0, 0);
    actor.root.updateMatrixWorld(true);
    for (const boot of boots) expect(new Box3().setFromObject(boot).max.z).toBeGreaterThan(.65);
    actor.dispose();
  });
});
