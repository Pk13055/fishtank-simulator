import { DEFAULT_SETTINGS } from '../sim/settings';

/** Colour of the lamp above the tank: a warm white. */
export const LAMP_COLOUR = 0xfff2d8;

/** Brightness of the environment fill, with the lamp off and at full strength. */
const FILL_LAMP_OFF = 0.4;
const FILL_LAMP_FULL = 0.9;

/** The environment's intensity at a lamp strength of 0 to 1. */
export function fillLight(lamp: number): number {
  return FILL_LAMP_OFF + (FILL_LAMP_FULL - FILL_LAMP_OFF) * lamp;
}

/** The environment's intensity at the default lamp strength. */
export const DEFAULT_FILL = fillLight(DEFAULT_SETTINGS.lamp);
