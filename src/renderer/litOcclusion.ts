// Ambient occlusion for the lit surfaces only. The mirrors and the back pane are images, not surfaces: they take
// no occlusion (their materials have no lighting), yet they fill more than half of the picture.
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import type GTAONode from 'three/addons/tsl/display/GTAONode.js';
import { Discard, Fn, max, uniform, uv } from 'three/tsl';
import * as THREE from 'three/webgpu';

/**
 * 1 where the surface being drawn takes light, and so occlusion, and 0 on images: the pre-pass stores it. One
 * node for every pipeline, made here and nowhere else: the renderer keeps each pre-pass's outputs for good, and
 * with them whatever a node's update function can see. Made inside the pipeline's code, as a built page inlines
 * it, that was the whole of every tank ever built.
 */
export const litFlag: THREE.Node<'float'> = /*@__PURE__*/ uniform(1).onObjectUpdate(({ material }) =>
  (material as THREE.NodeMaterial).lights ? 1 : 0,
);

/**
 * As `ao()`, but a pixel of its buffer under which nothing is lit is left white, unworked. `lit` is the pre-pass
 * texture whose alpha holds `litFlag`.
 */
export function litOcclusion(
  depth: THREE.Node,
  normal: THREE.Node,
  camera: THREE.Camera,
  lit: THREE.TextureNode,
): GTAONode {
  const gtao = ao(depth, normal, camera);
  // `GTAONode` has no hook for this. Its `setup` makes `_ao` and sets the material's shader from it, so both are
  // changed after it; three.js is pinned, and `a test holds it.
  const inner = gtao as unknown as {
    setup(builder: THREE.NodeBuilder): unknown;
    _ao: () => THREE.Node<'vec4'>;
    _material: THREE.NodeMaterial;
  };
  const setup = inner.setup.bind(gtao);
  inner.setup = (builder) => {
    const output = setup(builder);
    const occlude = inner._ao;
    inner._ao = Fn(() => {
      // The pixels of the frame under this one: any lit one may be the one the occlusion is worked out for.
      const flags = lit.sample(uv()).gather(3);
      Discard(max(max(flags.x, flags.y), max(flags.z, flags.w)).lessThan(0.5));
      return occlude();
    }) as unknown as () => THREE.Node<'vec4'>;
    inner._material.fragmentNode = inner._ao();
    return output;
  };
  return gtao;
}
