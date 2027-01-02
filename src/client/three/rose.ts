import * as T from "three";
import { dollFace, dollInk } from "./cozyHeads";
import { joint, loft, oval } from "./snowHeads";
import { gradient, paint, surface } from "./sculpt";

const { spot, stroke, faceZ, streak } = dollInk;
const { PI, cos, sin, sqrt, exp, abs } = Math;
const { lerp, smoothstep } = T.MathUtils;
const ink = 0x422f42, mauve = 0x8b505e, rose = 0xce908e, blush = 0xffd7c7;
const sides = [-1,1];

// The iris is clipped against the eyelids, leaving a little silver crescent below.
function blueEye(head: T.Group, s: number) {
  const open = joint(head,0,0,0), closed = joint(head,0,0,0);
  open.userData = {eye:s, closed:false};
  closed.userData = {eye:s, closed:true};
  closed.visible = false;
  const x = .216, y = -.157, r = .095;
  const lids = (t:number) => {
    const a = sqrt(Math.max(0, 1-t*t)), h = y + .024*t;
    return [h - .086*a, h + .093*a];
  };
  const white = surface(open,0xfffcf6,32,9,(u,v) => {
    const t=2*u-1, [low,high]=lids(t);
    const a=s*(x+.142*t), b=lerp(low,high,v);
    return [a,b,faceZ(a,b)+.0035];
  }, s<0);
  gradient(white,0xfffeff,0xb39da9,y-.038,y+.091);
  const lens=surface(open,ink,28,17,(u,v)=>{
    const t=2*u-1, a=.21+r*t;
    const [low,high]=lids((a-x)/.142);
    const h=sqrt(Math.max(0,1-t*t))*.104;
    const b=lerp(Math.max(low,y+.02-h),Math.min(high,y+.02+h),v);
    return [a*s,b,faceZ(a,b)+.006];
  }, s<0);
  const deep = new T.Color(0x27314d), dusk = new T.Color(0x5973a2);
  const silver = new T.Color(0xbfe5ff), color = new T.Color();
  paint(lens,(a,b)=>{
    const dx=(a-s*.21)/r, dy=(b-y-.02)/.104;
    const rim=Math.hypot(dx,dy);
    const iris=.96*smoothstep(-dy+.12*cos(16*Math.atan2(dy,dx)),.01,.68);
    return color.lerpColors(dusk,silver,iris)
      .lerp(deep,Math.max(smoothstep(rim,.8,.99),smoothstep(dy,-.14,.46)));
  });
  gradient(spot(open,ink,s*.21,y+.019,.048,.059,.008,20,5),0x556396,0x221f36,y-.052,y+.042);
  spot(open,0xffffff,s*.21-.039,y+.044,.021,.019,.011);
  spot(open,0xe8fbff,s*.21+.05,y+.013,.009,.011,.012);
  spot(open,0xf1f4ff,s*.21+.007,y-.056,.021,.009,.011);
  spot(open,0xb9efff,s*.21-.049,y-.031,.008,.008,.012);
  stroke(open,ink,s,.014,[.074,-.181,0],[.104,-.116,.007],[.16,-.082,.013],
    [.238,-.061,.016],[.305,-.069,.019],[.345,-.103,.017],[.389,-.083,0]);
  stroke(open,ink,s,.015,[.27,-.061,.004],[.333,-.064,.009],[.362,-.043,0]);
  stroke(open,ink,s,.014,[.324,-.086,.01],[.35,-.121,.012],[.356,-.154,0]);
  stroke(open,0x9c6061,s,.012,[.271,-.226,0],[.326,-.197,.004],[.35,-.163,0]);
  stroke(open,0xb57267,s,.009,[.11,-.082,0],[.183,-.045,.004],[.253,-.033,0]);
  stroke(closed,ink,s,.009,[.086,-.154,0],[.153,-.187,.009],[.242,-.19,.012],[.321,-.16,.014],[.367,-.13,0]);
  stroke(closed,ink,s,.01,[.288,-.174,.004],[.334,-.17,.007],[.361,-.157,0]);
  stroke(head,0x985653,s,.006,[.108,.013,0],[.178,.044,.011],[.253,.056,.009],[.336,.033,0]);
  for(const i of [-1,0,1]){
    const u=.302+i*.032;
    stroke(head,0xee918a,s,.006,[u-.01,-.297,.001],[u,-.277,.003],[u+.007,-.265,0]);
  }
}

type Knot = [number,number,number,number,number?];

