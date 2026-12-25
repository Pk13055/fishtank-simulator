import { expect, test, vi } from 'vitest';
import { SPECIES } from '../src/fish/species';
import { createFishSim, type FishSpec } from '../src/sim/fishMotion';
import { fishObstacles, groundHeight, layoutDecor, layoutReef, layoutRocks, reefObstacles } from '../src/sim/layout';
import { createRng } from '../src/sim/rng';
import type { TankSize } from '../src/sim/settings';
import { tankDims } from '../src/sim/tank';

// These simulate minutes to hours of swimming, which takes far longer than the default on a busy machine.
vi.setConfig({ testTimeout: 120_000 });

const DT = 1 / 60;
const specs: FishSpec[] = [SPECIES.angelfish.spec, SPECIES.coralfish.spec];
/** Everything the fish of one tank size steer round: the decor (of plants, the cores) and the reef. */
const furnishings = (size: TankSize) => [
  ...fishObstacles(layoutDecor(size)),
  ...reefObstacles(layoutReef(size), layoutRocks(size), tankDims(size)),
];
const make = (size: TankSize, seed = 1) => createFishSim(specs, tankDims(size), furnishings(size), createRng(seed));

test.each([60, 95, 130] as const)('ten minutes in the %i cm tank without touching anything', (size) => {
  const d = tankDims(size), decor = furnishings(size), sim = make(size);
  for (let i = 0; i < 36000; i++) {
    sim.step(DT);
    sim.fish.forEach((f, k) => {
      const r = specs[k].length / 2;
      expect(Math.abs(f.x)).toBeLessThan(d.width / 2 - r * 0.9);
      expect(Math.abs(f.z)).toBeLessThan(d.depth / 2 - r * 0.9);
      expect(f.y).toBeGreaterThan(groundHeight(f.x, f.z, d) + 0.02);
      expect(f.y).toBeLessThan(d.framedHeight - 0.03);
      for (const o of decor) if (f.y < o.height) expect(Math.hypot(f.x - o.x, f.z - o.z)).toBeGreaterThan(o.radius);
    });
    const [a, b] = sim.fish; expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThan((specs[0].length + specs[1].length) / 2);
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
test('in the 95 cm tank the coralfish visits both halves in ten minutes', () => {
  const d = tankDims(95), sim = make(95);
  let lo = 0, hi = 0;
  for (let i = 0; i < 36000; i++) { sim.step(DT); lo = Math.min(lo, sim.fish[1].x); hi = Math.max(hi, sim.fish[1].x); }
  expect(lo).toBeLessThan(-d.width / 4);
  expect(hi).toBeGreaterThan(d.width / 4);
});
test('fish actually explore', () => {
  const sim = make(130); let lo = 9, hi = -9;
  for (let i = 0; i < 18000; i++) { sim.step(DT); lo = Math.min(lo, sim.fish[0].x); hi = Math.max(hi, sim.fish[0].x); }
  expect(hi - lo).toBeGreaterThan(0.6);
});

const halfHeight = (spec: FishSpec) => (spec.height ?? spec.length * 0.6) / 2;

/**
 * Where the coralfish's long streamer can reach, in body lengths from the fish's centre: the model's tip is 0.70
 * behind and 0.53 above, and the swim and a turn sweep it at most 0.2 to either side.
 */
const PENNANT_TIP = { back: 0.7, up: 0.53, side: 0.2 };

// The single seed above could pass by luck, above all in the small tank. The smallest margin by which each
// limit holds is collected over several seeds and asserted once, which is much quicker than asserting every step.
// These limits are for the whole body: the centre, the nose and the tail, and half the height above and below; and
// for the tip of the coralfish's streamer, at both ends of its sideways sweep.
test.each([60, 95, 130] as const)('other seeds keep whole bodies clear in the %i cm tank and never get stuck', (size) => {
  // Fish may pass through a clump's soft outer leaves and tips (`fishObstacles`), never through its core.
  const d = tankDims(size), decor = furnishings(size);
  let wall = 9, gravel = 9, surface = 9, ornament = 9, apart = 9, stems = 9;
  // The least ground any fish covered in any one minute, as a fraction of the tank.
  let roam = 9;
  for (const seed of [2, 3, 4, 27, 43]) {
    const sim = make(size, seed);
    const fresh = () => specs.map(() => ({ left: 9, right: -9, back: 9, front: -9 }));
    let spans = fresh();
    for (let i = 1; i <= 36000; i++) {
      sim.step(DT);
      for (let k = 0; k < specs.length; k++) {
        const f = sim.fish[k], half = specs[k].length / 2, span = spans[k];
        for (let along = -half; along <= half; along += half) {
          const x = f.x + Math.cos(f.yaw) * Math.cos(f.pitch) * along;
          const y = f.y + Math.sin(f.pitch) * along;
          const z = f.z - Math.sin(f.yaw) * Math.cos(f.pitch) * along;
          const tall = along === 0 ? halfHeight(specs[k]) : 0;
          wall = Math.min(wall, d.width / 2 - Math.abs(x), d.depth / 2 - Math.abs(z));
          gravel = Math.min(gravel, y - tall - groundHeight(x, z, d));
          surface = Math.min(surface, d.framedHeight - y - tall);
          for (const o of decor) if (o.id !== 'plant' && y - tall < o.height) ornament = Math.min(ornament, Math.hypot(x - o.x, z - o.z) - o.radius);
        }
        if (specs[k] === SPECIES.coralfish.spec) {
          const length = specs[k].length;
          const along = -PENNANT_TIP.back * length, up = PENNANT_TIP.up * length;
          const level = along * Math.cos(f.pitch) - up * Math.sin(f.pitch);
          for (const side of [-PENNANT_TIP.side * length, PENNANT_TIP.side * length]) {
            const x = f.x + Math.cos(f.yaw) * level + Math.sin(f.yaw) * side;
            const y = f.y + along * Math.sin(f.pitch) + up * Math.cos(f.pitch);
            const z = f.z - Math.sin(f.yaw) * level + Math.cos(f.yaw) * side;
            wall = Math.min(wall, d.width / 2 - Math.abs(x), d.depth / 2 - Math.abs(z));
            surface = Math.min(surface, d.framedHeight - y);
            for (const o of decor) if (o.id !== 'plant' && y < o.height) ornament = Math.min(ornament, Math.hypot(x - o.x, z - o.z) - o.radius);
          }
        }
        // A plant's core holds off the fish's middle; its nose and tail may brush in among the stems.
        for (const o of decor) if (o.id === 'plant' && f.y < o.height) stems = Math.min(stems, Math.hypot(f.x - o.x, f.z - o.z) - o.radius);
        span.left = Math.min(span.left, f.x);
        span.right = Math.max(span.right, f.x);
        span.back = Math.min(span.back, f.z);
        span.front = Math.max(span.front, f.z);
      }
      const [a, b] = sim.fish;
      apart = Math.min(apart, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) - (specs[0].length + specs[1].length) / 2);
      if (i % 3600 === 0) {
        for (const s of spans) roam = Math.min(roam, Math.max((s.right - s.left) / d.width, (s.front - s.back) / d.depth));
        spans = fresh();
      }
    }
  }
  expect({ wall, gravel, surface, ornament, apart, stems }).toSatisfy((m: object) => Object.values(m).every((v) => v > 0));
  expect(roam).toBeGreaterThan(0.2);
});

// Just above the rock but well inside the room a fish normally leaves over it, as if it had slipped in.
test.each([60, 95, 130] as const)('a fish just above the volcano in the %i cm tank never swims down into it', (size) => {
  const volcano = layoutDecor(size).find((o) => o.id === 'volcano')!;
  let inside = 0;
  for (let seed = 1; seed <= 8; seed++) {
    for (let k = 0; k < specs.length; k++) {
      const sim = make(size, seed), f = sim.fish[k];
      f.x = volcano.x;
      f.z = volcano.z;
      f.y = volcano.height + 0.006;
      f.speed = 0;
      f.pitch = 0;
      for (let i = 0; i < 1800; i++) {
        sim.step(DT);
        if (f.y < volcano.height && Math.hypot(f.x - volcano.x, f.z - volcano.z) <= volcano.radius) inside++;
      }
    }
  }
  expect(inside).toBe(0);
});

test.each([60, 95, 130] as const)('one fish or five find room in the %i cm tank', (size) => {
  const d = tankDims(size), decor = furnishings(size);
  // Five of the larger fish are the hardest to fit.
  for (const crowd of [[specs[0]], Array<FishSpec>(5).fill(specs[0])]) {
    for (let seed = 1; seed <= 5; seed++) {
      const sim = createFishSim(crowd, d, decor, createRng(seed));
      let outside = 0;
      for (let i = 0; i < 3600; i++) {
        sim.step(DT);
        for (const f of sim.fish) {
          const open = Math.abs(f.x) < d.width / 2 && Math.abs(f.z) < d.depth / 2 && f.y > groundHeight(f.x, f.z, d) && f.y < d.framedHeight;
          if (!open) outside++;
          for (const o of decor) if (f.y < o.height && Math.hypot(f.x - o.x, f.z - o.z) <= o.radius) outside++;
        }
      }
      expect(sim.fish).toHaveLength(crowd.length);
      expect(outside).toBe(0);
    }
  }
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

test('tall, short fish keep their height apart, not only their length', () => {
  const tall: FishSpec = { length: 0.07, height: 0.12, cruise: 0.05, maxTurn: 1.5, depthBand: [0.3, 0.7] };
  let apart = 9;
  for (let seed = 1; seed <= 5; seed++) {
    const sim = createFishSim([tall, tall], tankDims(95), furnishings(95), createRng(seed));
    for (let i = 0; i < 18000; i++) {
      sim.step(DT);
      const [a, b] = sim.fish;
      apart = Math.min(apart, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
    }
  }
  expect(apart).toBeGreaterThan(tall.height!);
});

test('decor with only a sliver of water past it is swum over, not around', () => {
  const d = tankDims(130);
  const fish: FishSpec = { length: 0.1, cruise: 0.05, maxTurn: 1.5, depthBand: [0.2, 0.5] };
  // A wide, tall ornament in mid tank, leaving 1 cm (a tenth of the fish's length) in front of it and behind.
  const radius = d.depth / 2 - fish.length * 0.55 - (fish.length * 0.5 + 0.004) - 0.01;
  const ornament = { id: 'volcano' as const, x: 0, z: 0, rotY: 0, height: 0.3, radius };
  for (let seed = 1; seed <= 3; seed++) {
    const sim = createFishSim([fish], d, [ornament], createRng(seed));
    let lowest = 9;
    for (let i = 0; i < 18000; i++) {
      sim.step(DT);
      lowest = Math.min(lowest, sim.fish[0].y);
    }
    // Everywhere in the tank, not only over the ornament.
    expect(lowest).toBeGreaterThan(ornament.height);
  }
});

test.each([60, 95, 130] as const)('in the %i cm tank the coralfish keeps lower and now and then comes by the angelfish', (size) => {
  const d = tankDims(size);
  let angelfishHeight = 0, coralfishHeight = 0, near = 0;
  const steps = 36000;
  const sim = make(size);
  for (let i = 0; i < steps; i++) {
    sim.step(DT);
    const [a, b] = sim.fish;
    angelfishHeight += a.y / d.framedHeight / steps;
    coralfishHeight += b.y / d.framedHeight / steps;
    // Within one and a half angelfish lengths.
    if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1.5 * specs[0].length) near += 1 / steps;
  }
  expect(coralfishHeight).toBeLessThan(angelfishHeight);
  expect(near).toBeGreaterThan(0.02);
  expect(near).toBeLessThan(0.5);
});
