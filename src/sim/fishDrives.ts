// What each style of swimming wants to do. A drive reads where the fish and its group are and writes a `Wish`;
// `fishMotion.ts` moves the fish as far toward it as the water (`fishSteering.ts`) allows.
import type { Reactions } from './fishCursor';
import type { FishSpec, FishState, Interest } from './fishMotion';
import { CLEARANCE, MAX_PITCH, type Water } from './fishSteering';
import { groundHeight } from './layout';

/** What a fish wants of the next step. One object, filled anew for each fish. */
export type Wish = {
  yaw: number;
  pitch: number;
  /** m/s along the heading; negative backs away. */
  speed: number;
  /** Whether `yaw` and `pitch` are a way to go, to be steered round things, or a way to face. */
  steer: boolean;
  /** Metres of open water looked for ahead. */
  look: number;
  /** The turn rate with nothing near, as a share of the fastest. */
  turn: number;
  /** How much of its speed the fish gives up while its heading is far off. */
  slowInTurns: number;
  /** m/s that the fins carry the fish without its turning: sideways and up or down. */
  driftX: number;
  driftY: number;
  driftZ: number;
  /** How hard the tail beats, 0 (still) to 1. */
  beat: number;
  /** m/s², for a dash; 0 for the fish's own. */
  acceleration: number;
};

/** What a fish is trying to do; not needed for drawing. */
export type Intent = {
  targetX: number;
  targetY: number;
  targetZ: number;
  /** Seconds until a new target is chosen. */
  targetSeconds: number;
  /** Seconds of hovering left. */
  hoverSeconds: number;
  /** Speed for this leg, as a fraction of cruise. */
  pace: number;
  yawRate: number;
  pitchRate: number;
  /** Which way round obstacles the fish last chose: the sign of a yaw offset, or 0. */
  side: number;
  /** The fish's yaw when the target was chosen. */
  yawAtWaypoint: number;
  /** Seconds spent barely moving without meaning to. */
  heldSeconds: number;
  /** Seconds left of this run of tail beats or of this glide. */
  burstSeconds: number;
  beating: boolean;
  /** Where a visiting fish is: on its way, looking, or backing away. */
  mode: 'go' | 'look' | 'back';
  /** What it has come to look at. */
  thing: number;
  /** Still turning on the spot toward where it is off to. */
  setOff: boolean;
  /** A small turn off the thing, to see it from here and there. */
  glance: number;
  glanceSeconds: number;
  /** The fins' own movement, smoothed, m/s. */
  driftX: number;
  driftY: number;
  driftZ: number;
  /** What a shoaling fish wants of its movement, smoothed, m/s. */
  urgeX: number;
  urgeY: number;
  urgeZ: number;
  /** The fish's own place in the slow waverings, so that no two move in step. */
  quirk: number;
};

/** The shared mind of the fish of one spec that swim together. */
export type Group = {
  members: number[];
  /** The middle of the members. */
  x: number;
  y: number;
  z: number;
  /** Where a shoal is making for, and where it hangs, which follows that goal. */
  goalX: number;
  goalY: number;
  goalZ: number;
  anchorX: number;
  anchorY: number;
  anchorZ: number;
  goalSeconds: number;
  /** The way the shoal faces, and the way it faced before; a change runs through it from (originX, originZ). */
  heading: number;
  headingBefore: number;
  turnedAt: number;
  originX: number;
  originZ: number;
  /** 0 calm to 1 bunched and moving off, and the seconds of fright still to run. */
  alarm: number;
  startle: number;
  /** Which fish are within alarming range, by index: one that stays there is got used to. */
  close: Uint8Array;
  awayX: number;
  awayZ: number;
  /** A cruiser's lap: the way round (1 or -1), its half width and half depth, its middle's z and its height. */
  round: number;
  lapWidth: number;
  lapDepth: number;
  lapZ: number;
  lapY: number;
  /** The end of the lap the leader is nearer, and the half laps left until it changes. */
  end: number;
  halfLaps: number;
};

