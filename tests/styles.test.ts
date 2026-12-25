// Every species swims in its own way, and a shoal swims together: the whole cast of the 130 cm tank, ten minutes
// at several seeds. Set STYLES_REPORT=1 to print the signature table and the step's cost.
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { rosterOf, SPECIES, type SpeciesName } from '../src/fish/species';
import { createFishSim, type FishState } from '../src/sim/fishMotion';
import {
  fishObstacles,
  groundHeight,
  layoutDecor,
  layoutReef,
  layoutRocks,
  pointsOfInterest,
  reefObstacles,
} from '../src/sim/layout';
import { createRng } from '../src/sim/rng';
import { tankDims } from '../src/sim/tank';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 600_000 });

const DT = 1 / 60;
const d = tankDims(130);
const decor = [...fishObstacles(layoutDecor(130)), ...reefObstacles(layoutReef(130), layoutRocks(130), d)];
const interests = pointsOfInterest(130);
const { specs, schools } = rosterOf(SPECIES);
const names = specs.map((_, k) => schools.filter((s) => s.first <= k).at(-1)!.name);
const of = (name: SpeciesName) => names.flatMap((n, k) => (n === name ? [k] : []));
const make = (seed: number) => createFishSim(specs, d, decor, createRng(seed), interests);
const SEEDS = [1, 2, 3, 11, 29];
/** Below this, in m/s, a fish counts as still. */
const STILL = 0.008;

type Signature = {
  speed: number;
  top: number;
  still: number;
  backing: number;
  turn: number;
  spin: number;
  low: number;
  high: number;
  steepest: number;
  metresPerMinute: number;
};

