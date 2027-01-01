import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

type StreetAvatar = "kid" | "phone";
type Point = [number, number, number];
type Section = [...Point, width: number, depth: number];
const sides = [-1, 1] as const;
const ink = 0x271521, hair = 0x161521, black = 0x0c0b14, snow = 0xfffcf3;
const peach = 0xffc299, ivory = 0xffd3b4;
const sphere = new T.SphereGeometry(1, 20, 14);
const bead = new T.SphereGeometry(1, 12, 8);
const stud = new T.SphereGeometry(1, 9, 6);
const paints = new Map<number, T.MeshStandardMaterial>();

function group(g: T.Group, x: number, y: number, z: number) {
  const child = new T.Group();
  child.position.set(x, y, z);
  g.add(child);
  return child;
}

function part(g: T.Group, color: number, shape: T.BufferGeometry, x = 0, y = 0, z = 0) {
  if (!paints.has(color)) paints.set(color, new T.MeshStandardMaterial({ color }));
  const mesh = new T.Mesh(shape, paints.get(color));
  mesh.position.set(x, y, z);
  g.add(mesh);
  return mesh;
}

function oval(g: T.Group, color: number, x: number, y: number, z: number, w: number, h: number, d: number, tilt = 0) {
  const size = Math.max(w, h, d);
  const mesh = part(g, color, size > .13 ? sphere : size > .055 ? bead : stud, x, y, z);
  mesh.scale.set(w, h, d);
  mesh.rotation.z = tilt;
  return mesh;
}

// Elliptical sections keep the hair locks broad at the roots, sharp at the tip
// and fully dimensional when the player turns away from the camera.
function lock(g: T.Group, color: number, knots: Section[], facets = 9) {
  const path = new T.CatmullRomCurve3(knots.map(([x,y,z]) => new T.Vector3(x,y,z)));
  const steps = (knots.length - 1) * 3;
  const points: T.Vector3[] = [], indices: number[] = [];
  const axis = new T.Vector3(0, 0, 1);
  for (let i = 0; i <= steps; i++) {
    const center = path.getPoint(i / steps), tangent = path.getTangent(i / steps);
    const side = new T.Vector3().crossVectors(tangent, axis).normalize();
    const normal = new T.Vector3().crossVectors(tangent, side);
    const a = Math.min(Math.floor(i / 3), knots.length - 2);
    const width = T.MathUtils.lerp(knots[a][3], knots[a+1][3], i / 3 - a);
    const depth = T.MathUtils.lerp(knots[a][4], knots[a+1][4], i / 3 - a);
    for (let j = 0; j < facets; j++) {
      const phi = j * 2 * Math.PI / facets;
      points.push(center.clone().addScaledVector(side, width * Math.cos(phi)).addScaledVector(normal, depth * Math.sin(phi)));
      const p = i * facets + j, q = i * facets + (j+1) % facets;
      if (i < steps) indices.push(p,q,p+facets,q,q+facets,p+facets);
    }
  }
  for (let j = 1; j < facets-1; j++) {
    const end = steps * facets;
    indices.push(0,j+1,j, end,end+j,end+j+1);
  }
  const shape = new T.BufferGeometry().setFromPoints(points).setIndex(indices);
  shape.computeVertexNormals();
  return part(g, color, shape);
}

function stroke(g: T.Group, color: number, radius: number, ...points: Point[]) {
  const curve = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)));
  return part(g, color, new T.TubeGeometry(curve, 4 * (points.length - 1), radius, 7));
}

