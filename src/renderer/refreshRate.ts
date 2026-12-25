// The screen's refresh rate, read from animation frame intervals while the page draws nothing. A browser that
// holds frames back gives its own rate, which is then all there is.

/** Rates screens have, Hz. */
const RATES = [30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 180, 200, 240, 360];
/** A rate this close to one of them, as a share of it, is it. */
const SNAP = 0.04;
/** The most intervals kept, and the least a rate is read from. */
const KEPT = 240;
const LEAST = 20;
/**
 * Busy frames only ever come late, so the rate is read from among the shorter intervals: the mean of those within
 * `JITTER` of the one a `SHARE` of the way up, which timestamps that waver do not push off.
 */
const SHARE = 0.3;
const JITTER = 0.2;
/**
 * A rate below this one is taken only from intervals of which this share are alike: a browser that holds frames
 * back does so evenly, and a busy page does not.
 */
const USUAL_HZ = 60;
const STEADY = 0.7;

/** `hz` as the rate of screen it most likely is. */
export function snapRefresh(hz: number): number {
  const near = RATES.find((rate) => Math.abs(hz - rate) <= rate * SNAP);
  return near ?? Math.min(RATES.at(-1)!, Math.round(hz));
}

export function createRefreshMeter(): {
  /** Takes an interval between two animation frames, ms. */
  add(interval: number): void;
  /** The rate in Hz, or null from too few frames. Sorts them: not for every frame. */
  rate(): number | null;
  clear(): void;
} {
  const intervals: number[] = [];
  let next = 0;
  return {
    add(interval) {
      // Two callbacks for one refresh are no interval of the screen's.
      if (interval < 2) return;
      intervals[next] = interval;
      next = (next + 1) % KEPT;
    },
    rate() {
      if (intervals.length < LEAST) return null;
      const sorted = [...intervals].sort((a, b) => a - b);
      const short = sorted[Math.floor(sorted.length * SHARE)]!;
      const alike = sorted.filter((one) => one > short * (1 - JITTER) && one < short * (1 + JITTER));
      const rate = snapRefresh((1000 * alike.length) / alike.reduce((sum, one) => sum + one, 0));
      return rate < USUAL_HZ && alike.length < sorted.length * STEADY ? null : rate;
    },
    clear() {
      intervals.length = next = 0;
    },
  };
}

/** Frames left undrawn to read the rate from: fewer than a second's even on a 30 Hz screen. */
const READ_FRAMES = 30;

/**
 * One reading of the screen's rate from frames with nothing to draw. Only those count: while shaders compile,
 * frames take two refreshes or more, and half the real rate would be read.
 */
export function createRefreshReader(): {
  /** Begins a reading; the frames from now on are to be left undrawn while `reading`. */
  start(): void;
  /** Reads anew, as after a move to another screen: nothing before the first reading has begun. */
  again(): void;
  readonly reading: boolean;
  /** Takes an animation frame's interval, ms. The rate on the last frame of a reading, else null. */
  add(interval: number): number | null;
} {
  const meter = createRefreshMeter();
  let left = 0;
  let begun = false;
  function start(): void {
    meter.clear();
    left = READ_FRAMES;
    begun = true;
  }
  return {
    start,
    again() {
      if (begun) start();
    },
    get reading() {
      return left > 0;
    },
    add(interval) {
      if (left === 0) return null;
      meter.add(interval);
      return --left > 0 ? null : meter.rate();
    },
  };
}