const quantile = (sorted: ArrayLike<number>, q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
const distance = (a: FishState, b: FishState) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Margins and signatures gathered from one run of ten minutes. */
function run(seed: number) {
  const sim = make(seed);
  const steps = 36000;
  const margins = { wall: 9, gravel: 9, surface: 9, ornament: 9, apart: 9 };
  const speeds = specs.map(() => new Float32Array(steps));
  const heights = specs.map(() => new Float32Array(steps));
  const turns = specs.map(() => new Float32Array(steps));
  const sums = specs.map(() => ({ still: 0, backing: 0, spin: 0, path: 0, steepest: 0, snap: 0 }));
  const shoal = of('cardinalfish');
  const radius = new Float32Array(steps), alignment = new Float32Array(steps), nearest = new Float32Array(steps);
  const centres: { x: number; z: number }[] = [];
  const stragglerSeconds = shoal.map(() => 0);
  let longestStraggle = 0;

  for (let i = 0; i < steps; i++) {
    sim.step(DT);
    for (let k = 0; k < specs.length; k++) {
      const f = sim.fish[k]!, p = sim.previous[k]!, spec = specs[k]!;
      const length = spec.length * f.scale, tall = ((spec.height ?? spec.length * 0.6) * f.scale) / 2;
      for (let along = -length / 2; along <= length / 2; along += length / 2) {
        const x = f.x + Math.cos(f.yaw) * Math.cos(f.pitch) * along;
        const y = f.y + Math.sin(f.pitch) * along;
        const z = f.z - Math.sin(f.yaw) * Math.cos(f.pitch) * along;
        const h = along === 0 ? tall : 0;
        margins.wall = Math.min(margins.wall, d.width / 2 - Math.abs(x), d.depth / 2 - Math.abs(z));
        margins.gravel = Math.min(margins.gravel, y - h - groundHeight(x, z, d));
        margins.surface = Math.min(margins.surface, d.framedHeight - y - h);
        for (let o = 0; o < decor.length; o++) {
          const thing = decor[o]!;
          // A plant's core holds off the fish's middle; its nose and tail may brush in among the stems.
          if ((thing.id !== 'plant' || along === 0) && y - h < thing.height)
            margins.ornament = Math.min(margins.ornament, Math.hypot(x - thing.x, z - thing.z) - thing.radius);
        }
      }
      for (let j = 0; j < k; j++) {
        const other = specs[j]!.length * sim.fish[j]!.scale;
        margins.apart = Math.min(margins.apart, distance(f, sim.fish[j]!) - (length + other) / 2);
      }
      const speed = Math.abs(f.speed);
      const moved = distance(f, p);
      const yawRate = Math.abs(f.yaw - p.yaw) / DT;
      const s = sums[k]!;
      speeds[k]![i] = moved / DT;
      heights[k]![i] = f.y / d.framedHeight;
      turns[k]![i] = yawRate;
      s.path += moved;
      if (moved / DT < STILL) s.still++;
      if (f.speed < -0.005) s.backing++;
      if (speed < STILL && yawRate > 0.35) s.spin++;
      s.steepest = Math.max(s.steepest, Math.abs(f.pitch));
      s.snap = Math.max(
        s.snap,
        yawRate / spec.maxTurn,
        Math.abs(f.speed - p.speed) / 0.012,
        Math.abs(f.pitch - p.pitch) / DT / 3,
      );
    }
    let cx = 0, cy = 0, cz = 0, hx = 0, hz = 0;
    for (const k of shoal) {
      const f = sim.fish[k]!;
      cx += f.x / shoal.length;
      cy += f.y / shoal.length;
      cz += f.z / shoal.length;
      hx += Math.cos(f.yaw) / shoal.length;
      hz += -Math.sin(f.yaw) / shoal.length;
    }
    let meanRadius = 0, meanNearest = 0;
    shoal.forEach((k, n) => {
      const f = sim.fish[k]!;
      const out = Math.hypot(f.x - cx, f.y - cy, f.z - cz);
      meanRadius += out / shoal.length;
      let near = 9;
      for (const j of shoal) if (j !== k) near = Math.min(near, distance(f, sim.fish[j]!));
      meanNearest += near / shoal.length;
      stragglerSeconds[n] = out > 0.25 ? stragglerSeconds[n]! + DT : 0;
      longestStraggle = Math.max(longestStraggle, stragglerSeconds[n]!);
    });
    radius[i] = meanRadius;
    nearest[i] = meanNearest;
    alignment[i] = Math.hypot(hx, hz);
    if (i % 600 === 0) centres.push({ x: cx, z: cz });
  }

  const signature = (k: number): Signature => {
    const s = sums[k]!;
    const speed = speeds[k]!.slice().sort(), height = heights[k]!.slice().sort(), turn = turns[k]!.slice().sort();
    return {
      speed: s.path / (steps * DT),
      top: quantile(speed, 0.999),
      still: s.still / steps,
      backing: s.backing / steps,
      turn: quantile(turn, 0.95),
      spin: s.spin / steps,
      low: quantile(height, 0.05),
      high: quantile(height, 0.95),
      steepest: s.steepest,
      metresPerMinute: s.path / 10,
    };
  };
  const length = SPECIES.cardinalfish.spec.length;
  return {
    seed,
    margins,
    snap: Math.max(...sums.map((s) => s.snap)),
    signatures: specs.map((_, k) => signature(k)),
    shoal: {
      radius: quantile(radius.slice().sort(), 0.5) / length,
      tight: quantile(radius.slice().sort(), 0.01) / length,
      wide: quantile(radius.slice().sort(), 0.99) / length,
      nearest: quantile(nearest.slice().sort(), 0.5) / length,
      alignment: quantile(alignment.slice().sort(), 0.5),
      longestStraggle,
      travel: Math.max(...centres.map((c) => c.x)) - Math.min(...centres.map((c) => c.x)),
    },
  };
}

describe('ten minutes of the whole cast', () => {
  let runs: ReturnType<typeof run>[] = [];
  /** A species' figure, the mean over its fish and the seeds. */
  const mean = (name: SpeciesName, key: keyof Signature) => {
    const all = runs.flatMap((r) => of(name).map((k) => r.signatures[k]![key]));
    return all.reduce((a, b) => a + b, 0) / all.length;
  };

  beforeAll(() => {
    runs = SEEDS.map(run);
    if (!process.env.STYLES_REPORT) return;
    const keys = Object.keys(runs[0]!.signatures[0]!) as (keyof Signature)[];
    console.log(['species', ...keys].join(' | '));
    for (const { name } of schools) console.log([name, ...keys.map((key) => mean(name, key).toFixed(3))].join(' | '));
    for (const r of runs) console.log(r.seed, JSON.stringify(r.shoal), JSON.stringify(r.margins), r.snap.toFixed(2));
  });

  test('nobody touches glass, gravel, decor or another fish', () => {
    for (const r of runs) {
      expect(r.margins, `seed ${r.seed}`).toSatisfy((m: object) => Object.values(m).every((v) => v > 0));
    }
  });

  test('nothing snaps: turn, speed and pitch change smoothly', () => {
    for (const r of runs) expect(r.snap, `seed ${r.seed}`).toBeLessThanOrEqual(1.001);
  });

  test('the fusiliers cruise: fast, never stopping, in open mid-water, over long laps', () => {
    expect(mean('fusilier', 'speed')).toBeGreaterThan(3 * mean('angelfish', 'speed'));
    expect(mean('fusilier', 'still')).toBeLessThan(0.01);
    expect(mean('fusilier', 'low')).toBeGreaterThan(0.45);
    expect(mean('fusilier', 'metresPerMinute')).toBeGreaterThan(6);
    for (const r of runs) {
      const sim = make(r.seed);
      let lo = 9, hi = -9;
      for (let i = 0; i < 3600; i++) {
        sim.step(DT);
        lo = Math.min(lo, sim.fish[of('fusilier')[0]!]!.x);
        hi = Math.max(hi, sim.fish[of('fusilier')[0]!]!.x);
      }
      expect(hi - lo).toBeGreaterThan(0.7);
    }
  });

  test('the puffer hovers: mostly still, turns on the spot, backs off, tilts to look', () => {
    expect(mean('puffer', 'still')).toBeGreaterThan(0.4);
    expect(mean('puffer', 'backing')).toBeGreaterThan(0.02);
    expect(mean('puffer', 'spin')).toBeGreaterThan(0.02);
    expect(mean('puffer', 'steepest')).toBeGreaterThan(0.5);
    expect(mean('puffer', 'metresPerMinute')).toBeGreaterThan(0.5);
  });

  test('the wrasse forages: low, pecks nose down, darts and stops', () => {
    expect(mean('wrasse', 'high')).toBeLessThan(0.35);
    expect(mean('wrasse', 'steepest')).toBeGreaterThan(0.65);
    expect(mean('wrasse', 'still')).toBeGreaterThan(0.2);
    expect(mean('wrasse', 'top')).toBeGreaterThan(3 * mean('wrasse', 'speed'));
  });

  test('the lionfish hovers, slow and barely moving', () => {
    expect(mean('lionfish', 'speed')).toBeLessThan(0.5 * mean('angelfish', 'speed'));
    expect(mean('lionfish', 'top')).toBeLessThan(mean('angelfish', 'top'));
    expect(mean('lionfish', 'still')).toBeGreaterThan(0.5);
  });

  test('the angelfish glides on: calm, level and never still for long', () => {
    expect(mean('angelfish', 'still')).toBeLessThan(0.2);
    expect(mean('angelfish', 'steepest')).toBeLessThanOrEqual(0.4);
    expect(mean('angelfish', 'backing')).toBe(0);
  });

  test('the cardinalfish shoal: loose but together, heads about one way, and it moves about', () => {
    for (const { shoal, seed } of runs) {
      const at = `seed ${seed}`;
      // In body lengths from the middle of the shoal.
      expect(shoal.radius, at).toBeGreaterThan(1.3);
      expect(shoal.radius, at).toBeLessThan(3);
      expect(shoal.tight, at).toBeGreaterThan(0.9);
      expect(shoal.wide, at).toBeLessThan(4.5);
      expect(shoal.nearest, at).toBeGreaterThan(1.2);
      expect(shoal.alignment, at).toBeGreaterThan(0.75);
      expect(shoal.longestStraggle, at).toBeLessThan(8);
      expect(shoal.travel, at).toBeGreaterThan(0.25);
    }
    expect(mean('cardinalfish', 'speed')).toBeLessThan(mean('angelfish', 'speed'));
  });
});

test('same seed, same swimming', () => {
  const a = make(5), b = make(5);
  for (let i = 0; i < 6000; i++) {
    a.step(DT);
    b.step(DT);
  }
  expect(a.fish).toEqual(b.fish);
});

test('the cardinalfish differ a little in size, pace and phase, and start together', () => {
  const sim = make(1), shoal = of('cardinalfish');
  const scales = shoal.map((k) => sim.fish[k]!.scale);
  expect(Math.min(...scales)).toBeGreaterThanOrEqual(0.9);
  expect(Math.max(...scales)).toBeLessThanOrEqual(1.1);
  expect(Math.max(...scales) - Math.min(...scales)).toBeGreaterThan(0.08);
  expect(new Set(shoal.map((k) => sim.fish[k]!.swimPhase)).size).toBe(shoal.length);
  for (const k of shoal) expect(distance(sim.fish[k]!, sim.fish[shoal[0]!]!)).toBeLessThan(0.3);
  // The two big fish of the shipped tank are their nominal size.
  expect(sim.fish[of('angelfish')[0]!]!.scale).toBe(1);
});

test('the shoal bunches and moves off from a big fish, and loosens again after', () => {
  const shoalSize = SPECIES.cardinalfish.count;
  let bunched = 0, moved = 0, loosened = 0;
  for (const seed of SEEDS) {
    // The shoal alone with one big fish, which is put where the test wants it.
    const sim = createFishSim(
      [...Array(shoalSize).fill(SPECIES.cardinalfish.spec), SPECIES.angelfish.spec],
      d,
      decor,
      createRng(seed),
      interests,
    );
    const big = sim.fish[shoalSize]!;
    const measure = () => {
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < shoalSize; k++) {
        x += sim.fish[k]!.x / shoalSize;
        y += sim.fish[k]!.y / shoalSize;
        z += sim.fish[k]!.z / shoalSize;
      }
      let radius = 0;
      for (let k = 0; k < shoalSize; k++) radius += Math.hypot(sim.fish[k]!.x - x, sim.fish[k]!.y - y, sim.fish[k]!.z - z) / shoalSize;
      return { x, y, z, radius };
    };
    const away = () => Object.assign(big, { x: 0.55, y: 0.6, z: 0.2, speed: 0 });
    let radiusBefore = 0;
    for (let i = 0; i < 1800; i++) {
      away();
      sim.step(DT);
      if (i >= 1200) radiusBefore += measure().radius / 600;
    }
    const start = measure();
    // The big fish comes to one side of the shoal and stays there.
    const side = start.x > 0 ? 1 : -1;
    let tightest = start.radius;
    for (let i = 0; i < 240; i++) {
      Object.assign(big, { x: start.x + side * 0.17, y: start.y + 0.03, z: start.z, speed: 0 });
      sim.step(DT);
      tightest = Math.min(tightest, measure().radius);
    }
    const after = measure();
    bunched += tightest / radiusBefore / SEEDS.length;
    moved += ((start.x - after.x) * side) / SEEDS.length;
    for (let i = 0; i < 2400; i++) {
      away();
      sim.step(DT);
    }
    loosened += measure().radius / tightest / SEEDS.length;
  }
  expect(bunched).toBeLessThan(0.85);
  expect(moved).toBeGreaterThan(0.04);
  expect(loosened).toBeGreaterThan(1.15);
});

