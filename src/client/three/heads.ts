import * as THREE from "three";
import { makeCozyHead } from "./cozyHeads";
import { makeStreetHead } from "./streetHeads";
import { fumoHead } from "./fumo";
import { makeSnowHead } from "./snowHeads";
import type { Avatar } from "../../shared/tavern";

type Parent = THREE.Object3D;
type Point = [x: number, y: number, z: number];
type Knot = [x: number, y: number, z: number, radius: number];
const sides = [-1, 1] as const;
const ink = 0x21151e, black = 0x11101a, cream = 0xffefcd, white = 0xfffaf1;
const gold = 0xffb52e, honey = 0xc46a19, wine = 0x501929;
const sphere = new THREE.SphereGeometry(1, 24, 16);
const bead = new THREE.SphereGeometry(1, 16, 10);
const small = new THREE.SphereGeometry(1, 16, 10);
const tiny = new THREE.SphereGeometry(1, 8, 6);
const cone = new THREE.ConeGeometry(1, 1, 10);
const paints = new Map<number, THREE.MeshStandardMaterial>();

function paint(color: number) {
  let mat = paints.get(color);
  if (!mat) {
    const metal = color === gold || color === honey;
    mat = new THREE.MeshStandardMaterial({
      color, metalness: metal ? .38 : 0, roughness: metal || color === black ? .32 : .74,
      emissive: color === 0xffffff ? 0x909090 : 0,
    });
    paints.set(color, mat);
  }
  return mat;
}

function group(parent: Parent, x: number, y: number, z: number, tilt = 0) {
  const g = new THREE.Group();
  parent.add(g);
  g.position.set(x, y, z);
  g.rotation.z = tilt;
  return g;
}

/** Leave the sculpt in face coordinates while moving the animation pivot to its root. */
function hinge(parent: Parent, x: number, y: number, z: number) {
  const joint = group(parent, x, y, z);
  joint.userData.wiggle = true;
  return group(joint, -x, -y, -z);
}

function solid(g: Parent, c: number, shape: THREE.BufferGeometry, x = 0, y = 0, z = 0) {
  const obj = new THREE.Mesh(shape, paint(c));
  obj.position.set(x, y, z);
  g.add(obj);
  return obj;
}

function oval(g: Parent, c: number, x: number, y: number, z: number, w: number, h: number, d: number, tilt = 0) {
  const size = Math.max(w, h, d);
  const mesh = solid(g, c, size > .395 ? sphere : size > .154 ? bead : size > .079 ? small : tiny, x, y, z);
  mesh.scale.set(w, h, d);
  mesh.rotation.z = tilt;
  return mesh;
}

function hoop(g: Parent, c: number, x: number, y: number, z: number, radius: number, thickness: number) {
  return solid(g, c, new THREE.TorusGeometry(radius, thickness, 6, 24), x, y, z);
}

// Sweep elliptical sections along an open spline. Pointed ends and variable girth
// let the same small indexed mesh describe a tuft, a curled horn or a bent ear.
function sweep(g: Parent, color: number, path: Knot[], depth = .8, facets = 8) {
  const curve = new THREE.CatmullRomCurve3(path.map(([x,y,z]) => new THREE.Vector3(x,y,z)));
  const steps = (path.length - 1) * 3;
  const vertices: number[] = [], indices: number[] = [], uv: number[] = [];
  const normal = new THREE.Vector3(), binormal = new THREE.Vector3(), forward = new THREE.Vector3(0,0,1);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, k = i / 3, a = Math.min(Math.floor(k), path.length - 2);
    const r = Math.max(.0005, THREE.MathUtils.lerp(path[a][3], path[a + 1][3], k - a));
    const p = curve.getPoint(t), tangent = curve.getTangent(t);
    normal.crossVectors(tangent, forward).normalize();
    binormal.crossVectors(normal, tangent).normalize();
    for (let j = 0; j < facets; j++) {
      const angle = 2 * Math.PI * j / facets;
      const v = p.clone().addScaledVector(normal, r * Math.cos(angle)).addScaledVector(binormal, depth * r * Math.sin(angle));
      vertices.push(v.x, v.y, v.z);
      uv.push(j / facets, t);
      if (i < steps) {
        const here = i * facets + j, next = i * facets + (j + 1) % facets;
        indices.push(here, here + facets, next, next, here + facets, next + facets);
      }
    }
  }
  for (let j = 1; j < facets - 1; j++) {
    const end = steps * facets;
    indices.push(0,j,j+1, end,end+j+1,end+j);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  return solid(g, color, geometry);
}

