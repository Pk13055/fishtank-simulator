import { expect, test } from 'vitest';
import { bedHeight } from '../src/sim/bed';
import { groundHeight, layoutDecor } from '../src/sim/layout';
import { PEBBLE_SHAPES, scatterPebbles, scatterStones, STONE_SHAPES, type Stone } from '../src/sim/scatter';
import { TANK } from '../src/sim/tank';

test('the bed stays within a centimetre of the ground the fish and decor use', () => {
  const d = TANK, decor = layoutDecor();
  let low = 0, high = 0;
  for (let i = 0; i <= 120; i++) {
    for (let j = 0; j <= 60; j++) {
      const x = (i / 120 - 0.5) * d.width, z = (j / 60 - 0.5) * d.depth;
      const lift = bedHeight(x, z, d, decor) - groundHeight(x, z, d);
      low = Math.min(low, lift);
      high = Math.max(high, lift);
    }
  }
  expect(low).toBeGreaterThan(-0.006);
  expect(high).toBeLessThan(0.012);
  // It is not flat either.
  expect(high - low).toBeGreaterThan(0.008);
});

/** Every stone lies inside the glass and in the gravel: its middle no higher than it can reach down from. */
function expectBedded(stones: Stone[], shapes: number) {
  const d = TANK, decor = layoutDecor();
  let outside = 0, floating = 0, buried = 0;
  for (const stone of stones) {
    if (Math.abs(stone.x) + stone.width / 2 > d.width / 2 + 1e-9 || Math.abs(stone.z) + stone.width / 2 > d.depth / 2 + 1e-9) outside++;
    const over = stone.y - bedHeight(stone.x, stone.z, d, decor);
    // Half of its height, `flatness` of its width, reaches below its middle.
    if (over > (stone.width * stone.flatness) / 2 - 0.0002) floating++;
    if (over < -0.3 * stone.width) buried++;
    expect(stone.shape).toBeLessThan(shapes);
    // The fish keep 3.2 cm above the gravel; no stone comes near that.
    expect(stone.width).toBeLessThanOrEqual(0.016);
  }
  expect({ outside, floating, buried }).toEqual({ outside: 0, floating: 0, buried: 0 });
}

test('no pebble or loose stone hovers or leaves the glass', () => {
  const d = TANK, decor = layoutDecor();
  expectBedded(scatterPebbles(d, decor), PEBBLE_SHAPES);
  expectBedded(scatterStones(d, decor), STONE_SHAPES);
});

test('the pebbles lie thickest toward the front', () => {
  const d = TANK;
  const pebbles = scatterPebbles(d, layoutDecor());
  const front = pebbles.filter((s) => s.z > 0).length;
  expect(front).toBeGreaterThan(1.8 * (pebbles.length - front));
});

test('the larger stones keep to the back, sides and feet, not the front middle', () => {
  const d = TANK;
  const stones = scatterStones(d, layoutDecor());
  expect(stones.filter((s) => s.z > 0.1 * d.depth && Math.abs(s.x) < 0.27 * d.width)).toHaveLength(0);
  expect(stones.filter((s) => s.z < 0).length).toBeGreaterThan(stones.filter((s) => s.z > 0).length);
});

test('some loose stones gather at the feet of the plants', () => {
  const placements = layoutDecor();
  const plants = placements.filter((p) => p.id === 'plant');
  const atFeet = scatterStones(TANK, placements).filter((s) =>
    plants.some((p) => Math.hypot(s.x - p.x, s.z - p.z) < p.radius),
  );
  expect(atFeet.length).toBeGreaterThanOrEqual(plants.length);
});

test('the stones are the same every time, and fewer at a lower quality', () => {
  const d = TANK, decor = layoutDecor();
  const pebbles = scatterPebbles(d, decor);
  expect(scatterPebbles(d, decor)).toEqual(pebbles);
  expect(scatterStones(d, decor)).toEqual(scatterStones(d, decor));
  expect(scatterPebbles(d, decor, 0.35).length).toBeLessThan(0.4 * pebbles.length);
  // Triangles as drawn once: 20 to a pebble and 80 to a stone, with the bed's own.
  expect(pebbles.length * 20 + scatterStones(d, decor).length * 80).toBeLessThanOrEqual(100_000);
});
