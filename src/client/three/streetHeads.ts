import { paint, gradient, surface } from "./sculpt";
import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { joint, loft, oval, part } from "./snowHeads";

type StreetAvatar = "kid" | "phone";
type Point = [number, number, number];
type Knot = [...Point, number, number?];
const sides = [-1, 1] as const;
const { sin, cos, abs, PI, sqrt, exp } = Math;
const { lerp, smoothstep } = T.MathUtils;
const ink = 0x302032, peach = 0xffd1af, ivory = 0xffe5d6, cloud = 0xfffdfa;
const blue = 0x4773a8, indigo = 0x253959, saffron = 0xffd375, red = 0xc33d42;
// Use one closed cheek surface for the complexion and each layer of painted detail.
// The superellipse keeps the jaw round without flattening the face in profile.
const power=(x:number)=>Math.sign(x)*abs(x)**(2/2.28);
function point(x:number,y:number,offset:number):Point{
  const z=.112+.49*Math.max(0,1-abs(x/.576)**2.28-abs((y+.041)/.512)**2.28)**(1/2.28);
  return [x,y,z+offset];
}
function dot(g:T.Group,color:number,x:number,y:number,w:number,h:number,z:number,n=16,m=3) {
  return surface(g,color,n,m,(u,v)=>point(x+w*v*sin(2*PI*u),y+h*v*cos(2*PI*u),z));
}
function pen(g:T.Group,color:number,side:number,depth:number,...pts:Point[]) {
  const arc=new T.CatmullRomCurve3(pts.map(p=>new T.Vector3(...p)),false,"catmullrom",.35);
  surface(g,color,pts.length*3,2,(u,v)=>{
    const p=arc.getPoint(u), t=arc.getTangent(u);
    const r=(v*2-1)*p.z/Math.hypot(t.x,t.y);
    return point(side*(p.x-r*t.y),p.y+r*t.x,depth);
  },side<0);
}

function eye(head:T.Group,s:number,kid:boolean) {
  const opened=joint(head,0,0,0), wink=joint(head,0,0,0);
  opened.userData={eye:s,closed:false};
  wink.userData={eye:s,closed:true};
  wink.visible=false;
  const x=kid?.219:.236, y=kid?-.147:-.185, h=kid?.136:.108;
  const irisX=s*(x-.012), irisY=y-(kid?.006:.012);
  const liner=kid?0x41212a:0x312237;
  const eyeWhite=surface(opened,cloud,28,10,(u,v)=>{
    const t=2*u-1, arch=sqrt(1-t*t);
    const yy=kid ? y+.01*t+h*arch*(2*v-1) : y+.002*t+h*arch*(1.81*v-1.04);
    return point(s*(x+.141*t),yy,.003);
  },s<0);
  const pearl=new T.Color(cloud), ash=new T.Color(0xc3c1d1), tint=new T.Color();
  paint(eyeWhite,(_,yy)=>tint.lerpColors(pearl,ash,smoothstep((yy-y)/h,.32,.85)));
  const iris=dot(opened,cloud,irisX,irisY,kid?.082:.087,h*.904,.006,28,10);
  const shade=new T.Color(kid?0x391f28:0x28213a), jewel=new T.Color(kid?0xb45e32:0x746caa);
  const glow=new T.Color(kid?0xffbf5e:0x91e2fc);
  paint(iris,(_,yy,_z,i)=>{
    const t=(irisY-yy)/h;
    return tint.lerpColors(shade,jewel,smoothstep(t,-.39,.69))
      .lerp(glow,smoothstep(t,.48,.86)).lerp(shade,smoothstep(i/29,8,10));
  });
  dot(opened,0x221a2a,irisX,irisY+.019,.047,h*.64,.008,22,6);
  dot(opened,cloud,irisX-.03,irisY+.048,.024,.024,.010);
  dot(opened,kid?0xffdeb3:0xaecfff,irisX+.043,irisY-.018,.01,.009,.010);
  dot(opened,kid?0xffc079:0xa8eeff,irisX-.023,irisY-h*.585,.018,.009,.010);
  if(kid){
    pen(opened,liner,s,.013,[.078,-.141,.001],[.102,-.076,.005],[.168,-.019,.011],
      [.241,-.006,.014],[.313,-.034,.014],[.36,-.125,.001]);
    pen(head,ink,s,.005,[.093,.037,.001],[.159,.084,.022],[.215,.089,.019],[.317,.025,.001]);
  }else{
    pen(opened,liner,s,.013,[.096,-.186,.001],[.145,-.126,.012],[.227,-.099,.018],
      [.317,-.112,.021],[.377,-.14,.012],[.405,-.137,.001]);
    pen(opened,liner,s,.013,[.33,-.12,.009],[.362,-.15,.013],[.378,-.182,.001]);
    pen(head,0x44304a,s,.005,[.098,-.008,.001],[.164,.023,.009],[.238,.042,.013],[.349,.026,.001]);
  }
  pen(wink,liner,s,.006,[x-.114,y-.021,.001],[x-.063,y+.026,.016],[x+.019,y+.043,.02],
    [x+.093,y+.02,.012],[x+.132,y-.013,.001]);
  pen(wink,0xdc8e87,s,.005,[x-.044,y-.038,.001],[x+.008,y-.022,.006],[x+.091,y-.034,.001]);
}

