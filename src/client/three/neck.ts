import * as T from "three";
import type { HouseAvatar } from "../../shared/tavern";

const { smoothstep } = T.MathUtils;
const up = new T.Vector3(0,1,0);

/** Sample in the chest frame. The displacement and player gaze are inputs,
 * never state to integrate: only the middle of the neck can trail a turn. */
export class NeckPath {
  readonly center = new T.Vector3();
  readonly frame = new T.Quaternion();
  private readonly span = new T.Vector3();
  private readonly tangent = new T.Vector3();
  private readonly trailing = new T.Vector3();
  private readonly sway = new T.Vector3();
  private readonly twist = new T.Quaternion();
  private lift = 0;
  private ease = 0;
  private yaw = 0;
  private started = false;

  constructor(private readonly unit = 1, private readonly rise = 0) {}

  set(span:T.Vector3, turn:T.Quaternion, dt:number) {
    this.span.copy(span);
    const lateral = Math.hypot(span.x,span.z);
    const bend = smoothstep(lateral/this.unit,0,1.85);
    this.lift = Math.min(2.8*this.unit, lateral*.98)*bend;
    this.ease = .56*bend;
    this.yaw = 2*Math.atan2(turn.y,turn.w);
    if (!this.started) this.trailing.copy(span);
    this.started = true;
    this.trailing.lerp(span,1-Math.exp(-dt*10));
    this.sway.subVectors(this.trailing,span);
    // Discard longitudinal lag so an abrupt reset cannot overshoot the chin.
    if (span.lengthSq()>1e-8) this.sway.addScaledVector(span,-this.sway.dot(span)/span.lengthSq());
    this.sway.multiplyScalar(.52).clampLength(0,.18*this.unit);
    this.sway.x -= .095*this.unit*Math.sin(this.yaw);
    this.sway.multiplyScalar(bend);
    this.span.y -= this.rise;
  }

  sample(v:number) {
    // House outfits include a short standing collar. Clear it vertically
    // before leaning, even when the player reaches the entire table width.
    const u = this.rise ? v*(1-(1-v)**3) : v;
    // Smooth S from the shoulders, with a shallower turn up under the jaw.
    const w = u*(1-u), arch = 1-1.58*u;
    this.center.copy(this.span).multiplyScalar(u+this.ease*w*(2*u-1)).addScaledVector(this.sway,4*w);
    this.center.y += this.lift*w*arch;
    const t = this.tangent.copy(this.span).multiplyScalar(1+this.ease*(6*w-1))
      .addScaledVector(this.sway,4-8*u);
    t.y += this.lift*((1-2*u)*arch-1.58*w);
    if (this.rise) {
      this.center.y += this.rise*(1-(1-v)**10);
      t.multiplyScalar(1-(1-v)**3 + 3*v*(1-v)**2);
      t.y += 10*this.rise*(1-v)**9;
    }
    // Avoid the ambiguous 180-degree flip when looking straight down.
    const h = Math.hypot(t.x,t.z);
    if (h>1e-7) {
      const angle = Math.atan2(h, t.y) * smoothstep(h/this.unit,0,.12);
      const s = Math.sin(angle*.5)/h;
      this.frame.set(t.z*s,0,-t.x*s,Math.cos(angle*.5));
    } else this.frame.identity();
    this.frame.multiply(this.twist.setFromAxisAngle(up,this.yaw*u*u*(3-2*u)));
  }
}

const sides = 20, rings = 32;
const profiles: Partial<Record<HouseAvatar, [number,number,number]>> = {
  // base radius, nape colour, throat colour
  moss:[.206,0x282633,0x413843], penguin:[.255,0x364d73,0xffebc9],
  snowcat:[.212,0xe4d5c4,0xfff2e5], ice:[.168,0xffdbbf,0xffead3],
  rose:[.137,0xf4b89a,0xffd9bf], bun:[.134,0xffc79f,0xffe0c2],
  blush:[.146,0xf3b9a5,0xffddc7],
};

/** The house costumes have no exposed collar loop. Sweep an oval from inside
 * the coat to a socket inside the head, independent of the visible skeleton. */
export class CostumeNeck extends T.Mesh<T.CylinderGeometry,T.MeshStandardMaterial> {
  private readonly path:NeckPath;
  private readonly start = new T.Vector3(0,1.255,0);
  private readonly span = new T.Vector3();
  private readonly normal = new T.Vector3();
  private readonly radius:number;
  private readonly rim = Array.from({length:sides+1},(_,i)=>{
    const a = i*2*Math.PI/sides;
    return new T.Vector3(Math.sin(a),0,Math.cos(a));
  });

  constructor(id: HouseAvatar) {
    super(new T.CylinderGeometry(1,1,1,sides,rings,true),
      new T.MeshStandardMaterial({vertexColors:true,roughness:.83}));
    this.name = "CollarToChin";
    this.castShadow = this.receiveShadow = true;
    this.frustumCulled = false;
    const [radius,back,front] = profiles[id] ?? [.156,0xf2b38c,0xffd5b2];
    this.radius = radius;
    if (id==="penguin") this.start.y = 1.04;
    this.path = new NeckPath(1,id==="bun" ? .54 : id==="rose" ? .48 : .38);
    const a = new T.Color(back), b = new T.Color(front);
    const colors:number[] = [];
    for (let row=0;row<=rings;row++) {
      const shade = .75+.25*smoothstep(Math.min(row,rings-row),0,7);
      for (const v of this.rim) {
        const bright = id==="penguin" ? smoothstep(v.z,.34,.58) : smoothstep(v.z,-.62,1);
        colors.push(...a.clone().lerp(b,bright).multiplyScalar(shade).toArray());
      }
    }
    this.geometry.setAttribute("color",new T.Float32BufferAttribute(colors,3));
    for (const key of ["position","normal"]) {
      const attr = this.geometry.getAttribute(key);
      if (attr instanceof T.BufferAttribute) attr.setUsage(T.DynamicDrawUsage);
    }
  }

  follow(chest:T.Group, head:T.Group, reach:number, dt:number) {
    this.position.copy(chest.position);
    this.quaternion.copy(chest.quaternion);
    this.span.set(0,-.226,-.076).applyQuaternion(head.quaternion).add(head.position).sub(this.start);
    this.path.set(this.span,head.quaternion,dt);
    const pos = this.geometry.getAttribute("position"), normals = this.geometry.getAttribute("normal");
    const taper = .15+.19*smoothstep(reach,0,3);
    let i=0;
    for (let row=0;row<=rings;row++) {
      const u = 1-row/rings;
      this.path.sample(u);
      const center = this.path.center.add(this.start);
      const r = this.radius*(1.2-.12*u-taper*Math.sin(Math.PI*u));
      for (const v of this.rim) {
        const n = this.normal.copy(v);
        n.z *= .92;
        n.applyQuaternion(this.path.frame);
        pos.setXYZ(i,center.x+n.x*r,center.y+n.y*r,center.z+n.z*r);
        n.copy(v);
        n.z /= .92;
        n.normalize().applyQuaternion(this.path.frame);
        normals.setXYZ(i++,n.x,n.y,n.z);
      }
    }
    pos.needsUpdate = normals.needsUpdate = true;
  }
}
