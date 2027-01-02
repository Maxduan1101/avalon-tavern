import * as T from "three";
import { BAR, SPOTS } from "../../shared/floorPlan";
import { MEASURES, POURS } from "../../shared/drinks";
import { batch } from "./batch";

const tau = 2 * Math.PI;
const barX = SPOTS.mix.x;
export const GLASS_SPOT = new T.Vector3(barX, BAR.top + .023, BAR.front - .31);
const shelfZ = BAR.back + .34;
const bottleY = BAR.top + .126;
const homeX = (i: number) => barX + (i - 2.5) * .49;

function turned(points: number[][], sides = 32) {
  return new T.LatheGeometry(points.map(([r,y]) => new T.Vector2(r, y)), sides);
}

// A soft contact shadow under each bottle without rendering a shadow map
// for the cabinet. The shadow travels with the corresponding stock slot.
function contacts(count: number, width: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  const shade = ctx.createRadialGradient(32,32,0,32,32,32);
  shade.addColorStop(0,"#05060bff");
  shade.addColorStop(.51,"#05060be8");
  shade.addColorStop(.76,"#05060b58");
  shade.addColorStop(1,"#05060b00");
  ctx.fillStyle = shade;
  ctx.fillRect(0,0,64,64);
  const material = new T.MeshBasicMaterial({
    map: new T.CanvasTexture(canvas), transparent: true, depthWrite: false,
  });
  return new T.InstancedMesh(new T.PlaneGeometry(width,width).rotateX(-Math.PI/2),material,count);
}

// The same strip of engraved gold and paper wraps around each of the six decanters.
function paper(index: number) {
  const canvas = document.createElement("canvas");
  canvas.width = 384; canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const ink = ["#763d1c","#731629","#164a6c","#244732","#594328","#352028"][index];
  const ivory = ctx.createLinearGradient(0, 0, 384, 0);
  for (const [i, tint] of ["#88796b","#ded4bd","#f3ecd7","#d2c4a7","#77634c"].entries()) ivory.addColorStop(i/4, tint);
  ctx.fillStyle=ivory; ctx.fillRect(0,0,384,256);
  ctx.strokeStyle=ink; ctx.lineWidth=6; ctx.strokeRect(7,7,370,242);
  ctx.lineWidth=2; ctx.strokeRect(16,16,352,224);
  ctx.fillStyle=ink; ctx.textAlign="center"; ctx.textBaseline="middle";
  ctx.font="bold 64px serif";
  ctx.fillText(POURS[index].name,192,133,308);
  ctx.font="bold 25px Georgia,serif"; ctx.fillText("A V A L O N",192,206);
  for (const y of [54,202]) for (const x of [64,320]) {
    ctx.beginPath(); ctx.moveTo(x-21,y); ctx.lineTo(x,y-5); ctx.lineTo(x+21,y); ctx.lineTo(x,y+5);ctx.fill();
  }
  ctx.save(); ctx.translate(192,54);
  for(let j=0;j<8;j++){ctx.rotate(tau/8);ctx.beginPath();ctx.ellipse(0,14,4,12,0,0,tau);ctx.fill();}
  ctx.restore();
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace=T.SRGBColorSpace; tex.anisotropy=4;
  return new T.MeshBasicMaterial({map:tex, color:0xbab9b3, toneMapped:false});
}

// The dim transmission tint is baked into the profile. Dynamic reflections come
// from the room environment, so the highlights travel as a bottle tips.
function glassTint(index:number) {
  const color = new T.Color(POURS[index].color);
  const grey = color.r * .21 + color.g * .72 + color.b * .07;
  return color.lerp(new T.Color(grey*.75,grey*.92,grey), .23);
}

