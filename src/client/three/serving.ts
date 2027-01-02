import * as T from "three";
import { blend, MEASURES, SIPS, type Seal } from "../../shared/drinks";
import { glassHeight, glassSurfaces, reachAt } from "../../shared/glassSpot";
import type { RestingGlass } from "../../shared/saloon";
import { BAR } from "../../shared/floorPlan";
import { garnish, tumbler, WORKTOP } from "./cellar";
import { disposeAssets } from "./batch";

export function glassName(seal?:Seal) {
  return seal ? "✦".repeat(seal.grade)+"　"+(seal.grade===1?"特调":seal.name) : "空杯";
}

function onTable(g:RestingGlass){
  const {cup,x,z}=g;
  const {root,liquid,mesh}=tumbler();
  root.position.set(x,(glassHeight(x,z)??0)+.008,z);
  root.scale.setScalar(.88);
  const fill=cup.left?cup.left/SIPS:cup.mix.length/MEASURES;
  liquid.visible=fill>0;
  liquid.scale.set(.91+.09*fill,fill,.91+.09*fill);liquid.position.y=.042+.131*fill;
  mesh.color.setHex(cup.seal?.color??blend(cup.mix));
  mesh.emissive.copy(mesh.color);
  mesh.emissiveIntensity=.15+(cup.seal?.grade??0)*.046;
  const shadow=new T.Mesh(new T.CircleGeometry(.175,24),
    new T.MeshBasicMaterial({color:0x0d0806,transparent:true,opacity:.53,depthWrite:false}));
  shadow.rotation.x=-Math.PI/2;root.add(shadow);
  const decorate=garnish(root);
  return {root,g,update:(now:number)=>decorate(cup.seal,fill,now)};
}

export class GlassTray {
  private models=new Map<number,ReturnType<typeof onTable>>();
  private ray=new T.Raycaster();
  private hit = new T.Vector3();
  readonly cursor=new T.Mesh(new T.RingGeometry(.146,.171,32),
    new T.MeshBasicMaterial({color:0xffdc8a,side:T.DoubleSide,transparent:true,opacity:.87,depthWrite:false}));
  constructor(private scene:T.Scene) {
    this.cursor.rotation.x=-Math.PI/2;this.cursor.visible=false;
    scene.add(this.cursor);
  }
  sync(all:RestingGlass[] = []){
    for (const id of this.models.keys()) if (!all.some(g=>g.id===id)) this.take(id);
    for (const g of all) this.place(g);
  }
  place(g:RestingGlass){
    if (this.models.has(g.id))return;
    const model=onTable(g);
    this.models.set(g.id,model);this.scene.add(model.root);
  }
  take(id:number) {
    const glass=this.models.get(id);
    if (!glass)return;
    glass.root.removeFromParent();disposeAssets(glass.root);
    this.models.delete(id);
  }
  nearest(x:number,z:number){
    let distance=Infinity,result: RestingGlass|undefined;
    for (const {g} of this.models.values()){
      const d=Math.hypot(g.x-x,g.z-z);
      if (d<distance && d<=reachAt(g.x,g.z)) { result=g;distance=d; }
    }
    return result;
  }
  at(camera:T.Camera,ndc:T.Vector2){
    this.ray.setFromCamera(ndc,camera);
    let first=Infinity, item:RestingGlass|undefined;
    for(const {root,g} of this.models.values()){
      const hit=this.ray.intersectObject(root,true)[0];
      if (hit && hit.distance<first) { first=hit.distance;item=g; }
    }
    return item;
  }
  target(camera:T.Camera,ndc:T.Vector2){
    this.ray.setFromCamera(ndc,camera);
    const ray=this.ray.ray;
    if(ray.direction.y>=-.001)return;
    for(const surface of glassSurfaces) {
      const distance=(surface.h-ray.origin.y)/ray.direction.y;
      if(distance<=0)continue;
      ray.at(distance,this.hit);
      // The wood overhangs the cabinet. Nudge a glass on the lip back onto the flat surface.
      if (surface.h === BAR.top && Math.abs(this.hit.x) <= WORKTOP.width/2 &&
          Math.abs(this.hit.z - WORKTOP.z) <= WORKTOP.depth/2 + .08) {
        this.hit.x = T.MathUtils.clamp(this.hit.x, BAR.west+.07, BAR.east-.07);
        this.hit.z = T.MathUtils.clamp(this.hit.z, BAR.back+.07, BAR.front-.07);
      }
      const x=Math.round(this.hit.x*100)/100,z=Math.round(this.hit.z*100)/100;
      if(!surface.contains(x,z)) continue;
      if(glassHeight(x,z)!==surface.h)return;
      return {x,z,y:surface.h};
    }
  }
  update(now:number,camera:T.Camera,point?:T.Vector2){
    const target=point && this.target(camera,point);
    this.cursor.visible=!!target;
    if(target)this.cursor.position.set(target.x,target.y+.021,target.z);
    for(const {root,update} of this.models.values()){
      root.rotation.y=Math.atan2(camera.position.x-root.position.x,camera.position.z-root.position.z);
      update(now);
    }
  }
}
