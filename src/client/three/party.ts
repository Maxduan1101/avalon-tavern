import * as T from "three";
import { TABLE } from "../../shared/floorPlan";
import { getTeamSize, type PublicRoomState } from "../../shared/game";
import { animalArt, visibleOutfit } from "../animals";
import { isAnimal, AVATARS } from "../../shared/tavern";

const tau = Math.PI * 2;
const capacity = 10;
const seatRadius = 2.48, rackRadius = 2.94;
const at = (a: number, r: number, y: number) => new T.Vector3(-r*Math.sin(a), y, r*Math.cos(a));

/** The leader's draft never moves a piece on somebody else's screen. */
export function partyLayout(state: PublicRoomState, me: string, selected: readonly string[], questIndex?: number) {
  const players = state.players, n = players.length;
  const seat = Math.max(0,players.findIndex(p => p.id === me));
  const captain = players.findIndex(p => p.id === state.leaderId);
  const mine = me === state.leaderId;
  const quest = mine ? questIndex ?? state.questIndex : state.questIndex;
  const size = state.tableRules?.sizes[quest] ?? (quest === state.questIndex ? state.teamSize : getTeamSize(n,quest));
  const slots = Array.from({length:size}, (_,i) =>
    at((captain-seat)*tau/n + ((size-1)/2-i)*.167, rackRadius, .001));
  const team = mine ? selected : [];
  const pieces = players.map(({id,avatar,position,connected},i) => {
    const slot = slots[team.indexOf(id)];
    // Leave the centre of the rack unobstructed from the captain's chair.
    const angle = (i-seat)*tau/n;
    const target = slot ? slot.clone().setY(.028) : at(angle-(i===captain ? .132 : 0),seatRadius,0);
    const selectable = mine && (!!slot || team.length < size) && (!!state.tableRules || connected);
    return { id, target, selectable, art: AVATARS.indexOf(visibleOutfit(avatar,position)) };
  });
  return {slots, pieces, yaw: Math.PI-seat*tau/n};
}

// Turned brass pieces and recessed sockets. The lowest dark step is the contact shadow.
const shadow = 0x111319, walnut = 0x3e2021, brass = 0x955a2b, gold = 0xf1ca81, jet = 0x13212d;
function turning(rows: [number,number,number][]) {
  const geometry = new T.LatheGeometry(rows.map(([r,y])=>new T.Vector2(r,y)),32);
  const colors = [];
  for (let i=0;i<geometry.attributes.position.count;i++) {
    colors.push(...new T.Color(rows[i%rows.length][2]).toArray());
  }
  geometry.setAttribute("color",new T.Float32BufferAttribute(colors,3));
  return geometry;
}

function stand() {
  return turning([
    [.19,.004,shadow],[.174,.008,shadow],[.171,.018,brass],[.161,.032,gold],
    [.15,.036,walnut],[.15,.057,walnut],[.16,.065,brass],[.157,.078,gold],
    [.132,.086,brass],[.107,.088,jet],[.076,.113,jet],[.069,.118,gold],[0,.118,walnut],
  ]);
}

function socket() {
  const g = turning([
    [.239,.002,shadow],[.229,.008,shadow],[.219,.026,brass],[.211,.045,gold],
    [.202,.046,brass],[.194,.044,gold],[.19,.019,walnut],[.182,.014,shadow],
    [.153,.014,jet],[.149,.014,brass],[.143,.014,jet],[.125,.014,jet],[.12,.018,gold],[0,.036,brass],
  ]);
  // Four points of an inlaid compass echo the card back.
  const p=g.attributes.position, stride=g.parameters.points.length;
  for (let i=0;i<p.count;i+=stride) {
    const reach=(i/stride)%8===0 ? 1 : (i/stride)%4===0 ? .59 : .31;
    for (const k of [i+11,i+12]) p.setXYZ(k,p.getX(k)*reach,p.getY(k),p.getZ(k)*reach);
  }
  g.computeVertexNormals();
  return g;
}

