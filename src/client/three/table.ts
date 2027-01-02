import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const TAU = Math.PI * 2;
const feltY = 1.14;
const walnut = 0x504647, oak = 0x837063, darkWood = 0x2d2731, red = 0xae3133;
const brass = 0xc6995f, gilt = 0xf2d5a1, bronze = 0x805d3f, ivory = 0xffe3ab;
const finishes = new Map<number, THREE.MeshStandardMaterial>();
type Finish = number | THREE.MeshStandardMaterial;
function finish(color: Finish) {
  if (typeof color !== "number") return color;
  let mat = finishes.get(color);
  if (!mat) {
    const metal = color === brass || color === gilt || color === bronze;
    mat = new THREE.MeshStandardMaterial({ color, metalness: metal ? .36 : 0, roughness: metal ? .36 : .78 });
    finishes.set(color, mat);
  }
  return mat;
}

function part(parent: THREE.Group, shape: THREE.BufferGeometry, material: Finish, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(shape, finish(material));
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}
function box(parent: THREE.Group, color: Finish, x: number, y: number, z: number, w: number, h: number, d: number, bevel = 0) {
  return part(parent, bevel ? new RoundedBoxGeometry(w, h, d, 1, bevel) : new THREE.BoxGeometry(w, h, d), color, x, y, z);
}
function ball(parent: THREE.Group, color: Finish, x: number, y: number, z: number, w: number, h = w, d = w) {
  const mesh = part(parent, new THREE.SphereGeometry(1, 8, 5), color, x, y, z);
  mesh.scale.set(w, h, d);
  return mesh;
}
function drum(parent: THREE.Group, color: Finish, y: number, height: number, top: number, bottom = top, sides = 24) {
  return part(parent, new THREE.CylinderGeometry(top, bottom, height, sides), color, 0, y, 0);
}
function group(parent: THREE.Group, x: number, y: number, z: number, angle = 0) {
  const child = new THREE.Group();
  child.position.set(x, y, z);
  child.rotation.y = angle;
  parent.add(child);
  return child;
}

