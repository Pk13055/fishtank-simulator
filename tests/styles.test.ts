// Every species swims in its own way, and a shoal swims together: the whole cast of the tank, three minutes
// at three seeds, or with `npm run test:long` ten at five. Set STYLES_REPORT=1 to print the signature table.
import { beforeAll, describe, expect, test } from 'vitest';
import { SPECIES, type SpeciesName } from '../src/fish/species';
import { createFishSim } from '../src/sim/fishMotion';
import { createRng } from '../src/sim/rng';
import type { Sight } from '../src/sim/cursor';
import {
  createMargins, d, decor, distance, DT, interests, LONG, make, measureMargins, of, onScreen, schools, SEEDS, sightThrough,
  specs,
} from './wholeCast';

const STEPS = LONG ? 36000 : 10800;
// The thresholds on a species' figures sit well outside their spread over 100 runs (20 seeds, five hover heights of
// the lionfish): a run here differs from another by chance alone, so one set near the middle of the spread fails or
// passes by the seed. Each still tells the style apart from the fish that do not have it.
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

/** Margins and signatures gathered from one run of ten minutes. */
function run(seed: number) {
  const sim = make(seed);
  const steps = STEPS;
  const margins = createMargins();
  const speeds = specs.map(() => new Float32Array(steps));
  const heights = specs.map(() => new Float32Array(steps));
  const turns = specs.map(() => new Float32Array(steps));
  const sums = specs.map(() => ({ still: 0, backing: 0, spin: 0, path: 0, steepest: 0, snap: 0 }));
  const shoal = of('cardinalfish');
  const radius = new Float32Array(steps), alignment = new Float32Array(steps), nearest = new Float32Array(steps);
  const centres: { x: number; z: number }[] = [];
  const stragglerSeconds = shoal.map(() => 0);
  let longestStraggle = 0;

  const fusilier = of('fusilier')[0]!;
  let leftmost = 9, rightmost = -9;
  const visitors = [of('wrasse')[0]!, of('puffer')[0]!];
  const from = visitors.map((k) => ({ ...sim.fish[k]! }));
  const idle = visitors.map(() => 0);
  let longestIdle = 0;
  // Each time the shoal turns about, the seconds from the first head to swing across to the last.
  const spreads: number[] = [];
  const facing = shoal.map((k) => Math.sign(Math.cos(sim.fish[k]!.yaw)));
  let first = -1, last = -1, turned = 0;
  const coralfish = of('coralfish')[0]!;
  const rhythm = { beating: 0, gliding: 0, gained: 0, lost: 0 };

  for (let i = 0; i < steps; i++) {
    sim.step(DT);
    if (i < 3600) {
      leftmost = Math.min(leftmost, sim.fish[fusilier]!.x);
      rightmost = Math.max(rightmost, sim.fish[fusilier]!.x);
    }
    visitors.forEach((k, n) => {
      const f = sim.fish[k]!;
      if (distance(f, from[n]!) > 0.01 || Math.abs(f.pitch - from[n]!.pitch) > 0.15 || Math.abs(f.yaw - from[n]!.yaw) > 0.8) {
        Object.assign(from[n]!, f);
        idle[n] = 0;
      } else longestIdle = Math.max(longestIdle, (idle[n] = idle[n]! + DT));
    });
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
    const swimmer = sim.fish[coralfish]!, gain = swimmer.speed - sim.previous[coralfish]!.speed;
    if (swimmer.beat > 0.8) {
      rhythm.beating++;
      rhythm.gained += gain;
    } else if (swimmer.beat < 0.2) {
      rhythm.gliding++;
      rhythm.lost += gain;
    }
    measureMargins(sim.fish, margins);
    for (let k = 0; k < specs.length; k++) {
      const f = sim.fish[k]!, p = sim.previous[k]!, spec = specs[k]!;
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
      metresPerMinute: s.path / ((steps * DT) / 60),
    };
  };
  const length = SPECIES.cardinalfish.spec.length;
  return {
    seed,
    margins,
    /** Metres of the tank the first fusilier covered from side to side in its first minute. */
    across: rightmost - leftmost,
    longestIdle,
    spreads,
    rhythm,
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
    // Never stopping. A mean of three short runs has been up to 0.011; the next fish stands still 0.02 or more.
    expect(mean('fusilier', 'still')).toBeLessThan(0.03);
    expect(mean('fusilier', 'low')).toBeGreaterThan(0.45);
    expect(mean('fusilier', 'metresPerMinute')).toBeGreaterThan(6);
    for (const r of runs) expect(r.across, `seed ${r.seed}`).toBeGreaterThan(0.7);
  });

  test('the puffer hovers: mostly still, turns on the spot, backs off, tilts to look', () => {
    // Still 0.31 to 0.53 of the time over three short runs, alone as in company; the angelfish at most 0.12.
    expect(mean('puffer', 'still')).toBeGreaterThan(0.3);
    // The angelfish never backs.
    expect(mean('puffer', 'backing')).toBeGreaterThan(0.01);
    expect(mean('puffer', 'spin')).toBeGreaterThan(0.02);
    // Beyond the 0.4 a swimming fish pitches.
    expect(mean('puffer', 'steepest')).toBeGreaterThan(0.4);
    expect(mean('puffer', 'metresPerMinute')).toBeGreaterThan(0.5);
  });

  test('the wrasse forages: low, pecks nose down, darts and stops', () => {
    expect(mean('wrasse', 'high')).toBeLessThan(0.35);
    expect(mean('wrasse', 'steepest')).toBeGreaterThan(0.65);
    // Stops to peck: 0.2 to 0.38 of the time over three short runs.
    expect(mean('wrasse', 'still')).toBeGreaterThan(0.15);
    expect(mean('wrasse', 'top')).toBeGreaterThan(3 * mean('wrasse', 'speed'));
  });

  test('the lionfish hovers, slow and barely moving', () => {
    expect(mean('lionfish', 'speed')).toBeLessThan(0.5 * mean('angelfish', 'speed'));
    expect(mean('lionfish', 'top')).toBeLessThan(mean('angelfish', 'top'));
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
      // A new goal every 22 to 40 seconds, sometimes near: 0.15 to 0.85 of a metre across in three minutes.
      expect(shoal.travel, at).toBeGreaterThan(0.12);
    }
    expect(mean('cardinalfish', 'speed')).toBeLessThan(mean('angelfish', 'speed'));
  });

  test('the visiting fish never sit idle: something of them moves in any fifteen seconds', () => {
    // The puffer may stay 11 seconds by a thing, and turning to the next is not yet moving: up to 12.6 in the
    // sweep. A fish that is stuck stays so for 20 seconds and more.
    for (const r of runs) expect(r.longestIdle, `seed ${r.seed}`).toBeLessThan(15);
  });

  test('a turn runs through the shoal rather than all at once', () => {
    const spreads = runs.flatMap((r) => r.spreads);
    expect(spreads.length).toBeGreaterThan(3);
    expect(spreads.reduce((a, b) => a + b, 0) / spreads.length).toBeGreaterThan(0.6);
  });

  test('the coralfish beats and glides, and its speed follows', () => {
    for (const { rhythm, seed } of runs) {
      // At least a tenth of the time each.
      expect(rhythm.beating, `seed ${seed}`).toBeGreaterThan(STEPS / 10);
      expect(rhythm.gliding, `seed ${seed}`).toBeGreaterThan(STEPS / 10);
      expect(rhythm.gained / rhythm.beating, `seed ${seed}`).toBeGreaterThan(0);
      expect(rhythm.lost / rhythm.gliding, `seed ${seed}`).toBeLessThan(0);
    }
  });
});

