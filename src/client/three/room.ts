import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { BAR, CASKS, ROOM, SPOTS, TABLE, SIDE_TABLES } from "../../shared/floorPlan";
import { stockShelves, Counter, GLASS_SPOT, WORKTOP } from "./cellar";
import { stitchedFelt, varnishedFloor, woodFibre } from "./moonlight";
import { FIXTURES, FRONT_DOOR, MAIN_SWITCH } from "../../shared/fixtures";
import { winterView } from "./winter";
import { fittings } from "./fittings";
import { batch } from "./batch";
import { Dealer } from "./dealer";

const pi = Math.PI, TAU = pi * 2;
type Paint = CanvasRenderingContext2D;
type Random = () => number;

const walnut = 0x594039, oak = 0x826044, darkWood = 0x30272a, timber = 0x403438, brass = 0xbe9765, bronze = 0x79533b;

function seeded(seed: number): Random {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}
function texture(w: number, h: number, paint: (ctx: Paint) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  paint(canvas.getContext("2d")!);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}
function wash(ctx: Paint, x: number, y: number, rx: number, ry: number, color: string) {
  ctx.save();
  ctx.translate(x, y); ctx.scale(rx, ry);
  const light = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  light.addColorStop(0, color);
  light.addColorStop(1, color.slice(0, 7) + "00");
  ctx.fillStyle = light;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}
function boards(ctx: Paint, width: number, height: number, size: number, random: Random, lightBase = 24) {
  ctx.fillStyle = "#100f14";
  ctx.fillRect(0, 0, width, height);
  for (let y = 0; y < height; y += size) {
    for (let x = -random() * 280; x < width;) {
      const length = 190 + random() * 220;
      ctx.fillStyle = `hsl(${20 + random() * 9} ${13 + random() * 9}% ${lightBase + random() * 9}%)`;
      ctx.fillRect(x, y, length - 2, size - 2);
      ctx.fillStyle = "#ffb86630";
      ctx.fillRect(x + 1, y, length - 4, 1.5);
      ctx.fillStyle = "#2a101070";
      ctx.fillRect(x, y + size - 5, length - 2, 3);
      for (let i = 0; i < 14; i++) {
        const a = x + random() * (length - 24), b = y + 3 + random() * (size - 9);
        const w = Math.min(x + length - a - 3, 16 + random() * 110);
        ctx.fillStyle = random() > .45 ? "#2c0e0c3c" : "#ffc27a2a";
        ctx.beginPath();
        ctx.moveTo(a, b);
        ctx.quadraticCurveTo(a + w * .3, b - 3, a + w, b);
        ctx.quadraticCurveTo(a + w * .5, b + random() * 2, a, b);
        ctx.fill();
      }
      // Hairline growth rings wander with each board, ending at its bevel.
      for (let i=0;i<18;i++) {
        const yy=y+3+(size-8)*random(), bend=(random()-.5)*4;
        ctx.lineWidth=.3+random()*.6;
        ctx.strokeStyle=i%3?"#220b0628":"#ffda9d29";
        ctx.beginPath();ctx.moveTo(x+2,yy);
        ctx.bezierCurveTo(x+length*.25,yy+bend,x+length*.49,yy-bend,x+length-4,yy);
        ctx.stroke();
      }
      x += length;
    }
  }
}

export interface HallParts {
  root: T.Group;
  sky: T.Group;
  counter: Counter;
  dealer: Dealer;
  setQuality(shadowSize: number, anisotropy: number, low: boolean): void;
  update(now: number, dt: number, mixing: boolean, active: (id: number) => boolean): void;
}

