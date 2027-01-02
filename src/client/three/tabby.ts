import * as T from "three";
import { batch } from "./batch";
import { joint, loft, oval, part } from "./snowHeads";
import { gradient, paint, surface } from "./sculpt";
import { plushFace, seam, sides, smooth } from "./plushFace";

const { sin, cos, PI, abs, exp } = Math;
const golden = 0xffb35d, cream = 0xfff4da, ginger = 0xd4652a, coffee = 0x64332d;
const sage = 0x98b66e, trim = 0x4a724b, brass = 0xe5ad48;
const stripe = new T.Color(ginger), milk = new T.Color(cream);
const headHeight = .462, tailHeight = .284;

// Give the tabby a pointed hairline above the nose and a cream bib that
// continues underneath the chin. The markings follow the cheek in profile.
function face() {
  const head = new T.Group(), eyes = new T.Group(), lids = new T.Group();
  head.name = "tabby-head";
  eyes.name = "tabby-eyes";
  lids.name = "tabby-lids";
  lids.visible = false;
  const f = plushFace(head, {
    w:.659, h:.572, d:.589, taper:.096, power:2.16, y:0, z:0, ruff:.025,
    base:0xffca79, crown:0xffad51, cheekX:.372, cheekY:-.122, cheek:0xff8862, blush:.6,
    markings(c,x,y,z) {
      const brow = smooth(y,.187,.463);
      const bars = 1-smooth(Math.min(x,abs(x-.084-.24*y)),.018,.046+.037*brow);
      const cheeks = smooth(x,.39,.56)*(1-smooth(abs(abs(y-.28*x+.265)-.089),.006,.044));
      c.lerp(stripe,.97*Math.max(bars*smooth(y,.163,.25)*smooth(z,-.54,-.17),cheeks));
      const bib = y+.55*x*x-.095*exp(-((x/.181)**2));
      c.lerp(milk,(1-smooth(bib,-.069,-.027))*smooth(z,-.28,.24));
    }
  });

  for (const s of sides) {
    const ear = joint(head,.406*s,.315,.082);
    ear.rotation.y = -.163*s;
    gradient(loft(ear,golden,[[0,-.126,0,.193,.128],[0,.083,0,.226,.147],
      [.056*s,.301,0,.139,.111],[.103*s,.414,0,.067,.067],[.119*s,.441,0,.001]],14,true),
      golden,0xc15e30,.128,.449);
    gradient(loft(ear,0xf19c87,[[.019*s,.072,.122,.083,.02],[.032*s,.148,.133,.128,.03],
      [.074*s,.266,.116,.087,.026],[.104*s,.362,.083,.018,.018]],12,true),
      0xde6965,0xffb7a2,.149,.343);
    loft(ear,cream,[[s*.037,.097,.139,.058],[s*.039,.141,.161,.036],[s*.023,.212,.179,0]],7);

    // Three slightly fanned whiskers, with their roots flush to the cheek.
    for (let i=-1;i<=1;i++) {
      const a=.394+.053*(1-i*i), b=-.155+i*.064;
      loft(head,0x83412b,[[s*a,b,f.front(a,b),.008],
        [s*.597,-.151+i*.098,.408,.011],[s*(.841-.047*i*i),-.173+i*.152,.348,.004]],5);
    }
    const x = .249*s;
    const lens = f.patch(eyes,coffee,x,0,.12,.127,.01,0,21,7);
    const glow = new T.Color(0xc7723f), dark = new T.Color(0x371d20), tint = new T.Color();
    paint(lens,(a,b)=>tint.lerpColors(glow,dark,Math.max(smooth(b,-.095,.051),
      smooth(Math.hypot((a-x)/.12,b/.127),.77,1))));
    f.patch(eyes,0x402022,x,.014,.084,.093,.014,0,18,4);
    f.patch(eyes,0xfffcf9,x-.041,.044,.03,.031,.02,0,12,2);
    f.patch(eyes,0xffd090,x+.04,-.063,.013,.013,.02,0,9,2);
    f.stroke(lids,coffee,[[.139,-.037,.002],[.194,.012,.011],[.251,.025,.015],
      [.315,.009,.01],[.358,-.032,.001]],.012,s);
  }
  f.nose(-.108,.045,0xc06058);
  f.patch(head,coffee,0,-.249,.112,.112,.008);
  f.patch(head,0x9d3c38,0,-.248,.094,.094,.013);
  f.patch(head,0xff8e7e,0,-.29,.079,.058,.015);
  for(const s of sides){
    f.patch(head,cream,s*.066,-.138,.072,.052,.018);
    f.stroke(head,coffee,[[0,-.131,.011],[.029,-.172,.014],[.097,-.182,.016],[.148,-.143,.004]],.022,s);
  }
  batch(head).add(batch(eyes),batch(lids));
  head.scale.setScalar(.295);
  head.position.set(0,headHeight,.232);
  return head;
}

