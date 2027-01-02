import * as T from "three";
import { part } from "./snowHeads";

type Vec = [number, number, number];
type Mesh = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
const painted = new T.MeshStandardMaterial({vertexColors:true});

// Vertex paint is baked into the joint by batch(). Supply a unique mesh geometry.
export function paint(mesh:Mesh, color:(x:number,y:number,z:number,i:number)=>T.Color) {
  const geom=mesh.geometry, p=geom.getAttribute("position");
  const rgb=new Float32Array(3*p.count);
  for(let i=0;i<p.count;i++) color(p.getX(i),p.getY(i),p.getZ(i),i).toArray(rgb,i*3);
  geom.setAttribute("color",new T.BufferAttribute(rgb,3));
  mesh.material=painted;
  return mesh;
}
export function gradient(mesh:Mesh, low:number, high:number, bottom:number, top:number) {
  const a=new T.Color(low), b=new T.Color(high), rgb=new T.Color();
  return paint(mesh,(_,y)=>rgb.lerpColors(a,b,T.MathUtils.smoothstep(y,bottom,top)));
}

export function surface(g:T.Group,color:number,n:number,m:number,at:(u:number,v:number)=>Vec,flip=false) {
  const pts:number[]=[], triangles:number[]=[];
  for(let j=0;j<=m;j++) for(let i=0;i<=n;i++) {
    pts.push(...at(i/n,j/m));
    if(i===n||j===m) continue;
    const a=i+j*(n+1), b=a+1, c=a+n+1, d=c+1;
    triangles.push(...(flip?[a,c,b,b,c,d]:[a,b,c,b,d,c]));
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute("position",new T.Float32BufferAttribute(pts,3));
  geo.setIndex(triangles);
  geo.computeVertexNormals();
  return part(g,color,geo);
}