function line(g: Parent, color: number, r: number, ...path: Point[]) {
  return sweep(g, color, path.map(([x,y,z], i) => [x,y,z, i === 0 || i === path.length - 1 ? r * .3 : r]), 1, 6);
}

function eye(g: Parent, side: number, x: number, y: number, z: number, width: number, height: number, tilt = 0, iris = 0x82412b, sclera = white) {
  const e = group(g, side * x, y, z, side * tilt);
  e.userData.blink = true;
  e.rotation.y = side * .28;
  e.rotation.x = -.154;
  const d = width * .425, r = Math.min(width * .8, height * .86);
  oval(e,ink,0,.003,0,width+.012,height+.013,d);
  oval(e,sclera,0,-.005,.011,width,height,d);
  const look = -side * width * .104;
  // A dark limbal ring and two corneal glints keep the gaze legible at table scale.
  oval(e,ink,look,0,d-.006,r*1.033,r*1.044,.025);
  oval(e,iris,look,-.001,d+.002,r*.958,r*.979,.025);
  oval(e,black,look,r*.093,d+.011,r*.794,r*.808,.026);
  oval(e,0xffffff,look-r*.304,r*.396,d+.032,r*.279,r*.279,.013);
  oval(e,0xffffff,look+r*.353,-r*.213,d+.033,r*.125,r*.125,.009);
  oval(e,0xffe5bd,look+r*.162,-r*.772,d+.019,r*.213,r*.061,.005,.23);
  return e;
}

function brow(g: Parent, s: number, y: number, z: number, color = ink, arch = .044, thickness = .025) {
  sweep(g,color,[[s*.099,y,z,.003],[s*.181,y+arch,z-.016,thickness],
    [s*.252,y+arch-.002,z-.052,thickness*.85],[s*.34,y-.023,z-.097,.003]]);
}

function blush(g: Parent, s: number, x: number, y: number, z: number, size = 1, color = 0xff8587) {
  const cheek = group(g,s*x,y,z,s*.097);
  cheek.rotation.y=s*.565;
  cheek.scale.setScalar(size);
  oval(cheek,color,0,0,0,.105,.05,.022);
  for (const i of [-1,1]) oval(cheek,0xffd0b1,.023*i,.002,.022,.009,.019,.005,-.395);
}

function nose(g: Parent, c: number, y: number, z: number, scale = 1) {
  const n = group(g,0,y,z);
  n.scale.setScalar(scale);
  sweep(n, c, [[0,-.069,0,.008],[0,.006,0,.096],[0,.047,0,.086],[0,.066,0,.01]], .72, 12);
  oval(n, 0xffffff, -.027,.034,.059,.026,.01,.008,.2);
}

