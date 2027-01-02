import * as T from "three";
import type { Kick } from "../../shared/drinks";

const { sin, cos, PI } = Math;
const sides = [-1, 1];
const stride = 10;
const capacity = 208;
const dot = 0, star = 1, bubble = 2, heart = 3, ice = 4, fire = 5;

/** World-space billboards. Premultiplied light keeps the outer glow additive
 * while the hearts and the cores of the flames can still hold their colour. */
function material() {
  return new T.ShaderMaterial({
    transparent: true, premultipliedAlpha: true, depthWrite: false, toneMapped: false,
    vertexShader: `
      attribute vec4 source, tint;
      attribute vec2 style;
      varying vec2 p;
      varying vec4 dye;
      varying float kind;
      void main() {
        vec4 eye = modelViewMatrix * vec4(source.xyz, 1.);
        float s = sin(style.y), c = cos(style.y);
        eye.xy += mat2(c, s, -s, c) * position.xy * source.w;
        gl_Position = projectionMatrix * eye;
        p = position.xy;
        kind = style.x;
        dye = tint;
        dye.a *= smoothstep(.65, 1.65, -eye.z);
      }
    `,
    fragmentShader: `
      varying vec2 p;
      varying vec4 dye;
      varying float kind;
      void main() {
        float r = length(p);
        float glow = max(0., 1. - r);
        glow *= glow;
        float mask = glow;
        float opacity = .48;
        vec3 rgb = dye.rgb;
        if (kind > 4.5) {
          float core = 1. - smoothstep(.05, .55, r);
          rgb = mix(vec3(1., .12, .015), rgb, core);
          mask = .7 * core + .5 * glow;
          opacity = .86;
        } else if (kind > 3.5) {
          vec2 a = abs(p);
          float line = min(a.x, abs(.5*a.x - .866*a.y));
          mask = (1. - smoothstep(.04, .13, line)) * (1. - smoothstep(.63, .93, r)) + .45*glow;
        } else if (kind > 2.5) {
          vec2 q = vec2(abs(p.x), p.y + .21 - .68 * sqrt(abs(p.x)));
          mask = 1. - smoothstep(.57, .66, length(q));
          rgb += .52 * (1. - smoothstep(.04, .17, length(p - vec2(-.26, .37))));
          opacity = .86;
        } else if (kind > 1.5) {
          float rim = 1. - smoothstep(.01, .09, abs(r - .82));
          float gleam = 1. - smoothstep(.04, .18, length(p - vec2(-.37, .47)));
          rgb = mix(vec3(1., .58, .88), rgb, smoothstep(-.85, .35, p.y)) + gleam;
          mask = rim * .72 + gleam + .16 * (1. - smoothstep(.65, .88, r));
        } else if (kind > .5) {
          float ray = abs(p.x*p.y) + .06*r;
          mask = 1. - smoothstep(.025, .072, ray) + .5*glow;
        }
        // Palette values are authored in display space, like the tavern lamps.
        gl_FragColor = vec4(rgb, opacity) * min(1., mask * dye.a);
      }
    `,
  });
}

/** One draw per guest, even with every drink active. Only the small instance
 * buffer changes each frame. No textures, extra lights or particle objects. */
export class DrinkAura {
  readonly root = new T.Group();
  private readonly shape = new T.InstancedBufferGeometry();
  private readonly paint = material();
  private readonly data = new T.InstancedInterleavedBuffer(new Float32Array(capacity * stride), stride);
  private readonly trail = Array.from({ length: 11 }, () => new T.Vector3());
  private readonly offset = new T.Vector3();
  private prev = -Infinity;
  private count = 0;
  private lift = 0;
  private airtime = 0;
  private sn = 0;
  private cs = 1;

