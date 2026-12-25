import { groundHeight, type Placement } from './layout';
import { NARROWEST_ASPECT, viewHalfWidthAt, viewTopAt, WIDEST_ASPECT, type TankDims } from './tank';

export type FishSpec = {
  /** Metres, nose to tail. */
  length: number;
  /** Metres, the full body including fins. 0.6 of the length if not given. */
  height?: number;
  /**
   * Metres that something of the fish, such as a long streamer, trails behind its centre, if more than half the
   * length. Glass and decor are kept this far off.
   */
  rearReach?: number;
  /** Usual swimming speed, m/s. */
  cruise: number;
  /** Fastest turn, rad/s. */
  maxTurn: number;
  /** Lowest and highest height the fish likes, as fractions of the tank height. */
  depthBand: [number, number];
};

/**
 * One fish after a simulation step. `yaw` is the rotation about +y as three.js applies it: at 0 the fish faces +x,
 * at +PI/2 it faces -z (away from the viewer), so a growing yaw is a turn to the fish's left. `pitch` is then applied
 * about the fish's own +z axis and is positive nose up (`rotation.set(0, yaw, pitch, 'YZX')`). The heading is
 * (cos yaw cos pitch, sin pitch, -sin yaw cos pitch).
 *
 * `yaw` and `swimPhase` accumulate without wrapping, so two states can be interpolated linearly.
 */
export type FishState = {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  /** m/s along the heading. */
  speed: number;
  /** Radians of the tail beat. */
  swimPhase: number;
  /** How hard the body is curved into a turn, -1 to 1: the smoothed turn rate over `maxTurn`, same sign as yaw. */
  bend: number;
};

/** What a fish is trying to do; not needed for drawing. */
type Intent = {
  targetX: number;
  targetY: number;
  targetZ: number;
  /** Seconds until a new waypoint is chosen. */
  targetSeconds: number;
  /** Seconds of hovering left. */
  hoverSeconds: number;
  /** Speed for this leg, as a fraction of cruise. */
  pace: number;
  yawRate: number;
  pitchRate: number;
  /** Which way round obstacles the fish last chose: the sign of a yaw offset, or 0. */
  side: number;
  /** The fish's yaw when the waypoint was chosen. */
  yawAtWaypoint: number;
  /** Seconds spent barely moving without meaning to. */
  heldSeconds: number;
};

/** Body lengths a fish travels for each tail beat, on top of its slow idle stroke. */
export const LENGTHS_PER_BEAT = 0.7;
const MAX_PITCH = 0.4;
const MAX_PITCH_RATE = 0.6;
/** How quickly turn rates build up, in multiples of the fastest rate per second. */
const TURN_EASE = 3;
/** m/s². Speeding up and ordinary slowing are gentle; braking in front of something is firmer. */
const ACCELERATION = 0.05;
const BRAKING = 0.2;
/** A fish never goes faster than this times the free distance ahead (1/s), so it slows before it has to turn. */
const APPROACH_RATE = 1.2;
/**
 * Centres of two fish stay at least this far apart, in multiples of their mean length (above 1, noses cannot meet),
 * and no closer than their mean height plus the clearance, which is more for tall, short fish.
 */
const FISH_GAP = 1.1;
/** A gap past decor narrower than this many body lengths is no way past. */
const MIN_PASSAGE = 0.25;
/** Metres left between a fish's body and the decor, the gravel or the surface. */
const CLEARANCE = 0.008;
/** A heading that falls less steeply than this counts as level, which a pitch easing up to 0 has to pass. */
const LEVEL = 0.02;
const HOVER_CHANCE = 0.2;
const HOVER_PACE = 0.08;
const WAYPOINT_TRIES = 12;
/** Room a fish likes to leave around things when picking its way, in body lengths. */
const BERTH = 0.2;
const YAW_OFFSETS = [0, 0.3, -0.3, 0.65, -0.65, 1.05, -1.05, 1.55, -1.55, 2.2, -2.2, Math.PI];
const PITCH_SPREAD = 0.3;
const PITCH_OFFSETS = [0, PITCH_SPREAD, -PITCH_SPREAD];
const OPEN_WATER_WEIGHT = 4;
/** Metres. */
const NO_ROOM = 0.01;
const BLOCKED_PENALTY = 20;
const SIDE_BONUS = 0.4;
const AHEAD_BONUS = 0.3;
/** The turn rate with nothing ahead, as a fraction of the fastest. */
const OPEN_WATER_TURN = 0.45;

