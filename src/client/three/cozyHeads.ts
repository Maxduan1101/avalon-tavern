import * as T from "three";

type Cozy = "moss" | "bun";
type Point = [number, number, number];
type Knot = [...Point, number];
const sides = [-1,1];
const small = new T.SphereGeometry(1,9,6), round = new T.SphereGeometry(1,16,11), large = new T.SphereGeometry(1,26,18);
const paints = new Map<number,T.MeshStandardMaterial>();
const cream = 0xfff6dc, ink = 0x171321, fur = 0x21202b, honey = 0xe4a551, gold = 0xffcf7d, wheat = 0xffde94;

function group(parent:T.Group, x:number, y:number, z:number, angle = 0) {
  const g = new T.Group();
  g.position.set(x,y,z);
  g.rotation.z = angle;
  parent.add(g);
  return g;
}

function mesh(g:T.Group, color:number, geo:T.BufferGeometry) {
  if (!paints.has(color)) paints.set(color,new T.MeshStandardMaterial({color}));
  const m = new T.Mesh(geo,paints.get(color));
  g.add(m);
  return m;
}

function oval(g:T.Group, color:number, x:number,y:number,z:number, w:number,h:number,d:number, angle = 0) {
  const r = Math.max(w,h,d);
  const m = mesh(g,color,r>.36 ? large : r>.095 ? round : small);
  m.scale.set(w,h,d);
  m.position.set(x,y,z);
  m.rotation.z = angle;
  return m;
}

// A ring may bend in height as well as in width, e.g. the lifted front of the brim.
function rings(g:T.Group, color:number, n:number, rows:number, sample:(row:number,c:number,s:number)=>Point) {
  const v:number[] = [], idx:number[] = [];
  for (let j=0; j<rows; j++) for (let i=0; i<n; i++) {
    const a = i*2*Math.PI/n;
    v.push(...sample(j,Math.cos(a),Math.sin(a)));
    if (j===0) continue;
    const k = j*n+i, next = j*n+(i+1)%n;
    idx.push(k-n, k, next-n, next-n, k, next);
  }
  const geo = new T.BufferGeometry();
  geo.setIndex(idx);
  geo.setAttribute("position",new T.Float32BufferAttribute(v,3));
  geo.computeVertexNormals();
  return mesh(g,color,geo);
}

// Elliptical sections drawn along a spline keep the tips of the locks soft and tapered.
function lock(g:T.Group, color:number, path:Knot[], depth = .7, n = 8) {
  const arc = new T.CatmullRomCurve3(path.map(([x,y,z])=>new T.Vector3(x,y,z)));
  const rows = (path.length-1)*3+1;
  const up = new T.Vector3(0,0,1);
  const frames = Array.from({length:rows},(_,i)=>{
    const t = i/(rows-1), j = Math.min(Math.floor(i/3),path.length-2);
    const r = T.MathUtils.lerp(path[j][3],path[j+1][3],i/3-j);
    const dir = arc.getTangent(t), u = dir.clone().cross(up).normalize();
    const v = u.clone().cross(dir).multiplyScalar(depth*r);
    return {p:arc.getPoint(t),u:u.multiplyScalar(r),v};
  });
  return rings(g,color,n,rows,(i,c,s)=>{
    const {p,u,v} = frames[i];
    return [p.x+c*u.x+s*v.x,p.y+c*u.y+s*v.y,p.z+c*u.z+s*v.z];
  });
}

function stroke(g:T.Group, color:number, r:number, ...points:Point[]) {
  lock(g,color,points.map(([x,y,z],i)=>[x,y,z,i===0 || i===points.length-1 ? r*.3 : r]),1,6);
}

function leaf(g:T.Group, x:number,y:number,z:number, angle:number, length:number, color:number) {
  const stem = group(g,x,y,z,angle);
  stem.scale.setScalar(length);
  lock(stem,color,[[0,0,0,0],[.024,.33,.02,.226],[.033,.62,.018,.2],[0,1,-.05,0]],.37);
  stroke(stem,0x679037,.023,[0,0,0],[.015,.29,.105],[.03,.565,.096],[.01,.86,.006]);
  for (const s of sides) stroke(stem,0xe5f783,.019,[.014,.276,.111],[s*.08,.393,.102],[s*.18,.543,.08]);
}

