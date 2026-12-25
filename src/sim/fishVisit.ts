// The hoverer and the forager: going from one thing to the next, looking at it or pecking under it.
import type { DriveContext } from './fishDrives';
import { angle, clamp } from './fishMath';
import { CLEARANCE, MAX_PITCH } from './fishSteering';
import { groundHeight } from './layout';

/** A visiting fish that has not arrived after this long goes elsewhere. */
const VISIT_TIMEOUT = 14;
const SPOT_TRIES = 14;
/** Seconds by each thing, for a style that names none. */
const LINGER = [3, 6] as const;
/** Before setting off, a visiting fish turns on the spot until it heads this close to its way (radians). */
const TURNED = 0.6;
/** A visiting fish that has been held still this long on its way goes elsewhere. */
const HELD_SECONDS = 3;

/** How much slower than its cruise a forager goes while it rows between darts. */
const ROW_PACE = 0.4;

export function createVisiting(tank: DriveContext) {
  const { specs, water, fish, intents, interests, wish, clock, rng, between, within, chooseWaypoint, burst } = tank;
  const { d } = water;

  /**
   * Somewhere to look at thing `t` from: beside it, or a little above it, in open water and clear of the other
   * fish. Writes the fish's target and returns how good the place is, or -1 if there is none.
   */
  function spotBy(k: number, t: number): number {
    const spec = specs[k]!, f = fish[k]!, intent = intents[k]!, thing = interests[t]!;
    const forage = spec.style === 'forage';
    // A hoverer looks mostly from the front, where the viewer is; a forager works all round, in among the rocks.
    const around = Math.PI / 2 + (forage ? between(-Math.PI, Math.PI) : between(-1.9, 1.9));
    const tilt = spec.maxTilt ?? MAX_PITCH;
    for (let out = 0.02; out < 0.34; out += 0.015) {
      const x = thing.x + Math.cos(around) * out, z = thing.z + Math.sin(around) * out;
      if (Math.abs(x) > water.halfWidthAt(k, z) || Math.abs(z) > water.halfDepth[k]!) return -1;
      const floor = water.floorAt(k, x, z);
      // A forager's nose reaches down to the gravel when it pecks.
      const wanted = forage
        ? groundHeight(x, z, d) + (water.length[k]! / 2) * Math.sin(tilt) + CLEARANCE * 1.4
        : thing.y + 0.012 + 0.04 * ((intent.quirk * 7) % 1);
      const y = Math.min(water.ceilingAt(k, z), Math.max(floor, wanted));
      // A little room beyond the least, so that arriving does not leave it pressed against the thing.
      if (!water.isOpen(k, x, y - 0.006, z)) continue;
      let clear = true;
      for (let i = 0; i < fish.length; i++) {
        if (i !== k && Math.hypot(x - fish[i]!.x, y - fish[i]!.y, z - fish[i]!.z) < water.gap(k, i) * 1.2) clear = false;
      }
      if (!clear) return -1;
      const distance = Math.hypot(x - f.x, y - f.y, z - f.z);
      const climb = distance > 0 ? Math.asin((y - f.y) / distance) : 0;
      const reachable = water.freeDistance(k, Math.atan2(f.z - z, x - f.x), climb, 0, true) >= distance - 0.01;
      intent.targetX = x;
      intent.targetY = y;
      intent.targetZ = z;
      // Near things first, but not the one it is at.
      return (reachable ? 2 : 0) + 1 - Math.min(1, Math.abs(distance - 0.25) * 2) - out * 3;
    }
    return -1;
  }

  /** Picks the next thing to go and look at, and where from. */
  function chooseSpot(k: number): void {
    const f = fish[k]!, intent = intents[k]!, spec = specs[k]!;
    let best = 0, bestX = f.x, bestY = f.y, bestZ = f.z, thing = -1;
    const top = spec.depthBand[1] * d.framedHeight;
    for (let attempt = 0; attempt < SPOT_TRIES && interests.length > 0; attempt++) {
      const t = Math.floor(rng() * interests.length);
      // A fish does not go far above the water it likes.
      if (t === intent.thing || (spec.style !== 'forage' && interests[t]!.y > top)) continue;
      const worth = spotBy(k, t) + 0.6 * rng();
      if (worth > best) {
        best = worth;
        thing = t;
        bestX = intent.targetX;
        bestY = intent.targetY;
        bestZ = intent.targetZ;
      }
    }
    intent.mode = 'go';
    intent.setOff = true;
    intent.heldSeconds = 0;
    intent.targetSeconds = VISIT_TIMEOUT;
    intent.pace = between(0.75, 1.15);
    if (thing < 0) {
      // Nothing to see: an open place to look around from.
      chooseWaypoint(k);
      intent.targetSeconds = VISIT_TIMEOUT;
      intent.thing = -1;
      return;
    }
    intent.thing = thing;
    intent.targetX = bestX;
    intent.targetY = bestY;
    intent.targetZ = bestZ;
  }

  /** Going from one thing to the next: the hoverer looks at each, the forager pecks under it. */
  function visit(k: number, dt: number): void {
    const spec = specs[k]!, f = fish[k]!, intent = intents[k]!;
    const forage = spec.style === 'forage';
    const length = water.length[k]!;
    const dx = intent.targetX - f.x, dy = intent.targetY - f.y, dz = intent.targetZ - f.z;
    const flat = Math.hypot(dx, dz), distance = Math.hypot(flat, dy);
    const bearing = flat > 1e-4 ? Math.atan2(-dz, dx) : f.yaw;
    intent.targetSeconds -= dt;
    wish.turn = 0.8;
    wish.look = Math.max(length, Math.min(length * 2.5, distance));
    wish.beat = forage ? 0 : 1;

    if (intent.mode === 'go') {
      if (distance < Math.max(0.02, length * 0.35)) {
        intent.mode = 'look';
        intent.targetSeconds = within(spec.linger ?? LINGER);
        intent.glanceSeconds = 0;
        return look(k, dt);
      }
      const held = Math.abs(f.speed) < 0.004 && Math.abs(intent.yawRate) < 0.2;
      intent.heldSeconds = held ? intent.heldSeconds + dt : 0;
      if (intent.targetSeconds <= 0 || intent.heldSeconds > HELD_SECONDS) chooseSpot(k);
      // Close by and with nothing in the way, the fins bring it the rest of the way without turning to it.
      const climb = Math.atan2(dy, Math.max(flat, 0.01));
      const near = flat < length * 1.2 && water.freeDistance(k, bearing, climb, 0) >= distance - 0.01;
      wish.driftY = near || Math.abs(dy) > 0.02 ? clamp(dy * 0.8, 0.012) : 0;
      wish.yaw = bearing;
      wish.pitch = near ? 0 : Math.atan2(dy, Math.max(flat, 0.05));
      const off = Math.abs(angle(bearing - f.yaw));
      if (near) {
        // Ahead of it, swim; behind it, back up; beside it, scull across.
        const along = dx * Math.cos(f.yaw) - dz * Math.sin(f.yaw);
        wish.yaw = f.yaw;
        wish.steer = false;
        wish.speed = clamp(along * 0.9, spec.cruise * 0.6);
        wish.driftX = clamp((dx - along * Math.cos(f.yaw)) * 0.7, 0.012);
        wish.driftZ = clamp((dz + along * Math.sin(f.yaw)) * 0.7, 0.012);
        return;
      }
      // Once on its way, it leaves the heading to the steering, which may have to take it wide of the bearing.
      if (off < TURNED) intent.setOff = false;
      if (intent.setOff) {
        wish.steer = false;
        wish.turn = 1;
        wish.speed = 0;
        return;
      }
      let speed = Math.min(spec.cruise * intent.pace, 0.006 + distance * 0.7);
      if (spec.burst) {
        burst(k, dt);
        // Darts of the tail, and rowing between them.
        const darting = intent.beating && flat > length * 2;
        speed = darting ? spec.cruise * spec.burst.boost : Math.min(speed, spec.cruise * ROW_PACE);
        wish.beat = darting ? 1 : 0;
      }
      wish.speed = speed;
      return;
    }

    if (intent.mode === 'back') {
      wish.steer = false;
      wish.yaw = f.yaw;
      wish.pitch = 0;
      wish.speed = -spec.cruise * 0.45;
      if (intent.targetSeconds <= 0 || water.freeDistance(k, f.yaw + Math.PI, 0, 0) < length * 0.4) chooseSpot(k);
      return;
    }

    if (intent.targetSeconds <= 0) {
      if (rng() < (forage ? 0.2 : 0.7)) {
        intent.mode = 'back';
        intent.targetSeconds = between(0.9, 2);
      } else chooseSpot(k);
    }
    look(k, dt);
  }

  /** Holding station by a thing: facing it, tilting to it, and the forager pecking. */
  function look(k: number, dt: number): void {
    const spec = specs[k]!, f = fish[k]!, intent = intents[k]!;
    const forage = spec.style === 'forage';
    const thing = interests[intent.thing];
    const tilt = spec.maxTilt ?? MAX_PITCH;
    intent.glanceSeconds -= dt;
    if (intent.glanceSeconds <= 0) {
      intent.glanceSeconds = between(1.2, 2.8);
      intent.glance = between(-0.5, 0.5);
    }
    wish.steer = false;
    wish.turn = 0.7;
    wish.beat = 0;
    let yaw = f.yaw, pitch = 0;
    if (thing) {
      const flat = Math.hypot(thing.x - f.x, thing.z - f.z);
      if (flat > 0.012) yaw = Math.atan2(f.z - thing.z, thing.x - f.x) + intent.glance;
      pitch = clamp(Math.atan2(thing.y - f.y, flat), tilt);
    }
    // Nods of the head: down to peck, up to look, a few times over.
    const nod = Math.sin(clock.time * 5.5 + intent.quirk * 9);
    if (forage) pitch = intent.glance > -0.25 ? -tilt + 0.14 * Math.max(0, nod) : -0.15;
    wish.yaw = yaw;
    wish.pitch = pitch;
    // Station keeping.
    const dx = intent.targetX - f.x, dz = intent.targetZ - f.z;
    wish.speed = clamp((dx * Math.cos(f.yaw) - dz * Math.sin(f.yaw)) * 0.4, 0.006);
    wish.driftX = clamp(dx * 0.3, 0.004);
    wish.driftZ = clamp(dz * 0.3, 0.004);
    // Never quite still: a slow bob.
    wish.driftY = clamp(intent.targetY + 0.003 * Math.sin(clock.time * 1.7 + intent.quirk * 6) - f.y, 0.006);
  }

  return { chooseSpot, visit };
}
