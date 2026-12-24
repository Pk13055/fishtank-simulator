import type { TankSize } from './settings';
import { tankDims, type TankDims } from './tank';

export type DecorId = 'volcano' | 'tiki' | 'chest' | 'hut' | 'plant';

/**
 * One piece of decor, in metres. It stands on the gravel at (`x`, `z`), turned `rotY` radians about +y,
 * and fits inside an upright cylinder of this `radius` and `height`.
 */
export type Placement = { id: DecorId; x: number; z: number; rotY: number; height: number; radius: number };

/** A placement in the 130 cm tank, with `x` and `z` as fractions of half the width and half the depth. */
type Spot = { id: DecorId; x: number; z: number; rotY: number; height: number; radius: number; minSize: TankSize };

const SPOTS: readonly Spot[] = [
  { id: 'volcano', x: -0.42, z: -0.35, rotY: 0, height: 0.33, radius: 0.21, minSize: 60 },
  { id: 'tiki', x: 0.55, z: -0.28, rotY: -0.38, height: 0.19, radius: 0.065, minSize: 60 },
  { id: 'chest', x: 0.1, z: 0.12, rotY: 0.4, height: 0.085, radius: 0.065, minSize: 60 },
  { id: 'hut', x: 0.16, z: -0.55, rotY: -0.3, height: 0.215, radius: 0.13, minSize: 95 },
  { id: 'plant', x: -0.08, z: -0.82, rotY: 4.1, height: 0.47, radius: 0.045, minSize: 60 },
  { id: 'plant', x: 0.86, z: -0.62, rotY: 1, height: 0.53, radius: 0.045, minSize: 60 },
  { id: 'plant', x: -0.9, z: -0.15, rotY: 2.4, height: 0.4, radius: 0.045, minSize: 60 },
  { id: 'plant', x: 0.7, z: -0.78, rotY: 5.7, height: 0.58, radius: 0.045, minSize: 95 },
  { id: 'plant', x: -0.8, z: 0.3, rotY: 0.3, height: 0.25, radius: 0.045, minSize: 95 },
];

/** The decor of one tank size, at the same places relative to the tank and scaled to fit it. */
export function layoutDecor(size: TankSize): Placement[] {
  const d = tankDims(size);
  // The depth shrinks fastest from tank to tank, so scaling by it keeps neighbours from touching.
  const scale = d.depth / tankDims(130).depth;
  return SPOTS.filter((spot) => size >= spot.minSize).map(({ id, x, z, rotY, height, radius }) => ({
    id,
    x: (x * d.width) / 2,
    z: (z * d.depth) / 2,
    rotY,
    height: height * scale,
    radius: radius * scale,
  }));
}

/** Height of the gravel surface above the tank floor at (`x`, `z`): gently uneven and banked up toward the back. */
export function groundHeight(x: number, z: number, d: TankDims): number {
  const bankStart = 0.1 * d.depth;
  const t = Math.min(1, Math.max(0, (bankStart - z) / (bankStart + d.depth / 2)));
  const bank = 0.03 * t * t * (3 - 2 * t);
  const bumps = 0.012 * Math.sin(x * 9 + 1) * Math.cos(z * 8);
  return (d.height / tankDims(130).height) * (0.026 + bumps + bank);
}
