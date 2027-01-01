import * as T from "three";
import { DECK, PADS } from "../../shared/parkour";
import { batch } from "./batch";

const tau = Math.PI * 2;
const mint = 0x4cffe7, gold = 0xffbf3b;
type Pad = typeof PADS[number];

function part(g:T.Group, geometry:T.BufferGeometry, color:number, y:number, metal = false) {
  const m = new T.Mesh(geometry, new T.MeshStandardMaterial({color, metalness:metal ? .32 : 0}));
  m.position.y = y;
  g.add(m);
  return m;
}

function barrel(parent:T.Group, {x,z,r,h}:Pad) {
  const body = new T.Group();
  body.position.set(x,DECK+h,z);
  parent.add(body);
  const drum = (y:number, height:number, radius:number, color:number, metal = true) =>
    part(body,new T.CylinderGeometry(radius,radius,height,32),color,y,metal);
  drum(-h/2-.01,h+.02,r*.884,0x351811,false);
  const stave = new T.BoxGeometry(r*.33,h-.084,r*.06);
  const stud = new T.OctahedronGeometry(r*.046);
  for(let i=0;i<16;i++) {
    const a = tau*i/16;
    const plank = part(body,stave,i%2 ? 0x814524 : 0x69311c,-h/2-.008);
    plank.position.x = .9*r*Math.sin(a);
    plank.position.z = .9*r*Math.cos(a);
    plank.rotation.y = a;
    const rivet = part(body,stud,0xffe099,-.079,true);
    rivet.position.x = r*Math.sin(a);
    rivet.position.z = r*Math.cos(a);
  }
  drum(-h+.012,.062,r*.974,0xb77a37);
  drum(-h+.046,.016,r*.965,0xffd57a);
  drum(-.088,.077,r,0xce8131);
  drum(-.125,.019,r*.989,0x79401c);
  drum(-.046,.027,r*1.012,0xffdb81);
  drum(-.027,.031,r*.954,0x30171d,false);
  drum(-.016,.026,r*.787,0x123336,false);
}

function relief(path:T.Shape, bevel:number, depth:number) {
  return new T.ExtrudeGeometry(path,{
    depth,bevelSize:bevel,bevelThickness:bevel,bevelSegments:1,curveSegments:6,
  });
}

// A broad stroke and shallow bevel keep the numerals legible at table scale.
function numeral(index:number) {
  const p = new T.Shape();
  if (index===0) {
    p.moveTo(-.31,.31).lineTo(-.061,.496).lineTo(.116,.496).lineTo(.116,-.309)
      .lineTo(.309,-.309).lineTo(.309,-.496).lineTo(-.302,-.496)
      .lineTo(-.302,-.309).lineTo(-.097,-.309).lineTo(-.097,.236).lineTo(-.228,.138);
  } else if (index===1) {
    p.moveTo(-.342,.282).bezierCurveTo(-.236,.633,.347,.579,.347,.216)
      .bezierCurveTo(.347,-.012,.114,-.145,-.052,-.291).lineTo(.35,-.291)
      .lineTo(.35,-.496).lineTo(-.347,-.496).lineTo(-.347,-.322)
      .bezierCurveTo(-.238,-.13,.112,.083,.112,.203)
      .bezierCurveTo(.112,.357,-.079,.356,-.158,.193);
  } else {
    p.moveTo(-.336,.315).bezierCurveTo(-.186,.629,.324,.555,.324,.241)
      .quadraticCurveTo(.324,.078,.197,.022).quadraticCurveTo(.354,-.04,.354,-.217)
      .bezierCurveTo(.354,-.56,-.182,-.629,-.362,-.326).lineTo(-.191,-.201)
      .bezierCurveTo(-.111,-.372,.116,-.35,.116,-.204).quadraticCurveTo(.116,-.083,-.111,-.092)
      .lineTo(-.111,.09).quadraticCurveTo(.099,.085,.099,.215)
      .bezierCurveTo(.099,.347,-.1,.357,-.169,.2);
  }
  p.closePath();
  return relief(p,.011,.043).rotateX(-Math.PI/2);
}

function badge({x,z,r,h}:Pad, index:number) {
  const g = new T.Group();
  part(g,numeral(index),0xffffff,.002);
  const ring = new T.TorusGeometry(.865,.055,6,40).rotateX(Math.PI/2);
  part(g,ring,0xffffff,-.02);
  // A single material drives both the raised glyph and its illuminated rim.
  const geometry = (batch(g,false).children[0] as T.Mesh).geometry;
  const badge = new T.Mesh(geometry,new T.MeshStandardMaterial({roughness:.48}));
  badge.position.set(x,DECK+h,z);
  badge.scale.setScalar(r);
  badge.onBeforeRender = (_gpu,_scene,camera)=>{
    const view = camera.matrixWorld.elements;
    badge.rotation.y = Math.atan2(-view[2],view[0]);
    badge.updateMatrixWorld();
  };
  return badge;
}

