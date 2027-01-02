import * as T from "three";
import { batch } from "./batch";
import { gradient, paint, surface } from "./sculpt";
import { loft, oval } from "./snowHeads";

const { sin, cos, PI } = Math;
const { lerp, smoothstep } = T.MathUtils;
const sides = [-1, 1];
const skin = 0xffdfce, pearl = 0xfffbf5, shade = 0xd9d4d8, ice = 0xb4c9e7;
const blue = 0x5a739c, ribbon = 0x809bc1, night = 0x30334e, brass = 0xe2ad61;
type Point = [number, number, number];

// A box pleat has a broad lit face and a narrow return fold. Cut the piping,
// hem and lining from the same panel, so they all follow the knees.
function pleatedSkirt() {
  const panels = new T.Group();
  const count = 14;
  const cut = (a: number, v: number, d = 0): Point => {
    const fall = 1 - v;
    const fold = cos(count*a - .38*fall);
    const flute = (.032*fold - .011*cos(2*count*a - .76*fall))*fall;
    const r = .277 + .30*fall**1.21 + flute + d;
    return [r*sin(a), .411 + .557*v + (.012*fold + .009*cos(5*a))*fall, .86*r*cos(a)];
  };
  const deep = new T.Color(0x24253f), light = new T.Color(0x60607f), color = new T.Color();
  // Cut contiguous strips to keep the piping flush even on a folded knee.
  for (const [start,end,tint,rows] of [[0,.049,night,1],[.049,.074,ice,1],[.074,.101,night,1],
      [.101,.113,pearl,1],[.113,1,night,8]]) {
    const strip = surface(panels,tint,8*count,rows,(u,v) => cut(2*PI*u,lerp(start,end,v)));
    if (tint===night) paint(strip,(x,y,z) => {
      const fold = cos(count*Math.atan2(x,z/.86) - .38*(.968-y)/.557);
      return color.lerpColors(deep, light, .44 + .32*fold + .18*smoothstep(y,.41,.95));
    });
  }
  surface(panels,0x201e35,8*count,6,(u,v) => cut(2*PI*u,v,-.016),true);
  surface(panels,night,8*count,1,(u,v) => cut(2*PI*u,0,lerp(-.016,0,v)));
  const skirt = batch(panels).children[0] as T.Mesh;
  const geo = skirt.geometry;
  const knees = sides.map(side => {
    const shape = geo.clone(), p = shape.getAttribute("position");
    for (let i=0;i<p.count;i++) {
      const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
      const front = smoothstep(x*side,-.129,.129) * smoothstep(z,-.055,.185);
      // Lift the panel above the kneecap but let the hem hang over the shin.
      const arch = smoothstep(y,.43,.693) * (1-smoothstep(y,.7,.939));
      const lift = front * Math.max(0,.958-y);
      p.setXYZ(i,x,y+.799*lift+.214*arch*front,z+.716*lift);
    }
    shape.computeVertexNormals();
    return shape;
  });
  geo.morphAttributes.position = knees.map(g => g.getAttribute("position"));
  geo.morphAttributes.normal = knees.map(g => g.getAttribute("normal"));
  geo.computeBoundingSphere();
  skirt.updateMorphTargets();
  return skirt;
}

function sailorBlouse(coat: T.Group) {
  gradient(loft(coat,pearl,[[0,.915,0,.224,.197],[0,1.046,0,.267,.212],
    [0,1.097,0,.295,.236],[0,1.278,0,.315,.24],[0,1.412,0,.31,.199],
    [0,1.51,0,.105,.101]],26,true),shade,pearl,1.018,1.34);
  oval(coat,skin,0,1.525,0,.114,.151,.106);
  gradient(loft(coat,night,[[0,.928,0,.308,.268],[0,.992,0,.291,.248],
    [0,1.062,0,.288,.241]],28,true),0x24263e,0x555573,.928,1.062);
  for (const s of sides) {
    for (const y of [.965,1.022]) oval(coat,brass,s*.109,y,.244,.02,.02,.011);
    // Tucks on either side of the buttons, bound in a gathered lace edging.
    surface(coat,0xe6d8cf,2,20,(u,v) => [
      s*(.138+.033*u+.006*cos(20*PI*v)),1.06+.223*v,.229-.009*u+.007*cos(20*PI*v),
    ],s<0);
    surface(coat,pearl,3,20,(u,v) => [
      s*(.134+.028*u+.004*cos(20*PI*v)),1.06+.223*v,.235-.009*u+.007*cos(20*PI*v),
    ],s<0);
    for (const x of [.037,.089,.135]) {
      surface(coat,pearl,4,4,(u,v) => [
        s*(x+.009*cos(PI*u)),1.053+.22*v,.243-.67*x*x+.009*sin(PI*u),
      ],s>0);
    }
    // The outer edge dips to a square point, then curls over the shoulder.
    const collar = (u:number,v:number,d:number):Point => [
      s*(.01+.266*u+.08*u*v),
      1.319+.184*u - v*(.026+.215*Math.min(1,u*1.5)-.191*Math.max(0,3*u-2)),
      .27-.268*u*u + .038*v+d,
    ];
    for (const [v,w,d,tint] of [[0,1,0,pearl],[.742,.149,.004,ribbon]]) {
      surface(coat,tint,12,4,(u,t)=>collar(u,v+w*t,d),s>0);
    }
    surface(coat,shade,12,2,(u,t)=>collar(u,1,-.025*t),s<0);
    surface(coat,shade,12,3,(u,t)=>collar(u,t,-.025),s<0);
    // Folded silk loops with a shaded recess and two swallowtail ribbons.
    for (const lining of [false,true]) {
      const loop = surface(coat,ribbon,18,5,(u,v) => {
        const a=2*PI*u, t=(1-cos(a))*.5, w=v*2-1;
        return [s*(.017+.149*t-.018*w*t-.009*w*w*t),1.261+.019*t+w*(.019+.032*t),
          .293-.039*t+(.043-.008*cos(PI*w)-(lining ? .005 : 0))*sin(a)];
      },(s<0)!==lining);
      gradient(loop,lining ? 0x344d7a : 0x486a9e,lining ? blue : 0xaed2ed,1.217,1.34);
    }
    const tail=(u:number,v:number,d:number):Point=>{
      const w=2*u-1;
      return [s*(.02+.061*(1-v)+w*(.04-.017*v)),1.119+.148*v+.022*w*(1-v),
        .269+.022*sin(PI*v)+.024*v+.009*w*w+d];
    };
    surface(coat,ribbon,6,6,(u,v)=>tail(u,v,0),s<0);
    surface(coat,blue,1,6,(u,v)=>tail(.945+u*.055,v,.003),s<0);
  }
  oval(coat,blue,0,1.267,.307,.046,.051,.033);
  // Raised four-point brass pin over a glass cabochon.
  const star = surface(coat,brass,16,2,(u,v) => {
    const a=2*PI*u;
    return [.052*sin(a)**3*v,1.267+.066*cos(a)**3*v,.367-.03*v];
  });
  gradient(star,0xb56c31,0xffde85,1.214,1.294);
  oval(coat,0x38588d,0,1.267,.366,.014,.014,.009);
  oval(coat,pearl,-.004,1.272,.374,.005,.005,.002);
  for (const y of [1.094,1.151,1.208]) oval(coat,brass,0,y,.243,.013,.013,.009);
}

