import * as T from "three";
import { batch } from "./batch";
import { joint, loft, oval, part } from "./snowHeads";
import { gradient, paint, surface } from "./sculpt";

type Point = [number, number, number];
const { PI, sin, cos, abs } = Math;
const { lerp, smoothstep } = T.MathUtils;
const sides = [-1, 1];
const ivory = 0xfff6e5, skin = 0xffddc5, tan = 0xd89984, hem = 0xe4b79e;
const violet = 0x8070a7, lilac = 0xbca1db, pale = 0xe4d1fe, trim = 0xffeff7;
const green = 0x587946, sage = 0x9dbc78, gold = 0xe7a038;
const bead = new T.SphereGeometry(1, 7, 5);

function stitch(g:T.Group,color:number,x:number,y:number,z:number,w:number,h:number,d:number,r=0) {
  const m=part(g,color,bead,x,y,z);
  m.scale.set(w,h,d);
  m.rotation.z=r;
  return m;
}

function daisy(g:T.Group, size:number) {
  for (let i=0;i<5;i++) {
    const a=i*2*PI/5;
    stitch(g,ivory,-size*.56*sin(a),size*.56*cos(a),0,size*.38,size*.51,size*.21,a);
  }
  stitch(g,gold,0,0,.17*size,size*.35,size*.35,size*.23);
  stitch(g,0xffdb72,-.08*size,.08*size,.35*size,size*.19,size*.19,size*.08);
}