function pointer() {
  const g = new T.Group();
  const chevron = new T.Shape();
  chevron.moveTo(-.277,.151).lineTo(0,-.021).lineTo(.277,.151)
    .lineTo(.277,-.039).lineTo(0,-.221).lineTo(-.277,-.039).closePath();
  part(g,relief(chevron,.041,.05),0x153234,0);
  part(g,relief(chevron,.012,.035),mint,0).position.z = .088;
  part(g,new T.OctahedronGeometry(.123),0xffda6f,.214);
  const mesh = batch(g,false).children[0] as T.Mesh;
  mesh.material = new T.MeshBasicMaterial({vertexColors:true});
  // Billboard above the far edge so the cue never covers the number on top.
  mesh.onBeforeRender = (_gpu,_scene,camera)=>{
    mesh.quaternion.copy(camera.quaternion);
    mesh.updateMatrixWorld();
  };
  mesh.geometry.translate(0,.65,0);
  return mesh;
}

// All four-point stars share one dynamic mesh. No per-frame allocations or textures.
function stars() {
  const count = 16, indices:number[] = [], colors:number[] = [];
  const positions = new T.BufferAttribute(new Float32Array(count*9*3),3).setUsage(T.DynamicDrawUsage);
  for (let i=0;i<count;i++) {
    const start = i*9;
    const color = new T.Color([gold,0xffface,mint][i%3]);
    for (let k=0;k<9;k++) {
      colors.push(color.r,color.g,color.b);
      if(k<8) indices.push(start,start+1+k,start+1+(k+1)%8);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position",positions);
  geo.setAttribute("color",new T.Float32BufferAttribute(colors,3));
  geo.setIndex(indices);
  const mesh = new T.Mesh(geo,new T.MeshBasicMaterial({vertexColors:true}));
  mesh.onBeforeRender = (_gpu,_scene,camera)=>{
    mesh.quaternion.copy(camera.quaternion);
    mesh.updateMatrixWorld();
  };
  mesh.frustumCulled = false;
  mesh.visible = false;
  function draw(progress:number) {
    mesh.visible = progress>=0 && progress<1;
    if (!mesh.visible) return;
    for(let i=0;i<count;i++) {
      const a = tau*i/count, d = .23+(.93+.12*(i%3))*progress;
      const x = d*Math.cos(a), y = d*Math.sin(a)*.69+progress*(1.92-1.5*progress);
      const size = (.061+.017*(i%4))*Math.sin(Math.PI*progress);
      positions.setXYZ(i*9,x,y,0);
      for(let j=0;j<8;j++) {
        const r = j%2 ? size*.31 : size;
        const turn = j*tau/8+progress*2.2;
        positions.setXYZ(i*9+j+1,x+r*Math.cos(turn),y+r*Math.sin(turn),0);
      }
    }
    positions.needsUpdate = true;
  }
  return {mesh,draw};
}

export class Course {
  readonly root = new T.Group();
  private readonly badges = PADS.map(badge);
  private readonly arrow = pointer();
  private readonly burst = stars();
  private previous = -1;
  private started = -Infinity;

  constructor() {
    const wood = new T.Group();
    for (const pad of PADS) barrel(wood,pad);
    this.root.add(batch(wood),...this.badges,this.arrow,this.burst.mesh);
    this.update(0,0,true);
  }

  update(now:number,next:number,reduced:boolean):void {
    const pad = PADS[next];
    if (next!==this.previous) {
      this.started = !reduced && next>0 ? now : -Infinity;
      this.previous = next;
      if(next>0) this.burst.mesh.position.copy(this.badges[next-1].position).y += .21;
      this.arrow.visible = !!pad;
      for (let i=0;i<this.badges.length;i++) {
        const mat = this.badges[i].material;
        const color = i===next ? mint : i<next ? gold : 0xe1bd82;
        mat.color.setHex(color);
        mat.emissive.setHex(color);
        mat.emissiveIntensity = i<next ? .79 : .08;
      }
    }
    if (pad) {
      const pulse = reduced ? 0 : Math.sin(now*.0057);
      this.arrow.position.set(pad.x,DECK+pad.h+.193+.088*pulse,pad.z);
      this.badges[next].material.emissiveIntensity = .97+.33*pulse;
    }
    this.burst.draw(reduced ? 1 : (now-this.started)/(pad ? 645 : 1050));
  }
}
