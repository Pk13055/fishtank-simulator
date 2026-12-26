// When each bubble leaves its source, how big it is and how fast it rises. A source gurgles: bursts with short
// lulls between them, now and then a big bubble trailed by small ones. Its schedule repeats after `period`
// seconds, so where a bubble is follows from the time alone. The drawing and the ripples both read it.
import type { BubbleRhythm, BubbleSource } from './layout';
import { createRng } from './rng';
import type { TankDims } from './tank';

export type Bubble = {
  /** Seconds into the period at which it leaves the source. */
  birth: number;
  /** Seconds from the source to the surface. */
  duration: number;
  /** Metres. */
  radius: number;
  /** Metres per second. */
  speed: number;
  /** Where in the column it ends up: x and z within the unit circle. */
  outX: number;
  outZ: number;
  /** The phase of its own wobble, in radians. */
  phase: number;
};

export type BubbleColumn = { source: BubbleSource; period: number; bubbles: Bubble[] };

const SCHEDULE_SEED = 17;

type Rhythm = {
  /** Seconds after which the schedule repeats; unlike for each, so the columns never fall into step. */
  period: number;
  /** Fewest and most bubbles in a burst, and the longest a burst lasts in seconds. */
  burst: readonly [number, number];
  burstSeconds: number;
  /** Share of bursts that a big bubble leads. */
  bigShare: number;
  /** Share of the other bubbles that are medium, not small. */
  mediumShare: number;
  /** How much thicker and thinner the bursts come as the surges go by, 0 (evenly) to 1; `surges` a period. */
  surge: number;
  surges: number;
};

const RHYTHMS: Record<BubbleRhythm, Rhythm> = {
  vent: { period: 29, burst: [16, 34], burstSeconds: 0.3, bigShare: 0.55, mediumShare: 0.4, surge: 0.4, surges: 7 },
  lazy: { period: 37, burst: [7, 12], burstSeconds: 0.6, bigShare: 0.65, mediumShare: 0.3, surge: 0, surges: 0 },
  blip: { period: 23, burst: [1, 2], burstSeconds: 0.25, bigShare: 0.15, mediumShare: 0.5, surge: 0, surges: 0 },
};

/** Diameters in metres and rise speeds in metres per second, least and most. */
const SMALL = { diameter: [0.002, 0.004], speed: [0.18, 0.22] } as const;
const MEDIUM = { diameter: [0.005, 0.008], speed: [0.23, 0.27] } as const;
const BIG = { diameter: [0.01, 0.016], speed: [0.28, 0.32] } as const;

/** How far a small bubble, the one that wobbles most, strays to each side of its path at the surface, in metres. */
export const SMALL_WOBBLE = 0.007;
/** How far a whole column meanders where it reaches the surface, as a share of its radius. */
export const SWAY_SHARE = 0.45;
/** Radians by which each column's meander is out of step with the one before it in the schedule. */
export const SWAY_PHASE = 2.4;
/** The meander's waves per metre of height and radians per second, along x and along z. */
export const SWAY_X = { waves: 13, rate: 1.6 } as const;
export const SWAY_Z = { waves: 9, rate: 1.1 } as const;

/** The bubbles of each source, in the order of `sources`. */
export function bubbleSchedule(d: TankDims, sources: readonly BubbleSource[]): BubbleColumn[] {
  return sources.map((source, number) => {
    const random = createRng(SCHEDULE_SEED + number);
    const rhythm = RHYTHMS[source.rhythm];
    const [fewest, most] = rhythm.burst;
    const bubbles: Bubble[] = [];

    const add = (birth: number, size: typeof SMALL | typeof MEDIUM | typeof BIG) => {
      const share = random();
      const radius = (size.diameter[0] + (size.diameter[1] - size.diameter[0]) * share) / 2;
      const speed = size.speed[0] + (size.speed[1] - size.speed[0]) * share;
      const angle = random() * Math.PI * 2;
      const out = Math.sqrt(random());
      bubbles.push({
        birth: birth % rhythm.period,
        duration: (d.waterHeight - radius - source.y) / speed,
        radius,
        speed,
        outX: Math.cos(angle) * out,
        outZ: Math.sin(angle) * out,
        phase: random() * Math.PI * 2,
      });
    };

    // Bursts come as often as gives about `rate` bubbles a second, unevenly spaced, and closer together in a surge.
    const meanGap = (fewest + most) / 2 / source.rate;
    const surging = (at: number) => 1 + rhythm.surge * Math.sin((Math.PI * 2 * rhythm.surges * at) / rhythm.period);
    for (let at = meanGap * random(); at < rhythm.period; at += (meanGap * (0.25 + 1.5 * random())) / surging(at)) {
      const count = fewest + Math.floor((most - fewest + 1) * random());
      const big = random() < rhythm.bigShare;
      if (big) add(at, BIG);
      for (let i = big ? 1 : 0; i < count; i++) {
        add(at + rhythm.burstSeconds * random(), random() < rhythm.mediumShare ? MEDIUM : SMALL);
      }
    }
    return { source, period: rhythm.period, bubbles };
  });
}

