import * as T from "three";
import type { PublicRoomState } from "../../shared/game";

const { clamp, lerp } = T.MathUtils;
export const FIRE_MS = 670;
export const SHOT_MS = 4100;

/** The server has already resolved the shot. A wrong early draw backfires.
 * At the regular finale, choosing a non-Merlin still hits that seat. */
export function shotCast(state: Pick<PublicRoomState, "gun" | "winnerDetails" | "revealedRoles">) {
  const d = state.winnerDetails;
  if (!d?.targetPlayerId || !["assassinHit", "assassinMiss", "missionFailure", "vetoLoss"].includes(d.kind)) return;
  const shooter = d.shooterId ?? state.gun?.holder ?? state.revealedRoles.find(r => r.role === "assassin")?.playerId;
  if (!shooter) return;
  const backfire = d.kind === "assassinMiss" && !!state.gun?.early;
  return { shooter, aim: d.targetPlayerId, victim: backfire ? shooter : d.targetPlayerId,
    backfire, impact: FIRE_MS + (backfire ? 310 : 840) };
}

export type Shot = NonNullable<ReturnType<typeof shotCast>> & {
  start: number; origin?: T.Vector3; struck?: boolean;
};

type Place = { x: number; z: number };

/** Look across the chord from the clear side of the table. The line of fire
 * stays parallel to the screen, even when the viewer is one of the endpoints. */
export function shotCamera(cam: T.PerspectiveCamera, from: Place, to: Place | undefined, close: number,
                           width: number, height: number, orbit = { yaw: 0, pitch: 0 }) {
  const eye = new T.Vector3();
  const start = new T.Vector3(from.x, 1.9, from.z);
  const end = to ? new T.Vector3(to.x, 1.9, to.z) : start;
  const centre = start.clone().lerp(end, .5 + .5 * close);
  const span = end.distanceTo(start);
  if (span > .01) {
    eye.set(end.z - start.z, 0, start.x - end.x).normalize();
    if (eye.dot(centre) > .01) eye.negate();
    const inside = new T.Vector3(-end.x, 0, -end.z).normalize();
    eye.lerp(inside, close * .68).normalize();
  } else {
    // Three-quarter angle leaves the hand clear of the face.
    eye.set(-from.x, 0, -from.z).normalize().applyAxisAngle(T.Object3D.DEFAULT_UP, .66);
    centre.addScaledVector(eye, .47);
  }
  centre.y -= .34 * close;
  eye.applyAxisAngle(T.Object3D.DEFAULT_UP, orbit.yaw);
  const pitch = clamp((span > 0 ? lerp(.66, .39, close) : .31) + orbit.pitch, .12, 1.12);
  eye.multiplyScalar(Math.cos(pitch)).y = Math.sin(pitch);
  const distance = lerp(span > 0 ? Math.max(6.4, span * 1.18) : 5.5, 4.95, close);
  cam.position.copy(centre).addScaledVector(eye, distance);
  // Do not let the settlement grid shift or crop the shot on narrow phones.
  cam.clearViewOffset();
  cam.aspect = width / height;
  const box = Math.max(lerp(span > 0 ? 5.7 : 4.8, 4.45, close),
    lerp(span + (span > 0 ? 3.86 : 4.6), 4.45, close) / cam.aspect);
  cam.fov = T.MathUtils.radToDeg(2 * Math.atan(box / (2 * distance)));
  cam.updateProjectionMatrix();
  cam.lookAt(centre);
  cam.updateMatrixWorld();
}

/** A bright moving head, tapering amber wake and the impact ring. All are
 * reused between games. The origin is frozen at the muzzle before recoil. */
export class ShotTrail {
  readonly root = new T.Group();
  private line = new T.Group();
  private hit = new T.Group();
  private head: T.Mesh;
  private end = new T.Vector3();
  private spark = new T.MeshBasicMaterial({ color: 0xffd479, transparent: true, depthWrite: false,
    blending: T.AdditiveBlending, side: T.DoubleSide, toneMapped: false });

  constructor() {
    this.root.add(this.line, this.hit);
    this.root.visible = false;
    const core = new T.MeshBasicMaterial({ color: 0xfff9d5, toneMapped: false });
    this.head = new T.Mesh(new T.SphereGeometry(.08, 12, 8), core);
    this.line.add(this.head);
    for (const [r, opacity] of [[.032, 1], [.085, .54], [.18, .18]]) {
      const mat = opacity === 1 ? core : new T.MeshBasicMaterial({ color: 0xff961e, opacity,
        transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false });
      const ray = new T.Mesh(new T.ConeGeometry(r, 1, 10), mat);
      ray.rotation.x = -Math.PI / 2;
      ray.position.z = -.5;
      this.line.add(ray);
    }
    this.hit.add(new T.Mesh(new T.RingGeometry(.64,.67,42), this.spark));
    const fleck = new T.PlaneGeometry(.034,.37);
    for (let i = 0; i < 15; i++) {
      const ray = new T.Mesh(fleck, this.spark);
      const a = i * Math.PI * 2 / 15;
      const d = .81 + .21 * Math.sin(4 * i);
      ray.position.set(-Math.sin(a)*d, Math.cos(a)*d, 0);
      ray.rotation.z = a;
      ray.scale.y = .6 + .4 * Math.cos(i*3);
      this.hit.add(ray);
    }
  }

  update(shot: Shot, age: number, victim: Place, cam: T.Camera, reduced: boolean) {
    const start = shot.origin;
    this.root.visible = !!start && age >= FIRE_MS && age < shot.impact + 520;
    if (!start || !this.root.visible) return;
    const end = this.end.set(victim.x, 2.06, victim.z);
    // Finish at the near surface of the character, not inside its head.
    end.lerp(start, Math.min(.45, .56 / Math.max(.01, start.distanceTo(end))));
    const progress = clamp((age - FIRE_MS) / (shot.impact - FIRE_MS), 0, 1);
    const path = Math.max(.001, start.distanceTo(end));
    this.line.visible = progress < 1;
    if (this.line.visible) {
      this.line.position.lerpVectors(start, end, progress);
      this.line.lookAt(end);
      const length = Math.max(.02, Math.min(progress * path, reduced ? .55 : 2.65));
      this.line.scale.z = length;
      this.head.scale.z = 1 / length;
    }
    this.hit.visible = progress === 1;
    if (this.hit.visible) {
      const t = clamp((age - shot.impact) / 520, 0, 1);
      this.hit.position.copy(end);
      this.hit.quaternion.copy(cam.quaternion);
      this.hit.scale.setScalar(reduced ? .75 : .21 + 1.06 * (1 - (1-t)**3));
      this.spark.opacity = 1 - t*t;
    }
  }
}
