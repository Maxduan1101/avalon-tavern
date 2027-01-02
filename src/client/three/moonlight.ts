import * as T from "three";
import { ROOM } from "../../shared/floorPlan";

/** The windows, ceiling lamp and bar as seen by polished surfaces.
 * A small local HDR map feeds Three's prefiltered reflections without network
 * traffic, render-to-texture passes each frame, or a mirrored copy of the room. */
export function nightReflections() {
  const w = 256, h = 128;
  const pixels = new Uint16Array(w * h * 4);
  const half = T.DataUtils.toHalfFloat;
  const feather = (x: number, extent: number, edge: number) =>
    1 - T.MathUtils.smoothstep(Math.abs(x), extent - edge, extent + edge);
  for (let y = 0; y < h; y++) {
    const lat = (y + .5) / h - .5;
    const pane = feather(lat - .034, .041, .009);
    const lamp = feather(lat - .5, .079, .011);
    for (let x = 0; x < w; x++) {
      const angle = ((x + .5) / w - .5) * 2 * Math.PI;
      const i = 4 * (w * y + x);
      const a = Math.abs(Math.atan2(Math.sin(angle), Math.abs(Math.cos(angle))));
      const bay = Math.min(a, Math.abs(a - .47), Math.abs(a - 1.03), Math.abs(a - 1.22));
      const cool = 3.1 * pane * feather(bay, .088, .016) * (1 - .82 * feather(bay - .035, .011, .005));
      const amber = 3.6 * lamp + (angle < 0 ? 1.35 * feather(a - 1.39, .036, .008) * feather(lat, .069, .012) : 0);
      pixels[i] = half(.013 + .38 * cool + amber);
      pixels[i+1] = half(.022 + .69 * cool + .64 * amber);
      pixels[i+2] = half(.039 + cool + .32 * amber);
      pixels[i+3] = half(1);
    }
  }
  const map = new T.DataTexture(pixels,w,h,T.RGBAFormat,T.HalfFloatType);
  map.mapping = T.EquirectangularReflectionMapping;
  map.magFilter = map.minFilter = T.LinearFilter;
  map.needsUpdate = true;
  return map;
}

/** Trace the mirror ray to the nearest wall. Blur and break up its highlights
 * using the grain in the floor map. No reflected ray is cast through the rug. */
export function varnishedFloor(map: T.Texture, lamp: T.IUniform<number>, windows: T.IUniform<Float32Array>) {
  const floor = new T.MeshStandardMaterial({ map, roughness: .55, bumpMap: map, bumpScale: .052 });
  floor.onBeforeCompile = shader => {
    shader.uniforms.lampPower = lamp;
    shader.uniforms.apertures = windows;
    shader.uniforms.wallEdges = { value: new T.Vector4(ROOM.west, ROOM.north, ROOM.east, ROOM.south) };
    // Six side windows alternate east/west, the other four face south.
    shader.fragmentShader = `
      uniform float lampPower;
      uniform vec4 wallEdges;
      uniform float apertures[${windows.value.length}];
      vec2 moonWindow(vec2 p, bool side) {
        int row = int(clamp(floor(p.y/8.+1.5),0.,2.));
        int column = abs(p.x)>7.8 ? 1 : 0;
        int index = side ? 2*row + (p.x<0.?1:0) : (p.x<0.?7-column:8+column);
        float delta = side ? p.y - float(row-1)*8. : abs(p.x)-(5.8+4.*float(column));
        return vec2(abs(delta),apertures[index]);
      }
    ` + shader.fragmentShader.replace("#include <roughnessmap_fragment>", `
      #include <roughnessmap_fragment>
      float wear = smoothstep(.012,.18,diffuseColor.r);
      roughnessFactor = mix(.66,.38,wear);
    `).replace("#include <opaque_fragment>", `
      vec2 floorXZ = mix(wallEdges.xy,wallEdges.zw,vec2(vMapUv.x,1.-vMapUv.y));
      float lacquer = smoothstep(3.88,3.96,length(floorXZ));
      vec3 eye = normalize(cameraPosition - vec3(floorXZ.x, 0., floorXZ.y));
      vec3 slope = inverseTransformDirection(normal,viewMatrix);
      vec3 bounce = reflect(-eye,normalize(mix(vec3(0,1,0),slope,.42)));
      vec2 walls = mix(wallEdges.xy,wallEdges.zw,step(vec2(0),bounce.xz));
      vec2 travel = abs(walls-floorXZ) / max(abs(bounce.xz),vec2(.001));
      float distanceToWall = min(travel.x,travel.y);
      vec3 projection = vec3(floorXZ.x,0.,floorXZ.y) + bounce * distanceToWall;
      vec2 pane = moonWindow(projection.xz, travel.x < travel.y);
      float blur = .23 + distanceToWall*.054;
      float panes = (1.-smoothstep(1.43-blur,1.65+blur,pane.x))
                  * (1.-smoothstep(1.5-blur,1.7+blur,abs(projection.y-3.08)));
      panes *= pane.y*step(wallEdges.y+.2, projection.z);
      float grain = smoothstep(.014,.25,diffuseColor.r);
      float fresnel = pow(1.-max(0.,eye.y),3.);
      outgoingLight += lacquer * vec3(.126,.305,.49) * panes *
        (.12 + .69*fresnel) * (.22+.78*grain) / (1.+.028*distanceToWall);
      // Diffuse moonlight follows the nearest shutter, even from above.
      vec2 clearance = vec2(wallEdges.z-abs(floorXZ.x),wallEdges.w-floorXZ.y);
      vec2 source = moonWindow(floorXZ, clearance.x < clearance.y);
      float spill = source.y * (1.-smoothstep(.8,2.6,source.x))
                  * (1.-smoothstep(.25,3.6,abs(min(clearance.x,clearance.y)-2.1)));
      outgoingLight += spill * (.19+.81*grain) * vec3(.069,.154,.251);
      // Project the pendant onto the floor at the reflected view angle.
      vec2 shadeHit = floorXZ + bounce.xz * (4.84/max(.01,bounce.y));
      float glow = 1. - smoothstep(.28,1.8+.072*length(floorXZ),length(shadeHit));
      outgoingLight += lampPower*lacquer*glow*(.05+.19*grain)*vec3(.68,.41,.19);
      #include <opaque_fragment>
    `);
  };
  return floor;
}

