// The panes the crawlers live on, seen from inside the water, and whether the camera can see a point past the
// decor. A place on a pane is (u, v): `u` metres along it, to the right as seen from in the tank, and `v` above
// the tank floor.
import { isInStone } from './footprint';
import { groundHeight, propBase, type Placement } from './layout';
import {
  cameraFrame,
  viewHalfWidthAt,
  viewTopAt,
  NARROWEST_ASPECT,
  WIDEST_ASPECT,
  type TankDims,
} from './tank';

export type PaneId = 'back' | 'left' | 'right';

export type Pane = {
  /** The direction of growing `u`, and into the water. Both are level. */
  ux: number;
  uz: number;
  nx: number;
  nz: number;
  x(d: TankDims, u: number): number;
  z(d: TankDims, u: number): number;
};

export const PANES: Record<PaneId, Pane> = {
  back: { ux: 1, uz: 0, nx: 0, nz: 1, x: (_d, u) => u, z: (d) => -d.depth / 2 },
  left: { ux: 0, uz: -1, nx: 1, nz: 0, x: (d) => -d.width / 2, z: (_d, u) => -u },
  right: { ux: 0, uz: 1, nx: -1, nz: 0, x: (d) => d.width / 2, z: (_d, u) => u },
};

/** The share of a plant's radius that hides what is behind it: its outer leaves are thin and let the glass through. */
const PLANT_HIDES = 0.65;
/** Metres between the points tried along a view through a prop's cylinder. */
const STONE_STEP = 0.008;

/**
 * An upright cylinder from the floor to `top` that hides what is behind it. A prop's is wider than most of its
 * model, so within it the view is tried against its `stone` itself.
 */
export type Blocker = { x: number; z: number; radius: number; top: number; stone?: Placement };

/** What the camera sees of a tank, worked out once, so that asking allocates nothing. */
export type Sight = {
  d: TankDims;
  cameraY: number;
  cameraZ: number;
  blockers: readonly Blocker[];
  /** `viewHalfWidthAt` at the narrowest window and `viewTopAt` at the widest: what every shape of window shows. */
  halfWidthAt(z: number): number;
  topAt(z: number): number;
};

/** `reef` is `reefObstacles`'. The blockers are everything of it and the decor that can stand before a pane. */
export function createSight(d: TankDims, decor: readonly Placement[], reef: readonly Placement[]): Sight {
  const camera = cameraFrame(d);
  // Both are straight lines in z.
  const halfWidth = viewHalfWidthAt(d, 0, NARROWEST_ASPECT);
  const halfWidthSlope = viewHalfWidthAt(d, 1, NARROWEST_ASPECT) - halfWidth;
  const top = viewTopAt(d, 0, WIDEST_ASPECT);
  const topSlope = viewTopAt(d, 1, WIDEST_ASPECT) - top;
  return {
    d,
    cameraY: camera.y,
    cameraZ: camera.z,
    blockers: [
      ...decor.map((p) => {
        const { x, z, radius, height } = p;
        return p.id === 'plant'
          ? { x, z, radius: radius * PLANT_HIDES, top: height + groundHeight(x, z, d) }
          : { x, z, radius, top: height + propBase(p, d), stone: p };
      }),
      ...reef.map(({ x, z, radius, height }) => ({ x, z, radius, top: height })),
    ],
    halfWidthAt: (z) => halfWidth + halfWidthSlope * z,
    topAt: (z) => top + topSlope * z,
  };
}

/** Whether the view from the camera to (`x`, `y`, `z`) passes within `margin` of a blocker. */
export function isHidden({ d, cameraY, cameraZ, blockers }: Sight, x: number, y: number, z: number, margin: number): boolean {
  const dx = x, dz = z - cameraZ;
  const a = dx * dx + dz * dz;
  for (let k = 0; k < blockers.length; k++) {
    const blocker = blockers[k]!;
    const ox = -blocker.x, oz = cameraZ - blocker.z;
    const b = ox * dx + oz * dz;
    const reach = blocker.radius + margin;
    const root = b * b - a * (ox * ox + oz * oz - reach * reach);
    if (root <= 0) continue;
    const from = Math.max(0, (-b - Math.sqrt(root)) / a);
    const to = Math.min(1, (-b + Math.sqrt(root)) / a);
    if (from >= to) continue;
    const lowest = cameraY + (y - cameraY) * (y > cameraY ? from : to);
    if (lowest - margin >= blocker.top) continue;
    if (!blocker.stone) return true;
    const steps = Math.ceil(((to - from) * Math.sqrt(a)) / STONE_STEP);
    for (let i = 0; i <= steps; i++) {
      const t = from + ((to - from) * i) / steps;
      if (isInStone(blocker.stone, d, dx * t, cameraY + (y - cameraY) * t - margin, cameraZ + dz * t)) return true;
    }
  }
  return false;
}