/** Build the whole tavern shell: floor, walls, bar, furniture and the bartender. */
export function makeHall(shadows: boolean): HallParts {
  const random = seeded(77123);
  const root = new T.Group();
  root.name = "Winter tavern";
  const W = ROOM.east - ROOM.west, D = ROOM.south - ROOM.north;
  const cx = (ROOM.east + ROOM.west) / 2, cz = (ROOM.south + ROOM.north) / 2;
  const H = ROOM.height;

  // ---------------------------------------------------------------- materials
  const clay = (color: number, roughness = .78, metalness = 0) => new T.MeshStandardMaterial({ color, roughness, metalness });
  const lit = new T.MeshStandardMaterial({ vertexColors: true, roughness: .76 });
  const metal = new T.MeshStandardMaterial({ vertexColors: true, roughness: .38, metalness: .45 });
  const cube = new T.BoxGeometry(1, 1, 1);
  const cylinder = new T.CylinderGeometry(1, 1, 1, 32);
  const ball = new T.SphereGeometry(1, 12, 9);
  const plane = new T.PlaneGeometry();

  const painted = new Map<string, T.BufferGeometry>();
  function tint(shape: T.BufferGeometry, color: number) {
    const key = shape.id + "/" + color;
    let geo = painted.get(key);
    if (!geo) {
      geo = new T.BufferGeometry().copy(shape);
      const rgb = new T.Color(color);
      const colors = new Float32Array(geo.attributes.position.count * 3);
      for (let i = 0; i < colors.length; i += 3) rgb.toArray(colors, i);
      geo.setAttribute("color", new T.BufferAttribute(colors, 3));
      painted.set(key, geo);
    }
    return geo;
  }
  function mesh(parent: T.Object3D, shape: T.BufferGeometry, mat: T.Material, x: number, y: number, z: number, w: number, h: number, d = 1) {
    const obj = new T.Mesh(shape, mat);
    obj.position.set(x, y, z); obj.scale.set(w, h, d);
    parent.add(obj);
    return obj;
  }
  function block(parent: T.Object3D, color: number, x: number, y: number, z: number, w: number, h: number, d: number, mat: T.Material = lit, tilt = 0, pitch = 0) {
    const m = mesh(parent, tint(cube, color), mat, x, y, z, w, h, d);
    m.rotation.z = tilt; m.rotation.x = pitch;
    return m;
  }
  function round(parent: T.Object3D, color: number, x: number, y: number, z: number, r: number, h: number, mat: T.Material = lit, shape: T.BufferGeometry = cylinder) {
    return mesh(parent, tint(shape, color), mat, x, y, z, r, h, r);
  }
  const bead = (parent:T.Group, x:number, y:number, z:number, radius:number, thickness:number, color=brass) => {
    const m=mesh(parent,tint(new T.TorusGeometry(radius,thickness,7,72),color),metal,x,y,z,1,1);
    m.rotation.x=pi/2;
    return m;
  };

  // ---------------------------------------------------------------- floor
  const floorMap = texture(2048, 2048, ctx => {
    boards(ctx,2048,2048,27,random,28);
    woodFibre(ctx,2048,2048,27,seeded(9182));
    ctx.translate(1024,1024); ctx.scale(2048/W,2048/D); ctx.translate(-cx,-cz);
    // A faded circular carpet and baked occlusion also ground the furniture without shadow maps.
    wash(ctx,0,0,6,6,"#e19b5530");
    ctx.fillStyle="#422432";
    ctx.beginPath();ctx.arc(0,0,3.89,0,TAU);ctx.fill();
    ctx.strokeStyle="#966944";
    for(const r of [2.62,2.69,3.45,3.5,3.78,3.82]){
      ctx.lineWidth=.024;ctx.beginPath();ctx.arc(0,0,r,0,TAU);ctx.stroke();
    }
    for(let j=0;j<96;j++){
      ctx.rotate(TAU/96);
      ctx.beginPath();ctx.moveTo(-.117,3.63);ctx.lineTo(0,3.535);ctx.lineTo(.117,3.63);
      ctx.lineTo(0,3.743);ctx.closePath();ctx.stroke();
      ctx.fillStyle=j%2?"#54303a":"#703e3e";ctx.fill();
    }
    wash(ctx,0,0,3.62,3.62,"#100408b4");
    wash(ctx,0,0,4.1,4.1,"#080309fe");
    wash(ctx,0,0,2.7,2.7,"#070308f9");
    ctx.fillStyle="#09050a9a";ctx.beginPath();ctx.arc(0,0,TABLE.radius+.12,0,TAU);ctx.fill();
    for(const {x,z} of SIDE_TABLES) {
      wash(ctx,x,z,3.25,3.25,"#03010af8");
      wash(ctx,x,z,1.75,1.75,"#050309db");
    }
    for(const {x,z} of SIDE_TABLES)wash(ctx,x,z,2.6,2.5,"#090c16eb");
    for(const x of [-1,1]) wash(ctx,15.9*x,0,1.8,27,"#060308cb");
    wash(ctx,0,BAR.front,10,2,"#080309c8");
    wash(ctx,0,ROOM.south,22,2,"#050308d1");
  });
  const lampPower = {value:1};
  const winter = winterView();
  const floor = mesh(root, plane, varnishedFloor(floorMap,lampPower,winter.apertures), cx, 0, cz, W, D);
  floor.rotation.x = -pi / 2;
  floor.receiveShadow = true;
  const underTable = mesh(root,plane,new T.MeshBasicMaterial({
    map:texture(128,128,ctx=>{
      const gradient = ctx.createRadialGradient(64,64,0,64,64,64);
      gradient.addColorStop(0,"#0e060bfc"); gradient.addColorStop(.73,"#10070de8"); gradient.addColorStop(1,"#10070d00");
      ctx.fillStyle=gradient;ctx.fillRect(0,0,128,128);
    }), transparent:true, depthWrite:false,
  }),0,.008,0,TABLE.radius*2.78,TABLE.radius*2.78);
  underTable.rotation.x = -pi/2;
  underTable.visible = !shadows;

  // ---------------------------------------------------------------- shell: walls and ceiling
  const wallMap = texture(1024, 512, ctx => {
    ctx.translate(0, 512); ctx.rotate(-pi / 2);
    boards(ctx, 512, 1024, 40, random, 30);
    woodFibre(ctx,512,1024,40,seeded(115));
    ctx.fillStyle = "#0f1b2d3c";
    ctx.fillRect(0, 0, 512, 1024);
  });
  wallMap.wrapS = wallMap.wrapT = T.RepeatWrapping;
  const walls = new T.Group();
  const obliqueMaps = [floorMap];
  const mkWall = (x: number, z: number, rotY: number, width: number) => {
    const map = wallMap.clone();
    obliqueMaps.push(map);
    map.repeat.set(width / 8.4, H / 4.5);
    map.needsUpdate = true;
    // Build a single continuous run of planks, with real openings. The
    // door starts at the threshold, the other cutouts start at their sills.
    const outline = new T.Shape();
    const half = width / 2;
    outline.moveTo(-half, 0);
    for (const f of FIXTURES) {
      if (f.rotation !== rotY || (f.kind !== "window" && f.kind !== "door")) continue;
      const center = (f.x - x) * Math.cos(rotY) - (f.z - z) * Math.sin(rotY);
      const left = center - f.width / 2, right = center + f.width / 2, top = f.sill + f.height;
      if (!f.sill) {
        outline.lineTo(left, 0); outline.lineTo(left, top);
        outline.lineTo(right, top); outline.lineTo(right, 0);
      } else {
        const cut = new T.Path();
        cut.moveTo(left, f.sill); cut.lineTo(left, top); cut.lineTo(right, top);
        cut.lineTo(right, f.sill); cut.closePath();
        outline.holes.push(cut);
      }
    }
    outline.lineTo(half, 0); outline.lineTo(half, H); outline.lineTo(-half, H); outline.closePath();
    const shell = new T.ShapeGeometry(outline);
    const uv = shell.getAttribute("uv");
    for (let i=0; i<uv.count; i++) uv.setXY(i, uv.getX(i) / width + .5, uv.getY(i) / H);
    const wall = new T.Mesh(shell, new T.MeshStandardMaterial({ map, roughness: .67, bumpMap:map, bumpScale:.022,color: 0xcdd5e3 }));
    wall.position.set(x, 0, z); wall.rotation.y = rotY;
    walls.add(wall);
    return wall;
  };
  mkWall(cx, ROOM.north + .01, 0, W);                 // north (faces +z)
  mkWall(cx, ROOM.south - .01, pi, W);                // south (faces -z)
  mkWall(ROOM.west + .01, cz, pi / 2, D);             // west (faces +x)
  mkWall(ROOM.east - .01, cz, -pi / 2, D);            // east (faces -x)
  root.add(walls);

  // Wainscot and picture rail run along all four walls.
  const trim = new T.Group();
  const jamb = FRONT_DOOR.width / 2;
  for (const [x0, x1, z, flip] of [
    [ROOM.west, ROOM.east, ROOM.north + .07, 1],
    [ROOM.west, FRONT_DOOR.x - jamb, ROOM.south - .07, -1],
    [FRONT_DOOR.x + jamb, ROOM.east, ROOM.south - .07, -1],
  ]) {
    const span = x1 - x0;
    block(trim, darkWood, (x0 + x1) / 2, .55, z, span, 1.1, .12);
    block(trim, oak, (x0 + x1) / 2, 1.11, z, span, .07, .17);
    block(trim, timber, (x0 + x1) / 2, 1.2, z + flip * .02, span, .08, .2);
    for (let x = x0 + .5; x < x1; x += 1.07) block(trim, walnut, x, .55, z + flip * .065, .09, 1.02, .03);
  }
  for (const [z0, z1, x, flip] of [[ROOM.north, ROOM.south, ROOM.west + .07, 1], [ROOM.north, ROOM.south, ROOM.east - .07, -1]] as const) {
    block(trim, darkWood, x, .55, (z0 + z1) / 2, .12, 1.1, D);
    block(trim, oak, x, 1.11, (z0 + z1) / 2, .17, .07, D);
    block(trim, timber, x + flip * .02, 1.2, (z0 + z1) / 2, .2, .08, D);
    for (let z = z0 + .5; z < z1; z += 1.07) block(trim, walnut, x + flip * .065, .55, z, .03, 1.02, .09);
  }
  // Dado warmth on the south wall where the door and board sit.
  root.add(batch(trim, false));

  // Ceiling with heavy beams.
  const ceiling = new T.Group();
  const ceilMat = new T.MeshStandardMaterial({ color: 0x1c1012, roughness: .95 });
  mesh(ceiling, plane, ceilMat, cx, H, cz, W, D).rotation.x = pi / 2;
  for (let z = ROOM.north + 1.2; z < ROOM.south; z += 1.9) block(ceiling, 0x24130f, cx, H - .16, z, W, .32, .26);
  for (const x of [-4.2, 0, 4.2]) block(ceiling, 0x2c1811, x, H - .34, cz, .2, .22, D);

  // Carved uprights frame the bays, with no secondary lamps.
  const beams=new T.Group();
  for(const side of [-1,1]){
    for(const z of [-11,-4,4,11.8]){
      block(beams,walnut,side*15.59,H*.5,z,.4,H,.43);
      for(const h of [.12,.88,1.05,4.4,6.76]) block(beams,bronze,side*15.58,h,z,.48,.06,.53,metal);
      block(beams,oak,side*14.58,6.44,z,.34,3.1,.32,lit,-side*.81);
    }
    for(const x of [-13,-8,-3.4,3.4,8,13]){
      const z=(side>0?ROOM.south:ROOM.north)-side*.13;
      block(beams,walnut,x,H*.5,z,.38,H,.29);
      for(const y of [1.32,5.02,6.9])block(beams,bronze,x,y,z,.5,.1,.4);
    }
  }
  root.add(batch(beams,false));

  // Spun brass, a ribbed green shade and a warm opal diffuser over the players.
  const sky = new T.Group();
  const pendant = new T.Group();
  round(pendant,bronze,0,6.62,0,.023,2.4,metal);
  for(const [y,r,h] of [[7.65,.27,.25],[5.68,.13,.23],[5.51,.28,.14],[5.44,.38,.05],[4.94,1.04,.062]])round(pendant,brass,0,y,0,r,h,metal);
  const shade = new T.LatheGeometry([[1.025,4.97],[.995,5.06],[.83,5.2],[.44,5.41],[.28,5.46]].map(([r,y])=>new T.Vector2(r,y)),64);
  mesh(pendant,shade,new T.MeshStandardMaterial({color:0x104238,roughness:.23,side:T.DoubleSide,emissive:0x061911}),0,0,0,1,1);
  bead(pendant,0,5.058,0,1,.024);
  bead(pendant,0,5.405,0,.45,.021);
  for(let i=0;i<16;i++){
    const a=i*TAU/16;
    const spoke=block(pendant,brass,Math.cos(a)*.71,5.229,Math.sin(a)*.71,.667,.022,.023,metal);
    spoke.rotation.order="YXZ"; spoke.rotation.y=-a; spoke.rotation.z=-.536;
  }
  const diffuser = new T.MeshBasicMaterial({ vertexColors:true });
  round(pendant,0xe0b272,0,4.895,0,.963,.08,diffuser);
  round(pendant,0xffddb7,0,4.858,0,.797,.032,diffuser);
  sky.add(batch(ceiling,false),batch(pendant,false));
  root.add(sky);

  // ---------------------------------------------------------------- the round table
  const table = new T.Group();
  const pixels = 1536;
  const tableMap = texture(pixels, pixels, ctx => {
    ctx.translate(pixels/2, pixels/2); ctx.scale(pixels / (TABLE.radius * 2), pixels / (TABLE.radius * 2));
    const cloth = ctx.createRadialGradient(-.5, -.5, .2, 0, 0, TABLE.radius);
    cloth.addColorStop(0, "#12373c"); cloth.addColorStop(.55, "#133a3d"); cloth.addColorStop(.88, "#113338"); cloth.addColorStop(1, "#082329");
    ctx.fillStyle = cloth;
    ctx.beginPath(); ctx.arc(0, 0, TABLE.radius, 0, TAU); ctx.fill();
    // A recessed leather rail, saddle stitches and brass pins at the player's fingertips.
    const rail = ctx.createRadialGradient(0,0,TABLE.radius-.17,0,0,TABLE.radius);
    rail.addColorStop(0,"#28161e");rail.addColorStop(.48,"#78453a");rail.addColorStop(1,"#221a21");
    ctx.strokeStyle = rail; ctx.lineWidth = .17;
    ctx.beginPath(); ctx.arc(0,0,TABLE.radius-.085,0,TAU); ctx.stroke();
    ctx.strokeStyle = "#cea167"; ctx.lineWidth = .009;
    ctx.setLineDash([.041,.019]);
    ctx.beginPath(); ctx.arc(0,0,TABLE.radius-.126,0,TAU); ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = "#ac915c"; ctx.lineWidth = .018;
    ctx.beginPath(); ctx.arc(0, 0, TABLE.radius - .17, 0, TAU); ctx.stroke();
    ctx.lineWidth = .018;
    ctx.beginPath(); ctx.arc(0, 0, TABLE.radius - .3, 0, TAU); ctx.stroke();
    ctx.globalAlpha = .52;
    for (let i = 0; i < 12; i++) {
      ctx.rotate(TAU / 12);
      ctx.beginPath(); ctx.moveTo(0, TABLE.radius - .28); ctx.lineTo(.1, TABLE.radius - .62); ctx.lineTo(0, TABLE.radius - .95); ctx.lineTo(-.1, TABLE.radius - .62); ctx.closePath(); ctx.stroke();
    }
    ctx.globalAlpha = .22;
    ctx.beginPath(); ctx.arc(0, 0, .62, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, .7, 0, TAU); ctx.stroke();
    // A gilt compass under the candles, and the circular path of the mission seals.
    for(const r of [.91,1.26,1.61,1.66,2.32]) {
      ctx.lineWidth = r===1.26?.026:.009;
      ctx.beginPath(); ctx.arc(0,0,r,0,TAU); ctx.stroke();
    }
    for(let i=0;i<16;i++){
      ctx.rotate(TAU/16);
      const length = i%2?.63:.86;
      ctx.beginPath();ctx.moveTo(-.098,.25);ctx.lineTo(0,length);ctx.lineTo(.098,.25);ctx.closePath();ctx.stroke();
      ctx.lineTo(0,.21);ctx.lineTo(0,length);ctx.fillStyle="#bf9f5e";ctx.fill();
    }
    ctx.globalAlpha=.55;
    for(let j=0;j<48;j++){
      ctx.rotate(TAU/48);
      ctx.beginPath();ctx.arc(0,-(TABLE.radius-.235),.012,0,TAU);ctx.fillStyle="#ffe2a0";ctx.fill();
      if (j%4===0) continue;
      ctx.lineWidth=.006;
      ctx.beginPath();ctx.moveTo(-.07,-2.835);ctx.quadraticCurveTo(0,-2.79,.07,-2.835);ctx.stroke();
    }
    // Broken gold thread on the felt and a shadow beneath the candlestick.
    ctx.globalAlpha=.43;
    ctx.lineWidth=.005;
    for(let j=0;j<12;j++){
      ctx.rotate(TAU/12);
      ctx.beginPath();ctx.moveTo(0,-1.03);
      ctx.quadraticCurveTo(.025,-1.45,.19,-1.74);
      ctx.bezierCurveTo(.34,-1.99,.56,-1.89,.46,-1.78);
      ctx.bezierCurveTo(.407,-1.72,.32,-1.81,.393,-1.843);
      ctx.stroke();
      ctx.beginPath();ctx.moveTo(0,-1.03);
      ctx.quadraticCurveTo(-.025,-1.45,-.19,-1.74);
      ctx.bezierCurveTo(-.34,-1.99,-.56,-1.89,-.46,-1.78);
      ctx.bezierCurveTo(-.407,-1.72,-.32,-1.81,-.393,-1.843);
      ctx.stroke();
    }
    // The felt nap catches light along alternating rows of thread.
    ctx.save();ctx.resetTransform();ctx.globalAlpha=.12;
    ctx.fillStyle="#021b20";
    for(let y=0;y<pixels;y+=3)ctx.fillRect(0,y,pixels,1);
    for(let x=0;x<pixels;x+=3)ctx.fillRect(x,0,1,pixels);
    ctx.restore();
    ctx.globalAlpha=.22;
    for(let j=0;j<23000;j++){
      ctx.fillStyle=random()>.5?"#c9eadc":"#051815";
      ctx.fillRect((random()-.5)*2*TABLE.radius,(random()-.5)*2*TABLE.radius,.004,.007);
    }
    ctx.globalAlpha=1;
    wash(ctx,0,0,.59,.59,"#030806ff");
    // wear and grain
    for (let i = 0; i < 220; i++) {
      const r = Math.sqrt(random()) * (TABLE.radius - .1), a = random() * TAU;
      ctx.fillStyle = random() > .5 ? "#00000022" : "#9cf5e012";
      ctx.fillRect(Math.cos(a) * r, Math.sin(a) * r, .05 + random() * .2, .012 + random() * .02);
    }
  });
  const clothMat = stitchedFelt(tableMap);
  round(table, darkWood, 0, .07, 0, 1.02, .14);
  round(table, brass, 0, .15, 0, .98, .035, metal);
  const stem=new T.LatheGeometry([[.94,.15],[.78,.22],[.74,.26],[.71,.3],[.51,.35],[.43,.42],[.46,.5],[.44,.55],[.45,.61],[.53,.71],[1.05,.82]].map(([r,y])=>new T.Vector2(r,y)),48);
  mesh(table,stem,clay(walnut),0,0,0,1,1);
  for (const y of [.28,.57,.67,.71]) bead(table,0,y,0,y===.28?.736:y===.57?.453:.519,.02,brass);
  round(table, bronze, 0, .46, 0, .6, .08, metal);
  round(table, walnut, 0, .86, 0, TABLE.radius-.45, .16);
  round(table, bronze, 0, .93, 0, TABLE.radius-.19, .04, metal);
  const edgeGrain=texture(1024,96,ctx=>{
    boards(ctx,1024,96,96,seeded(304),23);
    woodFibre(ctx,1024,96,96,seeded(305));
    ctx.fillStyle="#522b164d";ctx.fillRect(0,0,1024,96);
  });
  edgeGrain.wrapS=T.RepeatWrapping;edgeGrain.repeat.x=3;
  const edgeWood=new T.MeshStandardMaterial({map:edgeGrain,bumpMap:edgeGrain,bumpScale:.014,roughness:.34});
  const edgeShape = new T.LatheGeometry([[-.1,-.24],[0,-.237],[.032,-.213],[.034,-.195],
    [.023,-.178],[.023,-.092],[.043,-.072],[.051,-.045],[.04,-.012],[.011,.008],[-.021,.009],[-.048,-.01]]
    .map(([x,y])=>new T.Vector2(TABLE.radius+x,y)),128);
  mesh(table,edgeShape,edgeWood,0,TABLE.top,0,1,1);
  round(table, darkWood, 0, TABLE.top - .134, 0, TABLE.radius - .03, .21);
  const topMesh = new T.Mesh(new T.CircleGeometry(TABLE.radius - .02, 128), clothMat);
  topMesh.rotation.x = -pi / 2;
  topMesh.position.y = TABLE.top + .001;
  topMesh.receiveShadow = true;
  table.add(topMesh);
  bead(table,0,TABLE.top+.005,0,TABLE.radius-.03,.009);
  bead(table,0,TABLE.top-.077,0,TABLE.radius+.036,.018);
  bead(table,0,TABLE.top-.19,0,TABLE.radius+.01,.016,bronze);
  for(let i=0;i<64;i++){
    const a=i*TAU/64;
    round(table,brass,Math.sin(a)*(TABLE.radius+.022),TABLE.top-.135,Math.cos(a)*(TABLE.radius+.022),.024,.024,metal,ball);
  }
  obliqueMaps.push(tableMap,edgeGrain);
  root.add(batch(table));

  // Central candle cluster and a coaster.
  const centre = new T.Group();
  round(centre, bronze, 0, TABLE.top + .03, 0, .26, .06, metal);
  round(centre, brass, 0, TABLE.top + .07, 0, .22, .04, metal);
  bead(centre,0,TABLE.top+.035,0,.259,.012);
  bead(centre,0,TABLE.top+.089,0,.216,.009,bronze);
  round(centre, darkWood, 0, TABLE.top+.09,0,.202,.008);
  for (let i=0;i<16;i++) {
    const a=i*TAU/16;
    round(centre, brass, Math.sin(a)*.237, TABLE.top+.061, Math.cos(a)*.237, .01,.008,metal,ball);
  }
  const haloMap=texture(128,128,ctx=>{
    const light=ctx.createRadialGradient(64,64,0,64,64,64);
    light.addColorStop(0,"#fff6d1ef");light.addColorStop(.14,"#ffd595b0");
    light.addColorStop(.44,"#ffac5560");light.addColorStop(1,"#ff8a3000");
    ctx.fillStyle=light;ctx.fillRect(0,0,128,128);
  });
  const glow = (group:T.Group, x:number,y:number,z:number,size:number,alpha:number) => {
    const m=new T.SpriteMaterial({map:haloMap,blending:T.AdditiveBlending,transparent:true,opacity:alpha,depthWrite:false,toneMapped:false});
    const sprite=new T.Sprite(m);
    sprite.scale.set(size,size,1);sprite.position.set(x,y,z);
    group.add(sprite);
    return sprite;
  };
  const pendantGlow = glow(sky,0,4.61,0,4.85,.33);
  // A single soft volume inside the shade, with no screen-space effects.
  const shaft = new T.Mesh(new T.CylinderGeometry(.91,2.64,3.64,40,8,true),
    new T.ShaderMaterial({
      transparent:true,depthWrite:false,blending:T.AdditiveBlending,
      uniforms:{ power:lampPower },
      vertexShader:`
        varying float density;
        void main(){
          vec4 p=modelViewMatrix*vec4(position,1.);
          float face=max(0.,dot(normalMatrix*normal,-normalize(p.xyz)));
          density=face*face*smoothstep(0.,.46,uv.y)*(.35+.65*uv.y);
          gl_Position=projectionMatrix*p;
        }
      `,
      fragmentShader:`
        uniform float power;
        varying float density;
        void main(){
          gl_FragColor=vec4(.94,.74,.51,density*.085*power);
        }
      `,
    }));
  shaft.position.y=3.02;
  sky.add(shaft);
  const wax = new T.MeshStandardMaterial({color:0xffedc5, emissive:0xd77932, emissiveIntensity:.37});
  const flames:T.Sprite[]=[];
  const tips:T.Mesh[]=[];
  const flameShape=new T.LatheGeometry([[0,0],[.017,.009],[.022,.036],[.017,.073],[.009,.097],[0,.146]]
    .map(([x,y])=>new T.Vector2(x,y)),12);
  // The hottest area is just above the wick. Cool the base, leave a
  // white core, and taper to transparent orange at the tip.
  const wickLight = new T.MeshBasicMaterial({ vertexColors:true, toneMapped:false, transparent:true, depthWrite:false });
  const heat:number[] = [];
  const flameY=flameShape.getAttribute("position");
  for(let i=0;i<flameY.count;i++) {
    const u=flameY.getY(i)/.146;
    const core=Math.max(0,1-Math.abs(u-.29)*1.64);
    heat.push(u<.07?.47:1, .36+.61*core, u<.07?.86:.08+.65*core, 1 - .79*Math.pow(u,4));
  }
  flameShape.setAttribute("color",new T.Float32BufferAttribute(heat,4));
  for (const [dx, dz, h] of [[0, 0, .34], [.1, .06, .22], [-.09, .07, .28]] as const) {
    mesh(centre,cylinder,wax, dx, TABLE.top + .08 + h / 2, dz, .055, h, .055);
    const base=TABLE.top+.08+h;
    round(centre,0x281612,dx,base+.015,dz,.007,.039);
    const tip=mesh(root,flameShape,wickLight,dx,base+.018,dz,1,1);
    tips.push(tip);
    flames.push(glow(root,dx,base+.076,dz,.62,.42));
    for(let j=0;j<4;j++)round(centre,0xffe7ba,dx+.05*Math.cos(j*1.7),base-.034,dz+.05*Math.sin(j*1.7),.011,.055*random()+.03,lit,ball);
  }
  root.add(batch(centre));

  // ---------------------------------------------------------------- chairs (placed per game, cloned)
  const chairProto = makeChairGeometry(clay, cube, cylinder, ball);
  root.userData.chairProto = chairProto;

  // Empty booths. Each grouping uses the same floor footprint as the path planner.
  const booths=new T.Group();
  const seatShade = new T.MeshBasicMaterial({
    transparent:true,depthWrite:false, map:texture(64,64,ctx=>wash(ctx,32,32,32,32,"#010409ee")),
  });
  const chair=chairProto.clone();
  chair.scale.setScalar(.83);
  const sideTop=new T.CylinderGeometry(1,1,1,44);
  for(const [index,{x,z}] of SIDE_TABLES.entries()){
    const t=new T.Group();
    round(t,walnut,0,.08,0,.66,.16);
    round(t,darkWood,0,.55,0,.23,.92);
    round(t,bronze,0,.3,0,.26,.07,metal);
    round(t,oak,0,1.045,0,1.29,.15,lit,sideTop);
    round(t,index%3===0?0x573438:0x233e41,0,1.125,0,1.18,.016,lit,sideTop);
    bead(t,0,1.137,0,1.159,.013);
    for(let j=0;j<4;j++){
      const a=j*TAU/4+index*.58+random()*.17;
      if(j!==2 || index%2===0){
        const seat=chair.clone();
        seat.position.set(Math.sin(a)*1.66,0,-Math.cos(a)*1.66);
        seat.rotation.y=-a+(random()-.5)*.63;
        t.add(seat);
        mesh(t,plane,seatShade,seat.position.x,.011,seat.position.z,1.68,1.58).rotation.x=-pi/2;
      }
      if((j+index)%3===0) {
        round(t,0x947858,Math.sin(a)*.77,1.145,-Math.cos(a)*.77,.155,.019);
        round(t,0x5c6d69,Math.sin(a)*.77,1.268,-Math.cos(a)*.77,.085,.24);
      }
    }
    for(let i=0;i<4;i++)block(t,i%2?0xb08c6b:0x7d4136,.12*i-.4,1.14+.004*i,.24,.17,.006,.24).rotation.y=i*.31+index;
    round(t,0x244333,.36,1.35,-.37,.107,.43);
    round(t,0x224836,.36,1.64,-.37,.047,.18);
    round(t,0x926636,.36,1.74,-.37,.06,.05);
    t.position.set(x,0,z);
    booths.add(t);
  }
  root.add(batch(booths,false));

  // Panelled bar and seven bays of back stock, kept dark outside a close-up.
  const bar=new T.Group();
  const bz=WORKTOP.z, bw=BAR.east-BAR.west;
  block(bar,darkWood,0,.6,bz,bw,1.2,1.12);
  for(let i=-5;i<=5;i++){
    block(bar,walnut,i*1.17,.65,BAR.front-.09,1.12,.92,.09);
    block(bar,oak,i*1.17,.65,BAR.front-.035,.97,.77,.047);
    block(bar,timber,i*1.17,.65,BAR.front-.006,.916,.706,.021);
    block(bar,bronze,i*1.17,.65,BAR.front+.01,.22,.22,.02,metal,pi/4);
  }
  block(bar,bronze,0,.084,BAR.front-.02,bw,.13,.08,metal);
  block(bar,oak,0,BAR.top-.081,bz,bw+.22,.151,1.49);
  const worktop=texture(2048,256,ctx=>{
    ctx.scale(2,256/192);
    boards(ctx,1024,192,44,random,31);
    ctx.save();ctx.resetTransform();
    woodFibre(ctx,2048,256,44*256/192,seeded(447));ctx.restore();
    ctx.fillStyle="#2819083c";ctx.fillRect(0,0,1024,192);
    wash(ctx,512+SPOTS.mix.x*1024/(bw+.25),82,182,37,"#130709ed");
    // Brush marks, overlapping rings of dried drinks and the mirror of the light.
    for(let i=0;i<43;i++){
      ctx.beginPath();
      ctx.ellipse(random()*1024,random()*192,17,26,0,random()*3,random()*3+3);
      ctx.strokeStyle=i%3?"#421e134f":"#ffe5951b"; ctx.lineWidth=random()*1.7+.5;ctx.stroke();
    }
    const glassX=512+GLASS_SPOT.x*1024/(bw+.25);
    const glassZ=96+(GLASS_SPOT.z-bz)*192/WORKTOP.depth;
    wash(ctx,glassX,glassZ,160,86,"#d7ebf433");
    wash(ctx,glassX,glassZ,32,43,"#030512d4");
  });
  obliqueMaps.push(worktop);
  mesh(bar,cube,new T.MeshStandardMaterial({map:worktop,roughness:.32,bumpMap:worktop,bumpScale:.012}),0,BAR.top-.008,bz,WORKTOP.width,.018,WORKTOP.depth);
  for(const h of [1.17,1.279]) block(bar,brass,0,h,BAR.front+.069,bw+.2,.024,.024,metal);
  round(bar,brass,0,.25,BAR.front+.16,.038,bw,metal).rotation.z=pi/2;
  for(let i=-6;i<=6;i+=2)block(bar,bronze,i,.25,BAR.front+.086,.06,.06,.19,metal);
  const recess = texture(512,256,ctx=>{
    boards(ctx,512,256,64,seeded(802),24);
    woodFibre(ctx,512,256,64,seeded(803));
    const occlusion=ctx.createLinearGradient(0,0,0,256);
    occlusion.addColorStop(0,"#02050cfa"); occlusion.addColorStop(.35,"#08060896");
    occlusion.addColorStop(.8,"#39212722"); occlusion.addColorStop(1,"#010409e0");
    ctx.fillStyle=occlusion;
    ctx.fillRect(0,0,512,256);
    for (const x of [0,512]) wash(ctx,x,128,115,420,"#01040aee");
  });
  // The back of each cubby catches a narrow pool of amber reflected light.
  // Bake it once. No light per bottle and no added shadow passes.
  const backing = texture(256,128,ctx=>{
    ctx.fillStyle="#040303";ctx.fillRect(0,0,256,128);
    wash(ctx,128,88,136,83,"#b46125ce");
    wash(ctx,128,108,109,32,"#f99a4c90");
  });
  const panel = new T.MeshStandardMaterial({map:recess,roughness:.74,emissiveMap:backing,emissive:0xffddba});
  const rail = new T.MeshStandardMaterial({map:edgeGrain,roughness:.37});
  const back = ROOM.north+.57;
  block(bar,darkWood,0,2.58,back-.34,13.72,5.16,.28);
  for(let i=0;i<7;i++){
    const x=(i-3)*1.86;
    for(let row=0;row<4;row++){
      mesh(bar,plane,panel,x,1.771+row*.95,back-.13,1.8,.89);
    }
    for(let k=0;k<6;k++)block(bar,walnut,x+(k-2.5)*.294,.64,back,.276,1.22,.2);
  }
  for(let i=0;i<8;i++){
    const x=(i-3.5)*1.86;
    block(bar,oak,x,2.7,back+.157,.126,5.4,.73);
    round(bar,walnut,x,3.16,back+.553,.095,3.97);
    for(let row=0;row<=4;row++) {
      const h=1.296+row*.95;
      round(bar,bronze,x,h,back+.553,.114,.086,metal);
      for (const dy of [-.042,.042]) round(bar,brass,x,h+dy,back+.553,.118,.012,metal);
    }
    for(const h of [1.23,1.36,4.96,5.09]) round(bar,bronze,x,h,back+.553,.117,.047,metal);
  }
  for(let i=0;i<5;i++){
    const y=1.296+i*.95;
    mesh(bar,cube,rail,0,y,back+.1,13.26,.092,.76);
    block(bar,darkWood,0,y-.058,back+.39,13.245,.04,.16);
    block(bar,brass,0,y,back+.49,13.24,.022,.026,metal);
  }
  block(bar,walnut,0,5.26,back+.08,13.8,.23,1);
  block(bar,bronze,0,5.39,back+.1,13.89,.047,1.09,metal);
  const shelves=stockShelves(root,back+.17,random);
  round(bar,0x432e1d,GLASS_SPOT.x,BAR.top+.009,GLASS_SPOT.z,.253,.018);
  bead(bar,GLASS_SPOT.x,BAR.top+.018,GLASS_SPOT.z,.239,.006);
  root.add(batch(bar,false));
  const counter = new Counter(root,shelves);

  const decor = fittings(haloMap);
  root.add(decor.root, winter.root);

  const coat = new T.Group();
  const csx = 3.5, csz = ROOM.south - .82;
  round(coat, darkWood, csx, .05, csz, .28, .1);
  round(coat, walnut, csx, 1.05, csz, .045, 2.0);
  for (let i = 0; i < 4; i++) {
    const a = i * TAU / 4 + .3;
    round(coat, brass, csx + Math.cos(a) * .14, 1.92, csz + Math.sin(a) * .14, .02, .36, metal).rotation.set(Math.sin(a) * .9, 0, -Math.cos(a) * .9);
  }
  block(coat, 0x34504a, csx + .16, 1.42, csz + .1, .36, .86, .2, lit, .1);
  block(coat, 0x5a2c2c, csx - .16, 1.38, csz - .06, .3, .8, .22, lit, -.08);
  round(coat, 0x2b201a, csx, 2.08, csz, .16, .1, lit);
  round(coat, 0x2b201a, csx, 2.18, csz, .11, .14, lit);
  root.add(batch(coat, false));

  // ---------------------------------------------------------------- casks by the cellar corner
  const caskGroup = new T.Group();
  const barrelMat = clay(0x7a4626, .82), hoopMat = clay(0x2c2a2c, .5, .5);
  for (const cask of CASKS) {
    const r = cask.r, h = cask.h;
    const profile: T.Vector2[] = [];
    const belly = r * 1.04;
    for (let i = 0; i <= 8; i++) {
      const t = i / 8, y = t * h;
      const bulge = Math.sin(t * pi);
      profile.push(new T.Vector2(r * .92 + (belly - r * .92) * bulge, y));
    }
    profile.push(new T.Vector2(0, h + .01));
    const barrel = new T.Mesh(new T.LatheGeometry(profile, 18), barrelMat);
    barrel.position.set(cask.x, 0, cask.z);
    barrel.receiveShadow = true;
    caskGroup.add(barrel);
    for (const t of [.12, .34, .66, .88]) {
      const best = profile.reduce((a, b) => Math.abs(b.y - t * h) < Math.abs(a.y - t * h) ? b : a).x + .012;
      const hoop = new T.Mesh(new T.TorusGeometry(best, .022, 5, 20), hoopMat);
      hoop.rotation.x = pi / 2; hoop.position.set(cask.x, t * h, cask.z);
      caskGroup.add(hoop);
    }
    round(caskGroup, 0x5d341d, cask.x, h - .03, cask.z, r * .84, .06, lit);
    block(caskGroup, 0x6d3f22, cask.x, h - .06, cask.z, r * 1.62, .03, .16, lit).rotation.y = .5;
  }
  root.add(batch(caskGroup, "preserve"));

  // Wall art
  const art = new T.Group();
  function painting(x: number, y: number, z: number, rotY: number, w: number, h: number, paint: (ctx: Paint) => void) {
    const map = texture(192, 192 * Math.round(h / w), paint);
    const frame = new T.Group();
    block(frame, brass, 0, 0, 0, w + .16, h + .16, .05, metal);
    block(frame, darkWood, 0, 0, .03, w, h, .03);
    mesh(frame, plane, new T.MeshStandardMaterial({ map, roughness: .8 }), 0, 0, .05, w - .06, h - .06);
    frame.position.set(x, y, z); frame.rotation.y = rotY;
    art.add(frame);
  }
  const portrait = (bg: string, coat: number, accent: string) => (ctx: Paint) => {
    ctx.fillStyle = bg; ctx.fillRect(0, 0, 192, 192);
    wash(ctx, 96, 80, 90, 80, accent);
    ctx.fillStyle = "#1d1316"; ctx.beginPath(); ctx.ellipse(96, 190, 64, 70, 0, pi, TAU); ctx.fill();
    ctx.fillStyle = `#${coat.toString(16).padStart(6, "0")}`; ctx.beginPath(); ctx.ellipse(96, 168, 70, 54, 0, pi, TAU); ctx.fill();
    ctx.fillStyle = "#d9b28c"; ctx.beginPath(); ctx.arc(96, 86, 34, 0, TAU); ctx.fill();
    ctx.fillStyle = "#2a1a16"; ctx.beginPath(); ctx.arc(96, 70, 36, pi, TAU); ctx.fill();
  };
  painting(-9.9, 3.2, ROOM.north + .05, 0, .78, 1.02, portrait("#211722", 0x7a2b2b, "#ffb86a55"));
  painting(ROOM.east - .05, 3.1, 4.6, -pi / 2, .9, 1.1, (ctx) => {
    ctx.fillStyle = "#14202c"; ctx.fillRect(0, 0, 192, 192);
    wash(ctx, 120, 70, 70, 60, "#cfe6ff88");
    ctx.fillStyle = "#0e1822"; for (let x = 0; x < 192; x += 22) ctx.fillRect(x, 120 + (x % 3) * 8, 22, 80);
    ctx.fillStyle = "#d8b26a"; ctx.fillRect(60, 92, 70, 30);
  });
  painting(2.1, 3.1, ROOM.south - .05, pi, .7, .9, portrait("#1c2230", 0x2f5c4a, "#9fd8ff44"));
  root.add(batch(art, false));

  // ---------------------------------------------------------------- the bartender: masked steward
  const dealer = new Dealer();
  root.add(dealer.root);

  // ---------------------------------------------------------------- lights
  const hemi = new T.HemisphereLight(0x87b7e2,0x67788a,.69);
  const moon = new T.DirectionalLight(0x9bceff,1.08);
  moon.position.set(-5.6,4.3,8.4);
  const warm = new T.SpotLight(0xffdfbb,45,9.3,.94,.57,1.8);
  warm.position.set(0,4.77,0);
  warm.target.position.set(0,.2,0);
  warm.castShadow = shadows;
  warm.shadow.mapSize.set(2048,2048);
  warm.shadow.bias = -.00032;
  warm.shadow.radius=3.2;
  warm.shadow.normalBias=.019;
  warm.shadow.camera.near=.36; warm.shadow.camera.far=8.6;
  const candle=new T.PointLight(0xffbc84,4.1,5.65,1.55);
  candle.position.set(0,TABLE.top+.86,0);
  // A faint reflection only while handling glass. No light fixture above the cabinet.
  const bounce=new T.PointLight(0xd8ebff,0,5.7,1.75);
  bounce.position.set(SPOTS.mix.x-1.4,3.46,BAR.front+.57);
  root.add(hemi,moon,moon.target,warm,warm.target,candle,bounce);

  const dust=new T.BufferGeometry();
  const positions=new Float32Array(68*3);
  for(let i=0;i<68;i++){
    positions[i*3]=(random()-.5)*4;
    positions[i*3+1]=1.9+random()*2.8;
    positions[i*3+2]=(random()-.5)*4;
  }
  dust.setAttribute("position",new T.BufferAttribute(positions,3));
  const motes=new T.Points(dust,new T.PointsMaterial({size:.016,map:haloMap,color:0xffe7ac,transparent:true,opacity:.36,depthWrite:false,blending:T.AdditiveBlending}));
  root.add(motes);
  let power = 1;
  return { root, sky, counter, dealer,
    setQuality(size, anisotropy, low) {
      winter.setSnowBudget(low);
      // Release the old depth target before a preset change. The light, hall
      // and moving objects stay alive while the player is looking around.
      const shadow = warm.shadow;
      if (size !== shadow.mapSize.x) {
        shadow.map?.dispose();
        shadow.map = null;
        if (size > 0) shadow.mapSize.setScalar(size);
      }
      warm.castShadow = size > 0;
      underTable.visible = !warm.castShadow;
      shadow.radius = Math.max(1.5, 3.2 * size / 2048);
      shadow.normalBias = size < 2048 ? .025 : .014;
      for (const map of obliqueMaps) {
        if (map.anisotropy === anisotropy) continue;
        map.anisotropy = anisotropy;
        map.needsUpdate = true;
      }
    },
    update(now,dt,mixing,active) {
      const t=now*.001;
      winter.update(t,dt,active);
      decor.update(t,dt,active);
      power += (Number(active(MAIN_SWITCH.id)) - power) * (1 - Math.exp(-12 * dt));
      warm.intensity = 45 * power;
      hemi.intensity = .4 + .29 * power;
      pendantGlow.material.opacity = .33 * power;
      diffuser.color.setScalar(.022 + power * .978);
      lampPower.value = power;
      shaft.visible = motes.visible = power > .003;
      motes.material.opacity = power * .36;
      bounce.intensity+=((mixing?8.6:0)-bounce.intensity)*(1-Math.exp(-7*dt));
      panel.emissiveIntensity=.08+.069*bounce.intensity;
      candle.intensity=4.03+.22*Math.sin(7*t)+.11*Math.cos(11*t);
      tips.forEach((tip,i)=>{
        tip.rotation.z=.09*Math.sin(t*6.7+i*2)+.071*Math.cos(t*10.1+i);
        tip.scale.y=.88+.12*Math.cos(t*7.3+i*2)+.04*Math.sin(t*17+i);
      });
      flames.forEach((f,i)=>f.material.opacity=.385+.074*Math.cos(t*6.5+i*2));
      motes.rotation.y=t*.038;
      motes.position.y=.052*Math.sin(t*.9);
    },
  };
}

