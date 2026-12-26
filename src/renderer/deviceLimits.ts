// What the GPU can hold: the picture's pixel ratio and supersampling, and a tier's targets, kept within the
// largest texture the device makes.
import type * as THREE from 'three/webgpu';
import type { ScaleMode } from './dynamicScale';
import type { Quality } from './quality';

/** The most pixels a scene pass is given, supersampled: a 4K picture at 1.5 and a little over. */
export const MAX_SCENE_PIXELS = 24e6;
/** The pixel ratio outside `ultra`, whatever the screen's. */
const MOST_RATIO = 2;

/**
 * The canvas's pixel ratio and the tier's supersampling for a picture of `width` by `height` CSS pixels on a
 * screen of `screenRatio`. `ultra` takes the screen's ratio whole. Where the device or `MAX_SCENE_PIXELS` will
 * not hold them, supersampling is given up first, then ratio.
 */
export function pictureSizes(
  width: number,
  height: number,
  screenRatio: number,
  mode: ScaleMode,
  supersample: number,
  maxTexture: number,
): { pixelRatio: number; supersample: number } {
  /** The most pixels of the scene to a CSS pixel along each side. */
  const most = Math.min(maxTexture / Math.max(width, height), Math.sqrt(MAX_SCENE_PIXELS / (width * height)));
  const pixelRatio = Math.min(screenRatio, mode === 'ultra' ? Infinity : MOST_RATIO, most);
  return { pixelRatio, supersample: Math.max(1, Math.min(supersample, most / pixelRatio)) };
}

/** `quality` with no target of its own larger than `maxTexture` on a side. */
export function limitQuality(quality: Quality, maxTexture: number): Quality {
  const fit = (size: number) => Math.min(size, maxTexture);
  return {
    ...quality,
    shadowMap: fit(quality.shadowMap),
    sunShadowMap: fit(quality.sunShadowMap),
    caustics: fit(quality.caustics),
    ripple: fit(quality.ripple),
  };
}

/** The largest side of a texture the renderer's device makes. */
export function maxTextureSize(renderer: THREE.WebGPURenderer): number {
  const backend = renderer.backend as unknown as {
    device?: { limits: { maxTextureDimension2D: number } };
    gl?: WebGL2RenderingContext;
  };
  if (backend.device) return backend.device.limits.maxTextureDimension2D;
  const gl = backend.gl!;
  return gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
}

/**
 * Watches the GPU for what it cannot hold. The returned function ends the watch and rejects if anything asked of
 * the GPU since failed: WebGPU says so only when asked, and draws nothing meanwhile.
 */
export function watchGpu(renderer: THREE.WebGPURenderer): () => Promise<void> {
  const backend = renderer.backend as unknown as { device?: GpuErrors; gl?: WebGL2RenderingContext };
  const { device, gl } = backend;
  device?.pushErrorScope('out-of-memory');
  device?.pushErrorScope('validation');
  let over = false;
  return async () => {
    if (over) return;
    over = true;
    if (device) {
      const errors = await Promise.all([device.popErrorScope(), device.popErrorScope()]);
      const error = errors.find((one) => one !== null);
      if (error) throw new Error(`the GPU could not: ${error.message}`);
    } else if (gl) {
      const code = gl.getError();
      if (code !== gl.NO_ERROR || gl.isContextLost()) throw new Error(`the GPU could not: WebGL error ${code}`);
    }
  };
}

type GpuErrors = {
  pushErrorScope(filter: 'out-of-memory' | 'validation'): void;
  popErrorScope(): Promise<{ message: string } | null>;
};