  constructor() {
    this.root.visible = false;
    this.data.setUsage(T.DynamicDrawUsage);
    this.shape.setIndex([0, 1, 2, 2, 3, 0]);
    this.shape.setAttribute("position", new T.Float32BufferAttribute([-1,-1,0, 1,-1,0, 1,1,0, -1,1,0], 3));
    this.shape.setAttribute("source", new T.InterleavedBufferAttribute(this.data, 4, 0));
    this.shape.setAttribute("tint", new T.InterleavedBufferAttribute(this.data, 4, 4));
    this.shape.setAttribute("style", new T.InterleavedBufferAttribute(this.data, 2, 8));
    this.shape.boundingSphere = new T.Sphere(new T.Vector3(0, 1.2, 0), 6);
    this.root.add(new T.Mesh(this.shape, this.paint));
  }

  /** right, height, distance behind the guest, then optional trail age [0,1]. */
  private emit(x: number, y: number, back: number, size: number, color: number, alpha: number,
    kind = dot, angle = 0, age = 0) {
    if (alpha <= .005 || size <= .001) return;
    const d = this.data.array;
    let i = this.count++ * stride;
    const f = age * (this.trail.length - 1), n = Math.floor(f);
    const lag = this.offset.lerpVectors(this.trail[n], this.trail[Math.ceil(f)], f - n).sub(this.root.position);
    d[i++] = lag.x + x*this.cs - back*this.sn;
    d[i++] = lag.y + y;
    d[i++] = lag.z - x*this.sn - back*this.cs;
    d[i++] = size;
    d[i++] = (color >> 16) / 255;
    d[i++] = ((color >> 8) & 255) / 255;
    d[i++] = (color & 255) / 255;
    d[i++] = alpha;
    d[i++] = kind;
    d[i] = angle;
  }

  update(now: number, dt: number, position: T.Vector3, yaw: number, speed: number,
    flying: boolean, effects: readonly Kick[]) {
    // A short chain of damped world positions lets sparks drift through turns.
    // Rebase after teleports, seat changes and background tabs.
    const reset = !this.root.visible || now - this.prev > 250 || this.root.position.distanceToSquared(position) > 4;
    const follow = reset ? 1 : dt / (.022 + dt);
    this.prev = now;
    this.lift += (Number(flying) - this.lift) * (reset ? 1 : 1 - Math.exp(-dt * 8));
    this.airtime += dt * this.lift;
    this.root.position.copy(position);
    this.trail[0].copy(position);
    for (let i = 1; i < this.trail.length; i++) this.trail[i].lerp(this.trail[i-1], follow);
    this.sn = sin(yaw);
    this.cs = cos(yaw);
    this.count = 0;
    const t = now * .001;
    if (effects.includes("smoke")) {
      for (let i = 0; i < 9; i++) {
        const a = (t*.63 + i/9) % 1;
        this.emit(.39*sin(i*2.4 + a*3), .21 + 1.56*a, .35 + a*.58,
          .18 + a*.55, 0xa48bcc, .46*sin(PI*a), dot, 0, a);
      }
    }
    if (effects.includes("flame")) this.jets(t, speed);
    if (effects.includes("glow")) this.wings(t);
    if (effects.includes("bubbles")) {
      for (let i = 0; i < 13; i++) {
        const a = (t*.5 + this.airtime*.32 + i*.618) % 1;
        const x = sides[i%2]*(.52 + a*.53 + .12*sin(7*a + i));
        this.emit(x, .08 + a*2.64, .19 + .42*sin(3*i + a), .065 + .047*(i%4),
          0x70edff, .9*sin(PI*a), bubble, 0, a);
      }
    }
    if (effects.includes("sparkle")) {
      for (let i = 0; i < 10; i++) {
        const a = (t*.46 + i*.1) % 1, phi = a*4*PI;
        this.emit(.86*cos(phi), .2 + a*2.56, .86*sin(phi), .075 + .094*sin(i + t*4),
          0xffde82, sin(PI*a), star, t + i, .18*a);
      }
    }
    if (effects.includes("frost")) {
      for (let i = 0; i < 12; i++) {
        const a = (t*.88 + i/12) % 1;
        this.emit(.66*cos(i*2.4 + a), .12 + .4*sin(PI*a), .26 + .33*sin(i*2.4),
          .08 + .07*sin(PI*a), 0x84dcff, sin(PI*a), ice, i + t, a);
      }
    }
    if (effects.includes("blush")) {
      for (let i = 0; i < 5; i++) {
        const a = (t*.55 + i*.2) % 1;
        this.emit(sides[i%2]*(.84 + .12*sin(i + 6*a)), 1.62 + a*1.18, 0, .1 + a*.09,
          0xff6088, sin(PI*a), heart, .33*sin(t*4 + i), .4*a);
      }
    }
    if (effects.includes("hiccup")) {
      for (let i = 0; i < 3; i++) {
        const a = (t*.44 + i*.94) % 1;
        if (a < .32) this.emit(.67 + a*1.73, 1.92 + .57*sin(9*a), -.26,
          .09 + i*.02, 0xffad43, sin(PI*a/.32), star, t*7 + i, a);
      }
    }
    if (effects.includes("sober")) {
      for (let i = 0; i < 18; i++) {
        const phi = t*1.4 + i*PI/9;
        this.emit(.54*cos(phi), 3.12 + .06*sin(t*2) + .08*sin(phi), .54*sin(phi),
          i%6 ? .13 : .16, 0x81ffe4, .84, i%6 ? dot : star, t);
      }
    }
    this.root.visible = this.count > 0;
    this.shape.instanceCount = this.count;
    this.data.clearUpdateRanges();
    this.data.addUpdateRange(0, this.count * stride);
    this.data.needsUpdate = true;
  }

