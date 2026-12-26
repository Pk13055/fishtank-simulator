// The food: pellets that sink from the surface, come to rest and fade if nobody eats them. A pool made once.
import { stoneTop } from './footprint';
import { groundHeight, type Placement } from './layout';
import type { TankDims } from './tank';

export type Pellet = {
  /** Whether there is a pellet in this place of the pool. The rest is only of meaning while there is. */
  live: boolean;
  /** Its own number, which no later pellet in the same place has. */
  id: number;
  x: number;
  y: number;
  z: number;
  /** Where it was, and how large, before the last step. */
  beforeX: number;
  beforeY: number;
  beforeZ: number;
  sizeBefore: number;
  /** Radius now, metres; it shrinks to nothing as it fades. */
  size: number;
  /** m/s it is sinking at; 0 at rest. */
  sink: number;
  resting: boolean;
  /** Seconds it has lain. */
  rested: number;
  /** Radians, the way it lies. */
  turn: number;
};

export type Food = {
  pellets: readonly Pellet[];
  /** How many there are now, and how many pinches there have been. */
  live: number;
  drops: number;
  /** Drops a pinch on the surface over (`x`, `z`) and returns how many pellets it has: none when there is no room. */
  drop(x: number, z: number): number;
  step(dt: number): void;
  /** Draws pellet `i` toward a mouth by up to `most` metres and returns how far it still is. */
  draw(i: number, x: number, y: number, z: number, most: number): number;
  eat(i: number): void;
};

export const MAX_PELLETS = 64;
const PINCH = [6, 8] as const;
/** Metres round the point that a pinch falls in. */
const PINCH_RADIUS = 0.03;
const RADIUS = [0.0019, 0.0028] as const;
/** m/s: it falls in briskly, out of sight above the picture, and slows as it soaks, so that fish can catch it. */
const SINK_ABOVE = 0.062;
const SINK_IN_VIEW = 0.03;
/** Metres below the picture's top by which it has slowed, from as far above it. */
const SLOWED_BY = 0.05;
/** The fastest it drifts away from the others, and how far and fast it sways: m/s, metres, rad/s. */
const DRIFT = 0.005;
const SWAY = 0.006;
const SWAY_RATE = 1.3;
/** Metres kept off the glass. */
const FROM_GLASS = 0.012;
/** Seconds it lies before it fades, give or take a few, and that fading takes. */
const LIES_SECONDS = 58;
const LIES_SPREAD = 6;
const FADE_SECONDS = 4;

/** Where food comes to rest: the gravel, the stone of the `props` and the rounded tops of the `rocks`. */
export function foodBed(
  d: TankDims,
  props: readonly Placement[],
  rocks: readonly Placement[],
): (x: number, z: number) => number {
  const stones = props.filter((p) => p.id !== 'plant');
  return (x, z) => {
    const ground = groundHeight(x, z, d);
    let top = ground;
    for (let i = 0; i < stones.length; i++) top = Math.max(top, stoneTop(stones[i]!, d, x, z));
    for (let i = 0; i < rocks.length; i++) {
      const rock = rocks[i]!;
      const out = Math.hypot(x - rock.x, z - rock.z) / rock.radius;
      if (out < 1) top = Math.max(top, ground + rock.height * 0.9 * Math.sqrt(1 - out * out));
    }
    return top;
  };
}