function puffSleeves(sleeve:T.Group, hand:T.Group) {
  gradient(loft(sleeve,pearl,[[0,-.442,0,.081],[0,-.345,0,.117],[0,-.15,0,.137],
    [0,-.018,0,.144],[0,.075,0,.105],[0,.109,0,.006]],16,true),
    shade,pearl,-.39,.049);
  // The joint falls inside the lower sleeve so a bent arm never opens a gap.
  gradient(loft(hand,pearl,[[0,-.24,0,.09],[0,-.188,0,.124],[0,-.109,0,.129],
    [0,.006,0,.115],[0,.081,0,.072]],16,true),shade,pearl,-.226,-.064);
  loft(hand,pearl,[[0,-.288,0,.1],[0,-.194,0,.119]],16,true);
  loft(hand,ribbon,[[0,-.277,0,.104],[0,-.26,0,.108]],16,true);
  for (const y of [-.264,-.223]) oval(hand,brass,0,y,.11,.014,.014,.01);
  oval(hand,skin,0,-.322,.008,.072,.092,.061);
  oval(hand,skin,.062,-.333,.038,.031,.05,.031,.21);
  for (const i of [-1.5,-.5,.5,1.5]) {
    const y=-.42+i*i*.01;
    loft(hand,skin,[[.032*i,-.343,.019,.02],[.032*i,y+.021,.017,.019],
      [.03*i,y,.035,.017],[.029*i,y+.005,.049,.009]],7);
  }
}

function stockings(thigh:T.Group, boot:T.Group) {
  oval(thigh,skin,0,-.193,0,.111,.249,.112);
  oval(thigh,night,0,-.066,0,.135,.157,.132);
  oval(boot,skin,0,-.072,0,.096,.143,.099);
  gradient(loft(boot,pearl,[[0,-.382,0,.092],[0,-.249,0,.092],[0,-.16,0,.106],
    [0,-.119,0,.104]],16,true),shade,pearl,-.34,-.155);
  oval(boot,pearl,0,-.119,0,.109,.023,.109);

  oval(boot,0x181f36,0,-.422,.062,.136,.056,.218);
  gradient(loft(boot,night,[[0,-.428,.062,.132,.207],[0,-.39,.055,.14,.218],
    [0,-.36,.05,.137,.209],[0,-.316,.037,.116,.173]],18,true),
    0x24253e,0x555477,-.404,-.316);
  oval(boot,pearl,0,-.307,.056,.11,.075,.136);
  oval(boot,0x383950,0,-.36,.174,.132,.065,.103);
  // Mary Jane strap arches over the sock and meets the brass clasp.
  surface(boot,night,18,2,(u,v)=>{
    const a=(u-.5)*PI;
    return [.125*sin(a),-.333+.095*cos(a)-.014*v,.078+.058*v];
  },true);
  const clasp=oval(boot,brass,0,-.248,.115,.031,.014,.029);
  clasp.rotation.x=.265;
  oval(boot,0xffe8af,-.007,-.238,.125,.014,.008,.012);
}

export function roseBody() {
  const coat=new T.Group(), sleeve=new T.Group(), hand=new T.Group();
  const thigh=new T.Group(), boot=new T.Group();
  sailorBlouse(coat);
  puffSleeves(sleeve,hand);
  stockings(thigh,boot);
  return { coat, sleeve, hand, thigh, boot, skirt:pleatedSkirt() };
}
