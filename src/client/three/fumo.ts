import * as T from "three";
import { joint, loft, oval, part } from "./snowHeads";

type Vec = [number,number,number];
const { PI, sin, cos, sqrt, abs, pow } = Math;
const signs=[-1,1] as const;
const face=0xffd6c1, ink=0x2c2434, sky=0x9fd8e5, blue=0x69afc1, hem=0xfffcf1;
const royal=0x1e2c58, dress=0x2e4c94, dark=0x101c41, cherry=0xe33c52;
const sp=(v:number,e:number)=>Math.sign(v)*pow(abs(v),e);

// Pattern pieces are sewn onto the curved face instead of projecting onto flat cards.
function cloth(g:T.Group,color:number,n:number,m:number,pos:(u:number,v:number)=>Vec,flip=false) {
  const xyz:number[]=[], tri:number[]=[];
  for(let j=0;j<=m;j++) for(let i=0;i<=n;i++) {
    xyz.push(...pos(i/n,j/m));
    if(i===n||j===m) continue;
    const a=i+(n+1)*j,b=a+1,c=a+n+1,d=c+1;
    tri.push(...(flip?[a,c,b,b,c,d]:[a,b,c,b,d,c]));
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute("position",new T.Float32BufferAttribute(xyz,3));
  geo.setIndex(tri);
  geo.computeVertexNormals();
  return part(g,color,geo);
}
function pillow(g:T.Group,color:number,x:number,y:number,z:number,w:number,h:number,d:number,e=.8,n=24){
  const p=cloth(g,color,n,n/2,(u,v)=>{
    const a=2*PI*(u-.5),b=(v-.5)*PI;
    return [w*sp(sin(a)*cos(b),e),h*sp(sin(b),e),d*sp(cos(a)*cos(b),e)];
  });
  p.position.set(x,y,z);
  return p;
}
function thread(g:T.Group,color:number,r:number,pts:Vec[],steps=10) {
  const line=new T.CatmullRomCurve3(pts.map(p=>new T.Vector3(...p)));
  part(g,color,new T.TubeGeometry(line,steps,r,6));
  for(const p of [pts[0],pts[pts.length-1]]) oval(g,color,...p,r,r,r);
}
const zFace=(x:number,y:number)=>.103+.46*pow(Math.max(0,1-pow(abs(x)/.645,2.44)-pow(abs(y+.036)/.513,2.44)),1/2.44);
function stitch(g:T.Group,color:number,r:number,points:[number,number][],dz=.006) {
  thread(g,color,r,points.map(([x,y])=>[x,y,zFace(x,y)+dz]),8);
}
function eyes(g:T.Group,s:number) {
  const x0=.285*s,y0=-.082, z0=zFace(x0,y0);
  const e=joint(g,x0,y0,z0,"blink");
  function p(x:number,y:number,t:number):Vec {
    const a=x*s,b=y+x*.028;
    return [a,b,zFace(x0+a,y0+b)-z0+t];
  }
  const iris=(color:number,w:number,h:number,cy:number,top:number,z:number)=>{
    cloth(e,color,16,6,(u,v)=>{
      const x=2*u-1;
      return p(x*w,T.MathUtils.lerp(cy-h*sqrt(1-x*x),top,v),z);
    },s<0);
  };
  iris(0x292336,.144,.143,-.028,.102,.006);
  iris(0x26365e,.131,.135,-.022,.095,.011);
  iris(0x2e3c6b,.125,.116,-.033,.083,.014);
  const lid:Vec[]=[p(-.15,.098,.017),p(-.067,.101,.018),p(.072,.103,.018),p(.156,.102,.017)];
  thread(e,ink,.010,lid);
  const dot=oval(e,0xfffbf5,...p(-s*.069,.047,.026),.028,.029,.009);
  dot.rotation.y=.38*s;
  stitch(g,0x543947,.0055,[[s*.134,.133],[s*.224,.148],[s*.319,.15]]);
}
function hair(g:T.Group) {
  // Rounded bob, with a continuous soft zigzag edge cut into the front panel.
  const fringe=[[-1.58,-.47],[-1.29,-.362],[-1.09,-.313],[-.887,-.402],[-.79,-.237],
    [-.669,.004],[-.530,.207],[-.411,.325],[-.336,.254],[-.235,.076],[-.131,-.018],
    [.004,-.085],[.123,-.016],[.245,.099],[.343,.253],[.41,.327],
    [.536,.201],[.665,-.009],[.798,-.255],[.891,-.415],[1.082,-.316],[1.32,-.36],[1.58,-.48]];
  const edge=(t:number)=>{
    if(abs(t)>1.56)return -.502+.046*cos(t*4);
    let i=1; while(t>fringe[i][0])i++;
    const [l,a]=fringe[i-1],[r,b]=fringe[i];
    return T.MathUtils.lerp(a,b,(t-l)/(r-l));
  };
  const angles=[...new Set([...Array.from({length:65},(_,i)=>PI*(i/32-1)),...fringe.map(k=>k[0])])].sort((a,b)=>a-b);
  const point=(a:number,y:number,r:number):Vec=>{
    const bulge=Math.sqrt(Math.max(0,1-pow(Math.max(0,y-.044)/.593,2.14)));
    const f=(1+.045*Math.max(0,-y)*2)*bulge*r;
    return [.721*f*sin(a),y,-.012+(.634+.033*cos(a))*f*cos(a)];
  };
  const hairline=(u:number)=>angles[Math.round(u*(angles.length-1))];
  cloth(g,sky,angles.length-1,13,(u,v)=>{
    const a=hairline(u),bottom=edge(a),y=bottom+(.637-bottom)*sin(v*PI/2);
    return point(a,y,1);
  });
  cloth(g,blue,angles.length-1,2,(u,v)=>{
    const a=hairline(u);return point(a,edge(a)+.009*(1-v),.835+.165*v);
  });
  cloth(g,blue,angles.length-1,7,(u,v)=>{
    const a=hairline(u),bottom=edge(a)+.009;
    return point(a,bottom+(.569-bottom)*v,.835);
  },true);
  pillow(g,blue,0,-.046,-.105,.669,.557,.448,.86,32);
  // Two seams meet just under the knot, along the back of the stuffed bob.
  for(const s of signs) {
    const seam=(y:number)=>point(s*(PI-.27-.3*(.6-y)),y,1.002);
    const curve:Vec[]=[];
    for(let i=0;i<=18;i++) curve.push(seam(.56-.053*i));
    thread(g,0x85cbdf,.006,curve,24);
    for(let i=0;i<10;i++) {
      const y=.396-i*.078;
      thread(g,0xc2edff,.004,[seam(y),seam(y-.033)],2);
    }
    const side=joint(g,.52*s,.165,.19,"wiggle");
    loft(side,0x8fd1e1,[[s*-.047,.171,-.006,.009],[s*.096,-.011,.075,.106,.113],
      [s*.152,-.248,.084,.114,.103],[s*.185,-.408,.099,.081,.069],[s*.276,-.53,.086,.003]],12);
    loft(side,sky,[[s*-.17,.235,.046,.009],[s*-.016,.086,.202,.088,.072],
      [s*.053,-.167,.222,.104,.076],[s*.032,-.445,.197,.086,.046],[s*-.028,-.585,.177,.002]],14);
    // Short blanket stitches in the side panel.
    for(let i=0;i<5;i++) {
      const y=.021-i*.078;
      thread(g,0x81c2d0,.005,[point(s*1.74,y,1.002),point(s*1.74,y-.041,1.002)],2);
    }
  }
}
function headBow(g:T.Group) {
  const bow=joint(g,0,.374,-.481);
  bow.rotation.z=.019;
  for (const s of signs) {
    const loop=joint(bow,.069*s,0,0);
    loop.rotation.z=.204*s;
    loft(loop,royal,[[0,0,0,.074,.045],[s*.204,.026,0,.141,.086],[s*.433,.058,0,.234,.108],
      [s*.529,.075,0,.245,.105],[s*.591,.098,0,.226,.096],[s*.625,.11,0,.179,.077],[s*.634,.115,0,.08,.032]],20);
    loft(loop,dark,[[s*.039,.034,.043,.011],[s*.169,.064,.081,.031,.012],
      [s*.306,.111,.094,.015,.008],[s*.421,.139,.105,.002]],9);
    loft(loop,0x344272,[[s*.035,.008,.051,.001],[s*.209,-.015,.09,.018,.009],
      [s*.397,-.032,.098,.025,.01],[s*.48,-.057,.098,.002]],9);
    for(let i=0;i<5;i++) {
      const y=-.09+.061*i;
      const zp=(v:number)=>.108*sqrt(1-((v-.056)/.246)**2);
      thread(loop,0x465886,.0045,[[s*.505,y,zp(y)],[s*.505,y+.028,zp(y+.028)]],2);
    }
  }
  pillow(bow,0x182751,0,.027,-.017,.137,.142,.122,.66,20);
  for(const s of signs) {
    loft(bow,royal,[[s*.054,.016,-.026,.061,.045],[s*.177,-.115,-.095,.09,.046],
      [s*.383,-.251,-.071,.116,.044],[s*.548,-.313,-.017,.104,.035],[s*.609,-.33,.01,.014,.014]],10);
  }
}
export function fumoHead(){
  const g=new T.Group();
  pillow(g,face,0,-.036,.103,.645,.513,.46,2/2.44,48);
  hair(g);headBow(g);
  for(const s of signs) eyes(g,s);
  const smile=joint(g,0,0,0),laugh=joint(g,0,0,0);
  smile.userData.mouth="smile";
  laugh.userData.mouth="laugh";
  laugh.visible=false;
  stitch(smile,0x543337,.007,[[-.104,-.313],[-.074,-.329],[-.025,-.334],[.052,-.332],[.099,-.312]]);
  cloth(laugh,0x723544,20,4,(u,v)=>{
    const x=(2*u-1)*.106,y=-.31-.087*(1-(2*u-1)**2)*(1-v);
    return [x,y,zFace(x,y)+.008];
  });
  stitch(laugh,0xff9b9b,.012,[[-.047,-.36],[0,-.377],[.047,-.36]],.013);
  return g;
}
function wings(g:T.Group) {
  for(const s of signs) for (const [i,angle] of [.415,.008,-.455].entries()){
    const w=joint(g,s*.262,1.015,-.305);
    w.rotation.z=angle*s;
    w.rotation.y=.17*s;
    const len=i===1?.814:.74;
    loft(w,0x8dcfe6,[[0,0,0,.033],[s*.36,0,0,.069,.037],[s*.565,0,0,.092,.045],[s*len,0,0,.005]],6);
    loft(w,0xc3f6ff,[[s*.197,-.018,.029,.001],[s*.494,.011,.041,.031,.009],[s*(len-.015),.003,.006,.001]],6);
  }
}
function frock(g:T.Group){
  oval(g,dress,0,1.056,0,.411,.395,.356);
  wings(g);
  pillow(g,0x253f86,0,.643,-.115,.302,.173,.194,.73,24);
  const skirt=(a:number,v:number,r=1):Vec=>{
    const k=(.493-.145*v+.014*cos(10*a))*r;
    return [k*sin(a),.605+.453*v+.011*cos(10*a),k*.88*cos(a)];
  };
  cloth(g,dress,60,5,(u,v)=>skirt(u*2*PI,v));
  cloth(g,hem,60,2,(u,v)=>skirt(u*2*PI,.047+.046*v,1.006));
  cloth(g,hem,60,2,(u,v)=>skirt(u*2*PI,.115+.137*v*(1-abs(2*((u*15)%1)-1)),1.006));
  cloth(g,royal,60,2,(u,v)=>skirt(u*2*PI,0,.001+.999*v));
  for(const s of signs){
    oval(g,hem,.162*s,1.228,.236,.217,.109,.111,s*.29);
    const l=joint(g,0,1.124,.363);
    loft(l,cherry,[[0,.013,0,.037],[s*.107,.046,.01,.071,.033],[s*.18,.076,.002,.099,.039],[s*.202,.076,.001,.047,.031]],12);
    loft(l,0xcb2749,[[s*.026,0,0,.04],[s*.079,-.064,.008,.045,.024],[s*.118,-.15,.003,.054,.018]]);
    oval(g,hem,s*.146,.944,.323,.018,.018,.012);
  }
  pillow(g,0xf34759,0,1.134,.404,.065,.066,.041,.72,14);
}
export function fumoBody() {
  const coat=new T.Group(),sleeve=new T.Group(),hand=new T.Group(),thigh=new T.Group(),boot=new T.Group();
  frock(coat);
  pillow(sleeve,hem,0,-.109,0,.169,.196,.175,.81,20);
  oval(sleeve,0xe3e9ff,0,-.245,0,.139,.053,.145);
  pillow(hand,face,0,-.103,0,.124,.232,.133,.84,22);
  pillow(thigh,face,0,-.179,0,.141,.211,.14);
  pillow(boot,hem,0,-.173,0,.143,.25,.144,.82,18);
  oval(boot,hem,0,-.087,0,.162,.046,.157);
  pillow(boot,0x302b42,0,-.351,.061,.17,.129,.225,.78,20);
  pillow(boot,0x514460,0,-.426,.064,.17,.054,.219,.7,20);
  oval(boot,0x25243b,0,-.273,.103,.148,.034,.09);
  return { coat, sleeve, hand, thigh, boot };
}
