import * as T from "three";
import { TABLE } from "../../shared/floorPlan";
import { ROLE_DEFS, type RoleKey, type ServantVariant } from "../../shared/game";
import { isAnimal, type Avatar } from "../../shared/tavern";
import { rolePortraitCell } from "../portraits";

export const WIDTH = .54, LENGTH = .79, ROWS = 48, COLS = 8;
export const CARD_RADIUS = TABLE.radius - .44;
const { smoothstep } = T.MathUtils;
const tau = 2 * Math.PI;

/** Each section keeps its length as the edge rolls up. The far half never leaves the felt. */
export function bendCard(plane: T.PlaneGeometry, curl: number) {
  const p = plane.attributes.position;
  for (let x = 0; x <= COLS; x++) {
    let z = -LENGTH / 2, y = 0;
    for (let row = ROWS; row >= 0; row--) {
      const i = row * (COLS + 1) + x;
      p.setXYZ(i, WIDTH * (x / COLS - .5), y, z);
      const near = 1 - (row - .5) / ROWS;
      // The thumb takes the right corner first, then the stiff edge follows.
      const turn = 2.04 * curl * smoothstep(near, .47 - .028 * x / COLS, .71 - .028 * x / COLS)
        * (1 - .25 * (1 - curl) * (1 - x / COLS));
      z += LENGTH / ROWS * Math.cos(turn);
      y += LENGTH / ROWS * Math.sin(turn);
    }
  }
  p.needsUpdate = true;
  plane.computeVertexNormals();
  plane.computeBoundingSphere();
}

function stationery() {
  const canvas = document.createElement("canvas");
  canvas.width = 512; canvas.height = 750;
  const ink = canvas.getContext("2d")!;
  const rule = (inset: number, width: number, color: string, r = 18) => {
    ink.lineWidth = width; ink.strokeStyle = color;
    ink.beginPath(); ink.roundRect(inset, inset, 512 - 2*inset, 750 - 2*inset, r); ink.stroke();
  };
  function texture() {
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 4;
    return map;
  }
  ink.beginPath(); ink.roundRect(0, 0, 512, 750, 24); ink.clip();
  return { ink, rule, texture };
}

/** Gilt compass over a two-tone damask. One back for the whole table. */
export function cardBack() {
  const { ink, rule, texture } = stationery();
  const wash = ink.createRadialGradient(220, 310, 10, 256, 375, 430);
  wash.addColorStop(0, "#a63843"); wash.addColorStop(1, "#461325");
  ink.fillStyle = wash; ink.fillRect(0, 0, 512, 750);
  ink.strokeStyle = "#faca7625"; ink.lineWidth = 2;
  for (let x = -750; x < 1300; x += 36) {
    ink.beginPath(); ink.moveTo(x - 490, 0); ink.lineTo(x,750); ink.lineTo(x + 490,0); ink.stroke();
  }
  const gold = "#f5cd83";
  rule(4, 9, "#f1dcaf"); rule(19, 4, gold); rule(30, 2, gold);
  ink.translate(256, 375);
  for (let turn = 0; turn < 2; turn++) {
    for (const s of [-1,1]) {
      ink.save(); ink.scale(s,1);
      ink.beginPath(); ink.moveTo(0, -298); ink.bezierCurveTo(64,-380,211,-224,211,-134);
      ink.bezierCurveTo(211,-78,135,-116,175,-165); ink.bezierCurveTo(223,-224,75,-205,0,-298);
      ink.stroke(); ink.restore();
    }
    ink.rotate(Math.PI);
  }
  for (const r of [56,60,139,145,178]) {
    ink.beginPath(); ink.arc(0,0,r,0,tau); ink.stroke();
  }
  for (let i = 0; i < 48; i++) {
    ink.rotate(tau / 48); ink.fillStyle = gold;
    ink.beginPath(); ink.arc(0,158,3.6,0,tau); ink.fill();
    if ((i + 1) % 3) continue;
    const r = [102,127,102,183][Math.floor(i/3)%4];
    ink.beginPath(); ink.moveTo(-19,62); ink.lineTo(0,r); ink.lineTo(19,62); ink.closePath(); ink.stroke();
    ink.beginPath(); ink.moveTo(0,62); ink.lineTo(0,r); ink.lineTo(19,62); ink.fill();
  }
  ink.beginPath(); ink.moveTo(0,-49); ink.lineTo(29,0); ink.lineTo(0,49); ink.lineTo(-29,0); ink.fill();
  return texture();
}

