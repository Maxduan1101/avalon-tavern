import * as T from "three";

type Snow = "ice" | "twin";
type Section = [x: number, y: number, z: number, halfWidth: number, halfDepth?: number];
const sides = [-1, 1] as const;
const white = 0xfffafd, frost = 0xe2fcff, rose = 0xff8f9e;
const midnight = 0x24315e, azure = 0x437ccc, cyan = 0x17aedb, ink = 0x252139;
const sphere = new T.SphereGeometry(1, 30, 20);
const pearl = new T.SphereGeometry(1, 16, 12);
const puff = new T.SphereGeometry(1, 10, 7);
const colors = new Map<number,T.MeshStandardMaterial>();

function part(g: T.Group, color: number, shape: T.BufferGeometry, x = 0, y = 0, z = 0) {
  if (!colors.has(color)) colors.set(color, new T.MeshStandardMaterial({ color, roughness: .66 }));
  const mesh = new T.Mesh(shape, colors.get(color));
  mesh.position.set(x, y, z);
  g.add(mesh);
  return mesh;
}

function oval(g: T.Group, color: number, x: number, y: number, z: number, a: number, b: number, c: number, angle = 0) {
  const radius = Math.max(a,b,c);
  const mesh = part(g,color,radius > .36 ? sphere : radius > .104 ? pearl : puff,x,y,z);
  mesh.scale.set(a,b,c);
  mesh.rotation.z = angle;
  return mesh;
}

function joint(g: T.Group, x: number, y: number, z: number, motion?: "blink" | "wiggle") {
  const node = new T.Group();
  node.position.set(x,y,z);
  if (motion) node.userData[motion] = true;
  g.add(node);
  return node;
}

