import * as T from "three";
import { settle } from "../../shared/floorPlan";
import { batch } from "./batch";
import { loft, oval, part } from "./snowHeads";
import { Tabby } from "./tabby";

const { sin, cos, PI, abs } = Math;
const { damp, lerp } = T.MathUtils;
const sage = 0x9dbc78, green=0x587946, brass=0xe7a038;
const tieX=-.115, tieY=-.183;

// This loop always hangs from the curled fingers, even as the wrist turns.
export function handLoop() {
  const grip = new T.Group();
  loft(grip,sage,[[tieX,tieY,0,.014],[-.12,-.08,0,.014],[-.069,-.013,.002,.015],
    [0,.011,0,.015],[.052,-.029,-.018,.014],[.064,-.143,-.033,.014],
    [.025,-.16,-.041,.014],[.021,-.064,-.051,.014],[0,0,-.039,.014],
    [-.039,-.087,-.025,.014],[tieX,-.141,-.014,.014]],8);
  part(grip,brass,new T.TorusGeometry(.019,.005,6,12),tieX,tieY+.04,0);
  oval(grip,green,tieX,tieY,.001,.021,.033,.014);
  for (let i=0;i<5;i++) {
    const a=2*PI*i/5;
    oval(grip,0xfff6e5,tieX-.026*sin(a),tieY+.026*cos(a),.021,.019,.023,.01,a);
  }
  oval(grip,brass,tieX,tieY,.031,.016,.016,.011);
  return batch(grip);
}

const rings=20, sides=8;
const cordMaterial=new T.MeshStandardMaterial({vertexColors:true,roughness:.82,side:T.DoubleSide});
function makeCord() {
  // Reuse a single mesh. The two anchors move independently every frame.
  const geo=new T.BufferGeometry(), index:number[]=[];
  const data=new T.BufferAttribute(new Float32Array((rings+1)*sides*3),3);
  geo.setAttribute("position",data.setUsage(T.DynamicDrawUsage));
  const colors=new Float32Array(data.count*3);
  const weave = new T.Color(sage), edge = new T.Color(green);
  for(let i=0;i<=rings;i++) for(let j=0;j<sides;j++) {
    (j%(sides/2)===0 ? edge : weave).toArray(colors,3*(i*sides+j));
    if(i===rings) continue;
    const a=i*sides+j, b=i*sides+(j+1)%sides;
    index.push(a,b,a+sides,b,b+sides,a+sides);
  }
  geo.setAttribute("color",new T.BufferAttribute(colors,3));
  geo.setIndex(index);
  const mesh=new T.Mesh(geo,cordMaterial);
  mesh.name="leash";
  mesh.frustumCulled=false;
  return mesh;
}

const point=new T.Vector3(), along=new T.Vector3(), across=new T.Vector3(), normal=new T.Vector3();
const front=new T.Vector3(0,0,1), up=new T.Vector3(0,1,0);
const alternateBearings=[-2.46,-.68,PI,0,PI/2];

export class CatWalk {
  private readonly cat: Tabby;
  private readonly buckle: T.Object3D;
  private readonly loop: T.Group;
  private readonly cord=makeCord();
  private readonly start=new T.Vector3();
  private readonly end=new T.Vector3();
  private readonly at=new T.Vector3();
  private moving=0;
  private heading=0;
  private following=false;

  constructor(private owner:T.Group, cat:T.Group, handle:T.Group, private inRoom:boolean) {
    this.cat=new Tabby(cat);
    this.buckle=this.cat.root.getObjectByName("leash-clip")!;
    this.loop=handle.clone();
    owner.add(this.cat.root,this.loop,this.cord);
  }

