// three.js's temporal upscale, kept steady while the scene's resolution changes: its history is at the frame's
// size, and lasts. It is our copy of the node, which clips that history always.
import type TAAUNode from 'three/addons/tsl/display/TAAUNode.js';
import type * as THREE from 'three/webgpu';
import { taau } from './clippedTaauNode.js';

/** The private member of `TAAUNode` that is changed here; three.js is pinned, and a test watches for a change. */
type Reprojection = {
  depthNode: THREE.TextureNode;
  previousDepthNode: THREE.TextureNode;
  needsHistoryReset(): boolean;
  update(renderer: THREE.Renderer): void;
};

/**
 * As `taau()`. That one starts its history over, with a frame of the low-resolution scene stretched up, whenever
 * the depth it is given changes size. It need not: the last frame's depth is read by where it is on screen, at
 * any size, and only the copy of this frame's needs a texture of the same size.
 */
export function steadyTaau(beauty: THREE.TextureNode, depth: THREE.TextureNode, motion: THREE.TextureNode, camera: THREE.Camera): TAAUNode {
  const node = taau(beauty, depth, motion, camera);
  const reprojection = (node as unknown as { _reprojection: Reprojection })._reprojection;
  // The node still starts over when the frame itself changes size, which its history's size tells it.
  reprojection.needsHistoryReset = () => false;
  const update = reprojection.update.bind(reprojection);
  reprojection.update = (renderer) => {
    const now = reprojection.depthNode.value as THREE.DepthTexture;
    const previous = reprojection.previousDepthNode.value as THREE.DepthTexture;
    if (previous.image.width !== now.image.width || previous.image.height !== now.image.height) {
      previous.image.width = now.image.width;
      previous.image.height = now.image.height;
      previous.format = now.format;
      previous.type = now.type;
      previous.needsUpdate = true;
    }
    update(renderer);
  };
  return node;
}