function bottle(index: number) {
  const root = new T.Group();
  const color = glassTint(index);
  const paint = new T.MeshStandardMaterial({
    color, vertexColors:true, roughness:.145, metalness:.035,
    emissive:color, emissiveIntensity:.045,
  });
  const gold = new T.MeshStandardMaterial({color:0xb9a073, roughness:.32, metalness:.77});
  const r = [.146,.144,.158,.138,.167,.159][index], shoulder = [.59,.68,.53,.65,.55,.51][index];
  // Third component is the local transmission through the heel, body, shoulder and double lip.
  const profile = [
    [0,.014,.12],[r*.62,.012,.15],[r*.81,0,.18],[r*.9,.003,.08],
    [r*.974,.015,.14],[r,.032,.3],[r,.049,.55],[r*.993,.055,.17],[r*.967,.072,.29],
    [r*.965,.094,.47],[r*.965,shoulder-.06,.42],[r*.985,shoulder-.025,.41],
    [r,shoulder,.27],[r*.986,shoulder+.025,.32],[r*.93,shoulder+.045,.4],
    [r*.83,shoulder+.063,.42],[.076,shoulder+.109,.45],[.064,shoulder+.127,.41],
    [.058,shoulder+.15,.2],[.057,shoulder+.156,.1],[.056,shoulder+.163,.28],
    [.047,.901,.14],[.058,.906,.11],[.062,.913,.28],[.062,.961,.22],
    [.058,.971,.36],[.048,.975,.41],[.039,.973,.16],[.036,.965,.06],[.036,.92,.02],[0,.91,.005],
  ];
  const sides = 40;
  const hull = turned(profile, sides);
  const shades = [];
  for (let i=0; i<=sides; i++) {
    const angle = i*tau/sides;
    const edge = Math.sin(angle)**4;
    for (const [,,value] of profile) {
      const light = value * (1-.73*edge);
      shades.push(light*.91,light*.99,light*1.07);
    }
  }
  hull.setAttribute("color",new T.Float32BufferAttribute(shades,3));
  root.add(new T.Mesh(hull,paint));
  const ring = (radius:number,y:number,h:number) => {
    const part = new T.Mesh(turned([[radius-.003,-h*.5],[radius,-h*.31],[radius,h*.31],[radius-.003,h*.5]]),gold);
    part.position.y=y; root.add(part);
  };
  ring(.055,.878,.019); ring(.064,.929,.01); ring(r*.981,.117,.009); ring(r*.99,.47,.008);
  const label = new T.Mesh(new T.CylinderGeometry(r*.978,r*.978,.265,24,1,true,-1.325,2.65),paper(index));
  label.position.y=.294; root.add(label);
  const cap = new T.Mesh(turned([[.035,-.047],[.037,-.025],[.057,-.022],[.058,.027],[.055,.036],[.049,.038],[0,.038]],24),
    new T.MeshStandardMaterial({color:0x634535, roughness:.91}));
  cap.position.y=.997;
  batch(root,"preserve").add(cap);
  root.position.set(homeX(index),bottleY,shelfZ);
  return {root,paint,cap};
}

