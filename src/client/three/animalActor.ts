import * as T from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { Animal, Gesture, HeadPose } from "../../shared/tavern";
import { TABLE } from "../../shared/floorPlan";
import { cast } from "../animals";
import { AnimalStride, bindLegs } from "./animalStride";
import { NeckPath } from "./neck";
import { Actor as HouseActor, costume } from "./actor";
import { disposeAssets } from "./batch";

export type TablePose = "bow" | "raise" | "card" | "drink" | "gun" | "slump";
const scale = 1.68;
// Height above the rotating neck pivot in bind space, before the model's own scale.
const perch: Record<Animal, number> = {
  pig: .44, fox: .51, dog: .58, goat: .38, rabbit: .83, shark: .46,
};
const across = new T.Vector3(1,0,0);
const { lerp, clamp } = T.MathUtils;

function freeSkeletons(group: T.Object3D) {
  const skins = new Set<T.Skeleton>();
  group.traverse(m => { if (m instanceof T.SkinnedMesh) skins.add(m.skeleton); });
  skins.forEach(s => s.dispose());
}

/** GLBs share geometry, PBR materials and maps. Every seat gets independent bones. */
export class OutfitLibrary {
  private cache = new Map<string, Promise<T.Group>>();
  private loader = new GLTFLoader();
  private spare?: ReturnType<typeof costume>;
  private disposed = false;
  get closed() { return this.disposed; }

  // A dropped download must not leave an empty chair or a blank preview.
  fallback() {
    if (!this.disposed) return new HouseActor(this.spare ??= costume("penguin"),true);
  }
  constructor(private onError?: () => void) {}

  get(name: string) {
    if (!this.cache.has(name)) {
      const load = this.loader.loadAsync(`/assets/animals/${name}.glb?neck=2`).then(({ scene }) => {
        scene.traverse(node => {
          if (!(node instanceof T.Mesh)) return;
          node.frustumCulled = false; // The head can be well outside the bind-pose bounds.
          node.receiveShadow = true;
          const mat = node.material as T.MeshStandardMaterial;
          if (mat.map) {
            mat.map.anisotropy = 4;
            if (!mat.emissiveMap) {
              mat.emissiveMap = mat.map;
              mat.emissive.setRGB(.1,.086,.074);
            }
          }
        });
        return scene;
      });
      this.cache.set(name, load);
      load.catch(error => {
        // Keep the current stand-in, but allow a new seat or wardrobe choice to retry.
        this.cache.delete(name);
        if (!this.disposed) { console.warn("模型加载失败", name, error); this.onError?.(); }
      });
    }
    return this.cache.get(name)!;
  }
  dispose() {
    this.disposed = true;
    if (this.spare) disposeAssets(...Object.values(this.spare));
    this.onError = undefined;
    for (const item of this.cache.values()) void item.then(group => {
      freeSkeletons(group);
      const images = new Set<ImageBitmap>();
      group.traverse(m => {
        if (!(m instanceof T.Mesh)) return;
        for (const tex of [m.material.map,m.material.normalMap,m.material.emissiveMap]) {
          if (tex?.image?.close) images.add(tex.image);
        }
      });
      disposeAssets(group);
      images.forEach(im => im.close());
    }, () => {});
    this.cache.clear();
  }
}

export class Actor {
  readonly root = new T.Group();
  private model?: T.Object3D;
  private bones: Record<string,T.Bone> = {};
  private base = new T.Vector3();
  private bands: T.Bone[] = [];
  private readonly path = new NeckPath(1/scale);
  private readonly collar = new T.Vector3();
  private readonly level = new T.Quaternion();
  private readonly axis = new T.Vector3();
  private readonly shift = new T.Vector3();
  private taper = .28;
  private disposed = false;
  private pose?: TablePose;
  private fallback?: HouseActor;
  private seats = 0;
  private gestureStart = -3000;
  private dice = false;
  private bow = 0;
  private slump = 0;
  private interest = 0;
  private stride = 0;
  private legs?: AnimalStride;
  private stretch = new T.Vector3();
  private turn = new T.Quaternion();
  private wave = 0;
  private jaw = 0;
  carrying = false;
  sip = 0;
  aiming = 0;
  gripping = 0;