function makeChairGeometry(clay: (c: number, r?: number, m?: number) => T.MeshStandardMaterial, cube: T.BufferGeometry, cylinder: T.BufferGeometry, ball: T.BufferGeometry) {
  const chair = new T.Group();
  const walnut = clay(0x49322b, .7), dark = clay(0x36292c, .75), red = clay(0x612836, .85), brass = clay(0xba9860, .38, .5);
  // A single hide texture is shared by the chair prototype and its clones.
  const hide = texture(256,256,ctx=>{
    const rng=seeded(867);
    ctx.fillStyle="#491f29"; ctx.fillRect(0,0,256,256);
    wash(ctx,118,90,160,150,"#a24b53d0");
    for (let i=0;i<4600;i++) {
      ctx.fillStyle=rng()>.5 ? "#180e173a" : "#eba29623";
      ctx.fillRect(rng()*256,rng()*256,1+rng()*1.3,.8);
    }
    for (let x=-256;x<512;x+=64) {
      for(const slope of [-1,1]) {
        ctx.lineWidth=3;
        ctx.strokeStyle="#210d19a6";ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x+256*slope,256);ctx.stroke();
        ctx.lineWidth=1.2;
        ctx.strokeStyle="#e89a7f50";ctx.beginPath();ctx.moveTo(x+2,0);ctx.lineTo(x+256*slope+2,256);ctx.stroke();
      }
    }
    for(let y=32;y<256;y+=32)for(let x=y%64;x<256;x+=64)wash(ctx,x,y,9,9,"#210b12cb");
    ctx.setLineDash([3,3]);ctx.strokeStyle="#f1c28e84";ctx.strokeRect(15,15,226,226);
  });
  const leather = new T.MeshStandardMaterial({map:hide, roughness:.58, bumpMap:hide, bumpScale:.008});
  const add = (shape: T.BufferGeometry, mat: T.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
    const m = new T.Mesh(shape, mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz); chair.add(m); return m;
  };
  // Turned legs, a rolled edge on the leather and brass upholstery nails.
  const leg = new T.LatheGeometry([[.049,0],[.055,.023],[.054,.052],[.039,.067],
    [.043,.195],[.062,.265],[.065,.31],[.058,.33],[.063,.37]].map(([r,y])=>new T.Vector2(r,y)),10);
  const cushion = new RoundedBoxGeometry(.94,.14,.81,1,.063);
  const backrest = new RoundedBoxGeometry(.78,.71,.138,1,.067);
  const stud = new T.SphereGeometry(1,6,4);
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) add(leg, walnut, side * .4, 0, end * .32, 1,1,1);
    add(cylinder, dark,side*.4,.217,0,.026,.66,.026).rotation.x=pi/2;
    for(let i=0;i<6;i++) add(stud,brass,side*.32,.727+i*.105,-.243,.015,.015,.007);
    add(cylinder, brass,side*.44,1.41,-.38,.083,.034,.083);
    add(cube, walnut, side * .44, .92, -.38, .1, 1.08, .12);
    add(ball, brass, side * .44, 1.5, -.38, .07, .07, .07);
  }
  add(cube, dark, 0, .43, 0, 1.0, .14, .86);
  add(cushion, leather, 0, .512, .02, 1, 1, 1);
  add(cube, walnut, 0, .98, -.4, .88, .82, .1);
  add(backrest, leather, 0, .99, -.31, 1,1,1);
  add(cube, red, 0, 1.44, -.38, .16, .16, .15).rotation.z = pi / 4;
  add(cube, brass, 0, 1.44, -.38, .2, .2, .07).rotation.z = pi / 4;
  return batch(chair);
}
