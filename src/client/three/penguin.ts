import * as T from "three";
import { joint, loft, oval } from "./snowHeads";
import { gradient, paint, surface } from "./sculpt";
import { plushFace, seam, sides, smooth } from "./plushFace";

const { PI, sin, cos, abs, exp } = Math;
const navy=0x192639, slate=0x405778, down=0xfff8e6;
const scarlet=0xc22d38, wine=0x821634, gold=0xffb137;

// A satsuma balanced on the crown. The leaves and the fruit share one moving joint.
function satsuma(head:T.Group) {
  const g=joint(head,.048,.54,.012,"wiggle");
  g.name="satsuma";
  g.rotation.z=-.14;
  const peel=surface(g,gold,36,18,(u,v)=>{
    const a=u*2*PI,b=PI*(v-.5);
    const r=.209*cos(b)*(1+.013*cos(9*a));
    return [r*sin(a),.141+.176*sin(b)-.023*exp(-((r/.055)**2)),r*cos(a)];
  });
  gradient(peel,0xe75912,0xffad27,.005,.255);
  oval(g,0xffdb7b,-.092,.237,.139,.04,.019,.014,.6).rotation.y=-.45;
  oval(g,0xffe28d,-.04,.254,.146,.011,.012,.008);
  for (const side of sides) {
    const blade=joint(g,0,.31,0);
    blade.rotation.set(.16,side*.38,-side*(side===1?1.34:.94));
    if(side<0)blade.scale.setScalar(.68);
    gradient(loft(blade,0x60a343,[[0,0,0,.012],[0,.084,.02,.063,.023],
      [-.014,.155,.017,.059,.021],[.01,.26,-.029,.002]],12),0x316e3d,0xa4cc54,.02,.22);
    seam(blade,0xc4d96c,.004,[[0,0,.01],[0,.087,.044],[-.013,.153,.039],[-.006,.203,.014]],7);
  }
  oval(g,0x687131,0,.307,0,.052,.021,.054);
  oval(g,0x594330,0,.327,0,.016,.036,.018,-.18);
}

export function penguinHead() {
  const head=new T.Group();
  const face=plushFace(head,{w:.706,h:.571,d:.607,y:0,z:0,power:2.22,taper:.082,
    base:navy,crown:slate,blush:0});
  // Trace one continuous heart-shaped bib, conforming to the skull even in profile.
  const side=[[0,.13],[.126,.248],[.27,.294],[.404,.259],[.499,.17],[.578,.046],
    [.632,-.107],[.611,-.232],[.532,-.329],[.363,-.426],[.171,-.49],[0,-.51]];
  const edge=new T.CatmullRomCurve3([...side,...side.slice(1,-1).reverse().map(([x,y])=>[-x,y])]
    .map(([x,y])=>new T.Vector3(x,y,0)),true);
  const mask=surface(head,down,96,20,(u,v)=>{
    const p=edge.getPoint(u),x=v*p.x,y=-.132+(p.y+.132)*v;
    return [x,y,face.front(x,y)+.0055];
  });
  const ivory=new T.Color(down), peach=new T.Color(0xff8384), cheek=new T.Color();
  paint(mask,(x,y)=>{
    const r=((abs(x)-.423)/.119)**2+((y+.186)/.079)**2;
    return cheek.lerpColors(ivory,peach,.85*exp(-r)).multiplyScalar(.86+.14*smooth(y,-.51,-.24));
  });
  face.eyes({x:.269,y:-.064,rx:.098,ry:.116,iris:0x956344,rim:0x241d2b});
  for(const s of sides) {
    face.stroke(head,0x503746,[[.219,.114,.001],[.256,.131,.012],[.292,.127,.009],[.306,.121,.001]],.013,s);
    for(const t of [-1,1])face.patch(head,0xffbaba,s*.428+t*.018,-.178,.005,.019,.01,-.37,8,2);
  }
  // Separate mandibles let the beak open without stretching the face.
  for(const open of [false,true]) {
    const bill=face.mouth(open?"laugh":"smile");
    const lower=joint(bill,0,-.171,.607);
    lower.rotation.x=open ? .51 : .03;
    oval(lower,0xe36a20,0,-.015,.036,.101,.044,.09);
    if(open) {
      oval(bill,0x722b28,0,-.205,.639,.091,.06,.054);
      oval(bill,0xff8378,0,-.23,.675,.057,.029,.024);
    }
    oval(bill,0x863426,0,-.169,.657,.112,.015,.075);
    const top=loft(bill,gold,[[0,-.167,.645,.089,.077],[0,-.155,.649,.12,.095],
      [0,-.126,.634,.105,.088],[0,-.094,.608,.049,.045],[0,-.09,.605,.013,.017]],22,true);
    gradient(top,0xff8d17,0xffd759,-.168,-.101);
    oval(bill,0xffef9a,-.036,-.124,.716,.021,.008,.006,.26);
  }
  satsuma(head);
  return head;
}

