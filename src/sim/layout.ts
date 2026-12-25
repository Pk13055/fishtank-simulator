import type { TankSize } from './settings';
import { tankDims, type TankDims } from './tank';

export type DecorId = 'volcano' | 'tiki' | 'chest' | 'ruin' | 'plant';

/** What grows in a clump: a tall ribbon grass, a feathery green *Caulerpa*, or a low, finely branched red alga. */
export type PlantSpecies = 'eelgrass' | 'feather' | 'red';

/**
 * One piece of decor, in metres. It stands on the gravel at (`x`, `z`), turned `rotY` radians about +y,
 * and fits inside an upright cylinder of this `radius` and `height`.
 */
export type Placement = {
  id: DecorId;
  x: number;
  z: number;
  rotY: number;
  height: number;
  radius: number;
  /** Of a `plant` only. */
  plant?: PlantSpecies;
};

/** A placement in the 130 cm tank, with `x` and `z` as fractions of half the width and half the depth. */
type Spot = Placement & { minSize: TankSize };

const SPOTS: readonly Spot[] = [
  { id: 'volcano', x: -0.42, z: -0.35, rotY: 0, height: 0.33, radius: 0.21, minSize: 60 },
  { id: 'tiki', x: 0.55, z: -0.28, rotY: -0.38, height: 0.19, radius: 0.065, minSize: 60 },
  { id: 'chest', x: 0.1, z: 0.12, rotY: 0.4, height: 0.085, radius: 0.065, minSize: 60 },
  { id: 'ruin', x: 0.18, z: -0.557, rotY: -0.3, height: 0.24, radius: 0.137, minSize: 95 },
];

/**
 * The plant clumps: thickest in the back corners and beside decor, clear of the window's middle, the bubble
 * columns and the open front gravel. A clump's cylinder holds all its leaves at rest.
 */
const PLANT_SPOTS: readonly Spot[] = [
  { id: 'plant', plant: 'eelgrass', x: 0.897, z: -0.789, rotY: 0, height: 0.55, radius: 0.064, minSize: 60 },
  { id: 'plant', plant: 'eelgrass', x: -0.892, z: -0.371, rotY: 0, height: 0.5, radius: 0.066, minSize: 60 },
  { id: 'plant', plant: 'feather', x: 0.885, z: 0.057, rotY: 0, height: 0.27, radius: 0.07, minSize: 60 },
  { id: 'plant', plant: 'feather', x: -0.885, z: 0.043, rotY: 0, height: 0.24, radius: 0.068, minSize: 60 },
  { id: 'plant', plant: 'red', x: -0.854, z: 0.443, rotY: 0, height: 0.11, radius: 0.062, minSize: 60 },
  { id: 'plant', plant: 'red', x: 0.729, z: -0.463, rotY: 0, height: 0.13, radius: 0.055, minSize: 60 },
  { id: 'plant', plant: 'feather', x: 0.717, z: -0.831, rotY: 0, height: 0.34, radius: 0.05, minSize: 95 },
  { id: 'plant', plant: 'eelgrass', x: 0.905, z: -0.337, rotY: 0, height: 0.43, radius: 0.058, minSize: 95 },
  { id: 'plant', plant: 'eelgrass', x: -0.932, z: -0.880, rotY: 0, height: 0.56, radius: 0.04, minSize: 95 },
  { id: 'plant', plant: 'red', x: 0.885, z: 0.500, rotY: 0, height: 0.1, radius: 0.06, minSize: 95 },
  { id: 'plant', plant: 'red', x: -0.054, z: -0.863, rotY: 0, height: 0.1, radius: 0.046, minSize: 95 },
  { id: 'plant', plant: 'eelgrass', x: 0.569, z: -0.857, rotY: 0, height: 0.45, radius: 0.04, minSize: 130 },
  { id: 'plant', plant: 'red', x: 0.711, z: -0.029, rotY: 0, height: 0.09, radius: 0.046, minSize: 130 },
  { id: 'plant', plant: 'red', x: 0.346, z: -0.014, rotY: 0, height: 0.085, radius: 0.048, minSize: 130 },
  { id: 'plant', plant: 'feather', x: -0.843, z: 0.800, rotY: 0, height: 0.17, radius: 0.055, minSize: 130 },
];

