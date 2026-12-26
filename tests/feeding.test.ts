// The fish at their food, each in its own way. Set CURSOR_REPORT=1 to print the figures.
import { beforeAll, describe, expect, test } from 'vitest';
import { SPECIES, type SpeciesName } from '../src/fish/species';
import { createFishSim } from '../src/sim/fishMotion';
import { createFood, foodBed } from '../src/sim/food';
import { layoutDecor, layoutRocks } from '../src/sim/layout';
import { createRng } from '../src/sim/rng';
import type { Sight } from '../src/sim/cursor';
import {
  away, createMargins, d, decor, DT, interests, LONG, make, measureMargins, middle, of, onScreen, report, SEEDS,
  shoalRadius, sightThrough, specs,
} from './wholeCast';

const bed = foodBed(d, layoutDecor(), layoutRocks());
function tank(seed: number, bedAt = bed) {
  const food = createFood(d, createRng(seed + 100), bedAt);
  return { food, sim: createFishSim(specs, d, decor, createRng(seed), interests, food) };
}
type Tank = ReturnType<typeof tank>;
function run({ food, sim }: Tank, seconds: number, each?: (time: number) => void, at: (time: number) => Sight | null = away) {
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    food.step(DT);
    sim.step(DT, at(i * DT));
    each?.(i * DT);
  }
}
const names = Object.keys(SPECIES) as SpeciesName[];
const eatenBy = (sim: Tank['sim'], name: SpeciesName) => of(name).reduce((sum, k) => sum + sim.eaten[k]!, 0);
const total = (sim: Tank['sim']) => sim.eaten.reduce((a, b) => a + b, 0);

test('with no food in the water the fish swim as they do without it, to the bit', () => {
  const { food, sim } = tank(1), other = make(1);
  for (let i = 0; i < 60 / DT; i++) {
    food.step(DT);
    sim.step(DT);
    other.step(DT);
  }
  expect(sim.fish).toEqual(other.fish);
});

test('the shoal draws together under the splash before the food has come down', () => {
  let nearer = 0;
  for (const seed of SEEDS) {
    const t = tank(seed);
    run(t, 20);
    const from = middle(t.sim, 'cardinalfish');
    const x = from.x > 0 ? from.x - 0.35 : from.x + 0.35;
    t.food.drop(x, 0);
    run(t, 7);
    nearer += (Math.abs(from.x - x) - Math.abs(middle(t.sim, 'cardinalfish').x - x)) / SEEDS.length;
  }
  report('gathering', { nearer });
  expect(nearer).toBeGreaterThan(0.12);
});

describe('three pinches', () => {
  const eaten = Object.fromEntries(names.map((name) => [name, 0])) as Record<SpeciesName, number>;
  let dropped = 0, wrasseHighest = 0, lionfishWent = 0, shared = 0, left = 0;
  const runs = SEEDS.length * 2;
  beforeAll(() => {
    for (const seed of SEEDS) for (const x of [-0.25, 0.3]) {
      const t = tank(seed);
      run(t, 15);
      const lion = t.sim.fish[of('lionfish')[0]!]!, wrasse = of('wrasse')[0]!;
      const at = { x: lion.x, z: lion.z };
      let had = 0;
      for (let i = 0; i < 3; i++) {
        dropped += t.food.drop(x, 0);
        run(t, i < 2 ? 12 : 45, () => {
          const claims = [...t.sim.claims].filter((c) => c >= 0);
          if (new Set(claims).size < claims.length) shared++;
          if (t.sim.eaten[wrasse]! > had) {
            had = t.sim.eaten[wrasse]!;
            const f = t.sim.fish[wrasse]!;
            wrasseHighest = Math.max(wrasseHighest, f.y);
          }
        });
      }
      lionfishWent = Math.max(lionfishWent, Math.hypot(lion.x - at.x, lion.z - at.z));
      for (const name of names) eaten[name] += eatenBy(t.sim, name);
      left += t.food.live / runs;
    }
    report('eaten', { ...eaten, dropped, wrasseHighest, lionfishWent, left });
  });

  test('most of it is eaten', () => {
    expect(names.reduce((sum, name) => sum + eaten[name], 0)).toBeGreaterThan(0.6 * dropped);
  });
  test.each(['cardinalfish', 'puffer', 'angelfish', 'coralfish', 'fusilier', 'wrasse'] as const)('the %s gets some', (name) => {
    expect(eaten[name]).toBeGreaterThan(0);
  });
  test('the shoal gets the most, the wrasse feeds low, and the lionfish does not go after it', () => {
    expect(eaten.cardinalfish).toBe(Math.max(...names.map((name) => eaten[name])));
    expect(wrasseHighest).toBeLessThan(0.4 * d.framedHeight);
    // Its own unhurried hovering takes it as far.
    expect(lionfishWent).toBeLessThan(0.35);
  });
  test('no two fish go for one pellet', () => {
    expect(shared).toBe(0);
  });
});