function scarf(coat:T.Group) {
  // Slightly slanted overlapping rolls. The second turn covers the ends of the knot.
  for(const upper of [false,true]){
    const roll=surface(coat,scarlet,96,12,(u,v)=>{
      const a=u*2*PI,b=v*2*PI;
      const r=.461+.109*cos(b)+.0035*sin(64*a);
      return [sin(a)*r,(upper?1.259:1.175)+.104*sin(b)+sin(a)*(upper?-.068:.023),cos(a)*r*.94];
    });
    gradient(roll,wine,upper?0xff6060:0xe73741,upper?1.163:1.072,upper?1.338:1.225);
  }
  // Pairs of knitted loops follow the upper turn all the way around the neck.
  for(let i=0;i<30;i++){
    const a=i*PI/15;
    const pair=joint(coat,.57*sin(a),1.259-.068*sin(a),.57*cos(a)*.94);
    pair.rotation.y=a;
    for (const s of sides) surface(pair,0xffcc96,3,1,(u,v)=>{
      const x=(u-.5)*.042, y=(v-.5)*.015;
      return [s*.011+s*(.54*x-.842*y),.004+.842*x+.54*y,.006];
    },s<0);
  }
  const end=joint(coat,-.276,1.2,.44);
  end.rotation.z=-.24;
  const knit=loft(end,scarlet,[[0,-.575,.077,.1,.04],[0,-.516,.078,.121,.044],
    [.012,-.32,.082,.114,.048],[0,-.14,.041,.129,.055],[0,0,0,.095,.046]],16,true);
  const warm=new T.Color(0xf44542),shadow=new T.Color(wine),cream=0xffde99,thread=new T.Color();
  paint(knit,(x,y)=>thread.lerpColors(warm,shadow,.5*abs(x)/.13+.23*smooth(y,-.21,0)));
  for (const y of [-.51,-.447]) oval(end,cream,0,y,.083,.123,.026,.049);
  for(let i=-2;i<=2;i++)oval(end,0xe5373b,i*.047,-.591,.084,.022,.062,.028,i*.044);
  oval(end,0xe53641,.012,-.035,.025,.159,.139,.109,.28);
  // A little six-arm snowflake pin in warm enamel.
  const pin=joint(end,0,-.027,.126);
  pin.rotation.z=.2;
  for(let i=0;i<6;i++){
    const arm=joint(pin,0,0,0);
    arm.rotation.z=i*PI/3;
    oval(arm,down,0,.047,.009,.011,.058,.008);
    for(const s of sides)oval(arm,down,.014*s,.067,.01,.009,.024,.006,-s*.84);
  }
  oval(pin,gold,0,0,.02,.024,.024,.011);
}

export function penguinBody(){
  const coat=new T.Group(), sleeve=new T.Group(), hand=new T.Group(), thigh=new T.Group(), boot=new T.Group();
  const belly=loft(coat,navy,[[0,.128,0,.045],[0,.186,.01,.365,.292],[0,.336,.015,.541,.464],
    [0,.64,.02,.614,.526],[0,.93,0,.556,.504],[0,1.249,0,.39,.375],[0,1.33,0,.12]],48,true);
  const blue=new T.Color(0x304560), white=new T.Color(down), soft=new T.Color();
  paint(belly,(x,y,z)=>{
    const border=(x/.451)**2+((y-.7)/.635)**2;
    return soft.lerpColors(blue,white,z>0?1-smooth(border,.92,1.04):0).multiplyScalar(.72+.28*smooth(y,.126,.64));
  });
  scarf(coat);
  // Broad shoulders lead into flat, tapered flippers. The wrist stays articulated for drinks.
  oval(sleeve,navy,0,-.063,0,.082,.144,.135);
  const fin=loft(hand,navy,[[0,-.47,-.063,.004,.007],[0,-.432,-.055,.048,.086],
    [0,-.262,-.026,.09,.166],[0,-.035,0,.112,.218],[0,.159,0,.115,.211],
    [0,.29,0,.091,.156],[0,.359,0,.023,.048]],22,true);
  gradient(fin,0x516989,0x202f48,-.47,.19);
  oval(thigh,navy,0,-.074,.012,.142,.169,.135);
  oval(boot,0xe37821,0,-.118,0,.11,.126,.117);
  oval(boot,0xf29625,0,-.19,.068,.188,.095,.225);
  for(const n of [-1,0,1]) {
    const toe=oval(boot,gold,n*.107,-.199,.19-.034*n*n,.098,.085,.151);
    toe.rotation.y=n*.25;
  }
  return {coat,sleeve,hand,thigh,boot};
}

export function penguinTail() {
  const tail=new T.Group();
  for(const s of [-1,0,1]){
    oval(tail,navy,.076*s,-.011,-.195,.109,.08,s ? .182 : .222).rotation.set(.38,s*.27,0);
  }
  return tail;
}
