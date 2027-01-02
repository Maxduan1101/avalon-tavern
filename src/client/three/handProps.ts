import * as T from "three";
const width = 500, height = 720;
function sheet() {
  const page = document.createElement("canvas");
  page.width = width; page.height = height;
  const ctx = page.getContext("2d")!;
  ctx.beginPath();
  ctx.roundRect(0,0,width,height,32);
  ctx.clip();
  return ctx;
}
function texture(ctx: CanvasRenderingContext2D) {
  const map = new T.CanvasTexture(ctx.canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}
// A fitted leather glove for the local revolver.
export function glove() {
  const hand = new T.Group();
  const leather = new T.MeshStandardMaterial({color:0x80523b,roughness:.54,emissive:0x321c10});
  const seam = new T.MeshStandardMaterial({color:0x382825,roughness:.74,emissive:0x1b100a});
  const cuff = new T.MeshStandardMaterial({color:0xb68441,metalness:.42,roughness:.35});
  const sphere = new T.SphereGeometry(1,18,12);
  const shape = (mat:T.Material,x:number,y:number,z:number,w:number,h:number,d:number,rot=0) => {
    const m = new T.Mesh(sphere,mat);
    m.scale.set(w,h,d); m.position.set(x,y,z); m.rotation.z = rot;
    hand.add(m);
    return m;
  };
  shape(seam,-.118,-.385,-.26,.096,.34,.088,-.35).rotation.x = .52;
  shape(cuff,-.036,-.17,-.16,.084,.021,.075,-.32).rotation.x=.5;
  shape(leather,-.023,-.104,-.121,.063,.091,.07,.14);
  for(let i=0;i<3;i++) shape(leather,.012,-.077-i*.026,-.064-i*.009,.043,.018,.023,-.07);
  shape(leather,-.035,-.048,-.027,.017,.018,.067);
  shape(leather,.033,-.064,-.113,.018,.051,.025,-.42);
  return hand;
}

export function muzzle() {
  const ctx=sheet();
  const glow=ctx.createRadialGradient(250,360,1,250,360,245);
  glow.addColorStop(0,"#ffffff"); glow.addColorStop(.18,"#ffe39e"); glow.addColorStop(.52,"#ff942a99"); glow.addColorStop(1,"#ff872000");
  ctx.fillStyle=glow; ctx.fillRect(0,0,500,720);
  const flash=new T.Sprite(new T.SpriteMaterial({map:texture(ctx),transparent:true,blending:T.AdditiveBlending,depthWrite:false}));
  flash.position.set(0,.058,.244);
  flash.visible=false;
  return flash;
}
