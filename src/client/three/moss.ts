import * as T from "three";
import { joint, loft, oval, part } from "./snowHeads";
import { gradient, paint, surface } from "./sculpt";
import { plushFace, seam, sides, smooth } from "./plushFace";

const fur=0x24232a, sable=0x39343a, rose=0x986660, cream=0xfff5de, gold=0xedbf62;
const forest=0x304332, moss=0x647b42, lime=0xa2d866, leather=0x82452c;
const {PI,cos,sin}=Math;
type P=[number,number,number];
const bead=new T.SphereGeometry(1,7,5);
function dot(g:T.Group,col:number,x:number,y:number,z:number,r:number,h=r,d=r,a=0) {
  const b=part(g,col,bead,x,y,z);
  b.scale.set(r,h,d);
  b.rotation.z=a;
}

// Folded midrib, alternating serrations and a lighter tip on each mint leaf.
function leaf(parent:T.Group,x:number,y:number,z:number,angle:number,length:number,color:number,detail=false) {
  const g=joint(parent,x,y,z);
  g.rotation.z=angle;
  g.scale.setScalar(length);
  const n=detail?14:5;
  const blade=surface(g,color,4,n,(u,v)=>{
    const a=u*PI*2,w=sin(v*PI)**.8*(Math.round(n*v)%2?.87:1);
    return [.066*v*v+w*.322*sin(a),v,.09*w+.066*w*cos(a)];
  });
  gradient(blade,forest,color,0,.78);
  if(detail){
    seam(g,0x92ad4e,.014,[[0,0,.012],[.016,.48,.158],[.052,.91,.052]],6);
    for(const s of sides) for (const v of [.24,.46,.64]) {
      seam(g,0xa4bd61,.009,[[.066*v*v,v,.157*sin(v*PI)**.8],[.1*s+.02,v+.098,.128],[.17*s+.035,v+.182,.087]],3);
    }
  }
}
function sprig(g:T.Group,x:number,y:number,z:number,a:number,l:number) {
  const stem=joint(g,x,y,z);
  stem.scale.setScalar(l);
  stem.rotation.z=a;
  seam(stem,0x85854d,.014,[[0,0,0],[.045,.4,0],[0,.88,0]],6);
  for(let i=0;i<8;i++)leaf(stem,.035,.11+.089*i,0,i%2?-.89:.82,.317-i*.011,i%3?0x628d48:0x9bb865);
  leaf(stem,.014,.789,0,.1,.21,lime);
}
function feltHat(head:T.Group) {
  const hat=joint(head,0,.309,-.008);
  hat.rotation.z=-.169;
  // The brim lifts away from the eyes at the front, then rolls underneath at the hem.
  const point=(a:number,r:number,y:number):[number,number,number]=>{
    const c=cos(a),s=sin(a);
    const wave=.172*s*r+(.021*s*s-.186*c*c)*r*r+.029*sin(3*a+.3)*r+.014*cos(5*a+1.58)*r*r;
    const notch=Math.max(0,cos(a*9+.115))**8;
    return [r*c*(1.027-.023*notch),y+wave+.082*(1-smooth(r,.54,.968))*c*c,r*s*(.866-.012*notch)];
  };
  const brim=surface(hat,forest,72,8,(u,v)=>{
    const [r,y]=[[.2,-.043],[.71,-.044],[.92,-.036],[.952,-.02],[.962,.001],
      [.95,.027],[.92,.037],[.68,.039],[.2,.043]][Math.round(v*8)];
    return point(-u*PI*2,r,y);
  });
  const under=new T.Color(0x59643e), edge=new T.Color(0xa1af53), top=new T.Color(0x76883f);
  paint(brim,(_x,_y,_z,i)=>i<219?under:i<438?edge:top);
  for(let i=0;i<40;i++) {
    const a=2*PI*i/40;
    seam(hat,0xcbb267,.005,[point(a,.96,.014),point(a+.045,.96,.014),point(a+.09,.96,.014)],3);
  }
  const cap=loft(hat,moss,[[0,-.045,0,.57,.504],[0,.095,0,.558,.495],
    [-.004,.216,-.005,.491,.434],[-.024,.397,-.023,.391,.372],
    [-.007,.534,-.025,.261,.269],[-.011,.528,-.028,.156,.178],[0,.511,0,.001,.001]],40,true);
  // Follow the high front of the felt so the crown does not poke through the brim.
  const fabric=cap.geometry.getAttribute("position");
  for (let i=0;i<fabric.count;i++) {
    const y=fabric.getY(i), front=smooth(fabric.getZ(i),0,.43);
    const ripple=smooth(y,.216,.52)*(.013*cos(i*PI/4)+.022*cos(i*PI/10));
    fabric.setY(i,y+ripple+front*(1-smooth(y,-.045,.168))*.129);
  }
  cap.geometry.computeVertexNormals();
  gradient(cap,0x52652d,0x9aaf58,.08,.51);
  loft(hat,leather,[[0,.099,0,.552,.514],[0,.121,0,.558,.512],
    [0,.206,0,.517,.46],[0,.215,0,.501,.454]],48,true);
  // The seam follows the band up over the pinched crown.
  const panel:P[]=[[-.19,.132,.483],[-.18,.209,.435],[-.17,.297,.391],[-.15,.393,.34],[-.137,.486,.293],[-.118,.536,.222]];
  seam(hat,0x57432c,.005,panel);
  for(const [x,y,z] of panel)seam(hat,0xdbc380,.006,[[x-.021,y-.005,z-.004],[x,y+.003,z+.012],[x+.023,y+.01,z+.01]],4);
  const bouquet=joint(head,.371,.465,.495,"wiggle");
  bouquet.rotation.y=.26;
  sprig(bouquet,.02,0,-.093,-.73,.551);
  sprig(bouquet,.051,0,-.074,-1.36,.513);
  sprig(bouquet,0,0,0,1.18,.354);
  sprig(bouquet,.05,.04,-.052,.485,.316);
  for (const [i,a] of [.57,-.13,-.88,-1.53,-2.2,1.853].entries()){
    const b=joint(bouquet,0,0,.026+i*.014);
    b.rotation.z=a;
    b.rotation.x=.15+i*.037;
    leaf(b,0,0,0,0,[.318,.357,.368,.292,.238,.258][i],[0x76b153,lime,0x9bcb66,0x64a052,0x84c753,0xaddc72][i],true);
  }
  leaf(bouquet,0,0,.143,.37,.111,0xe0e987);
  leaf(bouquet,0,0,.146,-.835,.092,lime);
}

