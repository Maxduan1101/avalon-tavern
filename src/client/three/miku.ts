import * as T from "three";
import { batch } from "./batch";
import { joint, loft, oval, part } from "./snowHeads";

type Vec = [number, number, number];
type Mesh = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
type Knot = [number, number, number, number, number?];
const { PI, sin, cos, abs, pow } = Math;
const sides = [-1, 1] as const;
const skin = 0xfff3ea, white = 0xfffdfb, ink = 0x324050;
const teal = 0x55c4c9, aqua = 0x9de3dd;
const black = 0x343645, slate = 0x4a5061, rose = 0xc54759;
const painted = new T.MeshStandardMaterial({vertexColors:true});
const sp = (x:number,e:number) => Math.sign(x)*pow(abs(x),e);

function paint(mesh:Mesh, color:(x:number,y:number,z:number,i:number)=>T.Color) {
  const geom=mesh.geometry, p=geom.getAttribute("position");
  const rgb=new Float32Array(3*p.count);
  for(let i=0;i<p.count;i++) color(p.getX(i),p.getY(i),p.getZ(i),i).toArray(rgb,i*3);
  geom.setAttribute("color",new T.BufferAttribute(rgb,3));
  mesh.material=painted;
  return mesh;
}
function gradient(mesh:Mesh, low:number, high:number, bottom:number, top:number) {
  const a=new T.Color(low), b=new T.Color(high), rgb=new T.Color();
  return paint(mesh,(_,y)=>rgb.lerpColors(a,b,T.MathUtils.smoothstep(y,bottom,top)));
}