test('a swipe scatters a feeding shoal, which comes back to eat', () => {
  const figures = { fastest: 0, after: 0 };
  for (const seed of SEEDS) {
    const t = tank(seed);
    run(t, 15);
    t.food.drop(0.1, 0);
    run(t, 11);
    const c = onScreen(middle(t.sim, 'cardinalfish'));
    let fastest = 0;
    run(t, 1.2, () => (fastest = Math.max(fastest, ...of('cardinalfish').map((k) => t.sim.fish[k]!.speed))),
      (time) => (time < 0.35 ? sightThrough(c.x - 0.25 + time * 1.4, c.y) : null));
    const before = total(t.sim);
    t.food.drop(0.1, 0);
    run(t, 25);
    figures.fastest += fastest / SEEDS.length;
    figures.after += (total(t.sim) - before) / SEEDS.length;
  }
  report('swiped', figures);
  expect(figures.fastest).toBeGreaterThan(0.12);
  expect(figures.after).toBeGreaterThan(2);
});

test('food where none can get at it is given up, and nobody hangs about it', () => {
  const inside = decor.find((o) => o.id === 'volcano')!;
  // It lies on the gravel inside the volcano.
  const t = tank(1, () => 0.03);
  run(t, 10);
  t.food.drop(inside.x, inside.z);
  run(t, 35);
  let busy = 0, steps = 0;
  run(t, 10, () => {
    steps++;
    busy += [...t.sim.claims].filter((c) => c >= 0).length;
  });
  expect(busy / steps).toBeLessThan(0.3);
});

test('once it is gone they go back to their own ways', () => {
  const figures = { lap: 0, shoal: 0, puffer: 0 };
  for (const seed of SEEDS) {
    const t = tank(seed);
    run(t, 10);
    for (let i = 0; i < 4; i++) {
      t.food.drop(-0.2 + 0.15 * i, 0);
      run(t, 8);
    }
    run(t, 110);
    expect(t.food.live).toBe(0);
    let lap = 0, moved = 0;
    run(t, 20, () => {
      lap += Math.abs(t.sim.fish[of('fusilier')[0]!]!.speed) * DT;
      moved += Math.abs(t.sim.fish[of('puffer')[0]!]!.speed) * DT;
    });
    figures.lap += lap / SEEDS.length;
    figures.shoal += shoalRadius(t.sim) / SEEDS.length;
    figures.puffer += moved / SEEDS.length;
  }
  report('after', figures);
  expect(figures.lap).toBeGreaterThan(2);
  expect(figures.shoal).toBeLessThan(0.16);
  expect(figures.puffer).toBeGreaterThan(0.03);
});

test.each(SEEDS)('seed %i: fed again and again, everywhere, with a cursor about, no fish touches anything', (seed) => {
  const t = tank(seed), rng = createRng(seed + 500), margins = createMargins();
  const until = LONG ? 600 : 180;
  let next = 5, x = 0, still = 0;
  const longest = specs.map(() => 0), held = specs.map(() => 0);
  run(t, until, (time) => {
    if (time > next && time < until - 60) {
      next = time + (rng() < 0.3 ? 0.2 : 3 + 9 * rng());
      x = (rng() - 0.5) * (d.width - 0.02);
      t.food.drop(x, 0);
    }
    measureMargins(t.sim.fish, margins);
    // A claim held for long is a fish that hangs about something it cannot have.
    for (let k = 0; k < specs.length; k++) {
      held[k] = t.sim.claims[k]! >= 0 ? held[k]! + DT : 0;
      longest[k] = Math.max(longest[k]!, held[k]!);
    }
    still++;
  }, () => sightThrough(x, 0.35));
  report(`margins ${seed}`, { ...margins, longest: Math.max(...longest), eaten: total(t.sim) });
  expect(still).toBeGreaterThan(0);
  expect(margins.wall).toBeGreaterThan(0);
  expect(margins.gravel).toBeGreaterThan(0);
  expect(margins.surface).toBeGreaterThan(0);
  expect(margins.ornament).toBeGreaterThan(-0.001);
  expect(margins.apart).toBeGreaterThan(-0.005);
}, 600_000);
