// The fish of one tank: seeded, stepped at a fixed rate. Each spec names its style of swimming and its numbers;
// `fishDrives.ts` turns those into what a fish wants of each step, this moves it toward that, and
// `fishSteering.ts` says where the water lets it go.
import { createCursor, type Sight } from './cursor';
import { clamp } from './fishMath';
import { createReactions, type CursorManner } from './fishCursor';
import { createFeeding, type FeedingManner } from './fishFeeding';
import { createDrives, createIntent, type Intent } from './fishDrives';
import { createWater, HARD_GAP, MAX_PITCH } from './fishSteering';
import type { Food } from './food';
import type { Placement } from './layout';
import type { TankDims } from './tank';

/**
 * How a fish gets about. `glide` swims unhurriedly from place to place; `cruise` laps the open water; `hover`
 * goes from thing to thing, hanging before each to look; `forage` darts between them low down and pecks; `shoal`
 * hangs together with its own kind.
 */
export type Style = 'glide' | 'cruise' | 'hover' | 'forage' | 'shoal';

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
  /**
   * Metres its fins spread out about its centre, for a fish with long ones that stand out all round: other fish are
   * kept clear of them, not only of its body.
   */
  finReach?: number;
  /** Usual swimming speed, m/s. */
  cruise: number;
  /** Fastest turn, rad/s. */
  maxTurn: number;
  /** Lowest and highest height the fish likes, as fractions of the tank height. */
  depthBand: [number, number];
  /** The least height of its centre, as a fraction of the tank height, for a fish to be seen whole above the reef. */
  keepAbove?: number;
  /** `glide` if not given. */
  style?: Style;
  /** Fish of this spec differ in size by up to this share of the length, more or less. */
  sizeSpread?: number;
  /**
   * Swims in bursts: seconds of beating and seconds of gliding (or rowing) between, and the speed of a burst as
   * a multiple of the cruising speed.
   */
  burst?: { boost: number; beat: readonly [number, number]; glide: readonly [number, number] };
  /** Pectoral strokes a second at rest, and how many more for each metre a second. */
  fin?: { rest: number; perMetre: number };
  /** m/s². Speeding up, and braking in front of something. */
  acceleration?: number;
  braking?: number;
  /** Radians a fish that stops to look may tilt its nose down or up. */
  maxTilt?: number;
  /** Seconds it stays by each thing it visits. */
  linger?: readonly [number, number];
  /** How it takes the cursor; a fish with none takes no notice. */
  cursor?: CursorManner;
  /** How it takes food; a fish with none takes no notice. */
  feeding?: FeedingManner;
};

/** Something a visiting fish may come to look at. */
export type Interest = { x: number; y: number; z: number; kind: 'coral' | 'gold' | 'lava' };

/**
 * One fish after a simulation step. `yaw` is the rotation about +y as three.js applies it: at 0 the fish faces +x,
 * at +PI/2 it faces -z (away from the viewer), so a growing yaw is a turn to the fish's left. `pitch` is then applied
 * about the fish's own +z axis and is positive nose up (`rotation.set(0, yaw, pitch, 'YZX')`). The heading is
 * (cos yaw cos pitch, sin pitch, -sin yaw cos pitch).
 *
 * `yaw`, `swimPhase` and `finPhase` accumulate without wrapping, so two states can be interpolated linearly.
 */
export type FishState = {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  /** m/s along the heading; negative while backing. */
  speed: number;
  /** Radians of the tail beat. */
  swimPhase: number;
  /** How hard the body is curved into a turn, -1 to 1: the smoothed turn rate over `maxTurn`, same sign as yaw. */
  bend: number;
  /** How hard the tail is beating, 0 (held still, gliding or rowing) to 1. */
  beat: number;
  /** Radians of the pectoral stroke, which has a time of its own. */
  finPhase: number;
  /** How wide the pectorals are stroking, against their usual sweep. */
  stroke: number;
  /** How hard they are held out to brake or back, 0 to 1. */
  brake: number;
  /** The fish's own size against its spec's. */
  scale: number;
};

