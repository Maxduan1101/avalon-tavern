import * as T from "three";
import { expect, it, vi } from "vitest";
import { HOUSE_AVATARS } from "../../shared/tavern";
import { Actor, costume } from "./actor";
import { Actor as AnimalActor, OutfitLibrary } from "./animalActor";
import { HeadMotion } from "./headMotion";
import { World } from "./world";

it.each(HOUSE_AVATARS)("lets %s wave and open its mouth after the night bow", id => {
  const outfit = costume(id);
  outfit.sleeve.name = "Sleeve";
  const actor = new Actor(outfit, true);
  actor.manner("bow");
  actor.animate(0,.25,1,true,0,0,0,0);
  actor.manner();
  for (let i=1;i<=60;i++) actor.animate(i*1000/60,1/60,1,true,0,0,0,0);
  const arm = actor.blushRig?.skeleton.getBoneByName("UpperArm_R") ?? actor.root.getObjectByName("Sleeve")!;
  const face = actor.blushRig?.skeleton.getBoneByName("Head") ?? actor.root.getObjectByName(id)!;
  const mouth = face.children.find(g=>g.userData.mouth==="laugh")!;
  const scale = face.scale.clone();
  expect(mouth.visible).toBe(false);
  const motion = new HeadMotion();
  motion.press("Digit1",1000);
  motion.press("KeyO",1000);
  actor.animate(1300,1/60,1,true,0,0,0,0,motion.update(1/60,1300,0,0));
  const hand = new T.Vector3(0,-1,0).applyQuaternion(arm.quaternion);
  expect(hand.y).toBeGreaterThan(.45);
  expect(hand.x).toBeLessThan(0);
  expect(mouth.visible).toBe(true);
  expect(face.scale).toEqual(scale);
  actor.animate(2400,1/60,1,true,0,0,0,0);
  expect(mouth.visible).toBe(false);
  actor.dispose();
});

it.each(["network", "rig"])("keeps the seat occupied when an optional model fails (%s)", async failure => {
  const library = new OutfitLibrary();
  const load = vi.spyOn(library,"get");
  if (failure==="network") load.mockRejectedValue(new Error("offline"));
  else load.mockResolvedValue(new T.Group());
  const actor = new AnimalActor(library,"pig",false);
  actor.fitSeat(10);
  actor.root.position.x=5;
  await Promise.resolve();
  actor.animate(0,1/60,1,true,0,0,0,0);
  expect(actor.root.getObjectByName("penguin")?.visible).toBe(true);
  expect(actor.grip(new T.Vector3()).x).toBeGreaterThan(4);
  actor.dispose();
  library.dispose();
});

it("keeps remote heads out of the active voting, dealing and mission views",()=>{
  const guest = {remote:undefined};
  const world = Object.assign(Object.create(World.prototype),{
    state:{phase:"mission"},me:"self",guests:new Map([["guest",guest]]),view:{},
  });
  const event={playerId:"guest",pose:{...new HeadMotion().pose,x:-2.24,z:2.24}};
  for(const view of [{mission:true},{dealing:{}},{ballot:true}]){
    world.view=view;
    world.head(event);
    expect(guest.remote).toBeUndefined();
  }
  world.view={};
  world.head(event);
  expect(guest.remote).toBeDefined();
});
