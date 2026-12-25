import type { TankSize } from './settings';
import { tankDims, type TankDims } from './tank';

export type DecorId = 'volcano' | 'tiki' | 'chest' | 'hut' | 'plant' | 'coral';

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
  { id: 'hut', x: 0.16, z: -0.55, rotY: -0.3, height: 0.215, radius: 0.13, minSize: 95 },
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

/**
 * The reef's models, by their names in `reef.glb`, each with its height over the radius of the circle it
 * stands in.
 */
export const REEF_SHAPES = {
  brain: 1.76,
  bush: 1.48,
  cauliflower: 1.51,
  clam: 1.22,
  fan: 3.34,
  finger: 1.58,
  leaf: 1.48,
  lobe: 1.92,
  staghorn: 2.46,
  star: 1.2,
  table: 0.9,
} as const;

export type ReefModel = keyof typeof REEF_SHAPES;

/** The scanned stones the mounds are built on, by their names in `reef.glb`. */
export type RockModel = 'rock_a' | 'rock_b' | 'rock_c';

/**
 * One coral or clam. `tint` (0 to 1) picks its colouring and `tilt` leans it, in radians. Its cylinder holds it
 * leaning and all, and stands `lift` above the gravel at most, where the piece grows on a rock. Pieces of one
 * `mound` crowd and overlap each other; null is a piece on its own.
 */
export type ReefPiece = Placement & {
  id: 'coral';
  model: ReefModel;
  tint: number;
  tilt: number;
  lift: number;
  mound: number | null;
};

/** One rock of a mound: its cylinder stands on the gravel. */
export type ReefRock = Placement & { id: 'coral'; model: RockModel; mound: number };

/** A thing of the reef in the 130 cm tank, placed as in `Spot`. */
type ReefSpot<Model> = { model: Model; x: number; z: number; rotY: number; radius: number; minSize: TankSize };

/** The mound that leans against the volcano's foot, and the one between the ruin and the tiki. */
const VOLCANO_MOUND = 0;
const TIKI_MOUND = 1;

const ROCK_SPOTS: readonly (ReefSpot<RockModel> & { mound: number; height: number })[] = [
  { model: 'rock_a', mound: VOLCANO_MOUND, x: -0.618, z: 0.251, rotY: 0.6, radius: 0.095, height: 0.15, minSize: 60 },
  { model: 'rock_b', mound: VOLCANO_MOUND, x: -0.434, z: 0.309, rotY: 2.3, radius: 0.055, height: 0.085, minSize: 60 },
  { model: 'rock_c', mound: VOLCANO_MOUND, x: -0.685, z: 0.257, rotY: 4.0, radius: 0.05, height: 0.085, minSize: 95 },
  { model: 'rock_b', mound: TIKI_MOUND, x: 0.523, z: 0.214, rotY: 5.1, radius: 0.075, height: 0.14, minSize: 60 },
  { model: 'rock_c', mound: TIKI_MOUND, x: 0.415, z: 0.343, rotY: 1.4, radius: 0.05, height: 0.075, minSize: 60 },
  { model: 'rock_a', mound: TIKI_MOUND, x: 0.665, z: 0.283, rotY: 3.2, radius: 0.065, height: 0.09, minSize: 95 },
];

/**
 * The corals of the 130 cm tank: two mounds, the branching and table corals on top of the rock, domes and the
 * clam bedded about its foot, and a few pieces on their own. The back corners, the front middle and the places
 * of the decor, plants and air stones are left free.
 */