function gardenHat(head:T.Group) {
  const hat = group(head,0,.247,-.018,-.068);
  const bend = (r:number,c:number,s:number) => .084*s*r+.063*(s*s-c*c)*r*r+.021*Math.sin(c*6)*r;
  const brim = (color:number, sections:number[][]) => rings(hat,color,40,sections.length,(i,c,s)=>{
    const [r,h] = sections[i];
    return [c*r,h+bend(r,c,s),s*r*.8];
  });
  brim(0x4b862e,[[.19,-.036],[.6,-.041],[.903,-.029],[.93,-.006],[.925,.019],[.885,.034],[.61,.035],[.22,.023]]);
  brim(0x90be49,[[.912,-.01],[.934,-.006],[.937,.01],[.924,.024],[.906,.027]]);
  // The crown is pinched into a shallow valley between two rounded folds.
  const crown = [[.5,-.02],[.481,.1],[.408,.244],[.36,.313],[.31,.345],[.24,.353],[.1,.326],[0,.312]];
  rings(hat,0x8fc13e,28,crown.length,(i,c,s)=>{
    const [r,y] = crown[i];
    return [c*r+.037*y,y+.047*c*c*y*3+bend(r,c,s)*Math.max(0,1-3*y),s*r*.905];
  });
  const ribbon = [[.491,.026],[.502,.042],[.476,.138],[.453,.148]];
  rings(hat,0x904b2b,28,ribbon.length,(i,c,s)=>{
    const [r,y] = ribbon[i];
    return [r*c,y+bend(r,c,s)*(1-3*y),r*s*.919];
  });
  for (const s of sides) {
    const ear = group(head,s*.392,.361,.014,-s*.14);
    ear.userData.wiggle = true;
    ear.scale.y = 1.19;
    lock(ear,fur,[[0,-.08,0,.166],[.046*s,.081,.006,.154],[.108*s,.244,.013,.089],[.151*s,.348,.01,0]],.84,12);
    lock(ear,0x3f3243,[[s*.047,.071,.13,0],[s*.083,.157,.118,.082],[s*.14,.311,.043,0]],.24);
    for (let k=0;k<2;k++) lock(ear,ink,[[s*.112,.107,.036,.05],[s*.155,.188+.024*k,.031,.04],[s*(.168+.036*k),.322-.058*k,.008,0]]);
  }
  const sprig = group(head,.365,.35,.373,-.08);
  sprig.userData.wiggle = true;
  lock(sprig,0x648033,[[-.118,-.04,-.119,.026],[-.036,-.027,-.068,.06],[.032,.006,.045,.038]],.95);
  leaf(sprig,.068,-.014,-.015,-1.34,.298,0x9bc842);
  leaf(sprig,-.021,.033,.003,.53,.277,0x8fc23f);
  leaf(sprig,.043,.016,-.012,-.678,.337,0xaed543);
  leaf(sprig,.021,.018,.026,-.109,.342,0xd7ec60);
  leaf(sprig,.042,.007,.027,-1.115,.247,0xcddf50);
  oval(sprig,0xf2b134,.032,.018,.069,.052,.05,.042);
}

function moss(head:T.Group) {
  oval(head,fur,0,-.058,0,.573,.452,.478);
  oval(head,0x323039,0,-.138,.317,.369,.205,.18);
  for (const s of sides) {
    for (let k=0;k<5;k++) {
      const y = .146-.098*k;
      const x = .594+.046*Math.sin(k*1.3);
      lock(head,k%2 ? 0x242431 : fur,[[s*.34,y-.056,.02,.102],[s*(x-.14),y-.033,.042,.107],[s*x,y+.048-.037*k,.017,0]],1.69);
    }
    for(let k=0;k<3;k++) {
      const y = -.122-k*.071;
      lock(head,0x2b2936,[[s*.33,y,.266,.052],[s*.426,y-.014,.225,.055],[s*(.556-k*.036),y-.052,.216,0]]);
    }
    const eye = group(head,.211*s,-.021,.445,.055*s);
    eye.userData.blink = true;
    eye.rotation.y = s*.309;
    oval(eye,ink,0,.002,-.004,.133,.132,.049);
    oval(eye,cream,0,0,.003,.123,.122,.05);
    oval(eye,0x080612,-s*.012,-.006,.046,.08,.081,.023);
    oval(eye,0xffffff,.045-s*.012,.014,.065,.019,.019,.008);
    stroke(head,0x0b0815,.01,[0,-.151,.504],[s*.049,-.194,.5],[s*.101,-.207,.485],[s*.142,-.183,.483]);
  }
  stroke(head,ink,.009,[0,-.105,.504],[0,-.14,.504],[0,-.16,.503]);
  lock(head,0xf69783,[[0,-.123,.505,0],[0,-.105,.506,.034],[0,-.089,.506,.031],[0,-.087,.506,0]],.45);
  gardenHat(head);
}

