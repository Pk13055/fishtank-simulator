import { expect, test } from 'vitest';
import {
  CYCLE_START,
  DAY_SECONDS,
  EVENING_SECONDS,
  parseSunPin,
  raysInWater,
  sunAt,
  sunOnWindow,
  sunSide,
} from '../src/sim/dayCycle';
import { cameraFrame, tankDims, tankScale, viewTopAt, WATER_INDEX, WIDEST_ASPECT } from '../src/sim/tank';
import { HALF_HEIGHT, WALL_DISTANCE, WINDOW_HEIGHT } from '../src/sim/windowGeometry';

const at = (s: number) => sunAt(s, { azimuth: 0, elevation: 0, strength: 0, warmth: 0, daylight: 0 });

/** Every second of the day. */
const day = Array.from({ length: DAY_SECONDS + 1 }, (_, s) => at(s));
const onWindow = (s: number) => sunOnWindow(at(s), { x: 0, y: 0 });
const rays = (s: number) => raysInWater(at(s), { x: 0, y: 0, z: 0 });

test('the sun sweeps a wide arc: up on the left, high at noon, down on the right', () => {
  expect(at(0).azimuth).toBeLessThan(-0.9);
  expect(at(DAY_SECONDS).azimuth).toBeCloseTo(-at(0).azimuth, 9);
  for (let s = 1; s <= DAY_SECONDS; s++) expect(day[s]!.azimuth).toBeGreaterThan(day[s - 1]!.azimuth);
  expect(at(300).azimuth).toBeCloseTo(0, 9);
  expect(at(300).elevation).toBeGreaterThan(1.1);
  expect(at(0).elevation).toBeLessThan(0.5);
  expect(at(300).strength).toBeGreaterThan(0.9);
  expect(at(30).warmth).toBeGreaterThan(at(300).warmth);
});

test('the sun is seen in the window all day, moving as the light does', () => {
  expect(onWindow(0).x).toBeLessThan(-0.75);
  expect(onWindow(DAY_SECONDS).x).toBeGreaterThan(0.75);
  expect(onWindow(300).y).toBeGreaterThan(0.4);
  for (let s = 0; s <= DAY_SECONDS; s += 5) {
    const sun = onWindow(s);
    expect(Math.abs(sun.x)).toBeLessThan(0.95);
    expect(Math.abs(sun.y)).toBeLessThan(0.95);
    // The rays run away from the sun: left of the window's middle, they lean right.
    expect(rays(s).x * sun.x).toBeLessThanOrEqual(0);
  }
  expect(onWindow(150).y).toBeGreaterThan(onWindow(0).y);
  expect(onWindow(450).y).toBeGreaterThan(onWindow(DAY_SECONDS).y);
});

test('beams lean right in the morning, left in the afternoon, and fall steeply at noon', () => {
  const lean = (s: number) => rays(s).x / -rays(s).y;
  expect(lean(30)).toBeGreaterThan(1);
  expect(lean(150)).toBeGreaterThan(0.2);
  expect(Math.abs(lean(300))).toBeLessThan(0.01);
  expect(lean(450)).toBeLessThan(-0.2);
  // More than 40 degrees below level in the water, near the steepest that water allows.
  expect(Math.asin(-rays(300).y)).toBeGreaterThan(0.7);
});

test('at no time of the day do the beams point at the lens', () => {
  for (let s = 0; s <= DAY_SECONDS; s++) {
    const r = rays(s);
    expect(Math.hypot(r.x, r.y, r.z)).toBeCloseTo(1, 9);
    // +z is toward the viewer: at 1 the light would run straight into the camera and fog the whole view.
    expect(r.z).toBeLessThan(0.82);
  }
});

test('the side of the window that the sun lights changes gradually, at noon and as the cycle repeats', () => {
  expect(sunSide(at(150))).toBeLessThan(-0.3);
  expect(sunSide(at(450))).toBeGreaterThan(0.3);
  for (let s = 0; s < 2 * (DAY_SECONDS + EVENING_SECONDS); s++) {
    expect(Math.abs(sunSide(at(s + 1)) - sunSide(at(s)))).toBeLessThan(0.02);
  }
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
  expect(parseSunPin(' ')).toBeNull();
  expect(parseSunPin('night')).toBe(DAY_SECONDS + EVENING_SECONDS / 2);
  expect(parseSunPin(null)).toBeNull();
  expect(parseSunPin('')).toBeNull();
  expect(parseSunPin('noon')).toBeNull();
});

test('the whole noon sun, with sky above it, shows in the widest picture', () => {
  // On the wall of the 130 cm tank: the radius of the drawn disc, and the sky wanted above it.
  const disc = 0.07, sky = 0.02;
  const d = tankDims(130), camera = cameraFrame(d), back = -d.depth / 2;
  // The view ray over the top edge, followed out to the wall as the window's shader does.
  const top = viewTopAt(d, back, WIDEST_ASPECT);
  const across = WATER_INDEX * Math.sin(Math.atan((top - camera.y) / (camera.z - back)));
  const seen = top / tankScale(d) + (across / Math.sqrt(1 - across * across)) * WALL_DISTANCE;
  const highest = Math.max(...day.map((_, s) => onWindow(s).y));
  expect(WINDOW_HEIGHT + highest * HALF_HEIGHT + disc + sky).toBeLessThan(seen);
});
