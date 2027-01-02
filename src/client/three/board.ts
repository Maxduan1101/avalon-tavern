import * as T from "three";
import { TABLE } from "../../shared/floorPlan";
import { getTeamSize, type PublicRoomState } from "../../shared/game";
import { getTargetPlayerCount } from "../viewHelpers";
import { hasVoteLamps } from "./lamps";

const TAU = Math.PI * 2;
const tile = 128, columns = 8, rows = 5;
const face = { pending: 0, current: 5, success: 10, fail: 15, seat: 20, leader: 30, selected: 31, shadow: 32, glow: 33 };
type Paint = CanvasRenderingContext2D;

function dot(ctx: Paint, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}

function enamel(ctx: Paint, light: string, dark: string, rim = "#e6c58b") {
  const color = ctx.createRadialGradient(-8, -18, 0, 0, 0, 57);
  color.addColorStop(0, light);
  color.addColorStop(1, dark);
  ctx.fillStyle = color;
  dot(ctx, 0, 0, 56);
  ctx.strokeStyle = rim;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.arc(0, 0, 49, 0, TAU);
  ctx.stroke();
  ctx.fillStyle = rim;
}

function numeral(ctx: Paint, value: number, baseline: number) {
  ctx.font = `bold ${value === 10 ? 66 : 70}px Georgia, serif`;
  ctx.textAlign = "center";
  ctx.shadowColor = "#110c13";
  ctx.shadowOffsetY = 3;
  ctx.fillText(String(value), 0, baseline);
  ctx.shadowOffsetY = 0;
}

