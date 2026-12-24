import { expect, test } from 'vitest';
import { arrivalPoint, bubbleSchedule, SWAY_SHARE } from '../src/sim/bubbleSchedule';
import { bubbleSources } from '../src/sim/layout';
import { tankDims } from '../src/sim/tank';

const d = tankDims(130);
const sources = bubbleSources(130);
const columns = bubbleSchedule(d, sources);
const diametersMm = (i: number) => columns[i]!.bubbles.map((b) => b.radius * 2000);
/** Longest time without a bubble leaving, and how many leave per second. */
function rhythm(i: number) {
  const { period, bubbles } = columns[i]!;
  const births = bubbles.map((b) => b.birth).sort((a, b) => a - b);
  const gaps = births.map((birth, n) => (n === 0 ? birth + period - births.at(-1)! : birth - births[n - 1]!));
  return { longestLull: Math.max(...gaps), perSecond: births.length / period };
}

test('the same tank gives the same bubbles', () => {
  expect(bubbleSchedule(d, sources)).toEqual(columns);
});

test('every bubble reaches the surface before its column starts over', () => {
  for (const { period, bubbles } of columns) {
    for (const b of bubbles) {
      expect(b.birth).toBeGreaterThanOrEqual(0);
      expect(b.birth).toBeLessThan(period);
      expect(b.duration).toBeLessThan(period);
    }
  }
});

test('a stone gives many small bubbles, a good number of medium ones and a few big ones', () => {
  for (const i of [0, 1]) {
    const mm = diametersMm(i);
    const small = mm.filter((v) => v >= 2 && v <= 4).length;
    const medium = mm.filter((v) => v >= 5 && v <= 8).length;
    const big = mm.filter((v) => v >= 10 && v <= 16).length;
    expect(small + medium + big).toBe(mm.length);
    expect(small).toBeGreaterThan(medium);
    expect(medium).toBeGreaterThan(big * 2);
    expect(big).toBeGreaterThan(2);
  }
});

test('the stones gurgle differently, one lively and one lazy, and the chest only blips', () => {
  const [lively, lazy, chest] = [rhythm(0), rhythm(1), rhythm(2)];
  expect(lively.perSecond).toBeGreaterThan(lazy.perSecond * 1.6);
  expect(lively.longestLull).toBeGreaterThan(0.4);
  expect(lazy.longestLull).toBeGreaterThan(lively.longestLull);
  expect(chest.perSecond).toBeLessThan(1.5);
  expect(chest.longestLull).toBeGreaterThan(2);
});

test('big bubbles rise faster than small ones', () => {
  const speeds = (from: number, to: number) =>
    columns[0]!.bubbles.filter((b) => b.radius * 2000 >= from && b.radius * 2000 <= to).map((b) => b.speed);
  expect(Math.min(...speeds(10, 16))).toBeGreaterThan(Math.max(...speeds(2, 4)));
});

test('a bubble breaks the surface within its column', () => {
  columns.forEach((column, number) => {
    const { source, bubbles } = column;
    for (const bubble of bubbles) {
      const point = { x: 0, z: 0, set(x: number, z: number) { this.x = x; this.z = z; } };
      arrivalPoint(point, d, column, number, bubble, 12.3);
      const reach = source.spread * (1 + SWAY_SHARE * Math.SQRT2);
      expect(Math.hypot(point.x - source.x, point.z - source.z)).toBeLessThanOrEqual(reach);
    }
  });
});
