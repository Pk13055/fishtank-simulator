import { expect, test } from 'vitest';
import { arrivalPoint, bubbleSchedule, createArrivals, isRising, mostRising, SWAY_SHARE, type Bubble } from '../src/sim/bubbleSchedule';
import { bubbleSources, type BubbleRhythm } from '../src/sim/layout';
import { tankDims } from '../src/sim/tank';

const SIZES = [60, 95, 130] as const;

function schedule(size: (typeof SIZES)[number]) {
  const d = tankDims(size);
  const sources = bubbleSources(size);
  return { d, sources, columns: bubbleSchedule(d, sources) };
}

/** Longest time without a bubble leaving, and how many leave per second. */
function rhythmOf({ period, bubbles }: { period: number; bubbles: Bubble[] }) {
  const births = bubbles.map((b) => b.birth).sort((a, b) => a - b);
  const gaps = births.map((birth, n) => (n === 0 ? birth + period - births.at(-1)! : birth - births[n - 1]!));
  return { longestLull: Math.max(...gaps), perSecond: births.length / period };
}

test.each(SIZES)('the same %i cm tank gives the same bubbles', (size) => {
  expect(schedule(size).columns).toEqual(schedule(size).columns);
});

test.each(SIZES)('in the %i cm tank every bubble reaches the surface before its column starts over', (size) => {
  for (const { period, bubbles } of schedule(size).columns) {
    for (const b of bubbles) {
      expect(b.birth).toBeGreaterThanOrEqual(0);
      expect(b.birth).toBeLessThan(period);
      expect(b.duration).toBeGreaterThan(0);
      expect(b.duration).toBeLessThan(period);
    }
  }
});

test('the vent comes in surges: its busiest second holds far more bubbles than its quietest', () => {
  const { period, bubbles } = schedule(130).columns[0]!;
  const perSecond = Array.from({ length: period }, (_, s) => bubbles.filter((b) => Math.floor(b.birth) === s).length);
  expect(Math.max(...perSecond)).toBeGreaterThan(1.6 * Math.max(1, Math.min(...perSecond)));
});

test.each(SIZES)('a %i cm column gives many small bubbles, a good number of medium ones and a few big ones', (size) => {
  for (const { source, bubbles } of schedule(size).columns) {
    if (source.rhythm === 'blip') continue;
    const mm = bubbles.map((b) => b.radius * 2000);
    const small = mm.filter((v) => v >= 2 && v <= 4).length;
    const medium = mm.filter((v) => v >= 5 && v <= 8).length;
    const big = mm.filter((v) => v >= 10 && v <= 16).length;
    expect(small + medium + big).toBe(mm.length);
    expect(small).toBeGreaterThan(medium);
    expect(medium).toBeGreaterThan(big * 2);
    expect(big).toBeGreaterThan(2);
  }
});

test.each(SIZES)('the %i cm sources gurgle differently: a hard vent, a lazy stone and a chest that only blips', (size) => {
  const { columns } = schedule(size);
  const of = (rhythm: BubbleRhythm) => columns.filter((c) => c.source.rhythm === rhythm).map(rhythmOf);
  const [vent] = of('vent');
  const [chest] = of('blip');
  expect(vent!.perSecond).toBeGreaterThan(100);
  expect(chest!.perSecond).toBeLessThan(1.5);
  expect(chest!.longestLull).toBeGreaterThan(2);
  expect(of('lazy').length).toBe(size === 60 ? 0 : 1);
  for (const lazy of of('lazy')) {
    expect(vent!.perSecond).toBeGreaterThan(lazy.perSecond * 4);
    expect(lazy.longestLull).toBeGreaterThan(vent!.longestLull);
  }
});

test.each(SIZES)('in the %i cm tank bubbles rise at 0.18 to 0.32 m/s, big ones faster than small', (size) => {
  const bubbles = schedule(size).columns.flatMap((c) => c.bubbles);
  for (const { speed } of bubbles) {
    expect(speed).toBeGreaterThanOrEqual(0.18);
    expect(speed).toBeLessThanOrEqual(0.32);
  }
  const speeds = (from: number, to: number) =>
    bubbles.filter((b) => b.radius * 2000 >= from && b.radius * 2000 <= to).map((b) => b.speed);
  expect(Math.min(...speeds(10, 16))).toBeGreaterThan(Math.max(...speeds(2, 4)));
});

