import * as THREE from "three";

type Paint = CanvasRenderingContext2D;
type Random = () => number;
const pi = Math.PI;

function texture(w: number, h: number, paint: (ctx: Paint) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  paint(canvas.getContext("2d")!);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function wash(ctx: Paint, x: number, y: number, rx: number, ry: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const light = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  light.addColorStop(0, color);
  light.addColorStop(1, color.slice(0, 7) + "00");
  ctx.fillStyle = light;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

// Paint the grain, worn bevels and iron nails once, with a fixed seed so a
// reconnect never changes the room. One texture is shared by all four walls.
function boards(ctx: Paint, width: number, height: number, size: number, random: Random) {
  ctx.fillStyle = "#101925";
  ctx.fillRect(0, 0, width, height);
  for (let y = 0; y < height; y += size) {
    for (let x = -random() * 280; x < width;) {
      const length = 215 + random() * 220;
      const light = random() * 12 + 27;
      ctx.fillStyle = `hsl(${205 + random() * 10} 16% ${light}%)`;
      ctx.fillRect(x, y, length - 2, size - 2);
      ctx.fillStyle = "#c4ddf563";
      ctx.fillRect(x + 1, y, length - 4, 1.5);
      ctx.fillStyle = "#0d182878";
      ctx.fillRect(x, y + size - 5, length - 2, 3);
      for (let i = 0; i < 21; i++) {
        const a = x + random() * (length - 24), b = y + 3 + random() * (size - 9);
        const w = Math.min(x + length - a - 3, 20 + random() * 130);
        ctx.fillStyle = random() > .45 ? "#08152150" : "#e6decd30";
        ctx.beginPath();
        ctx.moveTo(a, b);
        ctx.quadraticCurveTo(a + w * .3, b - 3, a + w, b);
        ctx.quadraticCurveTo(a + w * .5, b + random() * 2, a, b);
        ctx.fill();
      }
      for (const px of [x + 7, x + length - 9]) {
        ctx.fillStyle = "#111d25";
        ctx.fillRect(px, y + 7, 3, 3);
        ctx.fillRect(px, y + size - 12, 3, 3);
      }
      x += length;
    }
  }
}

function floorMap(random: Random) {
  return texture(1536, 1536, ctx => {
    boards(ctx, 1536, 1536, 42, random);
    ctx.translate(768, 768);
    ctx.scale(96, 96);
    ctx.fillStyle = "#07152589";
    ctx.fillRect(-8, -8, 16, 16);
    // A pool of lamplight around the players, contact shadow under the table.
    wash(ctx, 0, 0, 6, 6, "#85b9e04e");
    wash(ctx, 0, .1, 3.55, 3.55, "#070f19fa");
    for (let i = 0; i < 4; i++) {
      for (const x of [-3.85, 3.85]) wash(ctx, x, -5.4, 2.15, 2.3, "#ffab557a");
      wash(ctx, 0, -6.16, 7, .58, "#091525ec");
      ctx.rotate(pi / 2);
    }
    wash(ctx, 0, 5.36, 2.45, 2.15, "#ff7c22d4");
    // Projected panes of moonlight from the north window.
    ctx.save();
    ctx.transform(1, 0, -.24, 1, 0, -6);
    wash(ctx, 0, .82, 2.25, 2.8, "#84b3ed8a");
    for (let row = 0; row < 5; row++) {
      ctx.fillStyle = `rgba(180,217,250,${.28 - row * .05})`;
      for (let x = -1.28; x < 1.2; x += .64) ctx.fillRect(x, .15 + row * .53, .56, .45);
    }
    ctx.restore();
    for (let i = 0; i < 4; i++) {
      const edge = ctx.createLinearGradient(0, -8, 0, -5.5);
      edge.addColorStop(0, "#0b1522");
      edge.addColorStop(.56, "#0b152280");
      edge.addColorStop(1, "#0b152200");
      ctx.fillStyle = edge;
      ctx.fillRect(-8, -8, 16, 2.5);
      ctx.rotate(pi / 2);
    }
  });
}

function moonWindow(random: Random) {
  return texture(384, 512, ctx => {
    ctx.beginPath();
    ctx.arc(192, 192, 191, pi, 2 * pi);
    ctx.lineTo(383, 512);
    ctx.lineTo(1, 512);
    ctx.clip();
    const sky = ctx.createLinearGradient(0, 0, 0, 512);
    sky.addColorStop(0, "#132d55");
    sky.addColorStop(.58, "#669cd3");
    sky.addColorStop(1, "#b7dafa");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 384, 512);
    wash(ctx, 235, 138, 181, 190, "#e0f4ffd2");
    ctx.fillStyle = "#f6fbff";
    for (let i = 0; i < 65; i++) ctx.fillRect(random() * 384, random() * 290, 2, 2);
    ctx.beginPath();
    ctx.arc(235, 138, 50, 0, 2 * pi);
    ctx.fill();
    for (let layer = 0; layer < 3; layer++) {
      ctx.fillStyle = ["#3b6489", "#254561", "#122b42"][layer];
      for (let x = -16; x < 405; x += 9 + random() * 22) {
        const y = 205 + 53 * layer + random() * 110;
        for (let n = 0; n < 9; n++) {
          const w = 8 + n * 3.5;
          ctx.beginPath();
          ctx.moveTo(x, y + n * 24);
          ctx.lineTo(x - w, y + n * 24 + 50);
          ctx.lineTo(x + w, y + n * 24 + 50);
          ctx.fill();
        }
      }
    }
    ctx.strokeStyle = "#0b2531dc";
    ctx.lineWidth = 5;
    for (let x = -460; x < 850; x += 90) {
      for (const dx of [-405, 405]) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + dx, 512);
        ctx.stroke();
      }
    }
    ctx.fillStyle = "#112332";
    for (const x of [88, 184, 280]) ctx.fillRect(x, 0, 14, 512);
    ctx.fillRect(0, 386, 384, 10);
  });
}

