// Where the loose stones and rubble lie on the gravel: more toward the front, and gathered around decor and plants.
import { groundHeight, type Placement } from './layout';
import { createRng } from './rng';
import { tankDims, tankScale, type TankDims } from './tank';

/** Number of different stone shapes. */
export const STONE_SHAPES = 3;

/**
 * One stone, in metres: its centre, how wide it is, how it is turned (about +y, then tipped about x) and its
 * tone, 0 to 1, from which its colour is picked.
 */
export type Stone = { shape: number; x: number; y: number; z: number; width: number; yaw: number; tip: number; tone: number };

/** Stones in the 130 cm tank; a smaller tank, seen from closer, has more of them for its floor. */
const STONES = 140;
const SEED = 7;
/** Shares of the stones that gather at the foot of a piece of decor, and about the stems of a plant. */
const AT_DECOR = 0.22;
const AT_PLANTS = 0.18;
const SMALLEST = 0.005;
const LARGEST = 0.024;

export function scatterStones(d: TankDims, placements: readonly Placement[]): Stone[] {
  const random = createRng(SEED);
  const large = tankDims(130);
  const count = Math.round(STONES * Math.sqrt((d.width * d.depth) / (large.width * large.depth)));
  const decor = placements.filter((p) => p.id !== 'plant');
  const plants = placements.filter((p) => p.id === 'plant');
  // Seen from closer, rubble looks larger, so a small tank's largest pieces are smaller.
  const largest = LARGEST * Math.sqrt(tankScale(d));
  return Array.from({ length: count }, () => {
    // Mostly grit; a larger piece of rubble now and then.
    const width = SMALLEST + (largest - SMALLEST) * random() ** 3;
    const halfWidth = d.width / 2 - width / 2;
    const halfDepth = d.depth / 2 - width / 2;
    let x = (random() * 2 - 1) * halfWidth;
    let z = halfDepth - random() ** 2.6 * halfDepth * 2;
    const gathers = random();
    if (gathers < AT_DECOR + AT_PLANTS) {
      const atDecor = gathers < AT_DECOR;
      const pieces = atDecor ? decor : plants;
      const piece = pieces[Math.floor(random() * pieces.length)]!;
      const angle = random() * Math.PI * 2;
      // Ringing the foot of a piece of decor; anywhere over a clump's squarely ending stems.
      const out = piece.radius * (atDecor ? 0.75 + 0.45 * random() : 0.8 * Math.sqrt(random()));
      x = Math.min(halfWidth, Math.max(-halfWidth, piece.x + Math.cos(angle) * out));
      z = Math.min(halfDepth, Math.max(-halfDepth, piece.z + Math.sin(angle) * out));
    }
    return {
      shape: Math.floor(random() * STONE_SHAPES),
      x,
      // Bedded: the centre lies a little above the gravel, so about a third of the stone is under it.
      y: groundHeight(x, z, d) + width * 0.12,
      z,
      width,
      yaw: random() * Math.PI * 2,
      tip: (random() - 0.5) * 0.9,
      tone: random(),
    };
  });
}
