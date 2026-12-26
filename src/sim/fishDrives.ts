// What each style of swimming wants to do. A drive reads where the fish and its group are and writes a `Wish`;
// `fishMotion.ts` moves the fish as far toward it as the water (`fishSteering.ts`) allows.
import type { Reactions } from './fishCursor';
import { angle, clamp } from './fishMath';
import type { FishSpec, FishState, Interest } from './fishMotion';
import { createShoaling } from './fishShoal';
import { MAX_PITCH, type Water } from './fishSteering';
import { createVisiting } from './fishVisit';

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
  /** Seconds with no way ahead or to any side, and whether it is rising out of that. */
  shutSeconds: number;
  lifting: boolean;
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
  yawRate: 0, pitchRate: 0, side: 0, yawAtWaypoint: 0, heldSeconds: 0, shutSeconds: 0, lifting: false,
  burstSeconds: 0, beating: true, mode: 'go', thing: 0, setOff: true, glance: 0, glanceSeconds: 0,
  driftX: 0, driftY: 0, driftZ: 0, urgeX: 0, urgeY: 0, urgeZ: 0, quirk: 0,
});

/** The turn rate with nothing ahead, as a fraction of the fastest. */
const OPEN_WATER_TURN = 0.45;
const HOVER_CHANCE = 0.2;
const HOVER_PACE = 0.08;
const WAYPOINT_TRIES = 12;

/** How much slower than its cruise a fish goes while it glides between bursts. */
const GLIDE_PACE = 0.55;

/** What every drive reads and writes: the fish of one tank and what is shared between their styles. */
export type DriveContext = {
  specs: FishSpec[];
  water: Water;
  fish: FishState[];
  intents: Intent[];
  interests: readonly Interest[];
  groups: (Group | null)[];
  reactions: Reactions;
  wish: Wish;
  /** Seconds the simulation has run. */
  clock: { time: number };
  rng(): number;
  between(low: number, high: number): number;
  within(range: readonly [number, number]): number;
  heightInBand(k: number, x: number, z: number): number;
  chooseWaypoint(k: number): void;
  /** Runs of tail beats and glides between them: sets `intent.beating` for the seconds ahead. */
  burst(k: number, dt: number): void;
};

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
  /** Seconds the simulation has run, for the slow waverings and the turns that run through a shoal. */
  const clock = { time: 0 };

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
    const ty = group.lapY + (place % 2) * 0.045 + 0.02 * Math.sin(clock.time * 0.31 + intent.quirk);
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

  /** Sets a group going before its fish are placed: a shoal's first goal and heading, or the cruisers' first lap. */
  function begin(group: Group): void {
    if (specs[group.members[0]!]!.style === 'shoal') return shoaling.begin(group);
    group.round = rng() < 0.5 ? 1 : -1;
    newLap(group);
  }

  const tank: DriveContext = {
    specs, water, fish, intents, interests, groups, reactions, wish, clock, rng, between, within,
    heightInBand, chooseWaypoint, burst,
  };
  const visiting = createVisiting(tank);
  const shoaling = createShoaling(tank);

  return {
    wish,
    groups,
    allGroups,
    begin,
    chooseWaypoint,
    chooseSpot: visiting.chooseSpot,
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
          return visiting.visit(k, dt);
        case 'shoal':
          return shoaling.shoal(k, dt);
      }
    },
    advance(dt: number): void {
      clock.time += dt;
      for (let n = 0; n < allGroups.length; n++) shoaling.mind(allGroups[n]!, dt);
    },
  };
}

/** Spreads a number in [-1, 1] toward -1 and 1. */
function towardEnds(value: number): number {
  return Math.sign(value) * Math.sqrt(Math.abs(value));
}