type Paint = CanvasRenderingContext2D;
type Random = () => number;

/** Thin arched grain, saw cuts and pin knots. Separate RNG to keep
 * the positions and colours of the interactive bottles stable across clients. */
export function woodFibre(ctx:Paint, width:number, height:number, step:number, random:Random) {
  ctx.save();
  for (let y=0;y<height;y+=step) {
    ctx.save();
    ctx.beginPath(); ctx.rect(0,y,width,step-2); ctx.clip();
    const knotX = random()*width, knotY = y+step*(.21+.58*random());
    const knot = random() < .65;
    const phase = random()*6;
    for(let n=0;n<step*1.5;n++){
      const yy = y+random()*step;
      const x = random()*(width+230)-230;
      const length = 120+420*random();
      ctx.lineWidth = random()*.87+.29;
      ctx.strokeStyle = random()<.54 ? "#150e0d60" : "#e5c19534";
      ctx.beginPath();
      for(let dx=0;dx<=length;dx+=8) {
        const pos=x+dx;
        const d=(pos-knotX)/37;
        const bend=knot ? (yy>knotY?1:-1)*4.6*Math.exp(-d*d-Math.abs(yy-knotY)*.18) : 0;
        ctx.lineTo(pos,yy+bend+.66*Math.sin(pos*.041+phase)+random()*.56);
      }
      ctx.stroke();
    }
    if (knot) {
      for (let n=1;n<6;n++) {
        ctx.beginPath();ctx.ellipse(knotX,knotY,n*3.7,n*.89,.04,0,Math.PI*2);
        ctx.strokeStyle="#1a101259";ctx.lineWidth=.64;ctx.stroke();
      }
    }
    ctx.restore();
    const bevel=ctx.createLinearGradient(0,y,0,y+step);
    bevel.addColorStop(0,"#edddc630");
    bevel.addColorStop(.11,"#00000000");
    bevel.addColorStop(.81,"#00000000");
    bevel.addColorStop(1,"#120e115e");
    ctx.fillStyle=bevel; ctx.fillRect(0,y,width,step);
  }
  ctx.restore();
}

/** Gold catches the pendant separately from the matte green cloth. At
 * oblique angles fade out individual threads before they begin to alias. */
export function stitchedFelt(map:T.Texture) {
  const felt = new T.MeshPhysicalMaterial({map, roughness:.96, bumpMap:map, bumpScale:.011,
    sheen:.27, sheenColor:0x8aa8ac, sheenRoughness:.92});
  felt.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", `
      #include <color_fragment>
      vec2 rows = vec2(vMapUv.x + .21*vMapUv.y, vMapUv.y - .21*vMapUv.x) * 480.;
      vec2 visibility = 1. - smoothstep(vec2(.23),vec2(.57),fwidth(rows));
      float weave = dot(abs(fract(rows)-.5) - .25, visibility);
      float thread = smoothstep(.012,.21,diffuseColor.r - diffuseColor.b);
      diffuseColor.rgb *= 1. + .16*weave + .19*thread;
    `).replace("#include <metalnessmap_fragment>", `
      #include <metalnessmap_fragment>
      roughnessFactor = mix(roughnessFactor,.49,thread);
      metalnessFactor = .32*thread;
    `);
  };
  return felt;
}
