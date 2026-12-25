// Where the stone of each prop really is, for what has to keep out of it: the plants' leaves and the volcano's
// bubbles. A placement's cylinder is much wider than most of its model.
import { FOOTPRINT_CELLS, FOOTPRINTS } from './footprints';
import { propBase, type Placement, type PropId } from './layout';
import type { TankDims } from './tank';

/** Whether the world point is within, or under, the stone of the prop placed at `p`. */
export function isInStone(p: Placement, d: TankDims, x: number, y: number, z: number): boolean {
  const { half, heights } = FOOTPRINTS[p.id as PropId];
  const cos = Math.cos(p.rotY);
  const sin = Math.sin(p.rotY);
  // Into the model's own space: turned back, and in units of its height.
  const dx = (x - p.x) / p.height;
  const dz = (z - p.z) / p.height;
  const column = Math.floor(((dx * cos - dz * sin + half) / (2 * half)) * FOOTPRINT_CELLS);
  const row = Math.floor(((dx * sin + dz * cos + half) / (2 * half)) * FOOTPRINT_CELLS);
  if (column < 0 || row < 0 || column >= FOOTPRINT_CELLS || row >= FOOTPRINT_CELLS) return false;
  const stone = heights[row * FOOTPRINT_CELLS + column]!;
  return stone > 0 && (y - propBase(p, d)) / p.height < stone / 99;
}