function pig(g: Parent) {
  const skin = 0xffafa7;
  oval(g,skin,0,-.019,0,.598,.522,.493);
  for (const s of sides) {
    const ear = group(g,s*.396,.266,-.015,s*.2);
    ear.userData.wiggle = true;
    sweep(ear,skin,[[0,0,0,.12],[s*.084,.131,.006,.16],[s*.222,.096,.026,.126],[s*.306,-.124,.068,.02]],.58,12);
    sweep(ear,0xca5568,[[s*.012,.012,.091,.05],[s*.142,.107,.104,.078],[s*.258,-.047,.114,.006]],.24);
    oval(g,skin,s*.297,-.131,.123,.336,.294,.29);
    blush(g,s,.386,-.117,.411,1.11,0xff6878);
    eye(g,s,.229,.081,.429,.174,.162,.044,0xb15225);
    brow(g,s,s===1?.284:.242,.399,0x954441,.037,.023);
  }
  const grin = group(g,.009,-.246,.445,.11);
  oval(grin,wine,0,0,0,.157,.106,.058);
  oval(grin,0xff7286,0,-.045,.04,.089,.047,.018);
  for (const s of sides) {
    line(grin,wine,.017,[s*.102,-.013,.029],[s*.161,.015,.011],[s*.215,.063,-.008]);
  }
  oval(grin,white,.056,.019,.058,.032,.039,.021,.074);
  oval(g,0xe46473,0,-.085,.493,.209,.131,.125);
  oval(g,0xff9392,0,-.07,.545,.19,.114,.106);
  oval(g,0xffd3cd,-.044,-.012,.628,.048,.014,.011,.158);
  for (const s of sides) oval(g,0x883344,s*.073,-.074,.639,.031,.05,.017,s*.19);
  const crown = group(g,-.088,.456,.023,.251);
  // The crenellated rim is one continuous surface, including its inside.
  const rim = new THREE.CylinderGeometry(.216,.18,.24,30);
  const p = rim.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) <= 0) continue;
    const angle = Math.atan2(p.getX(i),p.getZ(i));
    p.setY(i, Math.hypot(p.getX(i),p.getZ(i)) < .01 ? -.04 : .132 * ((Math.cos(5*angle)+1)/2)**2);
  }
  rim.computeVertexNormals();
  solid(crown,gold,rim,0,.12);
  oval(crown,0xba2442,0,.124,0,.183,.061,.183);
  hoop(crown,honey,0,.014,0,.188,.021).rotation.x = Math.PI/2;
  for (let i=0; i<5; i++) {
    const a = i*2*Math.PI/5, x = Math.sin(a), z = Math.cos(a);
    oval(crown,gold,.216*x,.246,.216*z,.034,.034,.034);
  }
  oval(crown,0xbc1b3c,0,.098,.209,.05,.051,.034);
}

function frog(g: Parent) {
  const skin = 0x99d959, leather = 0x955137;
  oval(g,leather,0,.045,-.112,.649,.575,.475);
  oval(g,skin,0,-.084,.05,.582,.405,.482);
  oval(g,0xffe698,0,-.241,.218,.482,.232,.327);
  const sprout = hinge(g,0,.57,-.025);
  line(sprout,0x56892e,.025,[0,.54,0],[.008,.677,.023],[.044,.748,.027]);
  oval(sprout,0x94d941,.113,.759,.034,.14,.067,.064,.42);
  oval(sprout,0x78c83a,-.074,.724,.022,.112,.059,.071,-.43);
  for (const s of sides) {
    oval(g,skin,s*.242,.176,.202,.259,.256,.248);
    eye(g,s,.241,.141,.401,.206,.202,.025,0xc47c23);
    blush(g,s,.359,-.108,.448,.96);
    sweep(g,leather,[[0,.525,-.023,.099],[s*.292,.455,.137,.112],[s*.548,.205,.161,.1],
      [s*.614,-.111,.125,.092],[s*.48,-.321,.068,.057],[s*.151,-.467,.011,.018]],1,10);
    line(g,0xaf6034,.027,[s*.075,.535,.101],[s*.355,.427,.242],[s*.533,.193,.27],[s*.572,-.126,.216],[s*.46,-.321,.141]);
    oval(g,0x547628,s*.067,-.076,.537,.022,.016,.01,s*.21);
    oval(g,0x669322,s*.434,-.177,.388,.035,.032,.021).rotation.y = s*.62;
    oval(g,0x669322,s*.477,-.098,.343,.027,.026,.02);
  }
  line(g,ink,.016,[-.338,-.171,.462],[-.216,-.224,.511],[0,-.245,.55],[.213,-.222,.517],[.34,-.162,.46]);
  oval(g,0xff677e,.151,-.262,.531,.06,.054,.029,.127);
  line(g,wine,.008,[.155,-.236,.558],[.154,-.248,.563],[.153,-.268,.562]);
}

