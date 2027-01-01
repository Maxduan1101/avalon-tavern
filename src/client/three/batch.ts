import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// Bake each rigid part once. A different paint color needn't cost another draw call.
const clay = new T.MeshStandardMaterial({ vertexColors: true, roughness: .68 });
const brass = new T.MeshStandardMaterial({ vertexColors: true, roughness: .35, metalness: .32 });

export function batch(group: T.Group, shadows = true): T.Group {
  group.updateWorldMatrix(true, true);
  const local = group.matrixWorld.clone().invert();
  const buckets = new Map<T.Material, T.BufferGeometry[]>();
  group.traverse(child => {
    if (!(child instanceof T.Mesh)) return;
    const geom = child.geometry.clone() as T.BufferGeometry;
    geom.applyMatrix4(new T.Matrix4().multiplyMatrices(local, child.matrixWorld));
    const count = geom.attributes.position.count;
    if (!geom.index) geom.setIndex(Array.from({ length: count }, (_, i) => i));
    if (!geom.attributes.normal) geom.computeVertexNormals();
    let mat = child.material;
    if (mat instanceof T.MeshStandardMaterial && !mat.map && !mat.emissive.getHex() && !mat.transparent) {
      const colors = mat.vertexColors && geom.getAttribute("color");
      if (colors) {
        // A painted lock can fade through several shades in a single draw.
        for (let i = 0; i < count; i++) {
          colors.setXYZ(i, colors.getX(i) * mat.color.r, colors.getY(i) * mat.color.g, colors.getZ(i) * mat.color.b);
        }
      } else {
        const paint = new Float32Array(count * 3);
        for (let i = 0; i < paint.length; i += 3) mat.color.toArray(paint, i);
        geom.setAttribute("color", new T.BufferAttribute(paint, 3));
      }
      mat = mat.metalness > .2 ? brass : clay;
    }
    if (!mat.map) geom.deleteAttribute("uv");
    if (!buckets.has(mat)) buckets.set(mat, []);
    buckets.get(mat)!.push(geom);
  });
  group.clear();
  for (const [mat, shapes] of buckets) {
    const mesh = new T.Mesh(shapes.length === 1 ? shapes[0] : mergeGeometries(shapes), mat);
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

export function disposeAssets(...roots: T.Object3D[]) {
  const assets = new Set<T.Material | T.BufferGeometry | T.Texture>();
  for (const root of roots) root.traverse(node => {
    if (!(node instanceof T.Mesh || node instanceof T.Points)) return;
    assets.add(node.geometry);
    for (const mat of [node.material].flat()) {
      assets.add(mat);
      if (mat.map) assets.add(mat.map);
    }
  });
  for (const asset of assets) asset.dispose();
}