/** A milled aureole and two engraved sprigs echo the embroidery on the felt. */
function engraving(ctx: Paint, trim: string) {
  const brass = ctx.createLinearGradient(-52, -13, 42, 26);
  for (const [i, color] of ["#a56d35", "#f6d793", "#ac7843", "#fff1bc", "#c08d4f", "#86532e", "#ffe1a8"].entries()) {
    brass.addColorStop(i / 6, color);
  }
  ctx.strokeStyle = brass;
  ctx.lineWidth = 6;
  ctx.beginPath(); ctx.arc(0, 0, 54, 0, TAU); ctx.stroke();
  ctx.save();
  for (let i = 0; i < 48; i++) {
    ctx.rotate(TAU / 48);
    ctx.fillStyle = "#401d0bb3";
    dot(ctx, 0, -54, 1.9);
    ctx.fillStyle = "#fff0b7";
    dot(ctx, 0, -53.5, .97);
  }
  ctx.restore();
  for (const side of [-1, 1]) {
    ctx.save(); ctx.scale(side, 1);
    ctx.strokeStyle = trim;
    ctx.fillStyle = brass;
    ctx.lineWidth = .94;
    ctx.beginPath(); ctx.arc(0, 0, 39, -1.32, .60); ctx.stroke();
    for (let j = 0; j < 5; j++) {
      ctx.rotate(-.235);
      ctx.beginPath(); ctx.ellipse(36, 11, 1.5, 5.3, -.60, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(42, 9, 1.5, 5.3, .43, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }
  ctx.fillStyle = brass;
  ctx.fill(new Path2D("M0 -48 L3 -43 L9 -41 L3 -39 L0 -35 L-3 -39 L-9 -41 L-3 -43Z"));
}

/** All five rounds, team sizes and seat numbers share one small atlas.
 * The brass mounting stays lit by the room even as its enamel insert changes. */
function makeEnamels(sizes: number[]) {
  const canvas = document.createElement("canvas");
  canvas.width = columns * tile;
  canvas.height = rows * tile;
  const ctx = canvas.getContext("2d")!;
  function draw(index: number, paint: () => void) {
    ctx.save();
    ctx.translate(((index % columns) + .5) * tile, (Math.floor(index / columns) + .5) * tile);
    paint();
    ctx.restore();
  }
  const states = [
    [face.pending, "#214447", "#10212a", "#d0ba8c"],
    [face.current, "#dc8025", "#733618", "#ffed9b"],
    [face.success, "#208eb8", "#0a3968", "#b6eeff"],
    [face.fail, "#ca4045", "#6a1829", "#ffb2a0"],
  ] as const;
  for (const [start, light, dark, trim] of states) sizes.forEach((size, i) => draw(start + i, () => {
    enamel(ctx, light, dark, trim);
    // Fine chased lines under the gold, worn to a softer sheen at the centre.
    ctx.strokeStyle = "#fee8ba0d";
    ctx.lineWidth = .9;
    for (let r = 6; r < 49; r += 2.8) {
      ctx.beginPath(); ctx.arc(0, 0, r, r, r + Math.PI * 1.47); ctx.stroke();
    }
    engraving(ctx, trim);
    // Gold pips along the bottom are the number of seats on this expedition.
    ctx.fillStyle = trim;
    const spacing = Math.min(.335, 1.80 / Math.max(1, size - 1));
    for (let j = 0; j < size; j++) {
      const a = spacing * (j - (size - 1) / 2);
      dot(ctx, Math.sin(a) * 40, Math.cos(a) * 40, size > 7 ? 3.2 : 4.67);
    }
    ctx.fillStyle = start === face.pending ? "#e1d4b2" : "#fff7dc";
    numeral(ctx, i + 1, 17);
    const gloss = ctx.createLinearGradient(0, -52, 0, 0);
    gloss.addColorStop(0, "#eeffff32");
    gloss.addColorStop(1, "#eeffff00");
    ctx.fillStyle = gloss;
    ctx.beginPath(); ctx.arc(0,0,48,Math.PI*1.04,Math.PI*1.89);
    ctx.bezierCurveTo(12,-28,-20,-25,-47,-5); ctx.fill();
  }));
  for (let i = 0; i < 10; i++) draw(face.seat + i, () => {
    ctx.strokeStyle = "#b5995d";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, 55, 0, TAU); ctx.stroke();
    ctx.fillStyle = "#dab77b";
    numeral(ctx, i + 1, 26);
  });
  draw(face.leader, () => {
    enamel(ctx, "#843034", "#350f23", "#ffe6a0");
    ctx.fill(new Path2D("M-37 -20 L-16 -4 L0 -29 L16 -4 L37 -20 L26 16 H-26Z M-26 20 H26 V26 H-26Z"));
    for (const x of [-36, 0, 36]) dot(ctx, x, x ? -22 : -31, 4);
  });
  draw(face.selected, () => {
    enamel(ctx, "#c88a2b", "#824121", "#ffeb96");
    ctx.fill(new Path2D("M-23 -29 H-16 V29 H-23Z M-15 -27 C3 -35 13 -11 33 -21 L33 8 C16 19 0 -6 -15 3Z"));
  });
  for (const glow of [false, true]) draw(glow ? face.glow : face.shadow, () => {
    const color = ctx.createRadialGradient(0, 0, 0, 0, 0, 61);
    color.addColorStop(0, glow ? "#ffbb58" : "#030411dd");
    color.addColorStop(.56, glow ? "#ffb8419a" : "#030411a8");
    color.addColorStop(1, glow ? "#ff9e3500" : "#03041100");
    ctx.fillStyle = color;
    ctx.fillRect(-62, -62, 124, 124);
  });
  const map = new T.CanvasTexture(canvas);
  map.anisotropy = 4;
  map.colorSpace = T.SRGBColorSpace;
  return map;
}

// A turned, bevelled brass case. The top is cut on the bias so its symbols
// can be read from the chair as well as from the overhead camera.
const slope = .235, top = .325;
function mounting() {
  const rim = new T.LatheGeometry([[.98, 0], [1, .092], [.985, .22], [.945, .30], [.945, .66], [.98, .74], [1, .88], [.91, 1], [0, 1]]
    .map(([r, h]) => new T.Vector2(r, h)), 48);
  const position = rim.getAttribute("position");
  const colors = [];
  for (let i = 0; i < position.count; i++) {
    const t = position.getY(i);
    position.setY(i, t * (top - position.getZ(i) * slope));
    const edge = t > .85 || t < .21;
    const gold = edge ? .74 : t > .24 && t < .71 ? .105 : .29;
    colors.push(gold, gold * .56, gold * .21);
  }
  rim.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  rim.computeVertexNormals();
  const normal = rim.getAttribute("normal");
  for (let j = 0; j < rim.parameters.points.length; j++) {
    const last = normal.count - rim.parameters.points.length + j;
    const n = new T.Vector3().fromBufferAttribute(normal, j)
      .add(new T.Vector3().fromBufferAttribute(normal, last)).normalize();
    normal.setXYZ(j, n.x, n.y, n.z);
    normal.setXYZ(last, n.x, n.y, n.z);
  }
  return rim;
}

interface Piece { x: number; z: number; radius: number; design: number }
/** The mission track and seat numbers stay legible alongside the lamps. */
export function boardLayout(state: PublicRoomState, me: string, selected: boolean[], draftQuest?: number) {
  const count = state.phase === "lobby" ? getTargetPlayerCount(state) : state.players.length;
  const seat = Math.max(0, state.players.findIndex(player => player.id === me));
  const current = state.phase === "team" && state.leaderId === me ? draftQuest ?? state.questIndex : state.questIndex;
  const pieces: Piece[] = [];
  const sizes = [];
  for (let i = 0; i < 5; i++) {
    const result = state.history.find(entry => entry.type === "mission" && entry.quest === i + 1)?.result;
    const design = result ? face[result] : i === current && state.phase !== "lobby" ? face.current : face.pending;
    const k = i - 2;
    pieces.push({ x: k*.57, z: 1.09 - .071 * k * k, radius: .237, design: design + i });
    sizes.push(state.tableRules?.sizes[i] ?? getTeamSize(getTargetPlayerCount(state), i));
  }
  const lamps = hasVoteLamps(state);
  for (let i = 0; i < count; i++) {
    const id = state.players[i]?.id;
    const angle = (i - seat) * TAU / count;
    const at = (offset: number, design: number) => {
      const s = Math.sin(angle), c = Math.cos(angle);
      pieces.push({ x: -2.08*s + offset*c, z: 2.08*c + offset*s, design, radius: .154 });
    };
    at(lamps ? .43 : 0, face.seat + i);
    if (id && id === state.leaderId) at(-.43, face.leader);
    if (!lamps && selected[i] && state.phase !== "assassin") at(.43, face.selected);
  }
  return { pieces, sizes, yaw: Math.PI - seat * TAU / count };
}

// Room for five round seals, 10 seat numbers, 10 flags and one crown.
const capacity = 5 + 10 + 1;
const quads = 2 * capacity + 10;
export class TableBoard {
  readonly root = new T.Group();
  private readonly rims = new T.InstancedMesh(mounting(), new T.MeshStandardMaterial({
    vertexColors: true, roughness: .34, metalness: .52,
  }), capacity);
  private readonly positions = new T.BufferAttribute(new Float32Array(quads * 4 * 3), 3);
  private readonly uvs = new T.BufferAttribute(new Float32Array(quads * 4 * 2), 2);
  private readonly inlays = new T.Mesh(new T.BufferGeometry(), new T.MeshBasicMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
  }));
  private seals: Piece[] = [];
  private sizes = "";
  private n = 0;

  constructor(private readonly createAtlas: (sizes: number[]) => T.Texture = makeEnamels) {
    this.root.visible = false;
    this.root.position.y = TABLE.top;
    this.root.add(this.rims, this.inlays);
    this.inlays.frustumCulled = this.rims.frustumCulled = false;
    this.rims.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.inlays.geometry.setAttribute("position", this.positions.setUsage(T.DynamicDrawUsage));
    this.inlays.geometry.setAttribute("uv", this.uvs.setUsage(T.DynamicDrawUsage));
    this.inlays.geometry.setIndex(Array.from({ length: quads }, (_, i) =>
      [0, 1, 2, 2, 1, 3].map(corner => i * 4 + corner)).flat());
  }

  private quad(design: number, x: number, y: number, z: number, w: number, d: number, tilt = 0) {
    for (let i = 0; i < 4; i++) {
      const u = i % 2, v = i >> 1;
      const dz = (1 - v * 2) * d;
      const dx = (u * 2 - 1) * w;
      this.positions.setXYZ(this.n, x + dx, y - tilt * dz, z + dz);
      this.uvs.setXY(this.n++, (design % columns + u) / columns, 1 - (Math.floor(design / columns) + 1 - v) / rows);
    }
  }

  sync(state: PublicRoomState | undefined, me: string, selected: boolean[], draftQuest?: number) {
    this.root.visible = !!state && !state.recovery;
    if (!state || !this.root.visible) return;
    const { pieces, sizes, yaw } = boardLayout(state, me, selected, draftQuest);
    this.root.rotation.y = yaw;
    this.seals = pieces.slice(0, 5);
    const key = sizes.join(",");
    if (this.sizes !== key) {
      this.sizes = key;
      this.inlays.material.map?.dispose();
      this.inlays.material.map = this.createAtlas(sizes);
      this.inlays.material.needsUpdate = true;
    }
    this.n = this.rims.count = 0;
    const matrix = new T.Matrix4();
    for (const { x, z, radius: r, design } of pieces) {
      if (design >= face.seat && design < face.leader) {
        this.quad(design, x, .005, z, r, r * 1.31);
        continue;
      }
      this.rims.setMatrixAt(this.rims.count++, matrix.makeScale(r, r, r).setPosition(x, .002, z));
      const active = design >= face.current && design < face.success;
      this.quad(active ? face.glow : face.shadow, x, .005, z, r * 1.55, r * 1.55);
      this.quad(design, x, .005 + r * top, z, r, r, slope);
    }
    this.rims.instanceMatrix.needsUpdate = true;
    this.rims.boundingSphere = null;
    this.inlays.geometry.setDrawRange(0, this.n / 4 * 6);
    this.positions.needsUpdate = this.uvs.needsUpdate = true;
  }

  questAt(raycaster: T.Raycaster) {
    if (!this.root.visible) return;
    // Intersect just the five sloping enamel faces. Raycasting the bevelled
    // mesh can miss a press exactly at the seam of a lathed disc.
    this.root.updateWorldMatrix(true, false);
    const local = raycaster.ray.clone().applyMatrix4(this.root.matrixWorld.clone().invert());
    const { origin, direction } = local;
    const dy = direction.y + slope * direction.z;
    if (dy >= 0) return;
    for (const [i, { x, z, radius }] of this.seals.entries()) {
      const distance = (.005 + radius * top - origin.y + slope * (z - origin.z)) / dy;
      if (distance < raycaster.near || distance > raycaster.far) continue;
      const dx = origin.x + direction.x * distance - x;
      const dz = origin.z + direction.z * distance - z;
      // A slim margin around the engraved rim keeps small touch targets easy to hit.
      if (dx * dx + dz * dz < (radius + .034) ** 2) return i;
    }
  }
}