function harness(body:T.Group) {
  // Stitch both sides of the fabric band onto the same elliptical profile.
  const band = surface(body,sage,32,12,(u,v)=>{
    const a=2*PI*u, b=2*PI*v;
    return [(.169+.008*cos(b))*sin(a),.242+(.147+.008*cos(b))*cos(a),-.012+.035*sin(b)];
  },true);
  const green = new T.Color(sage), hem = new T.Color(trim), shade = new T.Color();
  paint(band,(_,__,z)=>shade.lerpColors(green,hem,smooth(abs(z+.012),.019,.032)));
  const bib = loft(body,sage,[[0,.103,.145,.057,.079],[0,.154,.188,.097,.094],
    [0,.241,.211,.116,.102],[0,.318,.187,.137,.116],[0,.351,.169,.129,.111]],20,true);
  gradient(bib,trim,sage,.132,.246);
  // The yoke is one continuous curve so the centre of the chest has no seam.
  seam(body,trim,.025,[[-.015,.388,-.013],[-.119,.355,.084],[-.149,.303,.196],
    [-.097,.286,.275],[0,.269,.305],[.097,.286,.275],[.149,.303,.196],
    [.119,.355,.084],[.015,.388,-.013]],22);
  seam(body,sage,.02,[[-.015,.4,-.013],[-.122,.367,.088],[-.156,.316,.204],
    [-.097,.294,.287],[0,.28,.314],[.097,.294,.287],[.156,.316,.204],
    [.122,.367,.088],[.015,.4,-.013]],22);
  for(const s of sides) {
    seam(body,sage,.018,[[s*.141,.319,.147],[s*.161,.303,.084],[s*.17,.296,-.012]],6);
    oval(body,trim,s*.164,.293,-.012,.02,.029,.033);
    oval(body,brass,s*.181,.294,-.012,.009,.014,.014);
  }
  const tag=joint(body,.036,.21,.307);
  tag.rotation.set(-.28,.377,0);
  oval(tag,trim,0,0,-.011,.043,.043,.013);
  for(let i=0;i<5;i++){
    const a=i*2*PI/5;
    oval(tag,0xfff8e9,-.022*sin(a),.022*cos(a),0,.016,.018,.009,a);
  }
  oval(tag,0xffae1b,0,0,.008,.015,.015,.009);
  oval(body,trim,0,.397,-.014,.038,.016,.024);
  const clip=part(body,brass,new T.TorusGeometry(.023,.007,6,14),0,.416,-.014);
  clip.rotation.y=1.15;
  oval(body,brass,0,.444,-.014,.013,.025,.012);
  batch(body);
  joint(body,0,.439,-.014).name = "leash-clip";
}

function torso() {
  const body = new T.Group();
  body.name = "tabby-body";
  const fur = surface(body,golden,28,36,(u,v)=>{
    const a=2*PI*u, b=PI*(v-.5), r=cos(b)**.86;
    return [(.163+.022*smooth(-b,.16,.66))*r*sin(a),.242+.145*r*cos(a),-.028+.307*sin(b)];
  },true);
  const shade = new T.Color();
  paint(fur,(_,y,z)=>{
    const bars=cos(68*(z-.031*sin(13*y))+.48);
    return shade.setHex(golden).lerp(stripe,smooth(bars,.113,.67)*smooth(y,.166,.274))
      .lerp(milk,1-smooth(y,.121,.175));
  });
  harness(body);
  return body;
}