function fringe(head:T.Group) {
  oval(head,honey,0,.058,-.116,.557,.495,.397);
  oval(head,gold,0,.229,.028,.538,.339,.404);
  for (const s of sides) {
    oval(head,gold,s*.411,.059,-.093,.157,.348,.321,s*.245);
    lock(head,gold,[[s*.04,.452,.079,.067],[s*.32,.311,.097,.185],[s*.488,.076,.123,.125],[s*.493,-.125,.171,.061],[s*.384,-.202,.202,0]],1.27,10);
    stroke(head,wheat,.017,[s*.32,.389,.042],[s*.548,.278,.114],[s*.613,.095,.088],[s*.536,-.008,.104]);
    stroke(head,gold,.016,[s*.5,.057,.083],[s*.62,-.041,.076],[s*.604,-.136,.133]);
    lock(head,wheat,[[s*.352,.248,.238,.044],[s*.437,.069,.248,.073],[s*.406,-.105,.309,.046],[s*.437,-.234,.283,.033],[s*.347,-.347,.241,0]]);
  }
  // The off-centre part separates a curled side bang from the split forelock.
  lock(head,gold,[[-.07,.432,.253,.036],[-.21,.3,.342,.144],[-.322,.082,.342,.123],[-.45,-.048,.298,.062],[-.481,-.113,.28,0]]);
  lock(head,wheat,[[-.108,.359,.335,.049],[-.204,.181,.427,.081],[-.286,.016,.403,.053],[-.386,-.067,.35,0]]);
  lock(head,gold,[[-.12,.399,.286,.057],[.117,.292,.409,.152],[.261,.138,.407,.127],[.427,.023,.315,.073],[.523,-.032,.241,0]]);
  lock(head,wheat,[[-.13,.413,.293,.027],[-.079,.25,.439,.111],[-.081,.062,.443,.076],[-.014,-.072,.443,0]]);
  lock(head,0xffd68b,[[-.108,.371,.318,.026],[-.013,.221,.455,.093],[.041,.092,.45,.074],[.13,-.042,.44,0]]);
  for (const [x,y,z,a] of [[-.321,.249,.433,-.52],[-.233,.244,.474,-.39],[-.075,.239,.522,.075],[.124,.279,.517,.74],[.166,.274,.511,.77]]) {
    oval(head,0xffefba,x,y,z,.012,.043,.009,a);
  }
  const bun = group(head,.093,.443,-.1,-.097);
  bun.userData.wiggle = true;
  oval(bun,honey,0,.113,0,.189,.204,.201);
  for(let i=0;i<7;i++) {
    const a = 2*i*Math.PI/7;
    const lobe = group(bun,.103*Math.sin(a),.136,.103*Math.cos(a));
    lobe.rotation.y = a;
    oval(lobe,i%2 ? wheat : gold,0,0,0,.096,.177,.106,-.33);
  }
  stroke(bun,gold,.02,[-.11,.045,.024],[-.236,.133,.032],[-.198,.319,.041],[-.119,.386,.013]);
  stroke(bun,wheat,.018,[-.122,.045,0],[-.256,.164,.079],[-.327,.155,.011]);
  stroke(bun,wheat,.017,[.082,.047,0],[.254,.086,.042],[.311,.021,.057]);
  const clip = group(head,.27,.196,.46,-.177);
  clip.rotation.y = .335;
  oval(clip,0x456bb0,.072,.065,0,.108,.034,.029,.854);
  oval(clip,0x8bc1ff,.104,.097,.023,.051,.012,.009,.852);
  for(const s of sides) for (const x of [true,false]) {
    const dx = x ? .056*s : 0, dy = x ? 0 : s*.056;
    oval(clip,0x654953,dx,dy,.016,.056,.056,.032);
    oval(clip,0xfffaf2,dx*.94,dy*.94,.035,.044,.044,.038);
  }
  oval(clip,0xf5ab39,0,0,.059,.033,.033,.026);
}

function bun(head:T.Group) {
  oval(head,0xffe5d5,0,-.093,.023,.491,.391,.426);
  for(const s of sides) {
    oval(head,0xffd6c1,s*.46,-.121,.056,.091,.105,.113);
    oval(head,0xf6a998,s*.48,-.128,.144,.047,.056,.023);
    const eye = group(head,s*.194,-.166,.409,-s*.193);
    eye.rotation.y = .366*s;
    eye.rotation.x = .154;
    eye.userData.blink = true;
    oval(eye,0x392632,0,0,0,.079,.085,.038);
    oval(eye,0x774739,0,-.02,.013,.069,.059,.029);
    oval(eye,0x2b1e28,0,.011,.024,.064,.061,.024);
    oval(eye,0xffffff,-.022,.021,.048,.016,.016,.008);
    oval(eye,0xffcc89,.021,-.051,.041,.015,.008,.005);
    stroke(eye,0x372431,.019,[-s*.069,.04,.023],[-s*.012,.074,.036],[s*.071,.07,.019],[s*.132,.036,-.007]);
    oval(head,0xb87d4f,s*.224,.015,.399,.06,.014,.02,-s*.23);
    const cheek = group(head,s*.274,-.253,.322);
    cheek.rotation.set(.41,s*.57,0);
    oval(cheek,0xffa799,0,0,0,.088,.042,.021);
    for(const x of [-.023,.015]) oval(cheek,0xffcdc0,x,.004,.02,.007,.018,.007,-.36);
  }
  stroke(head,0x9a524e,.011,[-.046,-.299,.387],[-.019,-.29,.399],[.016,-.29,.399],[.043,-.298,.388]);
  fringe(head);
}