// Pigment, fibres and satin glints are baked into the same mesh as the lock.
function lock(g:T.Group,path:Knot[], dark=mauve, light=rose) {
  const w = Math.max(...path.map(p=>p[3]));
  const n = w>.095 ? 20 : w>.04 ? 12 : 7;
  const mesh = loft(g,light,path,n);
  const root = path[0][1], tip = path[path.length-1][1];
  const low = new T.Color(dark), mid = new T.Color(light), silk = new T.Color(blush), c = new T.Color();
  paint(mesh,(_,y,z,i)=>{
    const a = 2*PI*(i%n)/n;
    const depth = Math.min(1,Math.abs(y-root)/(Math.abs(root-tip)+.01));
    const strand = .093*sin(5*a+.6*depth)+.037*cos(9*a);
    const shine = exp(-(((y-.315+.026*cos(3*a))/.049)**2));
    const lit = .49+.28*sin(a)+strand+.12*cos(depth*4);
    return c.lerpColors(low,mid,lit).lerp(silk,.18*depth**3+shine*.57*(.27+.73*smoothstep(z,.13,.39)));
  });
  if (n===20) {
    streak(g,mesh,n,2.38,.34,0xb97778,.12,.93);
    streak(g,mesh,n,6.2,.24,0xe9afa3,.08,.76);
    if (tip < -.9) {
      streak(g,mesh,n,15.25,.19,0xd89993,.03,.93);
      streak(g,mesh,n,12.24,.315,0xa36a69,.14,.8);
    }
  }
}

function pin(head:T.Group) {
  const gem=joint(head,.526,.132,.438);
  gem.rotation.set(-.04,.58,-.24);
  const star = (r:number, z:number, gold:number) => {
    surface(gem,gold,8,1,(u,v)=>{
      const t=u*PI*2, w=(Math.round(8*u)%2 ? .37 : 1)*r;
      return [w*sin(t)*v,1.18*w*cos(t)*v,z+.035*(1-v)];
    });
  };
  star(.112,0,0x965124);
  star(.102,.009,0xffdb84);
  oval(gem,0xb2602f,0,0,.044,.043,.043,.014);
  oval(gem,0x6094d2,0,0,.054,.032,.032,.014);
  oval(gem,0xf8fbff,-.008,.014,.068,.009,.009,.003);
}

