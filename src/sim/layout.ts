import type { Interest } from './fishMotion';
import type { TankSize } from './settings';
import { tankDims, tankScale, type TankDims } from './tank';

export type DecorId = 'volcano' | 'tiki' | 'chest' | 'ruin' | 'plant' | 'coral';
/** A piece of decor that stands as one model. */
export type PropId = Exclude<DecorId, 'plant' | 'coral'>;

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
  { model: 'rock_a', mound: VOLCANO_MOUND, x: -0.180, z: 0.086, rotY: 0.6, radius: 0.085, height: 0.1, minSize: 60 },
  { model: 'rock_b', mound: VOLCANO_MOUND, x: -0.162, z: 0.171, rotY: 2.3, radius: 0.055, height: 0.055, minSize: 60 },
  { model: 'rock_c', mound: VOLCANO_MOUND, x: -0.323, z: 0.214, rotY: 4.0, radius: 0.055, height: 0.055, minSize: 95 },
  { model: 'rock_b', mound: TIKI_MOUND, x: 0.469, z: 0.171, rotY: 5.1, radius: 0.075, height: 0.065, minSize: 60 },
  { model: 'rock_c', mound: TIKI_MOUND, x: 0.403, z: 0.314, rotY: 1.4, radius: 0.045, height: 0.038, minSize: 60 },
  { model: 'rock_a', mound: TIKI_MOUND, x: 0.682, z: 0.189, rotY: 3.2, radius: 0.076, height: 0.078, minSize: 60 },
];

/**
 * The corals of the 130 cm tank: a mound at the volcano's right-front foot and one between the staircase and the
 * tiki, table and branching corals on the rock, domes and the clam bedded about its foot; low pieces behind the
 * chest and at the foot of the steps link the two. Nothing hides the steps, the arch, the chest or the tiki's face.
 */
const REEF_SPOTS: readonly (ReefSpot<ReefModel> & { mound: number | null; tilt: number; tint: number })[] = [
  // At the volcano's foot.
  { model: 'table', mound: VOLCANO_MOUND, x: -0.188, z: 0.086, rotY: -0.3, tilt: 0.14, tint: 0.2, radius: 0.07, minSize: 60 },
  { model: 'staghorn', mound: VOLCANO_MOUND, x: -0.249, z: 0.166, rotY: 0.2, tilt: -0.06, tint: 0.3, radius: 0.044, minSize: 60 },
  { model: 'bush', mound: VOLCANO_MOUND, x: -0.126, z: 0.109, rotY: 0.9, tilt: 0.1, tint: 0.55, radius: 0.048, minSize: 60 },
  { model: 'cauliflower', mound: VOLCANO_MOUND, x: -0.197, z: 0.243, rotY: 3.4, tilt: 0.18, tint: 0.25, radius: 0.04, minSize: 60 },
  { model: 'brain', mound: VOLCANO_MOUND, x: -0.315, z: 0.286, rotY: 0.4, tilt: 0.08, tint: 0.1, radius: 0.058, minSize: 60 },
  { model: 'star', mound: VOLCANO_MOUND, x: -0.188, z: 0.329, rotY: 2.1, tilt: -0.1, tint: 0.45, radius: 0.036, minSize: 60 },
  { model: 'finger', mound: VOLCANO_MOUND, x: -0.234, z: 0.402, rotY: 1.2, tilt: 0.15, tint: 0.15, radius: 0.028, minSize: 60 },
  { model: 'leaf', mound: VOLCANO_MOUND, x: -0.425, z: 0.274, rotY: -0.5, tilt: -0.12, tint: 0.2, radius: 0.034, minSize: 95 },
  { model: 'lobe', mound: VOLCANO_MOUND, x: -0.102, z: 0.177, rotY: 1.9, tilt: 0.12, tint: 0.3, radius: 0.027, minSize: 95 },
  // Between the staircase and the tiki, rising to the right of the tiki.
  { model: 'table', mound: TIKI_MOUND, x: 0.446, z: 0.186, rotY: -0.1, tilt: 0.14, tint: 0.25, radius: 0.058, minSize: 60 },
  { model: 'clam', mound: TIKI_MOUND, x: 0.492, z: 0.349, rotY: -0.3, tilt: -0.05, tint: 0.3, radius: 0.05, minSize: 60 },
  { model: 'star', mound: TIKI_MOUND, x: 0.383, z: 0.366, rotY: 4.4, tilt: 0.1, tint: 0.85, radius: 0.03, minSize: 95 },
  { model: 'finger', mound: TIKI_MOUND, x: 0.363, z: 0.223, rotY: 2.8, tilt: -0.16, tint: 0.8, radius: 0.026, minSize: 60 },
  { model: 'cauliflower', mound: TIKI_MOUND, x: 0.572, z: 0.309, rotY: 0.8, tilt: 0.14, tint: 0.7, radius: 0.037, minSize: 60 },
  { model: 'brain', mound: TIKI_MOUND, x: 0.665, z: 0.357, rotY: 3.7, tilt: -0.12, tint: 0.75, radius: 0.05, minSize: 60 },
  { model: 'bush', mound: TIKI_MOUND, x: 0.680, z: 0.186, rotY: 2.6, tilt: -0.08, tint: 0.1, radius: 0.046, minSize: 60 },
  { model: 'staghorn', mound: TIKI_MOUND, x: 0.731, z: 0.143, rotY: 3.3, tilt: 0.1, tint: 0.8, radius: 0.036, minSize: 95 },
  { model: 'leaf', mound: TIKI_MOUND, x: 0.754, z: 0.314, rotY: 0.25, tilt: 0.14, tint: 0.7, radius: 0.033, minSize: 95 },
  { model: 'lobe', mound: TIKI_MOUND, x: 0.592, z: 0.114, rotY: 0.3, tilt: -0.1, tint: 0.8, radius: 0.025, minSize: 130 },
  // The fan behind, and the growth that links the mounds behind the chest and before the steps.
  { model: 'fan', mound: null, x: -0.108, z: -0.557, rotY: -0.15, tilt: 0.03, tint: 0.2, radius: 0.05, minSize: 60 },
  { model: 'cauliflower', mound: null, x: -0.111, z: -0.160, rotY: 3.4, tilt: 0.12, tint: 0.7, radius: 0.034, minSize: 60 },
  { model: 'lobe', mound: null, x: -0.037, z: 0.023, rotY: 0.3, tilt: 0.1, tint: 0.8, radius: 0.028, minSize: 95 },
  { model: 'star', mound: null, x: 0.308, z: -0.006, rotY: 1.3, tilt: 0.08, tint: 0.45, radius: 0.034, minSize: 60 },
];

