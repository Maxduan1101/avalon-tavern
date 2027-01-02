import * as T from "three";
import { WALK_SPEED } from "../../shared/parkour";
import type { Animal } from "../../shared/tavern";

// The six imports have an upper-body rig but bake the legs into the root.
// Joint centres in each mesh's bind coordinates, mirrored about x=0.
type Point = [number,number,number];
interface Fit {
  hip: Point;
  knee: Point;
  ankle: Point;
  scale: number;
  fold: number; // Weight the forward axis more for bent, seated thighs.
  toe: number;
  spread: number;
}
const fits: Record<Animal, Fit> = {
  pig:    { hip:[.16,-.41,-.094], knee:[.18,-.63,-.03],  ankle:[.15,-.84,-.14], scale:1.68, fold:0, toe:0, spread:.37 },
  fox:    { hip:[.10,-.26,-.06],  knee:[.14,-.29,.246],  ankle:[.18,-.53,.31], scale:1.68, fold:1.12, toe:.46, spread:.11 },
  dog:    { hip:[.11,-.27,-.065], knee:[.18,-.36,.31],   ankle:[.214,-.68,.38], scale:1.54, fold:.7, toe:.45, spread:.18 },
  goat:   { hip:[.17,-.45,-.12],  knee:[.23,-.73,.016],  ankle:[.18,-1.06,-.15],scale:1.46, fold:0, toe:.16, spread:.36 },
  rabbit: { hip:[.09,-.36,-.125], knee:[.09,-.79,-.12],  ankle:[.09,-1.22,-.16],scale:1.35, fold:0, toe:0, spread:.08 },
  shark:  { hip:[.24,-.47,-.21],  knee:[.29,-.63,.062],  ankle:[.31,-.93,.12], scale:1.51, fold:.36, toe:.13, spread:.49 },
};
const { smoothstep, clamp, lerp } = T.MathUtils;
const stepReach = .46;
const xAxis = new T.Vector3(1,0,0);
const down = new T.Vector3(0,-1,0);
const identity = new T.Quaternion();

// Run once per library asset before cloning. Keep the existing geometry and
// four-weight layout, including the head, neck, arms and their original skin.
export function bindLegs(scene: T.Group, slot: Animal) {
  const root = scene.getObjectByName("Root");
  if (!(root instanceof T.Bone) || root.getObjectByName("ThighL")) return;
  const { hip,knee,ankle,fold } = fits[slot];
  const bones: T.Bone[] = [];
  for (const side of [1,-1]) {
    for (const [i,p] of [hip,knee,ankle].entries()) {
      const b = new T.Bone();
      b.name = ["Thigh","Shin","Foot"][i]+(side>0 ? "L" : "R");
      b.position.set(side*p[0],p[1],p[2]);
      root.add(b);
      bones.push(b);
    }
  }
  const kneeAt = hip[1]-knee[1] + fold*(knee[2]-hip[2]);
  const extra = bones.map(b=>new T.Matrix4().makeTranslation(-b.position.x,-b.position.y,-b.position.z));
  const skins = new Set<T.Skeleton>();
  scene.traverse(mesh=>{
    if (!(mesh instanceof T.SkinnedMesh)) return;
    const skin = mesh.skeleton;
    const start = skin.bones.length;
    if (skin.bones[0] !== root) return;
    skins.add(skin);
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i=0;i<position.count;i++) {
      const y=position.getY(i);
      if (y>hip[1]+(slot==="fox" ? .21 : .14)) continue;
      const x=position.getX(i), z=position.getZ(i);
      const depth = hip[1]-y + fold*(z-hip[2]);
      const leg = smoothstep(depth,-.05,.15);
      if (leg===0) continue;
      const shin = smoothstep(depth,kneeAt-.085,kneeAt+.085);
      const foot = smoothstep(ankle[1]-y,-.1,0);
      const side = x>0 ? 0 : 3;
      const joint = start+side;
      const other = start+3-side;
      // Measure each shoe separately, including the asymmetric sandals.
      if (y<ankle[1]) {
        const data=bones[side+2].userData;
        data.sole = Math.max(data.sole ?? 0,ankle[1]-y);
      }
      // Keep the centre of the skirt and apron continuous as the feet pass.
      const share = .5+.5*smoothstep(Math.abs(x),0,slot==="rabbit" ? .14 : .04);
      if (leg<1) {
        skinIndex.setXYZW(i,0,joint,other,0);
        skinWeight.setXYZW(i,1-leg,leg*share,leg*(1-share),0);
      } else {
        const j = foot ? 1 : 0, k = foot || shin;
        skinIndex.setXYZW(i,joint+j,joint+j+1,other+j,other+j+1);
        skinWeight.setXYZW(i,(1-k)*share,k*share,(1-k)*(1-share),k*(1-share));
      }
    }
  });
  for (const skin of skins) {
    skin.bones.push(...bones);
    skin.boneInverses = [...skin.boneInverses,...extra];
    skin.init();
  }
}