/** Three instanced layers. One slot identifies the bottle, paper and foil together. */
export function stockShelves(root:T.Group, z:number, random:()=>number) {
  const form = turned([[0,0],[.117,0],[.123,.04],[.117,.43],[.105,.485],[.05,.54],[.041,.713],[.052,.73],[.05,.768],[0,.768]],12);
  const slots: { position:T.Vector3; matrix:T.Matrix4; pour:number; glass:T.Color; label:T.Color }[] = [];
  const papers = [0xaf905c,0x77332b,0xbfa67e,0x866039,0x455f53];
  const foil = new T.MeshStandardMaterial({color:0xa28c6c,metalness:.59,roughness:.37});
  const band = new T.CylinderGeometry(.126,.126,.185,14,1,true,-1.22,2.44).translate(0,.264,0);
  const trim = new T.Group();
  const line = new T.CylinderGeometry(.128,.128,.009,14,1,true,-1.22,2.44);
  for (const shape of [
    new T.CircleGeometry(.041,10).translate(0,.264,.127),
    new T.CylinderGeometry(.049,.049,.09,8).translate(0,.695,0),
    line.clone().translate(0,.337,0), line.translate(0,.19,0),
  ]) trim.add(new T.Mesh(shape, foil));
  batch(trim,"preserve");
  for (let row=0;row<4;row++) for (let bay=0;bay<7;bay++) for (let i=0;i<5;i++) {
    if (random()<.085) continue;
    const x=(bay-3)*1.86+(i-2)*.308+random()*.034;
    const y=1.345+row*.95, pitch=.79+random()*.31, width=.84+random()*.25;
    const position=new T.Vector3(x,y,z+random()*.16);
    const pour=Math.floor(random()*POURS.length);
    const glass=glassTint(pour).multiplyScalar(.14+random()*.32);
    const label=new T.Color(papers[Math.floor(random()*papers.length)]);
    const matrix=new T.Matrix4().makeRotationY(random()*1.43-.715)
      .scale(new T.Vector3(width,pitch,width)).setPosition(position);
    slots.push({position,matrix,pour,glass,label});
  }
  const stock=new T.InstancedMesh(form,new T.MeshStandardMaterial({roughness:.19,metalness:.025}),slots.length);
  const labels=new T.InstancedMesh(band,new T.MeshStandardMaterial({roughness:.83}),slots.length);
  const seals=new T.InstancedMesh((trim.children[0] as T.Mesh).geometry,foil,slots.length);
  const shadows = contacts(slots.length,.36);
  const hidden=new T.Matrix4().makeScale(0,0,0);
  function show(i:number,visible:boolean) {
    for(const layer of [stock,labels,seals,shadows]){
      layer.setMatrixAt(i,visible ? slots[i].matrix : hidden);
      layer.instanceMatrix.needsUpdate=true;
    }
  }
  slots.forEach(({glass,label},i)=>{
    show(i,true);
    stock.setColorAt(i,glass);
    labels.setColorAt(i,label);
  });
  root.add(stock,labels,seals,shadows);
  return {stock,slots,show};
}