/** Patches where only rubble lies, so that the reef thins out into the gravel between the mounds. */
const RUBBLE_SPOTS: readonly ReefSpot<'rubble'>[] = [
  { model: 'rubble', x: -0.054, z: -0.114, rotY: 0, radius: 0.05, minSize: 60 },
  { model: 'rubble', x: 0.031, z: -0.143, rotY: 0, radius: 0.04, minSize: 60 },
  { model: 'rubble', x: 0.131, z: -0.080, rotY: 0, radius: 0.045, minSize: 60 },
  { model: 'rubble', x: 0.254, z: -0.029, rotY: 0, radius: 0.06, minSize: 60 },
  { model: 'rubble', x: 0.331, z: 0.043, rotY: 0, radius: 0.045, minSize: 60 },
  { model: 'rubble', x: 0.354, z: 0.171, rotY: 0, radius: 0.035, minSize: 60 },
  { model: 'rubble', x: -0.069, z: 0.086, rotY: 0, radius: 0.045, minSize: 60 },
  { model: 'rubble', x: -0.092, z: 0.257, rotY: 0, radius: 0.03, minSize: 60 },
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

/** Where rubble lies on its own, besides about the foot of every rock and coral. */
export function layoutRubble(size: TankSize): Placement[] {
  return RUBBLE_SPOTS.map((spot) => {
    const { id, x, z, rotY, radius, scale } = reefPlace(spot, size);
    return { id, x, z, rotY, radius, height: 0.02 * scale };
  });
}

/** The reef as the fish steer round it: every rock and coral, its height taken from the tank floor. */
export function reefObstacles(pieces: readonly ReefPiece[], rocks: readonly ReefRock[], d: TankDims): Placement[] {
  return [
    ...rocks.map((r) => ({ ...r, height: groundHeight(r.x, r.z, d) + r.height })),
    ...pieces.map((p) => ({ ...p, height: groundHeight(p.x, p.z, d) + p.lift + p.height })),
  ];
}

/** How far up a thing, as a share of its height, a fish looks at it. */
const LOOK_HEIGHT = 0.65;

/** What a visiting fish may come to look at: the corals, the gold in the chest and the lava in the vent. */
export function pointsOfInterest(size: TankSize): Interest[] {
  const d = tankDims(size);
  const chest = layoutDecor(size).find((p) => p.id === 'chest')!;
  const vent = bubbleSources(size).find((source) => source.rhythm === 'vent')!;
  return [
    ...layoutReef(size).map((p): Interest => ({
      kind: 'coral',
      x: p.x,
      y: groundHeight(p.x, p.z, d) + p.lift + p.height * LOOK_HEIGHT,
      z: p.z,
    })),
    { kind: 'gold', x: chest.x, y: groundHeight(chest.x, chest.z, d) + chest.height * LOOK_HEIGHT, z: chest.z },
    { kind: 'lava', x: vent.x, y: vent.y, z: vent.z },
  ];
}

/** Height of the gravel surface above the tank floor at (`x`, `z`): gently uneven and banked up toward the back. */
export function groundHeight(x: number, z: number, d: TankDims): number {
  const bankStart = 0.1 * d.depth;
  const t = Math.min(1, Math.max(0, (bankStart - z) / (bankStart + d.depth / 2)));
  const bank = 0.03 * t * t * (3 - 2 * t);
  const bumps = 0.012 * Math.sin(x * 9 + 1) * Math.cos(z * 8);
  return tankScale(d) * (0.026 + bumps + bank);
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
  const spreadScale = Math.sqrt(tankScale(d));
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
