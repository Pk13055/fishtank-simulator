// A pattern over a rectangle of the plane, worked out once into a texture and read from there: for noise that
// never changes, which would otherwise be worked out again for every pixel of every frame.
import { texture, uv, vec2 } from 'three/tsl';
import * as THREE from 'three/webgpu';

/**
 * The rectangle a field covers, and its texels per unit. Noise with a cell a unit wide needs some 30 of them for
 * the linear reading between them not to show.
 */
export type FieldArea = { from: readonly [number, number]; size: readonly [number, number]; texelsPerUnit: number };

export type BakedField = {
  /** The pattern at `point`, which must lie in the area: outside it the edge's value is read. */
  at(point: THREE.Node<'vec2'>): THREE.Node<'vec4'>;
  dispose(): void;
};

/** Draws `pattern` over `area` now, keeping as many of its values as `format` has channels, as half floats. */
export function bakeField(
  renderer: THREE.WebGPURenderer,
  { from, size, texelsPerUnit }: FieldArea,
  format: THREE.PixelFormat,
  pattern: (point: THREE.Node<'vec2'>) => THREE.Node<'vec4'>,
): BakedField {
  const corner = vec2(from[0], from[1]);
  const span = vec2(size[0], size[1]);
  const target = new THREE.RenderTarget(Math.ceil(size[0] * texelsPerUnit), Math.ceil(size[1] * texelsPerUnit), {
    type: THREE.HalfFloatType,
    format,
    depthBuffer: false,
  });
  const material = new THREE.NodeMaterial();
  material.fragmentNode = pattern(uv().mul(span).add(corner));
  material.blending = THREE.NoBlending;
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  new THREE.QuadMesh(material).render(renderer);
  renderer.setRenderTarget(previous);
  material.dispose();
  return {
    at: (point) => texture(target.texture, point.sub(corner).div(span)),
    dispose: () => target.dispose(),
  };
}
