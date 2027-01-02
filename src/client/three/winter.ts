import * as T from "three";
import { FIXTURES, type Fixture } from "../../shared/fixtures";
import { ROOM } from "../../shared/floorPlan";
import { batch } from "./batch";

type Random = () => number;
const tau = Math.PI * 2;
const { sin, cos } = Math;
const { smoothstep } = T.MathUtils;

function paint(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  draw(canvas.getContext("2d")!);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return map;
}

/** A pine atlas for the valley. Each crown is a different cutout, with
 * charcoal undergrowth and blue highlights carried by the same texture. */
function pineAtlas(random: Random) {
  return paint(512, 256, ctx => {
    for (let k = 0; k < 4; k++) {
      ctx.save(); ctx.translate(64 + 128*k, 4);
      ctx.fillStyle = "#030303"; ctx.fillRect(-1, 0, 2, 248);
      for (let i = 0; i < 108; i++) {
        const t = 1-i/108, y = t*195;
        const x = (i%2 ? 1 : -1) * (2+49*t**.8) * (.4+.62*random());
        const tip = y + Math.abs(x)*(.26+.47*random());
        const value = Math.round((20+random()*85) * (1.3-.58*t) * (x>0?.53:1));
        ctx.lineCap = "round";
        for (let j = 0; j < 2; j++) {
          ctx.strokeStyle = j ? `rgb(${value},${value},${value})` : "#020202";
          ctx.lineWidth = j ? .84+t*2 : 1.5+t*5;
          ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(x*.78,tip-1.5); ctx.lineTo(x,tip-3); ctx.stroke();
          for (let n=0; n<13; n++) {
            const f=n/13, a=x*f, b=y+(tip-y)*f;
            ctx.beginPath(); ctx.moveTo(a,b); ctx.lineTo(a+x*.13,b+(j?-3:6+random()*15)*t); ctx.stroke();
          }
        }
      }
      ctx.restore();
    }
  });
}

