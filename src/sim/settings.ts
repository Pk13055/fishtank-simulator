export type TankSize = 60 | 95 | 130;

export type Settings = {
  size: TankSize;
  /** Water clarity, 0 to 1. */
  clarity: number;
  /** Lamp strength, 0 to 1. */
  lamp: number;
};

export const DEFAULT_SETTINGS: Readonly<Settings> = { size: 130, clarity: 0.75, lamp: 0.7 };

/** Reads `?size=`, `?clarity=` and `?lamp=`. Unusable values give the default; numbers outside 0 to 1 are clamped. */
export function parseSettings(params: URLSearchParams): Settings {
  return {
    size: parseSize(params.get('size')),
    clarity: parseUnit(params.get('clarity'), DEFAULT_SETTINGS.clarity),
    lamp: parseUnit(params.get('lamp'), DEFAULT_SETTINGS.lamp),
  };
}

function parseSize(param: string | null): TankSize {
  const size = Number(param);
  return size === 60 || size === 95 || size === 130 ? size : DEFAULT_SETTINGS.size;
}

function parseUnit(param: string | null, fallback: number): number {
  // `Number('')` is 0, and so is `Number(' ')`: a blank value has to be caught before converting.
  if (!param?.trim()) return fallback;
  const value = Number(param);
  return Number.isNaN(value) ? fallback : Math.min(1, Math.max(0, value));
}
