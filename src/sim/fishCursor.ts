// How each fish takes the cursor: one more drive, laid over what its style wants. It only changes the `Wish`, so
// glass, decor and other fish are still `fishSteering.ts`'s to judge. It draws nothing from the seeded generator,
// and with no cursor it changes nothing at all.
import type { CursorState } from './cursor';
import type { Wish } from './fishDrives';
import { clamp } from './fishMath';
import type { FishSpec, FishState } from './fishMotion';
import type { Water } from './fishSteering';
import type { Vec3 } from './tank';

/**
 * How a species takes the cursor. `curious` comes to it and stays a respectful way off; `yield` keeps its calm and
 * bends its path to leave room; `wary` turns away early, unhurried; `dodge` bursts away from it; `hide` slips
 * behind the reef and peeks out later; `watch` does not move, and turns to face it, spreading its fins at a swipe.
 */
export type CursorManner = {
  manner: 'curious' | 'yield' | 'wary' | 'dodge' | 'hide' | 'watch';
  /** Metres from the line of the cursor that the fish keeps: comes up to, or stays beyond. */
  keep: number;
  /** Metres from the line within which it takes any notice. */
  notice: number;
  /** m/s of its dash when a swipe startles it; 0 for a fish that never dashes. */
  startled: number;
};

/** The cursor faster than this (m/s) is a swipe; below `CALM` it invites, and between, the curious lose heart. */
const SWIPE = 0.6;
const CALM = 0.12;
const UNEASY = 0.35;
/** Metres from the line within which a swipe startles. */
const SWIPE_RANGE = 0.2;
/** Seconds for a fright to pass. */
const FRIGHT_SECONDS = 1.7;
/** Seconds for interest in the cursor to rise or fall. */
const ENGAGE_SECONDS = 0.8;
/** Below this a fish is not interested enough to act. */
const ENGAGED = 0.25;
/** A dashing fish gains speed this fast, m/s². */
const DASH = 0.5;
/** The farthest, in radians, that a dodging fish bends its way from where it is heading. */
const SWERVE = 1.3;
/** Seconds a shy fish stays hidden, at least and at most, and then spends peeking. */
const HIDDEN = [4, 9] as const;
const PEEK_SECONDS = 4;
/** Seconds before a shy fish that found nowhere to hide looks again. */
const SEARCH_AGAIN = 1;
/** Metres a resting place is kept inside the floor and ceiling, which steering keeps off. */
const REST_ROOM = 0.012;
/** Metres a resting place moves to the front at a time, past decor that stands where it would be. */
const REST_FORWARD = 0.05;
/** Depth (metres in front of mid-depth) at which a curious fish comes to rest by the cursor. */
const REST_DEPTH = 0.06;

