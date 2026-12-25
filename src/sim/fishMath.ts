// Small numbers shared by the fish's drives.

/** `value` kept within `limit` either side of 0. */
export const clamp = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value));
/** The same angle in (-PI, PI]. */
export const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