function cat(g: Parent) {
  const fur = 0x716688, hat = 0x7746b5, band = 0x371e5a;
  oval(g,fur,0,-.041,0,.57,.476,.464);
  oval(g,0xa197b3,0,-.218,.213,.358,.231,.279);
  for (const s of sides) {
    const top = s === 1 ? .291 : .412;
    const ear = hinge(g,s*.337,.04,.096);
    sweep(ear,fur,[[s*.337,.04,.096,.171],[s*.411,.165,.139,.153],[s*.566,top,.2,.007]],.86,10);
    sweep(ear,0xf695a0,[[s*.391,.115,.267,.062],[s*.446,.164,.262,.067],[s*.535,top-.042,.224,.005]],.25);
    for (let i=0;i<2;i++) sweep(g,fur,[[s*.33,-.109-i*.085,.047,.193],[s*.482,-.121-i*.1,.066,.134],[s*(.677-i*.06),-.161-i*.138,.066,.002]]);
    oval(g,0xb1a4bd,s*.109,-.192,.396,.145,.107,.115,s*.147);
    eye(g,s,.228,.045,.419,.183,.174,.091,0xf49c26,0xffe9b4);
    blush(g,s,.373,-.137,.368,.834,0xfa8797);
    line(g,ink,.016,[0,-.158,.527],[s*.057,-.205,.523],[s*.113,-.211,.514],[s*.147,-.169,.511]);
    for (let i=0; i<3; i++) line(g,0xffe5c9,.008,[s*.201,-.176-i*.04,.487],[s*.44,-.164-i*.083,.42],[s*.68,-.111-i*.128,.256]);
  }
  nose(g,0xf88690,-.121,.506,.72);
  oval(g,wine,0,-.218,.49,.04,.049,.02);
  oval(g,0xff8590,0,-.236,.506,.034,.035,.013);
  const cap = group(g,.026,.342,-.068,-.115);
  oval(cap,hat,0,0,0,.766,.071,.605);
  const brim = hoop(cap,gold,0,-.002,0,.76,.019);
  brim.rotation.x = Math.PI/2;
  brim.scale.y = .79;
  sweep(cap,hat,[[0,0,0,.452],[.025,.215,-.029,.359],[.135,.412,-.066,.232],[.315,.519,-.054,.153],[.487,.436,-.023,.088],[.624,.334,0,.004]],1,16);
  solid(cap,band,new THREE.CylinderGeometry(.393,.451,.102,20),.009,.09);
  oval(cap,gold,.003,.123,.417,.088,.099,.051);
  oval(cap,0xcf52fa,.003,.127,.456,.057,.068,.044);
  for (const [x,y,z,r] of [[-.113,.267,.303,.077],[.136,.339,.249,.072],[.323,.46,.138,.053]]) {
    const star = group(cap,x,y,z,.138);
    star.rotation.x=-.62;
    star.rotation.y=x<0?-.41:.166;
    oval(star,gold,0,0,0,r*.29,r,.031);
    oval(star,gold,0,0,0,r,r*.31,.029);
  }
}

