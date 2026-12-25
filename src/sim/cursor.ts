// The cursor as the fish see it: the line the viewer looks along through the water, smoothed, with how fast it is
// going, how long it has rested and whether it has just tapped the glass. It is one input per fixed step.
import type { TankDims, Vec3 } from './tank';

/** The view ray through the pointer, in the tank's metres: from the camera, `direction` into the tank (-z). */
export type Sight = { origin: Vec3; direction: Vec3 };

export type CursorState = {
  /** Whether there is a cursor over the water. The rest keeps its last value while there is none. */
  present: boolean;
  /** The line's stretch through the water, from the front pane (a) to the back, smoothed. */
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  /** m/s at which its middle moves, smoothed. */
  speed: number;
  /** 1 to 0: what is left of its interest to a fish. It wears off while the cursor rests. */
  interest: number;
  /** Set for the one step of a click. */
  tapped: boolean;
};

/** Seconds for the drawn line, and then its speed, to follow the pointer: long enough that a tremble is nothing. */
const FOLLOW_SECONDS = 0.1;
const SPEED_SECONDS = 0.08;
/** Moving this far (metres) from where it rested counts as doing something again. */
const STIRRED = 0.05;
/** Seconds of resting before a cursor begins to be forgotten, and until it is. */
const FORGOTTEN_FROM = 12;
const FORGOTTEN_BY = 28;
/** Seconds for interest to come back. */
const INTEREST_SECONDS = 1;

export function createCursor(d: TankDims): {
  state: CursorState;
  step(dt: number, sight: Sight | null, clicks: number): void;
  /** Sets `target` to the point of the line nearest (`x`, `y`, `z`), and returns the distance to it. */
  nearest(x: number, y: number, z: number, target: Vec3): number;
  /** Sets `target` to the point of the line at depth `z`, or its end nearest that depth. */
  atDepth(z: number, target: Vec3): void;
} {
  const state: CursorState = {
    present: false, ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0, speed: 0, interest: 0, tapped: false,
  };
  /** The stretch of the last sight, before smoothing. */
  const ends = { ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0 };
  let restX = 0, restY = 0, resting = 0, clicked = 0;

  /** Cuts the sight to the water, into `ends`; false if it misses it. */
  function cut({ origin, direction }: Sight): boolean {
    let from = 0, to = Infinity;
    for (let axis = 0; axis < 3; axis++) {
      const o = axis === 0 ? origin.x : axis === 1 ? origin.y : origin.z;
      const r = axis === 0 ? direction.x : axis === 1 ? direction.y : direction.z;
      const low = axis === 0 ? -d.width / 2 : axis === 1 ? 0 : -d.depth / 2;
      const high = axis === 0 ? d.width / 2 : axis === 1 ? d.waterHeight : d.depth / 2;
      if (r === 0) {
        if (o < low || o > high) return false;
        continue;
      }
      const t1 = (low - o) / r, t2 = (high - o) / r;
      from = Math.max(from, Math.min(t1, t2));
      to = Math.min(to, Math.max(t1, t2));
    }
    if (from >= to) return false;
    ends.ax = origin.x + direction.x * from;
    ends.ay = origin.y + direction.y * from;
    ends.az = origin.z + direction.z * from;
    ends.bx = origin.x + direction.x * to;
    ends.by = origin.y + direction.y * to;
    ends.bz = origin.z + direction.z * to;
    return true;
  }

  return {
    state,
    step(dt, sight, clicks) {
      const there = sight !== null && cut(sight);
      state.tapped = there && clicks > clicked;
      clicked = clicks;
      if (!there) {
        state.present = false;
        return;
      }
      const midX = (ends.ax + ends.bx) / 2, midY = (ends.ay + ends.by) / 2;
      if (!state.present) {
        // Coming in is not a movement: it starts where the pointer is, at rest.
        state.present = true;
        state.ax = ends.ax;
        state.ay = ends.ay;
        state.az = ends.az;
        state.bx = ends.bx;
        state.by = ends.by;
        state.bz = ends.bz;
        state.speed = 0;
        state.interest = 1;
        restX = midX;
        restY = midY;
        resting = 0;
      }
      const follow = 1 - Math.exp(-dt / FOLLOW_SECONDS);
      const beforeX = (state.ax + state.bx) / 2, beforeY = (state.ay + state.by) / 2;
      state.ax += (ends.ax - state.ax) * follow;
      state.ay += (ends.ay - state.ay) * follow;
      state.az += (ends.az - state.az) * follow;
      state.bx += (ends.bx - state.bx) * follow;
      state.by += (ends.by - state.by) * follow;
      state.bz += (ends.bz - state.bz) * follow;
      const x = (state.ax + state.bx) / 2, y = (state.ay + state.by) / 2;
      const speed = Math.hypot(x - beforeX, y - beforeY) / dt;
      state.speed += (speed - state.speed) * (1 - Math.exp(-dt / SPEED_SECONDS));

      resting += dt;
      if (state.tapped || Math.hypot(x - restX, y - restY) > STIRRED) {
        restX = x;
        restY = y;
        resting = 0;
      }
      const left = Math.min(1, Math.max(0, (FORGOTTEN_BY - resting) / (FORGOTTEN_BY - FORGOTTEN_FROM)));
      state.interest += (left - state.interest) * (1 - Math.exp(-dt / INTEREST_SECONDS));
    },
    atDepth(z, target) {
      const lz = state.bz - state.az;
      const t = lz !== 0 ? Math.min(1, Math.max(0, (z - state.az) / lz)) : 0;
      target.x = state.ax + (state.bx - state.ax) * t;
      target.y = state.ay + (state.by - state.ay) * t;
      target.z = state.az + lz * t;
    },
    nearest(x, y, z, target) {
      const lx = state.bx - state.ax, ly = state.by - state.ay, lz = state.bz - state.az;
      const long = lx * lx + ly * ly + lz * lz;
      const t = long > 0
        ? Math.min(1, Math.max(0, ((x - state.ax) * lx + (y - state.ay) * ly + (z - state.az) * lz) / long))
        : 0;
      target.x = state.ax + lx * t;
      target.y = state.ay + ly * t;
      target.z = state.az + lz * t;
      return Math.hypot(x - target.x, y - target.y, z - target.z);
    },
  };
}
