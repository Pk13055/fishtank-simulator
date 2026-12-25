/**
 * The short day outside the window: the sun rises on the left, crosses and sets on the right, a dim evening
 * follows, and it all repeats. Times are seconds counted from sunrise.
 */
import type { Vec3 } from './tank';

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
 * Azimuth at sunrise and at sunset: the sun sweeps the whole window, from its left side to its right, so the
 * beams lean right in the morning and left in the afternoon.
 */
export const AZIMUTH_START = -1.05;
export const AZIMUTH_END = 1.05;
/**
 * The sun's elevation at sunrise and sunset, and at midday. It stands high at noon, when it is straight behind
 * the tank, so that its beams fall steeply past the camera instead of running into the lens.
 */
export const ELEVATION_LOW = 0.48;
export const ELEVATION_HIGH = 1.25;
/** The sun fades in over this long after sunrise, and out before sunset. */
const FADE_SECONDS = 90;
/** How long after sunrise, and before sunset, the light stays warm. */
const WARM_SECONDS = 240;
const DAYLIGHT_EVENING = 0.1;
/** Daylight starts to rise this long before sunrise, and is full this long after it; dusk mirrors that. */
const DAWN_BEFORE_SECONDS = 40;
const DAWN_AFTER_SECONDS = 110;

/** Share of the sine of the sun's elevation that its light falls by in the water. */
const WATER_CLIMB = 0.9;

/**
 * How far toward the window's sides the sun gets, and its height there at sunrise and at noon. At noon it is low
 * enough to show whole in the widest picture, which cuts the window's head off.
 */
const WINDOW_REACH = 0.85;
const WINDOW_LOW = -0.35;
const WINDOW_HIGH = 0.47;

/**
 * Where the sun is seen in the window, in shares of half its width and height from its middle: it rises at the
 * left, arcs over and sets at the right.
 */
export function sunOnWindow(sun: SunState, out: { x: number; y: number }): { x: number; y: number } {
  const rise = (sun.elevation - ELEVATION_LOW) / (ELEVATION_HIGH - ELEVATION_LOW);
  out.x = (sun.azimuth / AZIMUTH_END) * WINDOW_REACH;
  out.y = WINDOW_LOW + (WINDOW_HIGH - WINDOW_LOW) * rise;
  return out;
}

/**
 * Which side of the window the sun is on and how much it lights there, -1 (left) to 1: it passes through 0 at
 * noon, and in the evening, so that the light round the window never jumps.
 */
export function sunSide(sun: SunState): number {
  return (sun.azimuth / AZIMUTH_END) * sun.strength;
}

/**
 * The direction the sunlight travels in the water, a unit vector toward the viewer (+z). This is not refraction:
 * the sideways lean is left as it is in the air, so that the slant of the beams clearly follows the sun, and the
 * climb keeps `WATER_CLIMB` of its sine, more than water would leave of it, so that the window's patch lands on
 * gravel the camera can see and not below the picture.
 */
export function raysInWater(sun: SunState, out: Vec3): Vec3 {
  const level = Math.cos(sun.elevation);
  out.x = -Math.sin(sun.azimuth) * level;
  out.y = -Math.sin(sun.elevation) * WATER_CLIMB;
  out.z = Math.sqrt(1 - out.x * out.x - out.y * out.y);
  return out;
}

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
  // Sharper than a sine at noon, so that the beams lean clearly through the morning and the afternoon.
  out.elevation = ELEVATION_LOW + (ELEVATION_HIGH - ELEVATION_LOW) * Math.max(0, Math.sin(Math.PI * day)) ** 2;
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
  // `Number('')` is 0, and so is `Number(' ')`: a blank value has to be caught before converting.
  if (!param?.trim()) return null;
  const share = Number(param);
  return Number.isNaN(share) ? null : Math.min(1, Math.max(0, share)) * DAY_SECONDS;
}
