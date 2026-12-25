// Where the loose stones and rubble lie on the gravel: more toward the front, and gathered around the decor.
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
const STONES = 270;
const SEED = 7;
/** Share of the stones that gather at the foot of a piece of decor. */
const AT_DECOR = 0.22;
const SMALLEST = 0.005;
const LARGEST = 0.024;

export function scatterStones(d: TankDims, placements: readonly Placement[]): Stone[] {
  const random = createRng(SEED);
  const large = tankDims(130);
  const count = Math.round(STONES * Math.sqrt((d.width * d.depth) / (large.width * large.depth)));
  const decor = placements.filter((p) => p.id !== 'plant');
  // Seen from closer, rubble looks larger, so a small tank's largest pieces are smaller.
  const largest = LARGEST * Math.sqrt(tankScale(d));
  return Array.from({ length: count }, () => {
    // Mostly grit; a larger piece of rubble now and then.
    const width = SMALLEST + (largest - SMALLEST) * random() ** 3;
    const halfWidth = d.width / 2 - width / 2;
    const halfDepth = d.depth / 2 - width / 2;
    let x = (random() * 2 - 1) * halfWidth;
    let z = halfDepth - random() ** 2.2 * halfDepth * 2;
    if (random() < AT_DECOR) {
      const piece = decor[Math.floor(random() * decor.length)]!;
      const angle = random() * Math.PI * 2;
      const out = piece.radius * (0.75 + 0.45 * random());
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
