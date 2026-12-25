import type { TankSize } from './settings';
import { tankDims, type TankDims } from './tank';

export type DecorId = 'volcano' | 'tiki' | 'chest' | 'hut' | 'plant' | 'coral';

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

/**
 * The reef's models, by their names in `reef.glb`, each with its height over the radius of the circle it
 * stands in.
 */
const REEF_SHAPES = {
  brain: 1.76,
  bush: 1.48,
  cauliflower: 1.51,
  clam: 1.3,
  fan: 3.34,
  finger: 1.58,
  leaf: 1.48,
  lobe: 1.92,
  staghorn: 2.46,
  star: 1.2,
  table: 0.9,
} as const;

export type ReefModel = keyof typeof REEF_SHAPES;

/**
 * One coral or clam. `tint` (0 to 1) picks its colouring and `tilt` leans it, in radians. Its cylinder holds it
 * leaning and all.
 */
export type ReefPiece = Placement & { id: 'coral'; model: ReefModel; tint: number; tilt: number };

/** A reef piece in the 130 cm tank, placed as in `Spot`. */
type ReefSpot = {
  model: ReefModel;
  x: number;
  z: number;
  rotY: number;
  tilt: number;
  tint: number;
  radius: number;
  minSize: TankSize;
};

/**
 * The reef of the 130 cm tank: a group at the foot of the volcano and another from the hut to the right glass,
 * the big shapes low, the branching ones standing over them and small ones at the edges. The back corners, the
 * front middle and the places of the plants and air stones are left free.
 */
const REEF_SPOTS: readonly ReefSpot[] = [
  // At the volcano's foot.
  { model: 'brain', x: -0.605, z: 0.435, rotY: 0.4, tilt: 0.08, tint: 0.1, radius: 0.085, minSize: 60 },
  { model: 'star', x: -0.420, z: 0.421, rotY: 2.1, tilt: -0.1, tint: 0.45, radius: 0.055, minSize: 60 },
  { model: 'finger', x: -0.921, z: 0.452, rotY: 1.2, tilt: 0.1, tint: 0.15, radius: 0.045, minSize: 95 },
  { model: 'leaf', x: -0.780, z: 0.620, rotY: -0.5, tilt: 0.05, tint: 0.2, radius: 0.062, minSize: 95 },
  { model: 'lobe', x: -0.920, z: 0.130, rotY: 1.9, tilt: -0.08, tint: 0.3, radius: 0.048, minSize: 130 },
  { model: 'bush', x: -0.920, z: -0.433, rotY: 0.9, tilt: 0.06, tint: 0.55, radius: 0.05, minSize: 130 },
  { model: 'cauliflower', x: -0.098, z: 0.156, rotY: 3.4, tilt: 0.12, tint: 0.7, radius: 0.06, minSize: 60 },
  // Behind the chest and about the hut and the tiki.
  { model: 'table', x: 0.79, z: 0.02, rotY: -0.25, tilt: 0.32, tint: 0.2, radius: 0.11, minSize: 60 },
  { model: 'fan', x: 0.52, z: -0.8, rotY: -0.15, tilt: 0.03, tint: 0.2, radius: 0.065, minSize: 60 },
  { model: 'bush', x: 0.529, z: 0.118, rotY: 2.6, tilt: 0.05, tint: 0.1, radius: 0.07, minSize: 60 },
  { model: 'brain', x: 0.489, z: 0.454, rotY: 3.7, tilt: -0.12, tint: 0.75, radius: 0.07, minSize: 60 },
  { model: 'cauliflower', x: 0.64, z: 0.48, rotY: 0.8, tilt: 0.08, tint: 0.25, radius: 0.045, minSize: 95 },
  { model: 'leaf', x: 0.790, z: 0.550, rotY: 0.25, tilt: -0.04, tint: 0.7, radius: 0.055, minSize: 95 },
  { model: 'star', x: 0.912, z: 0.347, rotY: 4.4, tilt: 0.1, tint: 0.85, radius: 0.055, minSize: 95 },
  { model: 'staghorn', x: 0.745, z: -0.39, rotY: 1.6, tilt: 0.07, tint: 0.8, radius: 0.06, minSize: 60 },
  { model: 'finger', x: 0.93, z: 0.6, rotY: 2.8, tilt: -0.1, tint: 0.8, radius: 0.042, minSize: 130 },
  { model: 'clam', x: 0.351, z: 0.143, rotY: -0.35, tilt: -0.05, tint: 0.3, radius: 0.065, minSize: 95 },
  { model: 'lobe', x: 0.931, z: -0.354, rotY: 0.3, tilt: 0.1, tint: 0.8, radius: 0.036, minSize: 130 },
];

/** The reef of one tank size, placed and scaled as the decor is. */
export function layoutReef(size: TankSize): ReefPiece[] {
  const d = tankDims(size);
  const scale = d.depth / tankDims(130).depth;
  return REEF_SPOTS.filter((spot) => size >= spot.minSize).map(({ model, x, z, rotY, tilt, tint, radius }) => ({
    id: 'coral',
    model,
    x: (x * d.width) / 2,
    z: (z * d.depth) / 2,
    rotY,
    tilt,
    tint,
    height: radius * REEF_SHAPES[model] * scale,
    radius: radius * scale,
  }));
}

/** The reef as the fish steer round it: each piece's height taken from the tank floor, gravel included. */
export function reefObstacles(pieces: readonly ReefPiece[], d: TankDims): Placement[] {
  return pieces.map((p) => ({ ...p, height: groundHeight(p.x, p.z, d) + p.height }));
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
