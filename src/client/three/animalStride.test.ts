import { readFileSync } from "node:fs";
import * as T from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { expect, it, vi } from "vitest";
import { ANIMALS } from "../../shared/tavern";
import { hasAnimalPack } from "../../server/animalPack";
import { cast } from "../animals";
import { Actor, OutfitLibrary } from "./animalActor";

it.runIf(hasAnimalPack("public")).each(ANIMALS)("grounds %s when roaming and restores its seated rig", async slot => {
  // Use the shipped vertices and weights without requiring WebGL or decoding JPEGs.
  const loader = new GLTFLoader().register(() => ({ name:"skipImages", loadTexture:async ()=>new T.Texture() }));
  const bytes = readFileSync(`public/assets/animals/${cast[slot][0]}.glb`);
  const { scene } = await loader.parseAsync(Uint8Array.from(bytes).buffer,"");
  const library = new OutfitLibrary();
  vi.spyOn(library,"get").mockResolvedValue(scene);
  const actor = new Actor(library,slot,false);
  const peer = new Actor(library,slot,false);
  await Promise.resolve();
  const foot = actor.root.getObjectByName("FootL")!;
  const other = peer.root.getObjectByName("FootL")!;
  const seated = foot.position.clone();
  const mesh = (root:T.Group) => root.getObjectByProperty("isSkinnedMesh",true) as T.SkinnedMesh;
  expect(mesh(actor.root).geometry).toBe(mesh(peer.root).geometry);
  expect(foot).not.toBe(other);
  function lowest(speed=0,jump=0,dt=1/60) {
    actor.animate(1000,dt,0,false,0,speed,jump,0);
    actor.root.updateMatrixWorld(true);
    return new T.Box3().setFromObject(actor.root,true).min.y;
  }
  actor.animate(0,1/60,0,true,0,0,0,0);
  expect(Math.abs(lowest())).toBeLessThan(.005);
  expect(Math.abs(lowest(0,0,.5))).toBeLessThan(.005);
  for (let i=0;i<14;i++) expect(Math.abs(lowest(1,0,1/30))).toBeLessThan(.005);
  expect(lowest(0,1)).toBeGreaterThan(.02);
  expect(foot.position).not.toEqual(seated);
  expect(other.position).toEqual(seated);
  actor.animate(2000,.5,0,true,0,0,0,0);
  expect(foot.position.distanceTo(seated)).toBeLessThan(1e-6);
  actor.dispose();
  peer.dispose();
  library.dispose();
});
