import type { TankSize } from './settings';
import { tankDims, tankScale, type TankDims } from './tank';

export type DecorId = 'volcano' | 'tiki' | 'chest' | 'ruin' | 'plant';
/** A piece of decor that stands as one model. */
export type PropId = Exclude<DecorId, 'plant'>;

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
  { id: 'ruin', x: 0.18, z: -0.48, rotY: -0.3, height: 0.24, radius: 0.137, minSize: 95 },
];

/**
 * The plant clumps, in uneven groups among the props, which they may touch and reach over where the stone leaves
 * room. They keep the steps, the arch, the tiki's face, the chest's mouth, the window's middle, the front middle
 * and the bubble columns clear, and leave floor by the volcano's right-front foot and between the staircase and
 * the tiki. A clump's cylinder holds all its leaves at rest.
 */
const PLANT_SPOTS: readonly Spot[] = [
  // Behind and beside the staircase, seen past and through its arch.
  { id: 'plant', plant: 'eelgrass', x: 0.228, z: -0.900, rotY: 0, height: 0.36, radius: 0.028, minSize: 60 },
  { id: 'plant', plant: 'eelgrass', x: 0.438, z: -0.834, rotY: 0, height: 0.5, radius: 0.05, minSize: 60 },
  { id: 'plant', plant: 'eelgrass', x: -0.018, z: -0.880, rotY: 0, height: 0.32, radius: 0.038, minSize: 95 },
  // At its flanks, wall foot and steps.
  { id: 'plant', plant: 'feather', x: 0.031, z: -0.429, rotY: 0, height: 0.17, radius: 0.045, minSize: 60 },
  { id: 'plant', plant: 'feather', x: 0.385, z: -0.371, rotY: 0, height: 0.18, radius: 0.042, minSize: 95 },
  { id: 'plant', plant: 'red', x: 0.018, z: -0.194, rotY: 0, height: 0.07, radius: 0.03, minSize: 95 },
  { id: 'plant', plant: 'red', x: 0.292, z: -0.234, rotY: 0, height: 0.065, radius: 0.03, minSize: 130 },
  // Behind the chest.
  { id: 'plant', plant: 'feather', x: -0.054, z: -0.071, rotY: 0, height: 0.12, radius: 0.035, minSize: 130 },
  // At the tiki's back and foot.
  { id: 'plant', plant: 'eelgrass', x: 0.542, z: -0.777, rotY: 0, height: 0.31, radius: 0.04, minSize: 60 },
  { id: 'plant', plant: 'feather', x: 0.662, z: -0.243, rotY: 0, height: 0.15, radius: 0.038, minSize: 95 },
  { id: 'plant', plant: 'red', x: 0.623, z: -0.063, rotY: 0, height: 0.075, radius: 0.032, minSize: 60 },
  // Round the volcano's foot and behind it.
  { id: 'plant', plant: 'feather', x: -0.785, z: -0.129, rotY: 0, height: 0.2, radius: 0.055, minSize: 60 },
  { id: 'plant', plant: 'red', x: -0.669, z: 0.100, rotY: 0, height: 0.095, radius: 0.045, minSize: 60 },
  { id: 'plant', plant: 'red', x: -0.831, z: 0.214, rotY: 0, height: 0.075, radius: 0.038, minSize: 60 },
  { id: 'plant', plant: 'eelgrass', x: -0.843, z: -0.686, rotY: 0, height: 0.34, radius: 0.05, minSize: 95 },
  { id: 'plant', plant: 'eelgrass', x: -0.100, z: -0.871, rotY: 0, height: 0.21, radius: 0.035, minSize: 130 },
  // Thinner than before at the sides and back corners.
  { id: 'plant', plant: 'eelgrass', x: 0.892, z: -0.300, rotY: 0, height: 0.55, radius: 0.06, minSize: 60 },
  { id: 'plant', plant: 'eelgrass', x: -0.900, z: -0.371, rotY: 0, height: 0.5, radius: 0.056, minSize: 60 },
  { id: 'plant', plant: 'feather', x: 0.885, z: 0.057, rotY: 0, height: 0.25, radius: 0.058, minSize: 95 },
  { id: 'plant', plant: 'feather', x: -0.885, z: 0.429, rotY: 0, height: 0.18, radius: 0.05, minSize: 130 },
  { id: 'plant', plant: 'red', x: 0.869, z: 0.500, rotY: 0, height: 0.095, radius: 0.05, minSize: 130 },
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

/** How deep (metres, in the 130 cm tank) each prop stands in the gravel, so that no base floats on its bumps. */
const SINK: Record<PropId, number> = { volcano: 0.018, chest: 0.007, ruin: 0.01, tiki: 0.008 };

/** Height of the base of the prop at `p`, which the models stand on. */
export function propBase(p: Placement, d: TankDims): number {
  return groundHeight(p.x, p.z, d) - SINK[p.id as PropId] * tankScale(d);
}

/** How a source gurgles: hard and in surges, slowly with long lulls, or a single blip now and then. */
export type BubbleRhythm = 'vent' | 'lazy' | 'blip';

/**
 * Where a column of bubbles starts, in metres: inside the volcano's crater, at the top of an air stone or in the
 * chest's opening. `rate` is bubbles per second on average, `mouth` the column's radius at the start and `spread`
 * its radius where it reaches the surface.
 */
export type BubbleSource = {
  x: number;
  y: number;
  z: number;
  rate: number;
  mouth: number;
  spread: number;
  rhythm: BubbleRhythm;
};

/** Height of an air stone, half of which is sunk in the gravel. */
export const AIR_STONE_HEIGHT = 0.02;
/**
 * Where the volcano's bubbles start, inside its crater: in the units of its model (1 high), from the middle of its
 * foot, before it is turned. The crater leans, as the whole rock does.
 */
const VENT = { x: -0.035, y: 0.73, z: 0.01 };
const VENT_RATE = 190;
const CHEST_RATE = 0.6;
/** Column radius at the start and at the surface, in the 130 cm tank. */
const VENT_MOUTH = 0.014;
const VENT_SPREAD = 0.05;
const STONE_MOUTH = 0.01;
const STONE_SPREAD = 0.04;
const CHEST_MOUTH = 0.008;
const CHEST_SPREAD = 0.025;
/** Height of the chest's opening above the gravel, as a share of the chest's height. */
const CHEST_MOUTH_SHARE = 0.3;

/** The quiet second column from 95 cm up, as fractions of half the width and half the depth. */
const STONE = { x: 0.78, z: -0.66, minSize: 95, rate: 9 } as const;

/** The bubble columns of one tank size: the volcano first, the air stone where there is one, then the chest. */
export function bubbleSources(size: TankSize): BubbleSource[] {
  const d = tankDims(size);
  // Columns narrow with the water they rise through, and their mouths with the tank.
  const spreadScale = Math.sqrt(d.height / tankDims(130).height);
  const mouthScale = tankScale(d);
  const decor = layoutDecor(size);
  const volcano = decor.find((p) => p.id === 'volcano')!;
  const chest = decor.find((p) => p.id === 'chest')!;
  const cos = Math.cos(volcano.rotY);
  const sin = Math.sin(volcano.rotY);
  const sources: BubbleSource[] = [
    {
      x: volcano.x + (VENT.x * cos + VENT.z * sin) * volcano.height,
      y: propBase(volcano, d) + VENT.y * volcano.height,
      z: volcano.z + (VENT.z * cos - VENT.x * sin) * volcano.height,
      rate: VENT_RATE,
      mouth: VENT_MOUTH * mouthScale,
      spread: VENT_SPREAD * spreadScale,
      rhythm: 'vent',
    },
  ];
  if (size >= STONE.minSize) {
    const x = (STONE.x * d.width) / 2;
    const z = (STONE.z * d.depth) / 2;
    sources.push({
      x,
      y: groundHeight(x, z, d) + AIR_STONE_HEIGHT / 2,
      z,
      rate: STONE.rate,
      mouth: STONE_MOUTH,
      spread: STONE_SPREAD * spreadScale,
      rhythm: 'lazy',
    });
  }
  sources.push({
    x: chest.x,
    y: groundHeight(chest.x, chest.z, d) + chest.height * CHEST_MOUTH_SHARE,
    z: chest.z,
    rate: CHEST_RATE,
    mouth: CHEST_MOUTH * mouthScale,
    spread: CHEST_SPREAD * spreadScale,
    rhythm: 'blip',
  });
  return sources;
}