// Felt, marquetry, and the shadows under the small props share one UV space.
// Draw in world units, with positive canvas Y pointing toward world +Z.
function clothAndWalnut() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext("2d")!;
  ctx.translate(512, 512);
  ctx.scale(1024 / 6, 1024 / 6);
  function circle(radius: number, width: number, color: string) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TAU);
    ctx.stroke();
  }
  function diamond(x: number, y: number, w: number, h: number, color: string) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x - w, y);
    ctx.lineTo(x, y - h);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x, y + h);
    ctx.fill();
  }
  let seed = 13;
  const random = () => ((seed = seed * 16807 % 2147483647) / 2147483647);
  const cloth = ctx.createRadialGradient(0, 0, .4, 0, 0, 2.72);
  cloth.addColorStop(0, "#285d72");
  cloth.addColorStop(.68, "#1d485c");
  cloth.addColorStop(.93, "#14344c");
  cloth.addColorStop(1, "#08192b");
  ctx.fillStyle = cloth;
  ctx.fillRect(-3, -3, 6, 6);
  const gold = "#c8aa75";
  circle(2.47, .014, gold);
  circle(2.525, .025, gold);
  for (let j = 0; j < 12; j++) {
    ctx.rotate(TAU / 12);
    diamond(0, 2.475, .091, .13, gold);
    diamond(0, 2.475, .038, .061, "#183d4d");
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);
      ctx.beginPath();
      ctx.moveTo(.045, 2.422);
      ctx.bezierCurveTo(.2, 2.24, .38, 2.48, .49, 2.336);
      ctx.bezierCurveTo(.37, 2.53, .22, 2.32, .045, 2.422);
      ctx.fillStyle = gold;
      ctx.fill();
      diamond(.21, 2.319, .029, .034, gold);
      ctx.restore();
    }
  }
  ctx.save();
  ctx.globalAlpha = .29;
  circle(.805, .012, gold);
  circle(.84, .008, gold);
  circle(.51, .006, gold);
  for (let i = 0; i < 8; i++) {
    const radius = i % 2 ? .67 : .96;
    ctx.strokeStyle = ctx.fillStyle = gold;
    ctx.lineWidth = .009;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-.116, .16);
    ctx.lineTo(0, radius);
    ctx.lineTo(.116, .16);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(.116, .16);
    ctx.lineTo(0, radius);
    ctx.fill();
    diamond(0, 1.05, .049, .075, gold);
    ctx.rotate(TAU / 8);
  }
  ctx.restore();

  // Each rim segment has its own grain direction, edge highlights and dark mortise.
  circle(2.84, .36, "#302e37");
  for (let i = 0; i < 16; i++) {
    ctx.save();
    ctx.rotate(i * TAU / 16);
    ctx.beginPath();
    ctx.arc(0, 0, 3.01, .006, TAU / 16 - .006);
    ctx.arc(0, 0, 2.67, TAU / 16 - .006, .006, true);
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = i % 2 ? "#807067" : "#72615a";
    ctx.fillRect(2, 0, 1.1, 1.2);
    for (let j = 0; j < 55; j++) {
      const r = 2.68 + random() * .31;
      ctx.lineWidth = .004 + .008 * random();
      ctx.strokeStyle = random() < .45 ? "#1c111d58" : "#efdfca30";
      ctx.beginPath();
      ctx.moveTo(r, 0);
      ctx.quadraticCurveTo(r + .05 * random(), .56, r - .22 + .05 * random(), 1.15);
      ctx.stroke();
    }
    ctx.restore();
  }
  circle(2.711, .012, "#d5b788");
  circle(2.967, .01, "#cbaf83");

  function patch(x: number, z: number, w: number, d: number, color: string) {
    ctx.save();
    ctx.translate(x, z);
    ctx.scale(w, d);
    const shadow = ctx.createRadialGradient(0, 0, .1, 0, 0, 1);
    shadow.addColorStop(0, color);
    shadow.addColorStop(1, "transparent");
    ctx.fillStyle = shadow;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  patch(-2.29, -.84, .79, .79, "#ffc27172");
  patch(-2.29, -.84, .37, .32, "#170800d8");
  patch(2.11, .23, .46, .39, "#100505d0");
  patch(-1.79, 1.21, .61, .47, "#0a0906bf");
  patch(-1.16, 1.84, .43, .21, "#170900ac");
  patch(1.64, 1.51, .46, .25, "#170900bd");

  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < image.data.length; i += 4) {
    const noise = (random() - .5) * 22;
    for (let c = i; c < i + 3; c++) image.data[c] += noise;
  }
  ctx.putImageData(image, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map, bumpMap: map, bumpScale: .026, roughness: .86 });
}

function makeCandle(table: THREE.Group) {
  const stand = group(table, -2.29, feltY, -.84);
  drum(stand, bronze, .03, .06, .245, .21);
  drum(stand, brass, .068, .039, .26, .245);
  drum(stand, bronze, .088, .01, .222);
  part(stand, new THREE.TorusGeometry(.102, .023, 6, 16), brass, -.248, .164, 0);
  drum(stand, ivory, .285, .4, .103, .118, 14);
  for (let i = 0; i < 9; i++) {
    const a = i * TAU / 9;
    const height = [.06, .12, .05, .078][i % 4];
    ball(stand, ivory, .099 * Math.cos(a), .476 - height, .099 * Math.sin(a), .036, height + .014, .034);
  }
  drum(stand, darkWood, .513, .079, .009);
  const flame = new THREE.MeshStandardMaterial({ color: 0xffca41, emissive: 0xff700b, emissiveIntensity: 1.45 });
  const core = new THREE.MeshStandardMaterial({ color: 0xffee8a, emissive: 0xffed78, emissiveIntensity: 1.5 });
  ball(stand, flame, 0, .606, 0, .064, .104, .064);
  drum(stand, flame, .703, .184, .002, .06, 9).rotation.z = -.23;
  ball(stand, core, 0, .596, .031, .039, .075, .039);
}

