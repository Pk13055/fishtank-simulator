import { expect, test } from 'vitest';
import { createFishSim, type FishSpec } from '../src/sim/fishMotion';
import { groundHeight, layoutDecor } from '../src/sim/layout';
import { createRng } from '../src/sim/rng';
import type { TankSize } from '../src/sim/settings';
import { tankDims } from '../src/sim/tank';

const DT = 1 / 60;
const specs: FishSpec[] = [
  { length: 0.12, cruise: 0.05, maxTurn: 1.2, depthBand: [0.35, 0.75] },
  { length: 0.07, cruise: 0.06, maxTurn: 1.8, depthBand: [0.2, 0.55] },
];
const make = (size: TankSize, seed = 1) => createFishSim(specs, tankDims(size), layoutDecor(size), createRng(seed));

test.each([60, 95, 130] as const)('ten minutes in the %i cm tank without touching anything', (size) => {
  const d = tankDims(size), decor = layoutDecor(size), sim = make(size);
  for (let i = 0; i < 36000; i++) {
    sim.step(DT);
    sim.fish.forEach((f, k) => {
      const r = specs[k].length / 2;
      expect(Math.abs(f.x)).toBeLessThan(d.width / 2 - r * 0.9);
      expect(Math.abs(f.z)).toBeLessThan(d.depth / 2 - r * 0.9);
      expect(f.y).toBeGreaterThan(groundHeight(f.x, f.z, d) + 0.02);
      expect(f.y).toBeLessThan(d.height - 0.03);
      for (const o of decor) if (o.id !== 'plant' && f.y < o.height) expect(Math.hypot(f.x - o.x, f.z - o.z)).toBeGreaterThan(o.radius);
    });
    const [a, b] = sim.fish; expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThan(0.06);
  }
});
test('no snapping', () => {
  const sim = make(130);
  for (let i = 0; i < 36000; i++) { sim.step(DT); sim.fish.forEach((f, k) => {
    const p = sim.previous[k], dy = Math.atan2(Math.sin(f.yaw - p.yaw), Math.cos(f.yaw - p.yaw));
    expect(Math.abs(dy)).toBeLessThanOrEqual(specs[k].maxTurn * DT + 1e-6);
    expect(Math.abs(f.speed - p.speed)).toBeLessThan(0.004);
  }); }
});
test('same seed, same path', () => {
  const a = make(130, 5), b = make(130, 5); for (let i = 0; i < 3000; i++) { a.step(DT); b.step(DT); }
  expect(a.fish).toEqual(b.fish);
});
test('fish actually explore', () => {
  const sim = make(130); let lo = 9, hi = -9;
  for (let i = 0; i < 18000; i++) { sim.step(DT); lo = Math.min(lo, sim.fish[0].x); hi = Math.max(hi, sim.fish[0].x); }
  expect(hi - lo).toBeGreaterThan(0.6);
});

// The single seed above could pass by luck, above all in the small tank. The smallest margin by which each
// limit holds is collected over several seeds and asserted once, which is much quicker than asserting every step.
test.each([60, 95, 130] as const)('other seeds also keep clear in the %i cm tank and never get stuck', (size) => {
  const d = tankDims(size), decor = layoutDecor(size);
  let wall = 9, gravel = 9, surface = 9, ornament = 9, apart = 9;
  // The least ground any fish covered in any one minute, as a fraction of the tank.
  let roam = 9;
  for (const seed of [2, 3, 4, 27, 43]) {
    const sim = make(size, seed);
    const fresh = () => specs.map(() => ({ left: 9, right: -9, back: 9, front: -9 }));
    let spans = fresh();
    for (let i = 1; i <= 36000; i++) {
      sim.step(DT);
      for (let k = 0; k < specs.length; k++) {
        const f = sim.fish[k], r = specs[k].length / 2, span = spans[k];
        wall = Math.min(wall, d.width / 2 - r * 0.9 - Math.abs(f.x), d.depth / 2 - r * 0.9 - Math.abs(f.z));
        gravel = Math.min(gravel, f.y - groundHeight(f.x, f.z, d) - 0.02);
        surface = Math.min(surface, d.height - 0.03 - f.y);
        for (const o of decor) if (o.id !== 'plant' && f.y < o.height) ornament = Math.min(ornament, Math.hypot(f.x - o.x, f.z - o.z) - o.radius);
        span.left = Math.min(span.left, f.x);
        span.right = Math.max(span.right, f.x);
        span.back = Math.min(span.back, f.z);
        span.front = Math.max(span.front, f.z);
      }
      const [a, b] = sim.fish;
      apart = Math.min(apart, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) - 0.06);
      if (i % 3600 === 0) {
        for (const s of spans) roam = Math.min(roam, Math.max((s.right - s.left) / d.width, (s.front - s.back) / d.depth));
        spans = fresh();
      }
    }
  }
  for (const margin of [wall, gravel, surface, ornament, apart]) expect(margin).toBeGreaterThan(0);
  expect(roam).toBeGreaterThan(0.2);
});

test('previous holds the state one step earlier', () => {
  const sim = make(95);
  for (let i = 0; i < 600; i++) {
    const before = sim.fish.map((f) => ({ ...f }));
    sim.step(DT);
    expect(sim.previous).toEqual(before);
  }
});

test('a fish moves where its yaw and pitch point, turned like a three.js rotation about +y', () => {
  const sim = make(130);
  for (let i = 0; i < 3000; i++) {
    sim.step(DT);
    sim.fish.forEach((f, k) => {
      const p = sim.previous[k], along = f.speed * DT;
      // +x rotated by `yaw` about +y is (cos yaw, 0, -sin yaw).
      expect(f.x - p.x).toBeCloseTo(Math.cos(f.yaw) * Math.cos(f.pitch) * along, 9);
      expect(f.y - p.y).toBeCloseTo(Math.sin(f.pitch) * along, 9);
      expect(f.z - p.z).toBeCloseTo(-Math.sin(f.yaw) * Math.cos(f.pitch) * along, 9);
      // Neither angle nor phase wraps, so rendering can interpolate them linearly.
      expect(Math.abs(f.yaw - p.yaw)).toBeLessThan(0.1);
      expect(f.swimPhase).toBeGreaterThan(p.swimPhase);
      expect(Math.abs(f.bend)).toBeLessThanOrEqual(1);
    });
  }
});