function fox(g: Parent) {
  const fur = 0xff892d, ivory = 0xffedcd;
  oval(g,fur,0,-.005,0,.563,.477,.45);
  oval(g,ivory,0,-.248,.143,.444,.23,.335);
  for (const s of sides) {
    const ear = hinge(g,s*.31,.158,-.043);
    sweep(ear,0x623126,[[s*.31,.158,-.043,.231],[s*.374,.374,-.068,.193],[s*.552,.755,-.029,.006]],.9,12);
    sweep(ear,fur,[[s*.307,.165,.003,.226],[s*.381,.353,-.003,.172],[s*.534,.687,.01,.009]],.91,12);
    sweep(ear,ivory,[[s*.304,.208,.124,.129],[s*.375,.364,.127,.103],[s*.519,.639,.043,.003]],.54);
    sweep(ear,0xf99578,[[s*.328,.282,.196,.062],[s*.386,.389,.181,.053],[s*.478,.551,.083,.002]],.46);
    sweep(g,fur,[[s*.294,.006,.055,.276],[s*.48,-.065,.083,.193],[s*.718,-.116,.064,.001]]);
    sweep(g,ivory,[[s*.173,-.217,.223,.219],[s*.404,-.178,.211,.156],[s*.69,-.162,.104,.001]],1);
    sweep(g,ivory,[[s*.221,-.266,.159,.163],[s*.432,-.244,.169,.101],[s*.616,-.309,.12,.004]]);
    eye(g,s,.235,.063,.404,.173,.155,.12,0x29a19a);
    brow(g,s,s>0?.274:.238,.383,0x8b3d22,.037,.027);
    blush(g,s,.386,-.117,.376,.908,0xff8c78);
  }
  for (let i=0;i<2;i++) {
    const x = i*.118;
    sweep(g,fur,[[x-.07,.335,.038,.131],[x-.03,.466,.054,.088],[x+.121,.555-i*.06,.103,.004]]);
  }
  oval(g,ivory,0,-.163,.414,.243,.166,.213);
  oval(g,wine,0,-.255,.557,.099,.067,.043);
  oval(g,0xff8590,0,-.288,.582,.062,.035,.026);
  const pout = group(g,0,-.218,.6,.075);
  for (const s of sides) line(pout,ink,.019,[0,.015,.04],[s*.09,-.015,.023],[s*.227,.016,-.102],[s*.327,.097,-.203]);
  line(g,ink,.013,[0,-.114,.632],[0,-.164,.644],[0,-.205,.642]);
  nose(g,black,-.112,.622,.944);
}

function panda(g: Parent) {
  const fur = 0x292032;
  for (const s of sides) {
    const ear = hinge(g,s*.301,.201,-.07);
    oval(ear,fur,s*.427,.342,-.07,.222,.228,.157);
    oval(ear,0x65475e,s*.432,.351,.016,.152,.157,.082);
  }
  oval(g,white,0,-.025,0,.606,.531,.493);
  oval(g,white,0,-.154,.02,.638,.365,.427);
  for (const s of sides) {
    const patch = group(g,s*.244,.087,.416,s*.676);
    patch.rotation.y = s*.43;
    oval(patch,0x412938,0,0,0,.2,.246,.081);
    eye(g,s,.237,.094,.459,.133,.135,-.034,0x9f5743,0xfde9d3);
    blush(g,s,.38,-.136,.407,1.09);
  }
  oval(g,ink,0,-.2,.451,.239,.205,.076);
  oval(g,wine,0,-.205,.466,.213,.184,.076);
  oval(g,0xf45d72,0,-.288,.511,.136,.087,.029);
  line(g,0xff9492,.015,[-.064,-.257,.541],[0,-.241,.547],[.064,-.257,.541]);
  for (const s of sides) {
    const fang = solid(g,white,cone,s*.151,-.125,.53);
    fang.scale.set(.033,.079,.023);
    fang.rotation.z = Math.PI + s*.11;
    oval(g,white,s*.101,-.036,.456,.13,.095,.105,s*.14);
    line(g,ink,.021,[s*.2,-.097,.497],[s*.249,-.071,.468],[s*.295,-.034,.444]);
  }
  nose(g,black,.015,.546,1.04);
  for (let i=0;i<2;i++) sweep(g,white,[[i*.07-.10,.381,.041,.107],[i*.07-.072,.48,.009,.064],[i*.11,.566,.018,.002]]);
}