// Keep the hall's short far plane and its depth precision. The valley
// occupies a separate, narrow depth interval behind every indoor surface.
function beyond(mat: T.MeshBasicMaterial) {
  mat.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace("#include <project_vertex>", `
      #include <project_vertex>
      gl_Position.z = gl_Position.w - .022;
    `);
    if (mat.map) shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", `
      diffuseColor.rgb = vColor.rgb + diffuseColor.r * vec3(.28,.48,.72) * vColor.a;
    `);
  };
  return mat;
}

function winterWood(random: Random) {
  const root = new T.Group();
  const sky = new T.Mesh(new T.SphereGeometry(1, 36, 20), new T.ShaderMaterial({
    side: T.BackSide, depthWrite: false,
    vertexShader: `
      varying vec3 direction;
      void main() {
        direction = position;
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
        gl_Position = p.xyww;
      }`,
    fragmentShader: `
      varying vec3 direction;
      float grain(vec2 x) {
        vec3 p = fract(x.xyx*vec3(.1031,.103,.0973));
        p += dot(p,p.yzx+33.33);
        return fract((p.x+p.y)*p.z);
      }
      float mist(vec2 p) {
        vec2 i=floor(p), f=smoothstep(0.,1.,fract(p));
        return mix(mix(grain(i),grain(i+vec2(1,0)),f.x),
                   mix(grain(i+vec2(0,1)),grain(i+1.),f.x),f.y);
      }
      void main() {
        vec3 ray = normalize(direction);
        float moon = length(ray - normalize(vec3(.046,.162,1.)));
        vec2 p = vec2(7.*(ray.x+ray.z),32.*ray.y);
        float haze = .55*mist(p)+.27*mist(2.12*p)+.12*mist(4.3*p)+.06*mist(10.*p);
        vec3 color = mix(vec3(.085,.194,.36),vec3(.001,.004,.014),smoothstep(-.08,.27,ray.y+.07*(haze-.5)));
        color += vec3(.19,.32,.54)*exp(-moon*6.) + vec3(.17,.26,.33)*exp(-moon*23.);
        float maria = .56*mist(98.*ray.xy)+.44*mist(220.*ray.xy);
        color += vec3(.79,.84,.92)*(.62+.43*maria)*(1.-smoothstep(.034,.036,moon));
        color = mix(color,vec3(.027,.051,.088),.56*smoothstep(.48,.78,haze));
        gl_FragColor = vec4(color, 1.);
        #include <colorspace_fragment>
      }`,
  }));
  sky.frustumCulled = false;
  sky.renderOrder = 3;
  root.add(sky);

  // Offset the folds of each ridge so the skyline stays coherent from any
  // window, including oblique views. The lower valleys fill with blue mist.
  const terrain: number[] = [], colors: number[] = [], indices: number[] = [];
  const crowns: number[] = [], uv: number[] = [], rgba: number[] = [], index: number[] = [];
  const c = new T.Color(), shade = new T.Color();
  const fog = new T.Color(0x6c9ccc), dark = new T.Color(0x010612);
  const snow = new T.Color(0x91b6de);
  const forestRings = [43, 62, 87, 120, 165, 234];
  for (const [level, radius] of [...forestRings,360,535].entries()) {
    const rock = level >= forestRings.length;
    const mist = [0,.016,.045,.101,.16,.23,.31,.49][level];
    const offset = level * 8.65;
    const crest = (a: number) => {
      const t = a + offset;
      const long = sin(5*t) + .64*sin(11*t) + .27*cos(17*t) + .13*cos(33*t) + .045*sin(81*t);
      const height = [-29,-28,-27,-24,-21,-17,.031*radius,.062*radius][level];
      return height + (rock ? .055*radius : 4.6+level*.87)*long;
    };
    const cloud = (a:number,y:number) => {
      const offsetY = y + 22 + 3.2*sin(a*5+offset) + 1.2*cos(a*14+offset) + .53*cos(33*a);
      return .23*(1-smoothstep(Math.abs(offsetY),0,8))*(.56+.44*sin(8*a+offset));
    };
    const base = terrain.length / 3;
    const n = rock ? 560 : 176;
    const rows = rock ? 14 : 6;
    for (let j=0; j<=rows; j++) {
      const t = j/rows;
      for (let i=0; i<=n; i++) {
        const angle = tau*i/n, a = angle + t*(rock?.13:.065);
        const roughness = sin(127*a+offset) + .4*sin(183*a+offset) + .27*cos(251*a) + .22*sin(287*angle+.2*j);
        const r = radius * (1-.19*t+.022*roughness);
        const y = crest(a) - radius*t*(rock?.28:.32) + (rock ? .010*radius : .51)*roughness;
        terrain.push(cos(angle)*r, y, sin(angle)*r);
        const haze = mist + (rock ? .33 : .066)*smoothstep(t,.04,.55) + cloud(a,y);
        c.copy(dark).lerp(fog,haze);
        if (rock) {
          const ridge = crest(a+.009) - crest(a-.009) - .012*r*cos(127*a);
          const frost = smoothstep(y/r+.03*roughness,-.034,.11) * smoothstep(-ridge/r,-.012,.005);
          c.lerp(snow, .54*frost);
        }
        c.toArray(colors, colors.length);
        if (i && j) {
          const p = base+j*(n+1)+i;
          indices.push(p-n-2,p-1,p, p,p-n-1,p-n-2);
        }
      }
    }
    if (rock) continue;
    for (let i=0; i<radius*33; i++) {
      const a = i/radius * tau/33;
      const rise = random()**1.45;
      const r = radius * (.96 - rise*.17);
      const x = cos(a)*r, z = sin(a)*r;
      const y = crest(a+rise*.065) - rise * radius*.29 - 1;
      const h = (6 + random()*6) * (.97-.065*level), half = h*(.155+random()*.11);
      const dx = sin(a)*half, dz = -cos(a)*half;
      const p = crowns.length/3;
      crowns.push(x-dx,y,z-dz, x+dx,y,z+dz, x+dx,y+h,z+dz, x-dx,y+h,z-dz);
      index.push(p,p+1,p+2,p,p+2,p+3);
      const u = Math.floor(random()*4)*.25;
      uv.push(u,0,u+.25,0,u+.25,1,u,1);
      const baseMist = mist*.9 + .12*rise*rise;
      const powder = (.41 + 2.2*random())*(1-level*.12);
      for (const top of [false,true]) {
        const haze = baseMist + cloud(a,top ? y+h : y) + (top ? 0 : .043);
        shade.copy(dark).lerp(fog,haze);
        for (let j=0; j<2; j++) rgba.push(shade.r,shade.g,shade.b,top ? powder : .04);
      }
    }
  }
  const ranges = new T.BufferGeometry();
  ranges.setAttribute("position", new T.Float32BufferAttribute(terrain, 3));
  ranges.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  ranges.setIndex(indices);
  const ridges = new T.Mesh(ranges, beyond(new T.MeshBasicMaterial({
    vertexColors: true, side: T.DoubleSide, fog: false, toneMapped: false,
  })));
  const forest = new T.BufferGeometry();
  forest.setAttribute("position", new T.Float32BufferAttribute(crowns, 3));
  forest.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  forest.setAttribute("color", new T.Float32BufferAttribute(rgba, 4));
  forest.setIndex(index);
  const trees = new T.Mesh(forest, beyond(new T.MeshBasicMaterial({
    map: pineAtlas(random), vertexColors: true, alphaTest: .36, side: T.DoubleSide, toneMapped: false, fog: false,
  })));
  root.add(trees,ridges);
  return root;
}

/** Snow drifts through a world-space volume. The vertex shader wraps flakes
 * beyond the treeline, leaving a dry cavity the exact size of the tavern. */
function blizzard(random: Random) {
  const time = { value: 0 }, pixels = { value: 1 };
  const size = new T.Vector2();
  function flakes(portal?: Fixture) {
    const count = portal ? 34 : 29000;
    const shape = new T.BufferGeometry();
    const seeds = Float32Array.from({ length: count * 3 }, random);
    shape.setAttribute("position", new T.BufferAttribute(seeds, 3));
    const opening = { value: 0 };
    const mat = new T.ShaderMaterial({
      transparent: true, depthWrite: false,
      defines: portal ? { INDOOR: 1 } : {},
      uniforms: {
        time, pixels, opening,
        walls: { value: new T.Vector4(ROOM.west, ROOM.north, ROOM.east, ROOM.south) },
        aperture: { value: new T.Vector2(portal?.width, portal?.height) },
      },
      vertexShader: `
        uniform float time, pixels, opening;
        uniform vec4 walls;
        uniform vec2 aperture;
        varying float alpha;
        varying float blur;
        void main() {
          float seed = position.z * 254.34;
          float size = fract(seed * 13.5);
          float drift = sin(time*1.83 + seed) + .3*cos(time*3.02 + seed*.73);
          float wind = time*1.3 + 1.4*sin(.64*time);
          vec3 p;
          #ifdef INDOOR
            float age = fract(position.y + time*(.46 + size*.34));
            p.x = (position.x-.5) * aperture.x * .79 + .26*age*drift;
            p.y = aperture.y * (.48 + .48*position.z) - 1.4*age - 1.1*age*age;
            p.z = -.26 + age * (1.7 + sin(seed)*.45);
            alpha = smoothstep(.28,.92,opening) * smoothstep(0.,.13,age) * (1.-smoothstep(.45,1.,age));
          #else
            p.x = mod(position.x*62. + wind + .6*drift + time*.24*size,62.) - 31.;
            p.z = mod(position.z*60. + .42*wind + .77*cos(seed+time*1.17),60.) - 26.;
            p.y = mod(position.y*17. - time*(1.64 + 1.36*size) + .19*sin(seed+1.94*time),17.) - 8.;
            float outside = max(max(walls.x-p.x,p.x-walls.z),max(walls.y-p.z,p.z-walls.w));
            alpha = smoothstep(.2,.49,outside) * (1.-smoothstep(7.,16.,outside)) * (1.-smoothstep(6.,8.,abs(p.y)));
          #endif
          vec4 eye = modelViewMatrix * vec4(p,1.);
          float diameter = (.031 + .118*size*size*size) * pixels * projectionMatrix[1][1] / max(.4,-eye.z);
          blur = smoothstep(9.,44.,diameter);
          alpha *= (.5 + .5*size) * (1.-.6*blur) * smoothstep(.3,.9,-eye.z);
          gl_PointSize = clamp(diameter,1.65,34.);
          gl_Position = alpha < .01 ? vec4(2.,2.,2.,1.) : projectionMatrix * eye;
        }`,
      fragmentShader: `
        varying float alpha;
        varying float blur;
        void main() {
          vec2 p = 2.*gl_PointCoord - 1.;
          float radius = length(vec2(p.x + .18*p.y,p.y)*vec2(1.11,1.));
          float powder = 1. - smoothstep(.41 - .4*blur,1.,radius);
          gl_FragColor = vec4(.8,.91,1.,alpha*powder);
          #include <colorspace_fragment>
        }`,
    });
    const cloud = new T.Points(shape, mat);
    if (portal) {
      shape.boundingSphere = new T.Sphere(new T.Vector3(0,portal.height * .5,.7), 3.25);
    } else {
      cloud.frustumCulled = false;
    }
    cloud.renderOrder = portal ? 1 : -1;
    return { cloud, opening };
  }
  const { cloud } = flakes();
  cloud.onBeforeRender = renderer => { pixels.value = renderer.getDrawingBufferSize(size).y * .5; };
  return { cloud, time, flakes };
}

function casements(random: Random) {
  const timber = new T.MeshStandardMaterial({ color: 0x583f32 });
  const oak = new T.MeshStandardMaterial({ color: 0xa97648 });
  const dark = new T.MeshStandardMaterial({ color: 0x261e20 });
  const iron = new T.MeshStandardMaterial({ color: 0x414147, metalness: .52 });
  const gold = new T.MeshStandardMaterial({ color: 0xe7b063, metalness: .47, roughness: .31 });
  const snow = new T.MeshBasicMaterial({ color: 0x9fbdd6, fog: false, toneMapped: false });
  const box = new T.BoxGeometry(), plane = new T.PlaneGeometry();
  const pin = new T.CylinderGeometry(1,1,1,12);
  const round = new T.SphereGeometry(1,8,5);
  const boards = new T.MeshStandardMaterial({
    map: paint(256,512,ctx=>{
      for (let y=0; y<512; y+=32) {
        const g=ctx.createLinearGradient(0,y,0,y+32);
        g.addColorStop(0,"#271e21");g.addColorStop(.1,"#372424");
        g.addColorStop(.82,"#805137");g.addColorStop(.91,"#bb8765");
        g.addColorStop(.96,"#664535");g.addColorStop(1,"#211813");
        ctx.fillStyle=g;ctx.fillRect(0,y,256,32);
        for (let n=0; n<64; n++) {
          ctx.strokeStyle=random()>.55?"#ffc99521":"#250d1444";
          const x=random()*300-130, h=y+random()*32;
          ctx.beginPath();ctx.moveTo(x,h);ctx.quadraticCurveTo(x+82,h+random()*5-2,x+random()*215,h);ctx.stroke();
        }
      }
      const edge=ctx.createLinearGradient(0,0,256,0);
      edge.addColorStop(0,"#000314b8");edge.addColorStop(.18,"#00061414");
      edge.addColorStop(.8,"#00061414");edge.addColorStop(1,"#000314b8");
      ctx.fillStyle=edge;ctx.fillRect(0,0,256,512);
    }),
    roughness:.75,
  });
  function add(parent: T.Group, material: T.Material, x: number, y: number, z: number,
               w: number, h: number, d: number, shape: T.BufferGeometry = box) {
    const mesh = new T.Mesh(shape, material);
    mesh.position.set(x,y,z);
    mesh.scale.set(w,h,d);
    parent.add(mesh);
    return mesh;
  }
  // The doors swing out onto a narrow iron lookout above the drop.
  function balcony() {
    const deck = new T.Group();
    add(deck,iron,0,-.16,-1.23,4,.29,2.52);
    add(deck,snow,0,-.025,-1.55,3.94,.071,1.81);
    for (const x of [-1.89,1.89]) {
      add(deck,iron,x,.75,-2.38,.15,1.54,.15);
      add(deck,gold,x,1.47,-2.38,.19,.11,.19);
      add(deck,iron,x,1.62,-2.38,.114,.121,.114,round);
      add(deck,snow,x,1.69,-2.38,.125,.074,.125,round);
      add(deck,iron,x,1.32,-1.31,.086,.088,2.14);
      add(deck,snow,x,1.366,-1.31,.09,.035,2.14);
      for (let i=0;i<7;i++) add(deck,iron,x,.65,-.16-i*.31,.045,1.32,.045);
    }
    for (let i=-6;i<=6;i++) {
      const x = i*.278;
      add(deck,iron,x,.66,-2.38,.042,1.32,.042);
      add(deck,gold,x,1.15,-2.38,.068,.073,.068);
    }
    for (const y of [.18,1.02,1.32]) add(deck,iron,0,y,-2.38,3.8,.072,.09);
    add(deck,snow,0,1.372,-2.38,3.8,.05,.11);
    return batch(deck,false);
  }
  function build({ width, height }: Fixture) {
    const frame = new T.Group();
    const w = width / 2, h = height / 2;
    for (const side of [-1, 1]) {
      add(frame,timber,side*(w+.082),0,-.06,.164,height,.44);
      add(frame,oak,side*(w+.108),0,.16,.093,height,.054);
      add(frame,gold,side*(w+.046),0,.158,.012,height,.018);
      add(frame,timber,0,side*(h+.08),-.06,width+.33,.16,.44);
      add(frame,gold,0,side*(h+.06),.168,width+.19,.013,.021);
      for (const end of [-1,1]) {
        add(frame,oak,side*(w+.085),end*(h+.079),.19,.16,.16,.036);
        add(frame,gold,side*(w+.085),end*(h+.079),.215,.071,.071,.032).rotation.z = tau/8;
        add(frame,gold,side*w,end*(h-.46),-.19,.035,.22,.035,pin);
      }
    }
    add(frame,oak,0,h+.179,-.01,width+.47,.061,.49);
    add(frame,dark,0,h+.231,-.01,width+.53,.043,.54);
    add(frame,oak,0,-h-.086,-.01,width+.55,.124,.84);
    add(frame,timber,0,-h-.173,.081,width+.39,.053,.53);
    add(frame,gold,0,-h-.118,.414,width+.46,.012,.013);
    for (let x = -w; x < w; x += .17) {
      add(frame,snow,x,-h-.047,-.342,.22,.055 + random()*.045,.127,round);
    }
    const leaves = [-1, 1].map(side => {
      const leaf = new T.Group();
      leaf.position.set(side*w,0,-.19);
      const center = -side*w*.5;
      // A solid core all the way to the jamb. The slats never reveal the
      // view, even at grazing angles or while a neighbouring bay is open.
      add(leaf,dark,center,0,-.033,w,height,.065);
      add(leaf,boards,center,0,.003,w-.19,height-.22,1,plane);
      for (const end of [-1,1]) {
        add(leaf,timber,center+end*(w-.13)/2,0,.029,.126,height-.004,.113);
        add(leaf,timber,center,end*(h-.066),.032,w-.23,.131,.105);
        add(leaf,oak,center,end*(h-.131),.055,w-.235,.024,.022);
        add(leaf,oak,center+end*(w-.253)/2,0,.061,.025,height-.25,.038);
        const length = w*.51, y=end*(h-.47);
        add(leaf,iron,-side*length*.5,y,.096,length,.089,.028);
        add(leaf,iron,-side*length,y,.096,.119,.119,.027).rotation.z=tau/8;
        for (const x of [.08,.4,.67,.98]) add(leaf,gold,-side*x*length,y,.113,.025,.025,.016,round);
        add(leaf,gold,-side*.055,y,.113,.036,.25,.036,pin);
      }
      const handle = -side*(w-.119);
      add(leaf,iron,handle,-.24,.086,.168,.32,.044);
      for (const end of [-1,1]) add(leaf,iron,handle,-.24+.146*end,.086,.116,.116,.044).rotation.z=tau/8;
      add(leaf,gold,handle,-.21,.157,.052,.092,.052,pin).rotation.x = tau/4;
      add(leaf,gold,handle,-.21,.204,.064,.068,.047,round);
      add(leaf,gold,handle,-.34,.213,1,1,1,new T.TorusGeometry(.119,.023,7,24));
      return batch(leaf, false);
    });
    return { frame: batch(frame,false), leaves };
  }
  return { build, balcony };
}

export function winterView() {
  const root = new T.Group();
  root.name = "Winter watchtower";
  let seed = 31;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const valley = winterWood(random);
  const storm = blizzard(random), { build, balcony } = casements(random);
  const apertures = { value: new Float32Array(FIXTURES.filter(f=>f.kind==="window").length) };
  root.add(storm.cloud, valley);
  valley.visible = storm.cloud.visible = false;
  const bays = FIXTURES.filter(f => f.kind === "window" || f.kind === "door").map(f => {
    const bay = new T.Group();
    bay.position.set(f.x,f.sill,f.z);
    bay.rotation.y = f.rotation;
    root.add(bay);
    const gust = storm.flakes(f);
    bay.add(gust.cloud);
    const leaves: T.Group[] = [];
    if (f.kind === "window") {
      const { frame, leaves: pair } = build(f);
      const surround = new T.Group();
      surround.position.y = f.height * .5;
      surround.add(frame,...pair);
      bay.add(surround);
      leaves.push(...pair);
    } else bay.add(balcony());
    return { id: f.id, leaves, gust, progress: 0 };
  });
  return {
    root, apertures,
    setSnowBudget(low: boolean) {
      const geometry=storm.cloud.geometry;
      geometry.setDrawRange(0, low ? 13500 : geometry.getAttribute("position").count);
    },
    update(now: number, dt: number, active: (id: number) => boolean) {
      storm.time.value = now;
      let visible = false;
      for (const bay of bays) {
        const open = active(bay.id);
        // The heavier door follows the slower easing of its iron hinges.
        bay.progress = bay.leaves.length
          ? T.MathUtils.clamp(bay.progress + (open ? 1 : -1) * dt * 1.68, 0, 1)
          : T.MathUtils.damp(bay.progress, Number(open), 5.6, dt);
        const amount = bay.leaves.length ? smoothstep(bay.progress, 0, 1) : bay.progress;
        bay.leaves.forEach((leaf, i) => { leaf.rotation.y = (i ? -1 : 1) * amount * 1.54; });
        if (bay.leaves.length) apertures.value[bay.id] = amount;
        if (amount > .0001) visible = true;
        bay.gust.opening.value = amount;
        bay.gust.cloud.visible = amount > .28;
      }
      valley.visible = storm.cloud.visible = visible;
    },
  };
}
