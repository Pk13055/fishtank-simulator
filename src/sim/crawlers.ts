// The snail and the bat star, on the glass at the back and sides. A small simulation of their own: seeded, stepped with
// the fish, and nothing the fish have to know of, as both lie flat on the glass.
//
// The snail wanders the glass from one place to another, stops and feels about, and every few minutes loses its
// grip: one edge peels off, it draws in, tumbles down, hops once on the gravel, rests, comes out, rights itself
// after a couple of tries, crawls to glass near by, hurrying a little, and climbs again. About two falls in
// three are seen all the way; the others may end behind something.
import { bedHeight } from './bed';
import { createFloorGrid } from './floorGrid';
import { isInStone } from './footprint';
import type { Placement } from './layout';
import { createSight, isHidden, PANES, type PaneId } from './paneGlass';
import { SHELL_DROP, SHELL_HULL } from './snailShell';
import { tankScale, type TankDims } from './tank';
import { faceTurn, mixTurns, rotate, turnAbout, type Turn } from './turn';
import { windowOnPane } from './windowGeometry';

/** Lengths of the two, in metres in the 130 cm tank: the snail from shell to feelers, the star across. */
export const SNAIL_LENGTH = 0.04;
export const STAR_ACROSS = 0.07;
/**
 * The snail's centre, about which it tumbles, above its sole, and how far about it stays clear of stone when
 * drawn in, both as shares of its length.
 */
const CENTRE_HEIGHT = 0.2;
const SHELL_REACH = 0.28;

/** Speeds in metres a second. After a fall it hurries until it has got where it was going. */
const CRAWL_SPEED = 0.001;
const HURRY_SPEED = 0.0014;
/** Until it has climbed into sight, where mostly nobody sees it. */
const CLIMB_SPEED = 0.0022;
const GRAVEL_SPEED = 0.0028;
const STAR_IDLE_SPEED = 0.0001;
const STAR_MOVING_SPEED = 0.00017;
/** The snail's fall: its terminal speed lies in this range. */
const SINK_SLOW = 0.065;
const SINK_FAST = 0.095;
/**
 * The first loss of grip, seconds, and how long it then stays up before the next, counted from when it has climbed
 * into sight: now and then long, in which the snail gets high up, as into the window, or across the tank, and then
 * counted from when it got onto the glass. It is never longer than `OUT_OF_SIGHT` in getting into sight.
 */
const FIRST_FALL = [30, 44] as const;
const STAY = [15, 45] as const;
const LONG_STAY = [220, 270] as const;
const OUT_OF_SIGHT = 120;
const LONG_STAY_SHARE = 0.1;
/** A fall that is to be seen waits for a place from which it is, at most this long after it is due. */
const FALL_WAIT = 60;
/** The latest the first fall comes. */
const FIRST_FALL_BY = 88;
/** Where it is bound across the tank, in turn, from a random one of them on. */
const BOUNDS: readonly PaneId[] = ['back', 'left', 'back', 'right'];
/** A column with farther than this to climb into sight, in the 130 cm tank, is taken only to get across the tank. */
const SHORT_CLIMB = 0.13;
/** A side pane it is bound for is worth a walk this many times as long as usual. */
const SIDE_TREK = 2.5;
/** A fall is to be seen two times in three, and counts as seen with this share of its way in view. */
const SEEN_SHARE_WANTED = 2 / 3;
const SEEN_FROM = 0.6;
/** The landing places a fall's plan tries: how far out from the pane and along it, metres in the 130 cm tank. */
const LANDING_OUT = [0.04, 0.025, 0.065, 0.095] as const;
const LANDING_ALONG = [0, -0.025, 0.025, -0.06, 0.06] as const;
/** Squares of the gravel the way to the glass is looked for from in one step, while the snail rights itself. */
const WAY_SQUARES_PER_STEP = 96;
/** The height on the back glass at which it can cross the tank over the volcano and the plants, in the 130 cm tank. */
const CROSSING_HEIGHT = 0.37;
/** How far off a new place to crawl to may be, along the glass and along the gravel, metres in the 130 cm tank. */
const FAR_ON_GLASS = 0.25;
const FAR_ON_GRAVEL = 0.2;
/** The hop on landing: its height and take-off speed, metres and metres a second in the 130 cm tank. */
const HOP_HEIGHT = 0.0065;
const HOP_SPEED = 0.04;
/** How high a crawl may go on the back and side panes. */
const BACK_TOP = 0.55;
const SIDE_TOP = 0.5;
/** A side pane is crawled on behind this z, where every shape of window shows it. */
const SIDE_FRONT = -0.062;
/** Seconds each part of a fall takes. */
const SLIP_SECONDS = 1.7;
const EMERGE_SECONDS = 2.2;
const RIGHT_SECONDS = 4.2;
const MOUNT_SECONDS = 9;
/** Radians from upright of a snail lying on its shell. */
const LYING = 1.9;
/** The efforts to right itself, as (share of the time, radians from upright): two tries, then over. */
const RIGHTING: readonly (readonly [number, number])[] = [
  [0, LYING], [0.2, 1.15], [0.34, LYING], [0.54, 0.75], [0.68, 1.6], [0.9, -0.12], [1, 0],
];
/** A slow mark on the glass this far apart, and seconds until it is gone. */
const MARK_EVERY = 0.0035;
const MARK_LASTS = 75;
export const TRAIL_MARKS = 24;

export type SnailMode = 'crawl' | 'slip' | 'fall' | 'rest' | 'emerge' | 'right' | 'walk' | 'mount';

/** The snail as it is drawn. (`x`, `y`, `z`) is the middle of its sole. */
export type SnailState = Turn & {
  x: number;
  y: number;
  z: number;
  mode: SnailMode;
  /** The pane it is on, crawling or slipping, or climbing to; null in the water and on the gravel. */
  pane: PaneId | null;
  /** How far the wave through its foot has run, in waves, and how strong it is, 0 to 1. */
  footPhase: number;
  footWave: number;
  /** How far its feelers are out, 0 to 1, and where their swaying stands, in radians. */
  feelers: number;
  feelPhase: number;
  /** How far it has drawn into its shell, 0 to 1. */
  tuck: number;
  /** 1 on a surface, 0 off it: the strength of its contact shade. */
  contact: number;
};

/** The bat star, on its pane. */
export type StarState = Turn & {
  x: number;
  y: number;
  z: number;
  pane: PaneId;
  /** Its turn on the glass, radians from level toward up. */
  angle: number;
  /** How far the tip of each arm is curled off the glass, 0 to 1. */
  curl: [number, number, number, number, number];
};

/** A point of the clean streak the snail leaves, on the pane it was made on. */
export type Mark = { x: number; y: number; z: number; pane: PaneId; age: number; strength: number };