// The underskirt peeks out beneath each box pleat. Keep lace, pockets and
// embroidery on the same curved surface so all layers travel with the knees.
function dress() {
  const skirt=new T.Group();
  const cut = (a:number,t:number,d=0):Point => {
    const p=cos(12*a+.22*t), fall=1-t;
    const r=.216+.344*fall**1.13+(.023*p-.009*cos(24*a))*fall+d;
    return [r*sin(a), .541+.62*t+(.013*p+.006*sin(5*a))*fall, .855*r*cos(a)];
  };
  const dark=new T.Color(0x785d9f), light=new T.Color(0xdcc2f3), tint=new T.Color();
  const silk=surface(skirt,lilac,96,10,(u,t)=>cut(2*PI*u,t));
  paint(silk,(x,y,z)=>{
    const a=Math.atan2(x,z/.855);
    return tint.lerpColors(dark,light,.533+.262*cos(12*a)-.15*cos(24*a)-.178*(1-smoothstep(y,.54,.62)));
  });
  surface(skirt,violet,96,5,(u,t)=>cut(2*PI*u,t,-.012),true);
  // Re-use the exact same pleats for the lining, including the scalloped
  // edge. A little piping under the edge closes the cloth even in profile.
  const frill=(u:number,v:number,d=0)=>{
    const a=2*PI*u,p=cos(32*a);
    const point=cut(a,lerp(-.138+.009*p,.028,v),-.034+.011*p*(1-v)+d);
    point[1]-=.009*cos(12*a)+.003*sin(5*a);
    return point;
  };
  for (const lining of [false,true]) {
    const petticoat=surface(skirt,ivory,160,4,(u,v)=>frill(u,v,lining?-.004:0),lining);
    gradient(petticoat,ivory,lining?0xffeddb:0xeac4af,.455,.532);
  }
  surface(skirt,0xffecdc,160,1,(u,v)=>frill(u,0,(v-1)*.004));
  surface(skirt,0xf3d3bd,160,1,(u,v)=>frill(u,.021+.047*v,.002));
  surface(skirt,0xffedcf,160,1,(u,v)=>frill(u,1,-.004*(1-v)),true);
  surface(skirt,0xa085bb,96,2,(u,v)=>cut(2*PI*u,-.032*(1-v),-.045*(1-v)));
  surface(skirt,violet,96,1,(u,v)=>cut(2*PI*u,0,(v-1)*.012));
  // A scalloped white chain with a pearl at the apex of each loop.
  for (const [base,curve] of [[.086,.011],[.116,.036]]) {
    surface(skirt,trim,240,1,(u,v)=>{
      const a=2*PI*u;
      return cut(a,base+.011*v+curve*cos(24*a),.007);
    });
  }
  for (let i=0;i<24;i++) {
    surface(skirt,trim,8,1,(u,v)=>{
      const k=2*PI*u;
      return cut(i*PI/12+.018*v*sin(k),.164+.016*v*cos(k),.009);
    });
  }
  const edge=(a:number)=>.241+.135*a**4;
  const apron=(a:number,t:number,d:number):Point=>{
    const p=cut(a,t,d);
    p[1]-=.011*cos(12*a+.22*t)*(1-t);
    return p;
  };
  const bib=surface(skirt,ivory,56,9,(u,v)=>{
    const a=2*u-1;
    return apron(a,lerp(edge(a),.96,v),.027);
  });
  gradient(bib,0xffefdb,ivory,.683,1);
  for (const [base,width] of [[0,.013],[.032,.006]]) {
    surface(skirt,hem,56,1,(u,v)=>{
      const a=2*u-1;
      return apron(a,edge(a)+base+v*width,.03);
    });
  }
  const flounce=surface(skirt,ivory,100,3,(u,v)=>{
    const a=2*u-1, p=cos(40*PI*u);
    return apron(a,edge(a)+.014-.108*(1-v)+.01*p,.021+.009*p*(1-v));
  });
  gradient(flounce,ivory,0xe8b99e,.654,.709);

  for (const s of sides) {
    // The top of each pocket turns down to make a soft scalloped cuff.
    const pocket=(u:number,v:number,d:number):Point=>{
      const x=2*u-1, t=.669+.028*x;
      return apron(s*(.561+.242*x),lerp(t-.197*Math.sqrt(Math.max(0,1-x**4)),t,v),d);
    };
    surface(skirt,0xd29072,26,5,(u,v)=>pocket(u,v,.036),s<0);
    surface(skirt,0xffeddb,26,5,(u,v)=>pocket(.056+.888*u,.125+.875*v,.04),s<0);
    for (const [color,y,d] of [[0xd99e88,.628,.044],[ivory,.643,.048]]) {
      surface(skirt,color,24,1,(u,v)=>apron(s*(.31+.5*u),y+.035*v+.059*(u-.5)+.008*cos(12*PI*u),d),s<0);
    }
    const petal=(color:number,a:number,t:number,w:number,h:number,r:number,d=.05)=>{
      surface(skirt,color,12,1,(u,v)=>{
        const x=cos(2*PI*u)*v*w, y=sin(2*PI*u)*v*h;
        return apron(s*(a+x*cos(r)-y*sin(r)),t+x*sin(r)+y*cos(r),d-.002*v);
      },s>0);
    };
    surface(skirt,green,16,1,(u,v)=>apron(s*(.126+.45*u),.334+.129*u**2+.009*v,.039),s<0);
    for (const [x,y,r] of [[.195,.366,-.54],[.242,.322,.2],[.332,.405,-.66],[.396,.356,.23]]) {
      petal(0x8fa94e,x,y,.069,.022,r);
    }
    for (let i=0;i<5;i++) {
      const a=i*2*PI/5+.35;
      petal(violet,.531+.066*cos(a),.462+.05*sin(a),.065,.043,a);
      petal(lilac,.531+.066*cos(a),.462+.05*sin(a),.057,.036,a,.054);
    }
    petal(gold,.531,.462,.034,.026,0,.057);
    for (const [a,t,w] of [[1.099,.256,.052],[1.29,.46,.045],[1.86,.281,.048],[2.29,.444,.056],[2.91,.258,.046]]) {
      surface(skirt,pale,12,1,(u,v)=>{
        const k=PI*2*u;
        return cut(s*(a+w*cos(k)**3*v),t+.79*w*sin(k)**3*v,.008);
      },s>0);
    }
  }
  const mesh=batch(skirt).children[0] as T.Mesh;
  const geo=mesh.geometry;
  const knees=sides.map(s=>{
    const shape=geo.clone(), p=shape.getAttribute("position");
    for (let i=0;i<p.count;i++) {
      const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
      const front=smoothstep(s*x,-.128,.128)*smoothstep(z,-.045,.163);
      const arch=smoothstep(y,.44,.68)*(1-smoothstep(y,.71,.972));
      const lift=front*Math.max(0,1-y);
      p.setXYZ(i,x,y+.64*lift+.151*arch*front,z+.755*lift);
    }
    shape.computeVertexNormals();
    return shape;
  });
  geo.morphAttributes.position=knees.map(g=>g.getAttribute("position"));
  geo.morphAttributes.normal=knees.map(g=>g.getAttribute("normal"));
  geo.computeBoundingSphere();
  mesh.updateMorphTargets();
  return mesh;
}