export const createIntent = (): Intent => ({
  targetX: 0, targetY: 0, targetZ: 0, targetSeconds: 0, hoverSeconds: 0, pace: 1,
  yawRate: 0, pitchRate: 0, side: 0, yawAtWaypoint: 0, heldSeconds: 0,
  burstSeconds: 0, beating: true, mode: 'go', thing: 0, setOff: true, glance: 0, glanceSeconds: 0,
  driftX: 0, driftY: 0, driftZ: 0, urgeX: 0, urgeY: 0, urgeZ: 0, quirk: 0,
});

/** The turn rate with nothing ahead, as a fraction of the fastest. */
const OPEN_WATER_TURN = 0.45;
const HOVER_CHANCE = 0.2;
const HOVER_PACE = 0.08;
const WAYPOINT_TRIES = 12;

/** How much slower than its cruise a fish goes while it glides or rows between bursts. */
const GLIDE_PACE = 0.55;
const ROW_PACE = 0.4;

/** A visiting fish that has not arrived after this long goes elsewhere. */
const VISIT_TIMEOUT = 14;
const SPOT_TRIES = 14;
/** Seconds by each thing, for a style that names none. */
const LINGER = [3, 6] as const;
/** Before setting off, a visiting fish turns on the spot until it heads this close to its way (radians). */
const TURNED = 0.6;
/** A visiting fish that has been held still this long on its way goes elsewhere. */
const HELD_SECONDS = 3;

/** Seconds a shoal stays by one goal. */
const GOAL_SECONDS = [22, 40] as const;
/** m/s at which a change of heading runs through a shoal, from the fish nearest the new goal. */
const TURN_WAVE = 0.14;
/** Metres a shoal's anchor moves each second toward its goal, calm and alarmed. */
const ANCHOR_SPEED = 0.022;
const ANCHOR_FLIGHT = 0.065;
/** Metres it flees from what alarmed it. */
const FLIGHT = 0.11;
/** Metres a second a shoal's anchor moves when the cursor draws it. */
const ANCHOR_DRAWN = 0.07;
/** A fish this much longer than a shoal's, or this much faster than its cruise, alarms it. */
const BIG = 1.6;
const FAST = 2.5;
/** Metres from the middle of a shoal at which such a fish alarms it, besides 0.6 of its own length. */
const ALARM_RANGE = 0.14;
/** Seconds a fright lasts, however long what caused it stays. */
const STARTLE_SECONDS = 4;
/** A fish passing above or below alarms less than one coming alongside: its height counts this many times. */
const ALARM_FLATTEN = 1.8;
/** Seconds for an alarm to die down to a third. */
const ALARM_FADE = 6;
/** Spacing between shoal mates, in body lengths, calm and bunched. */
const SPACING = [2.3, 1.25] as const;
/** Distance from the middle within which a shoal fish is content, in body lengths, calm and bunched. */
const COMFORT = [2.2, 0.8] as const;
/** Body lengths from the middle beyond which a fish hurries back. */
const STRAGGLING = 3.2;

