// Adapted from Avalon-Rose-Rigged (MIT).
import * as T from "three";
import { joint, loft, oval, part } from "./snowHeads";
import { batch } from "./batch";
import { gradient, paint, surface } from "./sculpt";

const skin=0xffe1d1, pearl=0xfffaf6, ink=0x412e39, tea=0xbc817b, navy=0x343957;
const sides=[-1,1];
type Point=[number,number,number];
type Lock=[number,number,number,number,number?];
const {sin,cos,sqrt,PI}=Math;

// Paint on the rounded face. Keep antialiased silhouettes at every angle.
export function zAt(x:number,y:number){
  return .096+.491*sqrt(Math.max(0,1-(x/.56)**2-((y+.044)/.529)**2));
}

function dot(g:T.Group,c:number,x:number,y:number,w:number,h:number,d:number,n=18,m=3){
  return surface(g,c,n,m,(u,v)=>{
    const a=x+w*sin(2*PI*u)*v,b=y+h*cos(2*PI*u)*v;
    return [a,b,zAt(a,b)+d];
  });
}

function line(g:T.Group,c:number,s:number,pts:Point[],d:number){
  const path=new T.CatmullRomCurve3(pts.map(p=>new T.Vector3(...p)));
  surface(g,c,pts.length*4,2,(u,v)=>{
    const p=path.getPoint(u),t=path.getTangent(u),r=(2*v-1)*p.z;
    const x=(p.x-t.y*r)*s,y=p.y+t.x*r;
    return [x,y,zAt(x,y)+d];
  },s<0);
}

function eyes(g:T.Group,s:number){
  const e=joint(g,0,0,0),shut=joint(g,0,0,0);
  e.userData={eye:s,closed:false};shut.userData={eye:s,closed:true};shut.visible=false;
  const x=.224*s,y=-.181;
  const white=surface(e,pearl,26,7,(u,v)=>{
    const r=u*2-1,a=s*(.237+r*.149),b=y+.018*r+sqrt(1-r*r)*(.201*v-.106);
    return [a,b,zAt(a,b)+.004];
  },s<0);
  gradient(white,pearl,0xbfb8c3,y,y+.095);
  dot(e,0x403948,x,y-.003,.098,.107,.007,32,5);
  const iris=dot(e,pearl,x,y-.008,.087,.096,.009,32,9);
  gradient(iris,0xbfd5f4,0x383952,y-.096,y+.066);
  dot(e,0x43405a,x,y+.009,.046,.062,.012);
  dot(e,0x686686,x,y-.016,.032,.033,.014);
  dot(e,0xffffff,x+.036,y+.041,.022,.021,.016);
  dot(e,0xfff3ee,x-.046,y-.056,.012,.011,.017);
  dot(e,0xf5faff,x+.021,y-.077,.007,.008,.018);
  line(e,ink,s,[[.081,-.199,.001],[.124,-.133,.009],[.211,-.089,.016],[.318,-.091,.018],[.375,-.123,.021],[.41,-.097,.001]],.023);
  line(e,ink,s,[[.38,-.126,.015],[.377,-.184,.003],[.325,-.251,.001]],.022);
  for(let j=0;j<2;j++)line(e,ink,s,[[.316+j*.03,-.1-j*.011,.008],[.348+j*.029,-.08-j*.011,.005],[.36+j*.032,-.055-j*.01,.001]],.022);
  line(e,0x7e5658,s,[[.119,-.11,.001],[.222,-.053,.004],[.32,-.06,.001]],.009);
  line(shut,ink,s,[[.095,-.185,.002],[.216,-.215,.011],[.349,-.192,.016],[.401,-.147,.001]],.013);
  line(g,0x996356,s,[[.093,.027,.002],[.179,.067,.013],[.282,.077,.011],[.359,.046,.001]],.009);
  for(let k=0;k<3;k++)line(g,0xf29a90,s,[[.286+.027*k,-.329,.001],[.294+.027*k,-.311,.004],[.302+.027*k,-.29,.001]],.01);
}