export function tumbler(){
  const root=new T.Group();
  // One closed lathe includes the inner wall and a heavy, gently domed base.
  const glass = new T.MeshStandardMaterial({color:0x97bbc5,roughness:.075,transparent:true,opacity:.16,
    depthWrite:false,metalness:.27});
  // Grazing edges pick up a stronger sky reflection than the face of the glass.
  glass.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", `
      float glancing = 1. - saturate(dot(normal,geometryViewDir));
      float rim = glancing * glancing;
      diffuseColor.a += .64 * rim;
      outgoingLight += vec3(.16,.28,.39) * (.15 + rim);
      #include <opaque_fragment>
    `);
  };
  const wall = new T.Mesh(turned([
    [0,.008],[.11,.007],[.127,0],[.137,.002],[.144,.011],[.146,.024],
    [.146,.049],[.166,.325],[.167,.34],[.165,.344],[.161,.345],[.157,.342],
    [.156,.336],[.135,.056],[.132,.047],[.124,.042],[.109,.04],[0,.042],
  ],48),glass);
  root.add(wall);
  const rim=new T.MeshStandardMaterial({color:0xbfd3d7,transparent:true,opacity:.54,depthWrite:false,
    emissive:0x819aa9,emissiveIntensity:.12,roughness:.12,metalness:.36});
  for(const [r,y,t] of [[.163,.343,.0038],[.142,.013,.004],[.136,.039,.002]]) {
    const band=new T.Mesh(new T.TorusGeometry(r,t,6,48),rim);
    band.position.y=y;band.rotation.x=Math.PI/2;root.add(band);
  }
  // Short crystal facets cut into the foot, batched with the rim.
  for (let i=0;i<18;i++){
    const edge=new T.Mesh(new T.SphereGeometry(1,6,5),rim);
    const theta=i*tau/18;
    edge.scale.set(.014,.045,.004);
    edge.position.set(.146*Math.sin(theta),.068,.146*Math.cos(theta));
    edge.rotation.set(.066,theta,0,"YXZ");
    root.add(edge);
  }
  batch(root,"preserve");
  // Draw the liquid first, then the thin reflective wall, then the polished lip.
  for(const part of root.children) part.renderOrder = (part as T.Mesh).material === rim ? 3 : 2;
  const mesh=new T.MeshStandardMaterial({color:0xd58a24,emissive:0xd58a24,emissiveIntensity:.1,
    roughness:.125,transparent:true,opacity:.8,depthWrite:false});
  const liquid=new T.Mesh(turned([
    [0,-.131],[.124,-.131],[.132,-.125],[.15,.12],[.151,.131],
    [.149,.134],[.146,.13],[.138,.128],[.079,.128],[0,.128],
  ],40),mesh);
  liquid.renderOrder=1;
  root.add(liquid);
  return {root,liquid,mesh};
}

const pourMs=1240;
export class Counter {
  private stock=POURS.map((_,i)=>bottle(i));
  readonly bottles=this.stock.map(b=>b.root);
  readonly glass=tumbler();
  private shadows = contacts(POURS.length + 1,.47);
  private footprint = new T.Matrix4();
  private stream=new T.Mesh(turned([[.006,-.5],[.009,-.44],[.008,-.27],[.011,.32],[.016,.5]],12),
    new T.MeshStandardMaterial({roughness:.12,transparent:true,opacity:.81,depthWrite:false,emissiveIntensity:.16}));
  private ripple=new T.Mesh(new T.TorusGeometry(1,.027,5,32),
    new T.MeshBasicMaterial({color:0xc7deea,transparent:true,depthWrite:false}));
  private start = -Infinity;
  private active = -1;
  selected = -1;
  hover = -1;
  private fillColor = new T.Color();
  private lastColor = new T.Color();
  private taken?: { slot:number; standIn:T.Group };
  constructor(parent:T.Group, readonly shelves:ReturnType<typeof stockShelves>){
    this.glass.root.position.copy(GLASS_SPOT);
    this.ripple.rotation.x=Math.PI/2;
    this.ripple.visible=this.stream.visible=this.glass.root.visible=false;
    this.ripple.renderOrder=this.stream.renderOrder=1;
    this.shadows.frustumCulled = false;
    this.shadows.setMatrixAt(POURS.length,this.footprint.makeTranslation(GLASS_SPOT.x,GLASS_SPOT.y-.002,GLASS_SPOT.z));
    parent.add(this.shadows);
    parent.add(this.ripple);
    parent.add(...this.bottles,this.glass.root,this.stream);
  }

  get busy(){return this.active>=0;}
  select(index:number, slot?:number) {
    if (this.selected === index && slot === this.taken?.slot) return false;
    this.replaceBottle();
    this.selected=index;
    if(slot!==undefined){
      // Carry the detailed model from the shelf. Its twin on the counter shares all GPU assets.
      const root=this.bottles[index];
      const standIn=root.clone();
      standIn.position.set(homeX(index),bottleY,shelfZ);
      standIn.rotation.z=0;
      root.parent!.add(standIn);
      this.taken={slot,standIn};
      this.shelves.show(slot,false);
      root.position.copy(this.shelves.slots[slot].position);
    }
    return true;
  }
  private replaceBottle(){
    if(!this.taken) return;
    const {slot,standIn}=this.taken;
    const root=this.bottles[this.shelves.slots[slot].pour];
    root.position.copy(standIn.position);
    root.rotation.z=0;
    standIn.removeFromParent();
    this.shelves.show(slot,true);
    this.taken=undefined;
  }
  reset(){
    this.replaceBottle();
    this.selected=this.hover=this.active=-1;
    this.ripple.visible=this.stream.visible=false;
  }
  pour(index:number, now:number){
    this.start=now;this.active=index;this.selected=-1;
    this.lastColor.copy(this.glass.mesh.color);
    this.stream.material.color.copy(glassTint(index));
    this.stream.material.emissive.copy(this.stream.material.color);
  }
  update(now:number,dt:number,open:boolean,count:number,liquidColor:number) {
    if(!open && (this.busy || this.selected>=0)) this.reset();
    const ease=1-Math.exp(-dt*13);
    const age=(now-this.start)/pourMs;
    const smooth=T.MathUtils.smoothstep;
    if(this.busy && age>=1) {
      this.replaceBottle();
      this.active=-1;
    }
    const lean=smooth(age,.03,.36)-smooth(age,.74,.99);
    this.ripple.visible=this.stream.visible=false;
    const progress = this.busy ? smooth(age,.39,.78) : 1;
    const fill=Math.max(0,(count-1+progress)/MEASURES);
    const surfaceY=GLASS_SPOT.y+.042+.259*fill;
    this.shadows.count = this.stock.length + Number(open);
    this.stock.forEach(({root,paint,cap},i)=>{
      const flow=this.active===i, picked=open && this.selected===i;
      const lift=flow ? 1-smooth(age,.78,1) : Number(picked);
      const hover=Number(open && !this.busy && i===this.hover);
      const side=i<3?-1:1;
      const origin = flow && this.taken ? this.shelves.slots[this.taken.slot].position : undefined;
      const targetX=(origin?.x ?? homeX(i))*(1-lift)+(barX+side*(.68+.24*lean))*lift;
      const targetY=(origin?.y ?? bottleY)*(1-lift)+(bottleY+.23+.35*lean)*lift+hover*.055;
      const targetZ=(origin?.z ?? shelfZ)*(1-lift)+GLASS_SPOT.z*lift;
      // Keep the mouth over the glass even when a slow frame skips part of the lift.
      const motion = flow && age>.36 ? 1 : ease;
      root.position.lerp(temp.set(targetX,targetY,targetZ),motion);
      const contact = this.taken ? 1 : 1 - smooth(root.position.y - bottleY,0,.17);
      this.shadows.setMatrixAt(i,this.footprint.makeScale(contact,1,contact).setPosition(homeX(i),bottleY-.002,shelfZ));
      root.rotation.z+=((flow ? lean*1.887 : picked ? .15 : 0)*side-root.rotation.z)*motion;
      paint.emissiveIntensity+=((hover ? .29 : picked ? .15 : .045)-paint.emissiveIntensity)*ease;
      cap.visible=!flow;
      if(flow && age>.38 && age<.79){
        const spout=temp.set(0,.975,0).applyQuaternion(root.quaternion).add(root.position);
        const height=spout.y-surfaceY;
        const width=(smooth(age,.38,.415)-smooth(age,.74,.79))*(1+.065*Math.sin(age*98));
        this.stream.scale.set(width,height,width);
        this.stream.position.set(spout.x,spout.y-height/2,spout.z);
        this.stream.visible=Math.abs(spout.x-barX)<.15 && height>0;
        const wave=(age-.38)*6%1;
        this.ripple.visible=this.stream.visible && fill>.015;
        this.ripple.position.set(spout.x,surfaceY+.001,spout.z);
        this.ripple.scale.setScalar(.012+.095*wave);
        this.ripple.material.opacity=.47*(1-wave)*width;
      }
    });
    const {root,liquid,mesh}=this.glass;
    this.shadows.instanceMatrix.needsUpdate = true;
    root.visible=open;
    if(!open)return;
    liquid.visible=fill>0;
    const radius=.91+.09*fill;
    liquid.scale.set(radius,fill,radius); liquid.position.y=.042+.131*fill;
    mesh.color.copy(this.lastColor).lerp(this.fillColor.setHex(liquidColor),count > 1 ? progress : 1);
    mesh.emissive.copy(mesh.color);
  }
}
const temp=new T.Vector3();
