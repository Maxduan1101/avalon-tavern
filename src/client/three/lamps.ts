import * as T from "three";
import { TABLE, seatSpot } from "../../shared/floorPlan";
import type { PrivatePlayerState, PublicRoomState } from "../../shared/game";

type Choice = "vote-yes" | "vote-no";
type Lamp = "dark" | "sealed" | "yes" | "no";
type Lens = Lamp | Choice;

export function hasVoteLamps(state: PublicRoomState) {
  if (state.recovery) return false;
  if (state.phase === "vote") return true;
  const vote = state.history.at(-1);
  return (state.phase === "mission" || state.phase === "proposalResult")
    && vote?.type === "vote" && !vote.forced && vote.quest === state.questIndex + 1;
}

/** Only a complete public roll call can light the individual yes/no lenses. */
export function lampSignals(state: PublicRoomState): Lamp[] {
  if (!hasVoteLamps(state)) return [];
  if (state.phase === "vote") return state.players.map(p => state.voteSubmitted.includes(p.id) ? "sealed" : "dark");
  const details = state.history.at(-1)?.voteDetails;
  const secret = state.house?.includes("secretBallot") || state.tableRules?.house?.includes("secretBallot");
  const votes = new Map(secret ? [] : details?.map(v => [v.playerId, v.approved]));
  if (!state.players.every(p => votes.has(p.id))) return state.players.map(() => "sealed");
  return state.players.map(p => votes.get(p.id) ? "yes" : "no");
}

const paints = {
  dark:   ["#425059", "#182634", "#08121b", "#887c63"],
  sealed: ["#ffeec3", "#cb9560", "#704027", "#ffbc6d"],
  yes:    ["#77ffdb", "#0bb881", "#054e43", "#35ffb2"],
  no:     ["#ffac87", "#ea4346", "#771128", "#ff4740"],
} as const;
const colorKey = (lens: Lens) => lens === "vote-yes" ? "yes" : lens === "vote-no" ? "no" : lens;
const TAU = Math.PI * 2;
const count = 12; // ten chairs and this player's two keys
const radius = .253, keyRadius = .271, offset = .325;
const keyRing = 2.81, height = .51, slope = .24;

function glass(lens: Lens | "halo"): T.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = lens === "halo" ? 64 : 256;
  const ctx = c.getContext("2d")!;
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  ctx.translate(c.width / 2, c.width / 2);
  if (lens === "halo") {
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 32);
    g.addColorStop(0, "#fff"); g.addColorStop(.38, "#ffffff85"); g.addColorStop(1, "#ffffff00");
    ctx.fillStyle = g; ctx.fillRect(-32,-32,64,64);
    return map;
  }
  const key = colorKey(lens), button = key !== lens;
  const [light, body, shade] = paints[key];
  const g = ctx.createRadialGradient(0,-45,3,0,0,130);
  g.addColorStop(0, light); g.addColorStop(.76, body); g.addColorStop(1, shade);
  ctx.fillStyle = g; ctx.fillRect(-128,-128,256,256);
  ctx.strokeStyle = "#fff7cc80"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0,0,117,0,TAU); ctx.stroke();
  for (let i=0; i<48; i++) {
    ctx.rotate(TAU / 48);
    ctx.fillStyle = i % 4 ? "#ffffed6a" : "#ffffedd7";
    ctx.fillRect(-1.5,103,3,i % 4 ? 5 : 10);
  }
  ctx.fillStyle = "#fffadf40";
  ctx.beginPath(); ctx.arc(0,0,111,Math.PI*1.09, Math.PI*1.84);
  ctx.quadraticCurveTo(-12,-106,-107,-31); ctx.fill();
  ctx.fillStyle = key === "dark" ? "#989285" : "#fffde5";
  ctx.shadowColor = shade; ctx.shadowBlur = 7; ctx.shadowOffsetY = 4;
  if (button) {
    ctx.font = 'bold 59px "Songti SC","Noto Serif SC",serif';
    ctx.textAlign = "center";
    ctx.fillText(lens === "vote-yes" ? "赞成" : "反对", 0, 67);
    ctx.translate(0,-42); ctx.scale(.62,.62);
  }
  if (key === "yes" || key === "no") {
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineCap = ctx.lineJoin = "round"; ctx.lineWidth = 26;
    ctx.stroke(new Path2D(key === "yes" ? "M -61 0 L -19 42 L 60 -51" : "M -46 -46 L 46 46 M -46 46 L 46 -46"));
  } else {
    ctx.fill(new Path2D("M0 -67 Q9 -10 52 0 Q9 10 0 67 Q-9 10 -52 0 Q-9 -10 0 -67"));
  }
  return map;
}

// A machined brass socket, with a dark isolation groove and a sloping glass face.
function socket() {
  const profile = [[.98,0],[1,.065],[.99,.14],[.91,.21],[.88,.22],[.87,.30],
    [.92,.36],[.92,.44],[.86,height],[.80,height],[.76,.45]];
  const geo = new T.LatheGeometry(profile.map(([x,y]) => new T.Vector2(x,y)), 48);
  const pos = geo.attributes.position;
  const colors = new T.BufferAttribute(new Float32Array(pos.count * 3),3);
  for (let i=0; i<pos.count; i++) {
    const y = pos.getY(i), rim = i % profile.length;
    pos.setY(i,y*(1-pos.getZ(i)*slope/height));
    const gold = rim < 2 || rim === 8 ? .96 : rim > 3 && rim < 7 ? .071 : .43;
    colors.setXYZ(i, gold, gold*.57, gold*.22);
  }
  geo.setAttribute("color",colors);
  geo.computeVertexNormals();
  // Rejoin the first and last meridians after shaping the top.
  const normal = geo.attributes.normal;
  for (let i=0; i<profile.length; i++) {
    const j = normal.count-profile.length+i;
    const n = new T.Vector3().fromBufferAttribute(normal,i)
      .add(new T.Vector3().fromBufferAttribute(normal,j)).normalize();
    normal.setXYZ(i,n.x,n.y,n.z);
    normal.setXYZ(j,n.x,n.y,n.z);
  }
  return geo;
}