function lock(g:T.Group,c:number,pts:Lock[],n=12){
  const mesh=loft(g,c,pts,n);
  const base=new T.Color(c),low=new T.Color(0x784138),hi=new T.Color(0xffd1bc),tone=new T.Color();
  paint(mesh,(_,y,z,i)=>{
    const t=(i%n)/n;
    const gloss=.24*Math.exp(-((y-.35)**2)/.031)+.11*Math.pow(Math.abs(cos(2*PI*t+.65)),10);
    return tone.copy(base).lerp(low,.17*(1-Math.min(1,y+.65))+.09*Math.max(0,-z)).lerp(hi,gloss);
  });
}

function hair(g:T.Group){
  oval(g,0xba7e73,0,.155,-.086,.649,.574,.592);
  oval(g,0xa56d65,0,-.428,-.412,.584,.65,.169);
  // Overlapping back locks start at the crown and curl at the hem.
  for(let i=-4;i<=4;i++){
    const a=i*.329,b=sin(a),c=cos(a),q=sin(i*1.83+.6),h=-1.28+.27*b*b+.079*q;
    const x=.64*b,z=-.527*c-.076;
    lock(g,[0xd29b92,0xc48a80,0xc9988e][(i+6)%3],[
      [-.14,.683,.02,.056,.046],[b*.35-.075,.628,-.328*c,.146,.114],
      [.56*b,.406,-.54*c-.05,.177,.143],[x,.049,z,.19,.136],
      [x+.018*q,-.371,z-.024,.182,.147],[x*1.035+.055*q,-.743,z-.049,.155,.136],
      [x*1.095+.087*q,h+.204,z-.054,.106,.096],[x*1.059+.061*q,h+.071,z-.014,.041,.042],[x+.005*q,h,z+.028,.002,.002]
    ],14);
  }
  for(const s of sides){
    lock(g,0xe0a59a,[[.61*s,.129,.017,.009],[.741*s,-.41,.075,.025],[.899*s,-.756,.041,.019],[.866*s,-.93,.007,.006],[.721*s,-1.052,0,.001]],9);
    lock(g,0xd1998e,[[.516*s,.24,-.193,.051],[.755*s,-.09,-.201,.084],[.724*s,-.392,-.197,.077],[.827*s,-.82,-.142,.06],[.792*s,-1.035,-.115,.024],[.744*s,-1.068,-.101,.001]]);
    lock(g,0xcd9489,[[-.16,.676,.171,.035],[.32*s,.54,.196,.22,.218],[.56*s,.247,.087,.168,.238],
      [.61*s,-.18,.042,.145,.197],[.653*s,-.48,.018,.128,.12],[.737*s,-.844,.061,.061],[.66*s,-1.09,.056,.001]]);
    lock(g,0xd99d8b,[[.385*s,.509,.13,.01],[.659*s,.32,.149,.019],[.867*s,-.081,.142,.012],
      [.844*s,-.31,.093,.01],[.602*s,-.436,.048,.002]],8);
    const strand=joint(g,.515*s,.06,.332,"wiggle");
    lock(strand,0xd29a90,[[.016*s,.217,-.046,.056],[.06*s,-.109,.002,.088,.084],
      [.025*s,-.407,.026,.079,.067],[-.055*s,-.628,-.009,.053,.044],[-.067*s,-.829,-.057,.031],
      [-.014*s,-.925,-.075,.002]]);
    lock(strand,0xe3a692,[[.063*s,.046,.068,.002],[.023*s,-.281,.107,.01],[-.083*s,-.57,.027,.006],[-.075*s,-.749,-.037,.001]],7);
  }
  // Asymmetric part, overlapping fringe and wisps.
  lock(g,tea,[[-.17,.622,.304,.052],[-.018,.404,.439,.231,.14],[.189,.24,.471,.203,.126],[.376,.133,.404,.098,.105],[.511,.044,.307,.007]],16);
  lock(g,0xd69e92,[[-.178,.602,.35,.027],[-.004,.529,.406,.15,.162],[.258,.414,.389,.159,.151],[.46,.226,.325,.118,.105],[.524,-.023,.293,.045],[.447,-.313,.337,.001]],16);
  lock(g,0xe0a18d,[[-.178,.591,.416,.002],[-.069,.334,.611,.027,.016],[.086,.154,.594,.011,.012],[.276,.074,.536,.001]],9);
  lock(g,0xcd9387,[[-.165,.632,.296,.045],[-.255,.471,.449,.142,.139],[-.314,.256,.489,.15,.11],[-.37,.04,.409,.095,.086],[-.426,-.192,.343,.001]],16);
  lock(g,0xc0867d,[[-.174,.658,.265,.052],[-.374,.496,.32,.135,.149],[-.497,.225,.306,.109,.134],[-.505,-.109,.301,.084,.108],[-.427,-.327,.366,.033,.029],[-.327,-.366,.386,.001]]);
  lock(g,0xe1a491,[[-.176,.599,.403,.007],[-.155,.4,.547,.018],[-.161,.221,.571,.012],[-.225,.088,.554,.001]],9);
}