/**
 * A column widens from its mouth to its spread as the share of the way up the framed height to this power, and
 * keeps its spread on the way from there to the surface.
 */
export const COLUMN_WIDENING = 0.8;

/**
 * The most a bubble of `source` can be to each side of it, `share` of the way up the framed height (0 to 1): its place in the column,
 * the column's meander and its own wobble.
 */
export function columnReach(source: BubbleSource, share: number): number {
  const radius = source.mouth + (source.spread - source.mouth) * share ** COLUMN_WIDENING;
  return radius + source.spread * SWAY_SHARE * share + SMALL_WOBBLE * (share * 0.8 + 0.2);
}

/**
 * Sets `target` to the world (x, z) where `bubble` breaks the surface at `time`: its place in the column and the
 * column's meander, as the drawing has them. Its own wobble, a few millimetres, is left out. `number` is the
 * column's place in the schedule.
 */
export function arrivalPoint(
  target: { set(x: number, z: number): unknown },
  d: TankDims,
  { source }: BubbleColumn,
  number: number,
  bubble: Bubble,
  time: number,
): void {
  const height = d.waterHeight - bubble.radius;
  const phase = number * SWAY_PHASE;
  const sway = source.spread * SWAY_SHARE;
  target.set(
    source.x + bubble.outX * source.spread + sway * Math.sin(height * SWAY_X.waves - time * SWAY_X.rate + phase),
    source.z + bubble.outZ * source.spread + sway * Math.sin(height * SWAY_Z.waves - time * SWAY_Z.rate + phase * 3),
  );
}

/**
 * Follows the bubbles of at least `fromRadius` metres to the surface. The returned function, called with a time
 * that never goes back, calls `arrive` once for each that has got there since the last call, in the order they
 * did in its column, with the time `due` at which it did. It allocates nothing. What got there by the time
 * `from` is not told.
 */
export function createArrivals(
  columns: readonly BubbleColumn[],
  fromRadius: number,
  arrive: (bubble: Bubble, column: BubbleColumn, number: number, due: number) => void,
  from?: number,
): (time: number) => void {
  const queues = columns
    .map((column, number) => ({
      column,
      number,
      /** By the time in the column's period at which each reaches the surface. */
      arrivals: column.bubbles
        .filter((bubble) => bubble.radius >= fromRadius)
        .map((bubble) => ({ bubble, at: (bubble.birth + bubble.duration) % column.period }))
        .sort((a, b) => a.at - b.at),
      /** How many have arrived, counting on through every period. */
      arrived: 0,
    }))
    .filter(({ arrivals }) => arrivals.length > 0);
  if (from !== undefined) {
    for (const queue of queues) {
      const periods = Math.floor(from / queue.column.period);
      const into = from - periods * queue.column.period;
      queue.arrived = periods * queue.arrivals.length + queue.arrivals.filter(({ at }) => at <= into).length;
    }
  }
  return (time) => {
    for (const queue of queues) {
      const { column, number, arrivals } = queue;
      for (;;) {
        const { bubble, at } = arrivals[queue.arrived % arrivals.length]!;
        const due = Math.floor(queue.arrived / arrivals.length) * column.period + at;
        if (due > time) break;
        queue.arrived++;
        arrive(bubble, column, number, due);
      }
    }
  };
}

/**
 * Seconds before a bubble leaves and after it bursts for which it still counts as rising: the shader works out its
 * age in 32-bit floats, and must never have it where the pool does not.
 */
const RISING_MARGIN = 0.002;

/**
 * Whether `bubble` may be on its way up, `clock` seconds into its column's `period`: the rest of the time it shows
 * nothing and is not drawn.
 */
export function isRising(bubble: Bubble, period: number, clock: number): boolean {
  const age = (clock + period - bubble.birth) % period;
  return age <= bubble.duration + RISING_MARGIN || age >= period - RISING_MARGIN;
}

/** The most bubbles of the column that are rising at once, at any time of its period. */
export function mostRising({ period, bubbles }: BubbleColumn): number {
  // Each bubble's stretch of the period, as a step up where it starts and down where it ends.
  const steps: { at: number; by: 1 | -1 }[] = [];
  let rising = 0;
  for (const { birth, duration } of bubbles) {
    const start = (birth - RISING_MARGIN + period) % period;
    const end = (birth + duration + RISING_MARGIN) % period;
    steps.push({ at: start, by: 1 }, { at: end, by: -1 });
    // One that runs over the period's end is already rising as it begins.
    if (end < start) rising++;
  }
  // Where one ends as another starts, the start counts first.
  steps.sort((a, b) => a.at - b.at || b.by - a.by);
  let most = rising;
  for (const { by } of steps) most = Math.max(most, (rising += by));
  return most;
}
