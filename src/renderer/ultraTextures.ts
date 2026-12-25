// Sharper textures that only the Ultra tank shows. A model may have some in `public/assets/ultra/`, one KTX2 file
// for each, listed here. They are fetched when Ultra is chosen, put on the model's materials while its tank is
// built, and freed with that tank: leaving Ultra is mostly to save memory, and the browser keeps the files, so
// coming back costs little more than unpacking them.
import * as THREE from 'three/webgpu';

/** A model's texture: `base` colour, `normal` map, or `data` (occlusion red, roughness green, metalness blue). */
export type UltraFile = { model: string; material: string; slot: 'base' | 'normal' | 'data' };

/** Every file there is. `tests/ultraTextures.test.ts` holds each to its model and to the format. */
export const ULTRA_TEXTURES: readonly UltraFile[] = [
  { model: 'volcano', material: 'volcano', slot: 'base' },
  { model: 'volcano', material: 'volcano', slot: 'normal' },
  ...['bush', 'table', 'rock_a', 'rock_b'].flatMap((material) => [
    { model: 'reef', material, slot: 'base' as const },
    { model: 'reef', material, slot: 'normal' as const },
  ]),
  { model: 'ruin', material: 'ruin', slot: 'normal' },
  { model: 'chest', material: 'chest', slot: 'normal' },
];

export const ultraPath = ({ model, material, slot }: UltraFile) => `assets/ultra/${model}.${material}.${slot}.ktx2`;

/** The material property that holds each slot in a loaded glTF. */
const PROPERTY = { base: 'map', normal: 'normalMap', data: 'aoMap' } as const;
/** A file that takes longer than this is given up, so that a switch cannot wait for ever. */
const TIMEOUT_MS = 60_000;

export type LoadedTexture = { file: UltraFile; texture: THREE.Texture };

export type TextureLoader = {
  load(url: string): Promise<THREE.Texture>;
  dispose(): void;
};

/**
 * Loads `files`, telling how many are done as a share. One that fails, is larger than `maxSize` or does not come is
 * left out without a word: the model keeps its own. When `signal` says so, none is wanted any more: what has come
 * is freed, and what comes later is too. (The downloads themselves run on, into the browser's cache.)
 */
export async function loadUltraTextures(
  files: readonly UltraFile[],
  createLoader: () => TextureLoader,
  maxSize: number,
  onProgress: (share: number) => void,
  signal?: AbortSignal,
): Promise<LoadedTexture[]> {
  if (files.length === 0 || signal?.aborted) return [];
  let loader: TextureLoader;
  try {
    loader = createLoader();
  } catch {
    return [];
  }
  let done = 0;
  const abandoned = new Promise<null>((give) => signal?.addEventListener('abort', () => give(null), { once: true }));
  const pending: Promise<unknown>[] = [];
  const loaded = await Promise.all(
    files.map(async (file) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let late = false;
      const loading = loader.load(ultraPath(file)).then((texture) => {
        if (!late && !signal?.aborted) return texture;
        texture.dispose();
        return null;
      });
      const timeout = new Promise<null>((give) => {
        timer = setTimeout(() => {
          late = true;
          give(null);
        }, TIMEOUT_MS);
      });
      pending.push(loading);
      let texture: THREE.Texture | null = null;
      try {
        texture = await Promise.race([loading, timeout, abandoned]);
      } catch {
        // Missing or unreadable.
      }
      clearTimeout(timer);
      if (!signal?.aborted) onProgress(++done / files.length);
      if (!texture) return null;
      const { width, height } = texture.image as { width: number; height: number };
      if (Math.max(width, height) > maxSize) {
        texture.dispose();
        return null;
      }
      return { file, texture };
    }),
  );
  const arrived = loaded.filter((one) => one !== null);
  if (signal?.aborted) {
    for (const { texture } of arrived) texture.dispose();
    // Disposing the loader now would cut off its own work.
    void Promise.allSettled(pending).then(() => loader.dispose());
    return [];
  }
  loader.dispose();
  return arrived;
}

/** How a texture is sampled, which a stand-in for it must be too. */
function sampleAs(next: THREE.Texture, own: THREE.Texture): void {
  next.colorSpace = own.colorSpace;
  next.wrapS = own.wrapS;
  next.wrapT = own.wrapT;
  next.channel = own.channel;
  next.offset.copy(own.offset);
  next.repeat.copy(own.repeat);
  next.rotation = own.rotation;
  next.anisotropy = own.anisotropy;
}

/**
 * Puts each texture on its model in `models`, everywhere the one it stands for is used. `restore` gives the models
 * their own back, which must be done once the tank is built, and `dispose` frees the textures with the tank.
 */
export function applyUltraTextures(
  models: Readonly<Record<string, THREE.Object3D>>,
  loaded: readonly LoadedTexture[],
): { restore(): void; dispose(): void } {
  const undo: (() => void)[] = [];
  for (const { file, texture } of loaded) {
    const materials: Record<string, unknown>[] = [];
    models[file.model]?.traverse((object) => {
      if (object instanceof THREE.Mesh) materials.push(object.material as Record<string, unknown>);
    });
    const own = materials.find((material) => material.name === file.material)?.[PROPERTY[file.slot]];
    if (!(own instanceof THREE.Texture)) continue;
    sampleAs(texture, own);
    for (const material of new Set(materials)) {
      for (const [property, value] of Object.entries(material)) {
        if (value !== own) continue;
        material[property] = texture;
        undo.push(() => (material[property] = own));
      }
    }
  }
  return {
    restore() {
      for (const one of undo.splice(0).reverse()) one();
    },
    dispose() {
      for (const { texture } of loaded) texture.dispose();
    },
  };
}