function rack(geo: T.BufferGeometry, material: T.Material) {
  const mesh = new T.InstancedMesh(geo,material,count);
  mesh.count = 0;
  mesh.frustumCulled = false;
  return mesh;
}

export class VoteLamps {
  readonly root = new T.Group();
  private readonly mounts = rack(socket(),new T.MeshStandardMaterial({ vertexColors:true, metalness:.57, roughness:.28 }));
  private readonly lenses = new Map<Lens,T.InstancedMesh>();
  private readonly surface = new T.CircleGeometry(.8,48).rotateX(-Math.PI/2);
  private readonly glow: T.InstancedMesh<T.BufferGeometry,T.MeshBasicMaterial>;
  private readonly keys = new T.Group();
  private readonly reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  constructor(private readonly artwork: typeof glass = glass) {
    this.root.visible = false;
    this.root.position.y = TABLE.top;
    const p = this.surface.attributes.position;
    for (let i=0; i<p.count; i++) p.setY(i,height - p.getZ(i)*slope);
    this.glow = new T.InstancedMesh(new T.PlaneGeometry(5,5).rotateX(-Math.PI/2).translate(0,.014,0),
      new T.MeshBasicMaterial({transparent:true,depthWrite:false,toneMapped:false,blending:T.AdditiveBlending}),count);
    this.glow.frustumCulled = false;
    this.glow.count = 0;
    this.root.add(this.mounts,this.glow,this.keys);
  }

  sync(state: PublicRoomState | undefined, priv: PrivatePlayerState | null | undefined, me: string) {
    this.root.visible = this.keys.visible = false;
    this.mounts.count = this.glow.count = 0;
    for (const mesh of this.lenses.values()) mesh.count = 0;
    if (!state) return;
    const signals = lampSignals(state);
    if (!signals.length) return;
    this.root.visible = true;
    this.glow.material.map ??= this.artwork("halo");
    const mine = state.players.findIndex(p => p.id === me);
    const yaw = Math.PI - seatSpot(Math.max(0,mine),signals.length).angle;
    const matrix = new T.Matrix4();
    const place = (which: Lens, x: number, z: number, size: number) => {
      let lens = this.lenses.get(which);
      if (!lens) {
        lens = rack(this.surface,new T.MeshBasicMaterial({map:this.artwork(which),toneMapped:false}));
        this.lenses.set(which,lens);
        this.root.add(lens);
      }
      matrix.makeRotationY(yaw).scale(new T.Vector3(size,size,size)).setPosition(x,0,z);
      this.mounts.setMatrixAt(this.mounts.count++,matrix);
      lens.setMatrixAt(lens.count++,matrix);
      if (which === "dark") return;
      this.glow.setMatrixAt(this.glow.count,matrix);
      this.glow.setColorAt(this.glow.count++,new T.Color(paints[colorKey(which)][3]));
    };
    signals.forEach((signal,i) => {
      const {x,z} = seatSpot(i,signals.length,2.08);
      place(signal,x,z,radius);
    });
    if (state.phase === "vote" && mine >= 0 && priv?.playerId === me && priv.canVote
      && signals[mine] === "dark" && (me !== state.leaderId || state.tableRules?.leaderYes === false)) {
      const {x,z} = seatSpot(mine,signals.length,keyRing);
      this.keys.visible = true;
      this.keys.position.set(x,0,z);
      this.keys.rotation.y = yaw;
      for (const dir of [-1,1]) {
        place(dir < 0 ? "vote-yes" : "vote-no", x+dir*offset*Math.cos(yaw), z-dir*offset*Math.sin(yaw),keyRadius);
      }
    }
    for (const mesh of [this.mounts,this.glow,...this.lenses.values()]) mesh.instanceMatrix.needsUpdate = true;
    if (this.glow.instanceColor) this.glow.instanceColor.needsUpdate = true;
  }

  tick(now: number) {
    // Looking under the identity card temporarily hides every table control.
    this.root.visible = this.mounts.count > 0;
    if (!this.root.visible) return;
    this.glow.material.opacity = .79 + (this.reduced ? 0 : .12*Math.sin(now*.0037));
  }

  pick(ray: T.Raycaster): Choice | undefined {
    if (!this.root.visible || !this.keys.visible) return;
    this.keys.updateWorldMatrix(true,false);
    const { origin, direction } = ray.ray.clone().applyMatrix4(this.keys.matrixWorld.clone().invert());
    const dy = direction.y + direction.z*slope;
    if (dy >= 0) return;
    const distance = (keyRadius*height - origin.y - origin.z*slope)/dy;
    if (distance < ray.near || distance > ray.far) return;
    const x = origin.x + direction.x*distance, z = origin.z + direction.z*distance;
    if (Math.hypot(Math.abs(x)-offset,z) < keyRadius+.042) return x < 0 ? "vote-yes" : "vote-no";
  }
}
