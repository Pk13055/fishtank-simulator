import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { RUBBLE_PER_PIECE } from '../src/decor/reef';
import { SMALL_WOBBLE, SWAY_SHARE } from '../src/sim/bubbleSchedule';
import {
  bubbleSources,
  fishObstacles,
  groundHeight,
  layoutDecor,
  layoutReef,
  reefObstacles,
  type PlantSpecies,
} from '../src/sim/layout';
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

/** How far apart two cylinders' axes are on the gravel. */
const apart = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

test.each([
  [60, 6],
  [95, 12],
  [130, 18],
] as const)('the reef of the %i cm tank has at least %i pieces, none taller than a third of the water', (size, least) => {
  const d = tankDims(size), reef = layoutReef(size);
  expect(reef.length).toBeGreaterThanOrEqual(least);
  for (const p of reef) {
    expect(p.height).toBeLessThanOrEqual(d.height / 3);
    expect(p.tint).toBeGreaterThanOrEqual(0);
    expect(p.tint).toBeLessThan(1);
    expect(Math.abs(p.tilt)).toBeLessThan(0.35);
  }
});

test.each([60, 95, 130] as const)('reef pieces in the %i cm tank keep clear of glass, decor, air and each other', (size) => {
  const d = tankDims(size), reef = layoutReef(size), decor = layoutDecor(size);
  // The last bubble source is the chest, which is decor itself.
  const stones = bubbleSources(size).slice(0, -1);
  for (const p of reef) {
    expect(Math.abs(p.x) + p.radius).toBeLessThan(d.width / 2);
    expect(Math.abs(p.z) + p.radius).toBeLessThan(d.depth / 2);
    for (const q of decor) expect(apart(p, q)).toBeGreaterThan(p.radius + q.radius);
    // The ruin that takes the hut's place is a little wider than the hut.
    for (const q of decor) if (q.id === 'hut') expect(apart(p, q)).toBeGreaterThan(p.radius + ruinRadius(size));
    for (const s of stones) expect(apart(p, s)).toBeGreaterThan(p.radius + 0.02 * (d.depth / tankDims(130).depth));
    // Pieces of one cluster may touch.
    for (const q of reef) if (p !== q) expect(apart(p, q)).toBeGreaterThan(0.8 * (p.radius + q.radius));
  }
});

/** Radius to leave the ruined staircase. */
const ruinRadius = (size: TankSize) => 0.15 * (tankDims(size).depth / tankDims(130).depth);

test.each([95, 130] as const)('only low corals stand before the steps of the ruin in the %i cm tank', (size) => {
  const ruin = layoutDecor(size).find((p) => p.id === 'hut')!;
  for (const p of layoutReef(size)) {
    if (p.z > ruin.z && Math.abs(p.x - ruin.x) < 0.8 * ruinRadius(size)) expect(p.height).toBeLessThan(0.45 * ruinRadius(size));
  }
});

test.each([60, 95, 130] as const)('the reef of the %i cm tank gathers about the big decor', (size) => {
  const reef = layoutReef(size);
  const big = layoutDecor(size).filter((p) => p.id !== 'plant');
  const within = 0.15 * (tankDims(size).depth / tankDims(130).depth);
  const near = reef.filter((p) => big.some((q) => apart(p, q) - p.radius - q.radius <= within));
  expect(near.length).toBeGreaterThanOrEqual(0.6 * reef.length);
});

test.each([60, 95, 130] as const)('the front middle and the back corners of the %i cm tank stay open', (size) => {
  const d = tankDims(size);
  for (const p of layoutReef(size)) {
    const frontMiddle = Math.abs(p.x) - p.radius < d.width / 6 && p.z + p.radius > d.depth / 6;
    expect(frontMiddle).toBe(false);
    const backCorner = Math.abs(p.x) > 0.3 * d.width && p.z < -0.25 * d.depth;
    expect(backCorner).toBe(false);
  }
});

test.each([60, 95, 130] as const)('fish take the reef of the %i cm tank as standing on the gravel', (size) => {
  const d = tankDims(size), reef = layoutReef(size);
  const obstacles = reefObstacles(reef, d);
  expect(obstacles).toHaveLength(reef.length);
  obstacles.forEach((o, i) => {
    const p = reef[i]!;
    expect([o.x, o.z, o.radius]).toEqual([p.x, p.z, p.radius]);
    expect(o.height).toBeCloseTo(groundHeight(p.x, p.z, d) + p.height, 9);
  });
});

/** Triangles of each mesh in the packed reef, from the file's own JSON. */
function reefTriangles(): Map<string, number> {
  const file = readFileSync('public/assets/reef.glb');
  const gltf = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString()) as {
    nodes: { name: string; mesh?: number }[];
    meshes: { primitives: { indices: number }[] }[];
    accessors: { count: number }[];
  };
  return new Map(
    gltf.nodes
      .filter((node) => node.mesh !== undefined)
      .map((node) => [node.name, gltf.accessors[gltf.meshes[node.mesh!]!.primitives[0]!.indices]!.count / 3]),
  );
}

test.each([60, 95, 130] as const)('the reef of the %i cm tank is at most 70,000 triangles as drawn', (size) => {
  const triangles = reefTriangles();
  const of = (name: string) => triangles.get(name) ?? Number.NaN;
  const reef = layoutReef(size);
  // Every piece and the ruin with as much rubble as they can have.
  const rubble = (reef.length + 1) * RUBBLE_PER_PIECE * of('rubble');
  const drawn = reef.reduce((sum, p) => sum + of(p.model) + (p.model === 'clam' ? of('clam_mantle') : 0), rubble);
  expect(drawn).toBeLessThanOrEqual(70_000);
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

test.each([60, 95, 130] as const)('no reef piece of the %i cm tank stands below the bottom of the picture', (size) => {
  const d = tankDims(size), camera = cameraFrame(d);
  const bottom = Math.atan2(camera.targetY - camera.y, camera.z) - ((camera.fovDeg / 2) * Math.PI) / 180;
  for (const p of layoutReef(size)) {
    // A quarter of the way up: at least three quarters of the piece is in the picture.
    const quarter = groundHeight(p.x, p.z, d) + p.height / 4;
    expect(Math.atan2(quarter - camera.y, camera.z - p.z)).toBeGreaterThan(bottom);
  }
});