// Make a loop of double-faced ribbon on each side of a pinched knot. The back
// bow is tied around the belt and its tails follow the flare of the skirt.
function bow(g:T.Group, back:boolean) {
  const span=back?.199:.099, h=back?.065:.047;
  const deep=back?0x8974a5:0x59487d, light=back?0xe5cdf6:0xb196db;
  for (const s of sides) {
    for (const lining of [false,true]) {
      const loop=surface(g,violet,20,6,(u,v)=>{
        const a=2*PI*u, t=.5-.5*cos(a), w=2*v-1;
        return [s*span*(.124+t-.099*w*t-.088*w*w*t),
          h*(.3*t+w*(.41+.74*t)),(h*(.57-.121*cos(PI*w))-(lining?.005:0))*sin(a)-span*.174*t*t];
      },(s<0)!==lining);
      gradient(loop,lining?deep:violet,lining?violet:light,-h,h*.74);
    }
    const tie=(u:number,v:number,d:number):Point=>{
      const w=2*u-1, drop=back?.27:.126;
      return [s*span*(.1+.755*v-.14*v*v+(.32+.124*v)*w),
        -.002-drop*v+.033*w*v-.023*abs(w)*v,-.012+(back?.117:.011)*v+.017*cos(w*PI)+d];
    };
    gradient(surface(g,violet,10,6,(u,v)=>tie(u,v,0),s>0),light,deep,back?-.24:-.127,-.015);
    surface(g,violet,10,4,(u,v)=>tie(u,v,-.009),s<0);
    for (const edge of [0,.928]) surface(g,deep,1,6,(u,v)=>tie(edge+.072*u,v,.002),s>0);
  }
  oval(g,deep,0,0,0,.795*h,.86*h,.65*h);
  oval(g,back?lilac:0xa486c4,0,.003,.012,.701*h,.8*h,.69*h);
}

function blouse(coat:T.Group) {
  gradient(loft(coat,lilac,[[0,1.102,0,.214,.172],[0,1.202,0,.221,.176],
    [0,1.352,0,.264,.203],[0,1.434,0,.247,.178],[0,1.478,0,.108,.098]],24,true),
    violet,pale,1.148,1.46);
  loft(coat,skin,[[0,1.407,0,.098,.1],[0,1.508,.005,.082,.081],[0,1.66,.031,.082,.083],
    [0,1.707,.036,.087,.092]],18,true);
  oval(coat,ivory,0,1.451,0,.219,.063,.159);
  // White bib gathered into a narrow band. Its shoulder straps meet the
  // waistband at the back, leaving the centre seam of the blouse visible.
  surface(coat,ivory,32,6,(u,v)=>{
    const x=(u*2-1)*(.156+.028*v);
    return [x,1.159+.169*v+.018*cos(16*PI*u)*v**8,.192+.028*v-1.4*x*x+.003*cos(6*PI*u)];
  });
  for (const s of sides) {
    loft(coat,ivory,[[s*.142,1.168,.146,.033,.021],[s*.168,1.319,.174,.035,.021],
      [s*.196,1.436,.065,.037,.023],[s*.184,1.432,-.093,.035,.023],
      [s*.156,1.36,-.171,.033,.02],[s*.112,1.175,-.168,.033,.02]],10);
    for (const reverse of [false,true]) {
      const ruffle=surface(coat,ivory,60,3,(u,v)=>{
        const a=lerp(-.313,PI+.31,u),p=cos(24*PI*u);
        const r=.174+(.048+.018*p)*v-(reverse?.006:0);
        return [s*(.155+.055*sin(a)+(.067+.009*p)*v),1.25+.992*r*sin(a),r*cos(a)];
      },(s>0)!==reverse);
      gradient(ruffle,reverse?tan:hem,reverse?0xffe6cd:ivory,1.21,1.467);
    }
    for (const [color,x,w,d] of [[hem,.09,.024,.007],[ivory,.101,.016,.012]]) {
      surface(coat,color,1,24,(u,v)=>{
        const a=x+.033*v+w*u+.004*cos(12*PI*v);
        return [s*a,1.183+.157*v,.198+.03*v-1.33*a*a+d];
      },s<0);
    }
    // Paired round-ended collar leaves.
    oval(coat,ivory,s*.085,1.454,.106,.108,.044,.071,.251*s);
    oval(coat,ivory,s*.087,1.448,-.1,.104,.051,.069,.234*s);
    surface(coat,ivory,32,3,(u,v)=>{
      const x=.008+.166*u;
      return [s*x,1.388+.056*u+.036*v+.006*cos(16*PI*u),.203-.087*u*u+.007*sin(v*PI)];
    },s<0);
  }
  loft(coat,violet,[[0,1.18,-.18,.004],[0,1.347,-.204,.005],[0,1.426,-.182,.005]],6);
  gradient(loft(coat,ivory,[[0,1.123,0,.246,.218],[0,1.146,0,.244,.217],
    [0,1.189,0,.236,.211],[0,1.202,0,.239,.212]],28,true),hem,ivory,1.115,1.175);
  bow(joint(coat,0,1.39,.223),false);
  const sash=joint(coat,0,1.121,-.27);
  sash.rotation.y=PI;
  bow(sash,true);
}