function rabbit(g: Parent) {
  const fur = 0xffe8dc;
  oval(g,fur,0,-.021,0,.551,.502,.445);
  for (const s of sides) {
    const ear = group(g,s*.271,.286,-.105,s*.15);
    ear.rotation.y = -s*.18;
    ear.userData.wiggle = true;
    sweep(ear,fur,[[0,.001,0,.127],[s*.103,.232,.005,.149],[s*.267,.154,.03,.144],
      [s*.4,-.173,.062,.148],[s*.469,-.504,.124,.117],[s*.458,-.598,.135,.009]],.76,12);
    sweep(ear,0xf79296,[[s*.137,.18,.106,.027],[s*.262,.124,.13,.083],
      [s*.39,-.165,.173,.086],[s*.472,-.469,.203,.071],[s*.453,-.559,.193,.003]],.46);
    oval(g,fur,s*.246,-.16,.196,.296,.267,.244);
    blush(g,s,.354,-.126,.429,.98);
    const e = eye(g,s,.217,.073,.404,.165,.163,.04,0xcb4475);
    brow(g,s,.266,.366,0xb57168,.038,.021);
    line(e,ink,.016,[s*.115,.105,.023],[s*.163,.105,.018],[s*.192,.137,.007]);
    line(e,ink,.013,[s*.139,.064,.036],[s*.176,.066,.014],[s*.21,.089,.004]);
  }
  for (let i=0;i<3;i++) {
    const x = i*.076-.07;
    sweep(g,fur,[[x,.349,.116,.094],[x-.018,.46,.113,.068],[x-.128+i*.097,.577+(i%2)*.064,.105,.001]]);
  }
  oval(g,wine,0,-.194,.434,.139,.144,.063);
  for (const s of sides) {
    oval(g,white,s*.052,-.223,.487,.048,.107,.046,s*-.048);
    oval(g,fur,s*.087,-.111,.419,.122,.087,.107,s*.37);
    line(g,ink,.017,[0,-.139,.531],[s*.081,-.189,.521],[s*.158,-.155,.489],[s*.218,-.112,.455]);
  }
  nose(g,0xeb6d77,-.073,.519,.72);
}

function shark(g: Parent) {
  const blue = 0x62a6d6, gum = 0x481a2a, scarlet = 0xef4145;
  oval(g,blue,0,.017,-.012,.586,.507,.463);
  oval(g,0xc0e4ea,0,-.189,.059,.546,.336,.427);
  for (const s of sides) {
    const fin = hinge(g,s*.441,-.013,.01);
    sweep(fin,blue,[[s*.441,-.013,.01,.159],[s*.574,-.124,-.043,.129],[s*.715,-.323,-.126,.009]],.66);
  }
  const band = group(g,0,.309,-.032,.084);
  oval(band,scarlet,0,.063,.006,.537,.214,.431);
  oval(band,0xab1525,0,-.005,.015,.55,.1,.446);
  oval(band,scarlet,0,.017,.022,.559,.093,.455);
  oval(band,0xa81627,-.507,.003,-.035,.135,.113,.158);
  sweep(band,scarlet,[[-.527,.009,-.041,.067],[-.682,.128,-.1,.092],[-.833,.082,-.066,.013]],.45);
  sweep(band,scarlet,[[-.515,-.01,-.019,.062],[-.646,-.108,.011,.092],[-.717,-.265,.012,.006]],.48);
  oval(g,gum,0,-.255,.434,.294,.182,.079,.043);
  oval(g,0xf55873,0,-.328,.487,.157,.084,.04,.043);
  for (const s of sides) {
    eye(g,s,.241,.081,.391,.162,.155,.073,0x397fb8);
    blush(g,s,.388,-.098,.358,.802);
  }
  for (let i=-2; i<=2; i++) {
    const x=i*.093, u=i/2, h=.127 - .017*Math.abs(u);
    const tooth=solid(g,white,cone,x,-.195+u*u*.028,.523-u*u*.027);
    tooth.scale.set(.048,h,.029);
    tooth.rotation.z=Math.PI-u*.14;
  }
  for (const s of sides) {
    const tooth=solid(g,cream,cone,s*.175,-.35,.505);
    tooth.scale.set(.037,.084,.024);
    tooth.rotation.z=s*.275;
  }
  oval(g,0xa5d3e7,0,-.067,.463,.281,.098,.152);
  for (const s of sides) oval(g,ink,s*.079,-.066,.609,.019,.012,.012,s*.424);
  for (const x of [-1,1]) oval(band,cream,.206,.019,.443,.017,.065,.014,x*.714).rotation.y=.315;
}

