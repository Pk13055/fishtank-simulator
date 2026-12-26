// How the fish take food: one drive for all, with each species' numbers, laid over what its style wants. It only
// changes the `Wish`, so glass, decor and other fish are still `fishSteering.ts`'s to judge. It draws nothing from
// the seeded generator, and with no food in the water it changes nothing at all.
import type { Reactions } from './fishCursor';
import type { Wish } from './fishDrives';
import { clamp } from './fishMath';
import type { FishSpec, FishState } from './fishMotion';
import { MAX_PITCH, type Water } from './fishSteering';
import type { Food, Pellet } from './food';

export type FeedingManner = {
  /**
   * Where it takes food: `falling` from the water, `anywhere` off the gravel too, `low` only what has come down to
   * it, and `passing` only what sinks past its mouth, without going after it.
   */
  takes: 'falling' | 'anywhere' | 'low' | 'passing';
  /** Seconds after a splash before it heeds it, give or take. */
  delay: number;
  /** m/s it goes for a pellet at. */
  speed: number;
  /** Seconds between one pellet and going for the next, give or take. */
  pause: number;
  /** Height at which it waits for the food, as a fraction of the tank's; as high as it may go if not given. */
  waits?: number;
};

/** A pellet this near its mouth, in metres and in body lengths on top, is sucked in, at this many m/s. */
const BITE = 0.012;
const BITE_LENGTHS = 0.1;
const SUCTION = 0.16;
/** Seconds a fish goes for one pellet before it lets it be. */
const PATIENCE = 7;
const PATIENCE_AT_REST = 14;
/** Pellets a fish remembers having let be. */
const LET_BE = 6;
/** Metres round the food that fish wait in, and how much farther off one that has just eaten draws back. */
const RING = [0.05, 0.17] as const;
const RING_BACK = 0.07;
/** Metres above its floor within which food has come down to a fish that feeds low. */
const LOW = 0.07;
/** The most a fish looks ahead along a sinking pellet's fall, s. */
const LEAD = 1.5;
/** m/s the fins help a feeding fish along. */
const SCULL = 0.024;
/** m/s it backs off at from a pellet under its chin. */
const BACK = 0.03;
/** Metres of the height of the water that a kind which waits high is spread over, so that what one misses the next has. */
const COLUMN = 0.3;
/** Seconds in which a fish that the food has sunk past crosses under it, as it swims down after it. */
const CROSSING = 2.5;
/**
 * A fish this much longer than another takes a pellet that one is after, once it is this near it, and the smaller one
 * then leaves it this much water round its pellet, metres.
 */
const BIGGER = 1.6;
const NEAR = 0.1;
const ROOM = 0.09;
/** The steepest a fish dives after food, as a slope. */
const DIVE = 0.36;
/** 1/s: the fins carry a fish toward a limit of its water at no more than this times its distance from it. */
const EASE_OFF = 2.5;
/** Seconds ahead that they stop for decor. */
const AHEAD = 0.5;
/** Ways round a pellet on the gravel that are tried to stand at. */
const STANCES = 8;
/** A turn from one fish's waiting place to the next's, which spreads any number of them evenly. */
const GOLDEN = 2.399963;

/** A number in [0, 1) that is fish `k`'s own, so that no two act in the same instant. */
const own = (k: number, trait: number) => {
  const x = Math.sin((k + 1) * 45.1642 + trait * 94.673) * 28001.8384;
  return x - Math.floor(x);
};

export type Feeding = ReturnType<typeof createFeeding>;

