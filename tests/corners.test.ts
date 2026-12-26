// The cursor used against the fish: the shoal is led into each corner of the picture, kept there, and swiped and
// tapped at again and again. Nothing gives way for it, the shoal neither balls up nor stays scattered, and nobody is
// left stuck. Set CURSOR_REPORT=1 to print the figures.
import { expect, test } from 'vitest';
import { SPECIES } from '../src/fish/species';
import type { Sight } from '../src/sim/cursor';
import { createMargins, DT, make, measureMargins, of, onScreen, SEEDS, sightThrough, specs } from './wholeCast';

const CORNERS = [
  ['bottom left', -0.62, 0.07],
  ['bottom right', 0.62, 0.07],
  ['top left', -0.62, 0.68],
  ['top right', 0.62, 0.68],
] as const;
const shoal = of('cardinalfish');
const OTHERS = ['angelfish', 'coralfish', 'puffer', 'wrasse', 'lionfish'] as const;
const length = SPECIES.cardinalfish.spec.length;
const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

function led(seed: number, x: number, y: number) {
  const sim = make(seed);
  const margins = createMargins();
  let clicks = 0;
  /**
   * The largest change, from one step to the next, of the speed a fish is seen to move at, m/s; and the times one
   * that was getting along all but stopped in a single step.
   */
  let jolt = 0, halts = 0;
  const moved = specs.map(() => -1);
  const step = (sight: Sight | null) => {
    sim.step(DT, sight, clicks);
    sim.fish.forEach((f, k) => {
      const p = sim.previous[k]!;
      const speed = Math.hypot(f.x - p.x, f.y - p.y, f.z - p.z) / DT;
      if (moved[k]! >= 0) {
        jolt = Math.max(jolt, Math.abs(speed - moved[k]!));
        if (moved[k]! > 0.04 && speed < 0.25 * moved[k]!) halts++;
      }
      moved[k] = speed;
    });
    measureMargins(sim.fish, margins);
  };
  const middle = () => {
    const at = { x: 0, y: 0, z: 0 };
    for (const k of shoal) {
      at.x += sim.fish[k]!.x / shoal.length;
      at.y += sim.fish[k]!.y / shoal.length;
      at.z += sim.fish[k]!.z / shoal.length;
    }
    return at;
  };
  /** Body lengths: the mean distance from the middle, and from each fish to its nearest mate. */
  const shape = () => {
    const c = middle();
    let radius = 0, nearest = 0;
    for (const k of shoal) {
      const f = sim.fish[k]!;
      radius += Math.hypot(f.x - c.x, f.y - c.y, f.z - c.z) / shoal.length / length;
      let near = 9;
      for (const j of shoal) if (j !== k) near = Math.min(near, Math.hypot(f.x - sim.fish[j]!.x, f.y - sim.fish[j]!.y, f.z - sim.fish[j]!.z));
      nearest += near / shoal.length / length;
    }
    return { radius, nearest };
  };
  const each = (seconds: number, at: (t: number) => Sight | null, seen?: () => void) => {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      step(at(i * DT));
      seen?.();
    }
  };

  each(10, () => null);
  const calm = shape().radius;
  const from = onScreen(middle());
  // Led there slowly, and left to gather.
  each(10, (t) => sightThrough(from.x + ((x - from.x) * t) / 10, from.y + ((y - from.y) * t) / 10));
  const radius: number[] = [], nearest: number[] = [];
  each(6, () => sightThrough(x, y), () => {
    const now = shape();
    radius.push(now.radius);
    nearest.push(now.nearest);
  });
  const inwardX = x > 0 ? -0.3 : 0.3, inwardY = y > 0.3 ? -0.15 : 0.15;
  for (let round = 0; round < 5; round++) {
    // A swipe into the corner from the open side, a pause, a tap there, a pause.
    each(0.3, (t) => sightThrough(x + inwardX * (1 - t / 0.3), y + inwardY * (1 - t / 0.3)));
    each(1.2, () => sightThrough(x, y));
    clicks++;
    each(1.5, () => sightThrough(x, y));
  }
  each(12, () => null);
  const path = specs.map(() => 0);
  // Longer than a shoal stays by one goal, so that every fish has had somewhere to go.
  each(40, () => null, () => sim.fish.forEach((f, k) => {
    const p = sim.previous[k]!;
    path[k] = path[k]! + Math.hypot(f.x - p.x, f.y - p.y, f.z - p.z);
  }));
  return {
    margins,
    calm,
    resting: median(radius),
    mates: median(nearest),
    after: shape().radius,
    jolt,
    halts,
    /** The least any shoal fish, either fusilier, and each of the others moved in the last forty seconds, metres. */
    stirring: Math.min(...shoal.map((k) => path[k]!)),
    cruising: Math.min(...of('fusilier').map((k) => path[k]!)),
    others: OTHERS.map((name) => [name, path[of(name)[0]!]!] as const),
  };
}

test.each(SEEDS)('seed %i: led into each corner, swiped and tapped there, the fish keep clear and the shoal whole', (seed) => {
  for (const [corner, x, y] of CORNERS) {
    const at = led(seed, x, y);
    if (process.env.CURSOR_REPORT) console.log(seed, corner, JSON.stringify(at, (_, v) => (typeof v === 'number' ? +v.toFixed(4) : v)));
    for (const [what, margin] of Object.entries(at.margins)) expect(margin, `${corner}: ${what}`).toBeGreaterThan(0);
    // No ball in the corner.
    expect(at.resting, corner).toBeGreaterThan(1.1);
    expect(at.mates, corner).toBeGreaterThan(1.1);
    // Back together, and everyone on the move.
    expect(at.after, corner).toBeLessThan(3.2);
    expect(at.stirring, corner).toBeGreaterThan(0.05);
    expect(at.cruising, corner).toBeGreaterThan(2);
    // None of the rest is stuck. Over 8 seeds the lionfish, the slowest, never moved less than 10 cm in that time.
    for (const [name, path] of at.others) expect(path, `${corner}: ${name}`).toBeGreaterThan(0.05);
    // Nobody halts or leaps in one step: against glass, decor and each other the fish slide. One in a full dash
    // that runs up on another drops to that one's pace.
    expect(at.halts, corner).toBe(0);
    expect(at.jolt, corner).toBeLessThan(0.1);
  }
});
