import * as T from "three";
import { BAR, SPOTS } from "../../shared/floorPlan";
import { ledgerShelf } from "./ledger";
import { MEASURES, POURS, type Seal } from "../../shared/drinks";
import { batch, disposeAssets } from "./batch";

const tau = 2 * Math.PI;
const barX = SPOTS.mix.x;
export const WORKTOP = { width: BAR.east - BAR.west + .25, depth: 1.52, z: (BAR.front + BAR.back) / 2 };
export const GLASS_SPOT = new T.Vector3(barX, BAR.top + .023, BAR.front - .31);

const bottleY = BAR.top + .126;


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

// The same strip of engraved gold and paper wraps around each decanter.
function paper(index: number) {
  const canvas = document.createElement("canvas");
  canvas.width = 384; canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const ink = ["#763d1c","#731629","#164a6c","#244732","#594328","#352028"][index%6];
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
  const r = [.146,.144,.158,.138,.167,.159][index%6], shoulder = [.59,.68,.53,.65,.55,.51][index%6];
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
  root.visible=false;
  return {root,paint,cap};
}

/** Three instanced layers. One slot identifies the bottle, paper and foil together. */
export function stockShelves(root:T.Group, z:number, random:()=>number) {
  const form = turned([[0,0],[.105,0],[.118,.009],[.123,.024],[.121,.048],[.119,.063],
    [.12,.395],[.119,.431],[.112,.458],[.103,.482],[.068,.512],[.048,.531],[.043,.556],
    [.041,.692],[.05,.701],[.054,.74],[.05,.758],[.048,.768],[0,.768]],20);
  const slots: { position:T.Vector3; matrix:T.Matrix4; pour:number; glass:T.Color; label:T.Color }[] = [];
  const books=ledgerShelf(root,z+.034);
  // One sampler for all the engraved labels. Every bottle carries its own atlas offset.
  const atlas=document.createElement("canvas");
  atlas.width=6*192; atlas.height=3*128;
  const ctx=atlas.getContext("2d")!;
  POURS.forEach(({name,color},i)=>{
    const x=i%6*192,y=Math.floor(i/6)*128;
    ctx.save(); ctx.translate(x,y);
    ctx.fillStyle="#f1dfba";ctx.fillRect(0,0,192,128);
    ctx.fillStyle="#"+color.toString(16).padStart(6,"0");
    ctx.fillRect(5,6,182,26);ctx.fillRect(5,96,182,25);
    ctx.fillStyle="#321d16";ctx.strokeStyle="#734825";ctx.lineWidth=3;ctx.strokeRect(4,5,184,117);
    ctx.textAlign="center";ctx.font="bold 43px serif";ctx.fillText(name,96,80,174);
    ctx.restore();
  });
  const map=new T.CanvasTexture(atlas);map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
  const labelMat=new T.MeshBasicMaterial({map,color:0xafa9a1,toneMapped:false});
  labelMat.onBeforeCompile=shader=>{
    shader.vertexShader="attribute vec2 slotUV;\n"+shader.vertexShader.replace("#include <uv_vertex>",
      "#include <uv_vertex>\nvMapUv = slotUV + vMapUv/vec2(6.,3.);");
  };
  const foil = new T.MeshStandardMaterial({color:0xa28c6c,metalness:.59,roughness:.37});
  const band = new T.CylinderGeometry(.126,.126,.185,14,1,true,-1.22,2.44).translate(0,.264,0);
  const trim = new T.Group();
  const line = new T.CylinderGeometry(.128,.128,.009,14,1,true,-1.22,2.44);
  for (const shape of [
    new T.CylinderGeometry(.049,.049,.09,8).translate(0,.695,0),
    line.clone().translate(0,.337,0), line.translate(0,.19,0),
  ]) trim.add(new T.Mesh(shape, foil));
  batch(trim,"preserve");
  for (let row=0;row<4;row++) for (let bay=0;bay<7;bay++) for (let i=0;i<5;i++) {
    if (row===1 && bay===3) continue;
    if ((bay<2 || bay>4) && random()<.08) continue;
    const x=(bay-3)*1.86+(i-2)*.308+random()*.034;
    const y=1.345+row*.95, pitch=.79+random()*.31, width=.84+random()*.25;
    const position=new T.Vector3(x,y,z+random()*.16);
    const pour=(row*5+i+(bay-4)*7+POURS.length*2)%POURS.length;
    const glass=glassTint(pour).multiplyScalar(.58+random()*.34);
    const label=new T.Color(.8,.78,.74);
    const matrix=new T.Matrix4().makeRotationY(random()*.28-.14)
      .scale(new T.Vector3(width,pitch,width)).setPosition(position);
    slots.push({position,matrix,pour,glass,label});
  }
  // Short flasks, long wine necks and rounded shoulders share one draw. The shoulder
  // adjustments vanish at the paper band and at the brass cap so the three layers align.
  const glassMaterial=new T.MeshStandardMaterial({roughness:.16,metalness:.055});
  form.setAttribute("shoulder",new T.InstancedBufferAttribute(new Float32Array(slots.flatMap(({pour})=>
    [[.012,.055,-.024,.035,-.013,-.032][pour%6], [.94,1,1.12,.91,1.04,.87][pour%6]])),2));
  glassMaterial.onBeforeCompile=shader=>{
    shader.vertexShader="attribute vec2 shoulder; varying float tint;\n"+shader.vertexShader.replace("#include <begin_vertex>",`
      #include <begin_vertex>
      float zone=smoothstep(.36,.48,position.y)*(1.-smoothstep(.51,.69,position.y));
      transformed.y+=zone*shoulder.x;
      transformed.xz*=mix(1.,shoulder.y,zone);
      tint=.53+.47*smoothstep(.012,.067,position.y)-.26*smoothstep(.44,.57,position.y);
    `);
    shader.fragmentShader="varying float tint;\n"+shader.fragmentShader.replace("#include <color_fragment>",`
      #include <color_fragment>
      diffuseColor.rgb*=tint;
    `).replace("#include <opaque_fragment>",`
      float facing=abs(dot(normal,geometryViewDir));
      outgoingLight*=.62+.38*facing;
      outgoingLight+=vec3(.042,.059,.072)*pow(1.-facing,4.);
      #include <opaque_fragment>
    `);
  };
  const stock=new T.InstancedMesh(form,glassMaterial,slots.length);
  band.setAttribute("slotUV",new T.InstancedBufferAttribute(new Float32Array(slots.flatMap(({pour})=>
    [(pour%6)/6,(2-Math.floor(pour/6))/3])),2));
  const labels=new T.InstancedMesh(band,labelMat,slots.length);
  const seals=new T.InstancedMesh((trim.children[0] as T.Mesh).geometry,foil,slots.length);
  const shadows = contacts(slots.length,.36);
  const hidden=new T.Matrix4().makeTranslation(0,-30,0);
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
  function illuminate(open:boolean) {
    labelMat.color.setHex(open?0xdbd6c8:0x8d8173);
    stock.material.emissiveIntensity=open?.092:0;
    stock.material.emissive.setHex(0x5c4835);
  }
  return {stock,slots,show,books,illuminate};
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


// A thin wheel of citrus. The pith, membranes and pulp are vertex colours in one mesh.
function citrus(lime:boolean,premium:boolean) {
  const group=new T.Group();
  const material=new T.MeshStandardMaterial({roughness:.48,vertexColors:true,side:T.DoubleSide});
  const geometry=new T.BufferGeometry();
  const points:number[]=[],colors:number[]=[];
  const rim=new T.Color(lime?0x8dad36:0xf29823),flesh=new T.Color(lime?0xe1e965:0xffb33c);
  const pith=new T.Color(0xffedb9);
  function vertex(r:number,a:number,z:number,c:T.Color){
    points.push(r*Math.cos(a),r*Math.sin(a),z);
    colors.push(c.r,c.g,c.b);
  }
  const N=100;
  for (let i=0;i<N;i++) {
    const a=i*tau/N,b=(i+1)*tau/N;
    const tint=flesh.clone().multiplyScalar(.84+.31*Math.sin(81*i)**2);
    for(const sign of [1,-1]) {
      const z=.008*sign;
      vertex(0,0,z,pith);vertex(.068,a,z,pith);vertex(.068,b,z,pith);
      const k=i%10,lo=k===0?a+.021:a,hi=k===9?b-.021:b;
      vertex(.009,(a+b)*.5,z*1.1,pith);vertex(.063,lo,z*1.16,tint);vertex(.063,hi,z*1.16,flesh);
      vertex(.068,a,z,pith);vertex(.077,a,z,rim);vertex(.077,b,z,rim);
      vertex(.068,a,z,pith);vertex(.077,b,z,rim);vertex(.068,b,z,pith);
    }
    vertex(.077,a,.008,rim);vertex(.077,b,.008,rim);vertex(.077,b,-.008,rim);
    vertex(.077,a,.008,rim);vertex(.077,b,-.008,rim);vertex(.077,a,-.008,rim);
  }
  geometry.setAttribute("position",new T.Float32BufferAttribute(points,3));
  geometry.setAttribute("color",new T.Float32BufferAttribute(colors,3));
  geometry.computeVertexNormals();
  group.add(new T.Mesh(geometry,material));
  if (premium) {
    for(const [x,y,z,a] of [[.012,.05,-.044,-.18],[.055,.057,-.042,-.72],[-.027,.046,-.045,.88]]){
      const leaf=new T.SphereGeometry(1,12,10);
      const v=leaf.getAttribute("position"),rgb=[];
      for(let j=0;j<v.count;j++){
        const w=v.getX(j),h=v.getY(j);
        v.setXYZ(j,w*.027*(1-.42*h*h),h*.057,v.getZ(j)*.006+.013*Math.abs(w)+h*h*.015);
        const c=new T.Color(Math.abs(w)<.1?0xa4bb55:0x43834c);
        c.multiplyScalar(1+h*.5);rgb.push(c.r,c.g,c.b);
      }
      leaf.setAttribute("color",new T.Float32BufferAttribute(rgb,3));leaf.computeVertexNormals();
      const mesh=new T.Mesh(leaf,material);mesh.position.set(x,y,z);
      mesh.rotation.z=a;group.add(mesh);
    }
  }
  batch(group,"preserve");
  group.position.set(.127,.35,.097);
  group.rotation.set(-.16,.52,-.28);
  return group;
}

// The gold inlay and the beads of gas belong to the glass: they follow its wrist,
// and stay with the drink when somebody leaves it on a table.
export function garnish(root:T.Group) {
  const gems=new T.InstancedMesh(new T.OctahedronGeometry(.019),
    new T.MeshStandardMaterial({color:0xffd98a,metalness:.64,roughness:.2,emissive:0xad6217,emissiveIntensity:.48}),5);
  const beads=new T.InstancedMesh(new T.SphereGeometry(.007,5,4),
    new T.MeshBasicMaterial({color:0xffedcd,transparent:true,opacity:.78,depthWrite:false}),15);
  gems.visible=beads.visible=false;
  gems.frustumCulled=beads.frustumCulled=false;
  gems.renderOrder=4;beads.renderOrder=2;
  root.add(gems,beads);
  const m=new T.Matrix4();
  let last: Seal | undefined;
  let peel: T.Group | undefined;
  let style="";
  return (seal:Seal|undefined,fill:number,now:number)=>{
    gems.visible=!!seal && fill>.01;
    beads.visible=!!seal && seal.grade>1 && fill>.01;
    if(peel)peel.visible=gems.visible && !!seal && seal.grade>=3;
    if (!seal || !gems.visible) { last=undefined;return; }
    if (seal!==last) {
      last=seal;
      gems.count=seal.grade;
      if (seal.grade>=3) {
        const lime=["frost","bubbles","smoke","sober"].includes(seal.kick);
        const kind=String(lime)+(seal.grade>=4);
        if (kind!==style) {
          if (peel){peel.removeFromParent();disposeAssets(peel);}
          peel=citrus(lime,seal.grade>=4);root.add(peel);style=kind;
        }
      }
      for(let i=0;i<seal.grade;i++){
        const a=(i-(seal.grade-1)*.5)*.284;
        gems.setMatrixAt(i,m.makeScale(1,1.4,.64).setPosition(.159*Math.sin(a),.174,.159*Math.cos(a)));
      }
      gems.instanceMatrix.needsUpdate=true;
      beads.count=seal.grade*3;
      beads.material.color.setHex(seal.kick==="frost"?0xb6f6ff:seal.grade>=4?0xffde86:0xfff4d1);
    }
    if (!beads.visible) return;
    for(let i=0;i<beads.count;i++){
      const f=(now*(.00051+.00012*(i%4))+i*.616)%1, a=i*4.7+f*.36, r=.062+(i%4)*.021;
      const s=Math.sin(f*Math.PI)*(.56+(i%3)*.38);
      beads.setMatrixAt(i,m.makeScale(s,s,s).setPosition(Math.sin(a)*r,.052+f*(.249*fill+.026*seal.grade),Math.cos(a)*r));
    }
    beads.instanceMatrix.needsUpdate=true;
  };
}

const pourMs=1050;
const temp=new T.Vector3();
export class Counter {
  readonly glass=tumbler();
  private decorate=garnish(this.glass.root);
  private shadows=contacts(1,.46);
  private stream=new T.Mesh(turned([[.006,-.5],[.009,-.44],[.008,-.27],[.011,.32],[.016,.5]],12),
    new T.MeshStandardMaterial({roughness:.12,transparent:true,opacity:.81,depthWrite:false,emissiveIntensity:.16}));
  private ripple=new T.Mesh(new T.TorusGeometry(1,.027,5,32),
    new T.MeshBasicMaterial({color:0xc7deea,transparent:true,depthWrite:false}));
  private start=-Infinity;
  private returnAt=-Infinity;
  private pouring=false;
  private returning=false;
  private stock=new Map<number,ReturnType<typeof bottle>>();
  private picked?: ReturnType<typeof bottle>;
  private slot=-1;
  private fillColor=new T.Color();
  private lastColor=new T.Color();
  private ring=new T.Mesh(new T.TorusGeometry(.138,.008,6,32),
    new T.MeshBasicMaterial({color:0xffe2a0,transparent:true,opacity:.82,depthWrite:false}));
  constructor(private parent:T.Group,readonly shelves:ReturnType<typeof stockShelves>){
    this.glass.root.position.copy(GLASS_SPOT);
    this.ripple.rotation.x=this.ring.rotation.x=Math.PI/2;
    this.ripple.visible=this.stream.visible=this.ring.visible=false;
    this.ripple.renderOrder=this.stream.renderOrder=1;
    this.shadows.setMatrixAt(0,new T.Matrix4().makeTranslation(GLASS_SPOT.x,GLASS_SPOT.y-.002,GLASS_SPOT.z));
    parent.add(this.shadows,this.ripple,this.glass.root,this.stream,this.ring);
  }
  get busy(){return this.pouring || this.returning}
  get selected(){return this.slot<0 ? -1 : this.shelves.slots[this.slot].pour}
  highlight(index:number){
    const slot=this.shelves.slots[index];
    this.ring.visible=!!slot && index!==this.slot;
    if (slot) this.ring.position.copy(slot.position).y+=.024;
  }
  get selectedSlot(){ return this.slot; }
  get inHand(){return this.picked?.root;}
  select(slot:number) {
    if (this.slot===slot || this.busy) return false;
    this.reset();
    const item=this.shelves.slots[slot];
    if(!item)return false;
    this.slot=slot;
    if (!this.stock.has(item.pour)) {
      const model=bottle(item.pour);
      this.stock.set(item.pour,model);
      this.parent.add(model.root);
    }
    this.picked=this.stock.get(item.pour)!;
    const root=this.picked.root;
    root.visible=true;
    root.position.copy(item.position);
    root.scale.setScalar(.78);
    root.rotation.z=0;
    this.shelves.show(slot,false);
    return true;
  }
  putBack(now:number){
    if(!this.picked || this.busy)return;
    this.returnAt=now;this.returning=true;
  }
  reset(){
    if(this.picked) {
      this.picked.root.visible=false;
      this.shelves.show(this.slot,true);
      this.picked=undefined;
    }
    this.slot=-1;
    this.returning=this.pouring=this.ripple.visible=this.stream.visible=this.ring.visible=false;
  }
  pour(index:number,now:number){
    if(!this.picked || index!==this.selected)return;
    this.start=now;this.pouring=true;
    this.lastColor.copy(this.glass.mesh.color);
    this.stream.material.color.copy(glassTint(index));
    this.stream.material.emissive.copy(this.stream.material.color);
  }
  update(now:number,dt:number,open:boolean,count:number,liquidColor:number,seal?:Seal) {
    if(!open && this.picked)this.reset();
    this.shelves.illuminate(open);
    const age=(now-this.start)/pourMs;
    const smooth=T.MathUtils.smoothstep;
    if(this.pouring && age>=1) {
      this.pouring=false;
      if (seal)this.putBack(now);
    }
    const lean=this.pouring?smooth(age,.03,.36)-smooth(age,.74,.99):0;
    this.ripple.visible=this.stream.visible=false;
    const progress=this.pouring?smooth(age,.39,.78):1;
    const fill=Math.max(0,(count-1+progress)/MEASURES);
    const surfaceY=GLASS_SPOT.y+.042+.259*fill;
    if(this.picked){
      const {root,cap,paint}=this.picked;
      const motion=this.pouring && age>.34 ? 1 : 1-Math.exp(-dt*15);
      const back=(now-this.returnAt)/510;
      const slide=this.returning?smooth(back,.28,1):0;
      temp.set(barX+.67+.256*lean,bottleY+.12+.48*lean,GLASS_SPOT.z-.09);
      if(this.returning){
        temp.y-=.241*smooth(back,0,.25);
        temp.lerp(this.shelves.slots[this.slot].position,slide);
        temp.y+=Math.sin(slide*Math.PI)*.43;
      }
      root.position.lerp(temp,this.returning?1:motion);
      root.scale.setScalar(T.MathUtils.lerp(root.scale.x,1-.225*slide,motion));
      root.rotation.z+=((this.returning?0:.086+lean*1.80)-root.rotation.z)*motion;
      cap.visible=!this.pouring;
      paint.emissiveIntensity=.12;
      if(this.pouring && age>.38 && age<.79){
        const spout=temp.set(0,.975,0).multiplyScalar(root.scale.x).applyQuaternion(root.quaternion).add(root.position);
        const height=spout.y-surfaceY;
        const width=(smooth(age,.38,.415)-smooth(age,.74,.79))*(1+.065*Math.sin(age*98));
        this.stream.scale.set(width,height,width);
        this.stream.position.set(spout.x,spout.y-height/2,spout.z);
        this.stream.visible=Math.abs(spout.x-barX)<.15 && height>0;
        const wave=(age-.38)*6%1;
        this.ripple.visible=this.stream.visible && fill>.015;
        this.ripple.position.set(spout.x,surfaceY+.001,spout.z);
        this.ripple.scale.setScalar(.012+.094*wave);
        this.ripple.material.opacity=.47*(1-wave)*width;
      }
      if(this.returning && back>=1)this.reset();
    }
    const {root,liquid,mesh}=this.glass;
    liquid.visible=open && fill>0;
    this.decorate(open && progress>=1?seal:undefined,fill,now);
    const radius=.91+.09*fill;
    liquid.scale.set(radius,fill,radius);liquid.position.y=.042+.131*fill;
    mesh.color.copy(this.lastColor).lerp(this.fillColor.setHex(liquidColor),count>1?progress:1);
    mesh.emissive.copy(mesh.color);
    mesh.emissiveIntensity=.1+(seal?.grade??0)*.051;
    if(seal?.grade===5)mesh.emissiveIntensity+=.063*Math.sin(now*.003);
    root.visible=true;
  }
}