// Bake a numbered cameo for each occupied chair. Duplicate costumes stay distinguishable.
// A single dynamic atlas and one instanced draw cover the entire party, even for ten players.
function cameos(cells: number[]) {
  const canvas = document.createElement("canvas");
  canvas.width=5*192; canvas.height=2*224;
  const map = new T.CanvasTexture(canvas);
  map.colorSpace=T.SRGBColorSpace;
  const ctx=canvas.getContext("2d")!;
  const heads=new Image();
  const animals=new Map<number,HTMLImageElement>();
  function draw() {
    ctx.clearRect(0,0,canvas.width,canvas.height);
    cells.forEach((cell,i)=>{
      const x=i%5*192, y=Math.floor(i/5)*224;
      const animal=animals.get(cell);
      if (animal) {
        if (animal.complete && animal.naturalWidth) ctx.drawImage(animal,x+5,y+4,182,182);
      } else if (heads.complete && heads.naturalWidth) {
        const w=heads.naturalWidth/3;
        ctx.drawImage(heads,cell%3*w,Math.floor(cell/3)*w,w,w,x+5,y+4,182,182);
      }
      ctx.beginPath(); ctx.arc(x+96,y+180,37,0,tau);
      ctx.fillStyle="#112033"; ctx.fill();
      ctx.strokeStyle="#ffdb86"; ctx.lineWidth=5; ctx.stroke();
      ctx.fillStyle="#fff4d7"; ctx.textAlign="center";
      ctx.font="bold 54px Georgia, serif"; ctx.fillText(String(i+1),x+96,y+198);
    });
    map.needsUpdate=true;
  }
  heads.onload=draw;
  for (const cell of new Set(cells)) {
    const id=AVATARS[cell];
    if (!isAnimal(id)) continue;
    const image=new Image();
    animals.set(cell,image);
    image.onload=draw;
    image.src=animalArt(id);
  }
  map.addEventListener("dispose",()=>{
    heads.onload=null;
    for (const image of animals.values()) image.onload=null;
  });
  heads.src="/assets/tavern/heads9.webp";
  draw();
  return map;
}

function figures() {
  const shape=new T.PlaneGeometry(.405,.472,8,6);
  const p=shape.attributes.position;
  for(let i=0;i<p.count;i++) {
    p.setZ(i,.044-1.55*p.getX(i)**2-.36*p.getY(i)**2);
  }
  shape.rotateX(-.53).translate(0,.264,0);
  const tiles = Array.from({length:capacity},(_,i)=>[i%5,1-Math.floor(i/5)]).flat();
  shape.setAttribute("tile",new T.InstancedBufferAttribute(new Float32Array(tiles),2));
  const material=new T.MeshBasicMaterial({alphaTest:.42,toneMapped:false,side:T.DoubleSide});
  material.onBeforeCompile=shader=>{
    shader.vertexShader="attribute vec2 tile;\n"+shader.vertexShader.replace("#include <uv_vertex>",
      "#include <uv_vertex>\nvMapUv = (vMapUv+tile)/vec2(5.,2.);");
  };
  return new T.InstancedMesh(shape,material,capacity);
}

type Piece = { id: string; selectable:boolean; start:T.Vector3; pos:T.Vector3; target:T.Vector3; progress:number };

export class PartyPieces {
  readonly root = new T.Group();
  private readonly metal = new T.MeshStandardMaterial({vertexColors:true,roughness:.36,metalness:.33});
  private readonly sockets = new T.InstancedMesh(socket(),this.metal,capacity);
  private readonly bases = new T.InstancedMesh(stand(),this.metal,capacity);
  private readonly busts = figures();
  private readonly matrix = new T.Matrix4();
  private art = "";
  private turn = "";
  private pieces: Piece[] = [];
  private last = 0;
  private readonly reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  constructor(private readonly makeMap: (cells:number[])=>T.Texture = cameos) {
    this.root.visible=false;
    this.root.position.y=TABLE.top;
    this.root.add(this.sockets,this.bases,this.busts);
    for(const mesh of [this.sockets,this.bases,this.busts]){
      mesh.frustumCulled=false;
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    }
  }

