// Changes the tank's size: fade out, build the new tank behind the faded picture, swap, fade in.
import type { TankSize } from '../sim/settings';

/**
 * One tank shown at a time, of the size asked for last. `build` makes a tank ready to show, and `fade` takes
 * the picture out (0) or back in (1).
 *
 * The tank shown is disposed only once its successor is built, so a failed build leaves it in place:
 * `request` then fades back in and rejects. A tank built for a size that is no longer wanted is disposed
 * unshown, and its failure is ignored. `request` resolves once the size asked for last is shown.
 */
export function createSwitcher<T extends { dispose(): void }>(
  build: (size: TankSize) => Promise<T>,
  fade: (to: 0 | 1) => Promise<void>,
): {
  current(): T | null;
  /** The size asked for last; once a build of it has failed, that of the tank shown, if there is one. */
  wanted(): TankSize | undefined;
  request(size: TankSize): Promise<void>;
} {
  let shown: { size: TankSize; tank: T } | null = null;
  let wanted: TankSize | undefined;
  let running: Promise<void> | null = null;

  /** Builds until the tank of the wanted size is the one shown. */
  async function buildWanted(): Promise<void> {
    while (wanted !== undefined && wanted !== shown?.size) {
      const size = wanted;
      let built: T;
      try {
        built = await build(size);
      } catch (error) {
        if (wanted === size) throw error;
        continue;
      }
      if (wanted !== size) {
        built.dispose();
        continue;
      }
      shown?.tank.dispose();
      shown = { size, tank: built };
    }
  }

  async function run(): Promise<void> {
    let failure: { error: unknown } | null = null;
    try {
      // Again after the fade in, for a size asked for while it ran.
      while (wanted !== shown?.size) {
        failure = null;
        await fade(0);
        try {
          await buildWanted();
        } catch (error) {
          failure = { error };
          wanted = shown?.size;
        }
        await fade(1);
      }
    } finally {
      // Here and not in a `then`, so that no request can join a run that has already ended.
      running = null;
    }
    if (failure) throw failure.error;
  }

  return {
    current: () => shown?.tank ?? null,
    wanted: () => wanted,
    request(size) {
      wanted = size;
      if (running) return running;
      if (size === shown?.size) return Promise.resolve();
      running = run();
      return running;
    },
  };
}