function face(g: T.Group, kid: boolean) {
  const skin = kid ? peach : ivory;
  const profile = [
    [0,-.451], [.174,-.426], [.326,-.361], [.419,-.272], [.471,-.144], [.48,.068],
    [.455,.235], [.379,.358], [.239,.456], [0,.49],
  ];
  const jaw = new T.LatheGeometry(new T.SplineCurve(profile.map(([r, y]) => new T.Vector2(r, y))).getPoints(24), 30);
  const p = jaw.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), chin = T.MathUtils.smoothstep(-y, .06, .46);
    p.setXYZ(i, p.getX(i) * (1 + (kid ? .07 : -.06) * chin), y, p.getZ(i) * .94 + .024 + .134 * chin);
  }
  jaw.computeVertexNormals();
  // The lathe repeats its front meridian. Blend the normals across that seam.
  const normals = jaw.attributes.normal;
  for (let i=0;i<25;i++) {
    const j = p.count-25+i;
    const n = new T.Vector3().fromBufferAttribute(normals,i)
      .add(new T.Vector3().fromBufferAttribute(normals,j)).normalize();
    normals.setXYZ(i,n.x,n.y,n.z);
    normals.setXYZ(j,n.x,n.y,n.z);
  }
  part(g, skin, jaw);
  for (const s of sides) {
    const ear = group(g, .474*s, -.126, .031);
    ear.rotation.y = .34*s;
    oval(ear, skin, 0, 0, 0, .111, .138, .081, -.41*s);
    oval(ear, 0xe48373, .019*s, .006, .047, .071, .093, .038, -.43*s);
    oval(ear, 0xffab8e, .009*s, -.004, .061, .058, .071, .03, -.45*s);
    oval(ear, skin, -.033*s, -.039, .066, .052, .042, .03);
    const blush = group(g, .296*s, -.19, .372);
    blush.rotation.y = .69*s;
    oval(blush, kid ? 0xff9983 : 0xffb69e, 0, 0, 0, .096, .041, .018, -.15*s);
    if (kid) {
      for (const i of [-1,0,1]) {
        oval(blush, 0xb55150, i*.043, -.003, .018, .006, .031 - .006*Math.abs(i), .005, .96*s);
      }
    }
  }
  oval(g, kid ? 0xee9473 : 0xf7b899, 0, -.159, .476, .036, .029, .037);
  oval(g, skin, 0, -.149, .488, .03, .028, .029);
}

function wink(g: T.Group) {
  const eye = group(g, -.188, -.041, .434);
  eye.userData.blink = true;
  eye.rotation.y = -.38;
  oval(eye, 0x582b29, 0, 0, 0, .143, .168, .059, -.14);
  oval(eye, snow, .004, -.007, .007, .137, .157, .059, -.14);
  oval(eye, 0x291823, .049, -.009, .056, .056, .092, .022);
  oval(eye, 0x824232, .049, -.039, .065, .047, .056, .016);
  oval(eye, black, .049, .009, .07, .041, .066, .016);
  oval(eye, snow, .029, .039, .086, .016, .022, .008);
  oval(eye, snow, .073, -.062, .08, .009, .009, .006);
  lock(g, 0x442227, [[.089,-.09,.473,.004,.004],[.151,-.041,.458,.019,.014],
    [.232,-.037,.424,.022,.016],[.314,-.085,.367,.016,.012],[.345,-.116,.335,.002,.002]]);
  lock(g, 0x9d5245, [[.092,-.046,.477,.002,.002],[.174,.009,.452,.008,.007],[.282,-.021,.393,.001,.001]]);
  for (const s of sides) {
    const rise = s > 0 ? .177 : .21;
    lock(g, ink, [[s*.094,rise-.052,.461,.006,.005],[s*.172,rise,.428,.018,.019],
      [s*.241,rise-.006,.394,.021,.019],[s*.331,rise-.082,.344,.003,.003]]);
  }
  stroke(g,0x682d29,.011,[-.092,-.263,.487],[-.025,-.274,.496],[.057,-.258,.494],[.123,-.219,.482]);
}

