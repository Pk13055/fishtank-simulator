/**
 * Where the day is, which can be put anywhere and either left to run from there or held, and the lamp's
 * strength, which goes by it.
 */
import { CYCLE_START, DAY_SECONDS, EVENING_SECONDS } from './dayCycle';

export type DayClock = {
  /** Seconds after sunrise the day is held at, or null while it runs. */
  held: number | null;
  /** Seconds the running day is ahead of the game's own time. */
  shift: number;
};

/** The sun's seconds after sunrise, `time` seconds into the game. */
export function sunNow(clock: DayClock, time: number): number {
  return clock.held ?? CYCLE_START + clock.shift + time;
}

/** Puts the day at `seconds` after sunrise, `time` seconds into the game, to run on from there or to stay. */
export function setDay(clock: DayClock, seconds: number, running: boolean, time: number): void {
  clock.held = running ? null : seconds;
  if (running) clock.shift = seconds - CYCLE_START - time;
}

const CYCLE_SECONDS = DAY_SECONDS + EVENING_SECONDS;
/** The lamp's strength through the middle of the day, and at the bottom of its dips. */
const LAMP_MIDDAY = 0.33;
const LAMP_DIP = 0.17;
/**
 * Seconds after sunrise, and before sunset, of the dip's bottom, where the sun's rays are at full strength and
 * still orange, and of the dip's end, by which they have paled.
 */
const DIP_SECONDS = 90;
const DIP_END_SECONDS = 150;

/** 0 up to `from`, 1 from `to` on, and a smooth rise between, level at both ends. */
function ease(from: number, to: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/**
 * The lamp's strength by the day, `seconds` after sunrise: full at sunrise, dipping while the low sun's rays are
 * orange, low through the middle of the day, dipping again and full at sunset and through the night.
 */
export function lampCurve(seconds: number): number {
  const s = ((seconds % CYCLE_SECONDS) + CYCLE_SECONDS) % CYCLE_SECONDS;
  // Seconds into the day from the nearer of sunrise and sunset; below 0 in the night, where the lamp is full.
  const inDay = Math.min(s, DAY_SECONDS - s);
  return inDay < DIP_SECONDS
    ? LAMP_DIP + (1 - LAMP_DIP) * (1 - ease(0, DIP_SECONDS, inDay))
    : LAMP_DIP + (LAMP_MIDDAY - LAMP_DIP) * ease(DIP_SECONDS, DIP_END_SECONDS, inDay);
}

export type LampSwitch = {
  /** With true, the lamp stays where it is set; with false, it is the curve's again. */
  byHand(taken: boolean): void;
  /** Once a frame: gives a lamp set by hand back to the curve when the curve comes to meet it. */
  follow(set: number, seconds: number): void;
  /** The lamp's strength now, for the strength it was last set to by hand. */
  level(set: number, seconds: number): number;
};

export function createLampSwitch(): LampSwitch {
  let taken = false;
  /** While taken: the side of the hand's level the curve was last on, 1 above and -1 below, or 0 if unseen. */
  let side = 0;
  return {
    byHand(next) {
      taken = next;
      side = 0;
    },
    follow(set, seconds) {
      if (!taken) return;
      const now = Math.sign(lampCurve(seconds) - set);
      if (now === 0 || (side !== 0 && now !== side)) taken = false;
      side = now;
    },
    level(set, seconds) {
      return taken ? set : lampCurve(seconds);
    },
  };
}