  private jets(t: number, speed: number) {
    for (const side of sides) {
      // Two curling jets, laid down tip first so the bright roots stay crisp.
      for (let i = 23; i >= 0; i--) {
        const a = i/24, wave = t*19 - 16*a + side;
        const flare = .5 + .27*cos(wave) + .23*sin(1.72*wave);
        const x = side*(.34 + .24*a) + a*.14*sin(wave);
        const y = 1.13 - a*(.46 + .29*this.lift) + a*a*(.91 - .52*speed) + .38*a*flare;
        this.emit(x, y, .39 + a*(.48 + .55*speed), (.23 + .13*speed + .21*flare)*(1 - .68*a),
          a < .19 ? 0xffea82 : a < .54 ? 0xff9322 : 0xff300b, .78*(1 - a*a), fire, 0, a*.78);
      }
      for (let i = 0; i < 10; i++) {
        const a = (t*1.64 + i*.1) % 1;
        this.emit(side*(.28 + a*(.54 + .36*sin(8*i))), 1.1 + a*(sin(i*3.7) + .61*a),
          .51 + a*.91, .055 + .03*cos(i*21), 0xffb333, sin(PI*a), i%3 ? dot : star, i+t, a);
      }
    }
  }

  private wings(t: number) {
    const beat = sin(2.3*t + 3.9*this.airtime);
    const span = .8 + .45*this.lift + (.05 + .1*this.lift)*beat;
    for (const side of sides) {
      for (let feather = 0; feather < 4; feather++) {
        for (let i = 1; i <= 8; i++) {
          const a = i/8;
          const x = .31 + a*span*(1 - .1*feather);
          const y = 1.21 + a*(.94 - .34*feather + beat*(.1 + .27*this.lift)) + .16*sin(PI*a);
          const back = .4 + a*(.34 + .23*beat + feather*.09);
          this.emit(side*x, y, back, i === 8 ? .2 : .245 - .088*a, i === 8 ? 0xffe7a3 :
            feather < 2 ? 0x70edff : 0xbd91ff, i === 8 ? 1 : .63, i === 8 ? star : dot, side*t, a*.1);
        }
      }
    }
  }

  dispose() {
    this.root.removeFromParent();
    this.shape.dispose();
    this.paint.dispose();
  }
}
