import * as THREE from 'three/webgpu';
import type { createAssetLoader } from '../renderer/assets';
import { SPECIES } from './species';

/**
 * Loads the angelfish built by `tools/blender/angelfish.py`: 1 unit long, centred, head toward +x,
 * +y up. It holds the meshes `angelfish_body`, `angelfish_eyes` and `angelfish_pectorals` (alpha
 * blended).
 *
 * The `color` attribute of the body and pectorals is not a colour but the shader masks: R = fin (0 on
 * the body to 1 at a fin's edge), G = thinness, B = pectoral fin. Meshopt packing keeps each mesh's true size and position
 * in its node transform, so the geometry alone is not to scale.
 */
export async function loadAngelfish(
  assets: ReturnType<typeof createAssetLoader>,
  onProgress?: (fraction: number) => void,
): Promise<THREE.Group> {
  const gltf = await assets.load(SPECIES.angelfish.asset, onProgress);
  gltf.scene.traverse((object) => {
    // GLTFLoader multiplies a `color` attribute into the base colour, which would paint the masks on.
    if (object instanceof THREE.Mesh) (object.material as THREE.MeshStandardMaterial).vertexColors = false;
  });
  return gltf.scene;
}