export function blushHead(){
  const head=new T.Group();
  const face=part(head,pearl,new T.SphereGeometry(1,60,44));
  face.scale.set(.56,.529,.491);face.position.set(0,-.044,.096);
  const cream=new T.Color(0xffe9d9),pink=new T.Color(0xfa958f),tint=new T.Color();
  paint(face,(x,y,z)=>{
    const r=((Math.abs(x)-.575)/.233)**2+((y+.494)/.153)**2;
    return tint.lerpColors(cream,pink,z>0?.61*Math.exp(-r):0);
  });
  for(const s of sides){
    oval(head,skin,.553*s,-.165,.161,.087,.147,.072);
    oval(head,0xf4bca9,.565*s,-.169,.209,.05,.085,.031);
    eyes(head,s);
  }
  line(head,0x984c4b,1,[[-.091,-.376,.001],[-.061,-.394,.005],[.01,-.4,.006],[.066,-.387,.005],[.101,-.362,.001]],.007);
  const laugh=joint(head,0,0,0);
  laugh.userData.mouth="laugh";
  laugh.visible=false;
  dot(laugh,0x77333c,0,-.406,.096,.052,.012);
  dot(laugh,0xff9990,0,-.431,.065,.021,.016);
  oval(head,0xffdfcb,0,-.282,zAt(0,-.282)-.011,.021,.021,.022);
  hair(head);return head;
}

// A forward fold follows the knees while running, jumping and sitting.
// The shape is shared. Each actor owns its own blend weights.
function skirtMesh() {
  const g=new T.Group();
  const skirt=(a:number,v:number,r=1):Point=>{
    const pleat=cos(14*a);
    const w=(.386-.153*v+(.012-.009*v)*pleat)*r;
    return [w*sin(a),.536+.322*v+.005*pleat*(1-v),w*.85*cos(a)];
  };
  for(const [color,from,to] of [[navy,0,.127],[0xfff3dd,.127,.199],[navy,.199,.86],[0x32354f,.86,1]]) {
    // Matching subdivisions keep the lining inside the pleats at full flex.
    const rows=from===.199 ? 5 : 1;
    surface(g,color,84,rows,(u,v)=>skirt(2*PI*u,from+v*(to-from)));
    surface(g,0x343645,84,rows,(u,v)=>skirt(2*PI*u,from+v*(to-from),.958),true);
  }
  const mesh=batch(g).children[0] as T.Mesh;
  const geom=mesh.geometry;
  const positions=[], normals=[];
  for(const side of sides) {
    const target=geom.clone();
    const p=target.getAttribute("position");
    for(let i=0;i<p.count;i++) {
      const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
      const t=T.MathUtils.smoothstep(z,-.045,.161)*T.MathUtils.smoothstep(side*x,-.17,.17);
      const a=1.38, y0=y-.846, z0=z-.164;
      const lift=.846+y0*cos(a)+z0*sin(a)-.127*Math.max(0,-y0/.31)**4;
      const reach=.164+z0*cos(a)-y0*sin(a);
      p.setXYZ(i,x,T.MathUtils.lerp(y,lift,t),T.MathUtils.lerp(z,reach,t));
    }
    target.computeVertexNormals();
    positions.push(p);
    normals.push(target.getAttribute("normal"));
  }
  geom.morphAttributes.position=positions;
  geom.morphAttributes.normal=normals;
  geom.computeBoundingSphere();
  mesh.updateMorphTargets();
  return mesh;
}