function makeTankard(table: THREE.Group) {
  const mug = group(table, 2.08, feltY, .2, -.3);
  drum(mug, walnut, .26, .52, .213, .247, 14);
  for (let i = 0; i < 14; i++) {
    const stave = group(mug, 0, 0, 0, i * TAU / 14);
    box(stave, i % 2 ? oak : 0x755743, 0, .26, .228, .092, .43, .018).rotation.x = -.064;
  }
  for (const [height, r] of [[.056, .261], [.478, .233]]) {
    drum(mug, brass, height, .09, r, r + .004, 16);
    drum(mug, bronze, height, .05, r + .004, r + .006, 16);
  }
  part(mug, new THREE.TorusGeometry(.151, .038, 7, 16), brass, .249, .28, 0).scale.y = 1.16;
  drum(mug, 0xffbf49, .508, .025, .211);
  for (let i = 0; i < 11; i++) {
    const a = i * 2.4, r = Math.sqrt(i / 10) * .165;
    ball(mug, 0xffebc1, r * Math.sin(a), .598 - .28 * r, r * Math.cos(a), .093, .076, .093);
  }
  ball(mug, 0xffebc1, -.078, .474, .216, .05, .115, .05);
  ball(mug, 0xffebc1, -.08, .377, .224, .038, .054, .038);
}

function makeGames(table: THREE.Group) {
  for (let i = -1; i <= 1; i++) {
    const card = group(table, -1.8 + i * .133, feltY + .013 + (i + 1) * .036, 1.18, -.39 * i - .2);
    box(card, ivory, 0, 0, 0, .355, .02, .54);
    box(card, 0x94202a, 0, .011, 0, .325, .004, .51);
    box(card, brass, 0, .014, 0, .31, .004, .49);
    box(card, 0x831b2d, 0, .017, 0, .293, .004, .47);
    box(card, gilt, 0, .02, 0, .147, .003, .147).rotation.y = .7854;
    box(card, 0x9f2635, 0, .022, 0, .108, .002, .108).rotation.y = .7854;
    box(card, brass, 0, .024, 0, .075, .002, .075).rotation.y = .7854;
  }
  for (const [x, z, yaw, top] of [[-1.31, 1.75, -.53, 5], [-1.04, 1.9, .3, 3]]) {
    const die = group(table, x, feltY + .113, z, yaw);
    box(die, ivory, 0, 0, 0, .226, .226, .226, .033);
    // Opposite faces of a die add up to seven.
    for (const [pitch, angle, count] of [[0, 0, 1], [0, Math.PI, 6], [0, Math.PI / 2, top === 5 ? 3 : 2], [0, -Math.PI / 2, top === 5 ? 4 : 5], [-Math.PI / 2, 0, top]]) {
      const face = group(die, 0, 0, 0, angle);
      face.rotation.x = pitch;
      const pip = (dx: number, dy: number) => {
        part(face, new THREE.CircleGeometry(.018, 8), darkWood, dx * .052, dy * .052, .114);
      };
      if (count % 2) pip(0, 0);
      if (count >= 2) { pip(-1, -1); pip(1, 1); }
      if (count >= 4) { pip(-1, 1); pip(1, -1); }
      if (count === 6) { pip(-1, 0); pip(1, 0); }
    }
  }
  for (const [x, z, layers] of [[1.49, 1.55, 1], [1.68, 1.34, 4], [1.79, 1.58, 2], [-1.69, 1.66, 2]]) {
    const pile = group(table, x, feltY, z);
    for (let i = 0; i < layers; i++) {
      const coin = group(pile, .012 * (i % 2), .022 + i * .046, 0);
      drum(coin, brass, 0, .04, .125, .125, 14);
      drum(coin, bronze, -.012, .016, .127, .127, 14);
      if (i === layers - 1) {
        drum(coin, gilt, .021, .005, .103, .103, 14);
        box(coin, bronze, 0, .024, 0, .081, .004, .081).rotation.y = .7854;
      }
    }
  }
}