  constructor(library: OutfitLibrary, private readonly slot: Animal, shadow: boolean) {
    // The GLB and its external textures may take several seconds on a shared link.
    // Keep a playable, individually animated seat until the rig is ready.
    this.fallback = library.fallback();
    if (!this.fallback) return;
    this.root.add(this.fallback.root);
    void library.get(cast[slot][0]).then(scene => {
      if (this.disposed || library.closed) return;
      bindLegs(scene,slot);
      const model = clone(scene);
      model.scale.setScalar(scale);
      model.position.y = TABLE.top;
      model.traverse(node => {
        if (node instanceof T.Mesh) node.castShadow = shadow;
        if (node instanceof T.Bone) this.bones[node.name] = node;
      });
      if (!["Torso","Neck","Jaw","ArmL","ArmR","ForearmL","ForearmR","HandL","HandR"].every(key=>this.bones[key])) {
        freeSkeletons(model);
        return;
      }
      if (this.bones.ThighL) this.legs = new AnimalStride(slot,this.bones,model);
      this.base.copy(this.bones.Neck.position);
      // Also accept older, less densely sampled outfits from local caches.
      for (let i=1;this.bones["Band"+i];i++) this.bands.push(this.bones["Band"+i]);
      const profile = this.bones.Neck.userData.collar;
      if (profile) {
        this.collar.fromArray(profile.offset);
        this.level.setFromAxisAngle(across,-profile.tilt);
        this.taper = clamp(.14+(profile.radius-.068)*1.8,.14,.46);
      }
      this.releaseStandIn();
      this.fitSeat(this.seats);
      this.root.add(model);
      this.model = model;
    }, () => { /* The library reports the error. The stand-in stays playable. */ });
  }

  private releaseStandIn() {
    this.fallback?.root.removeFromParent();
    this.fallback?.dispose();
    this.fallback = undefined;
  }

  trophyPosition(out: T.Vector3) {
    if (this.fallback) return this.fallback.trophyPosition(out);
    // This rig has a Neck bone, not a group named after the network avatar.
    if (!this.model || this.disposed) return;
    return this.bones.Neck?.localToWorld(out.set(0, perch[this.slot], 0));
  }

  fitSeat(count:number) {
    this.seats = count;
    if (this.fallback) return this.fallback.fitSeat(count);
    const width = count>8 ? 1-(count-8)*.05 : 1;
    this.root.scale.set(width,1,1);
  }
  gesture(action: Gesture, now: number) {
    if (this.fallback) return this.fallback.gesture(action,now);
    this.dice = action === "dice";
    this.gestureStart = now;
  }
  manner(style?: TablePose) { this.pose = style; }

  grip(position: T.Vector3) {
    if (this.fallback) return this.fallback.grip(position);
    if (!this.model) return this.root.localToWorld(position.set(-.43,1.38,.79));
    return this.bones.HandR.localToWorld(position.set(.02,.075,.075));
  }

  holdCard(position:T.Vector3) {
    if (!this.model) return this.root.localToWorld(position.set(.19,1.65,1));
    return this.bones.HandL.localToWorld(position.set(-.11,.035,.086));
  }

  holdGun(position:T.Vector3) {
    if (this.fallback) return this.fallback.holdGun(position);
    if (!this.model) return this.root.localToWorld(position.set(-.43,1.96,.95));
    return this.bones.HandR.localToWorld(position.set(.022,.073,.186));
  }