export function blushBody(){
  const coat=new T.Group(),sleeve=new T.Group(),hand=new T.Group(),thigh=new T.Group(),boot=new T.Group();
  const cuff=(g:T.Group,c:number,y:number,h:number,w:number,b=w)=>part(g,c,new T.CylinderGeometry(w,b,h,24),0,y,0);
  oval(coat,navy,0,.699,0,.24,.18,.215);
  loft(coat,pearl,[[0,.806,0,.188,.148],[0,.931,0,.248,.209],[0,1.21,0,.26,.214],[0,1.32,0,.265,.183],[0,1.391,0,.141,.107]],28,true);
  cuff(coat,skin,1.426,.284,.109);
  cuff(coat,navy,.871,.079,.226,.236).scale.z=.862;
  for(const s of sides){
    loft(coat,0xf2f2ff,[[0,1.164,.217,.012],[s*.112,1.247,.187,.085,.051],[s*.22,1.329,.117,.095,.069],[s*.247,1.344,-.075,.08,.061]],16);
    loft(coat,navy,[[0,1.175,.239,.006],[s*.115,1.202,.244,.009],[s*.248,1.258,.186,.009],[s*.309,1.305,.084,.006]]);
    loft(coat,0xaa5158,[[s*.024,1.16,.235,.024,.014],[s*.063,1.066,.234,.042,.02],[s*.102,.959,.211,.045,.019]]);
    loft(coat,0xca7977,[[s*.013,1.167,.254,.025],[s*.094,1.16,.24,.062,.037],[s*.146,1.169,.224,.061,.037],[s*.164,1.173,.21,.025,.015]]);
  }
  oval(coat,0xe2a857,0,1.162,.287,.044,.044,.023);
  oval(coat,0xffdf8a,0,1.167,.303,.031,.031,.014);
  oval(sleeve,pearl,0,-.126,0,.118,.233,.116);
  oval(hand,pearl,0,-.086,0,.131,.181,.127);
  cuff(hand,pearl,-.238,.105,.096,.085);
  cuff(hand,navy,-.246,.028,.097,.095);
  oval(hand,skin,0,-.334,0,.068,.098,.067);
  oval(hand,skin,.06,-.323,.037,.028,.055,.031,-.34);
  oval(thigh,skin,0,-.148,0,.102,.247,.104);
  oval(boot,skin,0,-.064,0,.094,.224,.097);
  cuff(boot,pearl,-.264,.181,.085,.074);
  cuff(boot,pearl,-.183,.049,.094);
  const leather=0x633e3d;
  oval(boot,leather,0,-.396,.049,.113,.092,.183);
  oval(boot,0x412b32,0,-.449,.05,.115,.031,.185);
  oval(boot,pearl,0,-.318,.035,.085,.065,.085);
  oval(boot,leather,0,-.291,.088,.098,.025,.029);
  for(const s of sides)oval(boot,0xe5b86d,s*.088,-.302,.067,.015,.021,.018);
  return {coat,sleeve,hand,thigh,boot,skirt:skirtMesh()};
}