function surface(g:T.Group,color:number,n:number,m:number,at:(u:number,v:number)=>Vec,flip=false) {
  const pts:number[]=[], triangles:number[]=[];
  for(let j=0;j<=m;j++) for(let i=0;i<=n;i++) {
    pts.push(...at(i/n,j/m));
    if(i===n||j===m) continue;
    const a=i+j*(n+1), b=a+1, c=a+n+1, d=c+1;
    triangles.push(...(flip?[a,c,b,b,c,d]:[a,b,c,b,d,c]));
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute("position",new T.Float32BufferAttribute(pts,3));
  geo.setIndex(triangles);
  geo.computeVertexNormals();
  return part(g,color,geo);
}

const faceZ=(x:number,y:number)=>.124+.482*pow(Math.max(0,1-pow(abs(x)/.578,2.18)-pow(abs(y+.069)/.518,2.18)),1/2.18);
// A paint layer follows the cheek curve. The outline widths are measured in
// the plane of the face, so the eyelid tapers cleanly at either corner.
function ribbon(g:T.Group,color:number,points:Vec[],depth:number,side=1,steps=20) {
  const curve=new T.CatmullRomCurve3(points.map(([x,y,r])=>new T.Vector3(x,y,r)),false,"catmullrom",.45);
  return surface(g,color,steps,2,(u,v)=>{
    const p=curve.getPoint(u), t=curve.getTangent(u);
    const r=(2*v-1)*p.z/Math.max(.001,Math.hypot(t.x,t.y));
    const x=side*(p.x-r*t.y), y=p.y+r*t.x;
    return [x,y,faceZ(x,y)+depth];
  },side<0);
}

function ovalPaint(g:T.Group,color:number,cx:number,cy:number,rx:number,ry:number,z:number,angle=0,n=16,rings=3) {
  return surface(g,color,n,rings,(u,v)=>{
    const a=u*2*PI, r=.001+v*.999;
    const du=rx*r*sin(a), dv=ry*r*cos(a);
    const x=cx+du*cos(angle)-dv*sin(angle), y=cy+du*sin(angle)+dv*cos(angle);
    return [x,y,faceZ(x,y)+z];
  });
}

function eye(head:T.Group,s:number) {
  const x=.241, y=-.262;
  const e=joint(head,0,0,0), wink=joint(head,0,0,0);
  e.userData={eye:s,closed:false};
  wink.userData={eye:s,closed:true};
  wink.visible=false;
  const liner=(g:T.Group,pts:Vec[],color=ink,z=.014)=>
    ribbon(g,color,pts.map(([u,v,r])=>[x+u,y+v,r]),z,s,Math.max(7,pts.length*3));
  // The eyelid cuts across a wider sclera. Its outside edge curves towards
  // the temple rather than outlining the bottom of the eye.
  const sclera=surface(e,white,32,12,(u,v)=>{
    const a=2*u-1, arc=Math.sqrt(Math.max(0,1-a*a));
    const xx=s*(x+.023+.141*a), yy=y+.006+.017*a+arc*(-.119+.221*v);
    return [xx,yy,faceZ(xx,yy)+.0026];
  },s<0);
  gradient(sclera,0xfffdfb,0xc9cbd7,y+.04,y+.09);
  const cx=s*(x-.003), cy=y-.008, rw=.087, rh=.111;
  const iris=ovalPaint(e,white,cx,cy,rw,rh,.005,0,32,14);
  const night=new T.Color(0x16415c), blue=new T.Color(0x288ba6);
  const pool=new T.Color(0x55c4bf), edge=new T.Color(0x388b9e);
  const base=new T.Color(), line=new T.Color();
  paint(iris,(a,b,_z,i)=>{
    const r=Math.floor(i/33)/14;
    const v=(b-cy)/rh, u=(a-cx)/rw;
    base.lerpColors(blue,night,T.MathUtils.smoothstep(v+.22*u*u,.04,.92));
    base.lerp(pool,T.MathUtils.smoothstep(-v-.24*u*u,.015,.41));
    line.lerpColors(edge,night,T.MathUtils.smoothstep(v,-.86,.32));
    return base.lerp(line,T.MathUtils.smoothstep(r,.893,1));
  });
  ovalPaint(e,0x1b657f,cx,cy-.002,.023,.033,.0071);
  ovalPaint(e,0xaef0e3,cx,cy-.07,.044,.033,.0085,0,22);
  ovalPaint(e,white,cx+.047,cy+.04,.019,.02,.0096,.16);
  ovalPaint(e,0xddf6f7,cx-.065,cy+.024,.01,.015,.0098,-.58);
  liner(e,[[-.123,.032,.0002],[-.1,.066,.01],[-.057,.095,.016],
    [.007,.114,.019],[.07,.117,.021],[.126,.099,.021],
    [.158,.073,.017],[.155,.025,.009],[.144,-.008,.0001]]);
  liner(e,[[.059,.114,.011],[.084,.121,.009],[.108,.133,.0001]],ink,.015);
  liner(e,[[.117,.093,.015],[.149,.082,.014],[.177,.083,.0001]],ink,.0156);
  liner(e,[[-.111,.087,.0001],[-.084,.113,.003],[-.036,.134,.0025],[.002,.141,.0001]],0xe1a79e,.0043);
  liner(wink,[[-.115,-.023,.0001],[-.064,.012,.01],[.004,.037,.014],
    [.063,.04,.015],[.102,.027,.009],[.124,.012,.0002]]);
  liner(wink,[[.049,.036,.008],[.102,.05,.008],[.131,.071,.0001]],ink,.015);
  liner(wink,[[-.036,-.029,.0001],[.024,-.026,.003],[.073,-.046,.0001]],0xe2a494,.006);
  ribbon(head,0x6da2a4,[[.135,-.059,.0002],[.195,-.03,.005],[.271,-.013,.0075],
    [.342,-.014,.005],[.397,-.031,.0002]],.004,s);
}

function face(head:T.Group) {
  const shell=surface(head,skin,88,52,(u,v)=>{
    const a=2*PI*(u-.5), b=PI*(v-.5), e=2/2.18;
    return [.578*sp(sin(a)*cos(b),e),-.069+.518*sp(sin(b),e),.124+.482*sp(cos(a)*cos(b),e)];
  });
  // Bake soft colour into the skin itself. No raised cheek discs or shadows.
  const ivory=new T.Color(0xfff5ef), pink=new T.Color(0xffada8), chin=new T.Color(0xffe5dc);
  const tone=new T.Color();
  paint(shell,(x,y,z)=>{
    const blush=Math.exp(-(((abs(x)-.318)/.103)**2+((y+.391)/.047)**2));
    return tone.lerpColors(ivory,chin,T.MathUtils.smoothstep(-y,.32,.61))
      .lerp(pink,.456*blush*T.MathUtils.smoothstep(z,.24,.41));
  });
  for(const s of sides) {
    eye(head,s);
    for(let i=0;i<3;i++) {
      const xx=.276+i*.03;
      ribbon(head,0xffbeb4,[[xx-.004,-.413,.0001],[xx,-.401,.0034],[xx+.004,-.387,.0001]],.0038,s,5);
    }
  }
  const smile=joint(head,0,0,0), laugh=joint(head,0,0,0);
  smile.userData.mouth="smile";
  laugh.userData.mouth="laugh";
  laugh.visible=false;
  ribbon(smile,0xbb7771,[[-.056,-.459,.0008],[-.038,-.47,.004],
    [-.011,-.476,.0035],[.016,-.475,.0034],[.04,-.468,.004],[.056,-.458,.0008]],.004);
  const lip=(color:number,w:number,top:number,bottom:number,bow:number,z:number)=>{
    surface(laugh,color,22,6,(u,v)=>{
      const t=2*u-1, x=t*w, a=1-t*t;
      const y=T.MathUtils.lerp(top-bottom*pow(a,.76),top+bow*a,v);
      return [x,y,faceZ(x,y)+z];
    });
  };
  lip(0x94515b,.071,-.419,.065,-.009,.003);
  lip(0xce606f,.06,-.43,.045,-.006,.0054);
  lip(0xff9d9c,.043,-.455,.019,.009,.0071);
}


function box(g:T.Group,c:number,x:number,y:number,z:number,w:number,h:number,d:number) {
  return part(g,c,new T.BoxGeometry(w,h,d),x,y,z);
}
function headset(head:T.Group,s:number) {
  // A hollow frame seen edge-on from the front and as a diamond in profile.
  const band=joint(head,.57*s,.456,-.15);
  band.rotation.order="ZYX";
  band.rotation.set(.687,.352*s,.218*s);
  for (const f of sides) {
    box(band,black,0,.166*f,0,.079,.05,.382);
    box(band,black,0,0,.166*f,.079,.285,.049);
    box(band,rose,.005*s,.193*f,0,.045,.007,.388);
    box(band,rose,.005*s,0,.193*f,.045,.38,.007);
  }
  const pad=joint(head,.561*s,-.278,.026);
  const shell=(c:number,offset:number,w:number,h:number,r:number)=>{
    const p=part(pad,c,new T.CylinderGeometry(h,h,w,24),s*offset,0,0);
    p.scale.z=r;
    p.rotation.z=.5*PI;
  };
  loft(pad,0x282d38,[[s*.057,0,0,.021],[s*.08,.168,-.001,.021],[s*.086,.247,-.008,.009],[s*.067,.28,-.02,.001]],9);
  shell(0x1a2230,.002,.1,.15,.925);
  shell(black,.064,.051,.14,.925);
  shell(0x242d3f,.094,.014,.117,.938);
  oval(pad,rose,.105*s,-.077,.026,.005,.019,.023);
  if(s===-1) {
    loft(head,0x383c4d,[[-.59,-.324,.049,.013],[-.565,-.405,.211,.013],
      [-.477,-.455,.388,.011],[-.35,-.48,.482,.011],[-.287,-.481,.49,.01]],7);
    const mic=oval(head,0x2c3548,-.273,-.483,.493,.047,.024,.023,-.097);
    mic.rotation.y=-.33;
  }
}

const shadow=0x418599, lowHair=0x6caeae, lightHair=0x92ccc7;
function ponytail(head:T.Group,s:number) {
  const root=joint(head,.575*s,.438,-.15);
  root.userData.ponytail=s;
  const strand=(a:number,b:number,pts:Knot[],n=14)=>{
    const lock=loft(root,white,pts.map(([x,y,z,w,d])=>[s*x,y,z,w,d]),n);
    gradient(lock,a,b,-1.78,.045);
  };
  // A slim, gently bowed stem flowing into a broad leaf with split ends.
  strand(0x79b9b7,lightHair,[[0,0,0,.106,.125],[.101,-.051,-.105,.09,.121],
    [.156,-.258,-.231,.082,.123],[.202,-.558,-.34,.106,.128],
    [.26,-.886,-.4,.154,.151],[.27,-1.182,-.441,.189,.172],
    [.221,-1.423,-.431,.155,.152],[.167,-1.645,-.42,.09,.086],[.173,-1.736,-.402,.05,.048],[.242,-1.779,-.39,.002]],21);
  strand(0x4a93a4,0x82c6c4,[[.146,-.307,-.259,.055,.068],[.146,-.663,-.311,.071,.096],
    [.137,-1.067,-.388,.102,.108],[.116,-1.392,-.377,.095,.104],
    [.091,-1.574,-.358,.053,.068],[.119,-1.681,-.333,.002]]);
  strand(0x78b5b6,0x92d1cc,[[.227,-.742,-.325,.075,.057],[.252,-1.086,-.33,.149,.078],
    [.262,-1.324,-.311,.129,.073],[.221,-1.524,-.29,.073,.053],
    [.202,-1.68,-.267,.052,.036],[.22,-1.752,-.244,.032,.021],[.283,-1.78,-.239,.001]],16);
  strand(0x5e98a1,0x79bcb9,[[.361,-.949,-.353,.001],[.316,-1.139,-.255,.012,.006],
    [.267,-1.339,-.238,.012,.006],[.221,-1.524,-.24,.008,.004],[.23,-1.74,-.229,.001]],8);
  strand(0x5195a6,0x72b5b6,[[.205,-.501,-.42,.001],[.316,-.907,-.54,.014,.008],
    [.271,-1.186,-.607,.017,.009],[.199,-1.435,-.584,.014,.009],[.14,-1.636,-.484,.002]],9);
}

function hair(head:T.Group) {
  const cap=surface(head,white,88,32,(u,v)=>{
    const a=2*PI*(u-.5);
    const end=.17-1.66*T.MathUtils.smoothstep(abs(a),.65,1.45);
    const b=end+(PI*.5-end)*v, r=cos(b);
    return [.68*r*sin(a),.093+.655*sin(b),-.04+.659*r*cos(a)];
  });
  gradient(cap,0x629fa7,lightHair,-.446,.587);
  for(const s of sides) {
    headset(head,s);
    ponytail(head,s);
    const sweep=(pts:Knot[],low:number,high:number,n=11)=>{
      gradient(loft(head,white,pts.map(([x,y,z,w,d])=>[x*s,y,z,w,d]),n),low,high,-.525,.5);
    };
    sweep([[.354,.331,.105,.102],[.511,.118,.141,.147,.183],[.551,-.11,.094,.118,.159],
      [.536,-.267,.048,.1,.145],[.49,-.419,0,.062,.11],[.578,-.508,.026,.002]],shadow,lightHair);
    sweep([[.389,.328,.247,.111],[.494,.111,.279,.127,.163],
      [.493,-.171,.282,.096,.126],[.452,-.41,.289,.07,.099],[.362,-.575,.303,.002]],lowHair,lightHair,16);
    sweep([[.61,.115,.135,.001],[.609,.017,.208,.014,.006],[.587,-.12,.241,.015,.011],
      [.554,-.274,.284,.009,.007],[.507,-.402,.329,.001]],shadow,lowHair,8);
    // The seams converge behind each angular hair tie, above the earpieces.
    sweep([[.027,-.049,-.679,.001],[.281,.004,-.638,.009,.006],[.476,.105,-.509,.013,.008],
      [.568,.263,-.312,.001]],shadow,0x7ab4b9,8);
    sweep([[.126,-.381,-.484,.001],[.299,-.304,-.472,.008,.004],[.52,-.109,-.411,.013,.009],
      [.619,.15,-.265,.001]],shadow,0x72aeb7,8);
  }
  // A fringe is a curved panel: each row describes its height and left/right
  // edges. It grows out of the crown, then bends over the brow and tapers.
  function fringe(rows:Vec[],layer:number,bottom=lowHair) {
    const path=new T.CatmullRomCurve3(rows.map(p=>new T.Vector3(...p)) ,false,"catmullrom",.35);
    const at=(u:number,v:number):Vec=>{
      const row=path.getPoint(v), x=T.MathUtils.lerp(row.y,row.z,u), y=row.x;
      const skull=-.04+.659*Math.sqrt(Math.max(.003,1-(x/.68)**2-((y-.093)/.655)**2));
      const skinZ=faceZ(x,y);
      const mix=.5*(skull+skinZ+Math.hypot(skull-skinZ,.046));
      const h=T.MathUtils.smoothstep(v,0,.45);
      const bulge=Math.sqrt(Math.max(0,sin(PI*u)))*.03;
      return [x,y,mix+(.017+layer*.68+bulge)*h-.025*(1-h)];
    };
    const strip=surface(head,white,16,24,at,true);
    const top=new T.Color(lightHair), low=new T.Color(bottom), shade=new T.Color();
    paint(strip,(_x,y,_z,i)=>{
      const edge=Math.min(i%17,16-i%17);
      return shade.lerpColors(low,top,T.MathUtils.smoothstep(y,-.275,.567)).multiplyScalar(edge===0?.58:edge===1?.935:1);
    });
    // Return each curved edge into the skull, including the tip seen in profile.
    for(const side of [0,1]){
      gradient(surface(head,white,2,24,(u,v)=>{
        const [x,y,z]=at(side,v);
        return [x*(1-.046*u),y+u*.039,z-.124*u];
      },side===1),shadow,0x8fc8c6,-.24,.61);
    }
    gradient(surface(head,white,6,22,(u,v)=>{
      const [x,y,z]=at(u,v);
      return [x*.954,y+.039,z-.124];
    }),shadow,0x81bfb9,-.24,.47);
    return at;
  }
  fringe([[.558,-.346,-.265],[.405,-.476,-.238],[.214,-.54,-.304],
    [.049,-.552,-.361],[-.108,-.557,-.426],[-.223,-.497,-.495]],0);
  fringe([[.558,.21,.319],[.443,.174,.416],[.261,.21,.523],[.017,.295,.575],
    [-.104,.426,.577],[-.173,.498,.557],[-.19,.541,.544]],0);
  fringe([[.633,-.214,-.14],[.435,-.34,-.094],[.28,-.407,-.167],
    [.12,-.445,-.24],[-.047,-.46,-.33],[-.203,-.427,-.426]],.017);
  fringe([[.61,.035,.135],[.43,.005,.31],[.231,.06,.39],[.066,.129,.417],
    [-.064,.247,.408],[-.131,.385,.386]],.021);
  fringe([[.54,-.055,.055],[.329,-.05,.134],[.164,.038,.206],[.032,.139,.239],
    [-.046,.284,.286]],.031,0x6babb3);
  const central=fringe([[.678,-.089,-.017],[.498,-.15,.094],[.311,-.202,.083],
    [.102,-.198,.068],[-.087,-.124,.068],[-.225,-.009,.076],[-.297,.106,.107]],.049,0x6aabb4);
  fringe([[.33,-.195,-.155],[.102,-.219,-.089],[-.06,-.159,-.032],
    [-.169,-.075,.037],[-.245,.024,.026]],.035,0x73b2b9);
  function glint(u:number,v:number,w:number,h:number) {
    surface(head,0xc1e4de,14,2,(a,r)=>{
      const [x,y,z]=central(u+w*r*sin(2*PI*a),v+h*r*cos(2*PI*a));
      return [x,y,z+.0025];
    },true);
  }
  glint(.63,.51,.029,.021);
  glint(.7,.515,.016,.013);
}

// A forward fold follows the knees while running, jumping and sitting.
// The shape is shared. Each actor owns its own blend weights.
function skirtMesh() {
  const g=new T.Group();
  const skirt=(a:number,v:number,r=1):Vec=>{
    const pleat=cos(14*a);
    const w=(.386-.153*v+(.012-.009*v)*pleat)*r;
    return [w*sin(a),.536+.322*v+.005*pleat*(1-v),w*.85*cos(a)];
  };
  for(const [color,from,to] of [[black,0,.045],[teal,.045,.199],[black,.199,.86],[slate,.86,1]]) {
    // Matching subdivisions keep the lining inside the pleats at full flex.
    const rows=from===.199 ? 5 : 1;
    surface(g,color,84,rows,(u,v)=>skirt(2*PI*u,from+v*(to-from)));
    surface(g,black,84,rows,(u,v)=>skirt(2*PI*u,from+v*(to-from),.958),true);
  }
  const mesh=batch(g).children[0] as Mesh;
  const geom=mesh.geometry;
  const positions=[], normals=[];
  for(const side of sides) {
    const target=geom.clone();
    const p=target.getAttribute("position");
    for(let i=0;i<p.count;i++) {
      const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
      const t=T.MathUtils.smoothstep(z,-.045,.161)*T.MathUtils.smoothstep(side*x,-.17,.17);
      const a=1.38, y0=y-.846, z0=z-.164;
      const lift=.846+y0*cos(a)+z0*sin(a)-.127*pow(Math.max(0,-y0/.31),4);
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
function outfit(g:T.Group) {
  oval(g,black,0,.703,0,.258,.208,.226);
  const vest=(a:number,v:number,r=1):Vec=>{
    const w=(.261+.019*cos(2*PI*v)+.027*(1-v)**3-.109*v**5)*r;
    return [w*sin(a),.772+.658*v+.068*(1-v)**5*pow(abs(cos(a)),9),w*.83*cos(a)];
  };
  surface(g,teal,48,2,(u,v)=>vest(2*PI*u,v*.053));
  gradient(surface(g,white,48,12,(u,v)=>vest(2*PI*u,.053+.947*v)),0xe2e9ec,white,.78,1.32);
  surface(g,0xc4d9dc,48,1,(u,v)=>vest(2*PI*u,0,.001+.999*v));
  for(const s of sides) {
    surface(g,slate,2,10,(u,v)=>vest(s*(.635+u*.06+.148*(1-v)),.05+.76*v,1.009),s<0);
    surface(g,0x516474,2,10,(u,v)=>vest(PI+s*(.69+u*.054),.05+.81*v,1.009),s<0);
    loft(g,teal,[[.197*s,1.412,.11,.018],[.168*s,1.34,.171,.018],
      [.125*s,1.23,.19,.016],[.08*s,1.306,.224,.017],[.037*s,1.351,.228,.015]],9);
    for(const y of [1.02,.963]) oval(g,slate,s*.101,y,.196,.009,.012,.006);
  }
  loft(g,teal,[[0,.769,.266,.001],[0,.832,.253,.08,.02],[0,1.126,.22,.052,.021],
    [0,1.306,.227,.036,.016]],12,true);
  loft(g,0x4bb9c0,[[0,1.282,.223,.023,.019],[0,1.326,.217,.055,.026],
    [0,1.365,.19,.043,.029]],10,true);
  box(g,teal,.146,1.19,.171,.07,.015,.011).rotation.y=.6;
  box(g,0x818e96,.146,1.209,.171,.067,.01,.011).rotation.y=.6;
}
function limbs(sleeve:T.Group,hand:T.Group,thigh:T.Group,boot:T.Group) {
  oval(sleeve,skin,0,-.125,0,.101,.221,.099);
  const cuff=(g:T.Group,c:number,y:number,h:number,w:number,w2=w)=>{
    part(g,c,new T.CylinderGeometry(w,w2,h,20),0,y,0);
  };
  cuff(sleeve,teal,-.133,.022,.112);
  cuff(sleeve,black,-.215,.153,.11,.114);
  oval(sleeve,black,0,-.278,0,.114,.105,.112);
  cuff(hand,black,-.139,.317,.11,.138);
  cuff(hand,teal,-.305,.036,.142,.144);
  cuff(hand,black,-.327,.019,.143,.143);
  cuff(hand,0x262634,-.34,.01,.142);
  const panel=joint(hand,-.107,-.165,.077);
  panel.rotation.set(.13,-.91,0);
  box(panel,0x444957,0,0,0,.093,.151,.014);
  for(let i=0;i<4;i++) {
    const h=[.045,.087,.071,.096][i];
    box(panel,aqua,-.03+i*.019,-.046+h*.5,.011,.008,h,.006);
  }
  oval(hand,skin,0,-.35,.01,.078,.083,.073);
  oval(hand,skin,.058,-.347,.054,.036,.052,.037,-.33);
  oval(thigh,skin,0,-.16,0,.108,.224,.108);
  cuff(thigh,0xf5f5f4,-.341,.088,.104);
  oval(boot,0xf5f5f4,0,-.028,0,.105,.082,.105);
  cuff(boot,black,-.181,.229,.098,.079);
  oval(boot,black,0,-.342,.035,.095,.127,.141);
  oval(boot,black,0,-.399,.061,.107,.069,.176);
  oval(boot,teal,0,-.45,.053,.11,.028,.171);
  oval(boot,0x2c3841,0,-.462,.054,.109,.018,.17);
  box(boot,teal,0,-.37,-.1,.048,.062,.015);
}


// The red unit number is painted on the left shoulder only.
function shoulderMark(arm:T.Group) {
  const stripe=(x:number,y:number,w:number,h:number)=>{
    surface(arm,0xe75f78,5,4,(u,v)=>{
      const a=.86+(x+w*u)*7.8, t=y+h*v;
      const r=Math.sqrt(1-((t+.125)/.221)**2);
      return [.106*r*sin(a),t,.104*r*cos(a)];
    });
  };
  stripe(-.046,-.09,.014,.074);
  stripe(-.012,-.09,.014,.074);
  stripe(-.033,-.09,.022,.014);
  stripe(-.033,-.03,.022,.014);
  stripe(.026,-.09,.015,.074);
  stripe(.016,-.034,.015,.013);
  stripe(-.046,-.11,.087,.006);
}

export function mikuHead() {
  const head = new T.Group();
  face(head);
  hair(head);
  return head;
}

export function mikuBody() {
  const coat=new T.Group(), sleeve=new T.Group(), hand=new T.Group();
  const thigh=new T.Group(), boot=new T.Group();
  outfit(coat);
  limbs(sleeve,hand,thigh,boot);
  const leftSleeve=sleeve.clone();
  shoulderMark(leftSleeve);
  return {coat, sleeve, leftSleeve, hand, thigh, boot, skirt:skirtMesh()};
}

// Keep motion local to each actor's cloned pivots. The clips stay fixed and the
// two locks follow at slightly different rates through a turn or a landing.
export function animateHair(node:T.Object3D,dt:number,phase:number,run:number,sprint:number,
  jump:number,rise:number,impact:number,sit:number,head:T.Euler) {
  const s=node.userData.ponytail;
  const settle=1-Math.exp(-dt*(s>0?9:10));
  const forward=.1+.10*sit+.345*run+.109*sprint+.27*jump+.49*rise+.09*impact
    +.085*run*sin(phase*5.75+s*.72);
  const spread=-.005+sin(phase*1.1+s*.3)*.023+.029*run+.107*jump+.04*impact;
  node.rotation.x=T.MathUtils.lerp(node.rotation.x,forward-.45*head.x+.035*sin(phase+s*.4),settle);
  node.rotation.z=T.MathUtils.lerp(node.rotation.z,s*spread-.77*head.z,settle);
  node.rotation.y=T.MathUtils.lerp(node.rotation.y,-head.y*.55+.07*sin(phase*.63),settle);
}