// A table owns one back. Warm both existing sheets on seating, so requests
// are independent of the role dealt and no portrait is sent over the socket.
const decks = new WeakMap<T.Texture, HTMLImageElement[]>();
function portraitSheets(back: T.Texture) {
  let sheets = decks.get(back);
  if (!sheets && typeof Image !== "undefined") {
    sheets = ["portraits", "guests"].map(name => {
      const image = new Image();
      image.decoding = "async";
      image.src = `/assets/avalon-${name}-table-web.webp`;
      return image;
    });
    decks.set(back, sheets);
  }
  return sheets;
}

function inscription(role: RoleKey, cell: number, sheet?: HTMLImageElement) {
  const { ink, rule, texture } = stationery();
  const { side, name, symbol } = ROLE_DEFS[role];
  const accent = side === "good" ? "#124f61" : "#872236";
  const paper = ink.createLinearGradient(0, 0, 0, 320);
  paper.addColorStop(0, "#ebc990"); paper.addColorStop(.35, "#ffefc9");
  paper.addColorStop(.72, "#f9e5bd"); paper.addColorStop(1, "#997456");
  ink.fillStyle = paper; ink.fillRect(0,0,512,750);
  rule(6, 9, "#aa7136"); rule(17, 3, accent); rule(24, 1.5, "#926231");
  ink.textAlign = "center"; ink.textBaseline = "middle";
  const print = (text: string, x: number, y: number, size: number, color: string) => {
    ink.font = 'bold ' + size + 'px "Songti SC","Noto Serif SC",serif';
    ink.fillStyle = color; ink.fillText(text,x,y,232);
  };
  // Only the first 250 texels face the player before the fold.
  for (const s of [-1,1]) {
    ink.save(); ink.translate(352, 63); ink.scale(s,1);
    ink.fillStyle = "#96653c"; ink.fillRect(49,0,41,2);
    ink.translate(98,1); ink.rotate(Math.PI/4); ink.fillRect(-5,-5,10,10);
    ink.restore();
  }
  print("你是", 352, 63, 33, "#66452f");
  if (role === "minion") {
    print("莫德雷德",352,111,43,accent);
    print("的爪牙",352,157,43,accent);
  } else {
    print(name,352,132,name.length > 3 ? 57 : 72,accent);
  }
  ink.fillStyle = accent;
  ink.beginPath(); ink.moveTo(258,192); ink.lineTo(446,192);
  ink.lineTo(433,215); ink.lineTo(446,238); ink.lineTo(258,238); ink.lineTo(271,215); ink.fill();
  print(side === "good" ? "好人" : "坏人",352,214,35,"#fff0c8");

  // The arched miniature covers the signet once the local image decodes.
  ink.beginPath(); ink.roundRect(44,42,174,201,[76,76,17,17]);
  ink.lineWidth=13; ink.strokeStyle="#80512a"; ink.stroke();
  ink.lineWidth=8; ink.strokeStyle="#f5d78d"; ink.stroke();
  ink.lineWidth=3; ink.strokeStyle=accent; ink.stroke();
  ink.clip();
  ink.fillStyle=accent; ink.fillRect(44,42,174,201);
  print(symbol,131,140,110,"#f5d78d");
  const map = texture();
  if (sheet) {
    const paint = () => {
      const columns = cell >= 8 ? 2 : 4;
      const w = sheet.naturalWidth / columns;
      const x = (cell % columns) * w;
      const y = cell >= 4 && cell < 8 ? sheet.naturalHeight / 2 : 0;
      ink.drawImage(sheet,x+w*.127,y+w*.018,w*.746,w*.862,44,42,174,201);
      map.needsUpdate = true;
    };
    if (sheet.complete && sheet.naturalWidth) paint();
    else if (!sheet.complete) {
      sheet.addEventListener("load",paint,{once:true});
      map.addEventListener("dispose",()=>sheet.removeEventListener("load",paint));
    }
  }
  return map;
}

export class IdentityCard {
  readonly root = new T.Group();
  readonly rest = new T.Vector3();
  readonly paper = new T.PlaneGeometry(WIDTH, LENGTH, COLS, ROWS);
  private face = new T.MeshBasicMaterial({ color: 0x6c2333, alphaTest:.45, toneMapped:false });
  private front = new T.Mesh(this.paper, this.face);
  readonly shadow = new T.Mesh(new T.PlaneGeometry(WIDTH+.023,LENGTH+.026),
    new T.MeshBasicMaterial({color:0x0c1014,transparent:true,opacity:.47,depthWrite:false}));
  private grip?: ReturnType<typeof makeGrip>;
  private cell = -1;
  private readonly sheets?: HTMLImageElement[];
  private amount = -1;

