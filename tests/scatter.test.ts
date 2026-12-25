import { expect, test } from 'vitest';
import { groundHeight, layoutDecor } from '../src/sim/layout';
import { scatterStones, STONE_SHAPES } from '../src/sim/scatter';
import { tankDims } from '../src/sim/tank';

const SIZES = [60, 95, 130] as const;

test.each(SIZES)('the loose stones of the %i cm tank lie in the gravel, low and inside the glass', (size) => {
  const d = tankDims(size);
  const stones = scatterStones(d, layoutDecor(size));
  for (const stone of stones) {
    expect(Math.abs(stone.x) + stone.width / 2).toBeLessThanOrEqual(d.width / 2);
    expect(Math.abs(stone.z) + stone.width / 2).toBeLessThanOrEqual(d.depth / 2);
    const ground = groundHeight(stone.x, stone.z, d);
    expect(stone.y).toBeLessThanOrEqual(ground + 0.008);
    expect(stone.y).toBeGreaterThan(ground - 0.008);
    // The fish keep 3.2 cm above the gravel; no stone comes near that.
    expect(stone.width).toBeLessThanOrEqual(0.03);
    expect(stone.shape).toBeGreaterThanOrEqual(0);
    expect(stone.shape).toBeLessThan(STONE_SHAPES);
  }
});

test.each(SIZES)('more loose stones lie in the front half of the %i cm tank than in the back', (size) => {
  const stones = scatterStones(tankDims(size), layoutDecor(size));
  const front = stones.filter((s) => s.z > 0).length;
  expect(front).toBeGreaterThan(1.15 * (stones.length - front));
});

test('the stones are the same every time, and fewer in a smaller tank', () => {
  const large = scatterStones(tankDims(130), layoutDecor(130));
  expect(scatterStones(tankDims(130), layoutDecor(130))).toEqual(large);
  expect(scatterStones(tankDims(60), layoutDecor(60)).length).toBeLessThan(large.length);
  expect(large.length).toBeLessThanOrEqual(140);
});

test.each(SIZES)('some stones gather at the feet of the plants of the %i cm tank', (size) => {
  const placements = layoutDecor(size);
  const plants = placements.filter((p) => p.id === 'plant');
  const atFeet = scatterStones(tankDims(size), placements).filter((s) =>
    plants.some((p) => Math.hypot(s.x - p.x, s.z - p.z) < p.radius),
  );
  expect(atFeet.length).toBeGreaterThanOrEqual(plants.length);
});
