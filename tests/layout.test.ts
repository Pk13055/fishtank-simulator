import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { RUBBLE_PER_PATCH, RUBBLE_PER_PIECE } from '../src/decor/reef';
import { columnReach, SMALL_WOBBLE, SWAY_SHARE } from '../src/sim/bubbleSchedule';
import { isInStone } from '../src/sim/footprint';
import {
  bubbleSources,
  fishObstacles,
  groundHeight,
  layoutDecor,
  layoutReef,
  layoutRocks,
  layoutRubble,
  propBase,
  type DecorId,
  REEF_SHAPES,
  reefObstacles,
  type PlantSpecies,
} from '../src/sim/layout';
import { cameraFrame, TANK } from '../src/sim/tank';

test('decor stays inside the tank; props never overlap', () => {
  const d = TANK, items = layoutDecor();
  for (const a of items) {
    expect(Math.abs(a.x) + a.radius).toBeLessThan(d.width / 2);
    expect(Math.abs(a.z) + a.radius).toBeLessThan(d.depth / 2);
    expect(a.height).toBeLessThan(d.framedHeight * 0.85);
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
test('the stems of every clump stand clear of the props’ stone', () => {
  const d = TANK, items = layoutDecor();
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

test('the tank keeps floor free for a coral mound by the volcano and by the tiki', () => {
  const d = TANK;
  // Middles in metres: at the volcano's right-front foot, and between the staircase and the tiki.
  for (const [x, z] of [[-0.11, 0.12], [0.28, 0.07]] as const) {
    const at = { x: (x / 0.65) * (d.width / 2), z: (z / 0.35) * (d.depth / 2) };
    for (const p of layoutDecor()) {
      const room = 0.12 + p.radius * (p.id === 'plant' ? 0.5 : p.id === 'volcano' ? 0.7 : 1);
      expect(Math.hypot(p.x - at.x, p.z - at.z), `${p.id} at ${p.x}, ${p.z}`).toBeGreaterThan(room);
    }
  }
});

test('the ruin stands in the tank', () => {
  expect(layoutDecor().map((i) => i.id)).toContain('ruin');
});

test('the gravel is a thin layer banked up toward the back', () => {
  const d = TANK;
  for (let i = 0; i <= 20; i++) {
    for (let j = 0; j <= 20; j++) {
      const y = groundHeight((i / 20 - 0.5) * d.width, (j / 20 - 0.5) * d.depth, d);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(d.framedHeight * 0.1);
    }
  }
  expect(groundHeight(0, -d.depth / 2, d)).toBeGreaterThan(groundHeight(0, d.depth / 2, d));
});

test('the volcano bubbles hard; one air stone bubbles quietly beside it', () => {
  const d = TANK, sources = bubbleSources(), items = layoutDecor();
  expect(sources.map((s) => s.rhythm)).toEqual(['vent', 'lazy', 'blip']);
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
});

test('the volcano’s bubbles start below its rim and rise clear of its rock', () => {
  const d = TANK, volcano = layoutDecor().find((p) => p.id === 'volcano')!;
  const vent = bubbleSources()[0]!;
  expect(vent.y - propBase(volcano, d)).toBeLessThan(volcano.height * 0.8);
  for (let y = vent.y; y < d.framedHeight; y += 0.004) {
    const reach = columnReach(vent, (y - vent.y) / (d.framedHeight - vent.y));
    for (let i = 0; i < 17; i++) {
      const out = i === 16 ? 0 : reach, angle = (i / 16) * Math.PI * 2;
      expect(isInStone(volcano, d, vent.x + Math.cos(angle) * out, y, vent.z + Math.sin(angle) * out)).toBe(false);
    }
  }
});

test('the chest is the last bubble source, far slower than the others', () => {
  const chest = layoutDecor().find((p) => p.id === 'chest')!;
  const sources = bubbleSources();
  const last = sources.at(-1)!;
  expect([last.x, last.z]).toEqual([chest.x, chest.z]);
  expect(last.rate).toBeLessThan(Math.min(...sources.slice(0, -1).map((s) => s.rate)) / 5);
});

/** How far apart two cylinders' axes are on the gravel. */
const apart = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

test('the reef has 20 pieces or more on 2 mounds, none taller than a third of the water', () => {
  const d = TANK, reef = layoutReef(), rocks = layoutRocks();
  expect(reef.length).toBeGreaterThanOrEqual(20);
  expect(new Set(rocks.map((r) => r.mound)).size).toBeGreaterThanOrEqual(2);
  for (const r of rocks) expect(r.height).toBeLessThanOrEqual(d.framedHeight / 3);
  for (const p of reef) {
    expect(p.lift + p.height).toBeLessThanOrEqual(d.framedHeight / 3);
    expect(p.tint).toBeGreaterThanOrEqual(0);
    expect(p.tint).toBeLessThan(1);
    expect(Math.abs(p.tilt)).toBeLessThan(0.35);
  }
  // Every mound carries corals up on its rock.
  for (const mound of new Set(rocks.map((r) => r.mound))) {
    expect(reef.filter((p) => p.mound === mound && p.lift > 0.02).length).toBeGreaterThanOrEqual(2);
  }
});

test('the reef keeps clear of glass, stone, stems and air', () => {
  const d = TANK, decor = layoutDecor();
  // The last bubble source is the chest, which is decor itself.
  const stones = bubbleSources().slice(0, -1);
  for (const p of [...layoutRocks(), ...layoutReef()]) {
    const name = `${p.model} at ${p.x}, ${p.z}`;
    expect(Math.abs(p.x) + p.radius, name).toBeLessThan(d.width / 2);
    expect(Math.abs(p.z) + p.radius, name).toBeLessThan(d.depth / 2);
    for (const q of decor) {
      if (q.id === 'volcano' || q.id === 'ruin') {
        // Their cylinders are far wider than their stone, and growth creeps right up to the stone.
        for (let i = 0; i <= 8; i++) {
          const out = i === 0 ? 0 : p.radius / 2, angle = (i / 8) * Math.PI * 2;
          const x = p.x + Math.cos(angle) * out, z = p.z + Math.sin(angle) * out;
          // At the gravel, and at its own foot where it grows up on a rock.
          for (const lift of [0, 'lift' in p ? p.lift : 0]) {
            expect(isInStone(q, d, x, groundHeight(x, z, d) + lift + 0.004, z), `${name} in ${q.id}`).toBe(false);
          }
        }
      } else if (q.id === 'plant') {
        // Coral and leaves mingle; only the stems' core needs floor of its own.
        expect(apart(p, q), `${name} on ${q.plant}`).toBeGreaterThan(0.6 * p.radius + 0.45 * q.radius);
      } else {
        expect(apart(p, q), `${name} on ${q.id}`).toBeGreaterThan(p.radius + q.radius);
      }
    }
    for (const s of stones) expect(apart(p, s), name).toBeGreaterThan(p.radius + 0.02);
  }
});

test('corals crowd only their own mound', () => {
  const reef = layoutReef(), all = [...layoutRocks(), ...reef];
  for (const a of all) {
    for (const b of all) {
      if (a !== b && (a.mound === null || a.mound !== b.mound)) {
        expect(apart(a, b)).toBeGreaterThan(0.8 * (a.radius + b.radius));
      }
    }
  }
  // In a mound they overlap as they grow, but no coral swallows another: they are apart or one above the other.
  for (const a of reef) {
    for (const b of reef) {
      if (a === b || a.mound === null || a.mound !== b.mound) continue;
      const beside = apart(a, b) / (a.radius + b.radius);
      const above = Math.abs(a.lift - b.lift) / Math.min(a.height, b.height);
      expect(beside + above).toBeGreaterThan(0.45);
    }
  }
});

/** The massive corals, round as domes, which would swallow a smaller coral set into them. */
const DOMES = ['brain', 'star'];

test('no dome of the reef swallows another coral', () => {
  const d = TANK, reef = layoutReef();
  for (const dome of reef.filter((p) => DOMES.includes(p.model))) {
    for (const p of reef) {
      if (p === dome) continue;
      const above = groundHeight(p.x, p.z, d) + p.lift >= groundHeight(dome.x, dome.z, d) + dome.lift + dome.height;
      expect(above || apart(p, dome) >= dome.radius, `${p.model} at ${p.x}, ${p.z} in the ${dome.model} at ${dome.x}, ${dome.z}`).toBe(true);
    }
  }
});

/** What the reef must not hide, as points of the props' near sides: offsets from the prop, in shares of its size. */
const SEEN: Partial<Record<DecorId, { across: number[]; up: number[]; near: number }>> = {
  // The steps and the arch over them.
  ruin: { across: [-0.45, 0, 0.45], up: [0.3, 0.55, 0.9], near: 0.6 },
  // The face.
  tiki: { across: [-0.35, 0, 0.35], up: [0.55, 0.7, 0.9], near: 0.3 },
  // The open mouth and the front.
  chest: { across: [-0.6, 0, 0.6], up: [0.4, 0.8], near: 0.5 },
};

test('nothing of the reef hides the steps, the arch, the tiki’s face or the chest', () => {
  const d = TANK, camera = cameraFrame(d);
  const all = [...layoutRocks(), ...layoutReef()];
  for (const prop of layoutDecor()) {
    const seen = SEEN[prop.id];
    if (!seen) continue;
    for (const across of seen.across) {
      for (const up of seen.up) {
        const point = {
          x: prop.x + across * prop.radius,
          y: propBase(prop, d) + up * prop.height,
          z: prop.z + seen.near * prop.radius,
        };
        // Along the line of sight from the camera to the point.
        for (let i = 1; i <= 400; i++) {
          const t = i / 400;
          const x = point.x * t, y = camera.y + (point.y - camera.y) * t, z = camera.z + (point.z - camera.z) * t;
          for (const p of all) {
            const top = groundHeight(p.x, p.z, d) + ('lift' in p ? p.lift : 0) + p.height;
            // A coral or rock fills less than its cylinder.
            const inside = y < top && Math.hypot(x - p.x, z - p.z) < 0.8 * p.radius;
            expect(inside, `${p.model} at ${p.x}, ${p.z} hides the ${prop.id} at ${across}, ${up}`).toBe(false);
          }
        }
      }
    }
  }
});

test('the reef gathers about the big decor', () => {
  const reef = layoutReef();
  const big = layoutDecor().filter((p) => p.id !== 'plant');
  const within = 0.15;
  const near = reef.filter((p) => big.some((q) => apart(p, q) - p.radius - q.radius <= within));
  expect(near.length).toBeGreaterThanOrEqual(0.6 * reef.length);
});

test('the front middle and the back corners stay open', () => {
  const d = TANK;
  for (const p of [...layoutRocks(), ...layoutReef()]) {
    // Open gravel before the chest and the steps.
    const frontMiddle = p.x + p.radius > -d.width / 16 && p.x - p.radius < d.width / 6 && p.z + p.radius > d.depth / 6;
    expect(frontMiddle, `${p.model} at ${p.x}, ${p.z}`).toBe(false);
    const backCorner = Math.abs(p.x) > 0.3 * d.width && p.z < -0.25 * d.depth;
    expect(backCorner).toBe(false);
  }
});

test('fish take the whole reef, rock and coral', () => {
  const d = TANK, reef = layoutReef(), rocks = layoutRocks();
  const obstacles = reefObstacles(reef, rocks, d);
  expect(obstacles).toHaveLength(rocks.length + reef.length);
  [...rocks, ...reef].forEach((p, i) => {
    const o = obstacles[i]!;
    expect([o.x, o.z, o.radius]).toEqual([p.x, p.z, p.radius]);
    const lift = 'lift' in p ? p.lift : 0;
    expect(o.height).toBeCloseTo(groundHeight(p.x, p.z, d) + lift + p.height, 9);
  });
});

type ReefJson = {
  nodes: { name: string; mesh?: number; scale?: number[]; translation?: number[] }[];
  meshes: { primitives: { indices: number; attributes: { POSITION: number } }[] }[];
  accessors: { count: number; componentType: 5120 | 5121 | 5122 | 5123 | 5126; normalized?: boolean; max: number[] }[];
};

/** The packed reef's own description of itself. */
function reefJson(): ReefJson {
  const file = readFileSync('public/assets/reef.glb');
  return JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString()) as ReefJson;
}

/** Triangles of each mesh in the packed reef. */
function reefTriangles(): Map<string, number> {
  const gltf = reefJson();
  return new Map(
    gltf.nodes
      .filter((node) => node.mesh !== undefined)
      .map((node) => [node.name, gltf.accessors[gltf.meshes[node.mesh!]!.primitives[0]!.indices]!.count / 3]),
  );
}

test('the reef is at most 70,000 triangles as drawn', () => {
  const triangles = reefTriangles();
  const of = (name: string) => triangles.get(name) ?? Number.NaN;
  const all = [...layoutRocks(), ...layoutReef()];
  // Every rock, piece, rubble patch and the ruin with as much rubble as they can have.
  const rubble = ((all.length + 1) * RUBBLE_PER_PIECE + layoutRubble().length * RUBBLE_PER_PATCH) * of('rubble');
  const drawn = all.reduce((sum, p) => sum + of(p.model) + (p.model === 'clam' ? of('clam_mantle') : 0), rubble);
  expect(drawn).toBeLessThanOrEqual(70_000);
});

test('the reef is laid out for the shapes its models have', () => {
  const gltf = reefJson();
  for (const [name, shape] of Object.entries(REEF_SHAPES)) {
    const node = gltf.nodes.find((n) => n.name === name)!;
    const top = gltf.accessors[gltf.meshes[node.mesh!]!.primitives[0]!.attributes.POSITION]!;
    // Packed positions are whole numbers that the node scales and moves into place; a model reaches 1 from its axis.
    const whole = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535, 5126: 1 };
    const unit = top.normalized ? whole[top.componentType] : 1;
    const height = (top.max[1]! / unit) * (node.scale?.[1] ?? 1) + (node.translation?.[1] ?? 0);
    expect(height / shape, name).toBeGreaterThan(0.95);
    expect(height / shape, name).toBeLessThan(1.05);
  }
});

test('the reef is wholly above the bottom of the picture', () => {
  const d = TANK, camera = cameraFrame(d);
  const bottom = Math.atan2(camera.targetY - camera.y, camera.z) - ((camera.fovDeg / 2) * Math.PI) / 180;
  for (const p of [...layoutRocks(), ...layoutReef()]) {
    // Its near edge, barely above its foot.
    const front = p.z + 0.9 * p.radius;
    const foot = groundHeight(p.x, front, d) + ('lift' in p ? p.lift : 0) + 0.1 * p.height;
    expect(Math.atan2(foot - camera.y, camera.z - front)).toBeGreaterThan(bottom);
  }
});

test('plant clumps: at least 20, of all three species', () => {
  const plants = layoutDecor().filter((p) => p.id === 'plant');
  expect(plants.length).toBeGreaterThanOrEqual(20);
  expect(new Set(plants.map((p) => p.plant))).toEqual(new Set<PlantSpecies>(['eelgrass', 'feather', 'red']));
});

test('plants leave the window, bubble columns and front gravel clear', () => {
  const d = TANK, camera = cameraFrame(d);
  // The volcano's column starts above every clump near it; the air stone's starts among them.
  const columns = bubbleSources().filter((s) => s.rhythm === 'lazy');
  for (const p of layoutDecor().filter((q) => q.id === 'plant')) {
    // Front gravel: only the far sides of the tank have plants in front of its middle.
    if (p.z + p.radius > 0.15 * d.depth) expect(Math.abs(p.x) - p.radius).toBeGreaterThan(0.32 * d.width);
    // The clump as the camera sees it on the back pane, where the window's middle lies (measured off the picture).
    const onPane = (camera.z + d.depth / 2) / (camera.z - p.z);
    const left = (p.x - p.radius) * onPane, right = (p.x + p.radius) * onPane;
    const top = camera.y + (p.height - camera.y) * onPane;
    if (right > -0.15 * d.width && left < 0.06 * d.width) expect(top).toBeLessThan(0.44 * d.framedHeight);
    for (const s of columns) {
      expect(Math.hypot(s.x - p.x, s.z - p.z)).toBeGreaterThan(p.radius + s.spread * (1 + SWAY_SHARE) + SMALL_WOBBLE);
    }
  }
});

// Fish brush past soft leaves, so only the dense core of a clump is solid to them.
test('fish are kept out of the core of each clump, not its whole spread', () => {
  const items = layoutDecor(), solid = fishObstacles(items);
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