function owl(g: Parent) {
  const russet = 0x8b482b, light = 0xffd998;
  oval(g,russet,0,-.012,0,.57,.514,.449);
  for (const s of sides) {
    for (let i=0;i<3;i++) {
      sweep(g,i===1 ? 0xaf6132 : russet,[[s*.373,-.056-i*.083,.026,.184],[s*.494,-.078-i*.071,.034,.111],[s*(.66-i*.043),-.122-i*.13,.017,.002]]);
    }
    oval(g,light,s*.144,-.135,.211,.313,.329,.261,s*-.222);
    const tuft = hinge(g,s*.233,.271,.109);
    sweep(tuft,russet,[[s*.092,.242,.067,.14],[s*.353,.322,.044,.175],[s*.61,.554,-.036,.004]]);
    sweep(tuft,light,[[s*.053,.217,.304,.069],[s*.288,.323,.284,.127],[s*.541,.486,.111,.004]]);
    eye(g,s,.253,.079,.393,.207,.21,.032,0xed8b11);
    blush(g,s,.327,-.197,.418,.836);
    const lens = group(g,s*.272,.075,.514);
    lens.rotation.y = s*.305;
    hoop(lens,honey,0,0,-.017,.238,.035);
    hoop(lens,gold,0,0,.007,.236,.022);
    oval(lens,gold,s*.233,0,0,.046,.044,.039);
    line(g,honey,.023,[s*.508,.078,.427],[s*.558,.093,.254],[s*.557,.117,.068]);
  }
  line(g,gold,.025,[-.073,.071,.577],[0,.126,.61],[.073,.071,.577]);
  oval(g,ink,0,-.224,.446,.118,.17,.059);
  oval(g,0xf16062,0,-.28,.483,.071,.078,.034);
  sweep(g,0xef811c,[[0,-.315,.501,.012],[0,-.25,.507,.062],[0,-.193,.496,.088]],.89);
  sweep(g,gold,[[0,-.19,.634,.005],[0,-.065,.569,.115],[0,.036,.5,.073],[0,.062,.49,.004]],.95,10);
}

function dog(g: Parent) {
  const fur = 0xf9a338, muzzle = 0xffd588, ear = 0xbc5c1e;
  oval(g,fur,0,-.019,0,.579,.512,.464);
  for (const s of sides) {
    const flap = group(g,s*.441,.152,-.019,s*.101);
    flap.userData.wiggle = true;
    sweep(flap,ear,[[s*-.141,.168,.006,.04],[s*.022,.166,.028,.12],[s*.113,.025,.042,.173],
      [s*.16,-.286,.084,.186],[s*.106,-.449,.104,.12],[s*.015,-.493,.14,.003]],.83,12);
    sweep(flap,0xd87a26,[[s*-.055,.162,.095,.051],[s*.086,.039,.156,.12],[s*.142,-.21,.181,.123],[s*.058,-.425,.197,.009]],.52);
    oval(g,fur,s*.261,-.136,.142,.271,.278,.239);
    eye(g,s,.207,.11+(s===1?.019:0),.397,.159,.162,-s*.051,0x9f5424);
    brow(g,s,.305,.327,0x86451b,.026,.024);
    blush(g,s,.354,-.077,.382,.852);
  }
  for (let i=0;i<3;i++) sweep(g,fur,[[i*.08-.117,.335,.101,.116],[i*.079-.079,.459,.111,.079],[i*.063+.049,.558-(i%2)*.073,.124,.004]]);
  oval(g,ink,0,-.215,.414,.286,.202,.101);
  oval(g,wine,0,-.227,.435,.259,.172,.092);
  for (const s of sides) {
    const fang = solid(g,white,cone,s*.18,-.171,.539);
    fang.scale.set(.032,.09,.036);
    fang.rotation.z = Math.PI-s*.245;
    line(g,ink,.03,[s*.171,-.221,.492],[s*.269,-.145,.452],[s*.331,-.071,.405],[s*.383,-.041,.347]);
    oval(g,muzzle,s*.106,-.048,.439,.17,.122,.134,s*.195);
    for (let i=0;i<3;i++) oval(g,0x924d2b,s*(.154+(i-1)*.027),-.071+(i%2)*.024,.562-(i*.006),.011,.012,.009);
  }
  nose(g,0x40201e,.036,.582,1.204);
  sweep(g,0xf45971,[[.011,-.215,.514,.078],[.097,-.249,.58,.114],[.18,-.391,.621,.112],[.194,-.475,.629,.068],[.187,-.498,.63,.005]],.54,12);
  line(g,0xc33958,.009,[.032,-.209,.574],[.106,-.27,.646],[.151,-.35,.684]);
}