function wildHair(g: T.Group) {
  oval(g, black, 0, .139, -.103, .561, .51, .497);
  oval(g, hair, .094, .313, .045, .41, .31, .394);
  oval(g, hair, -.015, .347, .258, .311, .18, .182, .29);
  // A hooked crown and opposing swept locks give the silhouette its asymmetry.
  const crown = group(g, -.042, .426, -.066);
  crown.userData.wiggle = true;
  lock(crown, hair, [[.061,-.061,0,.191,.256],[.036,.127,.036,.19,.221],
    [-.061,.292,.039,.131,.147],[-.264,.452,.045,.003,.003]], 12);
  lock(crown, 0x433940, [[.14,.226,.097,.004,.005],[.037,.342,.086,.022,.02],[-.251,.444,.051,.002,.002]]);
  lock(g, hair, [[-.119,.33,-.029,.244,.285],[-.352,.438,-.035,.205,.242],
    [-.608,.498,-.062,.133,.152],[-.891,.461,-.11,.003,.003]], 12);
  lock(g, 0x443842, [[-.318,.597,.094,.003,.006],[-.532,.627,.04,.025,.033],[-.86,.477,-.067,.003,.003]]);
  lock(g, black, [[-.26,.112,-.143,.23,.267],[-.512,.12,-.113,.209,.229],
    [-.756,.101,-.164,.127,.122],[-.949,.026,-.199,.003,.003]], 12);
  lock(g, 0x302e3b, [[-.422,.311,-.045,.003,.003],[-.645,.27,-.082,.022,.027],[-.919,.046,-.16,.003,.003]]);
  lock(g, hair, [[.301,.129,-.1,.215,.269],[.524,.124,-.083,.17,.218],
    [.736,.116,-.13,.088,.133],[.911,.042,-.154,.003,.003]], 12);
  lock(g, 0x40323a, [[.436,.279,.023,.003,.003],[.593,.26,.007,.022,.022],[.869,.076,-.096,.003,.003]]);
  for (const s of sides) {
    lock(g, black, [[.23*s,-.063,-.168,.203,.21],[.503*s,-.092,-.207,.136,.176],
      [(s===1?.793:.692)*s,-.21,-.241,.003,.003]]);
    lock(g, hair, [[.149*s,-.157,-.19,.136,.191],[.329*s,-.228,-.239,.086,.116],[.562*s,-.327,-.304,.002,.002]]);
    lock(g, black, [[.231*s,.043,-.327,.229,.19],[.355*s,.178,-.497,.16,.141],[.618*s,.143,-.624,.002,.002]]);
    lock(g, hair, [[.221*s,.299,-.257,.189,.207],[.31*s,.419,-.434,.14,.149],[.44*s,.516,-.662,.003,.003]]);
    lock(g, black, [[.399*s,.179,.104,.128,.143],[.442*s,.061,.164,.086,.089],[.456*s,-.063,.181,.004,.003]]);
  }
  lock(g, black, [[-.061,.04,-.364,.187,.144],[-.029,-.125,-.472,.112,.098],[.086,-.263,-.571,.002,.002]]);
  // Four separate bangs let the raised eyebrow peek through.
  lock(g, hair, [[-.153,.408,.214,.15,.149],[-.227,.315,.362,.13,.094],
    [-.128,.158,.463,.078,.057],[-.072,.058,.494,.003,.002]]);
  lock(g, black, [[.192,.413,.202,.178,.178],[.113,.294,.35,.124,.112],
    [.051,.177,.455,.07,.052],[.038,.063,.496,.002,.002]]);
  lock(g, hair, [[.248,.414,.162,.167,.155],[.344,.268,.287,.136,.116],
    [.353,.123,.332,.077,.055],[.282,.038,.419,.002,.002]]);
  lock(g, black, [[-.228,.334,.18,.134,.182],[-.365,.212,.281,.091,.092],[-.362,.028,.347,.003,.003]]);
}

function thoughtful(g: T.Group) {
  for (const s of sides) {
    const eye = group(g, .194*s, -.104, .433);
    eye.rotation.y = .4*s;
    eye.userData.blink = true;
    oval(eye, snow, 0, 0, 0, .122, .076, .039, .115*s);
    oval(eye, 0x503039, -.012*s, -.012, .028, .065, .069, .02);
    oval(eye, black, -.012*s, -.005, .039, .05, .058, .014);
    oval(eye, 0xa6664d, -.011*s, -.059, .044, .031, .012, .009);
    oval(eye, snow, -.028*s, .002, .054, .014, .012, .007);
    lock(eye, ink, [[-.124*s,.028,0,.002,.001],[-.064*s,.058,.031,.015,.013],
      [.024*s,.052,.038,.022,.019],[.097*s,.041,.018,.017,.014],[.148*s,.041,-.002,.002,.002]]);
    lock(g, 0x43252c, [[.086*s,.068,.473,.004,.003],[.174*s,.085,.454,.018,.012],[.324*s,.073,.365,.003,.002]]);
  }
  oval(g, 0x693630, .324, -.162, .354, .011, .012, .009);
  oval(g, 0xd56d67, 0, -.278, .488, .068, .034, .018);
  oval(g, 0x60212e, 0, -.269, .499, .065, .017, .012);
  oval(g, 0xffad97, .007, -.292, .502, .026, .008, .006);
}

