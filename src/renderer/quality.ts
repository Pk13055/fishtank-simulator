import type { ScaleLimits } from './dynamicScale';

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
  surfaceMirrorScale: number;
  /** Resolution scale of the two side pane mirrors, where `sideMirrors` has them. */
  sideMirrorScale: number;
  sideMirrors: boolean;
  /** Share of the floor's pebbles that are laid, 0 to 1. */
  pebbles: number;
};

/** The fixed increments the scene's scale moves in, from the most down, in either `ScaleMode`. */
export const SCALE_STEPS: readonly number[] = [1, 0.9, 0.8, 0.7, 0.6, 0.5];
/** Texels per side of the caustics texture, on every tier. */
export const CAUSTICS_RESOLUTION = 1024;
/** Texels per side of the map of what the window lets through of the sun, on every tier. */
export const SUN_MAP_RESOLUTION = 256;
/** Lamp rays across the width of the grid that makes the caustics, on every tier; its cells are square. */
export const CAUSTICS_GRID = 256;

const TIERS: Record<QualityTier, Quality> = {
  low: { sceneScale: { min: 0.5, start: 0.67, max: 0.67 }, shadowMap: 1024, sunShadowMap: 512, ripple: 128, shaftSteps: 0, aoScale: 0, aoSamples: 0, shaftScale: 0, shaftBlur: 0, bloomScale: 0, surfaceMirrorScale: 0.5, sideMirrorScale: 0, sideMirrors: false, pebbles: 0.35 },
  high: { sceneScale: { min: 0.5, start: 1, max: 1 }, shadowMap: 2048, sunShadowMap: 1024, ripple: 256, shaftSteps: 16, aoScale: 0.5, aoSamples: 16, shaftScale: 0.5, shaftBlur: 3, bloomScale: 0.5, surfaceMirrorScale: 1, sideMirrorScale: 0.5, sideMirrors: true, pebbles: 1 },
  ultra: { sceneScale: { min: 0.5, start: 1, max: 1 }, shadowMap: 4096, sunShadowMap: 2048, ripple: 512, shaftSteps: 32, aoScale: 1, aoSamples: 16, shaftScale: 0.5, shaftBlur: 3, bloomScale: 0.5, surfaceMirrorScale: 1, sideMirrorScale: 1, sideMirrors: true, pebbles: 1 },
};

export function getQuality(tier: QualityTier): Quality {
  return TIERS[tier];
}

/** Resolves `?quality=`. A missing or unknown value gives the backend's default: `high` on WebGPU, `low` on WebGL 2. */
export function pickTier(param: string | null, isWebGPU: boolean): QualityTier {
  if (param === 'low' || param === 'high' || param === 'ultra') return param;
  return isWebGPU ? 'high' : 'low';
}
