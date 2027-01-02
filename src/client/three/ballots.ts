import * as T from "three";
import { seatSpot, TABLE } from "../../shared/floorPlan";
import type { PrivatePlayerState, PublicRoomState } from "../../shared/game";
import type { Dealer, DealRound } from "./dealer";
import { bendCard, CARD_RADIUS, cardBack, COLS, LENGTH, ROWS, WIDTH } from "./identityCard";

const labels = { "mission-success": "成功", "mission-fail": "失败", locked: "失败" };
type Face = keyof typeof labels;
type Print = Face | "back";
const pi = Math.PI;

/** Gilt engraving on dyed paper. Two distinctive silhouettes also distinguish
 * success and failure for players who can't rely on the colour of the seal. */
export function missionPrint(which: Print, whole = true) {
  if (which === "back") return cardBack();
  const locked = which === "locked";
  const yes = which === "mission-success";
  const canvas = document.createElement("canvas");
  canvas.width = 384; canvas.height = 562;
  const c = canvas.getContext("2d")!;
  const wash = c.createRadialGradient(164, 160, 12, 192, 255, 340);
  wash.addColorStop(0, locked ? "#675f5f" : yes ? "#33878b" : "#b13f48");
  wash.addColorStop(1, locked ? "#292530" : yes ? "#0d2946" : "#420f27");
  const foil = c.createLinearGradient(16, 0, 365, 508);
  const tones = locked ? ["#c1b9ab","#918b87","#d7cfc1"] : ["#ac733f","#ffe4a0","#e4ac5e","#fff3c1","#ca894d"];
  tones.forEach((t, i) => foil.addColorStop(i / (tones.length - 1), t));
  c.fillStyle = wash;
  c.beginPath(); c.roundRect(0, 0, 384, 562, 19); c.fill();
  c.strokeStyle = foil;
  for (const [d, w] of [[4, 7], [14, 3], [23, 1.5]]) {
    c.lineWidth = w;
    c.beginPath(); c.roundRect(d, d, 384-2*d, 562-2*d, 19); c.stroke();
  }
  // Only the first third can be read over the bent edge of a private card.
  // Keep its legend beside the seal, then enlarge both for the public spread.
  c.save();
  c.translate(whole ? 192 : 98, whole ? 203 : 98);
  if (!whole) c.scale(.46,.46);
  const gilding = c.createLinearGradient(-109, -103, 93, 115);
  tones.forEach((t, i) => gilding.addColorStop(i / (tones.length - 1), t));
  c.fillStyle = c.strokeStyle = gilding;
  const shape = (path:string) => c.fill(new Path2D(path));
  if (whole) for (const x of [-1,1]) for (const y of [-1,1]) {
    c.save(); c.translate(0,78); c.scale(x,y);
    shape("M 154 240 l -8 -13 8 -14 8 14 Z M 129 246 Q 65 221 28 238 Q 67 202 129 246");
    c.restore();
  }
  for (let i=0; i<48; i++) {
    c.rotate(pi/24);
    shape(i%3 ? "M -1 113 L 0 138 L 2 113 Z" : "M -4 115 L 0 151 L 4 115 Z");
  }
  for (const r of [102,109,139]) {
    c.lineWidth = r === 109 ? 4 : 1.5;
    c.beginPath(); c.arc(0,0,r,0,pi*2); c.stroke();
  }
  c.shadowColor = "#281322a1"; c.shadowOffsetY = 4; c.shadowBlur = 3;
  if (which === "mission-success") {
    shape("M -69 -52 H 69 Q 60 4 9 16 Q 4 57 44 57 V 65 H -44 V 57 Q -4 57 -9 16 Q -60 4 -69 -52 M -72 -67 H 72 V -58 H -72 Z");
    c.fillStyle = "#194259";
    shape("M 0 -48 Q 3 -22 25 -20 Q 2 -18 0 4 Q -2 -18 -25 -20 Q -3 -22 0 -48");
  } else if (locked) {
    c.lineWidth = 15; c.beginPath(); c.arc(0,-28,33,pi,pi*2); c.lineTo(33,-7); c.moveTo(-33,-28); c.lineTo(-33,-7); c.stroke();
    c.beginPath(); c.roundRect(-54,-15,108,75,12); c.fill();
    c.fillStyle = "#3c3537";
    c.beginPath(); c.arc(0,14,12,0,pi*2); c.fill(); c.fillRect(-5,15,10,26);
  } else {
    // Shattered blade and swept guard.
    shape("M 27 -86 L 36 -26 L 19 -33 L 11 -16 L -5 -30 Z M -18 -15 L 0 -1 L 10 -19 L 18 -12 V 20 H -18 Z M -65 9 Q 0 40 65 9 L 60 34 L 8 39 L 10 72 L 0 84 L -10 72 L -8 39 L -60 34 Z");
  }
  c.restore();
  c.fillStyle = locked ? "#d5cabb" : "#fff0ce";
  c.shadowColor = "#281322a1"; c.shadowOffsetY = 3; c.shadowBlur = 3;
  c.font = 'bold ' + (whole ? 94 : 79) + 'px "Songti SC", "Noto Serif SC", serif';
  c.textAlign = "center"; c.textBaseline = "middle";
  c.fillText(labels[which],whole ? 192 : 252,whole ? 423 : 96);
  if (!whole) {
    c.fillStyle = foil;
    c.fillRect(178,41,154,2); c.fillRect(178,149,154,2);
    shape("M 171 42 l -6 5 -6 -5 6 -5 Z M 338 42 l 6 -5 6 5 -6 5 Z M 171 150 l -6 5 -6 -5 6 -5 Z M 338 150 l 6 -5 6 5 -6 5 Z");
    c.shadowColor = "transparent";
    const crease = c.createLinearGradient(0,150,0,265);
    crease.addColorStop(0,"#1a122200"); crease.addColorStop(1,"#1a1222dc");
    c.fillStyle = crease;
    c.fillRect(24,150,336,115);
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

type Paper = T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>;
type Slip = { root: T.Group; rear: Paper; rest: T.Vector3 };

/** Soft, narrow contact on the felt underneath an upturned edge. */
function shade() {
  const rgba = new Uint8Array(64*64*4);
  for (let y=0; y<64; y++) for (let x=0; x<64; x++) {
    const side = T.MathUtils.smoothstep(Math.min(x,63-x),0,6);
    const end = T.MathUtils.smoothstep(y,0,18)*T.MathUtils.smoothstep(63-y,0,4);
    rgba[4*(y*64+x)+3] = Math.round(120*side*end);
  }
  const map = new T.DataTexture(rgba,64,64);
  map.magFilter = map.minFilter = T.LinearFilter;
  map.needsUpdate = true;
  return new T.MeshBasicMaterial({map,transparent:true,depthWrite:false});
}

export class Ballots {
  readonly root = new T.Group();
  private readonly flat = new T.PlaneGeometry(WIDTH,LENGTH).rotateX(pi/2);
  private readonly materials = new Map<Print,T.MeshBasicMaterial>();
  private readonly cards: Slip[] = [];
  // Only the viewer's two cards need subdivided meshes and private faces.
  private readonly folds: { face: Paper; shadow: Paper; curl: number }[] = [];
  private readonly shade = shade();
  private readonly patch = new T.PlaneGeometry(WIDTH+.082,LENGTH+.09).rotateX(-pi/2);
  private state?: PublicRoomState;
  private viewer = "";
  private mine = -1;
  private faces?: [Face, Face];
  private start?: number;
  private readonly sealedAt: number[] = [];
  private allowed = false;
  private actionable = false;
  /** Keep the owner's close view through the last fraction of a hand-in. */
  sealing = false;
  private readonly reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  constructor(private readonly artwork: (which: Print) => T.Texture = key => missionPrint(key,false)) {
    this.root.visible = false;
  }

  private material(which: Print) {
    let mat = this.materials.get(which);
    if (!mat) {
      mat = new T.MeshBasicMaterial({ map: this.artwork(which), alphaTest: .4, toneMapped: false,
        side: which === "back" ? T.BackSide : T.FrontSide });
      this.materials.set(which, mat);
    }
    return mat;
  }

  sync(state: PublicRoomState | undefined, priv: PrivatePlayerState | null | undefined, me: string, reversed = false) {
    const mine = state?.players.findIndex(p => p.id === me) ?? -1;
    const mission = state?.phase === "mission";
    const active = state && !state.recovery && (mission || state.phase === "missionResult");
    if (!active || this.viewer !== me || this.mine !== mine || (mission && this.state?.phaseId !== state.phaseId)) {
      this.faces = undefined;
      this.start = undefined;
      this.sealedAt.length = 0;
    }
    this.viewer = me;
    this.mine = mine;
    this.state = state;
    this.allowed = !!(active && mission && mine >= 0 && priv?.playerId === me && priv.canMission &&
      state.proposal.includes(me) && !state.missionSubmitted.includes(me));
    const previous = this.faces;
    if (this.allowed) {
      const fail = priv?.canFailMission ? "mission-fail" : "locked";
      this.faces = reversed ? [fail, "mission-success"] : ["mission-success", fail];
    } else if (priv?.playerId !== me || (mission && !state.missionSubmitted.includes(me))) {
      this.faces = undefined;
    }
    // Ignore a stale pick immediately, but leave a stable hand tappable during
    // unrelated room updates (a bot submits, somebody moves a glass, etc.).
    this.actionable &&= this.allowed && previous?.[0] === this.faces?.[0] && previous?.[1] === this.faces?.[1];
    if (!active || !this.faces) this.root.visible = false;
    if (!active) return;
    while (this.cards.length < state.players.length*2) {
      const root = new T.Group(), rear = new T.Mesh(this.flat,this.material("back"));
      root.add(rear);
      this.root.add(root);
      this.cards.push({ root, rear, rest: new T.Vector3() });
    }
  }

  private fold(slip: Slip, copy: number, ink: Face, amount: number) {
    const mat = this.material(ink);
    const fold = this.folds[copy] ??= {
      face: new T.Mesh(new T.PlaneGeometry(WIDTH,LENGTH,COLS,ROWS),mat),
      shadow: new T.Mesh(this.patch,this.shade), curl:-1,
    };
    const {face,shadow} = fold;
    if (face.parent !== slip.root) slip.root.add(face,shadow);
    face.visible = shadow.visible = true;
    face.material = mat;
    slip.rear.geometry = face.geometry;
    if (fold.curl !== amount) {
      bendCard(face.geometry,amount);
      shadow.position.set(0,-.008,-amount*.13);
      shadow.scale.z=1-amount*.31;
      fold.curl = amount;
    }
  }

  tick(now: number, dealer: Dealer, round: DealRound | undefined, dealing: boolean) {
    this.root.visible = this.actionable = this.sealing = false;
    const state = this.state;
    const collect = !!round?.collect && dealing;
    if (!state || state.recovery || (state.phase !== "mission" && !(collect && state.phase === "missionResult"))) return;
    const n = state.players.length;
    this.root.visible = true;
    if (dealing && !collect) this.start = undefined;
    if (!dealing && this.allowed) this.start ??= now;
    for (const slip of this.cards) slip.root.visible = false;
    for (const fold of this.folds) if (fold) fold.face.visible = fold.shadow.visible = false;
    for (let i=0; i<n; i++) {
      const id = state.players[i].id;
      if (round ? !round.seats.includes(i) : !state.proposal.includes(id)) continue;
      const {x,z,angle} = seatSpot(i,n,CARD_RADIUS);
      // All players see the same symmetric gesture. Never feed the player's
      // answer or the order of the faces into the collection animation.
      const sealed = collect || (!dealing && state.missionSubmitted.includes(id));
      if (!sealed) this.sealedAt[i] = Infinity;
      else if (this.sealedAt[i] === Infinity) this.sealedAt[i] = now;
      // Reconnecting to an already submitted hand skips the gesture.
      const age = this.reduced && sealed ? Infinity : now - (this.sealedAt[i] ?? -Infinity);
      const merge = T.MathUtils.smoothstep(age,156,490);
      if (i === this.mine && this.faces && sealed && merge < 1) this.sealing = true;
      const lift = .029*Math.sin(pi*merge);
      for (let copy=0; copy<(merge === 1 ? 1 : 2); copy++) {
        const slip = this.cards[i*2+copy];
        const {root, rear, rest} = slip;
        const dx = (copy ? .305 : -.305)*(1-merge);
        rest.set(x - dx*Math.cos(angle), TABLE.top+.015 + (copy ? 0 : lift), z - dx*Math.sin(angle));
        root.position.copy(rest); root.rotation.set(0,pi-angle,0); root.visible = true;
        rear.geometry = this.flat;
        if (dealing && round && (!collect || merge === 1) && dealer.dealCard(i,root,rest,copy)) continue;
        if (i !== this.mine || !this.faces || this.start === undefined || (dealing && !collect)) continue;
        const open = this.reduced ? 1 : T.MathUtils.smoothstep(Math.min(now,this.sealedAt[i])-this.start-copy*42,0,398);
        const amount = open*(1-T.MathUtils.smoothstep(age,0,210));
        if (amount > 0) this.fold(slip,copy,this.faces[copy],amount);
        if (this.allowed && !sealed && copy === 1 && amount > .87) this.actionable = true;
      }
    }
  }

  pick(ray: T.Raycaster): string | undefined {
    if (!this.root.visible || !this.actionable || !this.faces) return;
    this.root.updateWorldMatrix(true,true);
    for (let copy=0;copy<2;copy++) {
      const face = this.faces[copy], card = this.cards[this.mine*2+copy];
      if (face !== "locked" && card.root.visible && ray.intersectObjects([this.folds[copy].face,card.rear],false).length) return face;
    }
  }

  dispose() {
    this.root.removeFromParent();
    this.root.clear();
    this.cards.length = 0;
    this.flat.dispose();
    this.shade.map?.dispose();
    this.shade.dispose();
    this.patch.dispose();
    for (const fold of this.folds) if (fold) fold.face.geometry.dispose();
    this.folds.length = 0;
    for (const mat of this.materials.values()) { mat.map?.dispose(); mat.dispose(); }
    this.materials.clear();
  }
}