// Its share of time still needs longer runs than the rest: it stays 10 to 22 seconds by each thing. Alone, which is
// quick to simulate and makes no difference to it.
test('the lionfish hangs still more than it moves', () => {
  let still = 0;
  for (const seed of [1, 2, 3]) {
    const sim = createFishSim([SPECIES.lionfish.spec], d, decor, createRng(seed), interests);
    for (let i = 0; i < 36000; i++) {
      sim.step(DT);
      if (distance(sim.fish[0]!, sim.previous[0]!) / DT < STILL) still += 1 / 36000 / 3;
    }
  }
  // Ten minutes at 20 seeds: 0.37 to 0.68, half of them over 0.55. The angelfish is still 0.12 at most.
  expect(still).toBeGreaterThan(0.4);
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

// Wall-clock, so only a quiet machine can judge it.
test.skipIf(!LONG)('a step of the whole cast takes under a millisecond, with the cursor or without', () => {
  const sim = make(1);
  for (let i = 0; i < 1200; i++) sim.step(DT);
  const wrasse = sim.fish[of('wrasse')[0]!]!;
  const cursors: Record<string, (i: number) => Sight | null> = {
    none: () => null,
    resting: () => sightThrough(-0.1, 0.3),
    moving: (i) => sightThrough(0.4 * Math.sin(i / 90), 0.3),
    // Held on the wrasse wherever it goes, so that it is for ever looking for somewhere to hide.
    cornering: () => sightThrough(onScreen(wrasse).x, onScreen(wrasse).y),
  };
  for (const [name, at] of Object.entries(cursors)) {
    let best = Infinity;
    for (let round = 0; round < 8; round++) {
      const from = performance.now();
      for (let i = 0; i < 600; i++) sim.step(DT, at(i), 0);
      best = Math.min(best, (performance.now() - from) / 600);
    }
    if (process.env.STYLES_REPORT) console.log(`step, ${name}: ${best.toFixed(3)} ms for ${specs.length} fish`);
    expect(best, name).toBeLessThan(1);
  }
});
