// The anisotropy of the loaded models' textures and of the painted leaves, which every tank shares: a tier may
// filter them sharper, and another puts them back.
import * as THREE from 'three/webgpu';
import type { Quality } from './quality';

/** What each texture was loaded with. */
const loaded = new WeakMap<THREE.Texture, number>();

function filter(texture: THREE.Texture, value: number): void {
  const own = loaded.get(texture) ?? texture.anisotropy;
  loaded.set(texture, own);
  const next = value || own;
  if (texture.anisotropy === next) return;
  texture.anisotropy = next;
  texture.needsUpdate = true;
}

/** Filters every texture of `models`' materials, and `textures`, with `value`, or with 0 as they were loaded. */
export function setAnisotropy(models: readonly THREE.Object3D[], textures: readonly THREE.Texture[], value: number): void {
  for (const texture of textures) filter(texture, value);
  for (const model of models) {
    model.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      for (const one of Object.values(object.material as object)) {
        if (one instanceof THREE.Texture) filter(one, value);
      }
    });
  }
}

/**
 * Filters the textures as `quality` has them: the floor's, seen at a grazing angle, by `floorAnisotropy`, the
 * other models' and the leaves' by `anisotropy`. The one place both are set, so that a tank shown again after its
 * build is filtered as it was built.
 */
export function filterTextures(
  models: readonly THREE.Object3D[],
  floor: THREE.Object3D,
  leaves: readonly THREE.Texture[],
  quality: Pick<Quality, 'anisotropy' | 'floorAnisotropy'>,
): void {
  setAnisotropy(models.filter((model) => model !== floor), leaves, quality.anisotropy);
  setAnisotropy([floor], [], quality.floorAnisotropy);
}