function mouth(head:T.Group,kid:boolean) {
  const smile=joint(head,0,0,0), laugh=joint(head,0,0,0);
  smile.userData.mouth="smile";
  laugh.userData.mouth="laugh";
  laugh.visible=false;
  if(kid) pen(smile,0x883f39,1,.005,[-.09,-.341,.001],[-.047,-.354,.007],[.007,-.352,.008],[.068,-.33,.008],[.105,-.307,.001]);
  else pen(smile,0x98495b,1,.005,[-.073,-.344,.001],[-.011,-.363,.008],[.041,-.361,.007],[.079,-.337,.001]);
  const lip=(color:number,w:number,y:number,h:number,arch:number,z:number)=>{
    surface(laugh,color,24,6,(u,v)=>{
      const x=u*2-1, a=1-x*x;
      return point((kid?1:.76)*x*w,y+lerp(-h*a**.72,arch*a,v),z);
    });
  };
  lip(0x73293c,.134,-.316,.118,-.012,.004);
  lip(0xef7681,.105,-.38,.046,.017,.007);
  lip(cloud,.113,-.327,.023,-.009,.008);
}

function face(head:T.Group,kid:boolean) {
  const skin=kid?peach:ivory;
  const shell=surface(head,skin,76,44,(u,v)=>{
    const a=2*PI*(u-.5), b=PI*(v-.5);
    return [.576*power(sin(a)*cos(b)),-.041+.512*power(sin(b)),.112+.49*power(cos(a)*cos(b))];
  });
  const tone=new T.Color(), base=new T.Color(skin), blush=new T.Color(kid?0xff827c:0xff969a);
  const shade=new T.Color(kid?0xf5aa8c:0xf5bfaf);
  paint(shell,(x,y,z)=>{
    const cheek=exp(-(((abs(x)-.323)/.125)**2+((y+.296)/.058)**2));
    return tone.lerpColors(base,shade,.75*smoothstep(y,-.08,.206)+.36*smoothstep(-y,.38,.55))
      .lerp(blush,.77*cheek*smoothstep(z,.23,.4));
  });
  for(const s of sides) {
    const ear=joint(head,s*.553,-.164,.073);
    ear.rotation.y=s*.55;
    oval(ear,skin,0,0,0,.115,.141,.078,-s*.24);
    oval(ear,kid?0xe88368:0xe99382,.014*s,.006,.045,.077,.094,.037,-s*.28);
    oval(ear,kid?0xffaa82:0xffb4a0,.011*s,-.019,.062,.06,.055,.025,-s*.21);
    oval(ear,skin,-s*.041,-.029,.073,.044,.036,.022);
    eye(head,s,kid);
    for(let i=0;i<3;i++) {
      const x=.28+.037*i;
      pen(head,kid?0xd07662:0xe69798,s,.004,[x-.011,-.326,.001],[x,-.308,.005],[x+.018,-.292,.001]);
    }
  }
  if(kid) pen(head,0xe69774,1,.003,[-.026,-.248,.001],[-.01,-.23,.007],[.024,-.228,.002]);
  else dot(head,0x785263,.384,-.25,.009,.009,.005);
  mouth(head,kid);
}