// Solve knee bend towards the front while the planted foot stays on the floor.
// Bones are siblings so the ankle can stay level regardless of the knee angle.
class Leg {
  private readonly upper: T.Quaternion;
  private readonly lower: T.Quaternion;
  private readonly ankle: T.Vector3;
  private readonly knee: T.Vector3;
  private readonly a: number;
  private readonly b: number;
  private readonly toe: T.Quaternion;
  readonly length: number;
  readonly sole: number;
  constructor(private thigh: T.Bone, private shin: T.Bone, private foot: T.Bone, toe: number) {
    this.sole = foot.userData.sole;
    this.ankle = foot.position.clone();
    this.knee = shin.position.clone();
    const upper = this.knee.clone().sub(thigh.position);
    const lower = this.ankle.clone().sub(this.knee);
    this.a = upper.length();
    this.b = lower.length();
    this.length = this.a + this.b;
    this.upper = new T.Quaternion().setFromUnitVectors(upper.normalize(),down);
    this.lower = new T.Quaternion().setFromUnitVectors(lower.normalize(),down);
    this.toe = new T.Quaternion().setFromAxisAngle(T.Object3D.DEFAULT_UP,toe);
  }

  step(stand:number, height:number, ahead:number) {
    const drop = height-this.sole;
    const hip = this.thigh.position;
    const distance = Math.hypot(drop,ahead);
    const dir = Math.atan2(ahead,drop);
    const angle = dir+Math.acos(clamp((distance*distance+this.a*this.a-this.b*this.b)/(2*distance*this.a),-1,1));
    const dy = this.a*Math.cos(angle), dz = this.a*Math.sin(angle);
    this.shin.position.set(hip.x,hip.y-dy,hip.z+dz).lerp(this.knee,1-stand);
    this.foot.position.set(hip.x,hip.y-drop,hip.z+ahead).lerp(this.ankle,1-stand);
    this.thigh.quaternion.setFromAxisAngle(xAxis,-angle).multiply(this.upper).slerp(identity,1-stand);
    this.shin.quaternion.setFromAxisAngle(xAxis,Math.atan2(dz-ahead,drop-dy)).multiply(this.lower).slerp(identity,1-stand);
    this.foot.quaternion.copy(identity).slerp(this.toe,stand);
  }
}

export class AnimalStride {
  private readonly left: Leg;
  private readonly right: Leg;
  private readonly fit: Fit;
  get spread() { return this.fit.spread; }
  readonly cadence: number;
  private standing?: number;
  private readonly seatY: number;
  private readonly seatScale: number;
  constructor(slot:Animal,b:Record<string,T.Bone>,private readonly model:T.Object3D) {
    this.seatY = model.position.y;
    this.seatScale = model.scale.y;
    this.fit = fits[slot];
    this.left = new Leg(b.ThighL,b.ShinL,b.FootL,-this.fit.toe);
    this.right = new Leg(b.ThighR,b.ShinR,b.FootR,this.fit.toe);
    // One planted step covers twice the forward reach in half a cycle.
    const step = 2*stepReach*this.left.length*this.fit.scale;
    this.cadence = Math.min(18,Math.PI*WALK_SPEED/step);
  }

  update(dt:number,seated:boolean,phase:number,speed:number,jump:number) {
    if (seated && this.standing===0) return 0;
    const target = seated ? 0 : 1;
    this.standing = T.MathUtils.damp(this.standing ?? target,target,16,dt);
    if (Math.abs(this.standing-target)<.001) this.standing=target;
    const stand=this.standing, f=this.fit;
    const reach=this.left.length, stride=Math.sin(phase)*speed;
    const swing=Math.cos(phase);
    // Leaving the chair relocates the root immediately. Plant the feet on
    // that first frame and bend the knees while the upper body rises.
    const plant=seated ? stand : 1;
    const height=reach*(.996-.13*stride*stride-.23*(1-stand))+Math.min(this.left.sole,this.right.sole);
    const lead=stepReach*reach*stride, lift=.18*reach*speed*swing*swing;
    this.left.step(plant,height-(swing>0?lift:0)-.21*reach*jump,lead+.20*reach*jump);
    this.right.step(plant,height-(swing<0?lift:0)-.09*reach*jump,-lead-.12*reach*jump);
    this.model.scale.setScalar(lerp(this.seatScale,f.scale,plant));
    this.model.position.z=-stand*f.hip[2]*f.scale;
    this.model.position.y=lerp(this.seatY,this.model.scale.y*(height-f.hip[1]),plant);
    return stand;
  }
}