// A leather strap with bound edges, draped over the shoulder and running
// diagonally across both faces of the apron.
function shoulderStrap() {
  const strap=new T.Group();
  const path=new T.CatmullRomCurve3([
    [.427,1.071,.186],[.319,1.082,.083],[.292,1.11,-.127],[.128,1.243,-.233],
    [-.062,1.352,-.212],[-.164,1.436,-.154],[-.151,1.503,.002],[-.159,1.466,.155],
    [-.114,1.373,.247],[-.036,1.254,.232],[.078,1.133,.241],[.238,1.036,.306],
  ].map(p=>new T.Vector3(...p)));
  for (const [color,shift,width,d] of [[green,0,.027,-.003],[green,0,.027,0],[sage,0,.02,.002],[0xc6d78a,-.014,.002,.004]]) {
    surface(strap,color,46,1,(u,v)=>{
      const p=path.getPoint(u),t=path.getTangent(u);
      const angle=lerp(1.04,0,smoothstep(u,.384,.525))+smoothstep(u,.597,1)*.88;
      const offset=shift+(2*v-1)*width;
      const wrap=1-smoothstep(u,0,.286);
      return [p.x+offset*cos(angle)*(1-wrap)+wrap*d,p.y+offset*sin(angle)+t.z*d,p.z-t.y*d+wrap*offset*.56];
    },d<0);
  }
  return batch(strap);
}

function bearPurse() {
  const bag=new T.Group();
  // Slightly squared corners and a deep gusset trimmed in dark piping.
  const section=(angle:number,rx:number,ry:number,z:number):Point=>{
    const arc=(x:number)=>Math.sign(x)*abs(x)**.68;
    return [rx*arc(sin(angle)),ry*arc(cos(angle))-.128,z];
  };
  const outline=[[.003,.003,-.069],[.128,.126,-.06],[.15,.144,-.032],[.157,.15,.019],
    [.149,.142,.052],[.136,.127,.067],[.106,.099,.074],[.002,.002,.078]];
  const bagFace=surface(bag,sage,36,outline.length-1,(u,v)=>{
    const [rx,ry,z]=outline[Math.round(v*(outline.length-1))];
    return section(u*2*PI,rx,ry,z);
  },true);
  gradient(bagFace,0x668957,0xbfd382,-.269,.02);
  for (const [rx,ry,z] of [[.151,.145,.047],[.155,.149,-.014]]) {
    surface(bag,green,36,5,(u,v)=>{
      const a=PI*2*v;
      return section(PI*2*u,rx+.006*cos(a),ry+.006*cos(a),z+.006*sin(a));
    },true);
  }
  const brown=0x914c28, biscuit=0xf1b562;
  const bear=joint(bag,0,-.11,.076);
  for (const s of sides) {
    const ring=part(bag,gold,new T.TorusGeometry(.021,.006,6,12),s*.114,.015,0);
    ring.rotation.y=s*.41;
    oval(bag,green,s*.12,-.026,.013,.02,.038,.029);
    oval(bear,brown,s*.063,.041,0,.032,.032,.012);
    oval(bear,biscuit,s*.063,.041,.009,.024,.025,.01);
    oval(bear,brown,s*.063,.041,.016,.012,.013,.005);
    daisy(joint(bag,s*.087,-.196,.076),.025);
    stitch(bag,ivory,s*.115,-.166,.072,.006,.007,.005);
    stitch(bag,ivory,s*.055,-.212,.076,.006,.006,.005);
  }
  oval(bear,brown,0,0,.009,.083,.072,.015);
  oval(bear,biscuit,0,0,.016,.073,.062,.018);
  oval(bear,ivory,0,-.016,.034,.032,.026,.009);
  stitch(bear,0x663528,0,-.009,.043,.01,.007,.004);
  for (const s of sides) {
    stitch(bear,0x593023,s*.031,.008,.034,.008,.01,.004);
    stitch(bear,0x673529,s*.007,-.021,.043,.009,.003,.002,s*.46);
  }
  return batch(bag);
}

