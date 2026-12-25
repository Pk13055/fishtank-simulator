// The limits of open water that slope with depth (the picture's sides and top) are foreseen where they really are.
import { expect, test } from 'vitest';
import { SPECIES } from '../src/fish/species';
import { createFishSim, type FishState } from '../src/sim/fishMotion';
import { createWater } from '../src/sim/fishSteering';
import { createRng } from '../src/sim/rng';
import { tankDims } from '../src/sim/tank';

const d = tankDims(130);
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
