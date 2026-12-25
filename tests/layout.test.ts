import { expect, test } from 'vitest';
import { SMALL_WOBBLE, SWAY_SHARE } from '../src/sim/bubbleSchedule';
import { bubbleSources, fishObstacles, groundHeight, layoutDecor, type PlantSpecies } from '../src/sim/layout';
import type { TankSize } from '../src/sim/settings';
import { cameraFrame, tankDims } from '../src/sim/tank';

test.each([60, 95, 130] as const)('decor stays inside the %i cm tank and never overlaps', (size) => {
  const d = tankDims(size), items = layoutDecor(size);
  for (const a of items) {
    expect(Math.abs(a.x) + a.radius).toBeLessThan(d.width / 2);
    expect(Math.abs(a.z) + a.radius).toBeLessThan(d.depth / 2);
    expect(a.height).toBeLessThan(d.height * 0.85);
    for (const b of items) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(a.radius + b.radius);
  }
});

test('the ruin and extra plants arrive with bigger tanks', () => {
  const ids = (s: TankSize) => layoutDecor(s).map(i => i.id);
  expect(ids(60)).not.toContain('ruin'); expect(ids(130)).toContain('ruin');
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

test('air stones: one in the small tank, two in bigger ones, clear of decor and glass', () => {
  for (const [size, stones] of [[60, 1], [95, 2], [130, 2]] as const) {
    const d = tankDims(size), sources = bubbleSources(size);
    expect(sources.length).toBe(stones + 1);
    for (const s of sources.slice(0, stones)) {
      expect(s.z).toBeLessThan(0);
      // How far a bubble's middle gets from its source along x or z: the column, its meander and the wobble.
      const reach = s.spread * (1 + SWAY_SHARE) + SMALL_WOBBLE;
      expect(Math.abs(s.x) + reach).toBeLessThan(d.width / 2);
      expect(Math.abs(s.z) + reach).toBeLessThan(d.depth / 2);
      for (const p of layoutDecor(size)) expect(Math.hypot(s.x - p.x, s.z - p.z)).toBeGreaterThan(p.radius + 0.01);
    }
  }
});

test.each([60, 95, 130] as const)('the chest of the %i cm tank is the last bubble source, far slower than any stone', (size) => {
  const chest = layoutDecor(size).find((p) => p.id === 'chest')!;
  const sources = bubbleSources(size);
  const last = sources.at(-1)!;
  expect([last.x, last.z]).toEqual([chest.x, chest.z]);
  expect(last.rate).toBeLessThan(Math.min(...sources.slice(0, -1).map((s) => s.rate)) / 5);
});

test('plant clumps: 5 to 6 in the small tank, at least 14 in the big one, all three species in each', () => {
  const plants = (size: TankSize) => layoutDecor(size).filter((p) => p.id === 'plant');
  expect(plants(60).length).toBeGreaterThanOrEqual(5);
  expect(plants(60).length).toBeLessThanOrEqual(6);
  expect(plants(130).length).toBeGreaterThanOrEqual(14);
  for (const size of [60, 95, 130] as const) {
    expect(new Set(plants(size).map((p) => p.plant))).toEqual(new Set<PlantSpecies>(['eelgrass', 'feather', 'red']));
  }
});

test.each([60, 95, 130] as const)('plants in the %i cm tank leave the window, bubble columns and front gravel clear', (size) => {
  const d = tankDims(size), camera = cameraFrame(d);
  const columns = bubbleSources(size).slice(0, -1);
  for (const p of layoutDecor(size).filter((q) => q.id === 'plant')) {
    // Front gravel: only the far sides of the tank have plants in front of its middle.
    if (p.z + p.radius > 0.15 * d.depth) expect(Math.abs(p.x) - p.radius).toBeGreaterThan(0.32 * d.width);
    // The clump as the camera sees it on the back pane, where the window's middle lies (measured off the picture).
    const onPane = (camera.z + d.depth / 2) / (camera.z - p.z);
    const left = (p.x - p.radius) * onPane, right = (p.x + p.radius) * onPane;
    const top = camera.y + (p.height - camera.y) * onPane;
    if (right > -0.22 * d.width && left < -0.02 * d.width) expect(top).toBeLessThan(0.44 * d.height);
    for (const s of columns) {
      expect(Math.hypot(s.x - p.x, s.z - p.z)).toBeGreaterThan(p.radius + s.spread * (1 + SWAY_SHARE) + SMALL_WOBBLE);
    }
  }
});

// Fish brush past soft leaves, so only the dense core of a clump is solid to them.
test.each([60, 95, 130] as const)('fish are kept out of the core of each %i cm clump, not its whole spread', (size) => {
  const items = layoutDecor(size), solid = fishObstacles(items);
  expect(solid).toHaveLength(items.length);
  items.forEach((p, i) => {
    if (p.id !== 'plant') expect(solid[i]).toEqual(p);
    else {
      expect(solid[i]!.radius).toBeLessThan(p.radius);
      expect(solid[i]!.radius).toBeGreaterThan(0);
      expect(solid[i]!.height).toBeLessThan(p.height);
    }
  });
});
