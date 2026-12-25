// The share of the frame's width and height that the scene is rendered at, chosen from how late frames come; the
// temporal resolve rebuilds it to full size. Under vsync a frame on time says nothing about how much time was
// left, so more scale is tried, not computed, and a try that fails is made again ever more rarely. (The GPU's own
// timestamps would not do instead: a tile-based GPU runs passes over one another, so they do not add up.)
import { snapRefresh } from './refreshRate';

/**
 * What comes first. `ultra`: the best picture, at full scale however long a frame takes. `quality`: full
 * resolution, given up only where 60 frames a second cannot be held. `performance`: the screen's refresh rate,
 * with the most resolution that holds it.
 */
export type ScaleMode = 'ultra' | 'quality' | 'performance';

/** A quality tier's least and most scale, and the one the game starts at. */
export type ScaleLimits = { min: number; start: number; max: number };

/** The rate `quality` mode holds, on a screen that can show it. */
const QUALITY_HZ = 60;
/** An interval this much over the target is a late frame, by mode. */
const LATE: Record<Exclude<ScaleMode, 'ultra'>, number> = { quality: 1.15, performance: 1.25 };
/** Frames are judged in windows of this long, ms, and one with more than this share late steps down. */
const WINDOW_MS = 500;
const DOWN_SHARE = 0.1;
/** Up to this share late, as a stray hitch makes, a window still counts as on time. */
const CALM_SHARE = 0.04;
/**
 * How long all must be on time before a step up is tried, at first and at most. Each scale has its own wait, which
 * a failed step up to it doubles.
 */
const UP_WAIT_MS = 2000;
const MAX_UP_WAIT_MS = 120_000;
/** A step up that has to be taken back within this long failed too, though it passed its try. */
const HELD_MS = 20_000;
/**
 * A try lasts this long, and where frames were on time it fails at once when the late ones come to more than this
 * share of all that it will have at the target rate.
 */
const TRIAL_MS = 1500;
const TRIAL_LATE_SHARE = 0.06;
/**
 * Where no scale holds the target: a step up holds if frames take no longer than before by this factor, and a
 * step down is taken if they come to take longer by that one.
 */
const NO_SLOWER = 1.05;
const WORSE = 1.15;
/**
 * Where no scale holds the target, the least is looked at again after this long, and twice as long after each look
 * that finds nothing, at most this long: what made the frames long may have passed without their length changing
 * at the scale in use.
 */
const LOOK_MS = 30_000;
const MAX_LOOK_MS = 60_000;
/**
 * An interval longer than `PAUSE_MS` is a pause, a hidden tab or a build, and says nothing. But this many in a row
 * are a machine that slow; longer than `AWAY_MS` never is.
 */
const PAUSE_MS = 250;
const SLOW_IN_A_ROW = 3;
const AWAY_MS = 5000;
/** Time not counted after a change of scale, whose targets are made anew, and after an interruption. */
const SETTLE_MS = 250;
const RESUME_MS = 1000;
/** This many frames in a row quicker than the screen is thought to give, and it is thought faster. */
const FASTER_FRAMES = 60;
const FASTER = 0.85;
/** The least scale `?scale=` can ask for. */
const LEAST_PIN = 0.25;

/** Reads `?scale=`: the scene's scale held there, from a quarter to full, or null to follow the frame rate. */
export function parseScale(param: string | null): number | null {
  const scale = param?.trim() ? Number(param) : NaN;
  return Number.isNaN(scale) ? null : Math.min(1, Math.max(LEAST_PIN, scale));
}

const isMode = (value: string | null): value is ScaleMode =>
  value === 'ultra' || value === 'quality' || value === 'performance';

/** `?mode=`, or else the mode `remembered` from the last visit, or else `quality`. */
export function parseMode(param: string | null, remembered: string | null): ScaleMode {
  return isMode(param) ? param : isMode(remembered) ? remembered : 'quality';
}

/** The scales a controller with these limits moves between, from the most down, of the increments `all`. */
export function scaleSteps({ min, max }: ScaleLimits, all: readonly number[]): number[] {
  const between = all.filter((step) => step < max && step > min);
  return max > min ? [max, ...between, min] : [max];
}