function puffSleeve(sleeve:T.Group, hand:T.Group) {
  // Panels gathered at the cuff, with tiny stars sewn into the high points.
  const cloth=(a:number,t:number,d=0):Point=>{
    const r=.084+.052*sin(PI*t)+.005*cos(8*a)+d;
    return [r*sin(a),-.205+.253*t,r*cos(a)];
  };
  gradient(surface(sleeve,lilac,32,8,(u,v)=>cloth(2*PI*u,v)),violet,pale,-.199,.068);
  oval(sleeve,lilac,0,.013,0,.106,.078,.104);
  for (let i=0;i<12;i++) {
    surface(sleeve,trim,12,1,(u,v)=>{
      const a=2*PI*u;
      return cloth(i*PI/6+.122*v*cos(a)**3,.52+.193*cos(i*PI)+.074*v*sin(a)**3,.002);
    },true);
  }
  oval(sleeve,ivory,0,-.195,0,.113,.048,.112);
  for (const lining of [false,true]) {
    const frill=surface(sleeve,ivory,60,3,(u,v)=>{
      const a=PI*2*u,r=.098+.031*(1-v)+.012*cos(10*a)-(lining?.004:0);
      return [r*sin(a),-.241+.057*v+.009*cos(10*a),r*cos(a)];
    },lining);
    gradient(frill,lining?hem:ivory,lining?tan:hem,-.233,-.187);
  }
  loft(sleeve,skin,[[0,-.402,0,.021],[0,-.374,0,.055],[0,-.34,0,.068],[0,-.256,0,.072],
    [0,-.186,0,.075]],14,true);
  gradient(loft(hand,skin,[[0,-.317,.006,.042,.034],[0,-.244,0,.048,.047],
    [0,-.121,0,.066,.066],[0,-.011,0,.066,.066],[0,.037,0,.044,.044]],16,true),
    0xffddbf,0xffe4cc,-.294,-.16);
  oval(hand,skin,0,-.32,.013,.083,.091,.054);
  oval(hand,skin,.074,-.326,.037,.031,.064,.033,.538);
  for (const i of [-1.5,-.5,.5,1.5]) {
    const tip=-.463+.014*i*i-.003*i;
    loft(hand,skin,[[.036*i,-.34,.016,.019],[.041*i,-.388,.021,.022],[.046*i,tip+.026,.028,.021],
      [.047*i,tip+.009,.039,.017],[.047*i,tip,.044,.006]]);
  }
}