/** `bedAt` is the height of what a pellet comes to rest on. Nothing is drawn from `rng` but by `drop`. */
export function createFood(d: TankDims, rng: () => number, bedAt: (x: number, z: number) => number): Food {
  const between = (low: number, high: number) => low + (high - low) * rng();
  const pellets: Pellet[] = Array.from({ length: MAX_PELLETS }, () => ({
    live: false, id: 0, x: 0, y: 0, z: 0, beforeX: 0, beforeY: 0, beforeZ: 0, sizeBefore: 0, size: 0, sink: 0,
    resting: false, rested: 0, turn: 0,
  }));
  /** What does not change of each: its full size, pace, drift, sway and patience. */
  const full = new Float64Array(MAX_PELLETS), pace = new Float64Array(MAX_PELLETS);
  const driftX = new Float64Array(MAX_PELLETS), driftZ = new Float64Array(MAX_PELLETS);
  const phase = new Float64Array(MAX_PELLETS), lies = new Float64Array(MAX_PELLETS), age = new Float64Array(MAX_PELLETS);
  let ids = 0;
  const sideX = d.width / 2 - FROM_GLASS, sideZ = d.depth / 2 - FROM_GLASS;

  /** The place in the pool of the pellet that has lain longest, or -1 if none lies. */
  function oldest(): number {
    let found = -1;
    for (let i = 0; i < MAX_PELLETS; i++) {
      const p = pellets[i]!;
      if (p.live && p.resting && (found < 0 || p.rested > pellets[found]!.rested)) found = i;
    }
    return found;
  }

  const food: Food = {
    pellets,
    live: 0,
    drops: 0,
    drop(x, z) {
      const wanted = Math.floor(between(PINCH[0], PINCH[1] + 1));
      let room = MAX_PELLETS - food.live;
      for (let i = 0; i < MAX_PELLETS; i++) if (pellets[i]!.live && pellets[i]!.resting) room++;
      if (room < wanted) return 0;
      while (food.live + wanted > MAX_PELLETS) food.eat(oldest());
      food.drops++;
      for (let n = 0, i = 0; n < wanted; i++) {
        const p = pellets[i]!;
        if (p.live) continue;
        const about = between(0, 2 * Math.PI), out = PINCH_RADIUS * Math.sqrt(rng());
        p.live = true;
        p.id = ++ids;
        p.x = p.beforeX = Math.min(sideX, Math.max(-sideX, x + Math.cos(about) * out));
        p.z = p.beforeZ = Math.min(sideZ, Math.max(-sideZ, z + Math.sin(about) * out));
        p.y = p.beforeY = d.waterHeight - between(0, 0.02);
        p.size = p.sizeBefore = full[i] = between(RADIUS[0], RADIUS[1]);
        p.resting = false;
        p.rested = 0;
        p.turn = between(0, 2 * Math.PI);
        pace[i] = between(0.9, 1.1);
        p.sink = SINK_ABOVE * pace[i]!;
        // Outward from the middle of the pinch, so that it opens.
        const drift = between(0.3, 1) * DRIFT;
        driftX[i] = Math.cos(about) * drift;
        driftZ[i] = Math.sin(about) * drift;
        phase[i] = between(0, 2 * Math.PI);
        lies[i] = LIES_SECONDS + between(0, LIES_SPREAD);
        age[i] = 0;
        food.live++;
        n++;
      }
      return wanted;
    },
    step(dt) {
      if (food.live === 0) return;
      for (let i = 0; i < MAX_PELLETS; i++) {
        const p = pellets[i]!;
        if (!p.live) continue;
        p.beforeX = p.x;
        p.beforeY = p.y;
        p.beforeZ = p.z;
        p.sizeBefore = p.size;
        if (p.resting) {
          p.rested += dt;
          if (p.rested <= lies[i]!) continue;
          p.size = full[i]! * Math.max(0, 1 - (p.rested - lies[i]!) / FADE_SECONDS);
          if (p.size === 0) food.eat(i);
          continue;
        }
        age[i] = age[i]! + dt;
        const above = Math.min(1, Math.max(0, (p.y - d.framedHeight + SLOWED_BY) / (2 * SLOWED_BY)));
        p.sink = (SINK_IN_VIEW + (SINK_ABOVE - SINK_IN_VIEW) * above) * pace[i]!;
        const sway = SWAY * SWAY_RATE * Math.cos(age[i]! * SWAY_RATE + phase[i]!);
        const swayZ = SWAY * SWAY_RATE * Math.sin(age[i]! * SWAY_RATE * 0.8 + phase[i]!);
        const x = Math.min(sideX, Math.max(-sideX, p.x + (driftX[i]! + sway) * dt));
        const z = Math.min(sideZ, Math.max(-sideZ, p.z + (driftZ[i]! + swayZ) * dt));
        const y = p.y - p.sink * dt;
        const bed = bedAt(x, z) + p.size;
        // Swayed against a steep side it slides down along it, and does not hop up onto it.
        if (bed <= p.y) {
          p.x = x;
          p.z = z;
        }
        p.y = Math.max(y, bed <= p.y ? bed : bedAt(p.x, p.z) + p.size);
        if (p.y > y) {
          p.resting = true;
          p.sink = 0;
        }
      }
    },
    draw(i, x, y, z, most) {
      const p = pellets[i]!;
      const dx = x - p.x, dy = y - p.y, dz = z - p.z;
      const far = Math.hypot(dx, dy, dz);
      const share = far > most ? most / far : 1;
      p.x += dx * share;
      p.y += dy * share;
      p.z += dz * share;
      return far > most ? far - most : 0;
    },
    eat(i) {
      if (!pellets[i]!.live) return;
      pellets[i]!.live = false;
      food.live--;
    },
  };
  return food;
}
