// The gravel bed's own relief on top of `groundHeight`: small mounds and hollows, and drifts banked against the
// props, the plants and the glass.
import { groundHeight, type Placement, type PropId } from './layout';
import { tankScale, type TankDims } from './tank';

/** How far from its place each prop's stone reaches along the floor, as a share of its height. */
const FOOT: Record<PropId, number> = { volcano: 0.6, chest: 0.5, ruin: 0.47, tiki: 0.18 };
/** Heights, metres in the 130 cm tank: broad mounds, small ones, and the drifts. */
const MOUND = 0.0035;
const RIPPLE = 0.0016;
const DRIFT_AT_PROP = 0.005;
const DRIFT_AT_PLANT = 0.0035;
const DRIFT_AT_GLASS = 0.006;
/** Metres over which a drift falls away. */
const DRIFT_WIDTH = 0.028;

function hash(i: number, j: number): number {
  const h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263);
  return ((Math.imul(h ^ (h >>> 13), 1274126177) >>> 0) / 4294967296) * 2 - 1;
}

/** Smooth noise, -1 to 1, with features about 1 across. */
function noise(x: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(z);
  const ease = (t: number) => t * t * (3 - 2 * t);
  const u = ease(x - i), v = ease(z - j);
  const low = hash(i, j) + (hash(i + 1, j) - hash(i, j)) * u;
  const high = hash(i, j + 1) + (hash(i + 1, j + 1) - hash(i, j + 1)) * u;
  return low + (high - low) * v;
}

/** Height of the gravel surface as drawn at (`x`, `z`), which the loose stones and pebbles lie on. */
export function bedHeight(x: number, z: number, d: TankDims, placements: readonly Placement[]): number {
  const scale = tankScale(d);
  let lift = MOUND * noise(x * 13 + 3.1, z * 13 + 7.7) + RIPPLE * noise(x * 37 + 1.3, z * 37 + 5.9);
  // Drifts, uneven along their length.
  const banked = 0.65 + 0.35 * noise(x * 23 + 11, z * 23 + 2);
  let drift = 0;
  for (const p of placements) {
    const foot = p.id === 'plant' ? p.radius * 0.35 : p.height * FOOT[p.id as PropId];
    const away = Math.max(0, Math.hypot(x - p.x, z - p.z) - foot) / (DRIFT_WIDTH * scale);
    const height = p.id === 'plant' ? DRIFT_AT_PLANT : DRIFT_AT_PROP;
    if (away < 3) drift = Math.max(drift, height * Math.exp(-away * away));
  }
  const toGlass = Math.min(d.width / 2 - Math.abs(x), z + d.depth / 2) / (DRIFT_WIDTH * 1.5 * scale);
  drift = Math.max(drift, DRIFT_AT_GLASS * Math.exp(-toGlass * toGlass));
  lift += drift * banked;
  return groundHeight(x, z, d) + lift * scale;
}
