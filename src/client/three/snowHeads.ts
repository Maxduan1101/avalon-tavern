import * as T from "three";

type Section = [x: number, y: number, z: number, halfWidth: number, halfDepth?: number];
const sphere = new T.SphereGeometry(1, 30, 20);
const pearl = new T.SphereGeometry(1, 16, 12);
const puff = new T.SphereGeometry(1, 10, 7);
const colors = new Map<number,T.MeshStandardMaterial>();

export function part(g: T.Group, color: number, shape: T.BufferGeometry, x = 0, y = 0, z = 0) {
  if (!colors.has(color)) colors.set(color, new T.MeshStandardMaterial({ color, roughness: .66 }));
  const mesh = new T.Mesh(shape, colors.get(color));
  mesh.position.set(x, y, z);
  g.add(mesh);
  return mesh;
}

export function oval(g: T.Group, color: number, x: number, y: number, z: number, a: number, b: number, c: number, angle = 0) {
  const radius = Math.max(a,b,c);
  const mesh = part(g,color,radius > .36 ? sphere : radius > .104 ? pearl : puff,x,y,z);
  mesh.scale.set(a,b,c);
  mesh.rotation.z = angle;
  return mesh;
}

export function joint(g: T.Group, x: number, y: number, z: number, motion?: "blink" | "wiggle") {
  const node = new T.Group();
  node.position.set(x,y,z);
  if (motion) node.userData[motion] = true;
  g.add(node);
  return node;
}

// Loft tapered locks from elliptical sections. Their axes follow each bend
// in the silhouette, except for the cap, built on level rings like a soft cone.
export function loft(g: T.Group, color: number, knots: Section[], count = 9, level = false) {
  const path = new T.CatmullRomCurve3(knots.map(([x,y,z]) => new T.Vector3(x,y,z)));
  const widths = new T.CatmullRomCurve3(knots.map((k,i) => new T.Vector3(k[3], k[4] ?? k[3], i)));
  const steps = 3 * (knots.length - 1);
  const positions: number[] = [], index: number[] = [];
  const front = new T.Vector3(0,0,1), up = new T.Vector3(0,1,0);
  const u = new T.Vector3(), v = new T.Vector3(), point = new T.Vector3();
  for (let i=0; i<=steps; i++) {
    const t = i / steps, mid = path.getPoint(t), radii = widths.getPoint(t);
    const axis = level ? up : path.getTangent(t);
    u.crossVectors(axis,front).normalize();
    v.crossVectors(u,axis);
    for (let j=0; j<count; j++) {
      const a = j * Math.PI*2 / count;
      point.copy(mid).addScaledVector(u,Math.max(.0005,radii.x)*Math.cos(a))
        .addScaledVector(v,Math.max(.0005,radii.y)*Math.sin(a));
      positions.push(point.x,point.y,point.z);
      if (i===steps) continue;
      const k = i*count+j, l = i*count+(j+1)%count;
      index.push(k,k+count,l,l,k+count,l+count);
    }
  }
  const end = steps*count;
  for (let j=1; j<count-1; j++) index.push(0,j,j+1,end,end+j+1,end+j);
  const geo = new T.BufferGeometry();
  geo.setAttribute("position",new T.Float32BufferAttribute(positions,3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return part(g,color,geo);
}