  animate(now: number, dt: number, idx: number, seated: boolean, yaw: number, speed: number,
          jump: number, interest: number, pose?: HeadPose, local = false) {
    this.root.rotation.y = yaw;
    if (this.fallback) {
      this.fallback.manner(this.pose);
      this.fallback.sip = this.sip;
      this.fallback.aiming = this.aiming;
      this.fallback.carrying = this.carrying;
      return this.fallback.animate(now,dt,idx,seated,0,speed,jump,interest,pose,local);
    }
    if (!this.model) return;
    const b = this.bones;
    const t = now * .001;
    const k = 1 - Math.exp(-dt * 12);
    const run = seated ? 0 : Math.sqrt(speed)*(1-.6*jump);
    this.stride += dt*run*(this.legs?.cadence ?? 12);
    const walk = Math.sin(this.stride)*run;
    const gesture = Math.sin(Math.PI * clamp((now-this.gestureStart)/810,0,1));
    const stand = this.legs?.update(dt,seated,this.stride,run,jump) ?? 0;
    this.slump = lerp(this.slump, Number(this.pose === "slump"), k * .58);
    this.interest = lerp(this.interest, interest, k);
    this.bow = lerp(this.bow, this.pose === "bow" ? 1 : this.pose === "card" ? .52 : this.pose === "raise" ? -.23 : 0, k);

    const smooth = local || !pose ? 1 : 1 - Math.exp(-dt * 19);
    const offset = new T.Vector3((pose?.x ?? 0)/this.root.scale.x,pose?.y,(pose?.z ?? 0)/this.root.scale.z).multiplyScalar(1/scale);
    this.stretch.lerp(offset,smooth);
    const pitch = (pose?.pitch ?? 0) + this.bow * .93 - .24 * this.sip - .1 * this.interest;
    const look = (pose?.yaw ?? 0) + (this.dice ? 0 : gesture * .33) - stand*walk*.04;
    this.turn.slerp(new T.Quaternion().setFromEuler(new T.Euler(pitch,look,
      .11 * this.interest - .13 * jump + .2 * this.slump, "YXZ")),smooth);
    this.jaw = lerp(this.jaw, (pose?.mouth ?? 0) * .55 + this.interest * .14 + gesture*.24, k);
    this.wave = lerp(this.wave, Math.max(pose?.wave ?? 0, this.dice ? gesture : 0), k);
    b.Torso.rotation.x = this.slump * 1.18 + stand*(.05*speed + .1*jump + .011*Math.cos(t*1.8+idx));
    b.Torso.rotation.y = stand*walk*.07;
    b.Neck.quaternion.copy(this.turn);
    b.Neck.position.copy(this.base).add(this.stretch);
    this.bendNeck(dt);

    const blink = Math.pow(Math.max(0,Math.cos(t*1.64+idx*7.1)),280);
    for (const eye of [b.EyeL,b.EyeR]) if (eye) eye.scale.y = (1-blink*.86) * (1+this.interest*.26);
    b.Jaw.rotation.x = this.jaw + .012*Math.sin(t*4+idx);
    const cup = this.sip;
    const left = stand * (1-this.wave);
    const right = stand * (1-Math.max(this.aiming, cup, Number(this.carrying)));
    const spread = (this.legs?.spread ?? 0) + jump*.3 + .01*Math.cos(t*2+idx);
    const swing = walk*.34 + .023*Math.sin(t*2+idx);
    b.ArmL.rotation.set(this.wave * -.97 + left*(.93 + swing - jump*.45) - this.gripping * .46,0,left*spread,"ZXY");
    b.ForearmL.rotation.x = left*.28-this.wave * 1.12 - this.gripping * .74;
    b.HandL.rotation.z = this.wave * Math.sin(t*14)*.32;
    b.ArmR.rotation.set(-cup*.55 - this.aiming*.38 + right*(.93 - swing - jump*.45),0,-right*spread,"ZXY");
    b.ForearmR.rotation.x = right*.28-cup*1.26 - this.aiming*.48;
    b.HandR.rotation.x = -cup*.25 + this.aiming*.78;
    b.HandL.rotation.x = this.gripping*.86;
  }

  // The neck joint is a rotation pivot, not the middle of the seam.
  // Sweep the actual collar centre, then move each bone back to its pivot.
  private bendNeck(dt:number) {
    const reach = this.stretch.length()*scale;
    const bend = T.MathUtils.smoothstep(reach,.04,1.28);
    this.axis.copy(this.collar).applyQuaternion(this.turn).sub(this.collar).add(this.stretch);
    this.path.set(this.axis,this.turn,dt);
    for (let i=0;i<this.bands.length;i++) {
      const band = this.bands[i], u = (i+1)/(this.bands.length+1);
      const middle = T.MathUtils.smoothstep(Math.min(u,1-u),0,.26);
      const size = 1-this.taper*bend*Math.pow(Math.sin(Math.PI*u),.72);
      this.path.sample(u);
      band.quaternion.identity().slerp(this.turn,u)
        .slerp(this.path.frame.multiply(this.level),bend*middle);
      band.scale.setScalar(size);
      this.shift.copy(this.collar).applyQuaternion(band.quaternion).multiplyScalar(size);
      band.position.copy(this.base).add(this.collar).add(this.path.center).sub(this.shift);
    }
  }

  dispose() {
    this.disposed = true;
    this.releaseStandIn();
    if (this.model) freeSkeletons(this.model);
    this.root.removeFromParent();
  }
}