function layeredHair(g: T.Group) {
  oval(g, black, 0, .11, -.093, .546, .498, .474);
  oval(g, 0x161824, 0, .225, -.01, .56, .423, .519);
  // A softly domed bowl cut, broken into staggered layers at the nape.
  for (let i = -4; i <= 4; i++) {
    const a = i * .33;
    const x = Math.sin(a), z = -Math.cos(a);
    lock(g, i%2 ? 0x141522 : black, [[.298*x,.382,.31*z-.052,.157,.114],
      [.448*x,.089,.418*z-.051,.16,.108],[.452*x,-.084,.435*z-.055,.109,.07],
      [.369*x+.027,-.315+.043*Math.abs(i),.373*z-.066,.003,.002]]);
  }
  for (const s of sides) {
    lock(g, 0x161623, [[.264*s,.466,.032,.184,.192],[.42*s,.285,.132,.155,.151],
      [.464*s,.006,.169,.111,.113],[.419*s,-.214,.244,.003,.002]]);
    lock(g, black, [[.294*s,.324,.236,.152,.147],[.419*s,.079,.267,.099,.105],
      [.387*s,-.14,.32,.021,.024],[.36*s,-.18,.33,.002,.002]]);
    lock(g, 0x282a39, [[.392*s,.368,.252,.002,.002],[.52*s,.208,.177,.034,.036],[.55*s,-.037,.136,.003,.002]]);
  }
  const lengths = [-.099, -.012, .044, -.028, -.043, .02, .041, -.032, -.114];
  for (let i = -4; i <= 4; i++) {
    const p = i / 4, side = Math.abs(p), end = lengths[i+4];
    const color = [0x171720, 0x21212e, 0x13131d][(i+4)%3];
    const z = .525 - .152*p*p;
    lock(g, color, [[.148*p+.046,.517,.11,.068,.071],[.334*p+.055,.406-.066*side,z-.191,.125,.115],
      [.398*p+.028,.196-.06*side,z-.036,.095,.075],[.412*p,.068-.054*side,z+.008,.057,.043],
      [.407*p-.028,end,z+.011,.002,.002]]);
    if (i%2 === 0) lock(g, 0x414251, [[.245*p+.06,.511-.035*side,z-.146,.003,.002],
      [.344*p+.06,.373-.062*side,z-.031,.014,.013],[.39*p+.042,.261-.057*side,z+.017,.001,.001]]);
  }
  lock(g, 0x10111a, [[-.094,.351,.419,.072,.093],[-.101,.218,.519,.074,.06],[-.042,.081,.557,.027,.02],[.026,.032,.549,.002,.002]]);
  lock(g, 0x191c2a, [[.271,.33,.392,.065,.081],[.256,.211,.47,.046,.061],[.17,.049,.529,.002,.003]]);
  // Narrow blue-black glints across the parting stay visible at the table's high angle.
  for (const s of sides) {
    lock(g, 0x343545, [[.04,.647,.017,.002,.002],[.185*s,.603,.137,.011,.016],
      [.307*s,.532,.209,.02,.016],[.374*s,.421,.262,.001,.001]]);
    lock(g, 0x363947, [[.107*s,.615,-.155,.002,.003],[.194*s,.577,-.225,.012,.013],
      [.249*s,.518,-.295,.001,.001]]);
  }
  const tuft = group(g, .074, .55, -.075);
  tuft.userData.wiggle = true;
  lock(tuft, hair, [[0,0,0,.069,.139],[-.116,.087,.035,.052,.081],[-.253,.094,.055,.003,.002]]);
  lock(tuft, black, [[0,0,0,.076,.081],[.119,.054,-.012,.042,.05],[.236,.022,-.027,.002,.002]]);
}

export function makeStreetHead(avatar: StreetAvatar): T.Group {
  const head = new T.Group();
  head.name = avatar;
  face(head, avatar === "kid");
  if (avatar === "kid") {
    wink(head);
    wildHair(head);
  } else {
    thoughtful(head);
    layeredHair(head);
  }
  return head;
}

