import * as T from "three";
import { gradient, paint, surface } from "./sculpt";
import { joint, loft, oval } from "./snowHeads";

const { cos, sin, PI, sqrt, abs, exp } = Math;
const { lerp, smoothstep } = T.MathUtils;
const sides = [-1,1];
const honey = 0xffb767, amber = 0xb65a35, straw = 0xffe5a0;
const ink = 0x532729, milk = 0xfff3e8;

// Model in the elevation drawing's units, with the origin at the bridge of the
// nose. Each painted feature follows the same surface, including in profile.
type Point = [number, number, number];
type Lock = [number, number, number, number, number?];
const unit = 1 / 200;
const v3 = (x:number,y:number,z:number):Point => [unit*x,unit*(220-y),unit*z];
const radius = (y:number) => sqrt(Math.max(0,1-((y-240)/111)**2));
const width = (y:number) => 112 - 10*smoothstep(y,280,348);
const chin = (y:number) => 36 + 22*smoothstep(y,280,349);
function cheek(x:number,y:number) {
  const nose=5.4*exp(-((x*x/85)+((y-289)/6)**2));
  return chin(y) + (99+5*smoothstep(y,260,315))*sqrt(Math.max(0,radius(y)**2-(x/width(y))**2)) + nose;
}

function dab(g:T.Group,c:number,x:number,y:number,w:number,h:number,z:number,n=16) {
  return surface(g,c,n,w>10?6:2,(u,v)=>{
    const a = x+w*sin(u*2*PI)*v, b = y+h*cos(u*2*PI)*v;
    return v3(a,b,cheek(a,b)+z);
  },true);
}

function line(g:T.Group,c:number,s:number,z:number,...nodes:Point[]) {
  const curve=new T.CatmullRomCurve3(nodes.map(p=>new T.Vector3(...p)),false,"catmullrom",.42);
  surface(g,c,4*nodes.length,2,(u,v)=>{
    const p=curve.getPoint(u), t=curve.getTangent(u);
    const r=(2*v-1)*p.z/Math.max(.001,Math.hypot(t.x,t.y));
    const x=s*(p.x-t.y*r), y=p.y+t.x*r;
    return v3(x,y,cheek(x,y)+z);
  },s>0);
}

function eyes(head:T.Group,s:number) {
  const open=joint(head,0,0,0), shut=joint(head,0,0,0);
  open.userData={eye:s,closed:false};
  shut.userData={eye:s,closed:true};
  shut.visible=false;
  const white=dab(open,milk,s*48,266,25.7,21.4,.92,34);
  gradient(white,0xfff9f0,0xe6b99e,-.24,-.131);
  const lens=dab(open,ink,46*s,266,16.8,21.8,1.73,32);
  const dark=new T.Color(0x4e2223), maple=new T.Color(0x974623);
  const light=new T.Color(0xffae49), tint=new T.Color();
  paint(lens,(x,y)=>{
    const a=(x/unit-46*s)/16.8, b=(-y/unit-46)/21.8;
    return tint.lerpColors(maple,light,smoothstep(b+.39*a*a,.02,.79))
      .lerp(dark,Math.max(smoothstep(-b,-.1,.52),smoothstep(Math.hypot(a,b),.81,1)));
  });
  gradient(dab(open,ink,46*s,264,8.7,13,2.18,22),0x9a4b25,0x4e2421,-.292,-.221);
  dab(open,0xffbd69,46*s-.7,282,6.1,3.4,2.79);
  dab(open,0xffdc88,46*s+8.6,278,1.8,1.8,2.86);
  dab(open,0xfffdf4,46*s-5.9,257,3.85,4.3,2.94);
  line(open,0xb96849,s,2.74,[24,246,.3],[38,235,1.25],[53,234,1.4],[66,239,.18]);
  line(open,ink,s,3.14,[20,259,.28],[27,248,2.1],[39,243,3.5],[55,244,4.3],
    [68,253,4.05],[74,267,3.4],[72,277,.17]);
  line(open,ink,s,3.27,[60,246,1.2],[70,251,3.4],[78,249,.1]);
  line(open,ink,s,3.24,[69,259,2.3],[77,259,2.42],[83,255,.03]);
  line(shut,ink,s,1.9,[21,271,.27],[32,263,1.9],[50,261,3.1],[68,267,2.12],[76,274,.05]);
  line(shut,ink,s,1.96,[59,263,1.6],[67,264,1.9],[74,261,.1]);
  line(head,0xae603b,s,1.27,[21,221,.23],[35,212,2.3],[49,211,2.32],[61,216,.12]);
  for (const i of [0,1,2,3]) {
    const x=45+i*7.1;
    line(head,0xff8a7c,1,1.21,[x*s-2,303,.15],[x*s,299,1.27],[x*s+2,293,.29]);
  }
}