const unit = (value: number) => Math.min(1, Math.max(0, value));
/** A number in [0, 1) that is fish `k`'s own, for its delay and boldness: no two react in the same instant. */
const own = (k: number, trait: number) => {
  const x = Math.sin((k + 1) * 12.9898 + trait * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

export type Reactions = ReturnType<typeof createReactions>;

export function createReactions(
  specs: FishSpec[],
  water: Water,
  fish: FishState[],
  cursor: {
    state: CursorState;
    nearest(x: number, y: number, z: number, target: Vec3): number;
    atDepth(z: number, target: Vec3): void;
  },
  /** 1 for each fish that is feeding, which outweighs the cursor but not a fright. */
  busy: ArrayLike<number> = new Uint8Array(specs.length),
) {
  const count = specs.length;
  /** 0 to 1: how much fish `k` is taken up with the cursor, for better or worse. */
  const engaged = new Float64Array(count);
  const seen = new Float64Array(count);
  /** A fright: seconds until it takes hold (negative for none coming), how much is left, and what it is from. */
  const wait = new Float64Array(count).fill(-1);
  const fright = new Float64Array(count);
  const fromX = new Float64Array(count), fromY = new Float64Array(count), fromZ = new Float64Array(count);
  /** Whether a dodger may dodge again: the cursor has left it since it last did. */
  const armed = new Uint8Array(count).fill(1);
  /** A shy fish's hiding: seconds spent at it (0 when not hiding), its hiding place and where it was. */
  const hiding = new Float64Array(count);
  const hideX = new Float64Array(count), hideY = new Float64Array(count), hideZ = new Float64Array(count);
  const wasX = new Float64Array(count), wasY = new Float64Array(count), wasZ = new Float64Array(count);
  const searchWait = new Float64Array(count);
  /** Which side of the pointer a curious fish rests on: -1 left, 1 right, 0 not chosen. */
  const restSide = new Int8Array(count);
  /** The point of the line last asked for. */
  const point: Vec3 = { x: 0, y: 0, z: 0 };

  /** Metres from fish `k` to the line, leaving the nearest point of it in `point`. */
  const nearest = (k: number) => cursor.nearest(fish[k]!.x, fish[k]!.y, fish[k]!.z, point);

  function startle(k: number): void {
    wait[k] = 0.03 + 0.3 * own(k, 1);
    fromX[k] = point.x;
    fromY[k] = point.y;
    fromZ[k] = point.z;
  }

  /** Once a step for fish `k`, before its drive: what it has noticed. */
  function notice(k: number, dt: number): void {
    const manner = specs[k]!.cursor;
    if (!manner) return;
    const state = cursor.state;
    const distance = state.present ? nearest(k) : Infinity;
    seen[k] = state.present ? seen[k]! + dt : 0;

    if ((manner.startled > 0 || manner.manner === 'watch') && wait[k]! < 0 && fright[k]! < 0.3) {
      if (state.speed > SWIPE && distance < SWIPE_RANGE) startle(k);
      // A dodger does not wait to be swiped at.
      else if (manner.manner === 'dodge' && !busy[k] && armed[k] && engaged[k]! > ENGAGED && distance < manner.keep * 1.1) {
        armed[k] = 0;
        startle(k);
      }
    }
    if (distance > manner.keep * 1.2) armed[k] = 1;
    if (wait[k]! >= 0) {
      wait[k] = wait[k]! - dt;
      if (wait[k]! < 0) fright[k] = 1;
    } else fright[k] = Math.max(0, fright[k]! - dt / FRIGHT_SECONDS);

    const inviting = manner.manner === 'curious' || manner.manner === 'watch';
    const calm = inviting ? unit((UNEASY - state.speed) / (UNEASY - CALM)) : 1;
    const delay = 0.2 + 1.3 * own(k, 2);
    const target = state.present && seen[k]! > delay && distance < manner.notice ? state.interest * calm : 0;
    engaged[k] = engaged[k]! + (target - engaged[k]!) * Math.min(1, dt / ENGAGE_SECONDS);
    if (target === 0 && engaged[k]! < 0.01) engaged[k] = 0;
  }

  /** How many solid things stand close about fish `k` at (`x`, `y`, `z`), to shelter among, up to four. */
  function shelter(k: number, x: number, y: number, z: number): number {
    let about = 0;
    for (let n = 0; n < water.obstacles.length && about < 4; n++) {
      const thing = water.obstacles[n]!;
      const dx = thing.x - x, dz = thing.z - z, near = thing.radius + water.length[k]!;
      // It has to reach at least the fish's lower half.
      if (thing.height > y - water.halfHeight[k]! * 0.5 && dx * dx + dz * dz < near * near) about++;
    }
    return about;
  }

  /**
   * Looks for a pocket among the rocks and corals, near by, away from the line and as far back as it can get;
   * false if there is none.
   */
  function findCover(k: number): boolean {
    const f = fish[k]!;
    let best = -Infinity;
    for (let across = -8; across <= 8; across++) {
      for (let back = -2; back <= 10; back++) {
        const x = f.x + across * 0.035, z = f.z - back * 0.035;
        if (Math.abs(x) > water.halfWidthAt(k, z) || Math.abs(z) > water.halfDepth[k]!) continue;
        const y = water.floorAt(k, x, z) + 0.004;
        const about = shelter(k, x, y, z);
        if (about === 0 || !water.isOpen(k, x, y, z)) continue;
        const flat = Math.hypot(x - f.x, z - f.z);
        const clear = water.freeDistance(k, Math.atan2(f.z - z, x - f.x), 0, 0, true) >= flat;
        const worth =
          0.09 * about + 1.5 * Math.min(0.22, cursor.nearest(x, y, z, point)) + 0.8 * (f.z - z) - 0.5 * flat +
          (clear ? 0.12 : 0);
        if (worth > best) {
          best = worth;
          hideX[k] = x;
          hideY[k] = y;
          hideZ[k] = z;
        }
      }
    }
    return best > -Infinity;
  }

  /** Swims `wish` to (`x`, `y`, `z`) at up to `speed`, and there faces (`lookX`, `lookZ`). */
  function makeFor(
    k: number,
    wish: Wish,
    x: number,
    y: number,
    z: number,
    speed: number,
    lookX: number,
    lookZ: number,
  ): void {
    const f = fish[k]!;
    const dx = x - f.x, dy = y - f.y, dz = z - f.z;
    const flat = Math.hypot(dx, dz);
    wish.driftX = clamp(dx * 0.6, 0.012);
    wish.driftY = clamp(dy * 0.8, 0.014);
    wish.driftZ = clamp(dz * 0.6, 0.012);
    wish.turn = 0.9;
    if (flat > 0.03) {
      wish.steer = true;
      wish.yaw = Math.atan2(-dz, dx);
      wish.pitch = Math.atan2(dy, Math.max(flat, 0.05));
      wish.speed = Math.min(speed, 0.008 + flat * 1.5);
      wish.slowInTurns = 0.7;
      wish.look = Math.max(water.length[k]!, Math.min(0.2, flat));
      return;
    }
    wish.steer = false;
    wish.speed = clamp((dx * Math.cos(f.yaw) - dz * Math.sin(f.yaw)) * 0.6, 0.008);
    wish.yaw = Math.atan2(f.z - lookZ, lookX - f.x);
    wish.pitch = 0;
  }

  /** Shy: behind the reef, a while there, a peek, and out again. Returns false when it is not hiding. */
  function hide(k: number, dt: number, wish: Wish): boolean {
    const manner = specs[k]!.cursor!, f = fish[k]!;
    const distance = nearest(k);
    const cornered = fright[k]! > 0 || (engaged[k]! > ENGAGED && distance < manner.keep);
    // Cornered while out of cover: off behind something.
    const followed = hiding[k]! > 1.5 && cursor.nearest(hideX[k]!, hideY[k]!, hideZ[k]!, point) < manner.keep * 0.3;
    searchWait[k] = Math.max(0, searchWait[k]! - dt);
    if (cornered && searchWait[k] === 0 && (hiding[k] === 0 || followed)) {
      if (findCover(k)) {
        if (hiding[k] === 0) {
          wasX[k] = f.x;
          wasY[k] = f.y;
          wasZ[k] = f.z;
        }
        hiding[k] = dt;
      } else searchWait[k] = SEARCH_AGAIN;
    }
    if (hiding[k] === 0) return false;
    hiding[k] = hiding[k]! + dt;
    const patience = HIDDEN[0] + (HIDDEN[1] - HIDDEN[0]) * (1 - own(k, 3));
    // With the cursor gone it dares sooner.
    const peekAt = engaged[k]! > ENGAGED ? patience : 2.5;
    wish.beat = 0;
    if (hiding[k]! > peekAt + PEEK_SECONDS) {
      hiding[k] = 0;
      return false;
    }
    const peeking = hiding[k]! > peekAt;
    const share = peeking ? 0.6 : 0;
    const dash = peeking ? 0.012 : manner.startled * (hiding[k]! < 2 ? 1 : 0.3);
    if (!peeking && hiding[k]! < 1.5) {
      wish.acceleration = DASH;
      wish.beat = 1;
    }
    makeFor(
      k,
      wish,
      hideX[k]! + (wasX[k]! - hideX[k]!) * share,
      hideY[k]! + (wasY[k]! - hideY[k]!) * share,
      hideZ[k]! + (wasZ[k]! - hideZ[k]!) * share,
      dash,
      wasX[k]!,
      wasZ[k]!,
    );
    return true;
  }

  /** A dash away from what startled it, each a little its own way. */
  function flee(k: number, wish: Wish): void {
    const manner = specs[k]!.cursor!, f = fish[k]!;
    const dx = f.x - fromX[k]!, dy = f.y - fromY[k]!, dz = f.z - fromZ[k]!;
    const away = Math.atan2(-dz, dx) + 2.4 * (own(k, 4) - 0.5);
    const hard = Math.sqrt(fright[k]!);
    const far = Math.hypot(dx, dy, dz) || 1;
    // A dodger does not turn back, which would cost it its speed: it swerves aside and past.
    const dodger = manner.manner === 'dodge';
    const off = Math.atan2(Math.sin(away - f.yaw), Math.cos(away - f.yaw));
    wish.steer = true;
    wish.yaw = dodger && Math.abs(off) > SWERVE ? f.yaw + (off < 0 ? -SWERVE : SWERVE) : away;
    wish.pitch = clamp(dy / far + 0.5 * (own(k, 5) - 0.5), 0.35);
    wish.speed = Math.max(specs[k]!.cruise, manner.startled * hard);
    wish.turn = 1;
    wish.slowInTurns = dodger ? 0 : 0.5;
    wish.look = 0.18;
    wish.beat = 1;
    wish.acceleration = DASH;
    // The fins get it moving before it has turned.
    wish.driftX = (dx / far) * 0.035 * hard;
    wish.driftY = (dy / far) * 0.02 * hard;
    wish.driftZ = (dz / far) * 0.035 * hard;
  }

  /** Where `restBy` found: written anew each time. */
  const rest = { x: 0, y: 0, z: 0 };

  /** `height`, brought inside the water fish `k` may use over (`x`, `z`), with a little room to steer in. */
  const within = (k: number, x: number, height: number, z: number) =>
    Math.min(water.ceilingAt(k, z) - REST_ROOM, Math.max(water.floorAt(k, x, z) + REST_ROOM, height));

  /**
   * Sets `rest` to where curious fish `k` comes to rest by the line: beside the pointer and in front of it, where
   * the hand of the mouse does not cover it, and a little below, to look up at it. Where the water does not reach
   * there, as near as it does. Where decor stands there, on the other side or farther to the front, and only where
   * it stands all the way to the glass, over it.
   */
  function restBy(k: number): void {
    const keep = specs[k]!.cursor!.keep;
    const front = water.halfDepth[k]!;
    for (let depth = Math.min(REST_DEPTH, front); ; depth = Math.min(front, depth + REST_FORWARD)) {
      cursor.atDepth(depth, point);
      if (restSide[k] === 0) restSide[k] = fish[k]!.x < point.x ? -1 : 1;
      for (let turn = 1; turn >= -1; turn -= 2) {
        const side = restSide[k]! * turn;
        const x = point.x + side * keep * 1.15;
        // Against the glass there is only the other side.
        if (Math.abs(x) > water.halfWidthAt(k, depth)) continue;
        const y = within(k, x, point.y - keep * 0.45, depth);
        if (!water.isOpen(k, x, y, depth)) continue;
        restSide[k] = side;
        rest.x = x;
        rest.y = y;
        rest.z = depth;
        return;
      }
      if (depth >= front) break;
    }
    rest.z = Math.min(REST_DEPTH, front);
    cursor.atDepth(rest.z, point);
    rest.x = point.x + restSide[k]! * keep * 1.15;
    rest.y = within(k, rest.x, point.y - keep * 0.45, rest.z);
    const top = water.ceilingAt(k, rest.z) - REST_ROOM;
    while (rest.y < top && !water.isOpen(k, rest.x, rest.y, rest.z)) rest.y += REST_ROOM;
  }

  /** Lays fish `k`'s reaction over what its style wants. */
  function react(k: number, dt: number, wish: Wish): void {
    const spec = specs[k]!, manner = spec.cursor;
    if (!manner) return;
    if (manner.manner === 'hide' && (hiding[k]! > 0 || fright[k]! > 0 || engaged[k]! > 0)) {
      if (hide(k, dt, wish)) return;
    }
    if (fright[k]! > 0 && manner.startled > 0) return flee(k, wish);
    const much = engaged[k]!;
    // A shoal's curiosity is worked into its own movement: see `shoal` in `fishShoal.ts`.
    if (much === 0 || spec.style === 'shoal') return;

    const f = fish[k]!;
    const distance = nearest(k) || 1e-4;
    const ax = (f.x - point.x) / distance, ay = (f.y - point.y) / distance, az = (f.z - point.z) / distance;
    switch (manner.manner) {
      case 'curious': {
        if (much < ENGAGED) {
          restSide[k] = 0;
          return;
        }
        restBy(k);
        const tx = rest.x, ty = rest.y, tz = rest.z;
        // It faces the pointer itself.
        nearest(k);
        const dx = tx - f.x, dy = ty - f.y, dz = tz - f.z;
        const apart = Math.hypot(dx, dy, dz);
        wish.beat = 1;
        wish.turn = 0.8;
        wish.driftX = clamp(dx * 0.5, 0.012);
        wish.driftY = clamp(dy * 0.6, 0.012);
        wish.driftZ = clamp(dz * 0.5, 0.012);
        if (apart > 0.035) {
          wish.steer = true;
          wish.yaw = Math.atan2(-dz, dx);
          wish.pitch = Math.atan2(dy, Math.max(Math.hypot(dx, dz), 0.05));
          wish.speed = Math.min(spec.cruise, 0.006 + apart * 0.5) * much;
          wish.slowInTurns = 0.6;
          wish.look = Math.max(water.length[k]!, Math.min(0.2, apart));
          return;
        }
        const toX = point.x - f.x, toZ = point.z - f.z;
        wish.steer = false;
        wish.yaw = Math.hypot(toX, toZ) > 0.012 ? Math.atan2(-toZ, toX) : f.yaw;
        wish.pitch = clamp(Math.atan2(point.y - f.y, Math.hypot(toX, toZ)), spec.maxTilt ?? 0.4);
        wish.speed = clamp((dx * Math.cos(f.yaw) - dz * Math.sin(f.yaw)) * 0.5, 0.008);
        return;
      }
      case 'watch': {
        const toX = point.x - f.x, toZ = point.z - f.z;
        if (much < ENGAGED || Math.hypot(toX, toZ) < 0.012) return;
        wish.steer = false;
        wish.yaw = Math.atan2(-toZ, toX);
        wish.pitch = clamp(Math.atan2(point.y - f.y, Math.hypot(toX, toZ)), spec.maxTilt ?? 0.4);
        wish.speed = 0;
        wish.driftX = wish.driftZ = 0;
        return;
      }
      default: {
        // Leave room: the nearer the line, the more the way bends from it.
        const room = much * unit((manner.keep - distance) / (manner.keep * 0.6));
        if (room === 0) return;
        const bend = room * (manner.manner === 'yield' ? 2.5 : 4);
        const hx = Math.cos(wish.yaw) + ax * bend, hz = -Math.sin(wish.yaw) + az * bend;
        wish.steer = true;
        wish.yaw = Math.atan2(-hz, hx);
        wish.pitch = clamp(wish.pitch + ay * room, 0.4);
        wish.look = Math.max(wish.look, water.length[k]! * 1.5);
        wish.turn = Math.max(wish.turn, 0.45 + 0.4 * room);
        // A resting fish moves off too.
        if (manner.manner !== 'yield') wish.speed = Math.max(wish.speed, spec.cruise * 1.1 * room);
        else wish.speed = Math.max(wish.speed, spec.cruise * 0.8 * room);
      }
    }
  }

  return {
    engaged,
    point,
    nearest,
    /** Metres from (`x`, `y`, `z`) to the line, leaving the nearest point of it in `point`. */
    distanceFrom: (x: number, y: number, z: number) => cursor.nearest(x, y, z, point),
    notice,
    react,
    /** Whether fish `k` is in a fright it dashes from. */
    frightened: (k: number) => fright[k]! > 0 && (specs[k]!.cursor?.startled ?? 0) > 0,
    /** Brings a hiding fish out for good. */
    comeOut(k: number): void {
      hiding[k] = 0;
    },
    /** 0 to 1: how far fish `k` spreads its fins at a fright it stands its ground through. */
    flare: (k: number) => (specs[k]!.cursor?.manner === 'watch' ? fright[k]! : 0),
  };
}
