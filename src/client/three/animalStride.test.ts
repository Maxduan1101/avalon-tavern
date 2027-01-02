import { readFileSync } from "node:fs";
import * as T from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { expect, it, vi } from "vitest";
import { ANIMALS } from "../../shared/tavern";
import { hasAnimalPack } from "../../server/animalPack";
import { cast } from "../animals";
import { Actor, OutfitLibrary } from "./animalActor";
import { PiggyBank } from "./piggyBank";
import { disposeAssets } from "./batch";
import type { PlayerPublic } from "../../shared/game";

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

it.runIf(hasAnimalPack("public")).each(ANIMALS)("shows the record when %s first leaves the chair, including while loading", async slot => {
  const loader = new GLTFLoader().register(() => ({ name:"skipImages", loadTexture:async () => new T.Texture() }));
  const bytes = readFileSync(`public/assets/animals/${cast[slot][0]}.glb`);
  const { scene } = await loader.parseAsync(Uint8Array.from(bytes).buffer, "");
  const library = new OutfitLibrary();
  vi.spyOn(library, "get").mockResolvedValue(scene);
  const actor = new Actor(library, slot, false);
  const bank = new PiggyBank();
  const [gold, pink] = bank.root.children as T.InstancedMesh[];
  const player: PlayerPublic = { id:"a", name:"A", position:0, isHost:false, ready:false, connected:true,
    avatar:slot, record:{wins:2, losses:1} };
  const guests = new Map([[player.id, {actor, avatar:slot}]]);
  const camera = new T.PerspectiveCamera(62, 1.6);
  camera.position.set(0, 2.6, 8);
  camera.updateMatrixWorld();
  const draw = () => bank.update([player], guests, camera, 1600);
  try {
    // A remote guest can already be visible before the GLB finishes loading.
    draw();
    expect([gold.count, pink.count]).toEqual([2, 1]);
    await Promise.resolve();
    actor.root.visible = false;
    draw();
    expect(gold.count).toBe(0);
    actor.root.visible = true;
    actor.animate(1600, .02, 0, false, 0, 0, 0, 0);
    draw();
    expect([gold.count, pink.count]).toEqual([2, 1]);
    const base = new T.Matrix4(), moved = new T.Matrix4();
    gold.getMatrixAt(0, base);
    const neck = actor.root.getObjectByName("Neck")!;
    neck.position.y += .1;
    draw();
    gold.getMatrixAt(0, moved);
    expect(moved.elements[13]).toBeGreaterThan(base.elements[13]);
    expect(moved.elements.every(Number.isFinite)).toBe(true);
  } finally {
    actor.dispose();
    library.dispose();
    disposeAssets(bank.root, scene);
  }
});
