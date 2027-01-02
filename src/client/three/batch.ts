import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// Bake each rigid part once. A different paint color needn't cost another draw call.
const clay = new T.MeshStandardMaterial({ vertexColors: true, roughness: .68 });
const brass = new T.MeshStandardMaterial({ vertexColors: true, roughness: .35, metalness: .32 });
const sharedFinishes = new WeakSet<T.Material>([clay, brass]);

/** "preserve" only joins meshes with identical materials and shadow settings. */
export function batch(group: T.Group, shadows: boolean | "preserve" = true, matte = clay): T.Group {
  sharedFinishes.add(matte);
  group.updateWorldMatrix(true, true);
  const local = group.matrixWorld.clone().invert();
  const transform = new T.Matrix4();
  const buckets = new Map<string, { material: T.Material; cast: boolean; receive: boolean; shapes: T.BufferGeometry[] }>();
  group.traverse(child => {
    if (!(child instanceof T.Mesh)) return;
    // Cloning a primitive runs its shape constructor again before copying the buffers.
    const geom = new T.BufferGeometry().copy(child.geometry);
    geom.applyMatrix4(transform.multiplyMatrices(local, child.matrixWorld));
    const count = geom.attributes.position.count;
    if (!geom.index) geom.setIndex(Array.from({ length: count }, (_, i) => i));
    if (!geom.attributes.normal) geom.computeVertexNormals();
    let mat = child.material;
    if (shadows !== "preserve" && mat instanceof T.MeshStandardMaterial && mat.side === T.FrontSide &&
        !mat.map && !mat.emissive.getHex() && !mat.transparent) {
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
      mat = mat.metalness > .2 || mat.roughness < .5 ? brass : matte;
    }
    if (!mat.map && !mat.emissiveMap) geom.deleteAttribute("uv");
    const cast = shadows === "preserve" ? child.castShadow : shadows;
    const receive = shadows === "preserve" ? child.receiveShadow : true;
    const key = `${mat.id}/${cast}/${receive}`;
    if (!buckets.has(key)) buckets.set(key, { material: mat, cast, receive, shapes: [] });
    buckets.get(key)!.shapes.push(geom);
  });
  group.clear();
  for (const { material, shapes, cast, receive } of buckets.values()) {
    const mesh = new T.Mesh(shapes.length === 1 ? shapes[0] : mergeGeometries(shapes), material);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    // All motion is applied to the parent joint. The baked mesh stays at identity.
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  return group;
}

export function disposeAssets(...roots: T.Object3D[]) {
  const assets = new Set<T.Material | T.BufferGeometry | T.Texture | T.Skeleton>();
  const closingScene = roots.some(root => root instanceof T.Scene);
  for (const root of roots) root.traverse(node => {
    if (!(node instanceof T.Mesh || node instanceof T.Points || node instanceof T.Sprite)) return;
    if (node instanceof T.InstancedMesh) node.dispose();
    if (node instanceof T.SkinnedMesh) assets.add(node.skeleton);
    if (!(node instanceof T.Sprite)) assets.add(node.geometry);
    for (const mat of [node.material].flat()) {
      // Removing a single player's die must not invalidate every costume in the room.
      if (closingScene || !sharedFinishes.has(mat)) assets.add(mat);
      if (mat.map) assets.add(mat.map);
      if (mat.emissiveMap) assets.add(mat.emissiveMap);
      if (mat.normalMap) assets.add(mat.normalMap);
      if (mat.bumpMap) assets.add(mat.bumpMap);
      if (mat.roughnessMap) assets.add(mat.roughnessMap);
    }
  });
  for (const asset of assets) asset.dispose();
}
