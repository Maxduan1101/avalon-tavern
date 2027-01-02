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
export function varnishedFloor(map: T.Texture) {
  const floor = new T.MeshStandardMaterial({ map, roughness: .55, bumpMap: map, bumpScale: .052 });
  floor.onBeforeCompile = shader => {
    shader.uniforms.wallEdges = { value: new T.Vector4(ROOM.west, ROOM.north, ROOM.east, ROOM.south) };
    shader.fragmentShader = 'uniform vec4 wallEdges;\n' + shader.fragmentShader.replace("#include <opaque_fragment>", `
      vec2 floorXZ = mix(wallEdges.xy,wallEdges.zw,vec2(vMapUv.x,1.-vMapUv.y));
      float lacquer = smoothstep(3.88,3.96,length(floorXZ));
      vec3 eye = normalize(cameraPosition - vec3(floorXZ.x, 0., floorXZ.y));
      vec3 slope = inverseTransformDirection(normal,viewMatrix);
      vec3 bounce = reflect(-eye,normalize(mix(vec3(0,1,0),slope,.42)));
      vec2 walls = mix(wallEdges.xy,wallEdges.zw,step(vec2(0),bounce.xz));
      vec2 travel = abs(walls-floorXZ) / max(abs(bounce.xz),vec2(.001));
      float distanceToWall = min(travel.x,travel.y);
      vec3 projection = vec3(floorXZ.x,0.,floorXZ.y) + bounce * distanceToWall;
      float span = travel.x < travel.y
        ? abs(mod(projection.z + 4.,8.) - 4.)
        : min(abs(abs(projection.x)-5.8),abs(abs(projection.x)-9.8));
      float blur = .23 + distanceToWall*.054;
      float panes = (1.-smoothstep(1.43-blur,1.65+blur,span))
                  * (1.-smoothstep(1.5-blur,1.7+blur,abs(projection.y-3.08)));
      panes *= 1. - .34*(1.-smoothstep(.04,.08+blur*.39,abs(span-.53)));
      panes *= step(wallEdges.y+.2, projection.z);
      float grain = smoothstep(.014,.25,diffuseColor.r);
      float fresnel = pow(1.-max(0.,eye.y),3.);
      outgoingLight += lacquer * vec3(.126,.305,.49) * panes *
        (.07 + .5*fresnel) * (.22+.78*grain) / (1.+.028*distanceToWall);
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

/** A rainy night outside the glass. Several planes of firs, wet slate and distant
 * lit windows sit behind a layer of stationary condensation and moving rain. */
export function nightOutside(ctx:Paint, random:Random) {
  const w=768,h=512;
  const sky = ctx.createLinearGradient(0,0,0,h);
  sky.addColorStop(0,"#294663"); sky.addColorStop(.45,"#83adc9");
  sky.addColorStop(.69,"#abcad7"); sky.addColorStop(1,"#354d64");
  ctx.fillStyle=sky; ctx.fillRect(0,0,w,h);
  for(let i=0;i<100;i++){
    const x=random()*w, y=random()*h*.83;
    ctx.save();ctx.translate(x,y);ctx.scale(1,.17+random()*.18);
    const haze=ctx.createRadialGradient(0,0,0,0,0,70+random()*190);
    haze.addColorStop(0,i%2 ? "#e6f8ff25" : "#18365025");haze.addColorStop(1,"#274d6600");
    ctx.fillStyle=haze;ctx.fillRect(-280,-280,560,560);ctx.restore();
  }
  for(let layer=0;layer<3;layer++){
    ctx.fillStyle=["#597e9699","#34576dca","#1d394edf"][layer];
    for(let x=-18;x<w+30;x+=10+random()*18){
      const base=330+layer*50+25*Math.sin(x*.012+layer);
      const tall=50+random()*150;
      ctx.beginPath();ctx.moveTo(x,base-tall);
      for(let i=0;i<=38;i++){
        const t=i/38;
        ctx.lineTo(x+(i%2?1:-1)*t*tall*(.07+random()*.16), base-tall*(1-t));
      }
      ctx.lineTo(x,base+110);ctx.fill();
    }
  }
  ctx.fillStyle="#1a3043";
  for(let x=-30;x<w;x+=93+random()*50) {
    const y=372+random()*79;
    ctx.beginPath();ctx.moveTo(x,512);ctx.lineTo(x,y);ctx.lineTo(x+52,y-39);
    ctx.lineTo(x+130,y); ctx.lineTo(x+130,512); ctx.fill();
    ctx.fillRect(x+80,y-45,11,46);
    for(let k=0;k<3;k++){
      if(random()>.6) continue;
      const wx=x+26+k*23, wy=y+21;
      const light=ctx.createRadialGradient(wx,wy,1,wx,wy,22);
      light.addColorStop(0,"#ffd4978c");light.addColorStop(1,"#ffae6200");
      ctx.save();ctx.fillStyle=light;ctx.fillRect(wx-22,wy-22,44,44);
      ctx.fillStyle="#ffd796b0";ctx.fillRect(wx-3,wy-4,5,8);ctx.restore();
    }
  }
  for(let i=0;i<1600;i++){
    const x=random()*w, y=random()*h, r=.35+random()**4*2.3;
    ctx.beginPath();ctx.ellipse(x,y,r,r*1.36,.08,0,Math.PI*2);
    ctx.fillStyle="#162e413d";ctx.fill();
    ctx.fillStyle="#d5f4ff68";ctx.fillRect(x-r*.5,y+.55*r,r,.69);
  }
  const frame=ctx.createRadialGradient(384,260,80,384,260,454);
  frame.addColorStop(0,"#12263500"); frame.addColorStop(.71,"#081d3425");frame.addColorStop(1,"#071725ce");
  ctx.fillStyle=frame;ctx.fillRect(0,0,w,h);
}
