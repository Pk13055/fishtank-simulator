// What the stirred water does to the things in it: a lean along the movement, round a place that trails the
// finger, which eases back like something soft. Both change smoothly whatever the pointer does.
import type { StirState } from './stir';

export type LeanState = {
  /** Metres: the middle of the stirred water. */
  x: number;
  y: number;
  z: number;
  /** The lean: along the movement, about 1 long at the strongest stir. */
  offsetX: number;
  offsetY: number;
  offsetZ: number;
};

/** Seconds for the middle to close most of the way on the finger. */
const TRAIL_SECONDS = 0.15;
/** The spring the lean hangs on: radians per second, and a damping that lets it swing back a little past rest. */
const SPRING_RATE = 6;
const SPRING_DAMPING = 0.7;
/** Lean, and speed of leaning, below which nothing shows and the middle may move freely. */
const AT_REST = 0.01;
/** Metres per second under which the direction of a movement fades out, being mostly noise. */
const SLOWEST = 0.02;

export function createLean(): {
  state: LeanState;
  previous: LeanState;
  step(dt: number, stir: StirState, stirBefore: StirState): void;
} {
  const state: LeanState = { x: 0, y: 0, z: 0, offsetX: 0, offsetY: 0, offsetZ: 0 };
  const previous: LeanState = { ...state };
  let speedX = 0;
  let speedY = 0;
  let speedZ = 0;

  return {
    state,
    previous,
    step(dt, stir, stirBefore) {
      Object.assign(previous, state);
      const still = Math.hypot(state.offsetX, state.offsetY, state.offsetZ) < AT_REST && Math.hypot(speedX, speedY, speedZ) < AT_REST;
      const trail = still ? 1 : 1 - Math.exp(-dt / TRAIL_SECONDS);
      state.x += (stir.x - state.x) * trail;
      state.y += (stir.y - state.y) * trail;
      state.z += (stir.z - state.z) * trail;

      const dx = stir.x - stirBefore.x;
      const dy = stir.y - stirBefore.y;
      const dz = stir.z - stirBefore.z;
      const toward = stir.strength / Math.max(Math.hypot(dx, dy, dz), SLOWEST * dt);
      const stiffness = SPRING_RATE * SPRING_RATE;
      const drag = 2 * SPRING_DAMPING * SPRING_RATE;
      speedX += ((dx * toward - state.offsetX) * stiffness - speedX * drag) * dt;
      speedY += ((dy * toward - state.offsetY) * stiffness - speedY * drag) * dt;
      speedZ += ((dz * toward - state.offsetZ) * stiffness - speedZ * drag) * dt;
      state.offsetX += speedX * dt;
      state.offsetY += speedY * dt;
      state.offsetZ += speedZ * dt;
    },
  };
}
