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
  gradient.addColorStop(0,"#170d10d9");
  gradient.addColorStop(.56,"#170d1077");
  gradient.addColorStop(1,"#170d1000");
  ctx.fillStyle=gradient;
  ctx.fillRect(0,0,64,64);
  const shadow=new T.Mesh(new T.PlaneGeometry(1.95,1.7),new T.MeshBasicMaterial({map:new T.CanvasTexture(canvas),transparent:true,depthWrite:false}));
  shadow.rotation.x=-pi/2;
  return shadow;
}

export function lightRoom(scene:T.Scene) {
    const key=new T.DirectionalLight(0xffe2bb,2.08);
    key.position.set(-3,8,4);
    key.castShadow=true;
    Object.assign(key.shadow.camera,{left:-6,right:6,bottom:-6,top:6,near:.25,far:20});
    key.shadow.mapSize.set(1024,1024);
    key.shadow.normalBias=.022;
    key.shadow.bias=-.0002;
    const rim=new T.DirectionalLight(0x91ddff,1.52);
    rim.position.set(2,4,-6);
    const warm=new T.PointLight(0xffbf76,11,10);
    warm.position.set(0,6.9,0);
    scene.add(key,rim,warm,new T.HemisphereLight(0xfff4ed,0xffb9b6,1.64));
    const inn=makeInn();
    const walls=inn.children.filter(c=>c.userData.wall);
    for(const wall of walls)batch(wall as T.Group,false);
    scene.add(inn,batch(makeTable()));
    return walls;
}