function face(head:T.Group) {
  const form=surface(head,milk,72,46,(u,v)=>{
    const a=(u-.5)*2*PI,y=240-111*sin(PI*(v-.5));
    const x=width(y)*radius(y)*sin(a);
    return v3(x,y,cos(a)>0 ? cheek(x,y) : chin(y)+161*radius(y)*cos(a));
  });
  const blush=new T.Color(0xff7767),cream=new T.Color(0xffecdc),apricot=new T.Color(0xffcaa9);
  const shade=new T.Color();
  paint(form,(x,y,z)=>{
    const a=(abs(x/unit)-57)/24,b=(y/unit+78)/13;
    return shade.lerpColors(cream,apricot,.57*smoothstep(-y,.44,.66))
      .lerp(blush,.73*exp(-a*a-b*b)*smoothstep(z,.28,.47));
  });
  for (const s of sides) {
    const ear=joint(head,...v3(116*s,279,8));
    ear.rotation.y=.94*s;
    oval(ear,0xffc39e,0,0,0,.098,.124,.062,-s*.33);
    oval(ear,0xf08c6b,0,0,.049,.059,.084,.021,-s*.35);
    oval(ear,0xffd2af,-.022*s,-.026,.063,.043,.049,.015);
    eyes(head,s);
  }
  dab(head,0xf69770,-.7,290,1.9,1.54,1.4);
  const smile=joint(head,0,0,0), laugh=joint(head,0,0,0);
  smile.userData.mouth="smile";
  laugh.userData.mouth="laugh";
  laugh.visible=false;
  // Broad smile when strolling. Close the lips to meet a glass.
  for (const [g,w,h] of [[smile,20.6,19],[laugh,22.7,25.8]] as const) {
    for(const [c,rise,depth] of [[0x8d372e,0,1.32],[0xff8579,1,2.15]]) {
      surface(g,c,28,6,(u,v)=>{
        const q=2*u-1, t=rise ? .79*q-.045 : q, x=w*t;
        const top=rise ? 309+h*(.33+.26*q*q) : 308+1.41*t*t;
        const bottom=309+h*(1-t*t)**.59-rise*1.16;
        const y=lerp(Math.min(top,bottom),bottom,v);
        return v3(x,y,cheek(x,y)+depth);
      },true);
    }
  }
  // Round cheeks with a broad, even patch of light over the painted features.
  const normal=new T.Vector3();
  head.traverse(mesh=>{
    if (!(mesh instanceof T.Mesh) || mesh.geometry instanceof T.SphereGeometry) return;
    const p=mesh.geometry.getAttribute("position"), n=mesh.geometry.getAttribute("normal");
    for(let i=0;i<p.count;i++){
      const front=smoothstep(p.getZ(i),.27,.55);
      normal.fromBufferAttribute(n,i);
      normal.x*=1-.48*front;
      normal.y=lerp(normal.y,.14,.84*front);
      normal.z+=.28*front;
      normal.normalize();
      n.setXYZ(i,normal.x,normal.y,normal.z);
    }
  });
}