// One baked bend per limb, shared across seats. Only its weight changes
// at runtime. Bake the new normals too so the pads stay in soft shadow.
function bend(group:T.Group, pivot:number, angle:(y:number)=>number) {
  const mesh=group.children[0] as T.Mesh;
  const geo=mesh.geometry, pose=geo.clone();
  const p=pose.getAttribute("position");
  for(let i=0;i<p.count;i++) {
    const y=p.getY(i)-pivot, z=p.getZ(i), a=angle(y);
    p.setY(i,y*cos(a)-z*sin(a)+pivot);
    p.setZ(i,z*cos(a)+y*sin(a));
  }
  pose.computeVertexNormals();
  geo.morphAttributes.position=[p];
  geo.morphAttributes.normal=[pose.getAttribute("normal")];
  mesh.updateMorphTargets();
}

function tail() {
  const tuft=new T.Group();
  tuft.name="tabby-tail";
  tuft.position.set(0,tailHeight,-.219);
  const rings=12;
  const fur=loft(tuft,golden,[[0,0,0,.034],[.023,.043,-.088,.042],[.046,.101,-.124,.043],
    [.052,.164,-.119,.046],[.052,.228,-.085,.047],[.047,.292,-.062,.05],
    [.055,.354,-.068,.056],[.07,.378,-.092,.058],[.082,.386,-.111,.057],
    [.096,.39,-.129,.051],[.11,.392,-.148,.035],[.116,.393,-.158,.008]],rings);
  const shade=new T.Color(), tip = new T.Color(0xffdd93);
  const steps=fur.geometry.getAttribute("position").count/rings-1;
  paint(fur,(_x,_y,_z,i)=>{
    const t=Math.floor(i/rings)/steps;
    return shade.setHex(golden).lerp(stripe,smooth(cos(t*PI*11),.02,.68)).lerp(tip,smooth(t,.614,.763));
  });
  batch(tuft);
  bend(tuft,.234,y=>.44*smooth(y,-.07,.135));
  return tuft;
}

function paw(back:boolean) {
  const foot=new T.Group();
  const leg=loft(foot,golden,[[0,-.2,.025,.04,.039],[0,-.153,.005,.047,.052],
    [0,-.097,back?-.023:.002,.059,.059],[0,-.024,back?.007:0,back?.07:.066,back?.076:.066],
    [0,.018,0,.051],[0,back?.084:.064,0,.003]],12,true);
  const shade=new T.Color();
  paint(leg,(x,y,z)=>shade.setHex(golden)
    .lerp(stripe,smooth(cos(79*(y+.018*cos(21*z))),.24,.87)*smooth(abs(x),.021,.059)*.85)
    .lerp(milk,1-smooth(y,-.178,-.144)));
  oval(foot,cream,0,-.193,.032,.054,.043,.068);
  for(const s of sides) oval(foot,0xc68464,s*.016,-.2,.094,.002,.013,.004);
  batch(foot);
  if(!back) bend(foot,-.154,y=>1.18*(1-smooth(y,-.028,.03)));
  return foot;
}

export function makeTabby() {
  const cat = new T.Group();
  cat.name = "tabby";
  cat.add(torso(),face(),tail());
  for(const back of [false,true]) {
    const leg = paw(back);
    for(const s of sides) {
      const limb = leg.clone();
      limb.position.set((back?.087:.118)*s,.236,back?-.198:.175);
      limb.name = `paw-${back?"hind":"fore"}-${s<0?"r":"l"}`;
      cat.add(limb);
    }
  }
  // Contact fade also works on phones without shadow maps.
  const geo = new T.PlaneGeometry(.65,.92,8,10);
  const pos = geo.getAttribute("position"), rgba = new Float32Array(pos.count*4);
  for(let i=0;i<pos.count;i++) {
    const r = (pos.getX(i)/.325)**2+(pos.getY(i)/.46)**2;
    rgba[i*4+3]=.68*exp(-2.7*r)*(1-smooth(r,.45,1));
  }
  geo.setAttribute("color",new T.BufferAttribute(rgba,4));
  const shade = new T.Mesh(geo,new T.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false}));
  shade.position.set(0,.012,-.025);
  shade.rotation.x = -PI/2;
  cat.add(shade);
  return cat;
}