function gi(coat: T.Group) {
  const sash = 0x932e28, cord = 0xffcf63, blue = 0x284470;
  oval(coat, blue, 0, 1.345, 0, .377, .139, .319);
  oval(coat, peach, 0, 1.392, .08, .236, .162, .204);
  for (const s of sides) {
    stroke(coat, blue, .048, [.282*s,1.421,.087], [.216*s,1.289,.24], [.012*s,1.173,.342], [-.26*s,.899,.273]);
    stroke(coat, cord, .03, [.106*s,1.154,.368], [.27*s,1.278,.274], [.341*s,1.387,.126],
      [.344*s,1.41,-.067],[.264*s,1.31,-.279],[.082*s,1.14,-.391]);
    stroke(coat, 0xf4ad40, .019, [.102*s,1.151,.37], [.198*s,1.086,.334], [.275*s,1.018,.282]);
    oval(coat, cord, .058*s, 1.15, .389, .081, .048, .043, .37*s);
    oval(coat, cord, .042*s, 1.082, .397, .026, .086, .023, s*.43);
  }
  oval(coat, 0xe59d34, 0, 1.14, .424, .044, .045, .034);
  oval(coat, sash, 0, .864, 0, .423, .11, .364);
  oval(coat, 0xda4233, -.194, .878, .316, .093, .077, .066);
  for (const s of sides) oval(coat, 0xc4382a, -.2+.06*s, .765, .322, .051, .129, .03, s*.55);
  const staff = group(coat, .125, 1.174, -.427);
  staff.rotation.z = -.792;
  staff.rotation.x = -.196;
  part(staff, 0xcb4932, new T.CylinderGeometry(.062,.062,1.69,14));
  for (const s of sides) {
    part(staff, cord, new T.CylinderGeometry(.068,.068,.194,14), 0, .58*s);
    part(staff, 0x812921, new T.CylinderGeometry(.065,.065,.027,14), 0, .685*s);
    oval(staff, 0xf06a40, 0, .842*s, 0, .062, .018, .062);
    part(staff, 0x75402d, new T.CylinderGeometry(.078,.078,.106,14), 0, .167*s);
  }
}

function hoodie(coat: T.Group) {
  const cool = 0xd2d7e0;
  oval(coat, cool, 0, 1.304, -.144, .459, .166, .326);
  oval(coat, 0xf7f7f4, 0, 1.371, -.09, .414, .129, .332);
  oval(coat, 0xe7e9ea, 0, .775, 0, .398, .11, .309);
  oval(coat, 0xe8e8eb, 0, .94, .264, .272, .126, .078);
  for (const s of sides) {
    stroke(coat, 0xc5c8d2, .009, [.131*s,1.037,.325], [.159*s,.953,.323], [.238*s,.914,.287]);
    stroke(coat, 0xfcfcf3, .043, [.355*s,1.377,-.205], [.372*s,1.34,.102], [.282*s,1.293,.238], [.113*s,1.255,.298]);
    oval(coat, 0x9c9ba3, .102*s, 1.256, .333, .032, .034, .017);
    stroke(coat, 0xfffdf4, .015, [.104*s,1.256,.348],[.111*s,1.145,.371],[.082*s,1.013+s*.036,.359]);
    oval(coat, 0x898999, .082*s, 1.013+s*.036, .359, .019,.034,.02);
  }
  const phone = group(coat, 0, 1.361, .601);
  phone.rotation.x = .36;
  part(phone, 0x737989, new RoundedBoxGeometry(.292,.466,.05,2,.024));
  part(phone, 0x191924, new RoundedBoxGeometry(.282,.46,.052,2,.022));
  part(phone, 0x9fe6ff, new RoundedBoxGeometry(.267,.424,.008,2,.004), 0, 0, -.027);
  part(phone, 0x393946, new RoundedBoxGeometry(.136,.145,.023,2,.011), -.06, .14, .03);
  for (const [x, y] of [[-.088,.174],[-.088,.109],[-.032,.142]]) {
    oval(phone, 0x888797, x, y, .043, .029,.029,.011);
    oval(phone, black, x, y, .051, .024,.024,.011);
    oval(phone, 0x739abb, x-.005, y+.007, .06, .009,.008,.004);
  }
  oval(phone, 0xffe8aa, -.032,.187,.045,.012,.012,.006);
}

export function dressStreet(coat: T.Group, avatar: StreetAvatar): void {
  if (avatar === "kid") gi(coat);
  else hoodie(coat);
}