test('a turn runs through the shoal rather than all at once', () => {
  const shoal = of('cardinalfish');
  // Each time the shoal turns about, the seconds from the first head to swing across to the last.
  const spreads: number[] = [];
  for (const seed of SEEDS) {
    const sim = make(seed);
    const facing = shoal.map((k) => Math.sign(Math.cos(sim.fish[k]!.yaw)));
    let first = -1, last = -1, turned = 0;
    for (let i = 0; i < 18000; i++) {
      sim.step(DT);
      shoal.forEach((k, n) => {
        const cos = Math.cos(sim.fish[k]!.yaw);
        // Well across, not wavering about broadside.
        if (cos * facing[n]! > -0.5) return;
        facing[n] = Math.sign(cos);
        if (first < 0) first = i;
        last = i;
        turned++;
      });
      if (first >= 0 && i - first >= 360) {
        if (turned >= shoal.length * 0.7) spreads.push((last - first) * DT);
        first = -1;
        turned = 0;
      }
    }
  }
  expect(spreads.length).toBeGreaterThan(3);
  expect(spreads.reduce((a, b) => a + b, 0) / spreads.length).toBeGreaterThan(0.6);
});

test('the visiting fish never sit idle: something of them moves in any twelve seconds', () => {
  for (const seed of SEEDS) {
    const sim = make(seed);
    for (const name of ['wrasse', 'puffer'] as const) expect(of(name)).toHaveLength(1);
    const watched = [of('wrasse')[0]!, of('puffer')[0]!];
    const from = watched.map((k) => ({ ...sim.fish[k]! }));
    const idle = watched.map(() => 0);
    let longest = 0;
    for (let i = 0; i < 36000; i++) {
      sim.step(DT);
      watched.forEach((k, n) => {
        const f = sim.fish[k]!;
        if (distance(f, from[n]!) > 0.01 || Math.abs(f.pitch - from[n]!.pitch) > 0.15 || Math.abs(f.yaw - from[n]!.yaw) > 0.8) {
          Object.assign(from[n]!, f);
          idle[n] = 0;
        } else longest = Math.max(longest, (idle[n] = idle[n]! + DT));
      });
    }
    expect(longest, `seed ${seed}`).toBeLessThan(12);
  }
});