/**
 * The share of a clump's radius and height that is solid to the fish. A real fish brushes through the soft outer
 * leaves and over the thin tips, and goes round only the dense stems in the middle.
 */
const PLANT_CORE_RADIUS = 0.45;
const PLANT_CORE_HEIGHT = 0.6;

/** The decor as the fish have to avoid it: all of it, but of a plant only its core. */
export function fishObstacles(placements: readonly Placement[]): Placement[] {
  return placements.map((p) =>
    p.id === 'plant' ? { ...p, radius: p.radius * PLANT_CORE_RADIUS, height: p.height * PLANT_CORE_HEIGHT } : p,
  );
}

/** The decor of one tank size, at the same places relative to the tank and scaled to fit it. */
export function layoutDecor(size: TankSize): Placement[] {
  const d = tankDims(size);
  // The depth shrinks fastest from tank to tank, so scaling by it keeps neighbours from touching.
  const scale = d.depth / tankDims(130).depth;
  return [...SPOTS, ...PLANT_SPOTS].filter((spot) => size >= spot.minSize).map(({ id, x, z, rotY, height, radius, plant }) => ({
    id,
    x: (x * d.width) / 2,
    z: (z * d.depth) / 2,
    rotY,
    height: height * scale,
    radius: radius * scale,
    plant,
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

/** How a source gurgles: busily, slowly with long lulls, or a single blip now and then. */
export type BubbleRhythm = 'lively' | 'lazy' | 'blip';

/**
 * Where a column of bubbles starts, in metres: the top of an air stone or the chest's opening. `rate` is bubbles
 * per second on average and `spread` the column's radius where it reaches the surface.
 */
export type BubbleSource = { x: number; y: number; z: number; rate: number; spread: number; rhythm: BubbleRhythm };

/** Height of an air stone, half of which is sunk in the gravel. */
export const AIR_STONE_HEIGHT = 0.02;
const CHEST_RATE = 0.6;
/** Column radius at the surface of the 130 cm tank. */
const STONE_SPREAD = 0.05;
const CHEST_SPREAD = 0.025;
/** Height of the chest's opening above the gravel, as a share of the chest's height. */
const CHEST_MOUTH_SHARE = 0.3;

/**
 * Places of the air stones, as fractions of half the width and half the depth: towards the back, in the gaps
 * between the decor. The first is the only one in the 60 cm tank.
 */
const STONE_SPOTS: readonly { x: number; z: number; minSize: TankSize; rate: number; rhythm: BubbleRhythm }[] = [
  { x: 0.42, z: -0.6, minSize: 60, rate: 30, rhythm: 'lively' },
  { x: -0.73, z: -0.72, minSize: 95, rate: 10, rhythm: 'lazy' },
];

/** The bubble columns of one tank size: the air stones first, then the chest. */
export function bubbleSources(size: TankSize): BubbleSource[] {
  const d = tankDims(size);
  // Columns narrow with the water they rise through.
  const spreadScale = Math.sqrt(d.height / tankDims(130).height);
  const stones = STONE_SPOTS.filter((spot) => size >= spot.minSize).map((spot) => {
    const x = (spot.x * d.width) / 2;
    const z = (spot.z * d.depth) / 2;
    const y = groundHeight(x, z, d) + AIR_STONE_HEIGHT / 2;
    return { x, y, z, rate: spot.rate, spread: STONE_SPREAD * spreadScale, rhythm: spot.rhythm };
  });
  const chests = layoutDecor(size)
    .filter((p) => p.id === 'chest')
    .map(({ x, z, height }) => ({
      x,
      y: groundHeight(x, z, d) + height * CHEST_MOUTH_SHARE,
      z,
      rate: CHEST_RATE,
      spread: CHEST_SPREAD * spreadScale,
      rhythm: 'blip' as const,
    }));
  return [...stones, ...chests];
}
