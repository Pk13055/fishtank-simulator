import type * as THREE from 'three/webgpu';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

/** A loader for single KTX2 files, made when one is wanted; `dispose` stops its transcoder workers. */
export function createTextureLoader(renderer: THREE.WebGPURenderer): { load(url: string): Promise<THREE.Texture>; dispose(): void } {
  const loader = new KTX2Loader().detectSupport(renderer);
  return {
    load: (url) => loader.loadAsync(url),
    dispose: () => loader.dispose(),
  };
}

/**
 * Loader for the .glb files that `tools/pack-assets.sh` writes to `public/assets/`.
 * `renderer` must be initialised. Call `dispose` when done loading to stop the transcoder workers.
 * The asset named `breakAsset` is requested from a path that does not exist, to exercise the failure path.
 */
export function createAssetLoader(
  renderer: THREE.WebGPURenderer,
  { breakAsset }: { breakAsset?: string | null } = {},
): {
  load(name: string, onProgress?: (fraction: number) => void): Promise<GLTF>;
  dispose(): void;
} {
  // With no transcoder path set, KTX2Loader takes the Basis transcoder from three's own files.
  const ktx2Loader = new KTX2Loader().detectSupport(renderer);
  const gltfLoader = new GLTFLoader().setKTX2Loader(ktx2Loader).setMeshoptDecoder(MeshoptDecoder);

  return {
    /** Loads `assets/<name>.glb`; rejects with an error naming that file. */
    async load(name, onProgress) {
      const url = `assets/${name}.glb`;
      try {
        const request = name === breakAsset ? `assets/broken/${name}.glb` : url;
        const gltf = await gltfLoader.loadAsync(request, (event) => {
          if (event.lengthComputable) onProgress?.(event.loaded / event.total);
        });
        // GLTFLoader resolves a texture that failed to load as null and keeps going.
        const textures = await gltf.parser.getDependencies('texture');
        if (textures.includes(null)) throw new Error('a texture failed to load');
        return gltf;
      } catch (cause) {
        throw new Error(`Couldn't load ${url}`, { cause });
      }
    },
    dispose() {
      ktx2Loader.dispose();
    },
  };
}