function pennant() {
  return texture(192, 320, ctx => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(192, 0);
    ctx.lineTo(192, 270);
    ctx.lineTo(96, 320);
    ctx.lineTo(0, 270);
    ctx.closePath();
    ctx.save();
    ctx.clip();
    const folds = ctx.createLinearGradient(0, 0, 192, 0);
    ["#651424", "#b83739", "#711123", "#a62b31", "#601123"].forEach((c, i) => folds.addColorStop(i / 4, c));
    ctx.fillStyle = folds;
    ctx.fillRect(0, 0, 192, 320);
    ctx.strokeStyle = "#f4b355";
    ctx.lineWidth = 14;
    ctx.stroke();
    ctx.restore();
    ctx.translate(96, 154);
    ctx.fillStyle = "#ffd474";
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -109);
      ctx.lineTo(22, -40);
      ctx.lineTo(55, 0);
      ctx.lineTo(22, 40);
      ctx.lineTo(0, 109);
      ctx.lineTo(-22, 40);
      ctx.lineTo(-55, 0);
      ctx.lineTo(-22, -40);
      ctx.fill();
      ctx.scale(.62, .62);
      ctx.fillStyle = i % 2 ? "#ffd474" : "#92172e";
    }
  });
}

/** Interior-facing geometry is built along +Z, then rotated as a unit per wall. */
export function makeInn(): THREE.Group {
  let seed = 197713;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const inn = new THREE.Group();
  const lit = new THREE.MeshLambertMaterial({ vertexColors: true });
  const bright = new THREE.MeshBasicMaterial({ vertexColors: true });
  const wood = new THREE.MeshBasicMaterial({ map: texture(1024, 512, ctx => {
    ctx.translate(0, 512);
    ctx.rotate(-pi / 2);
    boards(ctx, 512, 1024, 42, random);
    ctx.fillStyle = "#0b18278c";
    ctx.fillRect(0, 0, 512, 1024);
    wash(ctx, 250, 512, 246, 212, "#84baf071");
    for (const y of [197, 827]) wash(ctx, 165, y, 170, 135, "#ff9b468c");
  }) });
  const glass = new THREE.MeshBasicMaterial({ map: moonWindow(random), alphaTest: .5 });
  const banner = new THREE.MeshBasicMaterial({ map: pennant(), alphaTest: .5 });
  const soft = texture(128, 128, ctx => wash(ctx, 64, 64, 64, 64, "#fffffffe"));
  const shade = new THREE.MeshBasicMaterial({
    map: soft, color: 0x060c16, transparent: true, opacity: .9, depthWrite: false,
  });
  const halo = new THREE.MeshBasicMaterial({
    map: soft,
    vertexColors: true, transparent: true, opacity: .38, blending: THREE.AdditiveBlending, depthWrite: false,
  });

  // Reuse each colored primitive. The scene builder batches by material per wall.
  const cube = new THREE.BoxGeometry();
  const cylinder = new THREE.CylinderGeometry(1, 1, 1, 10);
  const plane = new THREE.PlaneGeometry();
  const cone = new THREE.CylinderGeometry(.39, 1, 1, 8);
  const gem = new THREE.OctahedronGeometry();
  const bucket = new THREE.CylinderGeometry(.87, 1, 1, 10);
  const bottle = new THREE.LatheGeometry([
    [0, 0], [.11, 0], [.12, .045], [.12, .29], [.055, .37], [.05, .48], [.067, .5], [.067, .54], [0, .54],
  ].map(([x, y]) => new THREE.Vector2(x, y)), 8);
  const painted = new Map<string, THREE.BufferGeometry>();
  function tint(shape: THREE.BufferGeometry, color: number) {
    const key = shape.id + "/" + color;
    let geo = painted.get(key);
    if (!geo) {
      geo = shape.clone();
      const rgb = new THREE.Color(color);
      const colors = new Float32Array(geo.attributes.position.count * 3);
      for (let i = 0; i < colors.length; i += 3) rgb.toArray(colors, i);
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      painted.set(key, geo);
    }
    return geo;
  }
  function mesh(parent: THREE.Group, shape: THREE.BufferGeometry, mat: THREE.Material,
    x: number, y: number, z: number, w: number, h: number, d = 1) {
    const obj = new THREE.Mesh(shape, mat);
    obj.position.set(x, y, z);
    obj.scale.set(w, h, d);
    parent.add(obj);
    return obj;
  }
  function block(parent: THREE.Group, color: number, x: number, y: number, z: number,
    w: number, h: number, d: number, tilt = 0, mat: THREE.Material = lit) {
    const m = mesh(parent, tint(cube, color), mat, x, y, z, w, h, d);
    m.rotation.z = tilt;
    return m;
  }
  function round(parent: THREE.Group, color: number, x: number, y: number, z: number,
    r: number, h: number, shape: THREE.BufferGeometry = cylinder, mat: THREE.Material = lit) {
    return mesh(parent, tint(shape, color), mat, x, y, z, r, h, r);
  }
  function glow(group: THREE.Group, x: number, y: number, z: number, size: number, color = 0xff952d) {
    mesh(group, tint(plane, color), halo, x, y, z, size, size);
  }
  function shadow(group: THREE.Group, x: number, z: number, w: number, d: number) {
    mesh(group, plane, shade, x, .012, z, w, d).rotation.x = -pi / 2;
  }
  const brass = 0xba9966, timber = 0x3d414a, dark = 0x18202d, honey = 0x746655;
  mesh(inn, tint(plane, 0x0b1522), bright, 0, -.025, 0, 36, 36).rotation.x = -pi / 2;
  mesh(inn, plane, new THREE.MeshBasicMaterial({ map: floorMap(random) }), 0, 0, 0, 16, 16).rotation.x = -pi / 2;

  function lantern(wall: THREE.Group, x: number) {
    const y = 1.96, z = .59;
    block(wall, dark, x, y + .85, .42, .13, .13, .82);
    round(wall, brass, x, y + .63, z, .035, .44);
    round(wall, 0xffc04b, x, y, z, .205, .54, cylinder, bright);
    round(wall, 0x89431a, x, y + .39, z, .31, .22, cone);
    for (const side of [-1, 1]) {
      round(wall, 0x35191b, x, y + side * .27, z, .27, .075);
      round(wall, brass, x, y + side * .22, z, .24, .03);
      block(wall, dark, x + side * .155, y, z + .137, .035, .55, .037);
      block(wall, 0x7d3612, x, y, z + .215, .019, .55, .015, side * .59);
    }
    glow(wall, x, y, z + .25, 1.85);
    glow(wall, x, y, z + .26, .84, 0xffdb76);
  }

  function candle(wall: THREE.Group, x: number, y: number, z: number, size: number) {
    round(wall, 0xffd48b, x, y + size / 2, z, .072, size);
    round(wall, 0xffdf69, x, y + size + .112, z, .07, .134, gem, bright);
    glow(wall, x, y + size + .1, z + .085, .76);
  }

  function barrel(wall: THREE.Group, x: number, z: number, s: number) {
    shadow(wall, x, z, 1.68 * s, 1.52 * s);
    for (const side of [-1, 1]) {
      const half = round(wall, side === 1 ? 0x776457 : 0x5c5251, x, s * (.58 + side * .29), z, .507 * s, .58 * s, bucket);
      if (side < 0) half.rotation.x = pi;
      round(wall, 0x242c37, x, s * (.58 + side * .4), z, .48 * s, .109 * s);
      round(wall, 0x746353, x, s * (.594 + side * .431), z, .483 * s, .017 * s);
    }
    round(wall, dark, x, s * .58, z, .526 * s, .064 * s);
    round(wall, 0x906e4f, x, s * 1.16, z, .425 * s, .045 * s);
    for (const offset of [-.17, .17]) block(wall, timber, x + offset * s, s * 1.185, z, .018, .014, .71 * s);
  }

  const drinks = [0x298269, 0x8a3e41, 0xb36322, 0x457f87, 0x526c34];
  function shelf(wall: THREE.Group, x: number, y: number, width: number) {
    block(wall, timber, x, y, .29, width, .128, .57);
    block(wall, honey, x, y + .015, .58, width, .05, .025);
    for (let i = x - width / 2 + .19; i < x + width / 2 - .1; i += .332) {
      if (random() < .14) continue;
      const h = .7 + random() * .53, z = .25 + random() * .12;
      const color = drinks[Math.floor(random() * drinks.length)];
      round(wall, color, i, y + .065, z, 1, h, bottle);
      round(wall, brass, i, y + .065 + .56 * h, z, .055, .065);
      if (random() > .48) round(wall, 0xe5b56c, i, y + .065 + .17 * h, z, .123, .121 * h);
    }
  }

  function sign(wall: THREE.Group, x: number, y: number, z = .22) {
    block(wall, brass, x, y + .85, z, 1.29, .075, .085);
    mesh(wall, plane, banner, x, y, z + .015, 1.02, 1.68);
    for (const side of [-1, 1]) round(wall, brass, x + side * .65, y + .85, z, .095, .1, gem);
  }

  function ivy(wall: THREE.Group, x: number, y: number) {
    for (let i = 0; i < 22; i++) {
      const side = i % 2 ? 1 : -1;
      const leaf = mesh(wall, tint(gem, [0x305639, 0x3c6035, 0x6c803b, 0x748a42][i % 4]), lit,
        x + side * (.08 + random() * .12), y - i * .075, .33 + random() * .09,
        .094 + random() * .05, .18, .09);
      leaf.rotation.z = side * (.09 + random() * .98);
      leaf.rotation.x = -.25;
    }
  }

  function windowFrame(wall: THREE.Group, x: number, width: number) {
    const r = width / 2, y = .52, spring = y + width * 5 / 6;
    mesh(wall, plane, glass, x, y + width * 2 / 3, .095, width, width * 4 / 3);
    block(wall, 0x465b73, x, y - .08, .27, width + .65, .16, .52);
    block(wall, 0x9cccf6, x, y + .009, .18, width - .05, .02, .31, 0, bright);
    const stone = [0x484956, 0x60636a, 0x424a54, 0x626166];
    for (const side of [-1, 1]) for (let i = 0; i < 5; i++) {
      block(wall, stone[i % 4], x + side * (r + .105), y + (i + .5) * width / 6, .144, .264, width / 6 - .016, .28);
    }
    for (let i = 0; i < 13; i++) {
      const a = (i + .5) * pi / 13;
      block(wall, stone[i % 4], x + (r + .09) * Math.cos(a), spring + (r + .09) * Math.sin(a),
        .15, pi * (r + .044) / 13, i === 6 ? .41 : .288, .315, a - pi / 2);
    }
    glow(wall, x, y + .3, .33, width, 0x589fea);
  }

  function hearth(wall: THREE.Group) {
    shadow(wall, 0, .56, 4.6, 1.55);
    block(wall, 0x503133, 0, 2.38, .115, 2.54, 4.76, .23);
    block(wall, 0x230f14, 0, .88, .24, 2.07, 1.76, .15);
    block(wall, 0x826257, 0, .115, .395, 3.5, .23, .78);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        block(wall, i % 2 ? 0x774c37 : 0x955e40, side * 1.14, .38 + i * .323, .32, i % 2 ? .59 : .49, .295, .57);
      }
      block(wall, 0xff792c, side * .855, .78, .365, .04, .99, .17, 0, bright);
      candle(wall, side * 1.25, 1.92, .34, .27);
      candle(wall, side * 1.04, 1.92, .48, .41);
      round(wall, 0x73381a, 0, .365, .53, .145, 1.52).rotation.z = pi / 2 + side * .12;
    }
    block(wall, 0x3d1c16, 0, 1.787, .362, 3.25, .236, .724);
    block(wall, 0xc07336, 0, 1.876, .726, 3.24, .064, .02);
    sign(wall, 0, 3.165, .335);
    for (let i = -3; i <= 3; i++) {
      const h = .2 + random() * .3;
      round(wall, 0xff681d, i * .19, .43 + h * .69, .53, .185, h * 1.27, gem, bright).rotation.z = random() * .6 - .3;
      round(wall, 0xffcd3b, i * .19, .45 + h * .42, .6, .135, h, gem, bright);
    }
    glow(wall, 0, .61, .74, 2.54, 0xff681c);
    glow(wall, 0, .64, .75, 1.38, 0xffaf20);
  }

  for (const [side, angle] of [["north", 0], ["east", -pi / 2], ["south", pi], ["west", pi / 2]] as const) {
    const wall = new THREE.Group();
    wall.userData.wall = side;
    wall.rotation.y = angle;
    wall.position.set(-6.3 * Math.sin(angle), 0, -6.3 * Math.cos(angle));
    inn.add(wall);
    mesh(wall, plane, wood, 0, 3, 0, 12.6, 6);
    for (const y of [.245, 3.84, 5.79]) {
      block(wall, timber, 0, y, .077, 12.57, .337, .154);
      block(wall, honey, 0, y + .147, .162, 12.59, .052, .052);
    }
    for (const dir of [-1, 1]) {
      for (const x of [1.7, 3.85, 6.09]) {
        block(wall, timber, dir * x, 3, .17, .319, 6, .34);
        block(wall, 0x5c6067, dir * x - .118, 3, .34, .034, 5.93, .026);
        block(wall, 0x272b36, dir * x, .268, .18, .418, .536, .36);
        block(wall, brass, dir * x, .55, .18, .404, .05, .372);
      }
      block(wall, timber, dir * 2.36, 3.34, .224, .231, 1.64, .225, -dir * .88);
      lantern(wall, dir * 3.85);
      if (dir > 0) {
        barrel(wall, 5.32, .703, 1.04);
        candle(wall, dir * 5.32, 1.235, .78, .39);
        candle(wall, dir * 5.13, 1.235, .67, .238);
      } else barrel(wall, dir * 4.50, .91, .74);
      sign(wall, dir * 4.96, 2.78);
      if (side === "west") windowFrame(wall, dir * 2.78, 1.48);
      else {
        shadow(wall, dir * 2.78, .33, 2.68, .96);
        shelf(wall, dir * 2.78, .75, 1.82);
        shelf(wall, dir * 2.78, 1.61, 1.82);
        block(wall, honey, dir * 2.78, .363, .25, 1.72, .65, .41);
      }
    }
    if (side === "north") {
      windowFrame(wall, 0, 2.56);
      ivy(wall, -1.52, 4.08);
      ivy(wall, 1.45, 4.35);
    }
    if (side === "south") hearth(wall);
    if (side === "east") {
      shadow(wall, 0, .62, 4.55, 1.22);
      shelf(wall, 0, 1.392, 2.95);
      shelf(wall, 0, 2.31, 2.95);
      block(wall, 0x6e3421, 0, .54, .335, 3.03, 1.08, .67);
      block(wall, honey, 0, 1.11, .395, 3.25, .152, .79);
      for (let i = -3; i <= 3; i++) block(wall, 0x472217, i * .45, .55, .69, .074, .97, .06);
      candle(wall, 1.27, 1.2, .59, .418);
      candle(wall, -1.39, 1.2, .6, .354);
    }
    if (side === "west") {
      sign(wall, 0, 2.34);
      for (const dir of [-1, 1]) {
        barrel(wall, dir * 1.12, .37, .71);
        block(wall, brass, dir * .56, 1.88, .175, .07, 1.94, .08, dir * .52);
      }
    }
  }
  return inn;
}
