import * as T from "three";
import { describe, expect, it, vi } from "vitest";
import { Actor, costume } from "./actor";
import { disposeAssets } from "./batch";

// Animation contract from Avalon-Rose-Rigged, adapted for the tavern wardrobe.
describe("Blush skinning",()=>{
  const outfit=costume("blush");
  it("renders only three skins and releases their shared skeleton once on scene teardown",()=>{
    const actor=new Actor(costume("blush"));
    actor.animate(0,.1,0,false,0,0,0,0);
    const visible:T.Mesh[]=[];
    actor.root.traverseVisible(node=>{ if(node instanceof T.Mesh) visible.push(node); });
    const {skins,skeleton}=actor.blushRig!;
    expect(visible).toHaveLength(3);
    expect(visible.every((mesh,i)=>mesh===skins[i])).toBe(true);
    const dispose=vi.spyOn(skeleton,"dispose");
    disposeAssets(actor.root);
    expect(dispose).toHaveBeenCalledTimes(1);
  });
  it("shares the rest geometry without sharing poses, folds or blinks",()=>{
    const a=new Actor(outfit),b=new Actor(outfit);
    const ra=a.blushRig!,rb=b.blushRig!;
    expect(ra.skins[0].geometry).toBe(rb.skins[0].geometry);
    expect(ra.skeleton).not.toBe(rb.skeleton);
    expect(ra.skeleton.bones).toHaveLength(25);
    a.animate(0,.1,0,false,0,0,0,0);
    b.animate(800,.1,0,true,0,0,0,0);
    expect(ra.skins[1].morphTargetInfluences).toEqual([0]);
    expect(rb.skins[1].morphTargetInfluences).toEqual([1]);
    expect(ra.skins[2].morphTargetInfluences).toEqual([0,0]);
    expect(rb.skins[2].morphTargetInfluences?.every(v=>v>0)).toBe(true);
    a.dispose();b.dispose();
  });
  it("tracks the original glass socket including world yaw and scale",()=>{
    const a=new Actor(outfit);
    a.root.position.set(-2,.33,2);
    a.root.scale.setScalar(.83);a.carrying=true;
    for(let i=0;i<25;i++){
      a.sip=i/24;
      a.animate(40*i,.04,0,false,.4,0,0,0);
      const p=a.grip(new T.Vector3());
      const q=a.blushRig!.rig.getObjectByName("Grip_L")!.getWorldPosition(new T.Vector3());
      expect(p.distanceTo(q)).toBeLessThan(1e-5);
    }
    a.dispose();
  });
  it("normalizes weights and keeps animated vertices finite",()=>{
    const a=new Actor(outfit);
    a.animate(240,.04,0,false,.3,.4,.8,0);a.root.updateMatrixWorld(true);
    let mixed=0;
    for(const mesh of a.blushRig!.skins){
      const w=mesh.geometry.getAttribute("skinWeight");
      for(let i=0;i<w.count;i++){
        const v=new T.Vector4(w.getX(i),w.getY(i),w.getZ(i),w.getW(i));
        if(Math.abs(v.manhattanLength()-1)>1e-6)throw Error("invalid weight");
        if(v.x>0&&v.y>0)mixed++;
        if(i%91===0)expect(mesh.getVertexPosition(i,new T.Vector3()).length()).toBeLessThan(5);
      }
    }
    expect(mixed).toBeGreaterThan(1000);
    a.dispose();
  });
});
