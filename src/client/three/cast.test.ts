import * as T from "three";
import { describe, expect, it } from "vitest";
import { HOUSE_AVATARS as AVATARS } from "../../shared/tavern";
import { ROOM, TABLE } from "../../shared/floorPlan";
import { Actor, costume } from "./actor";
import { zAt as blushFaceDepth } from "./blush";

const cast = AVATARS.filter(id => id !== "ice");

function expression(head: T.Object3D) {
  const visible = head.children.filter(part => part.visible);
  const eyes = visible.filter(p => p.userData.eye).map(p => p.userData.closed);
  const mouths = visible.flatMap(p => p.userData.mouth ?? []);
  return { eyes, mouths };
}

describe("Tavern costumes", () => {
  it.each(AVATARS)("lets %s lean across the table without shifting the chair or a second copy", id => {
    const outfit = costume(id);
    const first = new Actor(outfit,true), other = new Actor(outfit,true);
    const neutral = () => other.root.getObjectByName(id)!.getWorldPosition(new T.Vector3());
    const current = () => first.root.getObjectByName(id)!.getWorldPosition(new T.Vector3());
    const pose = { x:.36, y:.22, z:3.7, yaw:.4, pitch:.17, wave:0, mouth:.5 };
    const delta = new T.Vector3(pose.x,pose.y,pose.z);
    for (let i=0;i<4;i++) {
      other.animate(1000,1/60,1,true,0,0,0,0);
      first.animate(1000,1/60,1,true,0,0,0,0,pose,true);
      expect(current().sub(neutral()).distanceTo(delta)).toBeLessThan(.002);
      expect(first.root.position.length()).toBe(0);
      const neck = first.root.getObjectByName("CollarToChin") as T.Mesh;
      expect(neck.visible && neck.parent?.visible).toBe(true);
      expect(other.root.getObjectByName("CollarToChin")).toBeUndefined();
      if (id==="blush") {
        // The pose driver is hidden. Check the actual rendered skull too.
        const skull = first.blushRig!.skeleton.getBoneByName("Head")!;
        expect(skull.getWorldPosition(new T.Vector3()).distanceTo(current())).toBeLessThan(.001);
      }
    }
    first.animate(1100,1/60,1,true,0,0,0,0);
    other.animate(1100,1/60,1,true,0,0,0,0);
    expect(current().distanceTo(neutral())).toBeLessThan(.002);
    expect(first.root.getObjectByName("CollarToChin")!.visible).toBe(false);
    first.dispose();
    other.dispose();
  });

  it.each(cast)("retains finite painted surfaces and independent animated parts for %s", id => {
    const model = costume(id);
    for (const part of Object.values(model)) part.traverse(node => {
      if (!(node instanceof T.Mesh)) return;
      const geo: T.BufferGeometry = node.geometry;
      const count = geo.getAttribute("position").count;
      expect(geo.index?.array.every(i => i < count)).toBe(true);
      for (const attr of [...Object.values(geo.attributes), ...Object.values(geo.morphAttributes).flat()]) {
        expect(attr.count).toBe(count);
        expect(attr.array.every(Number.isFinite)).toBe(true);
      }
    });
    const a = new Actor(model), b = new Actor(model);
    const face = a.root.getObjectByName(id)!, other = b.root.getObjectByName(id)!;
    a.animate(0, .1, 0, false, 0, 0, 0, 0);
    // Blush's smile is painted into the skin. Both eyes share a blink shape.
    const resting = { eyes: [false, false], mouths: id === "blush" ? [] : ["smile"] };
    expect(expression(face)).toEqual(resting);
    a.root.updateMatrixWorld(true);
    const sole = (model.boot.children[0] as T.Mesh).geometry;
    const feet = a.root.getObjectsByProperty("geometry", sole);
    expect(feet).toHaveLength(2);
    for (const foot of feet) expect(Math.abs(new T.Box3().setFromObject(foot, true).min.y)).toBeLessThan(.02);
    a.animate(800, .1, 0, true, 0, 0, 0, 0);
    expect(expression(face).eyes).toEqual([true, true]);
    a.animate(1200, .07, 0, false, .4, 1, .85, 0);
    expect(expression(face)).toEqual(id === "blush" ? resting : { eyes: [false, true], mouths: ["laugh"] });
    expect(expression(other)).toEqual(resting);
    a.manner("bow");
    a.animate(1620, 1, 0, true, 0, 0, 0, 0);
    expect(expression(face).eyes).toEqual([true, true]);
    expect(expression(other).eyes).toEqual([false, false]);
    a.dispose();
    b.dispose();
  });

  it.each(["moss","penguin","snowcat"] as const)("keeps %s within the ten-seat sector and restores the walking silhouette", id => {
    const a = new Actor(costume(id));
    const head = a.root.getObjectByName(id)!;
    const scale = head.scale.x;
    a.fitSeat(7);
    a.animate(0, .05, 0, true, 0, 0, 0, 0);
    expect(head.scale.x).toBe(scale);
    a.fitSeat(10);
    const p = new T.Vector3(), angle = Math.PI / 10;
    for (const time of [0, 610, 1290, 2470]) {
      a.animate(time, .07, 0, true, 0, 0, 0, 0);
      a.root.updateMatrixWorld(true);
      let max = 0;
      head.traverseVisible(node => {
        if (!(node instanceof T.Mesh)) return;
        const points = node.geometry.getAttribute("position");
        for (let i=0;i<points.count;i++) {
          p.fromBufferAttribute(points,i).applyMatrix4(node.matrixWorld);
          max = Math.max(max,Math.abs(p.x)*Math.cos(angle) + p.z*Math.sin(angle));
        }
      });
      expect(max).toBeLessThan(TABLE.seat * Math.sin(angle));
    }
    a.animate(2600, .04, 0, false, 0, 1, 0, 0);
    expect(head.scale.x).toBe(scale);
    a.dispose();
  });

  it("lets Rose brush back her hair without moving a second player's hair or cup", () => {
    const outfit=costume("rose");
    const free=new Actor(outfit), holding=new Actor(outfit);
    holding.carrying=true;
    for(const actor of [free,holding]) actor.animate(0,1,0,false,0,0,0,0);
    const head=free.root.getObjectByName("rose")!;
    const hand=free.grip(new T.Vector3());
    expect(hand.y).toBeGreaterThan(head.getWorldPosition(new T.Vector3()).y-.36);
    const cup=holding.grip(new T.Vector3());
    // The idle hand comes down, while the other player's glass stays out in front.
    for(const actor of [free,holding]) actor.animate(2000,1,0,false,0,0,0,0);
    expect(free.grip(new T.Vector3()).y).toBeLessThan(hand.y-.8);
    expect(holding.grip(new T.Vector3()).distanceTo(cup)).toBeLessThan(.05);
    const hair=free.root.getObjectByName("rose-hair")!;
    const other=holding.root.getObjectByName("rose-hair")!;
    const rest=other.rotation.x;
    free.animate(2640,.18,0,false,0,.8,.65,0);
    expect(hair.rotation.x).toBeGreaterThan(rest+.06);
    expect(other.rotation.x).toBe(rest);
    free.dispose();
    holding.dispose();
  });

  it("puts the phone away when hands are needed and brings it back afterwards", () => {
    const model = costume("phone");
    const actor = new Actor(model);
    const geometry = (model.phone!.children[0] as T.Mesh).geometry;
    const phone = actor.root.getObjectByProperty("geometry", geometry)!.parent!;
    actor.manner("card");
    actor.animate(350, 1, 0, true, 0, 0, 0, 0);
    expect(phone.visible).toBe(false);
    actor.manner();
    actor.animate(1600, 1, 0, true, 0, 0, 0, 0);
    expect(phone.visible).toBe(true);
    expect(phone.position.distanceTo(model.phone!.position)).toBeLessThan(.002);
    actor.dispose();
  });

  it("keeps the herb basket clear of the floor and stows it when seated", () => {
    const model = costume("moss");
    const actor = new Actor(model);
    const shape = (model.basket!.children[0] as T.Mesh).geometry;
    const basket = actor.root.getObjectByProperty("geometry", shape)!.parent!;
    for (const speed of [0, .5, 1]) for (let i=0;i<20;i++) {
      actor.animate(i*50,.05,0,false,i*.1,speed,0,0);
      actor.root.updateMatrixWorld(true);
      expect(basket.visible).toBe(true);
      expect(new T.Box3().setFromObject(basket,true).min.y).toBeGreaterThan(0);
    }
    actor.animate(1100,.1,0,true,0,0,0,0);
    expect(basket.visible).toBe(false);
    actor.dispose();
  });

  it("blinks the orange kitten independently of the wearer and other seats", () => {
    const model = costume("bun");
    const a = new Actor(model), b = new Actor(model);
    const eyes = (actor: Actor) => actor.root.getObjectByName("tabby-eyes")!;
    a.animate(1710,.1,0,false,0,0,0,0);
    expect(eyes(a).scale.y).toBeLessThan(.1);
    expect(eyes(b).scale.y).toBe(1);
    expect(expression(a.root.getObjectByName("bun")!).eyes).toEqual([false,false]);
    a.animate(2110,.1,0,true,0,0,0,0);
    expect(eyes(a).scale.y).toBe(1);
    a.dispose();
    b.dispose();
  });

  it("lets go of the lead when seated without changing the other walker's grip", () => {
    const model=costume("bun");
    const a=new Actor(model), b=new Actor(model);
    const hand=(model.hand.children[0] as T.Mesh).geometry;
    const fingers=(actor:Actor)=>actor.root.getObjectsByProperty("geometry",hand)
      .map(node=>(node as T.Mesh).morphTargetInfluences![0]);
    const paw=(actor:Actor)=>(actor.root.getObjectByName("paw-fore-r")!.children[0] as T.Mesh)
      .morphTargetInfluences![0];
    for (const actor of [a,b]) {
      actor.animate(1320,1,0,false,0,0,0,0);
      expect(fingers(actor)[0]).toBeGreaterThan(.99);
      expect(fingers(actor)[1]).toBe(0);
      expect(paw(actor)).toBeGreaterThan(.85);
    }
    a.animate(3500,1,0,true,0,0,0,0);
    expect(fingers(a)[0]).toBeLessThan(.01);
    expect(fingers(b)[0]).toBeGreaterThan(.99);
    expect(paw(a)).toBe(0);
    expect(paw(b)).toBeGreaterThan(.85);
    a.dispose();
    b.dispose();
  });

  it("keeps the head level and a foot grounded through a greeting, walking and stopping", () => {
    const model = costume("bun");
    const actor = new Actor(model);
    const head = actor.root.getObjectByName("bun")!;
    const soles = actor.root.getObjectsByProperty("geometry", (model.boot.children[0] as T.Mesh).geometry);
    const up = new T.Vector3(0,1,0);
    for (let frame=0;frame<220;frame++) {
      actor.animate(frame*1000/30,1/30,0,false,frame*.03,frame<70 || frame>170 ? 0 : 1,0,0);
      actor.root.updateMatrixWorld(true);
      expect(up.clone().transformDirection(head.matrixWorld).angleTo(up)).toBeLessThan(.09);
      const ground = Math.min(...soles.map(m => new T.Box3().setFromObject(m,true).min.y));
      expect(Math.abs(ground)).toBeLessThan(.02);
    }
    actor.dispose();
  });

  it("keeps the tabby on the floor near a wall and pins the lead to its harness", () => {
    const actor = new Actor(costume("bun"),true);
    const pet=actor.root.getObjectByName("tabby")!;
    const clip=pet.getObjectByName("leash-clip")!;
    const leash=actor.root.getObjectByName("leash") as T.Mesh;
    const cord=leash.geometry.getAttribute("position");
    for(let i=0;i<60;i++) {
      const hop=Math.sin(i/59*Math.PI);
      actor.root.position.set(ROOM.west+.45,hop,3.5+i*.05);
      actor.animate(i*1000/60,1/60,0,false,i<30 ? 0 : Math.PI,.6,hop,0);
      const at=pet.getWorldPosition(new T.Vector3());
      expect(at.y).toBeCloseTo(0);
      expect(at.x).toBeGreaterThan(ROOM.west+.4);
      expect(Math.hypot(pet.position.x,pet.position.z)).toBeGreaterThan(.53);
      const end=leash.localToWorld(new T.Vector3().fromBufferAttribute(cord,cord.count-1));
      expect(end.distanceTo(clip.getWorldPosition(new T.Vector3()))).toBeLessThan(.014);
    }
    actor.animate(1500,.1,0,true,0,0,0,0);
    expect(leash.visible).toBe(false);
    expect(pet.visible).toBe(true);
    actor.dispose();
  });

  it.each(["bun","rose","blush","moss","phone","kid","snowcat"] as const)("brings the glass rim to the smile on %s", avatar => {
    const actor = new Actor(costume(avatar));
    const head = actor.root.getObjectByName(avatar)!;
    const mouth = head.children.find(node => node.userData.mouth === "smile");
    actor.carrying = true;
    actor.sip = 1;
    for (const seats of [0,7,10]) {
      actor.fitSeat(seats);
      actor.animate(0,1,0,seats>0,0,0,0,0);
      actor.root.updateMatrixWorld(true);
      const lips = avatar === "blush"
        ? head.localToWorld(new T.Vector3(.01,-.4,blushFaceDepth(.01,-.4)+.006))
        : new T.Box3().setFromObject(mouth!,true).getCenter(new T.Vector3());
      const rim = actor.grip(new T.Vector3()).add(new T.Vector3(0, .343 * .72, 0)
        .applyAxisAngle(new T.Vector3(1, 0, 0), -.32));
      rim.y -= .028;
      expect(Math.abs(lips.y-rim.y)).toBeLessThan(.05);
      expect(rim.distanceTo(lips)).toBeLessThan(.163*.72);
    }
    actor.dispose();
  });

  it("balances the fruit independently and spreads both flippers on a hop", () => {
    const model = costume("penguin");
    const a = new Actor(model), b = new Actor(model);
    const fruit = (actor: Actor) => actor.root.getObjectByName("satsuma")!;
    const fin = (model.hand.children[0] as T.Mesh).geometry;
    const tips = a.root.getObjectsByProperty("geometry", fin);
    expect(tips).toHaveLength(2);
    const span = () => {
      a.root.updateMatrixWorld(true);
      return new T.Box3().setFromObject(tips[0], true).union(new T.Box3().setFromObject(tips[1], true))
        .getSize(new T.Vector3()).x;
    };
    a.animate(0, .1, 0, false, 0, 0, 0, 0);
    const resting = span(), still = fruit(b).rotation.z;
    a.animate(400, .1, 0, false, 0, 0, .9, 0);
    expect(span()).toBeGreaterThan(resting + .45);
    expect(fruit(a).rotation.z).not.toBeCloseTo(still);
    expect(fruit(b).rotation.z).toBe(still);
    a.dispose();
    b.dispose();
  });

  it("lets a quiet white cat nap but wakes it for a card and a walk", () => {
    const model = costume("snowcat");
    const cat = new Actor(model);
    const head = cat.root.getObjectByName("snowcat")!;
    const tailShape = (model.curledTail!.children[0] as T.Mesh).geometry;
    const lap = cat.root.getObjectByProperty("geometry", tailShape)!.parent!;
    for (let i=0;i<65;i++) cat.animate(i*100, .1, 0, true, 0, 0, 0, 0);
    expect(expression(head).eyes).toEqual([true, true]);
    expect(head.rotation.z).toBeGreaterThan(.25);
    expect(lap.visible).toBe(true);
    cat.manner("card");
    cat.animate(6720, .22, 0, true, 0, 0, 0, 0);
    expect(expression(head).eyes).toEqual([false, false]);
    expect(Math.abs(head.rotation.z)).toBeLessThan(.1);
    cat.manner();
    cat.animate(7000, .28, 0, false, 0, .7, 0, 0);
    expect(lap.visible).toBe(false);
    cat.dispose();
  });

  it("raises the rim of a glass to the penguin's beak both at the table and standing", () => {
    const a = new Actor(costume("penguin"));
    a.carrying = true;
    a.sip = 1;
    a.fitSeat(10);
    for (const seated of [false, true]) {
      a.animate(0, 1, 0, seated, 0, 0, 0, 0);
      const beak = a.root.getObjectByName("penguin")!.localToWorld(new T.Vector3(0, -.177, .722));
      // Match the tilt, height and scale of the hand-held tumbler in drawGlass.
      const rim = a.grip(new T.Vector3()).add(new T.Vector3(0, .343 * .72, 0)
        .applyAxisAngle(new T.Vector3(1, 0, 0), -.32));
      rim.y -= .028;
      expect(rim.distanceTo(beak)).toBeLessThan(.1);
    }
    a.dispose();
  });
});