// Rounded nape with a high hairline in front. The bangs wrap around both
// this shell and the forehead, keeping the silhouette solid as the head turns.
function hair(head:T.Group,kid:boolean) {
  const dark=kid?0x100f1f:0x13152a, light=kid?0x2a273c:0x363752;
  const cap=surface(head,dark,76,28,(u,v)=>{
    const a=2*PI*(u-.5), lower=.12-1.62*smoothstep(abs(a),.66,1.61);
    const b=lerp(lower,PI/2,v);
    return [.642*sin(a)*cos(b),.067+.616*sin(b),-.066+.602*cos(a)*cos(b)];
  });
  gradient(cap,dark,light,-.12,.69);
  const tuft=(g:T.Group,ks:Knot[],facets=12)=>{
    const strand=loft(g,dark,ks,facets);
    const root=new T.Color(dark), tip=new T.Color(light), luster=new T.Color(kid?0x795963:0x7583ac);
    const color=new T.Color(), side=ks.at(-1)![0]>ks[0][0]?-1:1;
    // Dye a crescent on the upper edge of each swept lock.
    paint(strand,(_,y,_z,i)=>{
      const a=(i%facets)*2*PI/facets;
      const ridge=Math.max(0,cos(a)*side*.78+sin(a)*.626)**7;
      const t=Math.floor(i/facets)/((ks.length-1)*3);
      return color.lerpColors(root,tip,smoothstep(y,-.19,.69))
        .lerp(luster,.7*ridge*sin(PI*t)**2);
    });
  };
  for(const s of sides) {
    const mirror=(ks:Knot[])=>tuft(head,ks.map(([x,y,z,w,d])=>[x*s,y,z,w,d]));
    mirror([[.357,.339,.061,.113,.104],[.521,.153,.104,.134,.156],
      [.54,-.069,.182,.089,.101],[.502,-.21,.237,.001]]);

    if(kid) {
      mirror([[.275,.12,-.146,.243,.307],[.518,.154,-.131,.225,.365],
        [.776,.142-.047*s,-.247,.142,.247],[1,.052-.084*s,-.455,.001]]);
      mirror([[.294,-.043,-.208,.188,.208],[.515,-.096,-.235,.152,.193],
        [.708,-.139,-.319,.085,.129],[.856,-.252,-.431,.001]]);
      mirror([[.209,-.169,-.234,.129,.174],[.412,-.236,-.294,.104,.172],[.637,-.361,-.423,.001]]);
      mirror([[.065,.204,-.327,.193,.183],[.257,.307,-.476,.242,.241],[.492,.395,-.586,.156,.131],[.722,.33,-.791,.001]]);
      mirror([[.021,-.006,-.431,.191,.174],[.193,-.023,-.573,.207,.185],[.44,-.069,-.643,.117,.142],[.646,-.211,-.805,.001]]);
    }else{
      mirror([[.069,.615,.057,.041,.038],[.371,.496,.159,.125,.105],[.557,.268,.206,.115,.129],
        [.575,.046,.237,.082,.096],[.543,-.168,.249,.001]]);
    }
  }
  if(!kid) {
    // Sweep curled locks up to the crown, narrowing into the nape.
    for(let k=-6;k<=6;k++){
      const a=PI+k*.325, end=-.94+.126*abs(k)+.061*sin(k*9);
      const strand=surface(head,dark,14,19,(u,v)=>{
        const elevation=lerp(end,1.48,v);
        const fullness=smoothstep(v,0,.271);
        const angle=a-.24*fullness*sin(2*PI*u)-.097*v;
        const swell=sin(PI*v)**.69;
        const r=cos(elevation)*(.637-.083*cos(2*PI*u)*swell-.067*smoothstep(v,.492,.94));
        return [r*sin(angle),.067+.613*sin(elevation),-.057+r*.969*cos(angle)];
      });
      const root=new T.Color(dark), tip=new T.Color(light), gloss=new T.Color(0x61759f);
      const tone=new T.Color();
      paint(strand,(x,y,_z,i)=>{
        const edge=sin(PI*(i%15)/14)**5;
        const band=exp(-(((y-.31+.12*x*x)/.062)**2));
        return tone.lerpColors(root,tip,smoothstep(y,-.237,.612)).lerp(gloss,edge*(.045+.45*band));
      });
    }
  }
  const crown=joint(head,-.037,.447,-.084,"wiggle");
  if(kid){
    tuft(crown,[[.046,-.063,.044,.229,.298],[.038,.102,.045,.237,.308],
      [-.064,.325,-.073,.166,.213],[-.34,.481,-.315,.001]],16);
    tuft(head,[[-.101,.318,-.032,.222,.301],[-.359,.449,-.025,.211,.253],
      [-.636,.58,-.029,.141,.206],[-.952,.532,-.135,.001]],16);
    tuft(head,[[.057,.298,-.067,.207,.261],[.298,.392,.046,.211,.296],
      [.477,.35,.038,.145,.243],[.686,.19,-.166,.001]]);
    tuft(head,[[-.119,.345,-.307,.178,.183],[-.256,.519,-.429,.127,.165],[-.505,.661,-.533,.001]]);
    tuft(crown,[[-.043,.138,.131,.012],[-.191,.341,.082,.01],[-.399,.404,.018,.001]],6);
    tuft(head,[[-.407,.173,.142,.014],[-.635,.349,.167,.011],[-.857,.398,.117,.001]],6);
    tuft(head,[[.221,.417,.106,.013],[.468,.598,.06,.01],[.683,.683,-.081,.001]],6);
  }else{
    tuft(crown,[[.045,.131,.018,.102,.116],[-.037,.229,.049,.059,.073],
      [-.174,.301,.087,.032,.042],[-.271,.244,.137,.001]]);
    tuft(crown,[[.026,.097,.007,.088,.085],[.059,.239,.029,.037,.042],[.193,.304,.038,.001]]);
  }

  // Staggered strands. Cross-sections use the local face depth, not a
  // single planar fringe. A narrow blue reflection runs across the bangs.
  const bang=(knots:Point[],layer:number)=>{
    const rows=[new T.Vector3(.012,.682,.004),...knots.map(p=>new T.Vector3(...p))];
    const spine=new T.CatmullRomCurve3(rows,false,"catmullrom",.36);
    const strand=surface(head,dark,16,24,(u,v)=>{
      const row=spine.getPoint(v);
      const a=(u-.5)*2*PI, x=row.x+row.z*sin(a), y=row.y;
      const skull=-.057+.618*sqrt(Math.max(.001,1-(x/.642)**2-((y-.067)/.616)**2));
      const skin=y>.48?0:point(x,y,0)[2];
      const z=.5*(skull+skin+Math.hypot(skull-skin,.06));
      const swell=.75*Math.min(row.z,.139);
      const slope=smoothstep(v,0,.42);
      const relief=(.026+layer)*slope+swell*(cos(a)-.56);
      return [x,y+.324*relief*(1-slope),z-.026*(1-slope)+relief];
    },true);
    const base=new T.Color(dark), top=new T.Color(light), glow=new T.Color(kid?0x826472:0x8597ca);
    const color=new T.Color();
    paint(strand,(x,y,_z,i)=>{
      const side=(i%17)/16-.5;
      const rim=Math.max(0,cos(2*PI*side))**3;
      const t=y-.308+.485*x*x;
      const shine=exp(-((t/.051)**2));
      const glint=exp(-(((t+.034)/.013)**2+((x+.226)/.048)**2));
      const thread=exp(-(((side+.134)/.031)**2+((t+.019)/.149)**2));
      return color.lerpColors(base,top,smoothstep(y,-.21,.57))
        .lerp(glow,(.063+.43*shine+.48*glint)*rim+.16*thread);
    });
  };
  for(const s of sides) bang([[s*.22,.545,.052],[s*.392,.321,.161],[s*.483,.064,.107],
    [s*.488,kid?-.066:-.275,.001]],.005);
  if(kid) {
    bang([[-.082,.58,.043],[-.236,.32,.16],[-.334,.139,.063],[-.365,-.006,.001]],.019);
    bang([[.169,.55,.077],[.312,.357,.153],[.366,.158,.064],[.309,.038,.001]],.021);
    bang([[.124,.58,.078],[.133,.35,.139],[.096,.18,.073],[.039,.003,.001]],.033);
    bang([[-.044,.613,.054],[-.101,.366,.161],[-.109,.192,.097],[-.072,-.029,.001]],.046);
  }else{
    bang([[.08,.563,.067],[-.15,.4,.162],[-.314,.17,.13],[-.374,-.05,.073],[-.412,-.189,.001]],.02);
    bang([[.166,.524,.089],[.341,.348,.158],[.402,.101,.104],[.399,-.119,.001]],.026);
    bang([[.116,.554,.031],[.217,.382,.137],[.26,.124,.132],[.337,-.096,.001]],.042);
    bang([[.034,.621,.052],[.025,.376,.159],[-.03,.122,.133],[-.175,-.082,.001]],.043);
    bang([[.031,.567,.063],[-.124,.366,.141],[-.206,.143,.128],[-.238,-.034,.063],[-.317,-.101,.001]],.05);
    bang([[.021,.579,.034],[.13,.346,.092],[.115,.122,.084],[.041,-.162,.001]],.067);
    bang([[.124,.447,.021],[.212,.226,.049],[.208,.046,.039],[.226,-.093,.001]],.076);
  }
}

