import * as T from "three";
import type { PlayerPublic } from "../../shared/game";
import type { Avatar } from "../../shared/tavern";
import { batch } from "./batch";
import { joint, oval, part } from "./snowHeads";

/** The middle of each hat, between ears, in head-local coordinates. */
const perch: Record<Avatar, number> = {
  pig:.58, fox:.78, dog:.73, goat:.78, rabbit:.91, shark:.77,
  moss: .787, kid: .95, phone: .78, bun: 1.019, ice: .64, penguin: .94, snowcat: .54, rose: .68, blush: .732,
};
const maxTiers = 3;
const ink = 0x411f2b;
const bead = new T.SphereGeometry(1, 7, 5);

function pig(win: boolean) {
  const g = new T.Group();
  const body = win ? 0xffc043 : 0xfa9ba8, shadow = win ? 0xd97720 : 0xde667d;
  const snout = win ? 0xffe191 : 0xffced0;
  oval(g, body, 0, 0, 0, .229, .164, .161);
  oval(g, snout, 0, -.03, .145, .085, .056, .04);
  for (const side of [-1, 1]) {
    const ear = joint(g, .143 * side, .105, 0);
    ear.rotation.z = side * (win ? -.59 : -1.24);
    oval(ear, body, 0, .015, 0, .061, .092, .045);
    oval(ear, shadow, 0, .028, .028, .04, .062, .019);
    oval(g, shadow, .139 * side, -.133, .026, .05, .044, .06);
    oval(g, ink, .029 * side, -.03, .183, .011, .018, .005);
    oval(g, win ? 0xff8262 : 0xf06286, .135 * side, -.024, .126, .032, .016, .009);
    if (win) {
      oval(g, ink, .098 * side, .024, .145, .021, .026, .009);
      oval(g, 0xffffee, .098 * side - .005, .033, .153, .007, .008, .004);
    } else {
      for (const dir of [-1,1]) oval(g, ink, .098 * side, .023, .146, .009, .034, .007, dir * .78);
    }
  }
  if (win) {
    // A little brass crown with a red enamel cabochon.
    oval(g, 0xffea8d, 0, .153, .035, .084, .022, .057);
    for (const s of [-1, 0, 1]) {
      const tip = part(g, 0xffdf77, new T.ConeGeometry(.033, .059, 7), s * .055, .188, .027);
      tip.rotation.z = -s * .27;
      oval(g, 0xfff7bb, s * .063, .214, .027, .012, .012, .012);
    }
    oval(g, 0xce3525, 0, .168, .089, .014, .017, .007);
  } else {
    // Misty bubble on the sleepy snout.
    oval(g, 0xa1d5e9, .055, -.069, .195, .039, .039, .039);
    oval(g, 0xfffafa, .046, -.054, .228, .01, .01, .007);
  }
  // Keep the cheeks round, but avoid hundreds of triangles per eye or nostril.
  g.traverse(part => {
    if (part instanceof T.Mesh && part.geometry instanceof T.SphereGeometry &&
        Math.max(part.scale.x, part.scale.y, part.scale.z) < .067) part.geometry = bead;
  });
  const mesh = batch(g, false).children[0] as T.Mesh;
  const herd = new T.InstancedMesh(mesh.geometry, mesh.material, 10 * maxTiers);
  herd.instanceMatrix.setUsage(T.DynamicDrawUsage);
  // The stack moves with the player, so a cached aggregate sphere would be stale.
  herd.frustumCulled = false;
  herd.count = 0;
  return herd;
}

type Guest = { avatar: Avatar; actor: { root: T.Group } };

/** All the seats combined cost at most two draws. Exact tallies stay in the ledger. */
export class PiggyBank {
  readonly root = new T.Group();
  private readonly gold = pig(true);
  private readonly pink = pig(false);
  private readonly anchor = new T.Vector3();
  private readonly projected = new T.Vector3();
  private readonly pose = new T.Object3D();

  constructor() {
    this.root.add(this.gold, this.pink);
  }

  update(players: readonly PlayerPublic[], guests: ReadonlyMap<string, Guest>, camera: T.Camera, now: number, ceiling = 1) {
    this.gold.count = this.pink.count = 0;
    const eye = camera.position;
    for (const { id, record, position } of players) {
      const guest = guests.get(id);
      if (!record || !guest?.actor.root.visible) continue;
      const head = guest.actor.root.getObjectByName(guest.avatar)!;
      const base = head.localToWorld(this.anchor.set(0, perch[guest.avatar], 0));
      // Close neighbours can be directly below the toolbar. Fit the whole stack
      // between their hat and the controls, without moving the bottom pair.
      const screen = this.projected.copy(base).project(camera);
      if (Math.abs(screen.z) > 1 || Math.abs(screen.x) > 1.26 || screen.y >= ceiling) continue;
      const bottom = screen.y;
      const height = Math.max(.404 * Math.min(record.wins, maxTiers), .344 * Math.min(record.losses, maxTiers));
      const top = screen.set(base.x, base.y + height, base.z).project(camera).y;
      const scale = Math.min(1, (ceiling - bottom) / Math.max(.001, top - bottom));
      const dx = eye.x - base.x, dz = eye.z - base.z;
      const yaw = Math.atan2(dx, dz);
      const tilt = Math.atan2(base.y - eye.y, Math.hypot(dx, dz));
      const pair = record.wins && record.losses;
      for (const herd of [this.gold, this.pink]) {
        const win = herd === this.gold;
        const n = Math.min(maxTiers, win ? record.wins : record.losses);
        const spacing = win ? .372 : .303;
        for (let i = 0; i < n; i++) {
          const sway = Math.sin(position * 1.4 + now * .0027 - i * .6);
          const x = ((pair ? (win ? -.243 : .243) : 0) + sway * .016 * (i + 1)) * scale;
          const y = (.165 + i * spacing) * scale;
          const pose = this.pose;
          pose.scale.setScalar(scale);
          pose.position.set(base.x + Math.cos(yaw) * x, base.y + y, base.z - Math.sin(yaw) * x);
          pose.rotation.set(tilt * .62, yaw, sway * .067 + (win ? 0 : -.2), "YXZ");
          pose.updateMatrix();
          herd.setMatrixAt(herd.count++, pose.matrix);
        }
      }
    }
    for (const herd of [this.gold, this.pink]) {
      herd.visible = herd.count > 0;
      if (herd.visible) herd.instanceMatrix.needsUpdate = true;
    }
  }
}
