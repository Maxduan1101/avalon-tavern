import * as THREE from "three";
import type { Avatar } from "../../shared/tavern";
import { batch } from "./batch";

type Point = [number, number, number];
const white = 0xfffaf1, cream = 0xffebcf, gold = 0xffbf43;
const sphere = new THREE.SphereGeometry(1, 12, 8);

function part(g: THREE.Group, color: number, geometry: THREE.BufferGeometry) {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color }));
  g.add(mesh);
  return mesh;
}

function oval(g: THREE.Group, color: number, x: number, y: number, z: number, w: number, h: number, d: number) {
  const mesh = part(g, color, sphere);
  mesh.position.set(x, y, z);
  mesh.scale.set(w, h, d);
  return mesh;
}

// Sweep a tapered profile along a curved spine. Share the normals at the paint
// boundaries so that the stripes follow the fur without raised seams.
function plume(g: THREE.Group, path: Point[], profile: number[], colors: number[], scale: Point = [1, 1, 1]) {
  const curve = new THREE.CatmullRomCurve3(path.map(p => new THREE.Vector3(...p)));
  const steps = 4 * (profile.length - 1), facets = 10;
  const { normals, binormals } = curve.computeFrenetFrames(steps, false);
  const points: THREE.Vector3[] = [], triangles: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const center = curve.getPointAt(i / steps);
    const k = Math.min(profile.length - 2, Math.floor(i / 4));
    const r = THREE.MathUtils.lerp(profile[k], profile[k + 1], i / 4 - k);
    for (let j = 0; j < facets; j++) {
      const angle = j * 2 * Math.PI / facets;
      points.push(center.clone().addScaledVector(normals[i], r * Math.cos(angle))
        .addScaledVector(binormals[i], r * Math.sin(angle)));
      if (i === steps) continue;
      const a = i * facets + j, b = i * facets + (j + 1) % facets;
      triangles.push(a, b, a + facets, b, b + facets, a + facets);
    }
  }
  const surface = new THREE.BufferGeometry().setFromPoints(points);
  surface.setIndex(triangles);
  surface.computeVertexNormals();
  const bands = new Map<number, number[]>();
  for (let i = 0; i < steps; i++) {
    const color = colors[Math.floor(i * colors.length / steps)];
    if (!bands.has(color)) bands.set(color, []);
    bands.get(color)!.push(...triangles.slice(i * facets * 6, (i + 1) * facets * 6));
  }
  for (const [color, indices] of bands) {
    part(g, color, surface.clone().setIndex(indices)).scale.set(...scale);
  }
}

function pig(g: THREE.Group) {
  const path: Point[] = [[0, 0, 0], [-.062, -.025, -.14]];
  for (let i = 0; i <= 20; i++) {
    const t = i / 20, angle = 2.8 * Math.PI * t - 1.86;
    const r = .19 - .114 * t;
    path.push([Math.cos(angle) * r, .14 + Math.sin(angle) * r, -.21 - t * .32]);
  }
  const coil = new THREE.CatmullRomCurve3(path.map(p => new THREE.Vector3(...p)));
  part(g, 0xff9695, new THREE.TubeGeometry(coil, 44, .045, 9));
  oval(g, 0xffafa7, ...path[path.length - 1], .056, .056, .056);
}

function frog(g: THREE.Group) {
  // A lotus on a notched lily pad, tipped up to face the camera from behind.
  oval(g, 0x4c8e37, 0, 0, -.13, .094, .064, .19);
  const pad = part(g, 0x80c444, new THREE.CylinderGeometry(.258, .244, .05, 20, 1, false, .98, 5.73));
  pad.position.set(0, -.035, -.308);
  pad.rotation.x = -.57;
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    const petal = oval(g, i % 2 ? 0xff95af : 0xffc6cb, .092 * Math.cos(a), .085 + .092 * Math.sin(a), -.368, .112, .061, .063);
    petal.rotation.z = a;
  }
  oval(g, gold, 0, .085, -.414, .082, .082, .058);
}

function cat(g: THREE.Group) {
  const fur = 0x9584ad, stripe = 0x463456;
  plume(g, [[0, 0, 0], [-.06, -.025, -.23], [-.087, .075, -.45], [.023, .298, -.528],
    [.193, .398, -.481], [.28, .35, -.375]], [.067, .073, .076, .078, .082, .081, .077, .069],
  [stripe, fur, stripe, fur, stripe, fur, stripe, 0xffeacf]);
  oval(g, 0xffeacf, .28, .35, -.375, .07, .07, .07);
}