export function makeStreetHead(avatar:StreetAvatar) {
  const head=new T.Group();
  head.name=avatar;
  face(head,avatar==="kid");
  hair(head,avatar==="kid");
  return head;
}

function cord(g:T.Group,c:number,r:number,...pts:Point[]) {
  const path=new T.CatmullRomCurve3(pts.map(p=>new T.Vector3(...p)));
  part(g,c,new T.TubeGeometry(path,4*(pts.length-1),r,7));
}

function cuff(g:T.Group,c:number,y:number,r:number,h:number,base=r) {
  part(g,c,new T.CylinderGeometry(r,base,h,18),0,y);
}

// Follow an elliptical garment on a bias so the overlap reads as wrapped fabric.
function binding(g:T.Group,c:number,y:number,r:number,d:number,h:number,slope=0) {
  const strip=surface(g,c,32,4,(u,v)=>{
    const a=PI*2*u, bulge=.006*sin(PI*v);
    return [(r+bulge)*sin(a),y+h*(v-.5)+slope*sin(a),(d+bulge)*cos(a)];
  });
  gradient(strip,c,0xffe2ae,y-h/2,y+h*5);
}

function gi(coat:T.Group) {
  gradient(loft(coat,blue,[[0,.68,0,.33,.258],[0,.731,0,.364,.283],[0,.908,0,.308,.247],
    [0,1.1,0,.332,.281],[0,1.242,0,.334,.253],[0,1.365,0,.222,.166]],28,true),indigo,blue,.68,1.21);
  oval(coat,peach,0,1.339,.082,.219,.133,.203);
  binding(coat,indigo,.733,.366,.286,.042);
  for(const s of sides) {
    loft(coat,indigo,[[.213*s,1.387,.106,.045],[.178*s,1.283,.216,.062,.038],
      [.027*s,1.14,.268+(s>0?.029:0),.055,.024],[-.176*s,.944,.224,.059,.023]],12);

    cord(coat,0x81a8d6,.009,[.183*s,1.33,.199],[.137*s,1.266,.259],
      [.029*s,1.177,.285+(s===1?.034:0)],[-.127*s,.996,.279]);
    cord(coat,saffron,.029,[.047*s,1.103,.335],[.208*s,1.203,.253],[.294*s,1.326,.092],
      [.28*s,1.359,-.089],[.219*s,1.273,-.237],[0,1.127,-.366]);
    oval(coat,saffron,s*.062,1.101,.339,.069,.042,.034,s*.286);
    loft(coat,0xf8b852,[[.023*s,1.091,.353,.016],[.062*s,1.033,.336,.023],
      [.098*s,.986,.321,.012]],8);
  }
  oval(coat,0xd78b38,0,1.096,.367,.041,.044,.031);
  gradient(loft(coat,red,[[0,.828,0,.342,.283],[0,.889,0,.35,.294],[0,.957,0,.335,.281]],32,true),
    0x802539,0xed5342,.82,.942);
  binding(coat,red,.885,.35,.295,.057,.036);
  oval(coat,0xef5440,-.15,.893,.274,.088,.068,.066,.34);
  for(const s of sides) {
    const end=-.171+.122*s;
    gradient(loft(coat,red,[[-.15,.887,.288,.031,.018],[-.147+.039*s,.802,.322,.048,.025],
      [end,.653+s*.059,.349,.049,.015]],10),s===1?0xff5840:0xcd3531,0x8c2036,.678,.869);
    const loop=joint(coat,-.15+.066*s,.918,.302);
    loop.rotation.z=s*.38;
    oval(loop,red,.047*s,0,0,.085,.043,.024);
    oval(loop,0x832436,.068*s,0,.012,.047,.025,.014);
  }

  const staff=joint(coat,.051,1.081,-.393);
  staff.rotation.set(-.29,0,-1.051);
  cuff(staff,0xae2735,0,.056,2.022);
  cord(staff,0xf76652,.009,[-.029,-.969,.047],[-.029,0,.047],[-.029,.969,.047]);
  for(const s of sides) {
    cuff(staff,saffron,.898*s,.061,.128);
    cuff(staff,0xd78941,.854*s,.063,.015);
    cuff(staff,0xffeba4,.942*s,.063,.015);
    cuff(staff,0xa66a40,.963*s,.062,.017);
    cuff(staff,0x7e3430,.815*s,.06,.021);
    oval(staff,0xef6a4a,0,1.011*s,0,.056,.014,.056);
    cuff(staff,indigo,.14*s,.074,.147);
    cuff(staff,0xb57949,.21*s,.077,.024);
    cuff(staff,0xac6a41,.077*s,.077,.022);
    cuff(staff,0x446094,.146*s,.077,.017);
  }
}