export function makeTable(): THREE.Group {
  const table = new THREE.Group();
  table.name = "Tavern table";
  // Turned pedestal and thick skirt under the tabletop.
  drum(table, darkWood, .07, .14, 1.26, 1.37);
  drum(table, brass, .151, .035, 1.22, 1.24);
  drum(table, walnut, .495, .67, .54, .91);
  drum(table, bronze, .453, .1, .8, .85);
  drum(table, walnut, .795, .2, 2.77, 2.46, 72);
  drum(table, bronze, .836, .045, 2.86, 2.8, 96);
  drum(table, darkWood, .996, .28, 2.991, 2.91, 96);
  drum(table, oak, 1.016, .164, 3, 2.966, 96);
  const cloth = clothAndWalnut();
  part(table, new THREE.CircleGeometry(3, 96), cloth, 0, feltY, 0).rotation.x = -Math.PI / 2;
  part(table, new THREE.RingGeometry(2.67, 3, 96), cloth, 0, 1.196, 0).rotation.x = -Math.PI / 2;
  const band = new THREE.LatheGeometry([
    new THREE.Vector2(3, 1.117), new THREE.Vector2(3, 1.196),
    new THREE.Vector2(2.67, 1.193), new THREE.Vector2(2.67, feltY),
  ], 96);
  part(table, band, walnut);
  for (const [r, y, color] of [[2.67, 1.194, brass], [2.994, 1.19, oak], [2.933, .885, brass]]) {
    part(table, new THREE.TorusGeometry(r, .021, 5, 96), color, 0, y, 0).rotation.x = Math.PI / 2;
  }
  for (let i = 0; i < 16; i++) {
    const sector = group(table, 0, 0, 0, i * TAU / 16);
    if (i % 2 === 0) {
      box(sector, bronze, 0, 1.074, 2.994, .213, .26, .046, .015);
      box(sector, brass, 0, 1.201, 2.836, .216, .041, .366, .016);
      box(sector, bronze, 0, 1.224, 2.836, .131, .012, .131).rotation.y = Math.PI / 4;
      box(sector, gilt, 0, 1.233, 2.836, .088, .021, .088).rotation.y = Math.PI / 4;
      ball(sector, gilt, 0, 1.068, 3.026, .048, .048, .022);
    } else {
      ball(sector, brass, 0, 1.193, 2.832, .071, .038, .071);
    }
  }
  makeCandle(table);
  makeTankard(table);
  makeGames(table);
  return table;
}

export function makeChair(): THREE.Group {
  const chair = new THREE.Group();
  chair.name = "Velvet chair";
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) {
      const leg = group(chair, side * .418, 0, end * .34);
      drum(leg, walnut, .235, .47, .075, .054, 8);
      drum(leg, bronze, .047, .082, .063, .069, 8);
      drum(leg, brass, .369, .045, .08, .08, 8);
    }
    box(chair, walnut, side * .466, .969, -.392, .116, 1.132, .137, .026);
    box(chair, brass, side * .466, 1.436, -.392, .133, .088, .152);
    ball(chair, brass, side * .466, 1.547, -.392, .081);
    box(chair, oak, side * .209, 1.453, -.396, .496, .106, .133, .027).rotation.z = -.21 * side;
  }
  box(chair, darkWood, 0, .449, 0, 1.078, .158, .91, .043);
  box(chair, brass, 0, .478, 0, 1.082, .03, .918);
  box(chair, red, 0, .553, .021, 1.043, .154, .863, .076);
  box(chair, walnut, 0, 1.012, -.412, .916, .856, .126, .042);
  // Upholstered rear panel stays visible on the chairs nearest the camera.
  box(chair, bronze, 0, 1.025, -.47, .749, .683, .04);
  box(chair, 0x7b212b, 0, 1.025, -.49, .696, .631, .03);
  box(chair, brass, 0, 1.025, -.51, .247, .247, .022).rotation.z = Math.PI / 4;
  box(chair, 0x7b212b, 0, 1.025, -.522, .177, .177, .011).rotation.z = Math.PI / 4;
  box(chair, gilt, 0, 1.025, -.531, .1, .1, .016).rotation.z = Math.PI / 4;
  box(chair, bronze, 0, 1.025, -.343, .853, .81, .068, .032);
  box(chair, red, 0, 1.022, -.325, .819, .768, .123, .06);
  box(chair, brass, 0, 1.492, -.395, .186, .186, .184, .025).rotation.z = Math.PI / 4;
  box(chair, red, 0, 1.492, -.286, .092, .092, .054).rotation.z = Math.PI / 4;
  for (const x of [-.31, 0, .31]) {
    for (const y of [.74, 1.322]) ball(chair, brass, x, y, -.263, .026, .026, .017);
    ball(chair, brass, x, .446, .459, .026, .026, .017);
  }
  const tuft = box(chair, bronze, 0, 1.058, -.264, .137, .137, .037);
  tuft.rotation.z = Math.PI / 4;
  box(chair, brass, 0, 1.058, -.244, .085, .085, .021).rotation.z = Math.PI / 4;
  return chair;
}