export type Crawlers = {
  snail: SnailState;
  star: StarState;
  /** Both as they were a step ago, for interpolation. */
  previous: { snail: SnailState; star: StarState };
  /** The middle of the snail's shell, about which it tumbles. */
  centre: { x: number; y: number; z: number };
  trail: readonly Mark[];
  step(dt: number): void;
};

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const ease = (t: number) => {
  const s = clamp(t, 0, 1);
  return s * s * (3 - 2 * s);
};
/** The angle from `from` to `to`, -π to π. */
const angleTo = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** `decor` is `layoutDecor`'s and `reef` `reefObstacles`'. With `startFalling` the snail loses its grip at once. */
export function createCrawlers(
  d: TankDims,
  decor: readonly Placement[],
  reef: readonly Placement[],
  rng: () => number,
  { startFalling = false }: { startFalling?: boolean } = {},
): Crawlers {
  const scale = tankScale(d);
  const length = SNAIL_LENGTH * scale;
  const centreHeight = CENTRE_HEIGHT * length;
  const shellReach = SHELL_REACH * length;
  const halfWidth = d.width / 2;
  const halfDepth = d.depth / 2;
  const sight = createSight(d, decor, reef);
  /** The sight past the stone alone: a crawling snail passes behind leaves, which let it be glimpsed. */
  const pastLeaves = createSight(d, decor.filter((p) => p.id !== 'plant'), reef);
  const props = decor.filter((p) => p.id !== 'plant' && p.id !== 'coral');
  /** What the falling and walking snail bumps into besides the props' stone: coral, rock and the plants' stems. */
  const stems = sight.blockers.slice(0, decor.length).filter((_, i) => decor[i]!.id === 'plant');
  const rocks = sight.blockers.slice(decor.length);
  const window = windowOnPane(d);
  const between = (range: readonly [number, number]) => range[0] + (range[1] - range[0]) * rng();

  const gravel = (x: number, z: number) => bedHeight(x, z, d, decor);
  /** The lowest a crawler's middle goes on a pane at `u`, for one that reaches `reach` below its middle. */
  const paneFoot = (pane: PaneId, u: number, reach: number) =>
    gravel(PANES[pane].x(d, u), PANES[pane].z(d, u)) + reach;

  /**
   * Whether a crawler of this `reach` may have its middle at (`u`, `v`): on the pane, in the picture, in the
   * sight of `past`.
   */
  function allowed(pane: PaneId, u: number, v: number, reach: number, past = sight): boolean {
    const x = PANES[pane].x(d, u), z = PANES[pane].z(d, u);
    if (pane === 'back') {
      if (Math.abs(u) > halfWidth - reach - 0.015 * scale || v > BACK_TOP * scale) return false;
    } else {
      if (z < -halfDepth + reach + 0.015 * scale || z > SIDE_FRONT * scale || v > SIDE_TOP * scale) return false;
      if (Math.abs(x) > sight.halfWidthAt(z)) return false;
    }
    if (v < paneFoot(pane, u, reach) || v > sight.topAt(z) - reach) return false;
    return !isHidden(past, x + PANES[pane].nx * 0.01, v, z + PANES[pane].nz * 0.01, reach * 0.4);
  }

  /** The free place on a pane nearest (`u`, `v`), looking in growing rings. */
  function nearestAllowed(pane: PaneId, u: number, v: number, reach: number): { u: number; v: number } {
    for (let ring = 0; ring < 60; ring++) {
      for (let k = 0; k < Math.max(1, ring * 6); k++) {
        const angle = (k / Math.max(1, ring * 6)) * Math.PI * 2;
        const at = { u: u + Math.cos(angle) * ring * 0.012 * scale, v: v + Math.sin(angle) * ring * 0.012 * scale };
        if (allowed(pane, at.u, at.v, reach)) return at;
      }
    }
    throw new Error(`no free place on the ${pane} pane`);
  }

  // --- the bat star -------------------------------------------------------------------------

  const starReach = (STAR_ACROSS * scale) / 2;
  // Right of the window.
  const starStart = nearestAllowed('back', (0.47 + 0.05 * rng()) * scale, (0.34 + 0.08 * rng()) * scale, starReach);
  const star: StarState = {
    x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1,
    pane: 'back',
    angle: rng() * Math.PI * 2,
    curl: [0.1, 0.05, 0.15, 0.05, 0.1],
  };
  let starU = starStart.u, starV = starStart.v;
  const starGoal = { u: starU, v: starV };
  let starAngleGoal = star.angle;
  let starNextTurn = 4 + 10 * rng();
  let starNextPlace = 60 + 120 * rng();
  let starNextCurl = 2 + 4 * rng();
  const curlGoal = [...star.curl];
  const curlUntil = [0, 0, 0, 0, 0];

  /** Puts a crawler flat on a pane, its front turned `heading` from level toward up. */
  function onPane(out: Turn & { x: number; y: number; z: number }, pane: PaneId, u: number, v: number, heading: number): void {
    const { ux, uz, nx, nz, x, z } = PANES[pane];
    out.x = x(d, u);
    out.y = v;
    out.z = z(d, u);
    const c = Math.cos(heading), s = Math.sin(heading);
    faceTurn(out, ux * c, s, uz * c, nx, 0, nz);
  }

  function stepStar(time: number, dt: number): void {
    if (time >= starNextPlace) {
      starNextPlace = time + 180 + 240 * rng();
      // Another place left or right of the window, or low under it.
      for (let tries = 0; tries < 40; tries++) {
        const u = starU + (rng() - 0.5) * 0.24 * scale;
        const v = starV + (rng() - 0.5) * 0.2 * scale;
        const inWindow = u > window.left - starReach && u < window.right + starReach && v > window.bottom + 0.05 * scale;
        if (!inWindow && !nearSnail(u, v) && allowed('back', u, v, starReach)) {
          starGoal.u = u;
          starGoal.v = v;
          break;
        }
      }
    }
    const du = starGoal.u - starU, dv = starGoal.v - starV;
    const away = Math.hypot(du, dv);
    let speed = STAR_MOVING_SPEED * scale;
    if (away < 0.004 * scale) {
      // Where it is, it still creeps about a little.
      speed = STAR_IDLE_SPEED * scale;
      const angle = rng() * Math.PI * 2;
      for (let turns = 0; turns < 8; turns++) {
        const u = starU + Math.cos(angle + turns) * 0.015 * scale;
        const v = starV + Math.sin(angle + turns) * 0.015 * scale;
        if (nearSnail(u, v) || !allowed('back', u, v, starReach)) continue;
        starGoal.u = u;
        starGoal.v = v;
        break;
      }
    } else if (!nearSnail(starU, starV)) {
      // While the snail is close it stays where it is.
      starU += (du / away) * speed * dt;
      starV += (dv / away) * speed * dt;
    }
    if (time >= starNextTurn) {
      starNextTurn = time + 20 + 30 * rng();
      starAngleGoal = star.angle + (rng() - 0.5) * 1.6;
    }
    star.angle += clamp(starAngleGoal - star.angle, -0.02 * dt, 0.02 * dt);
    if (time >= starNextCurl) {
      starNextCurl = time + 3 + 8 * rng();
      const arm = Math.floor(rng() * 5);
      curlGoal[arm] = 0.55 + 0.45 * rng();
      curlUntil[arm] = time + 3 + 5 * rng();
    }
    for (let arm = 0; arm < 5; arm++) {
      if (curlGoal[arm]! > 0.3 && time >= curlUntil[arm]!) curlGoal[arm] = 0.2 * rng();
      star.curl[arm] = star.curl[arm]! + (curlGoal[arm]! - star.curl[arm]!) * Math.min(1, 0.6 * dt);
    }
    onPane(star, star.pane, starU, starV, star.angle);
  }

  // --- the snail ----------------------------------------------------------------------------

  const reach = length / 2;
  /** Whether the star, its middle at (`atU`, `atV`) on the back pane, would be up against the snail. */
  const clearance = starReach + reach + 0.01 * scale;
  const nearSnail = (atU: number, atV: number) => snail.pane === 'back' && Math.hypot(atU - u, atV - v) < clearance;
  const nearStar = (pane: PaneId, u: number, v: number) =>
    pane === star.pane && Math.hypot(u - starU, v - starV) < clearance;
  /** Whether the star sits so low on this column that the snail would climb into it from the gravel. */
  const underStar = (pane: PaneId, at: number) =>
    pane === star.pane && Math.abs(at - starU) < clearance && starV - clearance < paneFoot(pane, at, reach) + 0.1 * scale;
  /** Where the snail may stop, in full sight, and where it may crawl on its way there. */
  const snailMay = (pane: PaneId, u: number, v: number) => allowed(pane, u, v, reach) && !nearStar(pane, u, v);
  const snailPasses = (pane: PaneId, u: number, v: number) =>
    allowed(pane, u, v, reach, pastLeaves) && !nearStar(pane, u, v);

  const snail: SnailState = {
    x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1,
    mode: 'crawl', pane: 'back', footPhase: 0, footWave: 1, feelers: 1, feelPhase: 0, tuck: 0, contact: 1,
  };
  let u = 0, v = 0;
  let heading = Math.PI / 2 + (rng() - 0.5) * 2;
  let turnRate = 0;
  let nextBend = 0;
  let pauseUntil = 0;
  let nextPause = 8 + 15 * rng();
  let nextFall = startFalling ? 0 : between(FIRST_FALL);
  /** When the wait for a view of the fall ends, which is fixed as `nextFall` is. */
  let fallBy = startFalling ? 0 : Math.min(nextFall + FALL_WAIT, FIRST_FALL_BY);
  /** When to look again whether a fall would be seen from here, and whether that is being planned. */
  let nextLook = 0;
  let planning = false;
  /** A fall asked for at once is planned in one step. */
  let planAtOnce = startFalling;
  /** Whether it has got into sight since it came onto the glass, which starts the count to the next fall. */
  let sighted = true;
  /** Whether the next fall is to be seen, and whether this stay on the glass is a long one. */
  let wantSeen = true;
  let wantSeenColumn = false;
  let longStay = false;
  /** Whether it is on its way since the last fall, and where on the pane it is bound. */
  let hurrying = false;
  const destination = { u: 0, v: 0, until: 0, chosen: 0 };
  /** Seconds into the present mode. */
  let since = 0;
  const centre = { x: 0, y: 0, z: 0 };
  const velocity = { x: 0, y: 0, z: 0 };
  const spin = { x: 1, y: 0, z: 0, rate: 0 };
  let sinkSpeed = SINK_FAST;
  /** Where the fall starts, and where it is planned to land so that it is seen all the way down. */
  const fallStart = { x: 0, y: 0, z: 0 };
  const landing = { x: 0, z: 0 };
  let fallFrom: PaneId = 'back';
  let swayPhase = 0;
  /** Times it has bounced off the gravel, and knocked against decor, in this fall. */
  let hops = 0;
  let knocks = 0;
  let knocking = false;
  let restSeconds = 4;
  /** The level direction it faces on the gravel, radians from +x toward +z. */
  let yaw = 0;
  let rollSign = 1;
  const goal = { pane: 'back' as PaneId, u: 0 };
  const lying: Turn = { qx: 0, qy: 0, qz: 0, qw: 1 };
  const from = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
  const to = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
  const scratch = { x: 0, y: 0, z: 0 };
  const push = { x: 0, z: 0 };
  const turnedPoint = { x: 0, y: 0, z: 0 };
  const waypoint = { x: 0, z: 0 };
  let wayLength = 0;
  let wayAt = 0;
  /** Where the snail can climb a pane from the gravel, and whether a fall from there is seen. */
  const columns: { pane: PaneId; u: number; up: number; seen: boolean }[] = [];
  /**
   * Where across the tank it is making for, over several climbs, so that it gets about all of the glass: without
   * this it would stay where the decor leaves the most room.
   */
  const bound = { pane: 'back' as PaneId, x: 0, falls: 0 };
  let boundTurn = Math.floor(rng() * BOUNDS.length);

  const trail: Mark[] = Array.from({ length: TRAIL_MARKS }, () => ({ x: 0, y: 0, z: 0, pane: 'back', age: 0, strength: 0 }));
  let nextMark = 0;
  let sinceMark = 0;

  function mark(pane: PaneId): void {
    const one = trail[nextMark]!;
    nextMark = (nextMark + 1) % TRAIL_MARKS;
    // Under the middle of the foot.
    one.x = snail.x;
    one.y = snail.y;
    one.z = snail.z;
    one.pane = pane;
    one.age = 0;
    one.strength = 1;
  }

  function enter(mode: SnailMode): void {
    snail.mode = mode;
    since = 0;
  }

  /** Sets `centre` from the sole's place and turn. */
  function centreFromSole(): void {
    rotate(snail, 0, centreHeight, 0, scratch);
    centre.x = snail.x + scratch.x;
    centre.y = snail.y + scratch.y;
    centre.z = snail.z + scratch.z;
  }
  /** Sets the sole's place from `centre` and the turn. */
  function soleFromCentre(): void {
    rotate(snail, 0, centreHeight, 0, scratch);
    snail.x = centre.x - scratch.x;
    snail.y = centre.y - scratch.y;
    snail.z = centre.z - scratch.z;
  }

  /** Whether the point is within `margin` of a prop's stone; then `push` points out, level. */
  function inProp(x: number, y: number, z: number, margin: number): boolean {
    for (let i = 0; i < props.length; i++) {
      const p = props[i]!;
      // The stone's height map has no margin of its own, so the point is tried with its neighbours.
      if (
        isInStone(p, d, x, y - margin, z) || isInStone(p, d, x + margin, y, z) || isInStone(p, d, x - margin, y, z) ||
        isInStone(p, d, x, y, z + margin) || isInStone(p, d, x, y, z - margin)
      ) {
        const out = Math.hypot(x - p.x, z - p.z) || 1;
        push.x = (x - p.x) / out;
        push.z = (z - p.z) / out;
        return true;
      }
    }
    return false;
  }

  /** As `inProp`, for the upright cylinders of `list`. */
  function inCylinder(list: typeof rocks, x: number, y: number, z: number, margin: number): boolean {
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!;
      const out = Math.hypot(x - b.x, z - b.z);
      if (out >= b.radius + margin || y - margin >= b.top) continue;
      push.x = (x - b.x) / (out || 1);
      push.z = (z - b.z) / (out || 1);
      return true;
    }
    return false;
  }

  /** Whether the point is in stone, coral, rock or stems. */
  const bumped = (x: number, y: number, z: number, margin: number) =>
    inProp(x, y, z, margin) || inCylinder(rocks, x, y, z, margin) || inCylinder(stems, x, y, z, margin);

  /** The point `i` of the shell's outline from the centre, turned as the snail is and drawn in as far. */
  function shellPoint(i: number): { x: number; y: number; z: number } {
    const p = SHELL_HULL[i]!;
    return rotate(snail, p[0] * length, (p[1] - CENTRE_HEIGHT - snail.tuck * SHELL_DROP) * length, p[2] * length, turnedPoint);
  }

  /** The lowest the centre may be over (`x`, `z`), so that no part of the shell is in the gravel. */
  function support(x: number, z: number): number {
    let lowest = 0;
    for (let i = 0; i < SHELL_HULL.length; i++) {
      const p = shellPoint(i);
      lowest = Math.max(lowest, gravel(x + p.x, z + p.z) - p.y);
    }
    return lowest;
  }

  /** Moves the centre so that no part of the shell is beyond a pane. */
  function keepInside(): void {
    let left = 0, right = 0, back = 0, front = 0;
    for (let i = 0; i < SHELL_HULL.length; i++) {
      const p = shellPoint(i);
      left = Math.min(left, p.x);
      right = Math.max(right, p.x);
      back = Math.min(back, p.z);
      front = Math.max(front, p.z);
    }
    const x = clamp(centre.x, -halfWidth - left, halfWidth - right);
    const z = clamp(centre.z, -halfDepth - back, halfDepth - front);
    if (x !== centre.x) velocity.x = 0;
    if (z !== centre.z) velocity.z = 0;
    centre.x = x;
    centre.z = z;
  }

  /** Whether the shell, its middle at (`x`, `y`, `z`), is seen there at every shape of window. */
  const inView = (x: number, y: number, z: number) =>
    Math.abs(x) <= sight.halfWidthAt(z) && !isHidden(sight, x, y + 0.006 * scale, z, 0.006 * scale);

  /** The plan of a fall under way: from where, which landing place is next, and the best share seen so far. */
  const plan = { pane: 'back' as PaneId, at: 0, v: 0, next: 0, best: -1 };

  function startPlan(pane: PaneId, at: number, v: number): void {
    plan.pane = pane;
    plan.at = at;
    plan.v = v;
    plan.next = 0;
    plan.best = -1;
  }

  /**
   * Tries the next landing place of the plan, one a step, as trying them all at once would cost a frame: the one
   * to which the way down, and the place itself, are most in view and clear of everything is kept in `landing`,
   * with the share seen in `plan.best`, 1 for all of it. With less than all seen it is still the tumble that
   * shows. Returns whether the plan is done.
   */
  function planNext(): boolean {
    const { nx, nz, ux, uz, x: paneX, z: paneZ } = PANES[plan.pane];
    const fromX = paneX(d, plan.at) + nx * centreHeight, fromZ = paneZ(d, plan.at) + nz * centreHeight;
    const out = LANDING_OUT[Math.floor(plan.next / LANDING_ALONG.length)]!;
    const along = LANDING_ALONG[plan.next % LANDING_ALONG.length]!;
    plan.next++;
    const x = clamp(fromX + (nx * out + ux * along) * scale, -halfWidth + shellReach, halfWidth - shellReach);
    const z = clamp(fromZ + (nz * out + uz * along) * scale, -halfDepth + shellReach, halfDepth - shellReach);
    const y = gravel(x, z) + shellReach;
    let seen = 0;
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const px = fromX + (x - fromX) * t, py = plan.v + (y - plan.v) * t, pz = fromZ + (z - fromZ) * t;
      // Where it lands counts for more, as it lies there a while.
      if (inView(px, py, pz) && !(i > 3 && bumped(px, py, pz, shellReach))) seen += i === 10 ? 4 : 1;
    }
    const share = seen / 14;
    if (share > plan.best) {
      plan.best = share;
      landing.x = x;
      landing.z = z;
    }
    // Good enough: looking further would not show more.
    return plan.best >= 0.85 || plan.next === LANDING_OUT.length * LANDING_ALONG.length;
  }

  /** The whole plan at once, where no frame is waiting for it. Returns the share seen. */
  function planFall(pane: PaneId, at: number, v: number): number {
    startPlan(pane, at, v);
    while (!planNext());
    return plan.best;
  }

  /** How high the snail has to climb at `at` to be seen, or null if there is no free glass to climb there. */
  function climbToSight(pane: PaneId, at: number): number | null {
    const foot = paneFoot(pane, at, reach);
    for (let up = 0.02 * scale; up <= 0.26 * scale; up += 0.02 * scale) {
      // Seen there, with room to go on up.
      if (allowed(pane, at, foot + up, reach) && allowed(pane, at, foot + up + 0.06 * scale, reach)) return up;
    }
    return null;
  }

  /** Whether a fall from (`at`, `v`) would be seen, going by a few points on its likely way: quick to ask. */
  function tumbleShows(pane: PaneId, at: number, v: number): boolean {
    const { nx, nz, x, z } = PANES[pane];
    const px = x(d, at) + nx * 0.04 * scale, pz = z(d, at) + nz * 0.04 * scale;
    const low = gravel(px, pz) + shellReach;
    return inView(px, v, pz) && inView(px, (v + low) / 2, pz) && inView(px, low + 0.25 * (v - low), pz);
  }

  /** Where the climb of a column begins, on the gravel before the glass. */
  function footOfGlass(pane: PaneId, at: number, out: { x: number; z: number }): void {
    out.x = PANES[pane].x(d, at) + PANES[pane].nx * reach;
    out.z = PANES[pane].z(d, at) + PANES[pane].nz * reach;
  }

  const floorWays = createFloorGrid(d.width, d.depth, 0.012 * scale, (x, z) => {
    const y = gravel(x, z) + 0.006 * scale;
    const margin = 0.009 * scale;
    // Through stone and coral only if there is no other way at all; through stems if the way round is far.
    if (inProp(x, y, z, margin) || inCylinder(rocks, x, y, z, margin)) return 400;
    if (inCylinder(stems, x, y, z, 0)) return 4;
    return inView(x, y, z) ? 1 : 1.5;
  });

  for (const pane of ['back', 'left', 'right'] as const) {
    for (let at = -halfWidth; at <= halfWidth; at += 0.02 * scale) {
      footOfGlass(pane, at, waypoint);
      if (inProp(waypoint.x, gravel(waypoint.x, waypoint.z) + 0.006 * scale, waypoint.z, 0.009 * scale)) continue;
      const up = climbToSight(pane, at);
      if (up === null) continue;
      columns.push({ pane, u: at, up, seen: tumbleShows(pane, at, paneFoot(pane, at, reach) + up + 0.08 * scale) });
    }
  }

  /** How far along the floor's width the column is from where the snail is bound. */
  function fromBound(column: (typeof columns)[number]): number {
    if (column.pane !== bound.pane) return Math.abs(PANES[column.pane].x(d, column.u) - bound.x) + 0.1 * scale;
    return column.pane === 'back' ? Math.abs(column.u - bound.x) : 0;
  }

  /** Somewhere else across the tank to make for. */
  function chooseBound(): void {
    bound.pane = BOUNDS[boundTurn++ % BOUNDS.length]!;
    // Mostly the other half of the back glass.
    const half = rng() < 0.75 ? -Math.sign(snail.x || 1) : Math.sign(snail.x || 1);
    bound.x = bound.pane === 'back' ? half * rng() * (halfWidth - 0.05 * scale) : PANES[bound.pane].x(d, 0);
    bound.falls = 0;
  }

  /**
   * The glass to crawl to from where it lies: a column near by, side panes too, two times in three one from which
   * a fall would be seen; of two picked at random, the one nearer where it is bound. For a long stay, one under or
   * beside the window if there is one near.
   */
  function chooseGlass(): void {
    wantSeen = rng() < SEEN_SHARE_WANTED;
    if (++bound.falls > 3 && Math.abs(bound.x - snail.x) < 0.2 * scale) chooseBound();
    else if (bound.falls > 12) chooseBound();
    // All found by now; this only finishes it off should the steps have been long ones.
    floorWays.spread(Infinity);
    // The side panes' glass is a longer walk from the back's, either way.
    const near = FAR_ON_GRAVEL * scale * (fallFrom !== 'back' && bound.pane !== fallFrom ? SIDE_TREK : 1);
    // A column from which a fall is seen is only insisted on if there is one no farther from where it is bound.
    let seenOnTheWay = false;
    const now = Math.abs(snail.x - bound.x) + 0.05 * scale;
    wantSeenColumn = false;
    for (let i = 0; i < columns.length; i++) {
      if (columns[i]!.seen && fromBound(columns[i]!) <= now && fits(columns[i]!, false, near)) seenOnTheWay = true;
    }
    wantSeenColumn = wantSeen && seenOnTheWay;
    // Bound for a side pane that is near enough, it goes there.
    if (bound.pane !== 'back') {
      for (let i = 0; i < columns.length; i++) {
        const column = columns[(i + bound.falls * 3) % columns.length]!;
        if (column.pane !== bound.pane || underStar(column.pane, column.u)) continue;
        footOfGlass(column.pane, column.u, waypoint);
        if (floorWays.cost(waypoint.x, waypoint.z) > SIDE_TREK * near) continue;
        goTo(column);
        return;
      }
    }
    /** 0: under the window and fitting; 1: fitting. */
    for (let pick = longStay ? 0 : 1; pick < 2; pick++) {
      let count = 0;
      for (let i = 0; i < columns.length; i++) if (fits(columns[i]!, pick === 0, near)) count++;
      if (count === 0) continue;
      // With far to go, the one nearest where it is bound.
      const far = Math.abs(bound.x - snail.x) > 0.3 * scale;
      const first = Math.floor(rng() * count), second = Math.floor(rng() * count);
      let chosen: (typeof columns)[number] | undefined;
      for (let i = 0, k = 0; i < columns.length; i++) {
        const column = columns[i]!;
        if (!fits(column, pick === 0, near)) continue;
        if ((far || k === first || k === second) && (!chosen || fromBound(column) < fromBound(chosen))) chosen = column;
        k++;
      }
      goTo(chosen!);
      return;
    }
    // None near: the nearest.
    let nearest = columns[0];
    let best = Infinity;
    for (let i = 0; i < columns.length; i++) {
      if (underStar(columns[i]!.pane, columns[i]!.u)) continue;
      footOfGlass(columns[i]!.pane, columns[i]!.u, waypoint);
      const cost = floorWays.cost(waypoint.x, waypoint.z);
      if (cost >= best) continue;
      best = cost;
      nearest = columns[i];
    }
    goTo(nearest ?? { pane: 'back', u: nearestAllowed('back', centre.x, 0.3 * scale, reach).u });
  }

  function fits(column: (typeof columns)[number], byWindow: boolean, near: number): boolean {
    if (underStar(column.pane, column.u) || (wantSeenColumn && !column.seen)) return false;
    if (column.up > SHORT_CLIMB * scale && Math.abs(bound.x - snail.x) <= 0.3 * scale) return false;
    if (byWindow && (column.pane !== 'back' || column.u < window.left - 0.1 * scale || column.u > window.right + 0.1 * scale)) {
      return false;
    }
    footOfGlass(column.pane, column.u, waypoint);
    return floorWays.cost(waypoint.x, waypoint.z) <= near;
  }

  function goTo(column: { pane: PaneId; u: number }): void {
    goal.pane = column.pane;
    goal.u = column.u;
    footOfGlass(goal.pane, goal.u, waypoint);
    wayLength = floorWays.way(waypoint.x, waypoint.z);
    wayAt = 0;
  }

  /** A new place to crawl to on the pane: mostly higher up, in a long stay toward the window. */
  function chooseDestination(time: number): void {
    const pane = snail.pane!;
    const far = FAR_ON_GLASS * scale;
    const floor = paneFoot(pane, u, reach);
    destination.u = u;
    destination.v = Math.min(v + 0.1 * scale, sight.topAt(PANES[pane].z(d, u)) - reach);
    const due = time >= nextFall;
    const toWindow = !due && longStay && pane === 'back' && !(u > window.left && u < window.right && v > window.bottom);
    // Only a long stay gets it across: in a short one, making for there would be climbing straight up and no more.
    const travelling = !due && longStay && pane === 'back' && Math.abs(bound.x - u) > 0.15 * scale;
    for (let tries = 0; tries < 32; tries++) {
      let du = (rng() - 0.5) * 2 * far;
      let dv = (rng() * 1.4 - 0.5) * far;
      // Far from where it is bound, it makes for there, whether or not a fall on the way would be seen: first
      // straight up, to above what stands before the glass, then across.
      if (travelling && tries < 16) {
        const low = v < CROSSING_HEIGHT * scale;
        du = low ? du * 0.1 : Math.sign(bound.x - u) * (0.5 * far + 0.5 * Math.abs(du));
        dv = (CROSSING_HEIGHT + rng() * 0.07) * scale - v;
      } else if (toWindow && tries < 12) {
        du = window.left + rng() * (window.right - window.left) - u;
        dv = window.bottom + rng() * 0.1 * scale - v;
      }
      const away = Math.hypot(du, dv);
      const share = Math.min(1, far / away);
      const atU = u + du * share, atV = v + dv * share;
      if (atV < floor + 0.1 * scale || away * share < 0.06 * scale || !snailMay(pane, atU, atV)) continue;
      // Somewhere a fall would be seen from, if the next is to be.
      if (wantSeen && !travelling && tries < 24 && !tumbleShows(pane, atU, atV)) continue;
      destination.u = atU;
      destination.v = atV;
      break;
    }
    destination.chosen = time;
    destination.until = time + 30 + Math.hypot(destination.u - u, destination.v - v) / (CRAWL_SPEED * 0.8 * scale);
  }

  /** The turn of a snail upright on the gravel at (`x`, `z`), facing `yaw`. */
  function onGravel(out: Turn, x: number, z: number): void {
    const step = 0.012 * scale;
    let ux = (gravel(x - step, z) - gravel(x + step, z)) / (2 * step);
    let uz = (gravel(x, z - step) - gravel(x, z + step)) / (2 * step);
    const up = Math.hypot(ux, 1, uz);
    ux /= up;
    uz /= up;
    const uy = 1 / up;
    const fx = Math.cos(yaw), fz = Math.sin(yaw);
    const into = fx * ux + fz * uz;
    const flat = Math.hypot(fx - into * ux, -into * uy, fz - into * uz);
    faceTurn(out, (fx - into * ux) / flat, (-into * uy) / flat, (fz - into * uz) / flat, ux, uy, uz);
  }

  /** Whether there is room a little way ahead on `angle`. */
  function clearAhead(pane: PaneId, angle: number): boolean {
    const ahead = 0.025 * scale;
    return snailPasses(pane, u + Math.cos(angle) * ahead, v + Math.sin(angle) * ahead);
  }

  function stepCrawl(time: number, dt: number): void {
    const pane = snail.pane!;
    const paused = time < pauseUntil;
    if (!paused && time >= nextPause) {
      pauseUntil = time + 3 + 6 * rng();
      nextPause = pauseUntil + 12 + 30 * rng();
    }
    if (time >= nextBend) {
      nextBend = time + 6 + 10 * rng();
      turnRate = (rng() - 0.5) * 0.07;
    }
    if (!paused) {
      const arrived = Math.hypot(destination.u - u, destination.v - v) < 0.012 * scale;
      // Due to fall where it would not be seen: it makes for a place where it would.
      const waiting = wantSeen && time >= nextFall && !tumbleShows(pane, destination.u, destination.v) &&
        time >= destination.chosen + 8;
      if (arrived || waiting || time >= destination.until) {
        if (arrived && Math.abs(bound.x - u) <= 0.15 * scale && (!longStay || v > window.bottom)) hurrying = false;
        chooseDestination(time);
      }
      // In slow curves toward where it is bound.
      let turn = turnRate + clamp(angleTo(heading, Math.atan2(destination.v - v, destination.u - u)) * 0.15, -0.08, 0.08);
      const floor = paneFoot(pane, u, reach);
      // Up from the foot of the glass, where it would neither be seen nor have far to fall.
      if (v < floor + 0.1 * scale || !snailPasses(pane, u, v)) turn = turnRate + clamp(angleTo(heading, Math.PI / 2), -0.1, 0.1);
      // Up against the star: away from it, to the side or over it, never down into the gravel.
      if (nearStar(pane, u, v)) {
        turn = clamp(angleTo(heading, Math.atan2(Math.max(0, v - starV), u - starU)), -0.3, 0.3);
      }
      let blocked = false;
      if (snailPasses(pane, u, v) && !clearAhead(pane, heading)) {
        // Turns along the corner, or past what is in the way: the nearest heading that is free.
        for (let by = 0.3; by < 3.2; by += 0.3) {
          const side = clearAhead(pane, heading + by) ? 1 : clearAhead(pane, heading - by) ? -1 : 0;
          if (side === 0) continue;
          turn = side * 0.14;
          blocked = by > 0.8;
          break;
        }
      }
      heading += turn * dt;
      // It goes in little surges, one with each wave of its foot.
      const pace = !sighted ? CLIMB_SPEED : hurrying ? HURRY_SPEED : CRAWL_SPEED;
      const speed = pace * scale * (blocked ? 0.3 : 1) *
        (1 + 0.15 * Math.sin(snail.footPhase * Math.PI * 2));
      const nextU = u + Math.cos(heading) * speed * dt, nextV = v + Math.sin(heading) * speed * dt;
      // From a place that is not free, as at the foot, any way out is taken.
      if (snailPasses(pane, nextU, nextV) || !snailPasses(pane, u, v)) {
        u = nextU;
        v = nextV;
        snail.footPhase += (speed * dt) / (0.22 * length);
        sinceMark += speed * dt;
        if (sinceMark >= MARK_EVERY * scale) {
          sinceMark = 0;
          mark(pane);
        }
      } else {
        heading += 0.2 * dt;
      }
    }
    snail.footWave += ((paused ? 0 : 1) - snail.footWave) * Math.min(1, 1.5 * dt);
    onPane(snail, pane, u, v, heading);
    centreFromSole();
    const high = v > paneFoot(pane, u, reach) + 0.09 * scale;
    if (!sighted && high && snailMay(pane, u, v) && tumbleShows(pane, u, v)) {
      sighted = true;
      if (!longStay) {
        nextFall = time + between(STAY);
        fallBy = nextFall + FALL_WAIT;
      }
    }
    // It holds on until it would be seen to fall, if it is to be, but not for ever.
    const overdue = time >= fallBy;
    if (!planning) {
      if (time < nextFall || time < nextLook) return;
      nextLook = time + 0.5;
      if (!overdue && !high) return;
      startPlan(pane, u, v);
      planning = true;
    }
    let done = planNext();
    while (planAtOnce && !done) done = planNext();
    if (!done) return;
    planning = false;
    planAtOnce = false;
    if (plan.best < SEEN_FROM && wantSeen && !overdue) return;
    fallFrom = pane;
    rollSign = rng() < 0.5 ? -1 : 1;
    enter('slip');
  }

  /** One edge peels off the glass, turning about the other, while it draws in. */
  function stepSlip(dt: number): void {
    const t = since / SLIP_SECONDS;
    onPane(snail, fallFrom, u, v, heading);
    centreFromSole();
    rotate(snail, 1, 0, 0, scratch);
    const fx = scratch.x, fy = scratch.y, fz = scratch.z;
    const peel = 0.9 * ease(t) ** 1.5;
    rotate(snail, 0, 0, rollSign * 0.25 * length, scratch);
    const ex = snail.x + scratch.x, ey = snail.y + scratch.y, ez = snail.z + scratch.z;
    turnAbout(snail, fx, fy, fz, rollSign * peel);
    rotate(snail, 0, 0, -rollSign * 0.25 * length, scratch);
    snail.x = ex + scratch.x;
    snail.y = ey + scratch.y;
    snail.z = ez + scratch.z;
    centreFromSole();
    keepInside();
    soleFromCentre();
    snail.tuck = ease((t - 0.25) / 0.7);
    snail.feelers = 1 - ease(t / 0.5);
    snail.footWave = Math.max(0, snail.footWave - 2 * dt);
    snail.contact = 1 - ease((t - 0.5) / 0.5);
    if (since < SLIP_SECONDS) return;
    Object.assign(fallStart, centre);
    velocity.x = 0;
    velocity.y = -0.01;
    velocity.z = 0;
    sinkSpeed = between([SINK_SLOW, SINK_FAST]) * Math.sqrt(scale);
    // A tumble about an axis mostly in the level, so that it turns over and does not just spin like a top.
    const angle = rng() * Math.PI * 2, tilt = (rng() - 0.5) * 0.9;
    spin.x = Math.cos(angle) * Math.cos(tilt);
    spin.y = Math.sin(tilt);
    spin.z = Math.sin(angle) * Math.cos(tilt);
    spin.rate = 1.1 + 1.1 * rng();
    swayPhase = rng() * Math.PI * 2;
    hops = 0;
    knocks = 0;
    knocking = false;
    snail.pane = null;
    enter('fall');
  }

  function stepFall(dt: number): void {
    const { ux, uz } = PANES[fallFrom];
    const sinking = -sinkSpeed;
    if (hops > 0) {
      // The hop: up and softly down again.
      velocity.y = Math.max(sinking, velocity.y - ((HOP_SPEED * HOP_SPEED) / (2 * HOP_HEIGHT)) * scale * dt);
    } else {
      // Water takes up any speed within a moment.
      velocity.y += (sinking - velocity.y) * Math.min(1, dt / (knocks ? 0.22 : 0.45));
    }
    turnAbout(snail, spin.x, spin.y, spin.z, spin.rate * ease(since / 0.6) * dt);
    centre.y += velocity.y * dt;
    if (hops === 0 && knocks === 0) {
      // Swaying, it comes to the place it was to land on as it gets there.
      const floorThere = gravel(landing.x, landing.z) + shellReach;
      const done = clamp((fallStart.y - centre.y) / Math.max(0.01, fallStart.y - floorThere), 0, 1);
      const sway = (Math.sin(since * 3.6 + swayPhase) - Math.sin(swayPhase)) * 0.008 * scale * (1 - done);
      const way = ease(done * 0.5 + 0.5) * 2 - 1;
      const x = fallStart.x + (landing.x - fallStart.x) * way + ux * sway;
      const z = fallStart.z + (landing.z - fallStart.z) * way + uz * sway;
      velocity.x = (x - centre.x) / dt;
      velocity.z = (z - centre.z) / dt;
    } else {
      velocity.x -= velocity.x * Math.min(1, 2 * dt);
      velocity.z -= velocity.z * Math.min(1, 2 * dt);
    }
    centre.x += velocity.x * dt;
    centre.z += velocity.z * dt;
    const margin = shellReach * 0.7;
    if (bumped(centre.x, centre.y, centre.z, margin)) {
      // Off it, up and away.
      if (!knocking) {
        knocks++;
        velocity.x = push.x * 0.025;
        velocity.z = push.z * 0.025;
        velocity.y = Math.abs(velocity.y) * 0.35;
        spin.rate *= -0.6;
      }
      knocking = true;
      centre.x += push.x * 0.0006;
      centre.z += push.z * 0.0006;
      centre.y += 0.0004;
    } else {
      knocking = false;
    }
    keepInside();
    const floor = support(centre.x, centre.z);
    if (centre.y <= floor) {
      centre.y = floor;
      if (velocity.y <= 0 && hops < 2) {
        velocity.y = (hops === 0 ? HOP_SPEED : HOP_SPEED * 0.45) * scale;
        velocity.x *= 0.15;
        velocity.z *= 0.15;
        spin.rate *= 0.4;
        hops++;
      } else if (velocity.y <= 0) {
        land();
      }
    } else if (since > 25) {
      // Caught among the decor: it settles where it is.
      land();
    }
    snail.tuck = 1;
    snail.contact = 0;
    soleFromCentre();
  }

  /** Lies down on its shell, facing as it came to rest. */
  function land(): void {
    rotate(snail, 1, 0, 0, scratch);
    yaw = Math.atan2(scratch.z, scratch.x);
    onGravel(lying, centre.x, centre.z);
    turnAbout(lying, Math.cos(yaw), 0, Math.sin(yaw), rollSign * LYING);
    restSeconds = 3.5 + 4 * rng();
    enter('rest');
  }

  function stepRest(dt: number): void {
    mixTurns(snail, snail, lying, Math.min(1, 3.5 * dt));
    const floor = support(centre.x, centre.z);
    centre.y = Math.max(floor, centre.y + (floor - centre.y) * Math.min(1, 6 * dt));
    keepInside();
    soleFromCentre();
    snail.contact = ease(since / 0.5);
    if (since >= restSeconds) enter('emerge');
  }

  function stepEmerge(dt: number): void {
    // Peeps out, stops, and only then comes further.
    snail.tuck = 1 - 0.45 * ease(since / (EMERGE_SECONDS * 0.45)) - 0.2 * ease((since / EMERGE_SECONDS - 0.7) / 0.3);
    snail.feelers = 0.6 * ease((since / EMERGE_SECONDS - 0.25) / 0.6);
    snail.feelPhase += 3 * dt;
    keepInside();
    centre.y = support(centre.x, centre.z);
    soleFromCentre();
    if (since >= EMERGE_SECONDS) {
      floorWays.from(centre.x, centre.z);
      enter('right');
    }
  }

  function stepRight(dt: number): void {
    floorWays.spread(WAY_SQUARES_PER_STEP);
    const t = Math.min(1, since / RIGHT_SECONDS);
    let i = 1;
    while (i < RIGHTING.length - 1 && RIGHTING[i]![0] < t) i++;
    const [t0, a0] = RIGHTING[i - 1]!;
    const [t1, a1] = RIGHTING[i]!;
    const angle = a0 + (a1 - a0) * ease((t - t0) / (t1 - t0));
    onGravel(to, centre.x, centre.z);
    snail.qx = to.qx;
    snail.qy = to.qy;
    snail.qz = to.qz;
    snail.qw = to.qw;
    turnAbout(snail, Math.cos(yaw), 0, Math.sin(yaw), rollSign * angle);
    snail.tuck = 0.35 * (1 - ease(t / 0.9));
    // Upright it stands on its sole; rolled over, it rests on its shell.
    const up = Math.min(1, Math.abs(angle) / LYING);
    keepInside();
    const sole = gravel(centre.x, centre.z) + centreHeight;
    const floor = support(centre.x, centre.z);
    centre.y = Math.max(floor, sole + (floor - sole) * up);
    soleFromCentre();
    snail.feelers = 0.6 + 0.4 * ease(t);
    // Waves its feelers hard with each try.
    snail.feelPhase += 6 * dt;
    if (t >= 1) {
      chooseGlass();
      snail.tuck = 0;
      enter('walk');
    }
  }

  /** The `index`th point of the way, kept as far off the glass as the snail walks. */
  function wayPoint(index: number): void {
    floorWays.point(index, waypoint);
    waypoint.x = clamp(waypoint.x, -halfWidth + reach, halfWidth - reach);
    waypoint.z = clamp(waypoint.z, -halfDepth + reach, halfDepth - reach);
  }

  /** Moves the snail, standing on its sole, so that no part of its shell is in the gravel or beyond the glass. */
  function moveClear(): void {
    const x = centre.x, z = centre.z;
    keepInside();
    const lift = Math.max(0, support(centre.x, centre.z) - centre.y);
    centre.y += lift;
    snail.x += centre.x - x;
    snail.y += lift;
    snail.z += centre.z - z;
  }

  function stepWalk(dt: number): void {
    footOfGlass(goal.pane, goal.u, scratch);
    const tx = scratch.x, tz = scratch.z;
    const away = Math.hypot(tx - snail.x, tz - snail.z);
    // On past the points of its way that it has come up to.
    while (wayAt < wayLength - 1) {
      wayPoint(wayAt);
      if (Math.hypot(waypoint.x - snail.x, waypoint.z - snail.z) > floorWays.cell) break;
      wayAt++;
    }
    wayPoint(wayAt);
    const last = wayAt >= wayLength - 1 || away < 2 * floorWays.cell;
    const wanted = last ? Math.atan2(tz - snail.z, tx - snail.x) : Math.atan2(waypoint.z - snail.z, waypoint.x - snail.x);
    const turn = clamp(angleTo(yaw, wanted), -0.8 * dt, 0.8 * dt);
    yaw += turn;
    // Turns before it goes.
    const speed = GRAVEL_SPEED * scale * clamp(1.2 - Math.abs(angleTo(yaw, wanted)), 0.1, 1)
      * (1 + 0.2 * Math.sin(snail.footPhase * Math.PI * 2)) * ease(since / 1.5);
    // Never nearer the glass than it walks; if it lies nearer, it only goes no further.
    const wasX = snail.x, wasZ = snail.z;
    snail.x = clamp(wasX + Math.cos(yaw) * speed * dt, Math.min(wasX, -halfWidth + reach), Math.max(wasX, halfWidth - reach));
    snail.z = clamp(wasZ + Math.sin(yaw) * speed * dt, Math.min(wasZ, -halfDepth + reach), Math.max(wasZ, halfDepth - reach));
    snail.y += (gravel(snail.x, snail.z) - snail.y) * Math.min(1, 4 * dt);
    onGravel(to, snail.x, snail.z);
    mixTurns(snail, snail, to, Math.min(1, 4 * dt));
    centreFromSole();
    moveClear();
    snail.footPhase += (speed * dt) / (0.22 * length);
    snail.footWave += (1 - snail.footWave) * Math.min(1, 1.5 * dt);
    snail.feelers = Math.min(1, snail.feelers + 0.5 * dt);
    snail.contact = 1;
    if (away < length * 0.3) {
      from.x = snail.x;
      from.y = snail.y;
      from.z = snail.z;
      from.qx = snail.qx;
      from.qy = snail.qy;
      from.qz = snail.qz;
      from.qw = snail.qw;
      u = goal.u;
      v = paneFoot(goal.pane, u, reach) + 0.006 * scale;
      heading = Math.PI / 2;
      onPane(to, goal.pane, u, v, heading);
      snail.pane = goal.pane;
      enter('mount');
    }
  }

  /** From the gravel onto the glass: it reaches up and draws itself after. */
  function stepMount(dt: number): void {
    const t = since / MOUNT_SECONDS;
    const s = ease(t);
    // The way bends through the corner of gravel and glass.
    const pane = PANES[goal.pane];
    const bend = Math.sin(Math.PI * s) * 0.3 * reach;
    snail.x = from.x + (to.x - from.x) * s - pane.nx * bend * 0.3;
    snail.y = from.y + (to.y - from.y) * s * s;
    snail.z = from.z + (to.z - from.z) * s - pane.nz * bend * 0.3;
    mixTurns(snail, from, to, ease(t * 1.4));
    centreFromSole();
    moveClear();
    snail.footPhase += 0.6 * dt;
    snail.footWave = 1;
    if (t >= 1) {
      onPane(snail, goal.pane, u, v, heading);
      hurrying = true;
      // Long enough to get high up, too, when it has far to go.
      longStay = rng() < LONG_STAY_SHARE || (Math.abs(bound.x - snail.x) > 0.4 * scale && rng() < 0.3);
      sighted = false;
      nextFall = stepped + (longStay ? between(LONG_STAY) : OUT_OF_SIGHT);
      fallBy = nextFall + FALL_WAIT;
      chooseDestination(stepped);
      nextLook = 0;
      nextPause = stepped + 20;
      pauseUntil = 0;
      enter('crawl');
    }
  }

  // Anywhere on the back glass where its first fall is seen, in front of the window more often than not, so that
  // it is soon found against the light. The star keeps to the right of it at first.
  const top = sight.topAt(-halfDepth) - reach;
  const overSill = window.bottom + 0.02 * scale;
  const inWindow = rng() < 0.6;
  let start = nearestAllowed('back', -0.3 * scale, 0.32 * scale, reach);
  for (let tries = 0; tries < 300; tries++) {
    const at = inWindow && tries < 200
      ? { u: window.left + rng() * (window.right - window.left), v: overSill + rng() * (top - overSill) }
      : { u: (rng() * 0.8 - 0.55) * d.width, v: 0.2 * scale + rng() * (top - 0.2 * scale) };
    if (!snailMay('back', at.u, at.v) || planFall('back', at.u, at.v) < SEEN_FROM) continue;
    start = at;
    break;
  }
  u = start.u;
  v = start.v;
  chooseBound();
  destination.u = u;
  destination.v = v;

  let stepped = 0;
  onPane(snail, 'back', u, v, heading);
  centreFromSole();
  onPane(star, 'back', starU, starV, star.angle);
  const previous = {
    snail: { ...snail },
    star: { ...star, curl: [...star.curl] as StarState['curl'] },
  };

  return {
    snail,
    star,
    previous,
    centre,
    trail,
    step(dt) {
      Object.assign(previous.snail, snail);
      const curl = previous.star.curl;
      for (let arm = 0; arm < 5; arm++) curl[arm] = star.curl[arm]!;
      Object.assign(previous.star, star);
      previous.star.curl = curl;

      stepped += dt;
      since += dt;
      for (const one of trail) {
        if (one.strength === 0) continue;
        one.age += dt;
        one.strength = Math.max(0, 1 - one.age / MARK_LASTS);
      }
      stepStar(stepped, dt);
      if (snail.mode === 'crawl') {
        // Feels about: the feelers sway all the time, and wider while it stands.
        snail.feelPhase += (stepped < pauseUntil ? 1.9 : 1.1) * dt;
        snail.feelers = Math.min(1, snail.feelers + 0.4 * dt);
        snail.tuck = 0;
        snail.contact = 1;
        stepCrawl(stepped, dt);
      } else if (snail.mode === 'slip') stepSlip(dt);
      else if (snail.mode === 'fall') stepFall(dt);
      else if (snail.mode === 'rest') stepRest(dt);
      else if (snail.mode === 'emerge') stepEmerge(dt);
      else if (snail.mode === 'right') stepRight(dt);
      else {
        snail.feelPhase += 1.3 * dt;
        if (snail.mode === 'walk') stepWalk(dt);
        else stepMount(dt);
      }
    },
  };
}
