// The anisotropy of the loaded models' textures and of the painted leaves, which every tank shares: a tier may
// filter them sharper, and another puts them back.
import * as THREE from 'three/webgpu';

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