export type ScaleController = {
  readonly scale: number;
  readonly mode: ScaleMode;
  /** The screen's refresh rate, Hz, as it is taken to be. */
  readonly refresh: number;
  /** Takes the time since the last frame, ms, and returns the scale to draw the next one at. Allocates nothing. */
  frame(interval: number): number;
  /** Call when frames stop for a reason of their own, as at a change of tank: what was counted is forgotten. */
  interrupt(): void;
  /** Call when the canvas or the tank has changed: what was learnt of the machine no longer holds. */
  restart(): void;
  /** `ultra` and `quality` go to full scale at once; `quality` comes down again if it must. */
  setMode(mode: ScaleMode): void;
  /** Call with the rate measured when the window has moved to another screen. */
  setRefresh(hz: number): void;
};

export function createScaleController(
  limits: ScaleLimits,
  increments: readonly number[],
  startMode: ScaleMode,
  startRefresh: number,
): ScaleController {
  const steps = scaleSteps(limits, increments);
  const least = steps.length - 1;
  let mode = startMode;
  let index = mode === 'ultra' ? 0 : Math.max(0, steps.findIndex((step) => step <= limits.start));
  let refresh = startRefresh;
  /** For each step, how long frames must be on time before it is tried. */
  const waits = new Float64Array(steps.length).fill(UP_WAIT_MS);
  let onTime = 0;
  /** How long ago the last step up passed its try. */
  let sinceUp = Infinity;
  /** Where not even the least scale holds the target: the ms a frame takes, else 0. */
  let stuck = 0;
  /** While stuck: how long ago the least scale was looked at, how long until the next look, and where it was left. */
  let sinceLook = 0;
  let lookWait = LOOK_MS;
  let lookedFrom = -1;
  let longInARow = 0;
  /** How long the step up being tried has lasted, or -1 outside a try; its frames, and the late ones. */
  let tried = -1;
  let triedFrames = 0;
  let triedLate = 0;
  let skip = RESUME_MS;
  let time = 0, frames = 0, late = 0;
  let quick = 0, quickTime = 0;

  const target = () => 1000 / (mode === 'quality' ? Math.min(QUALITY_HZ, refresh) : refresh);

  /** Intervals above this are late frames. */
  function lateAbove(): number {
    const most = target() * LATE[mode === 'performance' ? 'performance' : 'quality'];
    if (mode === 'performance') return most;
    // On a fast screen, between the refreshes that still make 60 and one more: at 165 Hz that is 55 a second,
    // within the share allowed above.
    return Math.min(most, ((Math.max(1, Math.floor(refresh / QUALITY_HZ)) + 0.5) * 1000) / refresh);
  }

  function newWindow(): void {
    time = frames = late = 0;
  }

  function change(to: number): void {
    index = to;
    skip = SETTLE_MS;
    newWindow();
  }

  function interrupt(): void {
    // A step up not yet shown to hold is given up, without counting against the next.
    if (tried >= 0) index++;
    tried = -1;
    if (lookedFrom >= 0) index = lookedFrom;
    lookedFrom = -1;
    onTime = 0;
    quick = quickTime = 0;
    newWindow();
    skip = RESUME_MS;
  }

  /** Forgets all that was found out about the machine and the screen. */
  function start(): void {
    interrupt();
    waits.fill(UP_WAIT_MS);
    sinceUp = Infinity;
    unstick();
  }

  function unstick(): void {
    stuck = sinceLook = 0;
    lookWait = LOOK_MS;
  }

  /** The step up to the present scale did not work: the next try of it waits longer. */
  function lengthenWait(): void {
    waits[index] = Math.min(MAX_UP_WAIT_MS, waits[index]! * 2);
  }

  function failTrial(): void {
    tried = -1;
    onTime = 0;
    lengthenWait();
    change(index + 1);
  }

  /** Down one step; one taken back soon after it was reached waits longer for the next try. */
  function stepDown(): void {
    if (sinceUp < HELD_MS) lengthenWait();
    sinceUp = Infinity;
    onTime = 0;
    change(index + 1);
  }

  function trialFrame(interval: number, isLate: boolean): void {
    tried += interval;
    triedFrames++;
    if (isLate) triedLate++;
    const mean = tried / triedFrames;
    if (stuck === 0) {
      if (triedLate > (TRIAL_LATE_SHARE * TRIAL_MS) / target()) return failTrial();
    } else if (tried >= WINDOW_MS && mean > stuck * WORSE) {
      return failTrial();
    }
    if (tried < TRIAL_MS) return;
    if (stuck > 0 && mean > stuck * NO_SLOWER) return failTrial();
    tried = -1;
    sinceUp = 0;
    // Where only the frames' length is compared, the next try follows at once.
    onTime = stuck > 0 && index > 0 ? waits[index - 1]! : 0;
    newWindow();
  }

  /** Acts on the window at the least scale that was a look from `lookedFrom`. */
  function judgeLook(share: number, mean: number): void {
    const from = lookedFrom;
    lookedFrom = -1;
    // Better here than where no scale held: stay, and climb from here.
    if (share <= DOWN_SHARE || mean < stuck / WORSE) return unstick();
    lookWait = Math.min(MAX_LOOK_MS, lookWait * 2);
    change(from);
  }

  /** Acts on a whole window of frames. */
  function judge(): void {
    const share = late / frames;
    const length = time;
    const mean = time / frames;
    newWindow();
    if (lookedFrom >= 0) return judgeLook(share, mean);
    sinceUp += length;
    if (sinceUp >= HELD_MS && sinceUp - length < HELD_MS) waits[index] = UP_WAIT_MS;
    // Frames have become shorter than when no scale held the target: what made them long is passing.
    if (stuck > 0 && (mean < stuck / WORSE || share <= CALM_SHARE)) {
      unstick();
      onTime = 0;
    }
    if (stuck > 0) {
      if (mean > stuck * WORSE && index < least) {
        unstick();
        stepDown();
        return;
      }
      sinceLook += length;
      if (sinceLook >= lookWait && index < least) {
        sinceLook = 0;
        lookedFrom = index;
        change(least);
        return;
      }
    } else if (share > DOWN_SHARE) {
      onTime = 0;
      if (index < least) {
        stepDown();
        return;
      }
      // The floor does not hold it either. More pixels may cost no frames: see, from here up; but at once only
      // where the step above has not failed before.
      stuck = mean;
      onTime = index > 0 && waits[index - 1] === UP_WAIT_MS ? MAX_UP_WAIT_MS : 0;
    } else if (share > CALM_SHARE) {
      // A few late frames, as ordinary hitches make, only hold the wait up.
      return;
    }
    onTime += length;
    if (index === 0 || onTime < waits[index - 1]!) return;
    onTime = 0;
    tried = triedFrames = triedLate = 0;
    change(index - 1);
  }

  return {
    get scale() {
      return mode === 'ultra' ? 1 : steps[index]!;
    },
    get mode() {
      return mode;
    },
    get refresh() {
      return refresh;
    },
    frame(interval) {
      // Full scale, whatever the tier's own limits.
      if (mode === 'ultra') return 1;
      longInARow = interval > PAUSE_MS ? longInARow + 1 : 0;
      if (longInARow > 0 && (longInARow < SLOW_IN_A_ROW || interval > AWAY_MS)) {
        interrupt();
        return steps[index]!;
      }
      if (interval > 0 && interval < (1000 / refresh) * FASTER) {
        quickTime += interval;
        if (++quick >= FASTER_FRAMES) {
          const faster = snapRefresh((1000 * quick) / quickTime);
          quick = quickTime = 0;
          if (faster > refresh) {
            refresh = faster;
            start();
          }
        }
      } else {
        quick = quickTime = 0;
      }
      if (skip > 0) {
        skip -= interval;
        return steps[index]!;
      }
      const isLate = interval > lateAbove();
      if (tried >= 0) {
        trialFrame(interval, isLate);
        return steps[index]!;
      }
      time += interval;
      frames++;
      if (isLate) late++;
      if (time >= WINDOW_MS) judge();
      return steps[index]!;
    },
    interrupt,
    restart: start,
    setMode(next) {
      if (next === mode) return;
      mode = next;
      start();
      if (mode !== 'performance') index = 0;
    },
    setRefresh(hz) {
      if (hz === refresh) return;
      refresh = hz;
      start();
    },
  };
}
