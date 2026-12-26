import type { ScaleLimits, ScaleMode } from './dynamicScale';

export type QualityTier = 'low' | 'high' | 'ultra';

/** Per-tier render settings (AGENTS.md section 11). A `shaftSteps` or `aoScale` of 0 turns the effect off. */
export type Quality = {
  /** The share of the frame's width and height that the scene is rendered at, as the frame rate asks. */
  sceneScale: ScaleLimits;
  shadowMap: number;
  /** Texels per side of the sun's shadow map. */
  sunShadowMap: number;
  ripple: number;
  shaftSteps: number;
  aoScale: number;
  /** Samples of the ambient occlusion per pixel. */
  aoSamples: number;
  /** Size of the shafts' buffer as a share of the frame, and the radius of its blur in that buffer's pixels. */
  shaftScale: number;
  shaftBlur: number;
  /** Size of the bloom's first buffer as a share of the frame, or 0 for no bloom. */
  bloomScale: number;
  /** Resolution scale of the two side pane mirrors, where `sideMirrors` has them. */
  sideMirrorScale: number;
  sideMirrors: boolean;
  /** Share of the floor's pebbles that are laid, 0 to 1. */
  pebbles: number;
  /** The scene passes render at this times the scale, and the temporal resolve brings them down to the frame. */
  supersample: number;
  /** Anisotropy of the models' and leaves' textures, or 0 to leave them as they were loaded. */
  anisotropy: number;
  /** Anisotropy of the floor's textures, which the camera sees at a grazing angle. */
  floorAnisotropy: number;
  /** Texels per side of the caustics texture, a power of two. */
  caustics: number;
};

/** The fixed increments the scene's scale moves in, from the most down, in either `ScaleMode`. */
export const SCALE_STEPS: readonly number[] = [1, 0.9, 0.8, 0.7, 0.6, 0.5];
/** Texels per side of the map of what the window lets through of the sun, on every tier. */
export const SUN_MAP_RESOLUTION = 256;
/** Lamp rays across the width of the grid that makes the caustics, on every tier; its cells are square. */
export const CAUSTICS_GRID = 256;

const TIERS: Record<QualityTier, Quality> = {
  low: { sceneScale: { min: 0.5, start: 0.67, max: 0.67 }, shadowMap: 1024, sunShadowMap: 512, ripple: 128, shaftSteps: 0, aoScale: 0, aoSamples: 0, shaftScale: 0, shaftBlur: 0, bloomScale: 0, sideMirrorScale: 0, sideMirrors: false, pebbles: 0.35, supersample: 1, anisotropy: 0, floorAnisotropy: 8, caustics: 1024 },
  high: { sceneScale: { min: 0.5, start: 1, max: 1 }, shadowMap: 2048, sunShadowMap: 1024, ripple: 256, shaftSteps: 16, aoScale: 0.5, aoSamples: 16, shaftScale: 0.5, shaftBlur: 3, bloomScale: 0.5, sideMirrorScale: 0.5, sideMirrors: true, pebbles: 1, supersample: 1, anisotropy: 0, floorAnisotropy: 8, caustics: 1024 },
  ultra: { sceneScale: { min: 0.5, start: 1, max: 1 }, shadowMap: 4096, sunShadowMap: 2048, ripple: 256, shaftSteps: 16, aoScale: 1, aoSamples: 16, shaftScale: 0.5, shaftBlur: 3, bloomScale: 0.5, sideMirrorScale: 1, sideMirrors: true, pebbles: 1, supersample: 1.5, anisotropy: 16, floorAnisotropy: 16, caustics: 2048 },
};

export function getQuality(tier: QualityTier): Quality {
  return TIERS[tier];
}

/** The tier a mode draws: `ultra` has its own, whatever `?quality=` says, which picks the other modes'. */
export function tierFor(mode: ScaleMode, param: string | null, isWebGPU: boolean): QualityTier {
  return mode === 'ultra' ? 'ultra' : pickTier(param, isWebGPU);
}

/** Resolves `?quality=`. A missing or unknown value gives the backend's default: `high` on WebGPU, `low` on WebGL 2. */
export function pickTier(param: string | null, isWebGPU: boolean): QualityTier {
  if (param === 'low' || param === 'high' || param === 'ultra') return param;
  return isWebGPU ? 'high' : 'low';
}