const clamp = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value));
const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export function createDrives(
  specs: FishSpec[],
  water: Water,
  fish: FishState[],
  intents: Intent[],
  interests: readonly Interest[],
  rng: () => number,
  reactions: Reactions,
) {
  const { d } = water;
  const between = (low: number, high: number) => low + (high - low) * rng();
  const within = (range: readonly [number, number]) => between(range[0], range[1]);
  const reef = interests.filter((thing) => thing.kind === 'coral');
  /** Seconds the simulation has run, for the slow waverings and the turns that run through a shoal. */
  let time = 0;

  const wish: Wish = {
    yaw: 0, pitch: 0, speed: 0, steer: true, look: 0, turn: OPEN_WATER_TURN, slowInTurns: 0,
    driftX: 0, driftY: 0, driftZ: 0, beat: 1, acceleration: 0,
  };

  const groups: (Group | null)[] = specs.map(() => null);
  const allGroups: Group[] = [];
  specs.forEach((spec, k) => {
    if (spec.style !== 'shoal' && spec.style !== 'cruise') return;
    const first = water.group[k]!;
    let group = groups[first];
    if (!group) {
      group = {
        members: [], x: 0, y: 0, z: 0, goalX: 0, goalY: 0, goalZ: 0, anchorX: 0, anchorY: 0, anchorZ: 0,
        goalSeconds: 0, heading: 0, headingBefore: 0, turnedAt: -100, originX: 0, originZ: 0, alarm: 0, startle: 0,
        close: new Uint8Array(specs.length),
        awayX: 0, awayZ: 0, round: 1, lapWidth: 0, lapDepth: 0, lapZ: 0, lapY: 0, end: 1, halfLaps: 0,
      };
      allGroups.push(group);
    }
    group.members.push(k);
    groups[k] = group;
  });

  const heightInBand = (k: number, x: number, z: number) => {
    const spec = specs[k]!;
    // Where the floor is above the ceiling no height is valid, and the fish takes the ceiling: the ceiling wins.
    return Math.min(
      water.ceilingAt(k, z),
      Math.max(water.floorAt(k, x, z), between(spec.depthBand[0], spec.depthBand[1]) * d.framedHeight),
    );
  };

  /**
   * A new place to head for: in open water in the depth band, preferably reachable in a straight line, so that the
   * fish is not left circling something in the way, and preferably well away from here.
   */
  function chooseWaypoint(k: number): void {
    const f = fish[k]!, intent = intents[k]!;
    const farEnough = d.width * 0.4;
    let best = -1;
    for (let attempt = 0; attempt < WAYPOINT_TRIES && best < d.width + farEnough; attempt++) {
      // Fish rarely get all the way to a waypoint, so waypoints lean toward the glass to draw them out of the middle.
      const across = towardEnds(between(-1, 1));
      const z = towardEnds(between(-1, 1)) * water.halfDepth[k]!;
      const x = across * water.halfWidthAt(k, z);
      const y = heightInBand(k, x, z);
      if (!water.isOpen(k, x, y, z)) continue;
      const distance = Math.hypot(x - f.x, y - f.y, z - f.z);
      const climb = distance > 0 ? Math.asin((y - f.y) / distance) : 0;
      const reachable =
        Math.abs(climb) <= MAX_PITCH &&
        water.freeDistance(k, Math.atan2(f.z - z, x - f.x), climb, 0, true) >= distance;
      // Any reachable place beats any unreachable one, since no two places are a tank width plus this far apart.
      const worth = Math.min(distance, farEnough) + (reachable ? d.width : 0);
      if (worth > best) {
        best = worth;
        intent.targetX = x;
        intent.targetY = y;
        intent.targetZ = z;
      }
    }
    intent.yawAtWaypoint = f.yaw;
    intent.targetSeconds = between(4, 10);
    intent.pace = between(0.65, 1.15);
    intent.hoverSeconds = rng() < HOVER_CHANCE ? between(1.5, 4) : 0;
  }

  /** Runs of tail beats and glides between them: sets `intent.beating` for the seconds ahead. */
  function burst(k: number, dt: number): void {
    const { burst: rhythm } = specs[k]!, intent = intents[k]!;
    intent.burstSeconds -= dt;
    if (!rhythm || intent.burstSeconds > 0) return;
    intent.beating = !intent.beating;
    intent.burstSeconds = intent.beating ? within(rhythm.beat) : within(rhythm.glide);
  }

  /** Wide, unhurried swimming from one open place to another. */
  function glide(k: number, dt: number): void {
    const spec = specs[k]!, f = fish[k]!, intent = intents[k]!;
    const toTarget = Math.hypot(intent.targetX - f.x, intent.targetY - f.y, intent.targetZ - f.z);
    intent.targetSeconds -= dt;
    intent.hoverSeconds -= dt;
    if (intent.targetSeconds <= 0 || toTarget < water.length[k]!) chooseWaypoint(k);

    // A fish that has been held up, or has turned right round, wants something it cannot easily get to.
    intent.heldSeconds = intent.hoverSeconds <= 0 && f.speed < spec.cruise * 0.3 ? intent.heldSeconds + dt : 0;
    if (intent.heldSeconds > 2.5 || Math.abs(f.yaw - intent.yawAtWaypoint) > 1.75 * Math.PI) {
      intent.heldSeconds = 0;
      chooseWaypoint(k);
    }

    wish.yaw = Math.atan2(f.z - intent.targetZ, intent.targetX - f.x);
    wish.pitch = Math.atan2(intent.targetY - f.y, Math.hypot(intent.targetX - f.x, intent.targetZ - f.z));
    wish.look = water.length[k]! * 1.5;
    const hovering = intent.hoverSeconds > 0;
    let pace = hovering ? HOVER_PACE : intent.pace;
    if (spec.burst && !hovering) {
      burst(k, dt);
      pace *= intent.beating ? spec.burst.boost : GLIDE_PACE;
      wish.beat = intent.beating ? 1 : 0;
    }
    wish.speed = spec.cruise * pace;
    wish.slowInTurns = hovering ? 0 : 0.6;
  }

  function newLap(group: Group): void {
    const spec = specs[group.members[0]!]!;
    group.lapWidth = d.width * between(0.29, 0.38);
    group.lapDepth = d.depth * between(0.24, 0.29);
    group.lapZ = d.depth * between(-0.04, 0.04);
    group.lapY = d.framedHeight * between(spec.depthBand[0] + 0.04, spec.depthBand[1] - 0.06);
    group.halfLaps = Math.floor(between(3, 8));
  }

  /** The angle of a fish round the middle of its group's lap. */
  const lapAngle = (group: Group, f: FishState) =>
    Math.atan2((f.z - group.lapZ) / group.lapDepth, f.x / group.lapWidth);

  /** Long laps of open water, the fish of one group loosely together, never stopping. */
  function cruise(k: number, dt: number): void {
    const spec = specs[k]!, f = fish[k]!, intent = intents[k]!, group = groups[k]!;
    const place = group.members.indexOf(k);
    const at = lapAngle(group, f);
    if (place === 0) {
      const end = Math.cos(at) > 0.9 ? 1 : Math.cos(at) < -0.9 ? -1 : group.end;
      if (end !== group.end) {
        group.end = end;
        if (--group.halfLaps <= 0) {
          newLap(group);
          if (rng() < 0.25) group.round = -group.round;
        }
      }
    }
    burst(k, dt);
    // Each keeps a lane of its own: a little inside or outside, above or below.
    const lane = 1 - 0.14 * (place % 3);
    const ahead = at + group.round * 0.55;
    const tx = group.lapWidth * lane * Math.cos(ahead);
    const tz = group.lapZ + group.lapDepth * lane * Math.sin(ahead);
    const ty = group.lapY + (place % 2) * 0.045 + 0.02 * Math.sin(time * 0.31 + intent.quirk);
    wish.yaw = Math.atan2(f.z - tz, tx - f.x);
    wish.pitch = Math.atan2(ty - f.y, 0.2);
    wish.look = 0.24;
    wish.turn = 0.75;
    wish.slowInTurns = 0.25;
    let pace = intent.pace * (intent.beating ? spec.burst?.boost ?? 1 : 0.75);
    // The others keep a little behind the first, and it waits for them when they fall far back.
    const other = group.members[place === 0 ? 1 : 0];
    if (other !== undefined) {
      const lead = group.round * angle(lapAngle(group, fish[other]!) - at);
      const off = place === 0 ? Math.min(0, lead + 0.9) : clamp(lead - 0.35, 0.7);
      pace *= 1 + clamp(off * 0.45, 0.3);
    }
    wish.speed = spec.cruise * pace;
    wish.beat = intent.beating ? 1 : 0;
  }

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
    const nod = Math.sin(time * 5.5 + intent.quirk * 9);
    if (forage) pitch = intent.glance > -0.25 ? -tilt + 0.14 * Math.max(0, nod) : -0.15;
    wish.yaw = yaw;
    wish.pitch = pitch;
    // Station keeping.
    const dx = intent.targetX - f.x, dz = intent.targetZ - f.z;
    wish.speed = clamp((dx * Math.cos(f.yaw) - dz * Math.sin(f.yaw)) * 0.4, 0.006);
    wish.driftX = clamp(dx * 0.3, 0.004);
    wish.driftZ = clamp(dz * 0.3, 0.004);
    // Never quite still: a slow bob.
    wish.driftY = clamp(intent.targetY + 0.003 * Math.sin(time * 1.7 + intent.quirk * 6) - f.y, 0.006);
  }

  /** A place for a shoal to hang: above and in front of a piece of the reef. */
  function chooseGoal(group: Group): void {
    const k = group.members[0]!;
    const margin = water.length[k]! * 3;
    for (let attempt = 0; attempt < 30; attempt++) {
      const by = reef[Math.floor(rng() * reef.length)];
      const x = clamp((by?.x ?? between(-0.3, 0.3)) + between(-0.12, 0.12), d.width / 2 - margin - 0.08);
      const z = Math.min(
        d.depth / 2 - margin,
        Math.max(-d.depth / 2 + margin, (by?.z ?? 0) + between(-0.14, 0.05)),
      );
      const y = heightInBand(k, x, z);
      group.goalX = x;
      group.goalY = y;
      group.goalZ = z;
      const room = water.length[k]! * 1.5;
      // Room all round it, and a move worth making.
      if (
        water.isOpen(k, x, y - room, z) &&
        water.isOpen(k, x - room, y, z) &&
        water.isOpen(k, x + room, y, z) &&
        (attempt > 15 || Math.abs(x - group.anchorX) > 0.2)
      ) break;
    }
    group.goalSeconds = within(GOAL_SECONDS);
  }

  /** Turns the whole shoal, the change running through it from the fish foremost in the new direction. */
  function turnShoal(group: Group, heading: number): void {
    group.headingBefore = group.heading;
    group.heading = group.heading + angle(heading - group.heading);
    group.turnedAt = time;
    let best = -Infinity;
    for (const k of group.members) {
      const along = fish[k]!.x * Math.cos(heading) - fish[k]!.z * Math.sin(heading);
      if (along > best) {
        best = along;
        group.originX = fish[k]!.x;
        group.originZ = fish[k]!.z;
      }
    }
  }

  /** Once a step for each group: where it is, where it is going, and whether anything has come too close. */
  function mindGroup(group: Group, dt: number): void {
    const first = group.members[0]!, spec = specs[first]!;
    if (spec.style !== 'shoal') return;
    group.x = group.y = group.z = 0;
    for (let n = 0; n < group.members.length; n++) {
      const f = fish[group.members[n]!]!;
      group.x += f.x / group.members.length;
      group.y += f.y / group.members.length;
      group.z += f.z / group.members.length;
    }

    for (let i = 0; i < fish.length; i++) {
      if (groups[i] === group) continue;
      const big = water.length[i]! > BIG * water.length[first]!;
      const fast = Math.abs(fish[i]!.speed) > FAST * spec.cruise;
      if (!big && !fast) continue;
      const dx = group.x - fish[i]!.x, dy = group.y - fish[i]!.y, dz = group.z - fish[i]!.z;
      const distance = Math.hypot(dx, dy * ALARM_FLATTEN, dz);
      const range = ALARM_RANGE + 0.6 * water.length[i]!;
      // It has to leave well out of range before it can frighten again.
      if (distance > range * 1.5) group.close[i] = 0;
      if (distance > range || group.close[i]) continue;
      group.close[i] = 1;
      group.startle = STARTLE_SECONDS;
      const flat = Math.hypot(dx, dz) || 1;
      group.awayX = dx / flat;
      group.awayZ = dz / flat;
      // Off the way they face by much: they swing round to leave.
      const away = Math.atan2(-group.awayZ, group.awayX);
      if (group.alarm < 0.05 && Math.abs(angle(away - group.heading)) > 1.2) turnShoal(group, away);
    }
    group.startle -= dt;
    group.alarm = group.startle > 0 ? Math.min(1, group.alarm + 2 * dt) : group.alarm * Math.exp(-dt / ALARM_FADE);

    group.goalSeconds -= dt;
    if (group.goalSeconds <= 0) {
      chooseGoal(group);
      const dx = group.goalX - group.anchorX, dz = group.goalZ - group.anchorZ;
      // Heads turn the way the shoal is going, mostly across the tank, where the viewer sees them side on.
      if (Math.hypot(dx, dz) > 0.08) turnShoal(group, Math.atan2(-dz * 0.5, dx));
    }

    const flight = FLIGHT * group.alarm;
    const margin = water.length[first]! * 3;
    let tx = clamp(group.goalX + group.awayX * flight, d.width / 2 - margin);
    let tz = clamp(group.goalZ + group.awayZ * flight, d.depth / 2 - margin);
    let ty = group.goalY;
    let speed = ANCHOR_SPEED + (ANCHOR_FLIGHT - ANCHOR_SPEED) * group.alarm;
    // Curiosity draws it from its goal to beside the cursor.
    let drawn = 0;
    for (let n = 0; n < group.members.length; n++) drawn += reactions.engaged[group.members[n]!]! / group.members.length;
    if (drawn > 0) {
      const keep = spec.cursor!.keep;
      const distance = Math.max(1e-4, reactions.distanceFrom(group.anchorX, group.anchorY, group.anchorZ));
      const share = Math.min(1, drawn * 1.5);
      const point = reactions.point;
      tx += (point.x + ((group.anchorX - point.x) / distance) * keep - tx) * share;
      ty += (point.y + ((group.anchorY - point.y) / distance) * keep - ty) * share;
      tz += (point.z + ((group.anchorZ - point.z) / distance) * keep - tz) * share;
      speed += (ANCHOR_DRAWN - speed) * share;
    }
    const dx = tx - group.anchorX, dy = ty - group.anchorY, dz = tz - group.anchorZ;
    const distance = Math.hypot(dx, dy, dz);
    const share = distance > 0 ? Math.min(1, (speed * dt) / distance) : 0;
    group.anchorX += dx * share;
    group.anchorY += dy * share;
    group.anchorZ += dz * share;
  }

  /** One of a shoal: loosely with the others near the anchor, heading as they do. */
  function shoal(k: number, dt: number): void {
    const spec = specs[k]!, f = fish[k]!, intent = intents[k]!, group = groups[k]!;
    const length = water.length[k]!;
    const alarm = group.alarm;
    const spacing = length * (SPACING[0] + (SPACING[1] - SPACING[0]) * alarm);
    const comfort = length * (COMFORT[0] + (COMFORT[1] - COMFORT[0]) * alarm);

    const drawn = reactions.engaged[k]!;

    let ux = 0, uy = 0, uz = 0;
    // Toward the anchor, gently, once well off it.
    let dx = group.anchorX - f.x, dy = group.anchorY - f.y, dz = group.anchorZ - f.z;
    let distance = Math.hypot(dx, dy, dz);
    if (distance > comfort * 0.6) {
      const pull =
        (Math.min(1, (distance - comfort * 0.6) / 0.22) * spec.cruise * (1 + alarm) * (1 - 0.7 * drawn)) / distance;
      ux += dx * pull;
      uy += dy * pull;
      uz += dz * pull;
    }
    // Toward the others.
    dx = group.x - f.x;
    dy = group.y - f.y;
    dz = group.z - f.z;
    const fromMiddle = Math.hypot(dx, dy, dz);
    if (fromMiddle > comfort) {
      const pull = ((fromMiddle - comfort) * (0.35 + 1.6 * alarm) * (1 - 0.7 * drawn)) / fromMiddle;
      ux += dx * pull;
      uy += dy * pull;
      uz += dz * pull;
    }
    // Away from any that is too near, and the way the near ones point.
    let hx = 0, hz = 0;
    for (let n = 0; n < group.members.length; n++) {
      const i = group.members[n]!;
      if (i === k) continue;
      const other = fish[i]!;
      dx = f.x - other.x;
      dy = f.y - other.y;
      dz = f.z - other.z;
      distance = Math.hypot(dx, dy, dz);
      if (distance < spacing && distance > 0) {
        const push = ((1 - distance / spacing) * 0.045) / distance;
        ux += dx * push;
        uy += dy * push;
        uz += dz * push;
      }
      if (distance < spacing * 2) {
        hx += Math.cos(other.yaw);
        hz += Math.sin(other.yaw);
      }
    }
    // Its own small wanderings.
    const q = intent.quirk * 2 * Math.PI;
    ux += 0.005 * Math.sin(time * (0.41 + 0.2 * intent.quirk) + q);
    uy += 0.003 * Math.sin(time * (0.53 - 0.2 * intent.quirk) + q * 3);
    uz += 0.005 * Math.sin(time * (0.33 + 0.25 * intent.quirk) + q * 5);
    ux += group.awayX * 0.03 * alarm;
    uz += group.awayZ * 0.03 * alarm;
    // Curious: in or out to its own distance from the cursor, and slowly round it.
    let toCursor = 0, sure = 0;
    if (drawn > 0) {
      const from = Math.max(1e-4, reactions.nearest(k));
      const point = reactions.point;
      const ax = (f.x - point.x) / from, ay = (f.y - point.y) / from, az = (f.z - point.z) / from;
      const ring = spec.cursor!.keep * (0.85 + 0.45 * intent.quirk);
      // Out from too near more briskly than in from too far: the distance is one of respect.
      const pull = drawn * clamp((ring - from) * (from < ring ? 1.6 : 0.7), spec.cruise * 1.3);
      const round = drawn * (intent.quirk > 0.5 ? 0.006 : -0.006);
      ux += ax * pull - ay * round;
      uy += ay * pull * 0.6 + ax * round;
      uz += az * pull;
      toCursor = Math.atan2(point.z === f.z ? 0 : f.z - point.z, point.x - f.x);
      // Right above or below it there is no telling which way it lies.
      sure = drawn * Math.min(1, Math.hypot(ax, az) * 2);
    }

    const ease = Math.min(1, dt / (0.6 - 0.35 * alarm));
    intent.urgeX += (ux - intent.urgeX) * ease;
    intent.urgeY += (uy - intent.urgeY) * ease;
    intent.urgeZ += (uz - intent.urgeZ) * ease;

    // A turn reaches this fish after a moment, later the farther it is from where it began.
    const late = Math.hypot(f.x - group.originX, f.z - group.originZ) / TURN_WAVE + 0.9 * intent.quirk;
    let face = time - group.turnedAt > late * (1 - 0.6 * alarm) ? group.heading : group.headingBefore;
    face += 0.5 * Math.sin(time * (0.21 + 0.13 * intent.quirk) + q * 2);
    // And it leans toward the way its neighbours point.
    if (hx !== 0 || hz !== 0) face += 0.3 * (1 - drawn) * angle(Math.atan2(hz, hx) - face);
    face += sure * angle(toCursor + 0.25 * Math.sin(time * 0.3 + q) - face);

    const fx = Math.cos(face), fz = -Math.sin(face);
    const across = Math.hypot(intent.urgeX, intent.urgeZ);
    wish.turn = 0.35 + 0.5 * alarm;
    wish.beat = 1;
    wish.look = length * 1.5;
    // Curiosity takes it higher or lower more briskly than its own wandering does.
    wish.driftY = clamp(intent.urgeY, 0.014 + 0.018 * drawn);
    wish.pitch = clamp(Math.atan2(intent.urgeY, Math.max(across, 0.03)), 0.25 + 0.15 * drawn);
    const straggling = fromMiddle > length * STRAGGLING;
    const along = intent.urgeX * fx + intent.urgeZ * fz;
    // Somewhere to get to: far off, or a way to go that the fins cannot manage while facing with the others.
    if (straggling || across > 0.028) {
      const sx = straggling ? (group.x - f.x) / fromMiddle : 0, sz = straggling ? (group.z - f.z) / fromMiddle : 0;
      wish.yaw = Math.atan2(-(intent.urgeZ + fz * 0.014 + sz * 0.05), intent.urgeX + fx * 0.014 + sx * 0.05);
      wish.speed = straggling
        ? spec.cruise * 1.7
        : Math.min(spec.cruise * (1 + alarm) * intent.pace, across);
      if (straggling) {
        wish.turn = 0.7;
        // Up and over whatever is between: a little above the others.
        wish.pitch = Math.atan2(group.y + length - f.y, Math.hypot(group.x - f.x, group.z - f.z));
        wish.driftY = clamp(group.y + length * 0.5 - f.y, 0.014);
      }
      return;
    }
    // Hanging: facing with the others, sculling about.
    wish.steer = false;
    wish.yaw = face;
    wish.speed = Math.min(0.02, Math.max(-0.008, along + 0.004 * intent.pace));
    wish.driftX = clamp(intent.urgeX - along * fx, 0.012);
    wish.driftZ = clamp(intent.urgeZ - along * fz, 0.012);
  }

  /** The first goal and heading of a shoal, before its fish are placed, and the first lap of the cruisers. */
  function begin(group: Group): void {
    const spec = specs[group.members[0]!]!;
    if (spec.style === 'cruise') {
      group.round = rng() < 0.5 ? 1 : -1;
      newLap(group);
      return;
    }
    group.anchorX = 0;
    chooseGoal(group);
    group.anchorX = group.goalX;
    group.anchorY = group.goalY;
    group.anchorZ = group.goalZ;
    group.heading = group.headingBefore = rng() < 0.5 ? 0 : Math.PI;
  }

  return {
    wish,
    groups,
    allGroups,
    begin,
    chooseWaypoint,
    chooseSpot,
    mindGroup,
    heightInBand,
    /** Fills `wish` for fish `k`. */
    drive(k: number, dt: number): void {
      wish.steer = true;
      wish.turn = OPEN_WATER_TURN;
      wish.slowInTurns = 0;
      wish.driftX = wish.driftY = wish.driftZ = 0;
      wish.beat = 1;
      wish.acceleration = 0;
      switch (specs[k]!.style ?? 'glide') {
        case 'glide':
          return glide(k, dt);
        case 'cruise':
          return cruise(k, dt);
        case 'hover':
        case 'forage':
          return visit(k, dt);
        case 'shoal':
          return shoal(k, dt);
      }
    },
    advance(dt: number): void {
      time += dt;
      for (let n = 0; n < allGroups.length; n++) mindGroup(allGroups[n]!, dt);
    },
  };
}

/** Spreads a number in [-1, 1] toward -1 and 1. */
function towardEnds(value: number): number {
  return Math.sign(value) * Math.sqrt(Math.abs(value));
}