// Loft tapered locks from elliptical sections. Their axes follow each bend
// in the silhouette, except for the cap, built on level rings like a soft cone.
function loft(g: T.Group, color: number, knots: Section[], count = 9, level = false) {
  const path = new T.CatmullRomCurve3(knots.map(([x,y,z]) => new T.Vector3(x,y,z)));
  const widths = new T.CatmullRomCurve3(knots.map((k,i) => new T.Vector3(k[3], k[4] ?? k[3], i)));
  const steps = 3 * (knots.length - 1);
  const positions: number[] = [], index: number[] = [];
  const front = new T.Vector3(0,0,1), up = new T.Vector3(0,1,0);
  const u = new T.Vector3(), v = new T.Vector3(), point = new T.Vector3();
  for (let i=0; i<=steps; i++) {
    const t = i / steps, mid = path.getPoint(t), radii = widths.getPoint(t);
    const axis = level ? up : path.getTangent(t);
    u.crossVectors(axis,front).normalize();
    v.crossVectors(u,axis);
    for (let j=0; j<count; j++) {
      const a = j * Math.PI*2 / count;
      point.copy(mid).addScaledVector(u,Math.max(.0005,radii.x)*Math.cos(a))
        .addScaledVector(v,Math.max(.0005,radii.y)*Math.sin(a));
      positions.push(point.x,point.y,point.z);
      if (i===steps) continue;
      const k = i*count+j, l = i*count+(j+1)%count;
      index.push(k,k+count,l,l,k+count,l+count);
    }
  }
  const end = steps*count;
  for (let j=1; j<count-1; j++) index.push(0,j,j+1,end,end+j+1,end+j);
  const geo = new T.BufferGeometry();
  geo.setAttribute("position",new T.Float32BufferAttribute(positions,3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return part(g,color,geo);
}

function stroke(g: T.Group, color: number, thickness: number, ...points: [number,number,number][]) {
  loft(g,color,points.map(([x,y,z]) => [x,y,z,thickness]),6);
}

function winterCap(g: T.Group, twin: boolean) {
  const red = twin ? 0xf91e32 : 0xe83d54, fleece = twin ? 0xffbfcb : white;
  const cap = joint(g,twin ? -.035 : .045,twin ? .416 : .459,-.025);
  cap.rotation.z = twin ? .089 : -.17;
  const dir = twin ? -1 : 1;
  loft(cap,red,[[0,-.059,0,.474,.406],[0,.057,0,.459,.395],
    [.062*dir,.178,-.008,.373,.307],[.159*dir,.282,0,.25,.199],
    [.204*dir,.331,0,.139,.125],[.208*dir,.352,0,.002]],20,true);
  loft(cap,red,[[dir*.152,.221,-.03,.132,.116],[dir*.318,.207,.057,.136,.148],
    [dir*.474,.114,.146,.095,.107],[dir*.578,-.056,.25,.032,.045]],12);
  loft(cap,0xb3264a,[[dir*.187,.224,.193,.001],[dir*.283,.179,.202,.012],
    [dir*.401,.085,.254,.018],[dir*.485,.037,.257,.002]],7);
  oval(cap,0xff8092,-dir*.076,.157,.28,.085,.021,.021,dir*.358);
  const n = 22;
  for (let i=0; i<n; i++) {
    const a = i * Math.PI*2 / n;
    oval(cap,fleece,.469*Math.sin(a),.005+.011*Math.cos(a*4),.398*Math.cos(a),.103,.077+.009*(i%2),.089);
  }
  const pom = joint(g,cap.position.x+dir*.553,twin ? .343 : .32,.251,"wiggle");
  oval(pom,fleece,0,-.035,.003,.131,.133,.129);
  for(let i=0; i<5; i++){
    const a = i * Math.PI*2 / 5;
    oval(pom,fleece,.08*Math.cos(a),-.035+.081*Math.sin(a),.045,.056,.058,.061);
  }
  oval(pom,white,-.031,.021,.118,.031,.024,.012);
}

function nineEye(g: T.Group, s: number) {
  const e = joint(g,s*.202,.009,.438,"blink");
  e.rotation.set(-.139,s*.33,-s*.106);
  oval(e,0x47384c,0,.011,0,.14,.162,.063);
  oval(e,white,0,-.006,.012,.132,.148,.063);
  oval(e,0x333551,-s*.012,-.023,.054,.087,.119,.036);
  const digit = joint(e,-s*.012,-.022,.095);
  const ring = part(digit,white,new T.TorusGeometry(.035,.019,7,18),-.002,.034,0);
  ring.scale.y=1.08;
  stroke(digit,white,.019,[.033,.035,0],[.028,-.012,0],[-.002,-.048,0],[-.033,-.057,0]);
  oval(digit,white,-.034,-.057,0,.019,.019,.019);
  oval(digit,ink,-.003,.034,-.006,.016,.017,.011);
  loft(e,ink,[[s*.105,.065,.029,.011],[s*.135,.057,.022,.008],[s*.173,.072,.013,.001]],6);
  // Independent, raised brows retain expression during blinks.
  loft(g,0x383352,[[s*.054,.089,.508,.004],[s*.167,.182,.461,.01],
    [s*.285,.214,.393,.009],[s*.379,.148,.341,.001]],7);
}

function twinEye(g: T.Group, s: number) {
  const e = joint(g,s*.194,-.011,.443,s === -1 ? "blink" : undefined);
  e.rotation.set(-.134,s*.315,s*.064);
  if (s===1) {
    loft(e,0x1664a9,[[-.118,-.025,.029,.007],[-.043,.027,.055,.022],
      [.045,.035,.063,.022],[.109,.006,.045,.009]],8);
    loft(e,0x108ec5,[[.031,.03,.06,.018],[.108,.046,.048,.013],[.152,.069,.023,.001]]);
    loft(e,cyan,[[-.086,-.03,.033,.003],[.009,-.009,.052,.008],[.069,-.022,.047,.001]],6);
  } else {
    oval(e,0x164d85,0,.015,0,.129,.15,.065);
    oval(e,white,0,.001,.011,.123,.141,.066);
    oval(e,0x0f77a6,.012,.005,.043,.097,.132,.045);
    oval(e,0x36d5ea,.012,.001,.057,.083,.117,.043);
    oval(e,0x104779,.012,.024,.075,.069,.092,.035);
    oval(e,white,-.021,.067,.105,.036,.038,.012);
    oval(e,frost,.048,-.004,.109,.017,.019,.006);
    oval(e,frost,.023,-.079,.09,.036,.014,.009,.246);
    loft(e,0x164d85,[[-.083,.1,.037,.016],[-.124,.098,.034,.015],[-.17,.135,.011,.001]],6);
  }
  loft(g,0x248dc3,[[s*.075,.149,.472,.003],[s*.171,.199,.439,.012],
    [s*.269,.195,.39,.008],[s*.35,.15,.342,.001]],7);
}

function expression(g: T.Group, twin: boolean) {
  const skin = twin ? 0xffebdf : 0xffe0c8;
  oval(g,skin,0,-.025,.07,.516,.473,.427);
  for(const s of sides) {
    oval(g,skin,s*.484,-.063,.024,.072,.116,.081);
    oval(g,rose,s*.485,-.064,.074,.046,.076,.044);
    if (twin) twinEye(g,s); else nineEye(g,s);
    const cheek=joint(g,s*.332,-.153,.379);
    cheek.rotation.y=s*.584;
    oval(cheek,twin ? 0xff99a6 : 0xffadb0,0,0,0,.104,.046,.024,-s*.124);
    if (twin) for (const i of [-1,0,1]) oval(cheek,0xffd6c6,i*.028,0,.023,.0055,.021,.005,-.35);
    if (!twin) for (let i=0;i<2;i++) {
      const x=s*(.357+i*.021), z=.387-.013*i;
      stroke(g,0x875974,.004,[x,-.058,z],[x+s*.019,-.018,z-.007]);
    }
  }
  oval(g,0xffbe9f,0,-.094,.491,.015,.013,.012);
  const mouth = joint(g,0,twin ? -.255 : -.298,twin ? .455 : .403);
  mouth.rotation.x = twin ? .299 : .462;
  if(twin) {
    mouth.rotation.z=.108;
    loft(mouth,0x205794,[[0,-.093,0,.014],[.001,-.062,0,.057,.029],
      [0,.048,0,.105,.042],[0,.066,0,.079,.028],[0,.069,0,.005]],12,true);
    loft(mouth,0xe94c72,[[0,-.073,.022,.01],[0,-.03,.031,.053,.017],
      [0,.039,.039,.084,.013],[0,.045,.039,.001]],12,true);
    oval(mouth,0xff9ba8,.001,-.029,.049,.045,.025,.009);
  } else {
    oval(mouth,0x512434,0,0,0,.172,.141,.048);
    oval(mouth,0x913c50,0,0,.006,.157,.126,.047);
    oval(mouth,0xee7b88,0,-.039,.037,.142,.093,.029);
    oval(mouth,0xffafb0,-.073,-.046,.062,.038,.012,.006,.207);
  }
}

function iceHair(g:T.Group) {
  const sky=0x94defe, shade=0x639cdc, mid=0x78c1f2;
  oval(g,shade,0,.039,-.081,.598,.548,.501);
  oval(g,sky,-.017,.159,-.018,.579,.449,.486);
  // The large bow and bob read from the far side of the table as well.
  for (const s of sides) {
    const bow=joint(g,s*.14,.315,-.338);
    bow.rotation.z=s*.095;
    loft(bow,midnight,[[0,0,0,.049],[s*.204,.043,-.044,.126,.107],
      [s*.434,.052,.009,.267,.145],[s*.533,.093,.046,.261,.116],[s*.574,.105,.054,.135,.054]]);
    loft(bow,azure,[[s*.015,.018,-.031,.005],[s*.235,.068,-.14,.043,.024],[s*.497,.052,-.122,.112,.025],[s*.563,.119,-.069,.027]]);
    loft(bow,0x29437b,[[0,0,-.083,.065],[s*.273,-.235,-.088,.118,.068],[s*.371,-.468,-.063,.161,.065],[s*.448,-.511,-.035,.01]]);
    const bob=joint(g,s*.42,.14,-.085,"wiggle");
    loft(bob,shade,[[s*-.042,.112,-.089,.161],[s*.023,-.108,-.117,.196,.184],
      [s*.103,-.381,-.089,.11,.132],[s*.165,-.621,-.074,.003]]);
    loft(bob,mid,[[s*.026,.05,-.014,.106],[s*.113,-.172,.012,.144,.157],
      [s*.176,-.357,.024,.094,.112],[s*.291,-.492,.042,.002]]);
    loft(bob,shade,[[s*-.139,.036,-.217,.154],[s*-.067,-.24,-.191,.167],
      [s*-.051,-.498,-.16,.109],[s*.096,-.597,-.134,.002]]);
    for(let i=0;i<2;i++) {
      const k=-s*.105*i;
      loft(g,shade,[[s*.228+k,.024,-.34,.148],[s*.234+k,-.226,-.307,.151],
        [s*.315+k,-.477-i*.016,-.221,.003]]);
    }
  }
  oval(g,0x23437d,0,.318,-.474,.157,.135,.127);
  // Layer curved bangs over the forehead, with an asymmetric central point.
  loft(g,mid,[[-.243,.331,.064,.117],[-.474,.272,.118,.114,.091],[-.685,.355,.007,.004]]);
  loft(g,sky,[[-.187,.361,.055,.173,.159],[-.401,.294,.182,.161,.134],
    [-.579,.166,.211,.113,.082],[-.704,.018,.236,.003]]);
  loft(g,sky,[[-.221,.332,.287,.139],[-.383,.229,.299,.129,.113],
    [-.459,.03,.293,.082,.105],[-.406,-.124,.319,.003]]);
  loft(g,sky,[[-.01,.41,.197,.107,.142],[-.155,.316,.338,.146,.129],
    [-.284,.204,.382,.075,.059],[-.322,.038,.41,.002]]);
  loft(g,sky,[[.253,.345,.088,.119],[.431,.255,.197,.133],[.52,.039,.203,.131,.14],
    [.502,-.209,.211,.099,.097],[.384,-.462,.253,.003]],12);
  loft(g,sky,[[.217,.341,.204,.114],[.313,.249,.333,.125,.096],[.266,.096,.43,.003]]);
  loft(g,sky,[[.114,.372,.285,.179,.11],[.087,.295,.391,.179,.119],[.026,.198,.452,.118,.093],[-.004,.055,.525,.003]],12);
  loft(g,frost,[[-.46,.268,.391,.003],[-.37,.324,.4,.014],[-.234,.36,.411,.004]]);
  loft(g,frost,[[-.082,.341,.471,.005],[.036,.345,.49,.019],[.161,.321,.49,.006]]);
}

function twinHair(g:T.Group) {
  const hair=0xa6f4ff, aqua=0x48c8ed, dark=0x239cca;
  oval(g,aqua,0,.046,-.087,.583,.559,.501);
  oval(g,hair,0,.146,-.022,.587,.45,.467);
  for (const s of sides) {
    // The black double clips stay rigidly attached to the roots of the ponytails.
    const clip = joint(g,s*.526,s === -1 ? .235 : .273,-.015);
    clip.rotation.z=s*.279;
    for (const offset of [-.062,.051]) {
      const band = part(clip,0x182339,new T.CylinderGeometry(.168,.175,.099,10),s*offset,0,0);
      band.rotation.z=Math.PI*.5;
      const edge=part(clip,0x43d3ed,new T.CylinderGeometry(.174,.176,.022,10),s*(offset+.019),0,0);
      edge.rotation.z=Math.PI*.5;
    }
    const tail=joint(g,s*.577,.305,-.068,"wiggle");
    loft(tail,dark,[[0,0,0,.111],[s*.131,-.114,-.018,.16],[s*.188,-.494,-.084,.156,.171],
      [s*.212,-.887,-.136,.125,.129],[s*.129,-1.315,-.061,.005]],12);
    loft(tail,aqua,[[s*.022,.04,-.013,.105],[s*.096,-.161,-.078,.193,.177],[s*.112,-.542,-.155,.178,.212],
      [s*.109,-.997,-.143,.152,.147],[s*.187,-1.376,-.031,.002]],12);
    loft(tail,hair,[[s*.022,.004,.046,.115],[s*.104,-.197,.074,.135,.11],[s*.146,-.612,.018,.144,.134],
      [s*.168,-1.008,-.008,.107,.089],[s*.259,-1.204,.034,.003]],12);
    loft(tail,frost,[[s*.072,-.042,.124,.007],[s*.129,-.216,.181,.025,.011],[s*.148,-.491,.154,.008]]);
    loft(tail,aqua,[[s*.115,-.339,.073,.02],[s*.172,-.701,.131,.024,.009],[s*.21,-1.033,.071,.001]]);
    loft(tail,dark,[[s*.064,-.07,-.163,.003],[s*.091,-.347,-.315,.035,.027],[s*.11,-.546,-.357,.038,.032],
      [s*.164,-.831,-.311,.029],[s*.157,-1.105,-.229,.004]]);
    loft(g,hair,[[s*.283,.282,.163,.139],[s*.44,.197,.219,.137],[s*.491,-.06,.204,.101,.128],
      [s*.448,-.278,.213,.079,.086],[s*.499,-.485,.197,.003]]);
    loft(g,aqua,[[s*.347,.271,.313,.037],[s*.445,.117,.316,.067,.069],
      [s*.463,-.07,.322,.044,.062],[s*.373,-.233,.352,.002]]);
    loft(g,aqua,[[s*.354,-.062,.094,.115],[s*.449,-.271,.129,.079],[s*.591,-.389,.113,.002]]);
  }
  loft(g,hair,[[-.205,.356,.227,.143],[-.289,.219,.339,.127,.111],[-.416,.043,.354,.004]]);
  loft(g,aqua,[[-.108,.346,.186,.151],[-.105,.254,.404,.103,.071],[-.018,.057,.516,.004]]);
  loft(g,hair,[[-.07,.399,.192,.096],[-.061,.284,.399,.131,.093],[.016,.081,.506,.002]],12);
  loft(g,hair,[[.181,.36,.193,.142],[.135,.251,.392,.148,.107],[.071,.126,.47,.059,.055],[.026,.032,.508,.004]],12);
  loft(g,hair,[[.188,.331,.244,.117],[.285,.245,.33,.116,.112],[.368,.073,.36,.002]]);
  loft(g,cyan,[[.151,.194,.487,.002],[.249,.166,.451,.019,.01],[.365,.087,.363,.003]]);
  loft(g,frost,[[-.107,.275,.478,.001],[-.077,.249,.493,.016,.008],[-.048,.197,.489,.002]]);
}

export function makeSnowHead(avatar: Snow): T.Group {
  const head = new T.Group();
  head.name = avatar;
  const twin = avatar === "twin";
  expression(head,twin);
  if(twin) twinHair(head);
  else iceHair(head);
  winterCap(head,twin);
  return head;
}

export function dressSnow(coat: T.Group, avatar: Snow): void {
  const twin = avatar === "twin";
  const trim = twin ? cyan : white, tie = twin ? 0x18adca : 0x393455;
  for (const s of sides) {
    loft(coat,trim,[[s*.079,1.328,.35,.044],[s*.126,1.241,.349,.101,.045],
      [s*.239,1.135,.313,.005]],9);
    loft(coat,tie,[[s*.004,1.242,.399,.024],[s*.089,1.253,.419,.052,.025],
      [s*.137,1.264,.411,.059,.029],[s*.136,1.265,.405,.019]],9);
    loft(coat,tie,[[s*.011,1.236,.409,.023],[s*.053,1.155,.402,.031,.019],[s*.084,1.065,.37,.017]]);
    stroke(coat,trim,.014,[s*.373,.891,.087],[s*.308,.87,.193],[s*.209,.856,.255],
      [s*.139,.849,.286],[s*.081,.847,.302]);
  }
  oval(coat,twin ? rose : 0x263251,0,1.244,.431,.053,.047,.034);
  oval(coat,white,-.014,1.261,.462,.012,.009,.006);
  for (const y of [.971,1.046]) oval(coat,trim,0,y,.348,.02,.02,.015);
}