/** `busy` is written here, 1 for each fish that is feeding, and read by the reactions to the cursor. */
export function createFeeding(
  specs: FishSpec[],
  water: Water,
  fish: FishState[],
  food: Food,
  reactions: Reactions,
  busy: Uint8Array,
) {
  const count = specs.length;
  /** The place in the food's pool of the pellet each fish is after, or -1, and that pellet's own number. */
  const claims = new Int16Array(count).fill(-1);
  const claimed = new Int32Array(count);
  const chase = new Float64Array(count);
  /** Whether it has found where to stand by a pellet that lies still. */
  const settled = new Uint8Array(count);
  /** Seconds until it heeds the food, and until it goes for another pellet. */
  const wait = new Float64Array(count), pause = new Float64Array(count);
  const eaten = new Int32Array(count);
  const letBe = new Int32Array(count * LET_BE);
  const letBeNext = new Uint8Array(count);
  /** Where a fish stands to take its pellet off the gravel. */
  const standX = new Float64Array(count), standY = new Float64Array(count), standZ = new Float64Array(count);
  /** The top and the middle of the food still sinking, how much there is, and the seconds there has been any. */
  let highest = 0, midX = 0, midY = 0, midZ = 0, sinking = 0, time = 0, drops = food.drops;
  let any = false;
  const stand = { x: 0, y: 0, z: 0 };

  function forget(k: number): void {
    claims[k] = -1;
    chase[k] = 0;
    settled[k] = 0;
  }

  function giveUp(k: number): void {
    letBe[k * LET_BE + letBeNext[k]!] = claimed[k]!;
    letBeNext[k] = (letBeNext[k]! + 1) % LET_BE;
    forget(k);
  }

  /** Once a step, before any fish feeds. */
  function advance(dt: number): void {
    if (food.live === 0) {
      if (any) {
        for (let k = 0; k < count; k++) {
          forget(k);
          busy[k] = 0;
          pause[k] = 0;
        }
        any = false;
      }
      drops = food.drops;
      return;
    }
    if (!any) {
      any = true;
      time = 0;
      for (let k = 0; k < count; k++) wait[k] = (specs[k]!.feeding?.delay ?? 0) * (0.6 + 0.8 * own(k, 1));
    }
    time += dt;
    if (food.drops !== drops) {
      drops = food.drops;
      // A new splash draws those who had turned away.
      for (let k = 0; k < count; k++) if (!busy[k]) wait[k] = Math.min(wait[k]!, 0.4 * (specs[k]!.feeding?.delay ?? 0));
    }
    midX = midY = midZ = sinking = 0;
    highest = 0;
    for (let i = 0; i < food.pellets.length; i++) {
      const p = food.pellets[i]!;
      if (!p.live || p.resting) continue;
      midX += p.x;
      midY += p.y;
      midZ += p.z;
      highest = Math.max(highest, p.y);
      sinking++;
    }
    if (sinking > 0) {
      midX /= sinking;
      midY /= sinking;
      midZ /= sinking;
    }
    for (let k = 0; k < count; k++) {
      wait[k] = Math.max(0, wait[k]! - dt);
      pause[k] = Math.max(0, pause[k]! - dt);
      const p = claims[k]! >= 0 ? food.pellets[claims[k]!]! : null;
      if (p && (!p.live || p.id !== claimed[k])) forget(k);
    }
  }

  const half = (k: number) => water.length[k]! / 2;
  const tiltOf = (k: number) => specs[k]!.maxTilt ?? MAX_PITCH;
  const biteOf = (k: number) => BITE + BITE_LENGTHS * water.length[k]!;

  /**
   * Sets `stand` to where fish `k`, tilted down, has its mouth at the resting pellet `p`: from the side it is on if
   * it can, and else from the next way round; false if there is none.
   */
  function standBy(k: number, p: Pellet): boolean {
    const f = fish[k]!, tilt = tiltOf(k);
    const out = Math.cos(tilt) * half(k), up = Math.sin(tilt) * half(k);
    const from = Math.atan2(f.z - p.z, f.x - p.x);
    for (let n = 0; n < STANCES; n++) {
      const way = from + (Math.ceil(n / 2) * (n % 2 ? 1 : -1) * 2 * Math.PI) / STANCES;
      const x = p.x + Math.cos(way) * out, z = p.z + Math.sin(way) * out;
      if (Math.abs(z) > water.halfDepth[k]! || Math.abs(x) > water.halfWidthAt(k, z)) continue;
      const y = Math.max(water.floorAt(k, x, z) + 0.002, p.y + up);
      // Held off the gravel by its own body it may not get its mouth down there.
      if (y - up - p.y > biteOf(k) * 0.8 || y > water.ceilingAt(k, z) || !water.isOpen(k, x, y, z)) continue;
      stand.x = x;
      stand.y = y;
      stand.z = z;
      return true;
    }
    return false;
  }

  /** Whether fish `k` can get at the sinking pellet `p` where it is now. */
  function inReach(k: number, p: Pellet): boolean {
    return (
      p.y < water.ceilingAt(k, p.z) + half(k) * 0.4 &&
      p.y > water.floorAt(k, p.x, p.z) - half(k) * 0.3 &&
      Math.abs(p.x) < water.halfWidthAt(k, p.z) + half(k) * 0.6 &&
      Math.abs(p.z) < water.halfDepth[k]! + half(k) * 0.6 &&
      water.isOpen(k, p.x, p.y, p.z)
    );
  }

  const isNear = (k: number, p: Pellet) =>
    Math.hypot(p.x - fish[k]!.x, p.y - fish[k]!.y, p.z - fish[k]!.z) < NEAR + half(k);

  /** Whether pellet `i` is fish `k`'s to take: no fish its size is after it, nor a bigger one after one close by. */
  function isFree(k: number, i: number): boolean {
    const p = food.pellets[i]!;
    for (let n = 0; n < count; n++) {
      if (n === k || claims[n]! < 0) continue;
      if (claims[n] === i) {
        if (water.length[k]! < BIGGER * water.length[n]! || !isNear(k, p)) return false;
      } else if (water.length[n]! > BIGGER * water.length[k]!) {
        const other = food.pellets[claims[n]!]!;
        if (isNear(n, other) && Math.hypot(p.x - other.x, p.y - other.y, p.z - other.z) < ROOM) return false;
      }
    }
    return true;
  }

  /** Claims for fish `k` the pellet it can best get at, that no other is after. */
  function choose(k: number): void {
    const f = fish[k]!, manner = specs[k]!.feeding!, glides = (specs[k]!.style ?? 'glide') === 'glide';
    let best = Infinity, found = -1;
    for (let i = 0; i < food.pellets.length; i++) {
      const p = food.pellets[i]!;
      if (!p.live) continue;
      if (p.resting ? manner.takes === 'falling' : !inReach(k, p)) continue;
      if (manner.takes === 'low' && p.y > water.floorAt(k, p.x, p.z) + LOW) continue;
      const flat = Math.hypot(p.x - f.x, p.z - f.z);
      // It would sink away under it: the fins can only just keep up with it.
      const fall = glides ? (p.sink * flat) / manner.speed : 0;
      if (!p.resting && f.y - p.y + fall > DIVE * flat + biteOf(k)) continue;
      let free = isFree(k, i);
      for (let n = 0; n < LET_BE && free; n++) free = letBe[k * LET_BE + n] !== p.id;
      if (!free) continue;
      const far = flat + 1.5 * Math.abs(p.y - f.y);
      if (far < best) {
        best = far;
        found = i;
      }
    }
    if (found < 0) return;
    const p = food.pellets[found]!;
    for (let n = 0; n < count; n++) if (claims[n] === found) forget(n);
    claims[k] = found;
    claimed[k] = p.id;
    chase[k] = 0;
    settled[k] = 0;
  }

  /** Finds fish `k` its stand by the pellet it is after, now that that lies still, or lets it be. */
  function settle(k: number, p: Pellet): void {
    if (specs[k]!.feeding!.takes === 'falling' || !standBy(k, p)) return giveUp(k);
    settled[k] = 1;
    standX[k] = stand.x;
    standY[k] = stand.y;
    standZ[k] = stand.z;
  }

  /** Sucks in pellet `i` if it is at the mouth of fish `k`; true while it does. */
  function bite(k: number, i: number, dt: number): boolean {
    const f = fish[k]!, p = food.pellets[i]!;
    const level = Math.cos(f.pitch) * half(k);
    const x = f.x + Math.cos(f.yaw) * level, y = f.y + Math.sin(f.pitch) * half(k), z = f.z - Math.sin(f.yaw) * level;
    if (Math.hypot(p.x - x, p.y - y, p.z - z) > biteOf(k)) return false;
    if (food.draw(i, x, y, z, (SUCTION + Math.abs(f.speed)) * dt) === 0) {
      food.eat(i);
      eaten[k] = eaten[k]! + 1;
      forget(k);
      pause[k] = specs[k]!.feeding!.pause * (0.6 + 0.8 * own(k, 2 + (eaten[k]! % 7)));
    }
    return true;
  }

  /** Swims `wish` to (`x`, `y`, `z`), and there faces (`lookX`, `lookZ`), tilted by `tilt`. */
  function goTo(
    k: number, wish: Wish, x: number, y: number, z: number, speed: number, lookX: number, lookZ: number, tilt: number,
  ): void {
    const f = fish[k]!;
    const dx = x - f.x, dy = y - f.y, dz = z - f.z, flat = Math.hypot(dx, dz);
    wish.driftX = clamp(dx * 1.2, SCULL * 0.7);
    wish.driftY = clamp(dy * 1.2, SCULL);
    wish.driftZ = clamp(dz * 1.2, SCULL * 0.7);
    if (flat > Math.max(0.025, half(k) * 0.6)) {
      wish.steer = true;
      wish.yaw = Math.atan2(-dz, dx);
      wish.pitch = Math.atan2(dy, Math.max(flat, 0.05));
      wish.speed = Math.min(speed, 0.01 + flat * 1.2);
      wish.slowInTurns = 0.7;
      wish.look = Math.max(water.length[k]!, Math.min(0.2, flat));
      return;
    }
    wish.steer = false;
    wish.yaw = Math.hypot(lookX - f.x, lookZ - f.z) > 0.012 ? Math.atan2(f.z - lookZ, lookX - f.x) : f.yaw;
    wish.pitch = tilt;
    wish.speed = clamp((dx * Math.cos(f.yaw) - dz * Math.sin(f.yaw)) * 0.8, 0.01);
  }

  /** After the sinking pellet `p`: to where it will be by the time the fish is there. */
  function pursue(k: number, wish: Wish, p: Pellet): void {
    const f = fish[k]!, spec = specs[k]!, speed = spec.feeding!.speed;
    const away = Math.hypot(p.x - f.x, p.y - f.y, p.z - f.z);
    const y = p.y - p.sink * Math.min(LEAD, Math.max(0, away - half(k)) / speed);
    const dx = p.x - f.x, dy = y - f.y, dz = p.z - f.z, flat = Math.hypot(dx, dz);
    const bearing = flat > 0.008 ? Math.atan2(-dz, dx) : f.yaw;
    const off = Math.abs(Math.atan2(Math.sin(bearing - f.yaw), Math.cos(bearing - f.yaw)));
    wish.steer = true;
    wish.yaw = bearing;
    wish.pitch = clamp(Math.atan2(dy, Math.max(flat, half(k))), MAX_PITCH);
    wish.speed = speed;
    wish.slowInTurns = spec.style === 'cruise' ? 0.45 : 0.85;
    wish.look = Math.max(half(k), Math.min(0.2, away));
    // The fins bring the mouth the rest of the way: up, down and across.
    const level = half(k);
    wish.driftX = clamp((dx - Math.cos(f.yaw) * level) * 1.5, SCULL);
    wish.driftY = clamp(dy * 1.5, SCULL * 1.4);
    wish.driftZ = clamp((dz + Math.sin(f.yaw) * level) * 1.5, SCULL);
    if (flat < water.length[k]! * 0.8 && spec.style !== 'cruise') {
      // Close by: round on the spot, and forward or back until the mouth is at it, rather than in circles about it.
      wish.steer = false;
      wish.speed = Math.max(-BACK, Math.min(speed * 0.7, off < 1.2 ? (flat * Math.cos(off) - level * 0.95) * 2.5 : 0));
    }
  }

  /** Waits about the food, each fish in a place of its own, looking to it. */
  function gather(k: number, wish: Wish): void {
    const spec = specs[k]!, low = spec.feeding!.takes === 'low', waits = spec.feeding!.waits;
    // The cruisers cannot hang still: they circle.
    let about = k * GOLDEN + (spec.style === 'cruise' ? time * 1.1 : 0);
    const out =
      spec.style === 'cruise'
        ? 0.2
        : RING[0] + (RING[1] - RING[0]) * own(k, 3) + water.length[k]! * 0.4 + (pause[k]! > 0 ? RING_BACK : 0);
    // Sunk past it: down after it in long slants.
    if (!low && highest < fish[k]!.y - 0.03 && Math.floor(time / CROSSING) % 2) about += Math.PI;
    let x = 0, y = 0, z = 0;
    // Where something stands in its place, the next one round.
    for (let n = 0; n < STANCES; n++, about += (2 * Math.PI) / STANCES) {
      z = clamp(midZ + Math.sin(about) * out * 0.8, water.halfDepth[k]! - 0.005);
      x = clamp(midX + Math.cos(about) * out, water.halfWidthAt(k, z) - 0.005);
      const floor = water.floorAt(k, x, z) + 0.012, top = water.ceilingAt(k, z) - 0.015;
      const level = waits === undefined ? top - COLUMN * own(k, 4) : Math.min(top, waits * water.d.framedHeight);
      // Down with the food as it sinks.
      y = low ? floor : Math.max(floor, Math.min(level, highest - 0.03));
      if (water.isOpen(k, x, y, z)) break;
    }
    goTo(k, wish, x, y, z, spec.feeding!.speed, midX, midZ, low || midY < y ? 0 : Math.min(0.3, tiltOf(k)));
  }

  /** The proud one: turns to look, and takes what comes to its mouth. */
  function watch(k: number, dt: number, wish: Wish): boolean {
    if (claims[k]! < 0 && pause[k] === 0) {
      for (let i = 0; i < food.pellets.length; i++) {
        const p = food.pellets[i]!;
        if (!p.live || p.resting) continue;
        if (!isFree(k, i) || !bite(k, i, dt)) continue;
        if (p.live) {
          claims[k] = i;
          claimed[k] = p.id;
          chase[k] = 0;
        }
        break;
      }
    } else if (claims[k]! >= 0 && !bite(k, claims[k]!, dt)) forget(k);
    if (sinking === 0) return false;
    const f = fish[k]!, dx = midX - f.x, dz = midZ - f.z, flat = Math.hypot(dx, dz);
    if (flat < 0.03) return false;
    wish.steer = false;
    wish.yaw = Math.atan2(-dz, dx);
    wish.pitch = clamp(Math.atan2(midY - f.y, flat), tiltOf(k));
    wish.speed = 0;
    wish.driftX = wish.driftY = wish.driftZ = 0;
    return true;
  }

  /** Eases what the fins do off toward the glass, floor and ceiling, where they would be stopped in one step. */
  function soften(k: number, wish: Wish): void {
    const f = fish[k]!;
    const within = (drift: number, back: number, on: number) =>
      Math.min(Math.max(0, on * EASE_OFF), Math.max(-Math.max(0, back * EASE_OFF), drift));
    const side = water.halfWidthAt(k, f.z), deep = water.halfDepth[k]!;
    wish.driftX = within(wish.driftX, side + f.x, side - f.x);
    wish.driftZ = within(wish.driftZ, deep + f.z, deep - f.z);
    wish.driftY = within(wish.driftY, f.y - water.floorAt(k, f.x, f.z), water.ceilingAt(k, f.z) - f.y);
    if (!water.isOpen(k, f.x + wish.driftX * AHEAD, f.y + wish.driftY * AHEAD, f.z + wish.driftZ * AHEAD)) {
      wish.driftX = wish.driftZ = 0;
      wish.driftY = Math.max(0, wish.driftY);
    }
  }

  /** Lays fish `k`'s feeding over `wish`; false, and nothing done, when it has none to do. */
  function feed(k: number, dt: number, wish: Wish): boolean {
    const spec = specs[k]!, manner = spec.feeding;
    if (!any || !manner || food.live === 0 || wait[k]! > 0) return false;
    if (reactions.frightened(k)) {
      forget(k);
      busy[k] = 0;
      return false;
    }
    busy[k] = 0;
    if (manner.takes === 'passing') {
      if (!watch(k, dt, wish)) return false;
      busy[k] = 1;
      return true;
    }
    if (claims[k]! < 0 && pause[k] === 0) choose(k);
    if (claims[k]! < 0 && sinking === 0) return false;
    busy[k] = 1;
    reactions.comeOut(k);
    wish.turn = 1;
    wish.beat = 1;
    wish.slowInTurns = 0;
    wish.acceleration = spec.style === 'cruise' ? 0.25 : 0.12;
    if (claims[k]! < 0) {
      gather(k, wish);
      soften(k, wish);
      return true;
    }
    const i = claims[k]!, p = food.pellets[i]!;
    chase[k] = chase[k]! + dt;
    if (p.resting && !settled[k]) settle(k, p);
    if (claims[k]! >= 0 && !bite(k, i, dt)) {
      if (chase[k]! > (settled[k] ? PATIENCE_AT_REST : PATIENCE)) giveUp(k);
      // Sunk in among the decor, or down to the gravel, where it may be had once it lies.
      else if (!p.resting && !inReach(k, p)) forget(k);
    }
    if (settled[k]) {
      goTo(k, wish, standX[k]!, standY[k]!, standZ[k]!, manner.speed, p.x, p.z, -tiltOf(k));
    } else pursue(k, wish, p);
    soften(k, wish);
    return true;
  }

  return { advance, feed, claims, eaten };
}
