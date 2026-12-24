/**
 * The short day outside the window: the sun rises on the left, crosses and sets on the right, a dim evening
 * follows, and it all repeats. Times are seconds counted from sunrise.
 */
export const DAY_SECONDS = 600;
export const EVENING_SECONDS = 180;
/** Where in the cycle the game opens: mid-morning. */
export const CYCLE_START = 150;

export type SunState = {
  /** Radians, in the air: 0 is straight through the window, positive toward +x. */
  azimuth: number;
  /** Radians above level, in the air. */
  elevation: number;
  /** The sun's share of its full light, 0 to 1. 0 in the evening. */
  strength: number;
  /** 0 is white midday light, 1 the orange of sunrise and sunset. */
  warmth: number;
  /** How light it is outside and in the room, 0 to 1. Never quite 0. */
  daylight: number;
};

/**
 * Azimuth at sunrise and at sunset. The window is left of the middle and the sun stays mostly on that side, so
 * its beams lean right until late in the day, and only then point toward the viewer.
 */
export const AZIMUTH_START = -0.95;
export const AZIMUTH_END = 0.35;
/** The sun's elevation at sunrise and sunset, and at midday. */
export const ELEVATION_LOW = 0.25;
export const ELEVATION_HIGH = 0.8;
/** The sun fades in over this long after sunrise, and out before sunset. */
const FADE_SECONDS = 90;
/** How long after sunrise, and before sunset, the light stays warm. */
const WARM_SECONDS = 240;
const DAYLIGHT_EVENING = 0.1;
/** Daylight starts to rise this long before sunrise, and is full this long after it; dusk mirrors that. */
const DAWN_BEFORE_SECONDS = 40;
const DAWN_AFTER_SECONDS = 110;

function smoothstep(from: number, to: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** Writes the state of the sun `seconds` after sunrise into `out` and returns it. Any time is wrapped into the cycle. */
export function sunAt(seconds: number, out: SunState): SunState {
  const cycle = DAY_SECONDS + EVENING_SECONDS;
  const s = ((seconds % cycle) + cycle) % cycle;
  const day = Math.min(s, DAY_SECONDS) / DAY_SECONDS;
  // Seconds into the day from the nearer of sunrise and sunset; negative in the evening.
  const inDay = s < DAY_SECONDS ? Math.min(s, DAY_SECONDS - s) : -Math.min(s - DAY_SECONDS, cycle - s);

  // Through the evening the sun stays where it set, and it is back on the left as the cycle repeats.
  out.azimuth = AZIMUTH_START + (AZIMUTH_END - AZIMUTH_START) * day;
  out.elevation = ELEVATION_LOW + (ELEVATION_HIGH - ELEVATION_LOW) * Math.sin(Math.PI * day);
  out.strength = smoothstep(0, FADE_SECONDS, inDay);
  out.warmth = 1 - smoothstep(0, WARM_SECONDS, inDay);
  out.daylight =
    DAYLIGHT_EVENING + (1 - DAYLIGHT_EVENING) * smoothstep(-DAWN_BEFORE_SECONDS, DAWN_AFTER_SECONDS, inDay);
  return out;
}

/**
 * Reads `?sun=`: a share (0 to 1) of the day, or `night` for the middle of the evening, as seconds from
 * sunrise. Null, for anything else, lets the day run.
 */
export function parseSunPin(param: string | null): number | null {
  if (param === 'night') return DAY_SECONDS + EVENING_SECONDS / 2;
  // `Number('')` is 0, so an empty value has to be caught before converting.
  if (!param) return null;
  const share = Number(param);
  return Number.isNaN(share) ? null : Math.min(1, Math.max(0, share)) * DAY_SECONDS;
}
