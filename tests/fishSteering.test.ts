// The limits of open water that slope with depth (the picture's sides and top) are foreseen where they really are.
import { expect, test } from 'vitest';
import { SPECIES } from '../src/fish/species';
import { createFishSim, type FishState } from '../src/sim/fishMotion';
import { createWater } from '../src/sim/fishSteering';
import {
  fishObstacles, layoutDecor, layoutReef, layoutRocks, pointsOfInterest, reefObstacles,
} from '../src/sim/layout';
import { createRng } from '../src/sim/rng';
import { cameraFrame, TANK } from '../src/sim/tank';

const d = TANK;
const spec = SPECIES.angelfish.spec;

const fishAt = (x: number, y: number, z: number): FishState => ({
  x, y, z, yaw: 0, pitch: 0, speed: 0, swimPhase: 0, bend: 0, beat: 1, finPhase: 0, stroke: 1, brake: 0, scale: 1,
});

/** How far along the heading the point first leaves the fish's side, depth or height limits, by walking it. */
function walked(water: ReturnType<typeof createWater>, f: FishState, yaw: number, pitch: number): number {
  const hx = Math.cos(yaw) * Math.cos(pitch), hy = Math.sin(pitch), hz = -Math.sin(yaw) * Math.cos(pitch);
  for (let t = 0; ; t += 0.0002) {
    const x = f.x + hx * t, y = f.y + hy * t, z = f.z + hz * t;
    if (
      Math.abs(x) > water.halfWidthAt(0, z) ||
      Math.abs(z) > water.halfDepth[0]! ||
      y > water.ceilingAt(0, z) ||
      y < water.floorAt(0, f.x, f.z)
    ) return t;
  }
}

test('a heading toward a side or a top that closes in with depth is free just as far as it really is', () => {
  const rng = createRng(1);
  const between = (low: number, high: number) => low + (high - low) * rng();
  let sloped = 0;
  for (let n = 0; n < 4000; n++) {
    const f = fishAt(between(-0.5, 0.5), between(0.3, 0.55), between(-0.25, 0.25));
    const water = createWater([spec], [1], d, [], [f]);
    if (Math.abs(f.x) > water.halfWidthAt(0, f.z) || f.y > water.ceilingAt(0, f.z)) continue;
    const yaw = between(-Math.PI, Math.PI), pitch = between(-0.4, 0.4);
    const free = water.freeDistance(0, yaw, pitch, 0, true);
    expect(free).toBeCloseTo(walked(water, f, yaw, pitch), 2);
    // Cases where the limit at the fish's own depth would have given another answer.
    const endZ = f.z - Math.sin(yaw) * Math.cos(pitch) * free;
    if (Math.abs(water.halfWidthAt(0, endZ) - water.halfWidthAt(0, f.z)) > 0.02) sloped++;
  }
  expect(sloped).toBeGreaterThan(100);
});

test('the sides and the top do close in toward the viewer', () => {
  const water = createWater([spec], [1], d, [], [fishAt(0, 0.4, 0)]);
  expect(water.halfWidthAt(0, 0.28)).toBeLessThan(water.halfWidthAt(0, -0.28));
  expect(water.ceilingAt(0, 0.28)).toBeLessThan(water.ceilingAt(0, -0.28));
});

test('a fish with no room to brake stops at the glass and at decor instead of going into them', () => {
  const little = SPECIES.cardinalfish.spec;
  const coral = { id: 'coral' as const, x: 0, z: 0, rotY: 0, height: 0.3, radius: 0.05 };
  for (const [from, clear] of [
    // Flat out at the right-hand glass, and at a coral, from a hand's breadth inside what braking needs.
    [{ x: d.width / 2 - 0.035, y: 0.25, z: -0.1 }, (f: FishState) => d.width / 2 - f.x - little.length / 2],
    [{ x: -coral.radius - 0.035, y: 0.2, z: 0 }, (f: FishState) => Math.hypot(f.x, f.z) - coral.radius - little.length / 2],
  ] as const) {
    const sim = createFishSim([little], d, [coral], createRng(1));
    const f = sim.fish[0]!;
    Object.assign(f, from, { yaw: 0, pitch: 0, speed: 0.19 });
    for (let i = 0; i < 120; i++) {
      sim.step(1 / 60);
      expect(clear(f)).toBeGreaterThan(0);
    }
  }
});

test('a fish that runs into the glass or a coral at a slant slides along it', () => {
  const coral = { id: 'coral' as const, x: 0, z: 0, rotY: 0, height: 0.3, radius: 0.05 };
  const f = fishAt(0, 0.25, 0);
  const water = createWater([spec], [1], d, [coral], [f]);
  // Into the back glass, going along it too.
  const back = -d.depth / 2 + spec.length / 2 + 0.002;
  Object.assign(f, { x: 0.303, z: back - 0.02 });
  water.slide(0, f, 0.3, 0.25, back);
  expect(f.x).toBeCloseTo(0.303, 9);
  expect(f.z).toBeCloseTo(back, 2);
  expect(water.past(0, f.x, f.y, f.z)).toBeLessThanOrEqual(1e-9);
  // Into the coral, going round it too.
  const out = coral.radius + spec.length / 2 + 0.0015;
  Object.assign(f, { x: out - 0.003, z: 0.003 });
  water.slide(0, f, out, 0.25, 0);
  expect(Math.hypot(f.x, f.z)).toBeCloseTo(out, 2);
  expect(f.z).toBeGreaterThan(0.002);
});