function kitten(coat:T.Group) {
  const orange = 0xffa445, stripes = 0xc6662d, cocoa = 0x6b3725;
  const pet = group(coat,.646,1.5,.079,-.176);
  oval(pet,orange,-.048,-.231,-.179,.165,.248,.177);
  lock(pet,orange,[[-.072,-.41,-.182,.008],[.111,-.353,-.19,.068],[.212,-.229,-.165,.054],[.199,-.097,-.119,.06],[.264,-.041,-.081,0]],1);
  oval(pet,cream,.238,-.064,-.092,.06,.049,.056,.68);
  oval(pet,orange,0,0,0,.204,.146,.151);
  for(const s of sides) {
    lock(pet,orange,[[s*.12,.029,0,.083],[s*.126,.123,0,.062],[s*.15,.213,0,0]],.91);
    lock(pet,0xffc6a7,[[s*.121,.087,.077,0],[s*.127,.116,.059,.036],[s*.146,.182,.026,0]],.45);
    oval(pet,cocoa,s*.071,.009,.14,.026,.036,.014);
    oval(pet,0xf4845c,s*.117,-.035,.12,.036,.021,.013).rotation.y=s*.56;
    for(const d of [-1,1]) oval(pet,cocoa,s*.196,-.018+.023*d,.076,.052,.005,.006,s*.24*d);
    oval(pet,orange,s*.095,-.123,.092,.069,.062,.067);
    oval(pet,cream,s*.095,-.14,.11,.061,.05,.06);
  }
  for(const s of [-1,0,1]) oval(pet,stripes,.048*s,.101,.106,.014,.044,.011,-s*.24).rotation.x=-.77;
  oval(pet,cocoa,0,-.015,.154,.018,.012,.008);
}

export function makeCozyHead(avatar:Cozy):T.Group {
  const head = new T.Group();
  head.name = avatar;
  if(avatar==="moss") moss(head);
  else bun(head);
  return head;
}

export function dressCozy(coat:T.Group, avatar:Cozy):void {
  if (avatar==="moss") {
    oval(coat,0x57862d,0,1.357,0,.446,.128,.377);
    for (const s of sides) {
      leaf(coat,s*.039,1.293,.364,-s*1.019,.222,0x98bd45);
      for (let i=0;i<3;i++) lock(coat,fur,[[s*.178,1.244-.067*i,.051,.119],[s*.293,1.19-.072*i,.071,.133],[s*.455,1.121-.076*i,.028,0]]);
    }
    oval(coat,0xffb136,0,1.244,.367,.091,.096,.076);
    oval(coat,0x794125,0,1.214,.436,.025,.025,.01);
    stroke(coat,0x794125,.009,[0,1.219,.443],[0,1.194,.435],[0,1.161,.413]);
    return;
  }
  oval(coat,0xe2e1ef,0,1.358,0,.44,.12,.36);
  const cushion = [[0,.81],[.421,.81],[.492,.853],[.532,.947],[.541,1.079],[.522,1.163],[.463,1.213],[0,1.227]];
  rings(coat,0xa2b68f,28,cushion.length,(i,c,s)=>{
    const [r,y] = cushion[i];
    return [c*r,y,s*r*.849];
  });
  oval(coat,0xffedc8,0,1.179,0,.509,.081,.433);
  const bear = group(coat,0,1.031,.449);
  oval(bear,0xffebc1,0,0,0,.186,.1,.032);
  for(const s of sides) {
    oval(bear,0xffebc1,s*.095,.073,0,.055,.055,.03);
    oval(bear,0x76503c,s*.073,.016,.029,.015,.019,.008);
    oval(bear,0xf3a18b,s*.11,-.011,.026,.029,.024,.009);
    oval(bear,0x76503c,s*.009,-.004,.034,.014,.006,.004,-s*.6);
  }
  kitten(coat);
}
