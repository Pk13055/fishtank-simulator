// The cursor as a fingertip in the water: where it is, how fast it moves and how strongly that stirs. It follows
// the pointer a little behind, at a limited speed, so that a flick of the mouse draws a path, not a jump.
import { tankDims, type TankDims, type Vec3 } from './tank';

export type StirState = {
  x: number;
  y: number;
  z: number;
  /** Metres per second, smoothed. */
  vx: number;
  vy: number;
  /** 0 to 1, from the speed. */
  strength: number;
  /** Counts clicks. */
  tap: number;
  /** Where the pointer is, or was last: the finger trails it, but a click lands here. */
  aimX: number;
  aimZ: number;
};

/** Seconds for the finger to close most of the way on the pointer, and for its velocity to follow. */
const FOLLOW_SECONDS = 0.07;
const VELOCITY_SECONDS = 0.12;
/** Fastest the finger travels, in metres per second in the 130 cm tank. */
const MAX_SPEED = 2;
/** The speed, in metres per second in the 130 cm tank, that stirs to about two thirds. */
const FULL_SPEED = 0.4;
/** Share of the speed toward or away from the viewer that counts: near the surface the pointer exaggerates it. */
const DEPTH_SPEED_SHARE = 0.5;

/** Below the surface strip, the stirred point comes forward to mid-depth over this share of the tank's height. */
const DEPTH_BAND_SHARE = 0.33;

/**
 * Sets `target` to the point in the tank under the cursor, given the view ray through it (`direction` must point
 * into the tank, -z). Over the surface strip it is where the ray meets the surface; below, on the plane at
 * mid-depth. In a band under the strip it slides from the back pane to mid-depth, so that it never jumps.
 */
export function stirPoint(d: TankDims, origin: Vec3, direction: Vec3, target: Vec3): Vec3 {
  const back = -d.depth / 2;
  /** Share of the ray to the plane z = `z`. */
  const to = (z: number) => (z - origin.z) / direction.z;
  const atBack = origin.y + direction.y * to(back);
  let t: number;
  if (atBack >= d.height) {
    t = (d.height - origin.y) / direction.y;
  } else {
    const under = Math.min(1, (d.height - atBack) / (DEPTH_BAND_SHARE * d.height));
    t = to(back * (1 - under));
  }
  target.x = clamp(origin.x + direction.x * t, -d.width / 2, d.width / 2);
  target.y = clamp(origin.y + direction.y * t, 0, d.height);
  target.z = clamp(origin.z + direction.z * t, back, -back);
  return target;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

export function createStir(d: TankDims): {
  state: StirState;
  previous: StirState;
  /** One fixed step toward `target`, the point under the pointer, or null when the pointer is away. */
  step(dt: number, target: Vec3 | null, clicks: number): void;
} {
  // A smaller tank is stirred at smaller speeds, so the same movement of the mouse does the same.
  const scale = d.width / tankDims(130).width;
  const state: StirState = { x: 0, y: 0, z: 0, vx: 0, vy: 0, strength: 0, tap: 0, aimX: 0, aimZ: 0 };
  const previous: StirState = { ...state };
  /** Where the finger is heading: the pointer's last place in the tank. */
  const aim: Vec3 = { x: 0, y: 0, z: 0 };
  let vz = 0;
  let present = false;

  return {
    state,
    previous,
    step(dt, target, clicks) {
      Object.assign(previous, state);
      if (target) {
        aim.x = target.x;
        aim.y = target.y;
        aim.z = target.z;
        if (!present) {
          // Coming in is not a movement: the finger starts where the pointer is, at rest.
          Object.assign(state, aim, { vx: 0, vy: 0, strength: 0 });
          vz = 0;
          Object.assign(previous, state);
        }
      }
      present = target !== null;
      state.tap = clicks;
      state.aimX = aim.x;
      state.aimZ = aim.z;

      const follow = 1 - Math.exp(-dt / FOLLOW_SECONDS);
      let dx = (aim.x - state.x) * follow;
      let dy = (aim.y - state.y) * follow;
      let dz = (aim.z - state.z) * follow;
      const travel = Math.hypot(dx, dy, dz);
      const most = MAX_SPEED * scale * dt;
      if (travel > most) {
        dx *= most / travel;
        dy *= most / travel;
        dz *= most / travel;
      }
      state.x += dx;
      state.y += dy;
      state.z += dz;

      const catchUp = 1 - Math.exp(-dt / VELOCITY_SECONDS);
      state.vx += (dx / dt - state.vx) * catchUp;
      state.vy += (dy / dt - state.vy) * catchUp;
      vz += (dz / dt - vz) * catchUp;
      const speed = Math.hypot(state.vx, state.vy, vz * DEPTH_SPEED_SHARE);
      state.strength = 1 - Math.exp(-speed / (FULL_SPEED * scale));
    },
  };
}
