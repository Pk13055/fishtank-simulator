import { expect, test } from 'vitest';
import { groundHeight, layoutDecor } from '../src/sim/layout';
import type { TankSize } from '../src/sim/settings';
import { tankDims } from '../src/sim/tank';

test.each([60, 95, 130] as const)('decor stays inside the %i cm tank and never overlaps', (size) => {
  const d = tankDims(size), items = layoutDecor(size);
  for (const a of items) {
    expect(Math.abs(a.x) + a.radius).toBeLessThan(d.width / 2);
    expect(Math.abs(a.z) + a.radius).toBeLessThan(d.depth / 2);
    expect(a.height).toBeLessThan(d.height * 0.85);
    for (const b of items) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(a.radius + b.radius);
  }
});

test('the hut and extra plants arrive with bigger tanks', () => {
  const ids = (s: TankSize) => layoutDecor(s).map(i => i.id);
  expect(ids(60)).not.toContain('hut'); expect(ids(130)).toContain('hut');
  expect(ids(130).filter(i => i === 'plant').length).toBeGreaterThan(ids(60).filter(i => i === 'plant').length);
});

test.each([60, 95, 130] as const)('gravel in the %i cm tank is a thin layer banked up toward the back', (size) => {
  const d = tankDims(size);
  for (let i = 0; i <= 20; i++) {
    for (let j = 0; j <= 20; j++) {
      const y = groundHeight((i / 20 - 0.5) * d.width, (j / 20 - 0.5) * d.depth, d);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(d.height * 0.1);
    }
  }
  expect(groundHeight(0, -d.depth / 2, d)).toBeGreaterThan(groundHeight(0, d.depth / 2, d));
});