// Draw broad locks rather than individual hairs. Colour along each section
// gives the edges a toasted tone and leaves a thin line of reflected light.
function lock(g:T.Group,knots:Lock[],base=honey,shine=straw,n=12) {
  const shape=loft(g,base,knots.map(([x,y,z,w,d])=>[...v3(x,y,z),w*unit,(d??w)*unit]),n);
  const toast=new T.Color(amber), mid=new T.Color(base), gloss=new T.Color(shine), tint=new T.Color();
  const length=shape.geometry.getAttribute("position").count/n-1;
  paint(shape,(_,y,_z,i)=>{
    const v=Math.floor(i/n)/length, angle=PI*2*(i%n)/n;
    const shade=.81*smoothstep(abs(cos(angle)),.63,1)+.36*smoothstep(v,.65,1);
    const glint=.75*exp(-(((y-.316+.06*cos(angle))/.056)**2))+.17*(1+sin(4*angle));
    return tint.lerpColors(mid,gloss,Math.min(1,glint)).lerp(toast,Math.min(.98,shade));
  });
  if (knots[1][3]<15) return;
  // Tapered streaks share the lock's curved cross sections, so glints travel
  // with the curls and survive the small portrait downsample.
  const pos=shape.geometry.getAttribute("position"), normal=shape.geometry.getAttribute("normal");
  const a=new T.Vector3(), b=new T.Vector3(), dir=new T.Vector3();
  const glint=(t:number,start:number,stop:number,w:number,color:number)=>{
    const first=Math.round(start*length), last=Math.round(stop*length);
    surface(g,color,1,last-first,(u,v)=>{
      const i=(first+Math.round(v*(last-first)))*n+Math.floor(t);
      const f=t%1+w*(u-.5)*sin(PI*v);
      a.fromBufferAttribute(pos,i).lerp(b.fromBufferAttribute(pos,i+1),f);
      a.addScaledVector(dir.fromBufferAttribute(normal,i),.002);
      return [a.x,a.y,a.z];
    },true);
  };
  glint(1.52,.08,.88,.148,0xe48743);
  glint(3.43,.12,.42,.205,0xffe59a);
  glint(2.65,.27,.43,.5,0xffefb4);
}

// Every groove runs from the nape or hairline towards the base of the knot.
// End the strands on a tilted plane clear of the cheeks and eyebrows.
function crown(head:T.Group) {
  const pole=new T.Vector3(.31,.77,-.53).normalize();
  const right=new T.Vector3().crossVectors(pole,new T.Vector3(0,0,1)).normalize();
  const up=new T.Vector3().crossVectors(pole,right), plane=new T.Vector3(0,-.92,1);
  const p=new T.Vector3(), tangent=new T.Vector3();
  const rim=(u:number,v:number):Point=>{
    const a=2*PI*u;
    tangent.copy(right).multiplyScalar(cos(a)).addScaledVector(up,sin(a));
    const k=plane.dot(pole), l=plane.dot(tangent);
    const limit=Math.atan2(l,k)+(l<0 ? 2*PI : 0)-Math.acos(.655/Math.hypot(k,l));
    const b=v*(limit+.229*tangent.x**2), bend=a+1.14*(1-v);
    p.copy(pole).multiplyScalar(cos(b)).addScaledVector(right,sin(b)*cos(bend)).addScaledVector(up,sin(b)*sin(bend));
    const r=1+(.015*cos(15*a)-.007*cos(30*a))*sin(b)-.041*smoothstep(v,.92,1);
    return v3(144*r*p.x,211-124*r*p.y,-14+128*r*p.z);
  };
  const form=surface(head,honey,150,24,rim,true);
  const light=new T.Color(0xffc576), dark=new T.Color(0xb56038), tint=new T.Color();
  paint(form,(_,y,z,i)=>{
    const a=2*PI*(i%151)/150;
    return tint.lerpColors(light,dark,Math.min(.9,.43*smoothstep(-y,-.2,.61)+.55*((1-cos(15*a))*.5)**6));
  });
}

function topknot(head:T.Group){
  const bun=joint(head,...v3(44,113,-66),"wiggle");
  bun.rotation.order="ZXY";
  bun.rotation.z=-.54;
  bun.rotation.x=-.56;
  bun.rotation.y=.41;

  // A coiled parting follows a single spiral over both faces of the bun.
  const bunMesh=surface(bun,honey,64,44,(u,v)=>{
    const a=2*PI*u, b=PI*(v-.5), t=a+12.4*b;
    const r=1+.05*cos(t)*cos(b)-.017*cos(2*t)*cos(b)+.034*cos(6*a)*cos(b);
    return [.427*r*cos(a)*cos(b),.335*r*sin(a)*cos(b)+.147,.328*r*sin(b)];
  });
  const glow=new T.Color(0xffdc91), dark=new T.Color(0xb55b38), light=new T.Color(0xfeb360), tint=new T.Color();
  paint(bunMesh,(_,y,z,i)=>{
    const a=2*PI*(i%65)/64,b=PI*(Math.floor(i/65)/44-.5), t=a+12.4*b;
    return tint.lerpColors(light,glow,.5+.44*cos(t+.67))
      .lerp(dark,.52*((1-cos(t))*.5)**3+.29*smoothstep(-y,-.22,.13));
  });
  lock(head,[[-29,105,57,5],[-60,91,69,10],[-69,56,60,9],[-51,36,40,7.1],[-28,40,27,4],[-22,52,28,.1]]);
  lock(head,[[87,138,-66,8],[133,159,-84,9],[151,159,-103,6],[162,147,-117,.3]]);
  lock(head,[[-64,114,-7,8],[-103,145,19,11],[-141,158,30,8],[-157,150,38,5],[-160,140,41,.1]]);
}