export function createFishSim(
  specs: FishSpec[],
  d: TankDims,
  obstacles: Placement[],
  rng: () => number,
): { fish: FishState[]; previous: FishState[]; step(dt: number): void } {
  const fish: FishState[] = [];
  const intents: Intent[] = [];
  /** The heading `chooseHeading` settled on, reused for each fish in turn. */
  const aim = { yaw: 0, pitch: 0 };

  const between = (low: number, high: number) => low + (high - low) * rng();

  // The space a fish's centre may use. Each margin grows with the fish, so that its body stays out of things.
  // How far the fish reaches along its length from its centre, which after a turn may be toward anything.
  const reach = (spec: FishSpec) => Math.max(spec.length * 0.5, spec.rearReach ?? 0);
  const fromGlass = (spec: FishSpec) => Math.max(spec.length * 0.55, reach(spec) + CLEARANCE / 2);
  // Inside the glass, and inside the picture of the narrowest window: the same for every window, so that the
  // window's shape never changes what the fish do.
  const halfWidth = (spec: FishSpec, z: number) =>
    Math.min(d.width / 2 - fromGlass(spec), viewHalfWidthAt(d, z, NARROWEST_ASPECT) - spec.length / 2);
  const halfDepth = (spec: FishSpec) => d.depth / 2 - fromGlass(spec);
  const halfHeight = (spec: FishSpec) => (spec.height ?? spec.length * 0.6) / 2;
  const floorAt = (spec: FishSpec, x: number, z: number) =>
    Math.max(groundHeight(x, z, d) + Math.max(0.032, halfHeight(spec) + CLEARANCE), lowest.get(spec)!);
  // Below the top of the picture of the widest window, which trims the most water.
  const ceiling = (spec: FishSpec, z: number) =>
    Math.min(
      d.framedHeight - Math.max(0.045, halfHeight(spec) + CLEARANCE),
      viewTopAt(d, z, WIDEST_ASPECT) - halfHeight(spec) - CLEARANCE,
    );
  // Where the floor is above the ceiling no height is valid, and the fish takes the ceiling: the ceiling wins.
  const heightInBand = (spec: FishSpec, x: number, z: number) =>
    Math.min(ceiling(spec, z), Math.max(floorAt(spec, x, z), between(spec.depthBand[0], spec.depthBand[1]) * d.framedHeight));
  // So that the nose of a fish heading straight at the decor stops short of it, and nothing trailing sweeps in.
  const keepOutRadius = (o: Placement, spec: FishSpec) => o.radius + reach(spec) + CLEARANCE / 2;
  const keepOutTop = (o: Placement, spec: FishSpec) => o.height + halfHeight(spec) + CLEARANCE;

  // Decor that leaves a fish no way past, in front or behind, cuts off dead ends too small for it to turn and climb
  // out of. Such a fish stays above that decor everywhere.
  const lowest = new Map<FishSpec, number>();
  for (const spec of specs) {
    let height = 0;
    for (const o of obstacles) {
      const passage = halfDepth(spec) + Math.abs(o.z) - keepOutRadius(o, spec);
      if (passage <= MIN_PASSAGE * spec.length) height = Math.max(height, keepOutTop(o, spec));
    }
    lowest.set(spec, height);
  }

  function isOpen(spec: FishSpec, x: number, y: number, z: number): boolean {
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      if (y < keepOutTop(o, spec) && Math.hypot(x - o.x, z - o.z) < keepOutRadius(o, spec)) return false;
    }
    return true;
  }

  /**
   * A new place to head for: in open water in the depth band, preferably reachable in a straight line, so that the
   * fish is not left circling something in the way, and preferably well away from here.
   */
  function chooseWaypoint(k: number): void {
    const spec = specs[k], f = fish[k], intent = intents[k];
    const farEnough = d.width * 0.4;
    let best = -1;
    for (let attempt = 0; attempt < WAYPOINT_TRIES && best < d.width + farEnough; attempt++) {
      // Fish rarely get all the way to a waypoint, so waypoints lean toward the glass to draw them out of the middle.
      const across = towardEnds(between(-1, 1));
      const z = towardEnds(between(-1, 1)) * halfDepth(spec);
      const x = across * halfWidth(spec, z);
      const y = heightInBand(spec, x, z);
      if (!isOpen(spec, x, y, z)) continue;
      const distance = Math.hypot(x - f.x, y - f.y, z - f.z);
      const climb = distance > 0 ? Math.asin((y - f.y) / distance) : 0;
      const reachable = Math.abs(climb) <= MAX_PITCH && freeDistance(k, Math.atan2(f.z - z, x - f.x), climb, 0) >= distance;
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

  /** Puts fish `k` somewhere open and clear of the fish already placed. */
  function spawn(k: number): void {
    const spec = specs[k];
    const f: FishState = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, speed: 0, swimPhase: between(0, 2 * Math.PI), bend: 0 };
    // The open spot farthest from the other fish. In a crowded tank it may still be a tight one, or even shut in
    // by decor, and then the steering has to work the fish free.
    let best = -Infinity, bestX = 0, bestY = 0, bestZ = 0;
    for (let attempt = 0; attempt < 1000; attempt++) {
      const across = between(-1, 1);
      const z = between(-halfDepth(spec), halfDepth(spec));
      const x = across * halfWidth(spec, z);
      const y = heightInBand(spec, x, z);
      let room = Infinity, comfortable = true;
      for (let i = 0; i < fish.length; i++) {
        const spare = Math.hypot(x - fish[i].x, y - fish[i].y, z - fish[i].z) - gap(k, i);
        room = Math.min(room, spare);
        comfortable &&= spare > gap(k, i) / 2;
      }
      const open = isOpen(spec, x, y, z);
      // Any open spot beats any shut one.
      const worth = Math.min(room, d.width) + (open ? 2 * d.width : 0);
      if (worth > best || (open && comfortable)) {
        best = worth;
        bestX = x;
        bestY = y;
        bestZ = z;
      }
      if (open && comfortable) break;
    }
    f.x = bestX;
    f.y = bestY;
    f.z = bestZ;
    fish.push(f);
    intents.push({
      targetX: 0, targetY: 0, targetZ: 0, targetSeconds: 0, hoverSeconds: 0, pace: 1,
      yawRate: 0, pitchRate: 0, side: 0, yawAtWaypoint: 0, heldSeconds: 0,
    });
    chooseWaypoint(k);
    f.yaw = Math.atan2(f.z - intents[k].targetZ, intents[k].targetX - f.x);
    intents[k].yawAtWaypoint = f.yaw;
  }

  function gap(k: number, i: number): number {
    return Math.max(
      (FISH_GAP * (specs[k].length + specs[i].length)) / 2,
      halfHeight(specs[k]) + halfHeight(specs[i]) + CLEARANCE,
    );
  }

  /**
   * How far fish `k` can go along the heading (`yaw`, `pitch`) before it comes within `berth` metres of the limit
   * of open water. Another fish is given twice the `berth`, since it is moving too.
   */
  function freeDistance(k: number, yaw: number, pitch: number, berth: number): number {
    const spec = specs[k], f = fish[k];
    const hx = Math.cos(yaw) * Math.cos(pitch), hy = Math.sin(pitch), hz = -Math.sin(yaw) * Math.cos(pitch);
    let free = Math.min(
      distanceToBound(f.x, hx, -halfWidth(spec, f.z) + berth, halfWidth(spec, f.z) - berth),
      distanceToBound(f.z, hz, -halfDepth(spec) + berth, halfDepth(spec) - berth),
      distanceToBound(f.y, hy, floorAt(spec, f.x, f.z) + berth / 2, ceiling(spec, f.z) - berth / 2),
    );

    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      const dx = f.x - o.x, dz = f.z - o.z, radius = keepOutRadius(o, spec) + berth, top = keepOutTop(o, spec);
      const a = hx * hx + hz * hz, b = dx * hx + dz * hz;
      const discriminant = b * b - a * (dx * dx + dz * dz - radius * radius);
      if (discriminant <= 0) continue;
      // The stretch of the heading inside the circle, cut to the part below the top.
      let enter = (-b - Math.sqrt(discriminant)) / a;
      let leave = (-b + Math.sqrt(discriminant)) / a;
      if (hy < 0) enter = Math.max(enter, (top - f.y) / hy);
      else if (hy > 0) leave = Math.min(leave, (top - f.y) / hy);
      else if (f.y >= top) continue;
      if (enter >= leave || leave <= 0) continue;
      // Already inside: going further in or further down is blocked, which leaves level and rising ways out.
      if (enter > 0) free = Math.min(free, enter);
      else if (b < 0 || hy < -LEVEL) free = 0;
    }

    for (let i = 0; i < fish.length; i++) {
      if (i === k) continue;
      const dx = f.x - fish[i].x, dy = f.y - fish[i].y, dz = f.z - fish[i].z;
      const b = dx * hx + dy * hy + dz * hz;
      const discriminant = b * b - (dx * dx + dy * dy + dz * dz - (gap(k, i) + 2 * berth) ** 2);
      if (b < 0 && discriminant > 0) free = Math.min(free, Math.max(0, -b - Math.sqrt(discriminant)));
    }
    return free;
  }

  /**
   * Sets `aim` to the heading with the best mix of pointing at the waypoint and having open water ahead. Candidates
   * are turned away from the waypoint's bearing, not from the fish's, so that the choice holds still while it turns.
   */
  function chooseHeading(k: number, bearing: number, climb: number): void {
    const spec = specs[k], f = fish[k], intent = intents[k];
    const look = spec.length * 1.5, berth = spec.length * BERTH;
    // One more candidate, dead level, when the waypoint is so steeply above or below that all the others are
    // tilted the same way.
    const pitches = PITCH_OFFSETS.length + (Math.abs(climb) > PITCH_SPREAD ? 1 : 0);
    let best = -Infinity;
    for (let i = 0; i < YAW_OFFSETS.length; i++) {
      const offset = YAW_OFFSETS[i];
      for (let j = 0; j < pitches; j++) {
        const yaw = bearing + offset;
        const pitch = j < PITCH_OFFSETS.length ? clamp(climb + PITCH_OFFSETS[j], MAX_PITCH) : 0;
        const roomy = freeDistance(k, yaw, pitch, berth);
        // A heading with no room at all would leave the fish stuck facing it, so any other is better.
        const blocked = roomy < NO_ROOM && freeDistance(k, yaw, pitch, 0) < NO_ROOM;
        // Liking the side already chosen, and the way the fish now points, keeps it from dithering.
        const score =
          OPEN_WATER_WEIGHT * Math.min(1, roomy / look) -
          (blocked ? BLOCKED_PENALTY : 0) -
          Math.abs(offset) -
          Math.abs(pitch - climb) +
          (offset * intent.side > 0 ? SIDE_BONUS : 0) +
          AHEAD_BONUS * Math.cos(yaw - f.yaw);
        if (score > best) {
          best = score;
          aim.yaw = yaw;
          aim.pitch = pitch;
        }
      }
    }
    const offset = aim.yaw - bearing;
    if (offset !== 0) intent.side = Math.sign(offset);
  }

  function swim(k: number, dt: number): void {
    const spec = specs[k], f = fish[k], intent = intents[k];

    const toTarget = Math.hypot(intent.targetX - f.x, intent.targetY - f.y, intent.targetZ - f.z);
    intent.targetSeconds -= dt;
    intent.hoverSeconds -= dt;
    if (intent.targetSeconds <= 0 || toTarget < spec.length) chooseWaypoint(k);

    // A fish that has been held up, or has turned right round, wants something it cannot easily get to.
    intent.heldSeconds = intent.hoverSeconds <= 0 && f.speed < spec.cruise * 0.3 ? intent.heldSeconds + dt : 0;
    if (intent.heldSeconds > 2.5 || Math.abs(f.yaw - intent.yawAtWaypoint) > 1.75 * Math.PI) {
      intent.heldSeconds = 0;
      chooseWaypoint(k);
    }

    const bearing = Math.atan2(f.z - intent.targetZ, intent.targetX - f.x);
    const climb = Math.atan2(intent.targetY - f.y, Math.hypot(intent.targetX - f.x, intent.targetZ - f.z));
    chooseHeading(k, bearing, clamp(climb, MAX_PITCH));

    const yawError = Math.atan2(Math.sin(aim.yaw - f.yaw), Math.cos(aim.yaw - f.yaw));
    // Wide, lazy turns in open water; the full turn rate only as something gets close.
    const cramped = 1 - Math.min(1, freeDistance(k, f.yaw, f.pitch, 0) / (spec.length * 2.5));
    const yawRate = clamp(yawError * 1.5, spec.maxTurn * (OPEN_WATER_TURN + (1 - OPEN_WATER_TURN) * cramped));
    intent.yawRate += clamp(yawRate - intent.yawRate, spec.maxTurn * TURN_EASE * dt);
    f.yaw += intent.yawRate * dt;

    const pitchRate = clamp((aim.pitch - f.pitch) * 1.5, MAX_PITCH_RATE);
    intent.pitchRate += clamp(pitchRate - intent.pitchRate, MAX_PITCH_RATE * TURN_EASE * dt);
    f.pitch = clamp(f.pitch + intent.pitchRate * dt, MAX_PITCH);

    const hx = Math.cos(f.yaw) * Math.cos(f.pitch), hy = Math.sin(f.pitch), hz = -Math.sin(f.yaw) * Math.cos(f.pitch);
    // Slower while the heading is far off, so that turns are made slowly.
    const turning = Math.min(1, Math.abs(yawError) / (Math.PI / 2));
    const wanted = spec.cruise * (intent.hoverSeconds > 0 ? HOVER_PACE : intent.pace * (1 - 0.6 * turning));
    const limit = APPROACH_RATE * freeDistance(k, f.yaw, f.pitch, 0);
    const slowing = limit < f.speed ? BRAKING : ACCELERATION;
    f.speed += Math.min(ACCELERATION * dt, Math.max(-slowing * dt, Math.min(wanted, limit) - f.speed));

    f.x += hx * f.speed * dt;
    f.y += hy * f.speed * dt;
    f.z += hz * f.speed * dt;

    // Beats per second: a slow idle stroke, plus the beats that carry the fish forward.
    f.swimPhase += 2 * Math.PI * (0.6 + f.speed / (LENGTHS_PER_BEAT * spec.length)) * dt;
    f.bend += (intent.yawRate / spec.maxTurn - f.bend) * Math.min(1, 4 * dt);
  }

  for (let k = 0; k < specs.length; k++) spawn(k);
  const previous: FishState[] = fish.map((f) => ({ ...f }));

  return {
    fish,
    previous,
    step(dt) {
      for (let k = 0; k < fish.length; k++) copyState(fish[k], previous[k]);
      for (let k = 0; k < fish.length; k++) swim(k, dt);
    },
  };
}

/** Spreads a number in [-1, 1] toward -1 and 1. */
function towardEnds(value: number): number {
  return Math.sign(value) * Math.sqrt(Math.abs(value));
}

function clamp(value: number, limit: number): number {
  return Math.min(limit, Math.max(-limit, value));
}

/** Distance along one axis, moving at `rate` per metre travelled, until `position` passes `low` or `high`. */
function distanceToBound(position: number, rate: number, low: number, high: number): number {
  if (rate === 0) return Infinity;
  return Math.max(0, ((rate > 0 ? high : low) - position) / rate);
}

function copyState(from: FishState, to: FishState): void {
  to.x = from.x;
  to.y = from.y;
  to.z = from.z;
  to.yaw = from.yaw;
  to.pitch = from.pitch;
  to.speed = from.speed;
  to.swimPhase = from.swimPhase;
  to.bend = from.bend;
}