function stockings(thigh:T.Group, boot:T.Group) {
  // A rounded end on the thigh fills the joint through a full knee bend.
  gradient(loft(thigh,skin,[[0,-.48,0,.019],[0,-.46,0,.064],[0,-.428,0,.084],
    [0,-.395,0,.09],[0,-.267,0,.104],[0,-.104,0,.115],[0,.046,0,.106]],16,true),skin,0xf7af89,-.398,-.16);
  oval(thigh,violet,0,-.057,0,.121,.129,.121);
  gradient(loft(boot,ivory,[[0,-.369,0,.076],[0,-.254,0,.073],
    [0,-.117,0,.092],[0,-.05,0,.098]],18,true),ivory,0xf5d8c7,-.127,-.047);
  oval(boot,hem,0,-.049,0,.098,.014,.098);
  surface(boot,ivory,60,2,(u,v)=>{
    const a=2*PI*u, r=.099+.002*cos(a*12);
    return [r*sin(a),-.068+.027*v+.005*cos(a*12),r*cos(a)];
  });

  // Closed toe, open instep and a narrow leather strap over the sock.
  oval(boot,0x633d38,0,-.44,.056,.119,.038,.196);
  gradient(loft(boot,0x965842,[[0,-.461,.056,.107,.172],[0,-.45,.056,.119,.195],
    [0,-.416,.056,.121,.199]],24,true),0x754237,0xab6a4b,-.456,-.413);
  // Sweep the top edge inward over the toes, leaving the sock visible at
  // the instep. This is one continuous shell from heel to toe cap.
  const shoe=(a:number,v:number,d=0):Point=>{
    const front=smoothstep(cos(a),-.125,.97), top=v**3;
    const w=.119+.003*sin(PI*v)-(.019+.008*front)*top+d;
    const length=.195-(.035+.041*front)*top+d;
    const arch=.081-.024*cos(a)+.052*front;
    return [w*sin(a),-.422+v*arch,.056+length*cos(a)];
  };
  gradient(surface(boot,violet,40,10,(u,v)=>shoe(2*PI*u,v)),violet,0xd3bdf8,-.431,-.298);
  surface(boot,violet,40,2,(u,v)=>shoe(2*PI*u,.933+.067*v,.002));
  surface(boot,violet,40,3,(u,v)=>shoe(2*PI*u,v,-.009),true);
  surface(boot,violet,40,1,(u,v)=>shoe(2*PI*u,1,.002-.011*v));
  oval(boot,ivory,0,-.358,.032,.102,.089,.155);
  const strap=(u:number,v:number,d=0):Point=>{
    const a=(u-.5)*PI;
    return [(.109+d)*sin(a),-.367+(.116+d)*cos(a)-.013*v,.031+.055*v];
  };
  surface(boot,0x735e92,22,4,(u,v)=>strap(u,v),true);
  surface(boot,lilac,22,4,(u,v)=>strap(u,.13+.74*v,.002),true);
  const shoeFlower=joint(boot,-.060,-.289,.119);
  shoeFlower.rotation.set(-.29,-.24,0);
  daisy(shoeFlower,.044);
  const sockFlower=new T.Group();
  const blossom=joint(sockFlower,-.055,-.054,.086);
  blossom.rotation.y=-.602;
  daisy(blossom,.045);
  return batch(sockFlower);
}

export function bunBody() {
  const coat=new T.Group(), sleeve=new T.Group(), hand=new T.Group();
  const thigh=new T.Group(), boot=new T.Group();
  blouse(coat);
  puffSleeve(sleeve,hand);
  const sockFlower=stockings(thigh,boot);
  return {coat, sleeve, hand, thigh, boot, sockFlower, skirt:dress(), purse:bearPurse(), strap:shoulderStrap()};
}

// Curl the four fingers around the leash. Keep the wrist joint and palm
// unchanged so the loop stays put as the fingers relax at the table.
export function gripLoop(hand:T.Group) {
  const palm=hand.children[0] as T.Mesh;
  const geo=palm.geometry, closed=geo.clone(), p=closed.getAttribute("position");
  for(let i=0;i<p.count;i++) {
    const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
    const t=smoothstep(-y,.342,.435), a=Math.max(0,-y-.353)*24;
    const r=.042-(z-.021);
    p.setXYZ(i,x*(1-.3*t),a>0 ? -.353-r*sin(a) : y,z+.006*t+r*(1-cos(a)));
  }
  closed.computeVertexNormals();
  geo.morphAttributes.position=[closed.getAttribute("position")];
  geo.morphAttributes.normal=[closed.getAttribute("normal")];
  geo.computeBoundingSphere();
  palm.updateMorphTargets();
}