test.each(SIZES)('in the %i cm tank a bubble breaks the surface within its column', (size) => {
  const { d, columns } = schedule(size);
  columns.forEach((column, number) => {
    const { source, bubbles } = column;
    for (const bubble of bubbles) {
      const point = { x: 0, z: 0, set(x: number, z: number) { this.x = x; this.z = z; } };
      arrivalPoint(point, d, column, number, bubble, 12.3);
      const reach = source.spread * (1 + SWAY_SHARE * Math.SQRT2);
      expect(Math.hypot(point.x - source.x, point.z - source.z)).toBeLessThanOrEqual(reach);
    }
  });
});

test.each(SIZES)('in the %i cm tank every bubble arrives once a period, also across the boundary', (size) => {
  const { columns } = schedule(size);
  const fromRadius = 0.0025;
  const step = 1 / 60;
  /** Long enough for every column to start over at least twice. */
  const end = 2.5 * Math.max(...columns.map((c) => c.period));
  const seen: { bubble: Bubble; number: number; due: number }[] = [];
  let time = 0;
  const arriveUpTo = createArrivals(columns, fromRadius, (bubble, column, number, due) => {
    expect(column).toBe(columns[number]);
    // Reported by the first step that reaches it, not earlier and not a step late.
    expect(due).toBeLessThanOrEqual(time);
    expect(due).toBeGreaterThan(time - step - 1e-9);
    seen.push({ bubble, number, due });
  });
  while (time < end) {
    time += step;
    arriveUpTo(time);
  }

  columns.forEach(({ period, bubbles }, number) => {
    const expected = bubbles
      .filter((b) => b.radius >= fromRadius)
      .flatMap((b) => [0, 1, 2, 3].map((k) => k * period + ((b.birth + b.duration) % period)))
      .filter((due) => due <= time)
      .sort((a, b) => a - b);
    const dues = seen.filter((s) => s.number === number).map((s) => s.due);
    expect(dues.length).toBe(expected.length);
    dues.forEach((due, i) => expect(due).toBeCloseTo(expected[i]!, 9));
    expect(Math.max(...dues)).toBeGreaterThan(2 * period);
  });
});

test('a column with no bubble big enough to arrive is left out', () => {
  const { columns } = schedule(60);
  const arriveUpTo = createArrivals(columns, 1, () => expect.unreachable());
  arriveUpTo(100);
});

test.each(SIZES)('in the %i cm tank a bubble counts as rising from the source to the surface, also across the period’s end', (size) => {
  for (const { period, bubbles } of schedule(size).columns) {
    for (const b of bubbles) {
      // As the drawing has it: the age is the time since it last left, within one period.
      for (const age of [0, b.duration / 2, b.duration]) {
        expect(isRising(b, period, (b.birth + age) % period)).toBe(true);
      }
      expect(isRising(b, period, (b.birth + (b.duration + period) / 2) % period)).toBe(false);
    }
  }
});

// Only the bubbles in flight are drawn, from a pool of this many for each column.
test.each(SIZES)('in the %i cm tank a column’s pool holds every bubble in flight at any moment', (size) => {
  for (const column of schedule(size).columns) {
    const most = mostRising(column);
    let seen = 0;
    for (let clock = 0; clock < column.period; clock += 1 / 60) {
      let rising = 0;
      for (const b of column.bubbles) if (isRising(b, column.period, clock)) rising++;
      seen = Math.max(seen, rising);
    }
    expect(seen).toBeLessThanOrEqual(most);
    // And it is no bigger than it needs to be: a step of the clock may miss a few.
    expect(most).toBeLessThanOrEqual(seen * 1.05 + 2);
    if (column.source.rhythm === 'vent') expect(most).toBeLessThan(column.bubbles.length / 5);
  }
});

test('a follower started late tells of what arrives from then on, as one from the start does', () => {
  const columns = bubbleSchedule(tankDims(130), bubbleSources(130));
  const heard = (from: number | undefined) => {
    const dues: number[] = [];
    const follow = createArrivals(columns, 0.003, (_bubble, _column, number, due) => dues.push(number * 1e6 + due), from);
    for (let time = from ?? 0; time <= 1000; time += 0.5) follow(time);
    return dues;
  };
  const late = heard(900);
  expect(late.length).toBeGreaterThan(0);
  expect(late).toEqual(heard(undefined).filter((due) => due % 1e6 > 900));
});
