import { expect, test } from 'vitest';
import { columnReach, SMALL_WOBBLE, SWAY_SHARE } from '../src/sim/bubbleSchedule';
import { isInStone } from '../src/sim/footprint';
import { bubbleSources, fishObstacles, groundHeight, layoutDecor, propBase, type PlantSpecies } from '../src/sim/layout';
import type { TankSize } from '../src/sim/settings';
import { cameraFrame, tankDims } from '../src/sim/tank';

test.each([60, 95, 130] as const)('decor stays inside the %i cm tank; props never overlap', (size) => {
  const d = tankDims(size), items = layoutDecor(size);
  for (const a of items) {
    expect(Math.abs(a.x) + a.radius).toBeLessThan(d.width / 2);
    expect(Math.abs(a.z) + a.radius).toBeLessThan(d.depth / 2);
    expect(a.height).toBeLessThan(d.height * 0.85);
    for (const b of items) {
      if (a === b) continue;
      const apart = Math.hypot(a.x - b.x, a.z - b.z);
      if (a.id !== 'plant' && b.id !== 'plant') expect(apart).toBeGreaterThan(a.radius + b.radius);
      // Clumps may mingle their outer leaves, not stand in one another.
      if (a.id === 'plant' && b.id === 'plant') expect(apart).toBeGreaterThan(0.7 * (a.radius + b.radius));
    }
  }
});

// A clump may reach into a prop's cylinder, which is far wider than its stone, but its stems stand on free floor.
test.each([60, 95, 130] as const)('the stems of every %i cm clump stand clear of the props’ stone', (size) => {
  const d = tankDims(size), items = layoutDecor(size);
  for (const p of items.filter((q) => q.id === 'plant')) {
    for (const prop of items.filter((q) => q.id !== 'plant')) {
      for (let i = 0; i < 25; i++) {
        const out = (p.radius * 0.45 * (i % 5)) / 4, angle = (Math.floor(i / 5) / 5) * Math.PI * 2;
        const x = p.x + Math.cos(angle) * out, z = p.z + Math.sin(angle) * out;
        expect(isInStone(prop, d, x, groundHeight(x, z, d) + 0.004, z), `${p.plant} at ${p.x}, ${p.z} in ${prop.id}`).toBe(false);
      }
    }
  }
});

test.each([60, 95, 130] as const)('the %i cm tank keeps floor free for a coral mound by the volcano and by the tiki', (size) => {
  const d = tankDims(size), scale = d.depth / tankDims(130).depth;
  // Middles in metres in the 130 cm tank: at the volcano's right-front foot, and between the staircase and the tiki.
  for (const [x, z] of [[-0.11, 0.12], [0.28, 0.07]] as const) {
    const at = { x: (x / 0.65) * (d.width / 2), z: (z / 0.35) * (d.depth / 2) };
    for (const p of layoutDecor(size)) {
      const room = 0.12 * scale + p.radius * (p.id === 'plant' ? 0.5 : p.id === 'volcano' ? 0.7 : 1);
      expect(Math.hypot(p.x - at.x, p.z - at.z), `${p.id} at ${p.x}, ${p.z}`).toBeGreaterThan(room);
    }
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

test('the volcano bubbles at every size, hard; from 95 cm one air stone bubbles quietly beside it', () => {
  for (const [size, stones] of [[60, 0], [95, 1], [130, 1]] as const) {
    const d = tankDims(size), sources = bubbleSources(size), items = layoutDecor(size);
    expect(sources.map((s) => s.rhythm)).toEqual(stones ? ['vent', 'lazy', 'blip'] : ['vent', 'blip']);
    expect(sources[0]!.rate).toBeGreaterThan(100);
    for (const s of sources.slice(1, -1)) {
      expect(s.rate).toBeLessThan(sources[0]!.rate / 5);
      expect(s.z).toBeLessThan(0);
      // How far a bubble's middle gets from its source along x or z: the column, its meander and the wobble.
      const reach = s.spread * (1 + SWAY_SHARE) + SMALL_WOBBLE;
      expect(Math.abs(s.x) + reach).toBeLessThan(d.width / 2);
      expect(Math.abs(s.z) + reach).toBeLessThan(d.depth / 2);
      for (const p of items.filter((q) => q.id !== 'plant')) expect(Math.hypot(s.x - p.x, s.z - p.z)).toBeGreaterThan(p.radius + 0.01);
    }
  }
});

test.each([60, 95, 130] as const)('the %i cm volcano’s bubbles start below its rim and rise clear of its rock', (size) => {
  const d = tankDims(size), volcano = layoutDecor(size).find((p) => p.id === 'volcano')!;
  const vent = bubbleSources(size)[0]!;
  expect(vent.y - propBase(volcano, d)).toBeLessThan(volcano.height * 0.8);
  for (let y = vent.y; y < d.height; y += 0.004) {
    const reach = columnReach(vent, (y - vent.y) / (d.height - vent.y));
    for (let i = 0; i < 17; i++) {
      const out = i === 16 ? 0 : reach, angle = (i / 16) * Math.PI * 2;
      expect(isInStone(volcano, d, vent.x + Math.cos(angle) * out, y, vent.z + Math.sin(angle) * out)).toBe(false);
    }
  }
});

test.each([60, 95, 130] as const)('the chest of the %i cm tank is the last bubble source, far slower than the others', (size) => {
  const chest = layoutDecor(size).find((p) => p.id === 'chest')!;
  const sources = bubbleSources(size);
  const last = sources.at(-1)!;
  expect([last.x, last.z]).toEqual([chest.x, chest.z]);
  expect(last.rate).toBeLessThan(Math.min(...sources.slice(0, -1).map((s) => s.rate)) / 5);
});

test('plant clumps: 8 to 14 in the small tank, at least 20 in the big one, all three species in each', () => {
  const plants = (size: TankSize) => layoutDecor(size).filter((p) => p.id === 'plant');
  expect(plants(60).length).toBeGreaterThanOrEqual(8);
  expect(plants(60).length).toBeLessThanOrEqual(14);
  expect(plants(130).length).toBeGreaterThanOrEqual(20);
  for (const size of [60, 95, 130] as const) {
    expect(new Set(plants(size).map((p) => p.plant))).toEqual(new Set<PlantSpecies>(['eelgrass', 'feather', 'red']));
  }
});

test.each([60, 95, 130] as const)('plants in the %i cm tank leave the window, bubble columns and front gravel clear', (size) => {
  const d = tankDims(size), camera = cameraFrame(d);
  // The volcano's column starts above every clump near it; the air stone's starts among them.
  const columns = bubbleSources(size).filter((s) => s.rhythm === 'lazy');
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