test('a forager shut in a pocket between corals rises out of it', () => {
  const tank = [...fishObstacles(layoutDecor()), ...reefObstacles(layoutReef(), layoutRocks(), d)];
  const sim = createFishSim([SPECIES.wrasse.spec], d, tank, createRng(1), pointsOfInterest());
  const f = sim.fish[0]!;
  // Found in a sweep: on every level or climbing heading less than a centimetre is free here.
  Object.assign(f, { x: 0.505, y: 0.1, z: -0.054, yaw: -2.5, pitch: 0, speed: 0 });
  const from = { x: f.x, z: f.z };
  let out = 0;
  for (let i = 0; i < 900; i++) {
    sim.step(1 / 60);
    out = Math.max(out, Math.hypot(f.x - from.x, f.z - from.z));
  }
  expect(out).toBeGreaterThan(0.08);
});

test('a forager tilted to peck does not swing its nose into a coral as it turns', () => {
  // Low corals close together, and things to peck at beside them.
  const corals = [-0.07, 0, 0.07].map((x, i) => ({
    id: 'coral' as const, x, z: 0.1 + 0.03 * (i % 2), rotY: 0, height: 0.068, radius: 0.025,
  }));
  const things = corals.flatMap((o) => [
    { kind: 'coral' as const, x: o.x, y: 0.05, z: o.z },
    { kind: 'coral' as const, x: o.x + 0.03, y: 0.04, z: o.z + 0.05 },
  ]);
  const half = SPECIES.wrasse.spec.length / 2;
  let nearest = 9;
  for (let seed = 1; seed <= 6; seed++) {
    const sim = createFishSim([SPECIES.wrasse.spec], d, corals, createRng(seed), things);
    const f = sim.fish[0]!;
    for (let i = 0; i < 7200; i++) {
      sim.step(1 / 60);
      for (const end of [-half, half]) {
        const x = f.x + Math.cos(f.yaw) * Math.cos(f.pitch) * end, y = f.y + Math.sin(f.pitch) * end;
        const z = f.z - Math.sin(f.yaw) * Math.cos(f.pitch) * end;
        for (const o of corals) if (y < o.height) nearest = Math.min(nearest, Math.hypot(x - o.x, z - o.z) - o.radius);
      }
    }
  }
  expect(nearest).toBeGreaterThan(0);
});

test('a fish that was rising out of a pocket stops rising once it only wants to look', () => {
  // A ring of tall corals with the puffer in the middle: less than a millimetre is free on every heading.
  const ring = Array.from({ length: 8 }, (_, i) => ({
    id: 'coral' as const, x: 0.1 * Math.cos((i * Math.PI) / 4), z: 0.06 + 0.1 * Math.sin((i * Math.PI) / 4),
    rotY: 0, height: 0.45, radius: 0.068,
  }));
  const spec = SPECIES.puffer.spec;
  const sim = createFishSim([spec], d, ring, createRng(1));
  const f = sim.fish[0]!;
  Object.assign(f, { x: 0, y: 0.15, z: 0.06, speed: 0 });
  for (let i = 0; i < 180; i++) sim.step(1 / 60);
  expect(f.y).toBeGreaterThan(0.16);
  // A cursor whose resting place for it is just where it is: it stops steering, and looks.
  const camera = cameraFrame(d);
  const out = 1 - f.z / camera.z;
  const x = (f.x + spec.cursor!.keep * 1.15) / out;
  const y = camera.y + (f.y + 0.03 + spec.cursor!.keep * 0.45 - camera.y) / out;
  const sight = { origin: { x: 0, y: camera.y, z: camera.z }, direction: { x, y: y - camera.y, z: -camera.z } };
  const from = f.y;
  for (let i = 0; i < 480; i++) sim.step(1 / 60, sight);
  expect(f.y - from).toBeLessThan(0.07);
});

test('a forager nose down where levelling would put its tail in the floor still gets away', () => {
  const tank = [...fishObstacles(layoutDecor()), ...reefObstacles(layoutReef(), layoutRocks(), d)];
  const sim = createFishSim([SPECIES.wrasse.spec], d, tank, createRng(1), pointsOfInterest());
  const f = sim.fish[0]!;
  // Found in the corner test: it hung here for good.
  Object.assign(f, { x: -0.3245, y: 0.0937, z: 0.145, yaw: -11.894, pitch: -0.898, speed: 0 });
  const from = { x: f.x, z: f.z };
  let out = 0;
  for (let i = 0; i < 1800; i++) {
    sim.step(1 / 60);
    out = Math.max(out, Math.hypot(f.x - from.x, f.z - from.z));
  }
  expect(out).toBeGreaterThan(0.08);
});
