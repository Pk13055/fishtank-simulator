// The share of the frame's width and height that the scene is rendered at, chosen from how late frames come; the
// temporal resolve rebuilds it to full size. Under vsync a frame on time says nothing about how much time was
// left, so more scale is tried, not computed, and a try that fails is made again ever more rarely. (The GPU's own
// timestamps would not do instead: a tile-based GPU runs passes over one another, so they do not add up.)
//
// The controller is in one of these states ("late" is a share of the frames, judged in windows):
//
//   State      Held in       Entered                               Left
//   settled    none below    at the start, and from every other    late often or long: step down; calm long enough
//                                                                  and nothing held back: trial
//   trial      tried >= 0    one step up from settled              holds -> settled there; late -> back down, and no
//                                                                  step up for minutes
//   check      check         one step down for lasting, but not    rarer by enough -> settled, the scale left has
//                            overwhelming, lateness                failed; else taken back, lateness is background
//   stuck      stuck > 0     late even at the least scale          frames get shorter or calm -> settled; longer ->
//                                                                  step down; every so often: look
//   look       lookedFrom    from stuck, down to the least scale   better there -> settled; else back to stuck
//
// An overwhelming share steps down at once, from settled or check, without a check.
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
/**
 * Frames are judged in windows of this long, ms. One with more than `OVERLOAD_SHARE` late steps down; else two in
 * a row with more than `DOWN_SHARE` do, if the last `SUSTAINED` together have more than it too.
 */
const WINDOW_MS = 500;
const DOWN_SHARE = 0.1;
const OVERLOAD_SHARE = 0.5;
/** The last windows that must have too many late frames together: as long as the check of a step down. */
const SUSTAINED = 10;
/**
 * Late frames come from elsewhere too: other programs, the browser's own work. No scale helps with those, so a
 * step down short of overload is tried: the frames of the next `CHECK_MS` must be late less often than
 * `HELPED` times what those of the last `HISTORY` windows before it were, or it is taken back. The share found is
 * then taken for the background's, which the way back up is judged against.
 */
const CHECK_MS = 5000;
const HELPED = 0.8;
/**
 * A step also has to make them rarer by this many standard errors of the difference: the windows that call for a
 * step are picked for being late, so a background alone looks helped by the frames that follow.
 */
const CHANCE = 1.5;
/** After one that did not help, the next waits this long, and twice as long after each further one, to a most. */
const HOLD_MS = 60_000;
const MAX_HOLD_MS = 240_000;
const HISTORY = 16;
/** Up to this share late, as a stray hitch makes, a window still counts as on time. */
const CALM_SHARE = 0.04;
/** However much the background is taken to be, frames late more often than this are never calm. */
const MOST_CALM_SHARE = 0.15;
/** How long all must be on time before a step up is tried. */
const UP_WAIT_MS = 2000;
/**
 * After a step up that failed, no step up at all is tried for the first of these, and none to the scale that failed
 * for as long as it has made: the first, then twice as long after each further failure, to the second at most.
 */
const RETRY_MS = 60_000;
const MAX_RETRY_MS = 240_000;
/** A step up that has to be taken back within this long failed too, though it passed its try. */
const HELD_MS = 20_000;
/**
 * A try lasts this long, and where frames were on time it fails at once when the late ones come to more than this
 * share of all that it will have at the target rate. Far less than it takes to step down: a scale a little too
 * much would otherwise be kept and left again, time after time.
 */
const TRIAL_MS = 1500;
const TRIAL_LATE_SHARE = 0.05;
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
const MAX_LOOK_MS = 240_000;
/**
 * An interval longer than `PAUSE_MS` is a pause, a hidden tab or a build, and says nothing. But this many in a row
 * are a machine that slow; longer than `AWAY_MS` never is.
 */
