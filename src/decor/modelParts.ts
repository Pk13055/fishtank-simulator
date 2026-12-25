// Taking parts out of a loaded model: see the ownership rule on `Models`.
import * as THREE from 'three/webgpu';

export function meshNamed(model: THREE.Group, name: string): THREE.Mesh {
  const part = model.getObjectByName(name);
  if (!(part instanceof THREE.Mesh)) throw new Error(`the model has no mesh named ${name}`);
  return part;
}

/**
 * A copy of the mesh's geometry in model units, as float attributes: meshopt packing keeps size and place in
 * the node transform. Nothing is shared with the model.
 */
export function bakedGeometry(mesh: THREE.Mesh): THREE.BufferGeometry {
  mesh.updateWorldMatrix(true, false);
  const source = mesh.geometry;
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(source.index?.clone() ?? null);
  for (const name of Object.keys(source.attributes)) {
    const from = source.getAttribute(name);
    const baked = new THREE.BufferAttribute(new Float32Array(from.count * from.itemSize), from.itemSize);
    for (let i = 0; i < from.count; i++) {
      for (let c = 0; c < from.itemSize; c++) baked.setComponent(i, c, from.getComponent(i, c));
    }
    geometry.setAttribute(name, baked);
  }
  // Positions, normals and tangents follow the node's place, turn and size.
  geometry.applyMatrix4(mesh.matrixWorld);
  return geometry;
}
