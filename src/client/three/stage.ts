import * as T from "three";
import { batch } from "./batch";
import { makeTable } from "./table";
import { makeInn } from "./inn";

const pi=Math.PI;
export function contact() {
  const canvas = document.createElement("canvas");
  canvas.width=canvas.height=64;
  const ctx=canvas.getContext("2d")!;
  const gradient=ctx.createRadialGradient(32,32,0,32,32,32);
  gradient.addColorStop(0,"#06101cd9");
  gradient.addColorStop(.56,"#06101c77");
  gradient.addColorStop(1,"#06101c00");
  ctx.fillStyle=gradient;
  ctx.fillRect(0,0,64,64);
  const shadow=new T.Mesh(new T.PlaneGeometry(1.95,1.7),new T.MeshBasicMaterial({map:new T.CanvasTexture(canvas),transparent:true,depthWrite:false}));
  shadow.rotation.x=-pi/2;
  return shadow;
}

export function lightRoom(scene:T.Scene) {
    const key=new T.DirectionalLight(0x9fcaff,3.18);
    key.position.set(2,8,-4);
    key.target.position.set(0,2,0);
    key.castShadow=true;
    Object.assign(key.shadow.camera,{left:-3.4,right:3.4,bottom:-3.4,top:3.4,near:.5,far:13});
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.mapSize.set(1024,1024);
    key.shadow.normalBias=.012;
    key.shadow.radius=2.4;
    key.shadow.bias=-.0002;
    const fill=new T.DirectionalLight(0xe3efff,1.83);
    fill.position.set(-4,3,5);
    const warm=new T.PointLight(0xffa459,1.65,3.4);
    warm.position.set(-2.29,1.89,-.84);
    scene.add(key,key.target,fill,warm,new T.HemisphereLight(0xd0e3fc,0x828799,1.28));
    const inn=makeInn();
    const walls=inn.children.filter(c=>c.userData.wall);
    for(const wall of walls)batch(wall as T.Group,false);
    scene.add(inn,batch(makeTable()));
    return {walls,key};
}