const PAUSE_MS = 250;
const SLOW_IN_A_ROW = 3;
const AWAY_MS = 5000;
/** Time not counted after a change of scale, whose targets are made anew, and after an interruption. */
const SETTLE_MS = 500;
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
  /** For each step, how long after its last failed try it is to be left alone, ms, and how much of that is over. */
  const retry = new Float64Array(steps.length);
  const left = new Float64Array(steps.length);
  /** How much longer no step up at all is tried. */
  let noTry = 0;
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
  /** How late frames were where the try started. */
  let shareBeforeTry = 0;
  let skip = RESUME_MS;
  let time = 0, frames = 0, late = 0;
  let quick = 0, quickTime = 0;
  /** The share of frames late whatever the scale, as far as it is known. */
  let background = 0;
  /** The late shares of the last windows at this scale, oldest first. */
  const history: number[] = [];
  /** Whether the last window had too many late frames. */
  let poor = false;
  /** A step down being tried out: where it came from, how late frames were there, and what has been seen since. */
  let check: { from: number; share: number; time: number; frames: number; late: number } | null = null;

  /** How much longer no step down short of overload is tried, and how long the next such wait is. */
  let held = 0;
  let hold = HOLD_MS;
  /** The mean of the last `count` windows' late shares. */
  function recent(count: number): number {
    const from = Math.max(0, history.length - count);
    let sum = 0;
    for (let i = from; i < history.length; i++) sum += history[i]!;
    return sum / (history.length - from);
  }
  const calmShare = () => Math.min(MOST_CALM_SHARE, Math.max(CALM_SHARE, 1.6 * background));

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
    history.length = 0;
    poor = false;
    skip = SETTLE_MS;
    newWindow();
  }

  function interrupt(): void {
    // A step up not yet shown to hold is given up, without counting against the next.
    if (tried >= 0) index++;
    tried = -1;
    if (lookedFrom >= 0) index = lookedFrom;
    lookedFrom = -1;
    // A step down not yet shown to help stays: it costs sharpness only, until the next calm.
    check = null;
    poor = false;
    onTime = 0;
    quick = quickTime = 0;
    newWindow();
    skip = RESUME_MS;
  }

  /** Forgets all that was found out about the machine and the screen. */
  function start(): void {
    interrupt();
    history.length = 0;
    background = 0;
    held = 0;
    hold = HOLD_MS;
    retry.fill(0);
    left.fill(0);
    noTry = 0;
    sinceUp = Infinity;
    unstick();
  }

  function unstick(): void {
    stuck = sinceLook = 0;
    lookWait = LOOK_MS;
  }

  /** The step up to `to` did not work: nothing is tried for a while, and that one for longer each time. */
  function backOff(to: number): void {
    retry[to] = Math.min(MAX_RETRY_MS, retry[to]! * 2 || RETRY_MS);
    left[to] = retry[to]!;
    noTry = RETRY_MS;
  }

  function failTrial(): void {
    tried = -1;
    onTime = 0;
    backOff(index);
    change(index + 1);
  }

  /** Down one step; one taken back soon after it was reached has failed. */
  function stepDown(): void {
    if (sinceUp < HELD_MS) backOff(index);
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
      if (triedLate > (Math.min(MOST_CALM_SHARE, Math.max(TRIAL_LATE_SHARE, 2 * background, 1.5 * shareBeforeTry)) * TRIAL_MS) / target()) return failTrial();
    } else if (tried >= WINDOW_MS && mean > stuck * WORSE) {
      return failTrial();
    }
    if (tried < TRIAL_MS) return;
    if (stuck > 0 && mean > stuck * NO_SLOWER) return failTrial();
    tried = -1;
    sinceUp = 0;
    // Where only the frames' length is compared, the next try follows at once.
    onTime = stuck > 0 ? UP_WAIT_MS : 0;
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

  /** Judges a step down, once frames enough have been seen since. True if it was taken back. */
  function checkStep(length: number): boolean {
    const { from, share, time: seen, frames: all, late: lateOnes } = check!;
    if (seen + length < CHECK_MS) return false;
    check = null;
    const now = lateOnes / all;
    // Fewer by more than chance would give: the difference of two such samples of one background.
    const chance = Math.sqrt((2 * share * (1 - share)) / all);
    if (now <= HELPED * share && share - now > CHANCE * chance) {
      // It helped: the scale left is more than the machine holds, whenever it was reached.
      backOff(from);
      sinceUp = Infinity;
      hold = HOLD_MS;
      return false;
    }
    background = now;
    held = hold;
    hold = Math.min(MAX_HOLD_MS, 2 * hold);
    onTime = 0;
    change(from);
    return true;
  }

  /** Acts on a whole window of frames. */
  function judge(): void {
    const share = late / frames;
    const length = time;
    const mean = time / frames;
    const lateFrames = late, allFrames = frames;
    newWindow();
    if (lookedFrom >= 0) return judgeLook(share, mean);
    history.push(share);
    if (history.length > HISTORY) history.shift();
    held -= length;
    noTry -= length;
    for (let i = 0; i < left.length; i++) left[i]! -= length;
    const usual = recent(HISTORY);
    // Long quiet shows the background to be less than was thought.
    if (history.length === HISTORY) background = Math.min(background, 1.2 * usual);
    // Late frames that have lasted: in each half of the last `SUSTAINED` windows, so that what a step down is judged
    // against is not watered by the calm before them.
    const newer = recent(SUSTAINED / 2);
    const older = 2 * recent(SUSTAINED) - newer;
    const twice = poor && share > DOWN_SHARE && history.length >= SUSTAINED && newer > DOWN_SHARE && older > DOWN_SHARE;
    poor = share > DOWN_SHARE;
    const overloaded = share > OVERLOAD_SHARE;
    if (check) {
      check.frames += allFrames;
      check.late += lateFrames;
      // Far too many late frames: down it goes, checked or not.
      if (overloaded) check = null;
      else if (checkStep(length)) return;
      else if (check) check.time += length;
      if (check) return;
    }
    sinceUp += length;
    if (sinceUp >= HELD_MS && sinceUp - length < HELD_MS) retry[index] = 0;
    // Frames have become shorter than when no scale held the target: what made them long is passing.
    if (stuck > 0 && (mean < stuck / WORSE || share <= calmShare())) {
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
    } else if (overloaded || (twice && held <= 0)) {
      onTime = 0;
      if (index < least) {
        if (overloaded) stepDown();
        else {
          check = { from: index, share: recent(SUSTAINED), time: 0, frames: 0, late: 0 };
          change(index + 1);
        }
        return;
      }
      // The floor does not hold it either. More pixels may cost no frames: see, from here up; but at once only
      // where the step above has not failed before.
      stuck = mean;
      onTime = index > 0 && retry[index - 1] === 0 ? UP_WAIT_MS : 0;
    } else if (share > calmShare()) {
      // A few late frames, as ordinary hitches make, only hold the wait up.
      return;
    }
    onTime += length;
    if (index === 0 || onTime < UP_WAIT_MS || noTry > 0 || left[index - 1]! > 0) return;
    // Not from one scale that has failed straight on to the next: the last step up has to have held.
    if (retry[index - 1]! > 0 && sinceUp < HELD_MS) return;
    onTime = 0;
    tried = triedFrames = triedLate = 0;
    // Before the change, which forgets it. A background too small for a step down is learnt only here.
    shareBeforeTry = recent(HISTORY);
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