  sync(state:PublicRoomState|undefined, me:string, selected: readonly string[],questIndex?:number) {
    this.root.visible=state?.phase==="team" && !!state.leaderId && !state.recovery;
    if (!state || !this.root.visible) {
      this.pieces=[];
      this.last=0;
      return;
    }
    const {slots,pieces,yaw}=partyLayout(state,me,selected,questIndex);
    this.root.rotation.y=yaw;
    const cells=pieces.map(piece=>piece.art);
    const art=cells.join(",");
    if (art!==this.art) {
      this.art=art;
      const mat=this.busts.material;
      mat.map?.dispose();
      mat.map=this.makeMap(cells);
      mat.needsUpdate=true;
    }
    this.sockets.count=slots.length;
    slots.forEach((slot,i)=>this.sockets.setMatrixAt(i,this.matrix.identity().setPosition(slot)));
    this.sockets.instanceMatrix.needsUpdate=true;
    this.busts.count=this.bases.count=pieces.length;
    const turn=[me,state.leaderId,state.phaseId].join("/");
    this.pieces=pieces.map(({id,selectable,target},i)=>{
      const old=this.pieces[i];
      if (this.turn!==turn || old?.id!==id) return {id,selectable,start:target,pos:target.clone(),target,progress:1};
      old.selectable=selectable;
      if (!target.equals(old.target)) {
        old.start=old.pos.clone();
        old.target=target;
        old.progress=0;
      }
      return old;
    });
    this.turn=turn;
    this.place();
  }

  private place() {
    this.pieces.forEach(({pos},i)=>{
      const yaw=Math.atan2(-pos.x,TABLE.seat+.2-pos.z);
      this.matrix.makeRotationY(yaw).setPosition(pos);
      this.bases.setMatrixAt(i,this.matrix);
      this.busts.setMatrixAt(i,this.matrix);
    });
    this.bases.instanceMatrix.needsUpdate=this.busts.instanceMatrix.needsUpdate=true;
  }

  tick(now:number) {
    if (!this.root.visible) return;
    let moved=false;
    const dt=Math.max(0,now-this.last);
    this.last=now;
    for (const piece of this.pieces) {
      if (piece.progress>=1) continue;
      const distance=piece.start.distanceTo(piece.target);
      const t=piece.progress=this.reduced ? 1 : Math.min(1,piece.progress+dt/(240+distance*44));
      piece.pos.lerpVectors(piece.start,piece.target,T.MathUtils.smootherstep(t,0,1));
      piece.pos.y+=4*t*(1-t)*Math.min(.72,.17+distance*.13);
      moved=true;
    }
    if(moved)this.place();
  }

  pick(ray:T.Raycaster):string|undefined {
    if (!this.root.visible) return;
    this.root.updateWorldMatrix(true,false);
    const local=ray.ray.clone().applyMatrix4(this.root.matrixWorld.clone().invert());
    const bottom=new T.Vector3(),top=new T.Vector3(),point=new T.Vector3();
    // Forgive near misses on small screens only from above. In the seated
    // view the captain's own figure projects close to a quest seal.
    const radius = local.origin.y > 4 ? .285 : .204;
    let hit:Piece|undefined;
    let best=Infinity;
    for (const piece of this.pieces) {
      const {pos}=piece;
      bottom.copy(pos); bottom.y+=.07;
      top.copy(pos); top.y+=.325;
      const d=local.distanceSqToSegment(bottom,top,point);
      const depth=point.distanceTo(local.origin);
      if (d>radius**2 || depth<ray.near || depth>ray.far) continue;
      const score=d+depth*.001;
      if (score<best) {hit=piece;best=score;}
    }
    return hit?.selectable ? hit.id : undefined;
  }
}
