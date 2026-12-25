/** Seconds of one step of the simulation. */
export const STEP_SECONDS = 1 / 60;
/** Longer gaps (a hidden tab, a stall) are cut to this, so the simulation does not fast-forward. A negative one is none. */
const MAX_ELAPSED_SECONDS = 0.1;
/** Absorbs rounding error, so that frames adding up to exactly one step run it. */
const EPSILON_SECONDS = 1e-9;

/**
 * Fixed-timestep loop. `advance` takes the seconds since the last frame, runs the steps that are due and
 * returns how far (0 to 1) the frame is into the next step, for interpolation. `time` is the simulated seconds.
 */
export function createLoop(step: (dt: number) => void): { advance(elapsed: number): number; readonly time: number } {
  let pending = 0;
  let steps = 0;
  return {
    advance(elapsed) {
      pending += Math.max(0, Math.min(elapsed, MAX_ELAPSED_SECONDS));
      while (pending >= STEP_SECONDS - EPSILON_SECONDS) {
        pending -= STEP_SECONDS;
        steps++;
        step(STEP_SECONDS);
      }
      return Math.max(0, pending / STEP_SECONDS);
    },
    get time() {
      return steps * STEP_SECONDS;
    },
  };
}