function fringe(head:T.Group) {
  lock(head,[[-16,109,45,14,18],[-72,130,79,37,26],[-113,176,78,40,32],[-135,229,65,23,19],[-126,266,56,13],[-103,282,71,.3]]);
  lock(head,[[-26,117,64,16,13],[-75,146,96,32,24],[-109,214,108,31,23],[-102,265,98,23,19],[-77,285,87,6],[-68,287,84,.2]]);
  lock(head,[[-20,115,68,14],[-52,158,115,29,20],[-71,212,128,20,16],[-92,250,111,10,12],[-89,266,105,.5]]);
  lock(head,[[-15,109,52,15],[44,120,81,31,23],[92,154,93,38,23],[112,216,79,33,21],[130,242,56,15],[148,240,41,.24]]);
  lock(head,[[-14,113,66,16],[11,137,111,31,22],[48,178,129,31,19],[73,220,115,20,16],[99,235,105,.2]]);
  lock(head,[[-17,114,81,8],[-17,160,129,25,19],[-13,212,149,22,16],[4,237,149,12,10],[27,247,141,.12]]);
  lock(head,[[-19,121,94,6],[-4,165,146,18,12],[11,198,153,13,10],[34,212,149,.2]],0xffbf6c);
  lock(head,[[-14,127,96,3],[-43,184,138,8],[-44,217,146,5],[-32,238,144,.15]]);
  lock(head,[[-117,172,31,6],[-154,209,29,8],[-169,250,23,5],[-149,276,13,.2]]);
  lock(head,[[111,151,16,6],[146,166,32,7],[158,201,37,6],[162,218,48,4],[147,234,64,.16]]);
  for(const s of sides) {
    lock(head,[[91*s,162,44,26,34],[113*s,187,60,26,38],[121*s,220,52,21,34],[115*s,256,41,13,17],[102*s,286,45,.17]]);
    lock(head,[[98*s,146,25,10],[133*s,172,41,12],[137*s,198,38,9],[154*s,217,23,4],[160*s,212,15,.19]]);
    const curl=joint(head,...v3(s*103,221,76),"wiggle");
    curl.userData.curl=true;
    // Offsets from the temple joint leave an open gap between the curl and chin.
    lock(curl,[[-4*s,202,-4,18],[3*s,257,2,21],[1*s,285,10,17],[-14*s,324,24,15],
      [4*s,353,20,11],[0,365,23,7],[-17*s,369,19,.14]],0xf6af5e,0xffdd94);
    lock(curl,[[3*s,252,-10,10],[13*s,293,-5,10],[27*s,314,-2,6],[25*s,329,0,3],[18*s,335,3,.22]]);
    lock(head,[[s*65,289,-76,7],[s*42,323,-58,9],[s*55,346,-42,5],[s*49,355,-41,.22]]);
  }
  lock(head,[[92,177,85,9],[97,218,108,21,16],[93,255,103,15,12],[84,279,100,7],[72,286,92,.28]]);
  lock(head,[[105,185,70,10],[118,212,87,16],[131,230,84,7],[148,225,73,.25]]);
}

function pin(head:T.Group) {
  const clip=joint(head,...v3(104,189,126));
  clip.rotation.set(-.14,.61,.11,"YXZ");
  const clasp=joint(clip,.079,.008,0);
  clasp.rotation.z=.28;
  oval(clasp,0x4e3558,0,0,0,.165,.072,.022);
  oval(clasp,0x9483c6,0,0,.009,.151,.049,.022);
  oval(clasp,0x684160,.039,0,.024,.079,.021,.012);
  for(let i=0;i<5;i++){
    const a=i*PI*.4;
    const x=-.069*sin(a),y=.069*cos(a);
    oval(clip,0x704559,x,y,.019,.061,.079,.025,a);
    oval(clip,0xfffdf6,x,y,.043,.05,.063,.039,a);
  }
  oval(clip,0xf09a2f,0,0,.08,.045,.045,.032);
  oval(clip,0xffdc55,-.005,.007,.088,.036,.034,.027);
}

export function bunHead() {
  const head=new T.Group();
  face(head);
  crown(head);
  topknot(head);
  fringe(head);
  pin(head);
  return head;
}
