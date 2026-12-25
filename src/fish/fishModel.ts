import * as THREE from 'three/webgpu';
import type { createAssetLoader } from '../renderer/assets';
import type { Species } from './species';

/**
 * Loads a fish built by its script in `tools/blender/`: from nose to tail tip 1 unit long, centred, head toward
 * +x, +y up. Its meshes are told apart by their materials' names: `_skin`, `_eye`, `_fin` (the pectorals, alpha
 * blended), and on some `_pelvic` and `_streamer`.
 *
 * The `color` attribute is not a colour but the shader masks: R = fin (0 on the body to 1 at a fin's edge),
 * G = thinness, B = pectoral fin. Meshopt packing keeps each mesh's true size and position in its node
 * transform, so the geometry alone is not to scale.
 */
export async function loadFishModel(
  assets: ReturnType<typeof createAssetLoader>,
  species: Species,
  onProgress?: (fraction: number) => void,
): Promise<THREE.Group> {
  const gltf = await assets.load(species.asset, onProgress);
  gltf.scene.traverse((object) => {
    // GLTFLoader multiplies a `color` attribute into the base colour, which would paint the masks on.
    if (object instanceof THREE.Mesh) (object.material as THREE.MeshStandardMaterial).vertexColors = false;
  });
  return gltf.scene;
}
