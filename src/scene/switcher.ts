// Changes the tank's key, or how it is drawn: fade out, build the new tank behind the faded picture, swap, fade in.
/**
 * One tank shown at a time, the one asked for last: `K` says which, as its size does. `build` makes a tank ready to show, and `fade` takes
 * the picture out (0) or back in (1).
 *
 * The tank shown is disposed only once its successor is built, so a failed build leaves it in place:
 * `request` then fades back in and rejects. A tank built for a key that is no longer wanted is disposed
 * unshown, and its failure is ignored. `request` resolves once the key asked for last is shown.
 *
 * `use` is told which tank is shown before each fade in, so that what a tank left unshown or unbuilt had set up
 * for itself does not stay in force.
 */
export function createSwitcher<K, T extends { dispose(): void }>(
  build: (key: K) => Promise<T>,
  fade: (to: 0 | 1) => Promise<void>,
  use: (tank: T) => void = () => {},
): {
  current(): T | null;
  /** The key asked for last; once a build of it has failed, that of the tank shown, if there is one. */
  wanted(): K | undefined;
  request(key: K): Promise<void>;
} {
  let shown: { key: K; tank: T } | null = null;
  let wanted: K | undefined;
  let running: Promise<void> | null = null;

  /** Builds until the tank of the wanted key is the one shown. */
  async function buildWanted(): Promise<void> {
    while (wanted !== undefined && wanted !== shown?.key) {
      const key = wanted;
      let built: T;
      try {
        built = await build(key);
      } catch (error) {
        if (wanted === key) throw error;
        continue;
      }
      if (wanted !== key) {
        built.dispose();
        continue;
      }
      shown?.tank.dispose();
      shown = { key, tank: built };
    }
  }

  async function run(): Promise<void> {
    let failure: { error: unknown } | null = null;
    try {
      // Again after the fade in, for a key asked for while it ran.
      while (wanted !== shown?.key) {
        failure = null;
        await fade(0);
        try {
          await buildWanted();
        } catch (error) {
          failure = { error };
          wanted = shown?.key;
        }
        if (shown) use(shown.tank);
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
    request(key) {
      wanted = key;
      if (running) return running;
      if (key === shown?.key) return Promise.resolve();
      running = run();
      return running;
    },
  };
}