function hair(head:T.Group) {
  const cap=surface(head,rose,82,22,(u,v)=>{
    const a=(u-.5)*2*PI;
    const hairline=.39-1.77*smoothstep(abs(a),.52,1.43);
    const b=lerp(hairline,PI*.5,v), r=cos(b)*(1+.014*cos(13*a-.85*cos(b)));
    return [.632*r*sin(a),.086+.602*sin(b),-.047+.639*r*cos(a)];
  });
  const light=new T.Color(0xe0a598), dark=new T.Color(0x7a414c), c=new T.Color();
  paint(cap,(x,y,z)=>{
    const a=Math.atan2(x,z+.047);
    return c.lerpColors(dark,light,.18+.64*smoothstep(y,-.35,.69)+.086*cos(13*a-1+y));
  });

  // A pair of broad asymmetric sweeps leave a sliver of forehead between them.
  lock(head,[[-.165,.65,.112,.026],[-.207,.575,.361,.19,.09],[-.103,.414,.485,.208,.112],
    [.093,.226,.526,.17,.086],[.32,.12,.443,.108,.059],[.531,.113,.31,.008]]);
  lock(head,[[-.161,.654,.099,.018],[.027,.584,.35,.166,.105],[.235,.435,.409,.183,.095],
    [.417,.263,.337,.157,.082],[.518,.052,.327,.087,.072],[.532,-.16,.341,.035],[.45,-.265,.337,.001]],0xa96467,0xe5a69c);
  lock(head,[[-.16,.653,.13,.017],[-.312,.545,.33,.149,.107],[-.345,.333,.43,.191,.112],
    [-.364,.118,.453,.155,.087],[-.412,-.068,.383,.084,.061],[-.482,-.212,.303,.007]]);
  lock(head,[[-.201,.571,.345,.015],[-.26,.41,.535,.047,.021],[-.236,.228,.581,.033,.017],
    [-.252,.09,.566,.021],[-.347,-.043,.469,.001]],0xae6260,0xd99d94);
  lock(head,[[-.194,.544,.36,.01],[-.103,.303,.539,.016],[.03,.162,.551,.012],[.22,.078,.483,.001]],0x935760,0xd18a82);
  lock(head,[[-.176,.676,.07,.008],[.076,.636,.299,.02],[.31,.49,.389,.018],[.46,.33,.378,.002]],0xaa6064,0xf0b5a5);
  // Behind the shoulders the hair hangs from a separate joint. Several tapered
  // ribbons overlap to make a soft, uneven hem instead of a solid bell.
  const train = joint(head,0,0,0,"wiggle");
  train.userData.train = true;
  train.name = "rose-hair";
  for(let i=-5;i<=5;i++){
    const u=i/5, w=Math.cos(u*1.29), end=-1.62-.12*w+.122*cos(i*4.63);
    const dx=.064*sin(1.47*i);
    const x=sin(1.32*u);
    // Each section follows the curve of the scalp on the way down.
    lock(train,[
      [.07*x,.659,-.052-.083*w,.029,.036],
      [.279*x,.552,-.074-.307*w,.131,.104],
      [.465*x,.359,-.069-.481*w,.166,.113],
      [.556*x,.059,-.056-.535*w,.159,.118],
      [.545*x+dx*.24,-.279,-.087-.468*w,.146,.137],
      [.534*x+dx,-.667,-.123-.405*w,.154,.124],
      [.60*x-dx,-1.012,-.185-.401*w,.141,.105],
      [.668*x,-1.319,-.223-.404*w,.132,.091],
      [.62*x+dx,end+.14,-.253-.412*w,.076,.056],
      [.712*x+.125*sin(i*3.9),end,-.303-.391*w,.002]
    ],0x884d5d,i%2?0xd79691:0xd08f86);
  }
  for(const s of sides){
    const sweep=(a:Knot[])=>a.map(([x,y,z,w,d]):Knot=>[x*s,y,z,w,d]);
    lock(head,sweep([[.135,.614,.103,.033],[.36,.483,.226,.178,.14],[.515,.274,.172,.16,.153],
      [.563,.041,.136,.114,.129],[.581,-.239,.045,.106,.122],[.578,-.53,.067,.057],[.527,-.751,.07,.002]]));
    lock(train,sweep([[.41,.461,.046,.045],[.525,.236,.061,.102],[.577,-.107,.083,.107,.099],[.616,-.431,-.044,.122,.108],
      [.624,-.721,-.09,.133,.102],[.753,-1.106,-.095,.082],[.75,-1.375,-.152,.047],
      [.596,-1.55,-.108,.001]]),0x985461,0xcf8a88);
    lock(head,sweep([[.513,.253,.183,.053],[.521,.064,.218,.099,.115],[.524,-.203,.198,.088,.063],
      [.529,-.418,.216,.034],[.47,-.572,.113,.002]]),0x804958,0xb87277);
    const frame=joint(head,.491*s,.1,.343,"wiggle");
    lock(frame,sweep([[0,.206,-.06,.037],[-.002,.008,.05,.073,.049],[.009,-.188,.008,.068,.056],
      [-.065,-.396,.051,.052,.04],[-.121,-.551,.01,.033],[-.068,-.734,-.04,.029],
      [-.082,-.858,.05,.02],[-.184,-.941,.073,.001]]),0x98565d,0xe4a19a);
    lock(frame,sweep([[.047,.065,-.025,.018],[.057,-.173,-.012,.021],[.014,-.393,.014,.013],
      [.058,-.609,-.006,.007],[.126,-.72,-.04,.001]]),0x95565b,0xd79180);
    lock(head,sweep([[.218,.59,.174,.01],[.43,.48,.327,.021],[.617,.229,.288,.018],
      [.709,-.065,.174,.015],[.689,-.289,.068,.012],[.564,-.39,.044,.001]]));
    lock(train,sweep([[.593,-.133,-.03,.012],[.692,-.498,-.109,.021],[.773,-.829,-.15,.014],
      [.845,-1.046,-.203,.012],[.813,-1.312,-.22,.003]]));
    // A single flyaway turns back towards the skirt at the end of each wave.
    lock(train,sweep([[.36,.416,-.255,.005],[.567,.202,-.372,.018],[.552,-.213,-.432,.022],
      [.688,-.646,-.396,.02],[.621,-1.04,-.542,.016],[.738,-1.442,-.447,.008],[.641,-1.536,-.466,.001]]));
    lock(train,sweep([[.528,-.315,-.095,.035],[.598,-.709,-.065,.063],[.738,-1.124,.041,.041],
      [.815,-1.283,.098,.016],[.765,-1.37,.13,.002]]));
  }
  pin(head);
}

export function roseHead() {
  const head = dollFace(blueEye);
  hair(head);
  return head;
}
