import { expect, test } from 'vitest';
import { CYCLE_START, DAY_SECONDS, EVENING_SECONDS, parseSunPin, sunAt } from '../src/sim/dayCycle';

const at = (s: number) => sunAt(s, { azimuth: 0, elevation: 0, strength: 0, warmth: 0, daylight: 0 });

test('the sun crosses the window during the day', () => {
  expect(at(60).azimuth).toBeLessThan(at(300).azimuth); expect(at(300).azimuth).toBeLessThan(at(540).azimuth);
  expect(Math.abs(at(300).azimuth)).toBeLessThan(0.4); expect(at(540).azimuth).toBeGreaterThan(0);
  expect(at(300).elevation).toBeGreaterThan(at(60).elevation);
  expect(at(300).strength).toBeGreaterThan(0.9); expect(at(30).warmth).toBeGreaterThan(at(300).warmth);
});

test('evening has no sun', () => { expect(at(690).strength).toBe(0); expect(at(690).daylight).toBeLessThan(0.2); });

test('nothing jumps, even where the cycle repeats', () => {
  for (let s = 0; s < 2 * (DAY_SECONDS + EVENING_SECONDS); s++) for (const k of ['strength', 'warmth', 'daylight'] as const)
    expect(Math.abs(at(s + 1)[k] - at(s)[k])).toBeLessThan(0.02);
});

test('direction only jumps while the sun is off', () => {
  for (let s = 0; s < 1560; s++) if (at(s).strength > 0) expect(Math.abs(at(s + 1).azimuth - at(s).azimuth)).toBeLessThan(0.02);
});

test('times are wrapped into the cycle', () => {
  const cycle = DAY_SECONDS + EVENING_SECONDS;
  expect(at(CYCLE_START + 40 * cycle)).toEqual(at(CYCLE_START));
  expect(at(-cycle + CYCLE_START)).toEqual(at(CYCLE_START));
});

test('?sun= pins a time of the day, or the middle of the evening', () => {
  expect(parseSunPin('0')).toBe(0);
  expect(parseSunPin('0.25')).toBe(DAY_SECONDS / 4);
  expect(parseSunPin('1')).toBe(DAY_SECONDS);
  expect(parseSunPin('3')).toBe(DAY_SECONDS);
  expect(parseSunPin('-1')).toBe(0);
  expect(parseSunPin('night')).toBe(DAY_SECONDS + EVENING_SECONDS / 2);
  expect(parseSunPin(null)).toBeNull();
  expect(parseSunPin('')).toBeNull();
  expect(parseSunPin('noon')).toBeNull();
});