const REEF_SPOTS: readonly (ReefSpot<ReefModel> & { mound: number | null; tilt: number; tint: number })[] = [
  // Against the volcano's foot.
  { model: 'brain', mound: VOLCANO_MOUND, x: -0.658, z: 0.400, rotY: 0.4, tilt: 0.08, tint: 0.1, radius: 0.064, minSize: 60 },
  { model: 'table', mound: VOLCANO_MOUND, x: -0.612, z: 0.223, rotY: -0.3, tilt: 0.14, tint: 0.2, radius: 0.072, minSize: 60 },
  { model: 'staghorn', mound: VOLCANO_MOUND, x: -0.534, z: 0.243, rotY: 0.2, tilt: -0.06, tint: 0.3, radius: 0.046, minSize: 60 },
  { model: 'bush', mound: VOLCANO_MOUND, x: -0.477, z: 0.286, rotY: 0.9, tilt: 0.1, tint: 0.55, radius: 0.05, minSize: 60 },
  { model: 'cauliflower', mound: VOLCANO_MOUND, x: -0.557, z: 0.386, rotY: 3.4, tilt: 0.18, tint: 0.25, radius: 0.04, minSize: 60 },
  { model: 'star', mound: VOLCANO_MOUND, x: -0.415, z: 0.414, rotY: 2.1, tilt: -0.1, tint: 0.45, radius: 0.04, minSize: 60 },
  { model: 'finger', mound: VOLCANO_MOUND, x: -0.508, z: 0.409, rotY: 1.2, tilt: 0.15, tint: 0.15, radius: 0.03, minSize: 60 },
  { model: 'leaf', mound: VOLCANO_MOUND, x: -0.723, z: 0.257, rotY: -0.5, tilt: -0.12, tint: 0.2, radius: 0.036, minSize: 95 },
  { model: 'lobe', mound: VOLCANO_MOUND, x: -0.385, z: 0.3, rotY: 1.9, tilt: 0.12, tint: 0.3, radius: 0.028, minSize: 95 },
  // Between the ruin and the tiki.
  { model: 'clam', mound: TIKI_MOUND, x: 0.515, z: 0.4, rotY: -0.3, tilt: -0.05, tint: 0.3, radius: 0.056, minSize: 60 },
  { model: 'brain', mound: TIKI_MOUND, x: 0.692, z: 0.357, rotY: 3.7, tilt: -0.12, tint: 0.75, radius: 0.052, minSize: 60 },
  { model: 'table', mound: TIKI_MOUND, x: 0.526, z: 0.200, rotY: 2.2, tilt: 0.16, tint: 0.6, radius: 0.068, minSize: 95 },
  { model: 'bush', mound: TIKI_MOUND, x: 0.608, z: 0.229, rotY: 2.6, tilt: -0.08, tint: 0.1, radius: 0.048, minSize: 95 },
  { model: 'staghorn', mound: TIKI_MOUND, x: 0.452, z: 0.154, rotY: 3.3, tilt: 0.1, tint: 0.8, radius: 0.04, minSize: 60 },
  { model: 'cauliflower', mound: TIKI_MOUND, x: 0.6, z: 0.357, rotY: 0.8, tilt: 0.14, tint: 0.7, radius: 0.038, minSize: 60 },
  { model: 'finger', mound: TIKI_MOUND, x: 0.415, z: 0.243, rotY: 2.8, tilt: -0.16, tint: 0.8, radius: 0.028, minSize: 60 },
  { model: 'star', mound: TIKI_MOUND, x: 0.385, z: 0.429, rotY: 4.4, tilt: 0.1, tint: 0.85, radius: 0.032, minSize: 95 },
  { model: 'leaf', mound: TIKI_MOUND, x: 0.738, z: 0.257, rotY: 0.25, tilt: 0.14, tint: 0.7, radius: 0.035, minSize: 95 },
  { model: 'lobe', mound: TIKI_MOUND, x: 0.638, z: 0.143, rotY: 0.3, tilt: -0.1, tint: 0.8, radius: 0.025, minSize: 130 },
  // On their own: the fan behind, and small growth about the foot of the ruin.
  { model: 'fan', mound: null, x: 0.429, z: -0.846, rotY: -0.15, tilt: 0.03, tint: 0.2, radius: 0.05, minSize: 60 },
  { model: 'staghorn', mound: null, x: 0.505, z: -0.581, rotY: 1.6, tilt: 0.07, tint: 0.3, radius: 0.035, minSize: 95 },
  { model: 'cauliflower', mound: null, x: -0.067, z: -0.068, rotY: 3.4, tilt: 0.12, tint: 0.7, radius: 0.039, minSize: 60 },
  { model: 'lobe', mound: null, x: 0.014, z: -0.092, rotY: 0.3, tilt: 0.1, tint: 0.8, radius: 0.027, minSize: 130 },
];

/** A spot of the reef at a tank size: placed and scaled as the decor is. */
function reefPlace<Model>(spot: ReefSpot<Model>, size: TankSize) {
  const d = tankDims(size);
  const scale = d.depth / tankDims(130).depth;
  return {
    id: 'coral' as const,
    model: spot.model,
    x: (spot.x * d.width) / 2,
    z: (spot.z * d.depth) / 2,
    rotY: spot.rotY,
    radius: spot.radius * scale,
    scale,
  };
}

/** The rocks of the mounds of one tank size. */
export function layoutRocks(size: TankSize): ReefRock[] {
  return ROCK_SPOTS.filter((spot) => size >= spot.minSize).map((spot) => {
    const { scale, ...place } = reefPlace(spot, size);
    return { ...place, mound: spot.mound, height: spot.height * scale };
  });
}

/** How far up its rock a piece's foot may stand, at the share of the rock's radius it is out from the middle. */
const ROCK_SHOULDER = 0.9;
/** The massive corals grow from low on the rock, bedded against it, and not on top like the rest. */
const BEDDED_SHOULDER = 0.35;
const BEDDED: readonly ReefModel[] = ['brain', 'star', 'clam'];

/** The corals of one tank size. Those over a rock of their mound stand on it, the higher the nearer its middle. */
export function layoutReef(size: TankSize): ReefPiece[] {
  const rocks = layoutRocks(size);
  return REEF_SPOTS.filter((spot) => size >= spot.minSize).map((spot) => {
    const { scale, ...place } = reefPlace(spot, size);
    const lift = Math.max(
      0,
      ...rocks
        .filter((rock) => rock.mound === spot.mound)
        .map((rock) => {
          const out = Math.hypot(place.x - rock.x, place.z - rock.z) / rock.radius;
          const shoulder = BEDDED.includes(spot.model) ? BEDDED_SHOULDER : ROCK_SHOULDER;
          return rock.height * shoulder * Math.sqrt(Math.max(0, 1 - out * out));
        }),
    );
    const height = spot.radius * REEF_SHAPES[spot.model] * scale;
    return { ...place, mound: spot.mound, tilt: spot.tilt, tint: spot.tint, height, lift };
  });
}

/** The reef as the fish steer round it: every rock and coral, its height taken from the tank floor. */
export function reefObstacles(pieces: readonly ReefPiece[], rocks: readonly ReefRock[], d: TankDims): Placement[] {
  return [
    ...rocks.map((r) => ({ ...r, height: groundHeight(r.x, r.z, d) + r.height })),
    ...pieces.map((p) => ({ ...p, height: groundHeight(p.x, p.z, d) + p.lift + p.height })),
  ];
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
