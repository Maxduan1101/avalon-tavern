import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { batch } from "./batch";

const half = .21, bevel = .05, felt = 1.14;
const up = new THREE.Vector3(0, 1, 0);
const front = new THREE.Vector3(0, 0, 1);
const faces = [
  up, front, new THREE.Vector3(1, 0, 0),
  new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, -1, 0),
];

function makeDie() {
  const body = new THREE.Group();
  const size = half * 2;
  body.add(new THREE.Mesh(
    new RoundedBoxGeometry(size, size, size, 2, bevel),
    new THREE.MeshStandardMaterial({ color: 0xffebc0 }),
  ));
  faces.forEach((normal, i) => {
    const value = i + 1;
    const rotation = new THREE.Quaternion().setFromUnitVectors(front, normal);
    const circle = new THREE.CircleGeometry(value === 1 ? .056 : .036, 14);
    const ink = new THREE.MeshStandardMaterial({ color: value === 1 || value === 4 ? 0xc41f2b : 0x301623 });
    const pip = (x: number, y: number) => {
      const dot = new THREE.Mesh(circle, ink);
      dot.position.set(.097 * x, .097 * y, half + .001).applyQuaternion(rotation);
      dot.quaternion.copy(rotation);
      body.add(dot);
    };
    if (value % 2) pip(0, 0);
    if (value >= 2) { pip(-1, -1); pip(1, 1); }
    if (value >= 4) { pip(-1, 1); pip(1, -1); }
    if (value === 6) { pip(-1, 0); pip(1, 0); }
  });
  return batch(body);
}

// Keep the landing on the thrower's spoke, inside any nearby props in table.ts.
const props = [
  [2.08, .2, .65], [-2, -.9, .62], [-1.8, 1.18, .76],
  [-1.17, 1.81, .58], [1.64, 1.5, .64], [-1.69, 1.66, .44],
];

export class Die {
  readonly root = new THREE.Group();
  private readonly body = makeDie();
  private readonly shadow = new THREE.Mesh(
    new THREE.CircleGeometry(.26, 16),
    new THREE.MeshBasicMaterial({ color: 0x17121e, transparent: true, depthWrite: false }),
  );
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private readonly axis = new THREE.Vector3();
  private readonly landing = new THREE.Quaternion();
  private started = 0;

  constructor() {
    this.root.visible = false;
    this.shadow.rotation.x = -Math.PI / 2;
    this.root.add(this.body, this.shadow);
  }

  roll(start: THREE.Vector3, seatAngle: number, value: number, now: number): void {
    const x = Math.sin(seatAngle), z = -Math.cos(seatAngle);
    let radius = 1.82;
    while (radius > 1.3 && props.some(([px, pz, r]) => Math.hypot(x * radius - px, z * radius - pz) < r)) {
      radius -= .06;
    }
    this.started = now;
    this.from.copy(start);
    this.to.set(x * radius, felt + half, z * radius);
    this.axis.set(-z, .47, x).normalize();
    this.landing.setFromUnitVectors(faces[value - 1], up)
      .premultiply(new THREE.Quaternion().setFromAxisAngle(up, .16 - seatAngle));
    this.root.visible = true;
    this.update(now);
  }

  update(now: number): void {
    if (!this.root.visible) return;
    const ms = Math.max(0, now - this.started);
    if (ms >= 3100) {
      this.root.visible = false;
      return;
    }
    const flight = Math.min(1, ms / 560);
    const bounce = THREE.MathUtils.clamp((ms - 560) / 220, 0, 1);
    const settle = THREE.MathUtils.clamp((ms - 780) / 110, 0, 1);
    const lift = 4 * (flight * (1 - flight) * .96 + bounce * (1 - bounce) * .18 + settle * (1 - settle) * .036);
    const spin = (1 - flight) * Math.PI * 4 + (1 - bounce) * 2.2 - (1 - settle) * .32;
    const q = this.body.quaternion.setFromAxisAngle(this.axis, spin).multiply(this.landing);
    const scale = 1 - THREE.MathUtils.smoothstep(ms, 2910, 3100);
    this.body.scale.setScalar(scale);

    // Project the rounded cube onto the vertical axis so its corners clear the felt.
    const span = Math.abs(2 * (q.x * q.y + q.z * q.w)) + Math.abs(1 - 2 * (q.x * q.x + q.z * q.z))
      + Math.abs(2 * (q.y * q.z - q.x * q.w));
    const support = bevel + (half - bevel) * span;
    const p = this.root.position.lerpVectors(this.from, this.to, flight);
    p.y += lift + flight * (support * scale - half);
    this.shadow.position.y = felt + .004 - p.y;
    this.shadow.visible = p.x * p.x + p.z * p.z < 2.35 ** 2;
    this.shadow.material.opacity = .29 / (1 + 7 * lift);
    this.shadow.scale.setScalar(scale * (1 + .42 * lift));
  }
}
