// What lies on the gravel bed: small pebbles that make up its surface, thickest where the floor is seen best,
// and larger loose stones and rubble gathered at the back, the sides, and about the decor and plants.
import { bedHeight } from './bed';
import { isInStone } from './footprint';
import type { Placement } from './layout';
import { createRng } from './rng';
import { tankDims, tankScale, type TankDims } from './tank';

/** Number of different pebble and loose stone shapes. */
export const PEBBLE_SHAPES = 5;
export const STONE_SHAPES = 3;

/**
 * One stone, in metres: its centre, how wide it is and how tall for that width, how it is turned (about +y, then
 * tipped about x and z) and its tone, 0 to 1, from which its colour is picked.
 */
export type Stone = {
  shape: number;
  x: number;
  y: number;
  z: number;
  width: number;
  flatness: number;
  yaw: number;
  tipX: number;
  tipZ: number;
  tone: number;
};

/** Pebbles and loose stones in the 130 cm tank at full quality. */
const PEBBLES = 3900;
const STONES = 120;
const PEBBLE_SEED = 5;
const STONE_SEED = 7;
/** Widths, metres in the 130 cm tank. */
const PEBBLE_WIDTH = [0.0075, 0.0135] as const;
const STONE_WIDTH = [0.009, 0.0155] as const;
/** Shares of the loose stones at the foot of a prop and among the stems of a plant; the rest keep to the edges. */
const AT_PROPS = 0.3;
const AT_PLANTS = 0.3;

/** Every size of tank shows its stones a little smaller than the next one up, but not in proportion. */
export function grainScale(d: TankDims): number {
  return Math.sqrt(tankScale(d));
}

const floorArea = (d: TankDims) => d.width * d.depth;

/** A stone of the given width lying at (`x`, `z`), bedded `sunk` of its height deep, turned at random. */
function lie(
  random: () => number,
  d: TankDims,
  placements: readonly Placement[],
  [x, z, width]: readonly [number, number, number],
  shapes: number,
  lift: number,
): Stone {
  const flatness = 0.55 + 0.3 * random();
  return {
    shape: Math.floor(random() * shapes),
    x,
    // Its underside stays under the bed however it lies, so none floats.
    y: bedHeight(x, z, d, placements) + width * lift,
    z,
    width,
    flatness,
    yaw: random() * Math.PI * 2,
    tipX: (random() - 0.5) * 0.6,
    tipZ: (random() - 0.5) * 0.6,
    tone: random(),
  };
}

/** Whether a prop's stone covers this place of the floor, so that nothing would be seen there. */
function covered(x: number, z: number, d: TankDims, placements: readonly Placement[]): boolean {
  return placements.some((p) => p.id !== 'plant' && isInStone(p, d, x, bedHeight(x, z, d, placements) + 0.003, z));
}

/** The pebbles of the floor: `share` of the full number, for a lower quality. */
export function scatterPebbles(d: TankDims, placements: readonly Placement[], share = 1): Stone[] {
  const random = createRng(PEBBLE_SEED);
  const grain = grainScale(d);
  const count = Math.round((share * PEBBLES * floorArea(d)) / floorArea(tankDims(130)) / grain ** 2);
  const pebbles: Stone[] = [];
  while (pebbles.length < count) {
    const x = (random() - 0.5) * d.width;
    const z = (random() - 0.5) * d.depth;
    // 0 at the back pane, 1 at the front: the front and middle are seen best.
    const near = z / d.depth + 0.5;
    const t = Math.min(1, Math.max(0, (near - 0.15) / 0.55));
    const density = near > 0.95 ? 1 : 0.1 + 0.62 * t * t * (3 - 2 * t);
    if (random() > density) continue;
    const width = (PEBBLE_WIDTH[0] + (PEBBLE_WIDTH[1] - PEBBLE_WIDTH[0]) * random()) * grain;
    const inside = (v: number, half: number) => Math.min(half - width / 2, Math.max(width / 2 - half, v));
    const at = [inside(x, d.width / 2), inside(z, d.depth / 2), width] as const;
    if (covered(at[0], at[1], d, placements)) continue;
    // Some lie on their neighbours, none clear of the bed.
    pebbles.push(lie(random, d, placements, at, PEBBLE_SHAPES, -0.05 + 0.2 * random() ** 2));
  }
  return pebbles;
}

/** The larger stones and rubble. The front middle is left as open, fine gravel. */
export function scatterStones(d: TankDims, placements: readonly Placement[]): Stone[] {
  const random = createRng(STONE_SEED);
  const count = Math.round((STONES * Math.sqrt(floorArea(d))) / Math.sqrt(floorArea(tankDims(130))));
  const props = placements.filter((p) => p.id !== 'plant');
  const plants = placements.filter((p) => p.id === 'plant');
  const grain = grainScale(d);
  const stones: Stone[] = [];
  while (stones.length < count) {
    const width = (STONE_WIDTH[0] + (STONE_WIDTH[1] - STONE_WIDTH[0]) * random() ** 2) * grain;
    const halfWidth = d.width / 2 - width / 2;
    const halfDepth = d.depth / 2 - width / 2;
    const gathers = random();
    let x: number, z: number;
    if (gathers < AT_PROPS + AT_PLANTS) {
      const atProp = gathers < AT_PROPS;
      const pieces = atProp ? props : plants;
      const piece = pieces[Math.floor(random() * pieces.length)]!;
      const angle = random() * Math.PI * 2;
      // Ringing the foot of a prop; anywhere over a clump's squarely ending stems.
      const out = piece.radius * (atProp ? 0.55 + 0.6 * random() : 0.85 * Math.sqrt(random()));
      x = piece.x + Math.cos(angle) * out;
      z = piece.z + Math.sin(angle) * out;
    } else if (random() < 0.5) {
      // Along the back.
      x = (random() * 2 - 1) * halfWidth;
      z = -halfDepth + random() ** 2 * halfDepth;
    } else {
      // Along the sides.
      x = (random() < 0.5 ? -1 : 1) * halfWidth * (1 - 0.35 * random() ** 2);
      z = (random() * 2 - 1) * halfDepth;
    }
    x = Math.min(halfWidth, Math.max(-halfWidth, x));
    z = Math.min(halfDepth, Math.max(-halfDepth, z));
    const frontMiddle = z > 0.1 * d.depth && Math.abs(x) < 0.27 * d.width;
    if (frontMiddle || covered(x, z, d, placements)) continue;
    stones.push(lie(random, d, placements, [x, z, width], STONE_SHAPES, 0));
  }
  return stones;
}
