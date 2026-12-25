import type { TankSize } from './settings';

/**
 * Metres. The origin is the centre of the tank floor, +y is up and +z is toward the viewer,
 * so the front pane is at z = depth / 2.
 */
export type Vec3 = { x: number; y: number; z: number };

export type TankDims = {
  width: number;
  /**
   * The height the picture is composed for: the camera, the decor, the plants, the gravel, the fish, the lamp's
   * distance and the look of its light all take their lengths from it.
   */
  framedHeight: number;
  /** How deep the water really is: its surface is above the picture, so the panes and the water reach up to here. */
  waterHeight: number;
  depth: number;
};

/**
 * The water's height against the framed height: just enough that the surface's back edge stays above the top of
 * the tallest picture (`FULL_WIDTH_FROM` and narrower), which needs up to 1.55, with room for ripples and drift.
 */
const WATER_OVER_FRAME = 1.57;

const dims = (width: number, framedHeight: number, depth: number): Readonly<TankDims> => ({
  width,
  framedHeight,
  waterHeight: framedHeight * WATER_OVER_FRAME,
  depth,
});

const TANK_DIMS: Record<TankSize, Readonly<TankDims>> = {
  60: dims(0.6, 0.35, 0.32),
  95: dims(0.95, 0.545, 0.51),
  130: dims(1.3, 0.74, 0.7),
};

export function tankDims(size: TankSize): Readonly<TankDims> {
  return TANK_DIMS[size];
}

/** Refractive index of water; the air's is 1. */
export const WATER_INDEX = 1.333;

/** The size of a tank against the 130 cm one, by height: lengths chosen for the 130 cm tank are scaled by it. */
export function tankScale(d: TankDims): number {
  return d.framedHeight / TANK_DIMS[130].framedHeight;
}

export const FOV_DEG = 37;

/** Camera height, distance and look-at height that frame the tank at a 37 degree vertical field of view. */
export function cameraFrame(d: TankDims): { y: number; z: number; targetY: number; fovDeg: typeof FOV_DEG } {
  const halfFov = ((FOV_DEG / 2) * Math.PI) / 180;
  return {
    y: 0.565 * d.framedHeight,
    z: d.depth / 2 + (0.425 * d.framedHeight) / Math.tan(halfFov),
    targetY: 0.545 * d.framedHeight,
    fovDeg: FOV_DEG,
  };
}

/** The camera drifts this far to each side and back once per period. */
const DRIFT_METRES = 0.01;
export const DRIFT_PERIOD_SECONDS = 48;

/** The camera's x at `time` seconds; it keeps looking at the middle of the tank. */
export function cameraDriftX(time: number): number {
  return DRIFT_METRES * Math.sin((Math.PI * 2 * time) / DRIFT_PERIOD_SECONDS);
}

/** The shape the picture is composed for, width over height. */
const COMPOSED_ASPECT = 16 / 9;
/** The widest and the narrowest picture: a window beyond them gets dark bars. */
export const WIDEST_ASPECT = 2.4;
export const NARROWEST_ASPECT = 5 / 4;
/** Narrower than this the water above is as tall as it gets, and the sides are trimmed instead. */
const FULL_WIDTH_FROM = 1.5;

/**
 * What the picture shows in a window of `aspect` (width over height), as the sides of its rectangle one metre ahead
 * of the camera. The floor's edge is always at the bottom: a wider window than 16:9 trims the water at the top, a
 * narrower one shows more of it, and only past `FULL_WIDTH_FROM` loses some of the sides.
 */
export function pictureWindow(aspect: number): { left: number; right: number; bottom: number; top: number } {
  const shape = Math.min(WIDEST_ASPECT, Math.max(NARROWEST_ASPECT, aspect));
  const tan = Math.tan(((FOV_DEG / 2) * Math.PI) / 180);
  const halfWidth = tan * COMPOSED_ASPECT * Math.min(1, shape / FULL_WIDTH_FROM);
  return { left: -halfWidth, right: halfWidth, bottom: -tan, top: -tan + (2 * halfWidth) / shape };
}

/** Height above the floor of the picture's top edge at depth `z`, in a window of `aspect`. */
export function viewTopAt(d: TankDims, z: number, aspect: number): number {
  const camera = cameraFrame(d);
  const pitch = Math.atan((camera.y - camera.targetY) / camera.z);
  return camera.y + (camera.z - z) * Math.tan(Math.atan(pictureWindow(aspect).top) - pitch);
}

/** How far to each side of the middle the picture reaches at depth `z`, in a window of `aspect`, through the drift. */
export function viewHalfWidthAt(d: TankDims, z: number, aspect: number): number {
  return (cameraFrame(d).z - z) * pictureWindow(aspect).right - DRIFT_METRES;
}

/** The largest frame, in whole pixels, of a shape the picture can take that fits inside the window. */
export function fitFrame(winW: number, winH: number): { width: number; height: number } {
  const width = Math.min(winW, Math.floor(winH * WIDEST_ASPECT));
  const height = Math.min(winH, Math.floor(winW / NARROWEST_ASPECT));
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