  private rear: T.MeshStandardMaterial;
  constructor(back: T.Texture) {
    this.sheets = portraitSheets(back);
    this.rear = new T.MeshStandardMaterial({
      map:back, roughness:.56, side:T.BackSide, alphaTest:.48, emissiveMap:back, emissive:0x634439,
    });
    const rear = new T.Mesh(this.paper, this.rear);
    this.shadow.rotation.x = -Math.PI/2;
    this.shadow.position.y = -.006;
    this.root.add(this.front, rear, this.shadow);
    this.root.visible = false;
    this.curl(0);
  }

  detachBack() { this.rear.map = this.rear.emissiveMap = null; }

  seat(angle: number) {
    this.rest.set(Math.sin(angle)*CARD_RADIUS,TABLE.top+.012,-Math.cos(angle)*CARD_RADIUS);
    this.root.position.copy(this.rest);
    this.root.rotation.set(0,Math.PI-angle,0);
  }

  /** Private ink only ever exists for the local player's card. */
  identify(role: RoleKey, variant: ServantVariant | null, avatar: Avatar) {
    const cell = rolePortraitCell(role, variant);
    if (this.cell === cell) return;
    this.cell = cell;
    this.face.map?.dispose();
    this.face.map = inscription(role,cell,this.sheets?.[cell >= 8 ? 1 : 0]);
    this.face.color.set(0xffffff);
    this.face.needsUpdate = true;
    if (!this.grip) {
      this.grip = makeGrip(avatar);
      this.grip.hand.visible = this.grip.sleeve.visible = false;
      this.root.add(this.grip.hand, this.grip.sleeve);
    }
  }

  conceal() {
    if (this.cell < 0) return;
    this.cell = -1;
    this.curl(0);
    this.face.map?.dispose();
    this.face.map = null;
    this.face.color.set(0x6c2333);
    this.face.needsUpdate = true;
  }

  curl(amount: number) {
    if (amount === this.amount) return;
    this.amount = amount;
    this.front.visible = amount > 0;
    bendCard(this.paper,amount);
    this.shadow.scale.y = 1 - .47 * amount;
    this.shadow.position.z = -.093 * amount;
    if (!this.grip) return;
    const { hand, sleeve } = this.grip;
    hand.visible = sleeve.visible = amount > 0;
    const p = this.paper.attributes.position;
    const edge = 2*(COLS+1)+COLS;
    const reach = 1-smoothstep(amount,0,.23);
    hand.position.set(WIDTH/2 + .018 + .72*reach, p.getY(edge)+.04*reach, p.getZ(edge));
    hand.rotation.x = -2.04 * amount;
    // The wrist follows the fingers but the elbow stays by the player's side.
    const wrist = hand.position;
    sleeve.position.set(wrist.x+.155, wrist.y+.044, wrist.z+.02);
    const end = new T.Vector3(.99 + reach,.17,.59);
    sleeve.scale.y = sleeve.position.distanceTo(end)*.62;
    sleeve.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),end.clone().sub(sleeve.position).normalize());
    sleeve.position.lerp(end,.5);
  }
}

// Small first-person fingertips travel with the actual edge, including when it falls back.
function makeGrip(avatar: Avatar) {
  const hand = new T.Group();
  const wing = avatar === "penguin";
  const coats = { pig:0xd98670, fox:0xd36630, dog:0x51332a, goat:0x58342b, rabbit:0xf5e2da, shark:0x9b8383 };
  const color = isAnimal(avatar) ? coats[avatar] : wing ? 0x42557c : avatar === "moss" ? 0x362e35 : avatar === "snowcat" ? 0xfff5e5 : avatar === "rose" || avatar === "blush" ? 0xffdfce : 0xffc6a6;
  const mat = new T.MeshStandardMaterial({color,roughness:.83});
  const shape = new T.SphereGeometry(1,18,12);
  function finger(x:number,y:number,z:number,w:number,h:number,d:number) {
    const mesh = new T.Mesh(shape,mat);
    mesh.position.set(x,y,z); mesh.scale.set(w,h,d); hand.add(mesh);
    return mesh;
  }
  finger(.157, .014, .023, .146,.086,.099).rotation.y=-.22;
  finger(.042,-.038,.005,.108,.038,.051).rotation.y=-.2;
  finger(.046,.046,-.011,.119,.045,.055);
  if (!wing) finger(.086,.058,-.086,.103,.043,.045);
  const cloth = { ...coats, moss:0x26342a, snowcat:0xe1dede, kid:0x385081, phone:0xf0ede5, bun:0xffc6a6, rose:0xfffbf5, blush:0xfffaf6, ice:0xe1dede, penguin:color };
  const sleeve = new T.Mesh(shape, new T.MeshStandardMaterial({color:cloth[avatar],roughness:.79}));
  sleeve.scale.set(.132,1,.12);
  return {hand,sleeve};
}