function nightSky(g:T.Group,base:number) {
  oval(g,0xffdb8a,-.018,-.003,0,.05,.05,.004);
  oval(g,base,.004,.01,.003,.043,.043,.004);
  for(const [x,y,r] of [[.026,.019,.022],[.049,-.019,.012],[-.058,.047,.009]]) {
    // Four concave arcs converge in the centre of each embroidered star.
    surface(g,0xffefc1,16,1,(u,v)=>{
      const a=u*PI*2;
      return [x+r*v*sin(a)**3,y+r*1.24*v*cos(a)**3,.009];
    });
  }
}

function hoodie(coat:T.Group) {
  const cool=0xcad5e9;
  gradient(loft(coat,cloud,[[0,.687,0,.328,.267],[0,.756,0,.343,.279],[0,.821,0,.364,.293],
    [0,1.048,0,.333,.269],[0,1.266,0,.359,.247],[0,1.394,0,.226,.172]],30,true),cool,cloud,.66,1.221);
  // The fallen hood flares at the shoulders and tapers below the stitched patch.
  const hood=loft(coat,cloud,[[0,.981,-.307,.019,.013],[0,1.043,-.297,.169,.104],
    [0,1.167,-.243,.322,.229],[0,1.296,-.169,.39,.296],[0,1.372,-.147,.366,.265]],24,true);
  gradient(hood,0xb2c1e0,cloud,.987,1.277);
  oval(coat,cloud,0,1.339,-.162,.398,.089,.318);
  const patch=joint(coat,0,1.151,-.469);
  patch.rotation.set(-.32,PI,0);
  oval(patch,0x93a5c7,0,0,-.017,.111,.101,.035);
  oval(patch,0x444775,0,0,.008,.098,.09,.019);
  nightSky(joint(patch,.002,0,.026),0x444775);
  binding(coat,0xadbdd8,.741,.348,.283,.023);
  gradient(loft(coat,cloud,[[0,.782,.224,.232,.072],[0,.835,.217,.275,.102],
    [0,.91,.211,.222,.108],[0,.996,.203,.144,.086]],18,true),cool,cloud,.782,.975);
  part(coat,0x566a95,new T.BoxGeometry(.082,.049,.023),.146,.833,.301);
  part(coat,0xffde8f,new T.BoxGeometry(.031,.017,.024),.146,.833,.302);
  for(const s of sides) {
    cord(coat,0xb0b7c8,.009,[.116*s,.991,.267],[.177*s,.918,.278],[.256*s,.867,.252]);
    cord(coat,cloud,.046,[.351*s,1.351,-.173],[.338*s,1.325,.065],[.232*s,1.288,.196],[.104*s,1.23,.258]);
    oval(coat,0x8590a9,.102*s,1.231,.293,.031,.031,.012);
    cord(coat,cloud,.013,[.102*s,1.231,.309],[.121*s,1.111,.327],[.093*s,.986+.027*s,.319]);
    oval(coat,0x7783a3,.093*s,.986+.027*s,.317,.018,.032,.019);
  }
}

