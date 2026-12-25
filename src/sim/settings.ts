export type Settings = {
  /** Water clarity, 0 to 1. */
  clarity: number;
  /** Lamp strength, 0 to 1. */
  lamp: number;
};

export const DEFAULT_SETTINGS: Readonly<Settings> = { clarity: 0.75, lamp: 0.7 };

/** Reads `?clarity=` and `?lamp=`. Unusable values give the default; numbers outside 0 to 1 are clamped. */
export function parseSettings(params: URLSearchParams): Settings {
  return {
    clarity: parseUnit(params.get('clarity'), DEFAULT_SETTINGS.clarity),
    lamp: parseUnit(params.get('lamp'), DEFAULT_SETTINGS.lamp),
  };
}

function parseUnit(param: string | null, fallback: number): number {
  // `Number('')` is 0, and so is `Number(' ')`: a blank value has to be caught before converting.
  if (!param?.trim()) return fallback;
  const value = Number(param);
  return Number.isNaN(value) ? fallback : Math.min(1, Math.max(0, value));
}