function fox(g: THREE.Group) {
  const fur = 0xff8128;
  plume(g, [[0, 0, 0], [0, .01, -.23], [.024, .08, -.391], [.024, .229, -.516], [-.048, .439, -.579]],
    [.069, .113, .171, .188, .169, .103, .003], [0xdc5619, fur, fur, white, white]);
  for (const s of [-1, 1]) {
    plume(g, [[.105 * s, .078, -.36], [.154 * s, .158, -.447], [.188 * s, .305, -.519]],
      [.045, .073, .003], [fur, white, white]);
  }
}

function panda(g: THREE.Group) {
  oval(g, 0x33283a, 0, 0, -.108, .171, .159, .149);
  oval(g, white, 0, .018, -.226, .155, .152, .144);
  // A sprig of bamboo tied with red thread above the white bobtail.
  for (const s of [-1, 1]) {
    oval(g, s < 0 ? 0x519743 : 0x8bc33c, s * .102, .211, -.233, .059, .14, .036).rotation.z = -.78 * s;
  }
  oval(g, 0xdb3042, 0, .151, -.255, .071, .057, .056);
}

function rabbit(g: THREE.Group) {
  oval(g, 0xffe8dc, 0, 0, -.19, .192, .19, .19);
  for (let i = 0; i < 7; i++) {
    const a = i * 2 * Math.PI / 7;
    oval(g, white, .139 * Math.cos(a), .139 * Math.sin(a), -.239, .099, .097, .107);
  }
  oval(g, white, 0, 0, -.307, .141, .139, .092);
  for (const s of [-1, 1]) oval(g, 0xf45985, s * .092, .209, -.315, .106, .072, .061).rotation.z = s * .38;
  oval(g, 0xff8c9f, 0, .185, -.358, .055, .054, .048);
}

function shark(g: THREE.Group) {
  const blue = 0x62a6d6;
  plume(g, [[0, 0, 0], [0, -.025, -.21], [0, 0, -.438]], [.12, .127, .085, .049], [blue]);
  oval(g, 0xc0e4ea, 0, -.092, -.188, .092, .071, .18);
  for (const s of [-1, 1]) {
    const h = s === 1 ? .343 : -.243;
    plume(g, [[0, 0, -.348], [0, .26 * h, -.442], [0, .7 * h, -.538], [0, h, -.624]],
      [.059, .116, .076, .003], [blue, blue, 0x407ac0], [.6, 1, 1]);
  }
}

function owl(g: THREE.Group) {
  for (let i = -2; i <= 2; i++) {
    const outer = Math.abs(i);
    const fur = outer % 2 ? 0xb76837 : 0x8b482b;
    plume(g, [[0, 0, 0], [i * .073, -.035 * outer, -.257], [i * .138, -.134 - .04 * outer, -.545 + outer * .059]],
      [.047, .087, .106, .101, .004], [fur, fur, 0x603122, 0xffd998, fur], [1, .55, 1]);
  }
}

function dog(g: THREE.Group) {
  plume(g, [[0, 0, 0], [.035, .017, -.225], [.077, .175, -.459], [.064, .368, -.476],
    [-.074, .441, -.354], [-.125, .35, -.243]], [.084, .092, .106, .107, .106, .081, .042],
  [0xbc5c1e, 0xf9a338, 0xf9a338, 0xffd588, cream]);
  oval(g, cream, -.125, .35, -.243, .048, .048, .048);
}

function goat(g: THREE.Group) {
  for (const s of [-1, 0, 1]) {
    const h = s === 0 ? .367 : .23;
    plume(g, [[0, 0, 0], [.067 * s, .035, -.207], [.12 * s, .123, -.293], [.161 * s, h, -.316]],
      [.058, .082, .087, .003], [cream, white]);
  }
  oval(g, 0xc22a35, 0, .05, -.211, .171, .103, .056).rotation.x = .38;
  oval(g, gold, 0, -.087, -.254, .082, .082, .082);
  oval(g, 0x50262a, 0, -.108, -.331, .047, .012, .01);
}

const tails: Partial<Record<Avatar, (group: THREE.Group) => void>> = { moss:cat, pig, frog, cat, fox, panda, rabbit, shark, owl, dog, goat };

export function makeTail(avatar: Avatar): THREE.Group {
  const tail = new THREE.Group();
  tail.name = avatar + " tail";
  tails[avatar]?.(tail);
  return batch(tail);
}