test('the coralfish beats and glides, and its speed follows', () => {
  const sim = make(1), k = of('coralfish')[0]!;
  let beating = 0, gliding = 0, gained = 0, lost = 0;
  for (let i = 0; i < 36000; i++) {
    sim.step(DT);
    const f = sim.fish[k]!, change = f.speed - sim.previous[k]!.speed;
    if (f.beat > 0.8) {
      beating++;
      gained += change;
    } else if (f.beat < 0.2) {
      gliding++;
      lost += change;
    }
  }
  expect(beating).toBeGreaterThan(3600);
  expect(gliding).toBeGreaterThan(3600);
  expect(gained / beating).toBeGreaterThan(0);
  expect(lost / gliding).toBeLessThan(0);
});

test('a step of the whole cast takes under a millisecond', () => {
  const sim = make(1);
  for (let i = 0; i < 1200; i++) sim.step(DT);
  let best = Infinity;
  for (let round = 0; round < 8; round++) {
    const from = performance.now();
    for (let i = 0; i < 1200; i++) sim.step(DT);
    best = Math.min(best, (performance.now() - from) / 1200);
  }
  if (process.env.STYLES_REPORT) console.log(`step: ${best.toFixed(3)} ms for ${specs.length} fish`);
  expect(best).toBeLessThan(1);
});