/** A fish with less than this many body lengths of way, for this long, is shut in, and rises at `LIFT` m/s. */
const SHUT_IN = 0.25;
const SHUT_SECONDS = 1.5;
const LIFT = 0.018;
/** Body lengths a fish travels for each tail beat, on top of its slow idle stroke. */
export const LENGTHS_PER_BEAT = 0.7;
const MAX_PITCH_RATE = 0.6;
/** Heads tip to look and peck faster than a swimming fish noses up or down. */
const TILT_RATE = 1.6;
/** Above this pitch (radians) a fish levels out before it sets off. */
const STEEP = 0.5;
/** How quickly turn rates build up, in multiples of the fastest rate per second. */
const TURN_EASE = 3;
/** m/s². Speeding up and ordinary slowing are gentle; braking in front of something is firmer. */
const ACCELERATION = 0.05;
const BRAKING = 0.2;
/** A fish never goes faster than this times the free distance ahead (1/s), so it slows before it has to turn. */
const APPROACH_RATE = 1.2;
/** Pectoral strokes a second for a spec that names none. */
const FIN = { rest: 1, perMetre: 20 } as const;

export function createFishSim(
  specs: FishSpec[],
  d: TankDims,
  obstacles: Placement[],
  rng: () => number,
  interests: readonly Interest[] = [],
  /** What there is to eat: the caller steps it, before the fish. */
  food?: Food,
): {
  fish: FishState[];
  previous: FishState[];
  /** By fish: pellets eaten so far, and the place in the food's pool of the one it is after, or -1. */
  eaten: Int32Array;
  claims: Int16Array;
  /** One step, with the view ray through the pointer (null or none for no cursor) and the clicks so far. */
  step(dt: number, sight?: Sight | null, clicks?: number): void;
} {
  const fish: FishState[] = [];
  const intents: Intent[] = [];
  const between = (low: number, high: number) => low + (high - low) * rng();
  const scales = specs.map((spec) => (spec.sizeSpread ? 1 + between(-spec.sizeSpread, spec.sizeSpread) : 1));
  const water = createWater(specs, scales, d, obstacles, fish);
  const cursor = createCursor(d);
  const busy = new Uint8Array(specs.length);
  const reactions = createReactions(specs, water, fish, cursor, busy);
  const feeding = food ? createFeeding(specs, water, fish, food, reactions, busy) : null;
  const drives = createDrives(specs, water, fish, intents, interests, rng, reactions);
  const { wish, groups } = drives;
  const { aim } = water;

  /** Puts fish `k` somewhere open and clear of the fish already placed. */
  function spawn(k: number): void {
    const spec = specs[k]!, style = spec.style ?? 'glide', group = groups[k];
    const f: FishState = {
      x: 0, y: 0, z: 0, yaw: 0, pitch: 0, speed: 0, swimPhase: between(0, 2 * Math.PI), bend: 0,
      beat: 1, finPhase: 0, stroke: 1, brake: 0, scale: scales[k]!,
    };
    f.finPhase = f.swimPhase;
    // A shoal starts together, about its first goal.
    const huddle = style === 'shoal' ? group! : null;
    // The open spot farthest from the other fish. In a crowded tank it may still be a tight one, or even shut in
    // by decor, and then the steering has to work the fish free.
    let best = -Infinity, bestX = 0, bestY = 0, bestZ = 0;
    for (let attempt = 0; attempt < 1000; attempt++) {
      let x: number, y: number, z: number;
      if (huddle) {
        const spread = water.length[k]! * (2 + attempt * 0.01);
        x = huddle.anchorX + between(-spread, spread);
        z = huddle.anchorZ + between(-spread, spread) * 0.6;
        y = Math.min(
          water.ceilingAt(k, z),
          Math.max(water.floorAt(k, x, z), huddle.anchorY + between(-spread, spread) * 0.5),
        );
        if (Math.abs(x) > water.halfWidthAt(k, z) || Math.abs(z) > water.halfDepth[k]!) continue;
      } else {
        const across = between(-1, 1);
        z = between(-water.halfDepth[k]!, water.halfDepth[k]!);
        x = across * water.halfWidthAt(k, z);
        y = drives.heightInBand(k, x, z);
      }
      let room = Infinity, comfortable = true;
      for (let i = 0; i < fish.length; i++) {
        const spare = Math.hypot(x - fish[i]!.x, y - fish[i]!.y, z - fish[i]!.z) - water.gap(k, i);
        room = Math.min(room, spare);
        comfortable &&= spare > water.gap(k, i) / (huddle ? 5 : 2);
      }
      const open = water.isOpen(k, x, y, z);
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
    const intent = createIntent();
    intents.push(intent);
    if (style === 'glide') {
      drives.chooseWaypoint(k);
      f.yaw = Math.atan2(f.z - intent.targetZ, intent.targetX - f.x);
      intent.yawAtWaypoint = f.yaw;
      // A fish that swims in bursts starts somewhere in one.
      if (spec.burst) intent.burstSeconds = between(...spec.burst.beat);
      return;
    }
    intent.quirk = rng();
    intent.pace = between(0.88, 1.12);
    intent.burstSeconds = rng();
    if (style === 'shoal') f.yaw = group!.heading + between(-0.3, 0.3);
    else if (style === 'cruise') {
      // Heading along the lap.
      const at = Math.atan2((f.z - group!.lapZ) / group!.lapDepth, f.x / group!.lapWidth) + group!.round * 0.55;
      f.yaw = Math.atan2(f.z - group!.lapZ - group!.lapDepth * Math.sin(at), group!.lapWidth * Math.cos(at) - f.x);
      f.speed = spec.cruise * 0.5;
    } else {
      intent.thing = -1;
      drives.chooseSpot(k);
      f.yaw = Math.atan2(f.z - intent.targetZ, intent.targetX - f.x);
    }
  }

  /**
   * Moving from (`fromX`, `fromY`, `fromZ`), fish `k` may have pressed closer on a fish it is already too near.
   * Only the part of the move that closes in is taken back, so that it slides past; where that leaves it pressing
   * still, or against something else, the whole move is.
   */
  function giveWay(k: number, f: FishState, fromX: number, fromY: number, fromZ: number): void {
    let pressed = false;
    for (let pass = 0; pass < 2; pass++) {
      pressed = false;
      for (let i = 0; i < fish.length; i++) {
        if (i === k) continue;
        const o = fish[i]!;
        const near = water.gap(k, i) * HARD_GAP;
        const nx = f.x - o.x, ny = f.y - o.y, nz = f.z - o.z;
        const now = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (now >= near || now === 0) continue;
        const keep = Math.min(near, Math.hypot(fromX - o.x, fromY - o.y, fromZ - o.z));
        if (now >= keep - 1e-9) continue;
        pressed = true;
        if (pass > 0) break;
        f.x = o.x + (nx * keep) / now;
        f.y = o.y + (ny * keep) / now;
        f.z = o.z + (nz * keep) / now;
      }
      if (!pressed) break;
    }
    const past = water.past(k, f.x, f.y, f.z);
    if (pressed || (past > 0 && past > water.past(k, fromX, fromY, fromZ) + 1e-9)) {
      f.x = fromX;
      f.y = fromY;
      f.z = fromZ;
    }
  }

  /** Turns, speeds and places fish `k` as `wish` asks and the water allows. */
  function move(k: number, dt: number): void {
    const spec = specs[k]!, f = fish[k]!, intent = intents[k]!;
    const gliding = (spec.style ?? 'glide') === 'glide';
    const length = water.length[k]!;
    const maxTilt = Math.max(MAX_PITCH, spec.maxTilt ?? 0);

    const yawBefore = f.yaw, pitchBefore = f.pitch;
    let yaw = wish.yaw, pitch = wish.pitch;
    if (wish.steer) {
      water.chooseHeading(k, yaw, Math.min(MAX_PITCH, Math.max(-MAX_PITCH, pitch)), wish.look, intent.side);
      intent.side = aim.side;
      yaw = aim.yaw;
      pitch = aim.pitch;
    } else if (pitch !== 0) {
      // Tipping to look: only as far as there is room under the nose.
      pitch = clamp(pitch, Math.min(maxTilt, water.tiltRoom(k, pitch)));
    }

    const yawError = Math.atan2(Math.sin(yaw - f.yaw), Math.cos(yaw - f.yaw));
    // Wide, lazy turns in open water; the full turn rate only as something gets close.
    const cramped = wish.steer ? 1 - Math.min(1, water.freeDistance(k, f.yaw, f.pitch, 0) / (length * 2.5)) : 0;
    const yawRate = clamp(yawError * 1.5, spec.maxTurn * (wish.turn + (1 - wish.turn) * cramped));
    intent.yawRate += clamp(yawRate - intent.yawRate, spec.maxTurn * TURN_EASE * dt);
    f.yaw += intent.yawRate * dt;

    const steep = !wish.steer || Math.abs(f.pitch) > MAX_PITCH;
    const pitchLimit = steep && spec.maxTilt ? TILT_RATE : MAX_PITCH_RATE;
    const pitchRate = clamp((pitch - f.pitch) * (spec.maxTilt ? 3 : 1.5), pitchLimit);
    intent.pitchRate += clamp(pitchRate - intent.pitchRate, pitchLimit * TURN_EASE * dt);
    f.pitch = clamp(f.pitch + intent.pitchRate * dt, maxTilt);

    const hx = Math.cos(f.yaw) * Math.cos(f.pitch), hy = Math.sin(f.pitch), hz = -Math.sin(f.yaw) * Math.cos(f.pitch);
    // Slower while the heading is far off, so that turns are made slowly.
    const turning = Math.min(1, Math.abs(yawError) / (Math.PI / 2));
    let wanted = wish.speed * (1 - wish.slowInTurns * turning);
    if (Math.abs(f.pitch) > STEEP) wanted = 0;
    const limit = wanted < 0 || f.speed < 0
      ? water.speedLimit(k, f.yaw + Math.PI, -f.pitch, APPROACH_RATE)
      : water.speedLimit(k, f.yaw, f.pitch, APPROACH_RATE);
    const before = f.speed;
    const target = wanted >= 0 ? Math.min(wanted, limit) : Math.max(wanted, -limit);
    const change = target - before;
    // Toward rest, or past it, is braking, which in front of something is firm.
    const slowing = change * before < 0;
    const braking = spec.braking ?? BRAKING;
    const acceleration = wish.acceleration || (spec.acceleration ?? ACCELERATION);
    const rate = Math.abs(before) > limit ? braking : slowing ? Math.max(acceleration, braking / 4) : acceleration;
    f.speed += clamp(change, rate * dt);

    // Shut in: nowhere to go ahead or to any side, as in a pocket between corals that stand above it. The only way
    // out is up, which its fins can manage.
    if (!gliding) {
      const way = wish.steer ? water.freeDistance(k, yaw, pitch, 0) : length;
      intent.shutSeconds = way < length * SHUT_IN && Math.abs(f.speed) < 0.004 ? intent.shutSeconds + dt : 0;
      if (intent.shutSeconds > SHUT_SECONDS) intent.lifting = true;
      // Not steering, `way` is `length`: it is not looking for a way out.
      else if (way >= length) intent.lifting = false;
      if (intent.lifting) {
        wish.driftX = wish.driftZ = 0;
        wish.driftY = LIFT;
      }
    }

    // The fins' own movement, eased in and out.
    const ease = Math.min(1, 3 * dt);
    intent.driftX += (wish.driftX - intent.driftX) * ease;
    intent.driftY += (wish.driftY - intent.driftY) * ease;
    intent.driftZ += (wish.driftZ - intent.driftZ) * ease;

    const fromX = f.x, fromY = f.y, fromZ = f.z;
    f.x += hx * f.speed * dt;
    f.y += hy * f.speed * dt;
    f.z += hz * f.speed * dt;
    // Braking takes room, and a turn can bring the glass or a coral into a fish's way with too little of it left:
    // it goes no further into what its body would touch.
    water.slide(k, f, fromX, fromY, fromZ);
    if (!gliding) {
      // Sculling never takes a fish anywhere it could not swim to.
      const x = f.x + intent.driftX * dt, y = f.y + intent.driftY * dt, z = f.z + intent.driftZ * dt;
      if (
        Math.abs(x) <= water.halfWidthAt(k, z) &&
        Math.abs(z) <= water.halfDepth[k]! &&
        y <= water.ceilingAt(k, z) &&
        y >= water.floorAt(k, x, z) &&
        // A fish that has ended up inside a margin may still make its way out of it, upward.
        (water.isOpen(k, x, y, z) || (y > f.y && !water.isOpen(k, f.x, f.y, f.z)))
      ) {
        f.x = x;
        f.y = y;
        f.z = z;
      }
      giveWay(k, f, fromX, fromY, fromZ);
    }

    // Tilted to look or peck, a turn or a step can swing the nose or tail down into something that the middle of
    // the fish clears: whichever of turn, tilt and step did it is not made.
    const dug = water.tips(k, f.x, f.y, f.z, f.yaw, f.pitch);
    if (dug > 0) {
      const was = Math.max(0, water.tips(k, fromX, fromY, fromZ, yawBefore, pitchBefore)) + 1e-9;
      if (dug > was) f.yaw = yawBefore;
      if (water.tips(k, f.x, f.y, f.z, f.yaw, f.pitch) > was) {
        // Levelling out would put an end into the floor or a coral, and a fish tilted far does not swim: its fins
        // lift it until there is room, or it would hang there for good.
        if (Math.abs(f.pitch) < Math.abs(pitchBefore)) intent.driftY = LIFT;
        f.pitch = pitchBefore;
      }
      if (water.tips(k, f.x, f.y, f.z, f.yaw, f.pitch) > was) {
        f.x = fromX;
        f.y = fromY;
        f.z = fromZ;
      }
    }

    // Beats per second: a slow idle stroke, plus the beats that carry the fish forward.
    f.swimPhase += 2 * Math.PI * (0.6 + Math.abs(f.speed) / (LENGTHS_PER_BEAT * length)) * dt;
    f.bend += (intent.yawRate / spec.maxTurn - f.bend) * Math.min(1, 4 * dt);
    f.beat += (wish.beat - f.beat) * Math.min(1, 6 * dt);

    const fin = spec.fin ?? FIN;
    let brake = 0, stroke = 1;
    if (!gliding) {
      const sculling = Math.hypot(intent.driftX, intent.driftY, intent.driftZ);
      // Held out to stop or to back.
      if (f.speed < -0.003) brake = 0.7;
      else if (slowing && Math.abs(change) > 0.006) brake = Math.min(1, Math.abs(change) * 25);
      // A tail that drives leaves the pectorals little to do.
      stroke = spec.burst && wish.beat > 0.5
        ? 0.3
        : 0.75 + Math.min(0.5, sculling * 30 + Math.abs(f.bend) * 0.6 + (change > 0.01 ? 0.3 : 0));
    }
    // A fright that moves nothing shows in the fins alone.
    brake = Math.max(brake, reactions.flare(k));
    f.brake += (brake - f.brake) * Math.min(1, 5 * dt);
    f.stroke += (stroke - f.stroke) * Math.min(1, 4 * dt);
    f.finPhase += 2 * Math.PI * (fin.rest + fin.perMetre * Math.abs(f.speed)) * (1 + 0.3 * f.brake) * dt;
  }

  for (let n = 0; n < drives.allGroups.length; n++) drives.begin(drives.allGroups[n]!);
  for (let k = 0; k < specs.length; k++) spawn(k);
  const previous: FishState[] = fish.map((f) => ({ ...f }));

  return {
    fish,
    previous,
    eaten: feeding?.eaten ?? new Int32Array(specs.length),
    claims: feeding?.claims ?? new Int16Array(specs.length).fill(-1),
    step(dt, sight = null, clicks = 0) {
      for (let k = 0; k < fish.length; k++) copyState(fish[k]!, previous[k]!);
      cursor.step(dt, sight, clicks);
      for (let k = 0; k < fish.length; k++) reactions.notice(k, dt);
      drives.advance(dt);
      feeding?.advance(dt);
      for (let k = 0; k < fish.length; k++) {
        water.survey(k);
        drives.drive(k, dt);
        if (!feeding?.feed(k, dt, wish)) reactions.react(k, dt, wish);
        move(k, dt);
      }
    },
  };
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
  to.beat = from.beat;
  to.finPhase = from.finPhase;
  to.stroke = from.stroke;
  to.brake = from.brake;
  to.scale = from.scale;
}
