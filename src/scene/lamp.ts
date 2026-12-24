import { DEFAULT_SETTINGS } from '../sim/settings';

/** Colour of the lamp above the tank: a warm white. */
export const LAMP_COLOUR = 0xfff2d8;

/** Brightness of the environment fill, with the lamp off and at full strength, in daylight. */
const FILL_LAMP_OFF = 0.4;
const FILL_LAMP_FULL = 0.9;
/** Share of the lamp-off fill that is left with no daylight. */
const FILL_EVENING_SHARE = 0.25;

/** The environment's intensity at a lamp strength and a daylight of 0 to 1. */
export function fillLight(lamp: number, daylight = 1): number {
  const room = FILL_LAMP_OFF * (FILL_EVENING_SHARE + (1 - FILL_EVENING_SHARE) * daylight);
  return room + (FILL_LAMP_FULL - FILL_LAMP_OFF) * lamp;
}

/** The environment's intensity at the default lamp strength, in daylight. */
export const DEFAULT_FILL = fillLight(DEFAULT_SETTINGS.lamp);
