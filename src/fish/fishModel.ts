import * as THREE from 'three/webgpu';
import type { createAssetLoader } from '../renderer/assets';
import type { Species } from './species';

/**
 * Loads a fish built by its script in `tools/blender/`: from nose to tail tip 1 unit long, centred, head toward
 * +x, +y up. Its meshes are told apart by their materials' names: `_skin`, `_eye`, `_fin` (alpha blended: the
 * pectorals, and as `_median_fin` the see-through median fins and pelvics), and on some `_veil` (sheer median
 * fins, painted with their clearness), `_pelvic` and `_streamer`; a fish of long separate fins has `_ray` (their
 * rods, opaque) and `_web` (their membranes, blended), and in its second UV the slope of the fin mask (see `Plume`
 * in `species.ts`). A part named `<part>_far` is a light version of `<part>`, with the same material, which the
 * mirrors and shadows draw in its place.
 *
 * The `color` attribute is not a colour but the shader masks: R = fin (0 on the body to 1 at a fin's edge),
 * G = thinness, B = pectoral fin, and on a `_median_fin` A = the distance to its nearer side edge. Meshopt
 * packing keeps each mesh's true size and position in its node transform, so the geometry alone is not to scale.
 */
export async function loadFishModel(
  assets: ReturnType<typeof createAssetLoader>,
  species: Pick<Species, 'asset'>,
  onProgress?: (fraction: number) => void,
): Promise<THREE.Group> {
  const gltf = await assets.load(species.asset!, onProgress);
  gltf.scene.traverse((object) => {
    // GLTFLoader multiplies a `color` attribute into the base colour, which would paint the masks on.
    if (object instanceof THREE.Mesh) (object.material as THREE.MeshStandardMaterial).vertexColors = false;
  });
  return gltf.scene;
}
