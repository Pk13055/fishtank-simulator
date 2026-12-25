// Changes the tank's size, or how it is drawn: fetch what the new tank needs, fade out, build it behind the faded
// picture, swap, fade in.
/**
 * One tank shown at a time, the one asked for last: `K` says which, as its size does. `build` makes a tank ready to show, and `fade` takes
 * the picture out (0) or back in (1).
 *
 * The tank shown is disposed only once its successor is built, so a failed build leaves it in place:
 * `request` then fades back in and rejects. A tank built for a key that is no longer wanted is disposed
 * unshown, and its failure is ignored. `request` resolves once the key asked for last is shown.
 *
 * `prepare` fetches what a tank needs while the tank shown is still in view, and ends early when its `signal`
 * says so, which it does when another is asked for. What it gives is `build`'s to keep, or is disposed unused.
 *
 * `use` is told which tank is shown before each fade in, so that what a tank left unshown or unbuilt had set up
 * for itself does not stay in force.
 */
export function createSwitcher<K, T extends { dispose(): void }, R extends { dispose(): void } = never>(
  build: (key: K, ready: R | undefined) => Promise<T>,
  fade: (to: 0 | 1) => Promise<void>,
  use: (tank: T) => void = () => {},
  prepare: (key: K, signal: AbortSignal) => Promise<R | undefined> = async () => undefined,
): {
  current(): T | null;
  /** The key asked for last; once a build of it has failed, that of the tank shown, if there is one. */
  wanted(): K | undefined;
  request(key: K): Promise<void>;
} {
  let shown: { key: K; tank: T } | null = null;
  let wanted: K | undefined;
  let running: Promise<void> | null = null;

  /** The preparing under way, and the way to end it. */
  let preparing: { key: K; end: AbortController } | undefined;

  /** What `key`'s tank needs, or null once it is no longer wanted, or was given up on the way. */
  async function ready(key: K): Promise<{ made: R | undefined } | null> {
    const end = new AbortController();
    preparing = { key, end };
    let made: R | undefined;
    try {
      made = await prepare(key, end.signal);
    } catch (error) {
      if (wanted === key) throw error;
    } finally {
      preparing = undefined;
    }
    if (wanted === key && !end.signal.aborted) return { made };
    made?.dispose();
    return null;
  }

  /** Builds `key`'s tank, and then whatever has been asked for meanwhile, until the wanted one is shown. */
  async function buildWanted(key: K, made: R | undefined): Promise<void> {
    for (;;) {
      let built: T | undefined;
      try {
        built = await build(key, made);
      } catch (error) {
        if (wanted === key) throw error;
      }
      if (built && wanted === key) {
        shown?.tank.dispose();
        shown = { key, tank: built };
        return;
      }
      built?.dispose();
      let next: { made: R | undefined } | null = null;
      while (!next) {
        if (wanted === undefined || wanted === shown?.key) return;
        key = wanted;
        next = await ready(key);
      }
      made = next.made;
    }
  }

  async function run(): Promise<void> {
    let failure: { error: unknown } | null = null;
    try {
      // Again after the fade in, for a key asked for while it ran.
      while (wanted !== undefined && wanted !== shown?.key) {
        failure = null;
        let faded = false;
        try {
          const key: K = wanted;
          const first = await ready(key);
          if (!first) continue;
          await fade(0);
          faded = true;
          await buildWanted(key, first.made);
        } catch (error) {
          failure = { error };
          wanted = shown?.key;
        }
        if (shown) use(shown.tank);
        if (faded) await fade(1);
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
      if (preparing && preparing.key !== key) preparing.end.abort();
      if (running) return running;
      if (key === shown?.key) return Promise.resolve();
      running = run();
      return running;
    },
  };
}