  animate(hand:T.Group,t:number,dt:number,idx:number,run:number,seated:boolean) {
    const pet=this.cat.root, yaw=this.owner.rotation.y;
    const {x,y,z}=this.owner.position;
    const c=cos(yaw), s=sin(yaw);
    this.loop.visible=this.cord.visible=!seated;
    if (seated) {
      // Rest on the floor alongside the chair, leaving both hands free.
      this.following=false;
      pet.position.set(-.618,0,.119);
      pet.rotation.y=.32;
      this.moving=0;
    } else if (!this.inRoom) {
      pet.position.set(-.779,0,.244);
      pet.rotation.y=-.68;
      this.moving=run;
    } else {
      // Follow in room coordinates: turning on the spot must not spin the
      // cat around the player. Keep it on the floor during jumps.
      const side=-.92+.044*sin(t*1.8+idx), ahead=.16-.32*run;
      let goal=settle(x+side*c+ahead*s,z-side*s+ahead*c);
      // If the lead hand is against a wall, try the open space beside the
      // heel first. A corner may require going ahead instead.
      for (const offset of alternateBearings) {
        if (Math.hypot(goal.x-x,goal.z-z)>=.68) break;
        goal=settle(x+.87*sin(yaw+offset),z+.87*cos(yaw+offset));
      }
      const dx=goal.x-this.at.x, dz=goal.z-this.at.z;
      const reset=!this.following || Math.hypot(dx,dz)>2.8;
      const k=reset ? 1 : 1-Math.exp(-dt*10);
      let next=settle(this.at.x+dx*k,this.at.z+dz*k);
      // Keep a turning cat outside the shoes, even during a tight U-turn.
      const gap=Math.hypot(next.x-x,next.z-z);
      if (gap<.6) {
        const sideStep=Math.atan2(next.x-x,next.z-z);
        const around=settle(x+.61*sin(sideStep),z+.61*cos(sideStep));
        next=Math.hypot(around.x-x,around.z-z)>.53 ? around : goal;
      }
      const vx=next.x-this.at.x, vz=next.z-this.at.z;
      const speed=reset ? 0 : Math.hypot(vx,vz)/Math.max(.001,dt);
      this.moving=damp(this.moving,Math.min(1,speed/4.9),14,dt);
      const aim=speed>.25 ? Math.atan2(vx,vz) : yaw-.42;
      this.heading=reset ? aim : this.heading+Math.atan2(sin(aim-this.heading),cos(aim-this.heading))*(1-Math.exp(-dt*11));
      this.at.set(next.x,0,next.z);
      pet.position.set(c*(next.x-x)-s*(next.z-z),-y,s*(next.x-x)+c*(next.z-z));
      pet.rotation.y=this.heading-yaw;
      this.following=true;
    }
    this.cat.animate(t,dt,idx,this.moving);
    if (seated) return;
    this.owner.worldToLocal(hand.localToWorld(this.loop.position.set(0,-.354,.074)));
    this.loop.rotation.z=.051*cos(t*3)+.11*run*sin(t*8);
    this.owner.worldToLocal(this.loop.localToWorld(this.start.set(tieX,tieY,0)));
    this.owner.worldToLocal(this.buckle.getWorldPosition(this.end));
    this.drape(t);
  }

  private drape(t:number) {
    const p=this.cord.geometry.getAttribute("position");
    const slack=1-T.MathUtils.smoothstep(this.start.distanceTo(this.end),.52,1.32);
    const drift=(.048+.019*sin(t*2.9))*slack;
    // Differentiate the sag and sway along the line. The oval cross section
    // follows each bend, even when the cat doubles back across the player's path.
    along.subVectors(this.end,this.start).normalize();
    const ref=abs(along.z)>.87 ? up : front;
    for (let i=0;i<=rings;i++) {
      const u=i/rings, a=u*PI, bend=sin(a), slope=PI*cos(a);
      const x=lerp(this.start.x,this.end.x,u)+drift*(bend-.81*sin(2*a));
      const y=lerp(this.start.y,this.end.y,u)-.072*slack*bend;
      const z=lerp(this.start.z,this.end.z,u)-.088*slack*bend;
      along.subVectors(this.end,this.start);
      along.x+=drift*(slope-1.62*PI*cos(2*a));
      along.y-=.072*slack*slope;
      along.z-=.088*slack*slope;
      along.normalize();
      across.crossVectors(along,ref).normalize();
      normal.crossVectors(along,across);
      for (let j=0;j<sides;j++) {
        const theta=j*2*PI/sides;
        point.set(x,y,z).addScaledVector(across,.013*cos(theta)).addScaledVector(normal,.008*sin(theta));
        p.setXYZ(i*sides+j,point.x,point.y,point.z);
      }
    }
    p.needsUpdate=true;
    this.cord.geometry.computeVertexNormals();
  }

  dispose() { this.cord.geometry.dispose(); }
}