// Follow the painted surface's comb direction. Sharing its smooth normals keeps
// overlapping locks soft even when a dark cheek grazes the table light.
function down(mesh:T.Mesh, size:number, comb:(x:number,y:number,z:number)=>P|null) {
  const {position,normal,color}=mesh.geometry.attributes;
  const points:number[]=[], normals:number[]=[], colors:number[]=[], triangles:number[]=[];
  const p=new T.Vector3(), n=new T.Vector3(), t=new T.Vector3(), across=new T.Vector3(), tip=new T.Vector3();
  const rgb=new T.Color();
  for(let i=0;i<position.count;i++){
    p.fromBufferAttribute(position,i);
    const flow=comb(p.x,p.y,p.z);
    if(!flow) continue;
    n.fromBufferAttribute(normal,i);
    t.set(...flow);
    across.crossVectors(n,t).normalize();
    if(!across.lengthSq()) continue;
    const noise=sin(71.37*i+1.37), scale=size*(1+.253*noise+.118*cos(3.17*i));
    const index=points.length/3;
    rgb.fromBufferAttribute(color,i).multiplyScalar(1+.079*sin(6.17*i));
    for(const [l,w,d] of [[-.586,-.82,-.092],[-.586,.82,-.092],[.01,0,.187],[.842,.27*noise,.132]]) {
      tip.copy(p).addScaledVector(across,w*scale).addScaledVector(n,d*scale).addScaledVector(t,l*scale);
      points.push(tip.x,tip.y,tip.z);
      normals.push(n.x+w*.19*across.x,n.y+w*.19*across.y,n.z+w*.19*across.z);
      const shade=l<0?.92:l>.5?1.13:.98;
      colors.push(rgb.r*shade,rgb.g*shade,rgb.b*shade);
    }
    triangles.push(index,index+3,index+2,index+2,index+3,index+1,index+1,index+3,index);
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute("position",new T.Float32BufferAttribute(points,3));
  geo.setAttribute("normal",new T.Float32BufferAttribute(normals,3));
  geo.setAttribute("color",new T.Float32BufferAttribute(colors,3));
  geo.setIndex(triangles);
  mesh.add(new T.Mesh(geo,mesh.material));
}

function ears(head:T.Group) {
  for (const s of sides) {
    const e=joint(head,s*.417,.319,-.041,"wiggle");
    e.rotation.z=-s*.191;
    e.scale.y=1.254;
    const tuft=loft(e,fur,[[0,-.094,0,.159,.126],[.018*s,.115,0,.214,.155],
      [.079*s,.296,0,.144,.102],[.119*s,.411,.009,.06,.046],[.141*s,.464,.013,0,0]],18,true);
    gradient(tuft,0x17161c,0x484045,0,.352);
    down(tuft,.025,(x,y,z)=>y>.138&&z<.092?[x*1.15,.665,-.138]:null);
    const inner=loft(e,0xad7062,[[.03*s,.096,.124,.034,.021],[.05*s,.174,.14,.131,.031],
      [.106*s,.325,.094,.069,.021],[.126*s,.393,.062,.002,.001]],14,true);
    gradient(inner,0x514047,0xa67564,.128,.318);
    for(let i=0;i<4;i++) {
      const x=(.029*i-.031)*s;
      const tuft=loft(e,fur,[[x-.04*s,.11,.121,.061,.046],[x,.161,.156,.039,.023],
        [x+.061*s,.287-.029*i,.147,.001]],8);
      gradient(tuft,0x272427,0x644c43,.108,.244);
    }
  }
}

export function mossHead() {
  const g=new T.Group();
  const muzzle=new T.Color(0x524841);
  const f=plushFace(g,{w:.644,ruff:.036,h:.573,d:.574,y:.002,power:2.1,taper:.117,
    base:0x302d31,crown:0x201e21,cheek:0x986760,cheekX:.479,cheekY:-.173,blush:.12,
    markings(c,x,y,z){
      const r=(x/.513)**2+((y+.138)/.295)**2;
      c.lerp(muzzle,.87*Math.exp(-r*r)*smooth(z,.206,.45));
      c.multiplyScalar(1+.045*sin(176*x+8*y)*cos(64*y-6*x));
    }});
  down(g.children[0] as T.Mesh,.045,(x,y,z)=>{
    if(y>.114 || (z>.32 && y>-.303) || y<-.56) return null;
    const clump=.33*sin(47*y+2*z)+1;
    return [x*1.369*clump,y*.245-.37,z*.376-.45];
  });
  for(const s of sides) {
    for (const k of [-1,0,1]) {
      const y=-.213-.045*k;
      seam(g,0x948984,.0028,[[s*.386,y,f.front(.386,y)-.005],[s*.582,y+.018-.014*k,.453],
        [s*(.794-.057*k*k),y-.045-.065*k,.35]],9);
    }
    const open=joint(g,0,0,0), shut=joint(g,0,0,0);
    open.userData={eye:s,closed:false};
    shut.userData={eye:s,closed:true};
    shut.visible=false;
    const x=.265*s, y=-.02;
    // Tuck the inside corner gently into the bridge of the nose.
    function lid(radius:number,offset:number,depth:number){
      return surface(open,0x130f14,36,6,(u,v)=>{
        const a=u*2*PI, dx=v*sin(a), dy=v*cos(a);
        const xx=x+s*radius*(dx+.065*dy), yy=y+offset+radius*(.95*dy-.06*dx+.118*dy*dy);
        return [xx,yy,f.front(xx,yy)+depth];
      },s<0);
    }
    lid(.161,.003,.006);
    const white=lid(.152,-.005,.011);
    gradient(white,0xfffcf7,0xc2ad9f,y+.046,y+.143);
    const cx=x-.021*s-.013, cy=y+.011;
    const pupil=f.patch(open,0x181315,cx,cy,.096,.105,.017,0,36,11);
    const dark=new T.Color(0x191315), light=new T.Color(0x765038), rgb=new T.Color();
    paint(pupil,(a,b,_z,i)=>{
      const r=Math.floor(i/37)/11, u=(a-cx)/.096;
      const bounce=smooth(r,.34,.67)*(1-smooth(r,.76,.97))*(1-smooth(b+u*u*.061,cy-.069,cy-.006));
      return rgb.lerpColors(dark,light,bounce);
    });
    f.patch(open,0x16110f,cx,cy+.019,.073,.074,.019);
    f.patch(open,0xfffdf7,cx-.042,cy+.046,.019,.02,.022,0,16,3);
    f.patch(open,0xffdda5,cx+.058,cy-.026,.006,.006,.022,0,10,2);
    f.patch(open,0xbb8556,cx+.007,cy-.074,.026,.005,.02,.095,14,2);
    f.stroke(shut,cream,[[.127,-.047,.001],[.204,-.013,.009],[.264,.001,.012],[.345,-.014,.01],[.4,-.053,.001]],.012,s);
  }
  f.nose(-.128,.045,0xe49b8c);
  f.stroke(g,0x100d14,[[0,-.125,.006],[0,-.154,.006],[0,-.181,.006]]);
  const mouth=f.mouth("smile");
  for(const s of sides)f.stroke(mouth,0x100d14,[[0,-.175,.006],[.038,-.208,.007],[.078,-.217,.007],[.113,-.214,.006],[.139,-.185,.002]],.012,s);
  f.laugh(-.217,.091);
  ears(g);
  feltHat(g);
  return g;
}

function daisy(g:T.Group,x:number,y:number,z:number,r:number) {
  seam(g,moss,.004,[[x-.009,y-.143,z-.017],[x+.009,y-.071,z-.008],[x,y,z]],4);
  for(let j=0;j<8;j++) {
    const a=PI*j/4;
    dot(g,cream,x+.69*r*cos(a),y+.69*r*sin(a),z,r*.45,r*.209,r*.16,a);
  }
  dot(g,gold,x,y,z+.006,r*.395,r*.395,r*.25);
}

// Alternating split willow splints weave in front of and behind the uprights.
// The handle bends over the origin, which is the grip used by the wrist.
export function herbBasket() {
  const g=new T.Group();
  const willow=0xb47842;
  loft(g,leather,[[0,-.595,0,.015,.011],[0,-.574,0,.178,.128],[0,-.503,0,.252,.173],
    [0,-.348,0,.289,.21],[0,-.337,0,.268,.202]],24,true);
  for(let i=0;i<20;i++) {
    const a=i*PI/10;
    seam(g,0xd9a065,.013,[[.185*cos(a),-.566,.136*sin(a)],[.25*cos(a),-.502,.18*sin(a)],
      [.295*cos(a),-.335,.211*sin(a)]],4);
  }
  for(let i=0;i<6;i++){
    const y=-.567+i*.038;
    const strip=surface(g,i%2?willow:0xc58b56,80,3,(u,v)=>{
      const a=-u*PI*2,t=(y+.58+.033*v)/.246;
      const r=.21+.092*(1-(1-t)**2)+.014*cos(10*a+i*PI)+.006*sin(v*PI);
      return [r*cos(a),y+.033*v,.727*r*sin(a)];
    });
    gradient(strip,0x8c5132,i%2?0xdba15a:0xcb8c4c,y,y+.021);
  }
  for(const s of sides){
    const rim:P[]=[], handle:P[]=[];
    for(let i=0;i<=72;i++){
      const a=2*PI*i/72;
      const r=.295+s*.009*cos(a*18);
      rim.push([r*cos(a),-.342+s*.012*sin(a*18),r*.724*sin(a)]);
      const h=.327+s*.007*sin(a*8);
      handle.push([h*.821*cos(a/2),h*sin(a/2)-.334,s*.009*cos(a*8)]);
    }
    seam(g,s<0?willow:0xdba366,.015,rim,96);
    seam(g,s<0?0x996038:0xe0a568,.016,handle,76);
  }
  oval(g,forest,0,-.339,0,.276,.093,.199);
  for(const s of sides){
    sprig(g,.12*s,-.326,-.064,-s*.572,.251);
    sprig(g,.186*s,-.34,.05,-s*.997,.207);
    for(const i of [0,1,2,3]){
      leaf(g,.103*s,-.323,.121,-s*(i*.56-.3),.196-i*.01,i%2?0x779b36:0xc3d859);
      dot(g,s>0?0xb24c32:0x567183,s*(.196+.031*cos(i*1.59)),-.275+.028*sin(i*1.59),.146+i*.004,.026);
    }
  }
  for(const [i,a] of [0,-1.12,1.09,-1.84,2.67].entries()){
    const b=joint(g,.014,-.286,.196);
    b.rotation.x=.27;
    b.rotation.z=a;
    leaf(b,0,0,.006*i,0,.126,i%2?0x8eb74f:lime);
  }
  daisy(g,-.111,-.242,.184,.04);
  return g;
}

function satchel(coat:T.Group){
  const hide=0xac6742, piping=0x613820;
  const across:P[]=[[-.251,1.292,.184],[-.169,1.122,.306],[-.066,.984,.362],
    [.079,.838,.384],[.23,.732,.382]];
  const strap=(path:P[])=>surface(coat,hide,2,path.length-1,(u,v)=>{
    const [x,y,z]=path[Math.round(v*(path.length-1))];
    return [x+.061*(u-.5),y+.053*(u-.5),z+.006*sin(u*PI)];
  });
  strap(across);
  strap(across.map<P>(([x,y,z])=>[x,y,-z+.008]).reverse());
  seam(coat,leather,.021,[[.23,.732,-.374],[.388,.707,-.207],[.42,.716,.031],[.39,.72,.261]]);
  for(const s of sides)seam(coat,piping,.006,across.map(([x,y,z])=>[x+.03*s,y+.026*s,z]),9);
  const buckle=joint(coat,-.055,.993,.366);
  buckle.rotation.z=.66;
  seam(buckle,gold,.008,[[-.044,-.035,0],[.044,-.035,0],[.044,.034,0],[-.044,.034,0],[-.044,-.035,0]],12);
  dot(buckle,gold,0,.009,0,.006,.026,.009);
  // Satchel sits slightly forward of the hip, clear of the lifting arm.
  const bag=joint(coat,.29,.675,.345);
  bag.scale.setScalar(1.133);
  bag.rotation.set(-.13,.27,.19);
  const shape=loft(bag,leather,[[0,-.155,0,.102,.042],[0,-.128,0,.186,.08],
    [0,-.063,0,.198,.089],[0,.094,0,.195,.086],[0,.139,0,.151,.054]],20,true);
  gradient(shape,0x78452e,0xba784c,-.16,.03);
  loft(bag,0xad6741,[[0,-.009,.096,.12,.012],[0,.017,.091,.171,.027],
    [0,.111,.076,.179,.037],[0,.146,.042,.152,.038]],16,true);
  seam(bag,piping,.007,[[-.18,.104,.063],[-.148,.006,.097],[0,-.013,.106],[.148,.006,.097],[.18,.104,.063]]);
  for(const s of sides){
    const x=.098*s;
    oval(bag,leather,x,.007,.107,.024,.094,.017);
    dot(bag,gold,x,.074,.12,.009);
    seam(bag,gold,.006,[[x-.028,-.029,.127],[x+.028,-.029,.127],[x+.028,.019,.127],[x-.028,.019,.127],[x-.028,-.029,.127]],12);
    const jar=joint(bag,-.197+s*.037,.004,.096-s*.028);
    jar.scale.setScalar(s>0?1.133:.89);
    jar.rotation.z=s*.169;
    const liquid=s>0?0x78ce46:0xd484b5;
    seam(jar,0xd4a66c,.007,[[.089,.056,-.052],[.012,.064,-.019],[0,.005,.006]],4);
    dot(jar,leather,0,-.008,0,.019,.026,.019);
    dot(jar,gold,0,-.017,0,.022,.009,.022);
    const glass=loft(jar,liquid,[[0,-.11,0,.012],[0,-.096,0,.039],[0,-.062,0,.043],
      [0,-.042,0,.027],[0,-.021,0,.017]],10,true);
    gradient(glass,liquid,0xf2eccc,-.058,-.041);
    dot(jar,cream,-.018,-.061,.038,.006,.012,.005,-.37);
  }
  sprig(bag,-.092,.114,0,.971,.157);
  sprig(bag,.126,.12,.014,-.893,.17);
  daisy(bag,-.079,.221,.017,.04);
  daisy(bag,-.137,.174,.048,.036);
  daisy(bag,-.038,.17,.052,.024);
  for(const s of sides){
    const cap=joint(bag,.054+s*.043,.103,.016);
    cap.rotation.z=-.31*s;
    if(s<0)cap.scale.setScalar(.679);
    oval(cap,cream,0,.061,0,.024,.074,.024);
    loft(cap,0xcc6231,[[0,.095,0,.015],[0,.108,0,.061],[0,.132,0,.052],[0,.165,0,.011]],12,true);
    for(let i=0;i<5;i++)dot(cap,cream,.049*cos(i*1.25),.135,.049*sin(i*1.25),.009);
  }
}

function cape(coat:T.Group) {
  // Both front corners are cut from the same scalloped hem as the back.
  const fold=(u:number,v:number):P=>{
    const a=(u-.5)*(2*PI-.601*(1-v)**1.5)+PI;
    const side=sin(a),front=cos(a),r=1+.021*cos(12*a)*(1-v);
    return [side*(.518-.223*v)*r,.921+.412*v+.125*side**2*(1-v),front*(.446-.179*v)*r];
  };
  const cloth=surface(coat,moss,64,7,fold);
  surface(coat,forest,64,7,fold,true);
  gradient(cloth,0x6c8240,0x3f563b,.964,1.301);
  const hem:P[]=[];
  for(let i=0;i<=80;i++)hem.push(fold(i/80,0));
  seam(coat,forest,.012,hem,82);
  for(let i=0;i<62;i++){
    const stitch:P[]=[];
    for (const k of [0,.3,.6]){
      const [x,y,z]=fold((i+k)/62,.087);
      stitch.push([x*1.018,y,z*1.018]);
    }
    seam(coat,0xe8d992,.0036,stitch,2);
  }
  for(const s of sides){
    const collar=joint(coat,.228*s,1.262,.211);
    collar.rotation.set(0,.591*s,.336*s,"YXZ");
    oval(collar,forest,0,-.008,0,.279,.106,.138);
    oval(collar,0x6e8945,0,.024,.009,.288,.079,.152);
    seam(coat,forest,.012,[[.135*s,.921,.435],[.056*s,1.115,.378],[.013*s,1.167,.357]]);
    const embroidery=joint(coat,.231*s,.996,.38);
    embroidery.rotation.set(-.343,s*.564,-s*.23,"YXZ");
    for(const i of [-1,0,1]){
      const l=i?.077:.125;
      const thread=joint(embroidery,0,0,.009);
      thread.rotation.z=i*1.061;
      for(const j of sides)seam(thread,0xd6c37d,.005,[[0,0,0],[j*l*.165,l*.535,0],[0,l,0]],5);
    }
    const pin=joint(coat,0,1.171,.394);
    pin.rotation.z=-s*1.06;
    pin.rotation.x=.253;
    const l=s>0?.17:.102;
    oval(pin,gold,0,l*.5,0,l*.231,l*.525,.021);
    seam(pin,0x93622c,.006,[[0,0,0],[0,l*.5,.023],[0,l,.003]],5);
    for(const j of sides)seam(pin,cream,.004,[[0,l*.36,.022],[j*l*.085,l*.49,.023],[j*l*.184,l*.612,.013]],3);
  }
  oval(coat,moss,0,1.254,-.186,.355,.16,.197);
  const ribbon=joint(coat,.206,1.314,.365);
  ribbon.rotation.set(-.37,.523,.251,"YXZ");
  oval(ribbon,0xc99153,0,-.088,0,.071,.154,.024);
  for(const j of [-1,0,1]){
    seam(ribbon,j?0xfae2a5:leather,.008,[[-.052,-.122+.025*j,.014],[0,-.145+.031*j,.026],[.052,-.122+.025*j,.014]],5);
  }
  for(let i=-2;i<3;i++)dot(ribbon,0xd3a561,.024*i,-.219,.016,.008,.039,.008);
}

export function mossBody() {
  const coat=new T.Group(), sleeve=new T.Group(), hand=new T.Group(), thigh=new T.Group(), boot=new T.Group();
  const belly=loft(coat,fur,[[0,.406,0,.094,.08],[0,.49,0,.321,.247],[0,.71,0,.414,.341],
    [0,.916,0,.398,.345],[0,1.25,0,.338,.29],[0,1.42,0,.175,.182]],28,true);
  gradient(belly,sable,fur,.587,1.153);
  down(belly,.054,(x,y,z)=>y>.477&&y<.974?[.954*x,-.883,.503*z]:null);
  cape(coat);
  satchel(coat);
  oval(sleeve,fur,0,-.123,0,.154,.264,.152);
  oval(sleeve,forest,0,-.039,0,.181,.156,.195);
  oval(sleeve,moss,0,-.037,0,.182,.125,.201);

  // Taper a few little tufts away from the wrist and heel to soften each joint.
  const wrist=loft(hand,fur,[[0,-.327,0,.038],[0,-.225,0,.144],[0,-.117,0,.149],
    [0,-.026,0,.133],[0,.083,0,.094]],15,true);
  gradient(wrist,sable,fur,-.264,-.044);
  down(wrist,.03,(x,y,z)=>y<-.065?[x*2,.946,z*2]:null);
  oval(hand,sable,0,-.266,.006,.149,.149,.143);
  oval(hand,rose,0,-.243,.144,.056,.045,.017);
  for(const s of sides)dot(hand,rose,.029*s,-.261,.145,.037,.029,.013);
  for(const n of [-1.5,-.5,.5,1.5]) {
    const y=-.359+.024*n*n;
    oval(hand,sable,.069*n,y,.058,.054,.071,.075,n*.328);
    oval(hand,rose,.066*n,y+.004,.134,.024,.03,.014,n*.328);
  }
  oval(thigh,fur,0,-.132,0,.162,.265,.166);
  const heel=loft(boot,fur,[[0,-.426,0,.072],[0,-.33,0,.143],[0,-.247,0,.148],
    [0,-.099,0,.166,.181],[0,.014,0,.144],[0,.101,0,.072]],16,true);
  gradient(heel,sable,fur,-.37,-.146);
  down(heel,.029,(x,y,z)=>y>-.164?[x*2.42,-.925,z*2.4]:null);
  oval(boot,sable,0,-.336,.049,.169,.145,.219);
  oval(boot,rose,0,-.476,.053,.064,.014,.062);
  for(const n of [-1,0,1]){
    oval(boot,sable,n*.086,-.363,.179,.079,.102,.111);
    oval(boot,rose,n*.073,-.451,.19,.031,.012,.028);
  }
  return {coat,sleeve,hand,thigh,boot};
}

export function mossTail() {
  const tail=new T.Group(), g=joint(tail,0,0,0);
  g.rotation.z=-.143;
  const curve=loft(g,fur,[[0,0,0,.068],[.202,-.129,-.184,.096],[.484,-.221,-.243,.126],
    [.74,-.164,-.203,.149],[.889,.054,-.167,.126],[.928,.314,-.174,.142],
    [1.011,.493,-.159,.121],[1.145,.605,-.138,.002]],16);
  gradient(curve,fur,0x494043,.165,.62);
  down(curve,.037,(x,y)=>x>.416&&x<1.096&&Math.abs(y-.213)>.053?[.517+.281*cos(y*4),.64,-.118]:null);
  for(const s of sides){
    const tie=joint(g,.916,.214+s*.026,-.172);
    tie.rotation.z=s*.087-.126;
    loft(tie,s>0?0xa2ac58:0x899442,[[0,-.033,0,.128],[0,0,0,.148],[0,.03,0,.132]],20,true);
    leaf(g,1.032,.21,-.091,-1.658+s*.662,.178,s>0?lime:moss);
  }
  seam(g,moss,.017,[[1.048,.211,-.099],[1.135,.135,-.103],[1.178,-.032,-.059]],7);
  return tail;
}
