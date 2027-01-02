import * as T from "three";
import { expect, it, vi } from "vitest";
import { HOUSE_AVATARS } from "../../shared/tavern";
import { hasAnimalPack } from "../animals";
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

it("fills a slow seat immediately and only swaps the current occupant", async () => {
  const library = new OutfitLibrary();
  const model = new T.Group();
  for (const name of ["Torso","Neck","Jaw","ArmL","ArmR","ForearmL","ForearmR","HandL","HandR"]) {
    const bone = new T.Bone();
    bone.name = name;
    model.add(bone);
  }
  model.add(new T.Mesh());
  vi.spyOn(library,"get").mockResolvedValue(model);
  const stale = new AnimalActor(library,"pig",false);
  stale.dispose();
  const actor = new AnimalActor(library,"shark",false);
  actor.fitSeat(10);
  expect(actor.root.getObjectByName("penguin")?.visible).toBe(true);
  await Promise.resolve();
  expect(stale.root.children).toHaveLength(0);
  expect(actor.root.getObjectByName("penguin")).toBeUndefined();
  expect(actor.root.getObjectByName("Torso")).toBeInstanceOf(T.Bone);
  expect(actor.root.scale.x).toBeCloseTo(.9);
  actor.dispose();
  library.dispose();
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

it.runIf(hasAnimalPack).each(["loaded","offline"])("defers the revolver until play and never swaps it mid-shot (%s)", async status => {
  const model = new T.Group().add(new T.Mesh());
  const get = vi.fn();
  if (status==="loaded") get.mockResolvedValue(model);
  else get.mockRejectedValue(new Error("offline"));
  const world = Object.assign(Object.create(World.prototype),{
    animals:{get}, gun:new T.Group(), flare:new T.Object3D(), gunHand:new T.Group(), view:{},
    guests:new Map([["host",{actor:{holdGun:vi.fn()}}]]), holder:"host", drawnAt:0,
  });
  const fallback = world.gunBody = world.makeGun();
  world.gun.add(fallback);
  world.flare.position.z = .45;
  world.prepareGun("lobby");
  expect(get).not.toHaveBeenCalled();
  world.prepareGun("reveal");
  world.prepareGun("team");
  expect(get).toHaveBeenCalledExactlyOnceWith("revolver");
  await Promise.resolve();
  world.tickAim(1000);
  expect(world.gun.visible).toBe(true);
  expect(fallback.parent).toBe(world.gun);
  expect(world.flare.position.z).toBe(.45);
  world.holder = undefined;
  world.tickAim(1016);
  expect(world.gun.children).toEqual([status==="loaded" ? model : fallback]);
  expect(world.flare.position.z).toBe(status==="loaded" ? .244 : .45);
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