/** The leash follows the harness. Feet stay on the floor as the back rises. */
export class Tabby {
  readonly root:T.Group;
  private readonly body:T.Object3D;
  private readonly head:T.Object3D;
  private readonly eyes:T.Object3D;
  private readonly lids:T.Object3D;
  private readonly tail:T.Object3D;
  private readonly legs:T.Object3D[];
  private readonly tailCurl:number[];
  private readonly offerPaw:number[];
  private stride = 0;

  constructor(template:T.Group) {
    this.root = template.clone();
    const part = (name:string) => this.root.getObjectByName(name)!;
    this.body = part("tabby-body");
    this.head = part("tabby-head");
    this.eyes = part("tabby-eyes");
    this.lids = part("tabby-lids");
    this.tail = part("tabby-tail");
    this.legs = [part("paw-fore-r"),part("paw-hind-l"),part("paw-fore-l"),part("paw-hind-r")];
    this.offerPaw = (this.legs[0].children[0] as T.Mesh).morphTargetInfluences!;
    this.tailCurl = (this.tail.children[0] as T.Mesh).morphTargetInfluences!;
  }

  animate(t:number,dt:number,idx:number,run:number) {
    this.stride += (8 + 13*run)*smooth(run,0,.23)*dt;
    const phase = t*2.2 + idx*.71;
    const idle = 1-run, wave = sin(this.stride), pass = cos(this.stride);
    const bob = .005*sin(phase)*idle+.02*wave*wave*run;
    const glance = idle*smooth(sin(.93*t+idx),.61,.973);
    // Cock one forepaw while looking up, putting it back before moving.
    const offer = glance*smooth(sin(t*1.12+idx),.58,.986);
    this.body.position.y = bob;
    this.body.rotation.y = -.06*wave*run;
    this.head.position.y = headHeight + bob*.7 + .006*sin(phase-.39);
    this.head.rotation.set(-.097+.047*glance+.041*pass*run, .574*glance+.079*sin(phase*.66),
      -.037*sin(phase)+.042*wave*run-.031*glance,"YXZ");
    const blink = abs((t+idx*.37)%4.32-1.71);
    this.eyes.scale.y = .073+.927*smooth(blink,.036,.115);
    this.eyes.visible = blink>.065;
    this.lids.visible = !this.eyes.visible;
    this.offerPaw[0] = offer;
    this.tailCurl[0] = .5+.42*sin(phase*.87-.84)+.07*wave*run;
    this.tail.position.y = tailHeight+bob;
    this.tail.rotation.set(-.18*run+.075*sin(phase+.2),0,.23*sin(phase*.87)+.267*glance-.12*wave*run);
    for (let i=0;i<this.legs.length;i++) {
      const leg = this.legs[i], sign = i<2 ? 1 : -1;
      const lift = Math.max(0,-sign*pass)*.061*run + (i===0 ? .113*offer : 0);
      leg.rotation.x = sign*.61*wave*run + (i===0 ? -.955 : i===1 ? .36 : -.28)*offer;
      // Follow the rounded toe through push-off and keep diagonal paws in sync.
      const c = cos(leg.rotation.x), s = sin(leg.rotation.x);
      const height = .193*c + .032*s + Math.hypot(.043*c,.068*s) + lift;
      // Flex on recovery so the upper arm stays below the harness strap.
      leg.position.y = Math.min(.245 + bob, height);
      leg.scale.y = 1 - (height-leg.position.y)/(.193*c);
    }
  }
}
