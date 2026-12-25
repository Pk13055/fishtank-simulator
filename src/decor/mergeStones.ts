// The stones of the floor as one mesh. Drawn as instances, each shape was a draw call of its own in every pass,
// and a draw call costs the CPU far more than these few vertices cost the GPU twice.
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** A stone's shape, where it lies and its tone. */
export type LaidStone = { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; tone: THREE.Color };

/** The height of each vertex on its own stone, before it was laid: what `positionGeometry.y` was to an instance. */
export const STONE_HEIGHT = 'stoneHeight';

/** Every stone laid where it lies, with its tone as vertex colour. The shapes stay the caller's. */
export function mergeStones(stones: readonly LaidStone[]): THREE.BufferGeometry {
  const parts = stones.map(({ geometry, matrix, tone }) => {
    const part = new THREE.BufferGeometry();
    const own = geometry.getAttribute('position');
    const count = own.count;
    part.setAttribute('position', own.clone().applyMatrix4(matrix));
    part.setAttribute('normal', geometry.getAttribute('normal').clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(matrix)));
    part.setAttribute(STONE_HEIGHT, new THREE.BufferAttribute(Float32Array.from({ length: count }, (_, i) => own.getY(i)), 1));
    const colour = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) colour.set([tone.r, tone.g, tone.b], i * 3);
    part.setAttribute('color', new THREE.BufferAttribute(colour, 3));
    part.setIndex(geometry.index ? geometry.index.clone() : [...Array(count).keys()]);
    return part;
  });
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}
