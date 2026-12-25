import type { TankSize } from './settings';

/**
 * Metres. The origin is the centre of the tank floor, +y is up and +z is toward the viewer,
 * so the front pane is at z = depth / 2.
 */
export type Vec3 = { x: number; y: number; z: number };

export type TankDims = { width: number; height: number; depth: number };

const TANK_DIMS: Record<TankSize, Readonly<TankDims>> = {
  60: { width: 0.6, height: 0.35, depth: 0.32 },
  95: { width: 0.95, height: 0.545, depth: 0.51 },
  130: { width: 1.3, height: 0.74, depth: 0.7 },
};

export function tankDims(size: TankSize): Readonly<TankDims> {
  return TANK_DIMS[size];
}

/** Refractive index of water; the air's is 1. */
export const WATER_INDEX = 1.333;

/** The size of a tank against the 130 cm one, by height: lengths chosen for the 130 cm tank are scaled by it. */
export function tankScale(d: TankDims): number {
  return d.height / TANK_DIMS[130].height;
}

const FOV_DEG = 37;

/** Camera height, distance and look-at height that frame the tank at a 37 degree vertical field of view. */
export function cameraFrame(d: TankDims): { y: number; z: number; targetY: number; fovDeg: typeof FOV_DEG } {
  const halfFov = ((FOV_DEG / 2) * Math.PI) / 180;
  return {
    y: 0.565 * d.height,
    z: d.depth / 2 + (0.425 * d.height) / Math.tan(halfFov),
    targetY: 0.545 * d.height,
    fovDeg: FOV_DEG,
  };
}

/** The largest 16:9 frame, in whole pixels, that fits inside the window. */
export function fitFrame(winW: number, winH: number): { width: number; height: number } {
  const width = Math.min(winW, Math.floor((winH * 16) / 9));
  const height = Math.min(winH, Math.floor((winW * 9) / 16));
  return { width, height };
}

/**
 * Length of the line from `cam` to `p` that lies behind the front pane (z < `frontZ`), where the water is. `cam`
 * must be in front of the pane (z > `frontZ`); behind it the result means nothing.
 */
export function waterPath(p: Vec3, cam: Vec3, frontZ: number): number {
  if (p.z >= frontZ) return 0;
  const distance = Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z);
  return (distance * (frontZ - p.z)) / (cam.z - p.z);
}