function handset() {
  const phone=new T.Group();
  phone.position.set(0,1.235,.565);
  phone.rotation.x=.372;
  // Two-tone case, moon sticker and the cool blue screen visible in profile.
  part(phone,0x2a2c48,new RoundedBoxGeometry(.259,.414,.051,1,.022));
  part(phone,0x7378a0,new RoundedBoxGeometry(.25,.408,.04,1,.018),0,0,.011);
  part(phone,0x84e3fd,new RoundedBoxGeometry(.229,.376,.008,1,.004),0,0,-.026);
  part(phone,0x363452,new RoundedBoxGeometry(.108,.121,.022,1,.011),-.052,.127,.036);
  for(const [x,y] of [[-.074,.153],[-.074,.101],[-.03,.127]]) {
    oval(phone,0x949cc0,x,y,.047,.025,.025,.009);
    oval(phone,0x161a32,x,y,.054,.019,.019,.008);
    oval(phone,0x87c6fa,x-.004,y+.006,.061,.008,.007,.003);
  }
  oval(phone,0xfff4c4,-.03,.168,.049,.01,.01,.005);
  nightSky(joint(phone,.007,-.033,.033),0x7378a0);
  return phone;
}

function limbs(sleeve:T.Group,hand:T.Group,thigh:T.Group,boot:T.Group,kid:boolean) {
  const skin=kid?peach:ivory, cloth=kid?blue:cloud, edge=kid?indigo:0xd2daec;
  const pants=kid?0x395880:0x3a3a58;
  gradient(loft(sleeve,cloth,[[0,-.33,0,.067,.071],[0,-.236,0,.138,.142],
    [0,-.184,0,.159,.162],[0,-.139,0,.15,.154],[0,-.055,0,.157,.159],
    [0,.061,0,.119,.119],[0,.112,0,.037,.038]],16,true),kid?0x2e4772:0xc4d2ed,cloth,-.317,-.089);
  if(kid) {
    cuff(sleeve,indigo,-.224,.154,.072);
    cuff(sleeve,0x91b7e3,-.192,.163,.016);
    oval(hand,skin,0,-.069,0,.092,.171,.095);
    cuff(hand,red,-.166,.109,.141,.103);
    cuff(hand,0x992a32,-.13,.11,.019);
    binding(hand,0xe04b35,-.181,.109,.109,.042,.031);
  } else {
    gradient(loft(hand,cloud,[[0,-.192,0,.106],[0,-.138,0,.151],[0,-.094,0,.142],
      [0,-.046,0,.152],[0,.078,0,.106],[0,.106,0,.067]],16,true),0xc4d2ed,cloud,-.192,-.093);
    cuff(hand,edge,-.195,.131,.099,.112);
    cuff(hand,0xa6b5d3,-.212,.121,.014);
  }
  oval(hand,skin,0,-.294,.006,.108,.119,.113);
  oval(hand,skin,.079,-.275,.062,.047,.063,.048,-.39);
  oval(thigh,pants,0,-.137,0,.17,.262,.166);
  gradient(loft(boot,pants,[[0,-.171,0,.099],[0,-.149,0,.138],[0,-.104,0,.127],
    [0,-.036,0,.149],[0,.062,0,.118],[0,.11,0,.032]],16,true),kid?0x2a4160:0x282b47,pants,-.131,.006);
  cuff(boot,kid?indigo:edge,-.198,.116,.145,.103);
  cuff(boot,kid?red:0x7489b6,-.154,.119,.036);
  oval(boot,kid?0x452a38:cloud,0,-.34,.049,.143,.119,.209);
  oval(boot,kid?0x241c30:0x8494ae,0,-.427,.072,.153,.053,.231);
  oval(boot,kid?0xc8593b:0xc0cff0,0,-.402,.071,.154,.036,.232);
  for(const s of sides) cord(boot,kid?red:0x7082b0,.011,
    [s*.129,-.342,-.033],[s*.141,-.325,.061],[s*.126,-.353,.147]);
  for(const s of sides) {
    const z=.165-.033*s;
    const y=(x:number)=>-.34+.118*sqrt(1-(x/.143)**2-((z-.049)/.209)**2);
    cord(boot,kid?saffron:0x9cacc9,.012,[-.079,y(.079),z],[0,y(0),z],[.079,y(.079),z]);
  }
}

export function streetBody(avatar:StreetAvatar) {
  const coat=new T.Group(), sleeve=new T.Group(), hand=new T.Group();
  const thigh=new T.Group(), boot=new T.Group();
  if(avatar==="kid") gi(coat);
  else hoodie(coat);
  limbs(sleeve,hand,thigh,boot,avatar==="kid");
  return avatar==="kid" ? {coat,sleeve,hand,thigh,boot} : {coat,sleeve,hand,thigh,boot,phone:handset()};
}
