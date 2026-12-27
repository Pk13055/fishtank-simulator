import { expect, test } from 'vitest';
import { createFood, foodBed, MAX_PELLETS } from '../src/sim/food';
import { groundHeight, layoutDecor, layoutRocks } from '../src/sim/layout';
import { createRng } from '../src/sim/rng';
import { TANK as d } from '../src/sim/tank';

const DT = 1 / 60;
const bed = foodBed(d, layoutDecor(), layoutRocks());
const make = (seed = 1) => createFood(d, createRng(seed), bed);
const live = (food: ReturnType<typeof make>) => food.pellets.filter((p) => p.live);
const run = (food: ReturnType<typeof make>, seconds: number, each?: (time: number) => void) => {
  for (let i = 1; i <= seconds / DT; i++) {
    food.step(DT);
    each?.(i * DT);
  }
};

test('a pinch is 6 to 8 pellets, at the surface over the point', () => {
  const food = make();
  for (let i = 0; i < 6; i++) {
    const before = food.live;
    const dropped = food.drop(0.2, 0);
    expect(dropped).toBeGreaterThanOrEqual(6);
    expect(dropped).toBeLessThanOrEqual(8);
    expect(food.live).toBe(before + dropped);
  }
  for (const p of live(food)) {
    expect(p.y).toBeCloseTo(d.waterHeight, 1);
    expect(Math.hypot(p.x - 0.2, p.z)).toBeLessThan(0.04);
  }
});

test('it sinks into the picture in 4.5 to 7 seconds, drifts apart, and comes to rest on what is under it', () => {
  const food = make();
  food.drop(0.35, 0);
  const seen = new Map<number, number>();
  run(food, 45, (t) => {
    for (const p of live(food)) if (p.y < d.framedHeight && !seen.has(p.id)) seen.set(p.id, t);
  });
  expect(seen.size).toBe(food.live);
  expect(Math.min(...seen.values())).toBeGreaterThan(4.5);
  expect(Math.max(...seen.values())).toBeLessThan(7);
  const xs = live(food).map((p) => p.x);
  expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.04);
  for (const p of live(food)) {
    expect(p.resting).toBe(true);
    expect(p.y).toBeCloseTo(bed(p.x, p.z) + p.size, 5);
  }
});

test('food lies on the stone of a prop and on a rock, and on the gravel elsewhere', () => {
  const volcano = layoutDecor().find((p) => p.id === 'volcano')!;
  expect(bed(volcano.x - 0.08, volcano.z)).toBeGreaterThan(groundHeight(volcano.x, volcano.z, d) + 0.05);
  const rock = layoutRocks()[0]!;
  expect(bed(rock.x, rock.z)).toBeGreaterThan(groundHeight(rock.x, rock.z, d) + rock.height * 0.5);
  expect(bed(-0.1, 0.33)).toBeCloseTo(groundHeight(-0.1, 0.33, d), 6);
});

test('dropped in a corner, it stays inside the glass', () => {
  for (const [x, z] of [[-1, -1], [1, 1]] as const) {
    const food = make();
    food.drop((x * d.width) / 2, (z * d.depth) / 2);
    run(food, 40, () => {
      for (const p of live(food)) {
        expect(Math.abs(p.x)).toBeLessThan(d.width / 2);
        expect(Math.abs(p.z)).toBeLessThan(d.depth / 2);
      }
    });
  }
});

test('left uneaten, it fades to nothing about a minute after it settles', () => {
  const food = make();
  food.drop(0.35, 0);
  let settled = 0, shrank = false;
  run(food, 120, (t) => {
    if (settled === 0 && live(food).some((p) => p.resting)) settled = t;
    if (settled > 0 && t < settled + 55) expect(food.live).toBeGreaterThan(0);
    shrank ||= live(food).some((p) => p.size < p.sizeBefore);
    if (t > settled + 85 && settled > 0) expect(food.live).toBe(0);
  });
  expect(shrank).toBe(true);
});

test('there is never more than the most, the oldest at rest making way, and never one that still sinks', () => {
  const food = make();
  food.drop(0.35, 0);
  run(food, 40);
  let refused = 0;
  for (let i = 0; i < 30; i++) {
    const sinking = live(food).filter((p) => !p.resting).map((p) => p.id);
    if (food.drop(-0.3, 0) === 0) refused++;
    expect(food.live).toBeLessThanOrEqual(MAX_PELLETS);
    const now = new Set(live(food).map((p) => p.id));
    for (const id of sinking) expect(now.has(id)).toBe(true);
  }
  expect(refused).toBeGreaterThan(0);
  // All but the few that would not have made room for a whole pinch.
  expect(live(food).filter((p) => p.resting).length).toBeLessThan(8);
});

test('a mouth draws a pellet in and eats it', () => {
  const food = make();
  const dropped = food.drop(0, 0);
  const p = food.pellets[0]!;
  const left = food.draw(0, p.x + 0.01, p.y, p.z, 0.004);
  expect(left).toBeCloseTo(0.006);
  expect(food.draw(0, p.x + 0.006, p.y, p.z, 0.02)).toBe(0);
  food.eat(0);
  expect(food.live).toBe(dropped - 1);
  expect(p.live).toBe(false);
});

test('the same seed falls the same way', () => {
  const [a, b] = [make(7), make(7)];
  for (const food of [a, b]) {
    food.drop(0.1, 0);
    run(food, 10);
  }
  expect(a.pellets).toEqual(b.pellets);
});
