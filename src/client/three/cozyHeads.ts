import * as T from "three";
import { joint, oval } from "./snowHeads";
import { paint, surface } from "./sculpt";

type Stroke = [x: number, y: number, radius: number];
const { PI, abs, sin, cos, exp, sqrt } = Math;
const { lerp, smoothstep } = T.MathUtils;
const sides = [-1, 1];
const skin = 0xffefe5;

// The face and the ink layers share one profile, slightly wider at the cheeks.
const halfWidth = (y: number) => .55 - .078*smoothstep(-y,.274,.572);
const faceZ = (x: number, y: number) =>
  .094 + .46 * sqrt(Math.max(0, 1 - (x / halfWidth(y)) ** 2 - ((y + .052) / .509) ** 2));

function spot(g: T.Group, color: number, x: number, y: number, w: number, h: number,
  depth: number, n = 16, rings = 2) {
  return surface(g, color, n, rings, (u, v) => {
    const a = u * 2 * PI, px = x + w * sin(a) * v, py = y + h * cos(a) * v;
    return [px, py, faceZ(px, py) + depth];
  });
}

function stroke(g: T.Group, color: number, s: number, depth: number, ...points: Stroke[]) {
  const path = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)), false, "catmullrom", .43);
  surface(g, color, 4 * points.length, 2, (u, v) => {
    const p = path.getPoint(u), t = path.getTangent(u);
    const width = p.z * (2 * v - 1) / Math.max(.001, Math.hypot(t.x, t.y));
    const x = s * (p.x - t.y * width), y = p.y + t.x * width;
    return [x, y, faceZ(x, y) + depth];
  }, s < 0);
}

type DrawEye = (head: T.Group, side: number) => void;

function face(head: T.Group, drawEye: DrawEye) {
  const cheeks = surface(head, skin, 64, 34, (u, v) => {
    const a = (u - .5) * 2 * PI, b = (v - .5) * PI;
    const y = -.052 + .509 * sin(b);
    return [halfWidth(y) * sin(a) * cos(b), y, .094 + .46 * cos(a) * cos(b)];
  });
  const milk = new T.Color(skin), pink = new T.Color(0xff8a7c), peach = new T.Color(0xffdcc7);
  const tint = new T.Color();
  paint(cheeks, (x, y, z) => {
    const blush = exp(-(((abs(x) - .304) / .127) ** 2 + ((y + .302) / .079) ** 2));
    return tint.lerpColors(milk, peach, smoothstep(-y, .32, .62))
      .lerp(pink, .68 * blush * smoothstep(z, .166, .34));
  });
  for (const s of sides) {
    oval(head, 0xffd3ba, s*.536, -.184, .076, .093, .119, .087, -.42*s);
    oval(head, 0xf8ad9f, s*.558, -.18, .142, .051, .078, .026, -.42*s);
    drawEye(head, s);
  }
  const smile = joint(head, 0, 0, 0), laugh = joint(head, 0, 0, 0);
  smile.userData.mouth = "smile";
  laugh.userData.mouth = "laugh";
  laugh.visible = false;
  stroke(smile, 0x9f5450, 1, .005, [-.084,-.351,.002],[-.064,-.361,.007],
    [-.017,-.369,.004],[.045,-.36,.005],[.081,-.336,.007],[.089,-.333,.001]);
  stroke(smile,0xffcfb3,1,.006,[-.018,-.389,0],[.008,-.388,.004],[.04,-.378,0]);
  spot(head,0xe8a491,-.002,-.265,.007,.011,.006);
  spot(head,0xfff9ec,-.007,-.255,.005,.006,.008);
  // Raise the corners of the open mouth; a second arc forms the tongue.
  stroke(laugh,0xfffbec,1,.007,[-.067,-.329,.001],[-.018,-.334,.008],[.041,-.332,.007],[.073,-.327,0]);
  for (const [color, w, y0, h, lip, depth] of [[0x8d3f4c,.099,-.312,.098,.014,.004], [0xff9893,.066,-.366,.038,-.012,.006]]) {
    surface(laugh, color, 23, 6, (u, v) => {
      const t = 2*u - 1, x = w*t, y = y0 - (1-t*t)*lerp(h,lip,v);
      return [x,y,faceZ(x,y)+depth];
    });
  }
}

// Follow one strip of the loft mesh, so the streaks stay flush even on
// deeply curled locks. Only the broad strands need individual strokes.
function streak(g:T.Group, lock:T.Mesh, columns:number, column:number, width:number,
  color:number, from=0, to=1) {
  const points=lock.geometry.getAttribute("position"), normals=lock.geometry.getAttribute("normal");
  const steps=points.count/columns-1;
  const first=Math.round(steps*from), last=Math.round(steps*to);
  const p=new T.Vector3(), q=new T.Vector3(), normal=new T.Vector3();
  surface(g,color,1,last-first,(u,v)=>{
    const j=(first+Math.round((last-first)*v))*columns+Math.floor(column);
    const t=column%1 + (u-.5)*width*sin(PI*v);
    p.fromBufferAttribute(points,j).lerp(q.fromBufferAttribute(points,j+1),t);
    normal.fromBufferAttribute(normals,j);
    p.addScaledVector(normal,.0018);
    return [p.x,p.y,p.z];
  },true);
}

// Ink follows the cheek surface so these lines also read in profile.
export const dollInk = { spot, stroke, faceZ, streak };

export function dollFace(drawEye: DrawEye) {
  const head = new T.Group();
  face(head, drawEye);
  // Keep the face and painted features in the same soft light. The surface
  // stays round at the silhouette, with gentler shading across the cheeks.
  const normal=new T.Vector3();
  head.traverse(node=>{
    // Leave shared primitives (the ears) untouched.
    if (!(node instanceof T.Mesh) || node.geometry instanceof T.SphereGeometry) return;
    const p=node.geometry.getAttribute("position"), n=node.geometry.getAttribute("normal");
    for(let i=0;i<p.count;i++){
      const front=smoothstep(p.getZ(i),.15,.409);
      normal.fromBufferAttribute(n,i);
      normal.x*=1-.55*front;
      normal.y=lerp(normal.y,.14,.78*front);
      normal.z+=.27*front;
      normal.normalize();
      n.setXYZ(i,normal.x,normal.y,normal.z);
    }
  });
  return head;
}