function goat(g: Parent) {
  const fur = 0xffebcf, horn = 0xad673a;
  oval(g,fur,0,-.014,0,.503,.506,.446);
  for (const s of sides) {
    sweep(g,horn,[[s*.234,.296,-.061,.176],[s*.368,.499,-.07,.152],[s*.568,.525,-.044,.125],
      [s*.707,.386,-.023,.098],[s*.726,.194,.046,.065],[s*.816,.139,.101,.038],[s*.893,.246,.127,.004]],.92,12);
    for (const [x,y,z,r,a] of [[.343,.464,-.066,.16,.65],[.459,.531,-.057,.143,.199],[.595,.502,-.044,.124,-.616],[.694,.386,-.023,.104,-1.19]]) {
      const band = hoop(g,0x794026,s*x,y,z,r*.944,.014);
      band.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),new THREE.Vector3(s*Math.cos(a),Math.sin(a),0));
    }
    const ear = hinge(g,s*.29,.144,-.067);
    sweep(ear,fur,[[s*.29,.144,-.067,.11],[s*.484,.091,-.006,.13],[s*.695,-.015,.014,.116],[s*.841,.009,.063,.003]],.82);
    sweep(ear,0xeb8a82,[[s*.427,.072,.075,.05],[s*.618,-.017,.104,.075],[s*.795,-.012,.105,.005]],.34);
    for (let i=0;i<2;i++) sweep(g,fur,[[s*.306,-.022-i*.096,.141,.143],[s*.399,-.131-i*.092,.143,.108],[s*(.458-i*.044),-.343-i*.062,.137,.001]]);
    eye(g,s,.209,.076,.383,.163,.16,.015,0xad6d21);
    blush(g,s,.335,-.111,.349,.844);
    brow(g,s,.243,.387,0x975f43,.054,.036);
    brow(g,s,.264,.402,white,.049,.041);
  }
  for(let i=0;i<3;i++) {
    const x=i*.084-.078;
    sweep(g,white,[[x,.275,.183,.141],[x,.411,.153,.103],[x-.091+i*.053,.556+(i%2)*.068,.084,.002]]);
  }
  oval(g,fur,0,-.175,.372,.239,.221,.203);
  for (const s of sides) oval(g,white,s*.086,-.258,.423,.151,.122,.119,s*-.27);
  nose(g,0xef918a,-.119,.562,.891);
  line(g,ink,.012,[0,-.123,.589],[0,-.171,.585],[0,-.231,.58]);
  for (const s of sides) line(g,ink,.015,[0,-.229,.582],[s*.069,-.257,.577],[s*.127,-.237,.557],[s*.159,-.201,.529]);
  for (const s of sides) {
    sweep(g,white,[[s*.037,-.315,.398,.112],[s*.089,-.414,.402,.092],[s*.101,-.534,.423,.052],[s*.148,-.654,.429,.002]],.96);
    oval(g,gold,s*.101,-.517,.425,.071,.035,.07);
  }
}

const sculptors = { pig, frog, cat, fox, panda, rabbit, shark, owl, dog, goat };

/** Origin at head centre. Upright Y, face toward +Z. */
export function makeHead(avatar: Avatar): THREE.Group {
  if (avatar === "moss" || avatar === "bun") return makeCozyHead(avatar);
  if (avatar === "kid" || avatar === "phone") return makeStreetHead(avatar);
  if (avatar === "ice") return fumoHead();
  if (avatar === "twin") return makeSnowHead();
  const root = new THREE.Group();
  root.name = avatar;
  sculptors[avatar](root);
  return root;
}
