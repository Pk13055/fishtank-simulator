// The snail and the bat star, on the glass at the back and sides. A small simulation of their own: seeded, stepped with
// the fish, and nothing the fish have to know of, as both lie flat on the glass.
//
// The snail crawls, stops and feels about, and every few minutes loses its grip: one edge peels off, it draws
// in, tumbles down, bounces on the gravel or the decor, rests, comes out, rights itself after a couple of tries,
// crawls to the nearest free glass and climbs again.
import { bedHeight } from './bed';
import { isInStone } from './footprint';
import type { Placement } from './layout';
import { isHidden, PANES, sightBlockers, type Blocker, type PaneId } from './paneGlass';
import { tankScale, viewHalfWidthAt, viewTopAt, NARROWEST_ASPECT, WIDEST_ASPECT, type TankDims } from './tank';
import { faceTurn, mixTurns, rotate, turnAbout, type Turn } from './turn';
import { windowOnPane } from './windowGeometry';

/** Lengths of the two, in metres in the 130 cm tank: the snail from shell to feelers, the star across. */
export const SNAIL_LENGTH = 0.04;
export const STAR_ACROSS = 0.07;
/** The snail's centre, about which it tumbles, above its sole; and its reach from there when drawn in. */
const CENTRE_HEIGHT = 0.2;
const SHELL_REACH = 0.28;

/** Speeds in metres a second. */
const CRAWL_SPEED = 0.001;
const GRAVEL_SPEED = 0.0022;
const STAR_IDLE_SPEED = 0.0001;
const STAR_MOVING_SPEED = 0.00017;
/** The snail's fall: its terminal speed lies in this range. */
const SINK_SLOW = 0.065;
const SINK_FAST = 0.095;
/** The first loss of grip, seconds, and the wait from one to the next. */
const FIRST_FALL = [30, 44] as const;
const FALL_EVERY = [125, 270] as const;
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
  const blockers: Blocker[] = sightBlockers(d, decor, reef);
  const props = decor.filter((p) => p.id !== 'plant' && p.id !== 'coral');
  /** What the falling and walking snail bumps into besides the props' stone: coral, rock and the plants' stems. */
  const bumps = blockers.filter((_, i) => i >= decor.length || decor[i]!.id === 'plant').map((b) => ({ ...b }));
  const window = windowOnPane(d);
  const between = (range: readonly [number, number]) => range[0] + (range[1] - range[0]) * rng();

  const gravel = (x: number, z: number) => bedHeight(x, z, d, decor);
  /** The lowest a crawler's middle goes on a pane at `u`, for one that reaches `reach` below its middle. */
  const paneFoot = (pane: PaneId, u: number, reach: number) =>
    gravel(PANES[pane].x(d, u), PANES[pane].z(d, u)) + reach;

  /** Whether a crawler of this `reach` may have its middle at (`u`, `v`): on the pane, in the picture, in sight. */
  function allowed(pane: PaneId, u: number, v: number, reach: number): boolean {
    const x = PANES[pane].x(d, u), z = PANES[pane].z(d, u);
    if (pane === 'back') {
      if (Math.abs(u) > halfWidth - reach - 0.015 * scale || v > BACK_TOP * scale) return false;
    } else {
      if (z < -halfDepth + reach + 0.015 * scale || z > SIDE_FRONT * scale || v > SIDE_TOP * scale) return false;
      if (Math.abs(x) > viewHalfWidthAt(d, z, NARROWEST_ASPECT)) return false;
    }
    if (v < paneFoot(pane, u, reach) || v > viewTopAt(d, z, WIDEST_ASPECT) - reach) return false;
    return !isHidden(d, blockers, x + PANES[pane].nx * 0.01, v, z + PANES[pane].nz * 0.01, reach * 0.4);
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
  // Right of the window: the snail keeps to the left of it.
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
        if (!inWindow && allowed('back', u, v, starReach)) {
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
        if (!allowed('back', u, v, starReach)) continue;
        starGoal.u = u;
        starGoal.v = v;
        break;
      }
    } else {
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
  const nearStar = (pane: PaneId, u: number, v: number) =>
    pane === star.pane && Math.hypot(u - starU, v - starV) < starReach + reach + 0.01 * scale;
  const snailMay = (pane: PaneId, u: number, v: number) => allowed(pane, u, v, reach) && !nearStar(pane, u, v);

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
  let bounces = 0;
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

  /** Whether the point is in a prop's stone or in coral, rock or stems; then `push` points out, level. */
  function bumped(x: number, y: number, z: number, margin: number): boolean {
    for (const p of props) {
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
    for (const b of bumps) {
      const out = Math.hypot(x - b.x, z - b.z);
      if (out >= b.radius + margin || y - margin >= b.top) continue;
      push.x = (x - b.x) / (out || 1);
      push.z = (z - b.z) / (out || 1);
      return true;
    }
    return false;
  }

  /** Keeps the tumbling shell inside the glass. */
  function keepInside(): void {
    const x = clamp(centre.x, -halfWidth + shellReach, halfWidth - shellReach);
    const z = clamp(centre.z, -halfDepth + shellReach, halfDepth - shellReach);
    if (x !== centre.x) velocity.x = 0;
    if (z !== centre.z) velocity.z = 0;
    centre.x = x;
    centre.z = z;
  }

  /** Whether the shell, its middle at (`x`, `y`, `z`), is seen there at every shape of window. */
  const inView = (x: number, y: number, z: number) =>
    Math.abs(x) <= viewHalfWidthAt(d, z, NARROWEST_ASPECT) && !isHidden(d, blockers, x, y + 0.006 * scale, z, 0.006 * scale);

  /**
   * Plans a fall from (`u`, `v`) on a pane: tries a few landing places and takes the one to which the way down,
   * and the place itself, are most in view and clear of everything. Returns the share seen, 1 for all of it, and
   * keeps that place in `landing`.
   */
  function planFall(pane: PaneId, at: number, v: number): number {
    const { nx, nz, ux, uz, x: paneX, z: paneZ } = PANES[pane];
    const fromX = paneX(d, at) + nx * centreHeight, fromZ = paneZ(d, at) + nz * centreHeight;
    let best = -1;
    for (const out of [0.04, 0.025, 0.055, 0.075, 0.095]) {
      for (const along of [0, -0.02, 0.02, -0.045, 0.045, -0.075, 0.075]) {
        const x = clamp(fromX + (nx * out + ux * along) * scale, -halfWidth + shellReach, halfWidth - shellReach);
        const z = clamp(fromZ + (nz * out + uz * along) * scale, -halfDepth + shellReach, halfDepth - shellReach);
        const y = gravel(x, z) + shellReach;
        let seen = 0;
        for (let i = 0; i <= 10; i++) {
          const t = i / 10;
          const px = fromX + (x - fromX) * t, py = v + (y - v) * t, pz = fromZ + (z - fromZ) * t;
          // Where it lands counts for more, as it lies there a while.
          if (inView(px, py, pz) && !(i > 3 && bumped(px, py, pz, shellReach))) seen += i === 10 ? 4 : 1;
        }
        const share = seen / 14;
        if (share <= best) continue;
        best = share;
        landing.x = x;
        landing.z = z;
        if (share === 1) return 1;
      }
    }
    return best;
  }

  /** Whether a fall from `at` on the pane, low on it or higher up, is in view all the way. */
  const fallsInView = (pane: PaneId, at: number) => {
    const foot = paneFoot(pane, at, reach);
    return [0.1, 0.22].every(
      (up) => snailMay(pane, at, foot + up * scale) && planFall(pane, at, foot + up * scale) === 1);
  };

  /**
   * The places to climb: columns of the panes from which a fall is seen all the way down. With the decor as it is,
   * that is a strip of the back glass between the eelgrass and the volcano.
   */
  const columns: { pane: PaneId; u: number }[] = [];

  /** How high the snail has to climb at `at` to be seen, or null if there is no free glass to climb there. */
  function climbToSight(pane: PaneId, at: number): number | null {
    const foot = paneFoot(pane, at, reach);
    for (let up = 0.02 * scale; up <= 0.26 * scale; up += 0.02 * scale) {
      // Seen there, with room to go on up.
      if (snailMay(pane, at, foot + up) && snailMay(pane, at, foot + up + 0.06 * scale)) return up;
    }
    return null;
  }

  /** The free glass to crawl to from where it lies: mostly the soonest reached, now and then a side pane near by. */
  function chooseGlass(): void {
    const sideWanted = rng() < 0.5;
    let best = Infinity;
    for (const { pane, u: at } of columns) {
        const x = PANES[pane].x(d, at) + PANES[pane].nx * reach;
        const z = PANES[pane].z(d, at) + PANES[pane].nz * reach;
        let seconds = Math.hypot(x - centre.x, z - centre.z) / (GRAVEL_SPEED * scale);
        if (seconds >= best + 110) continue;
        const up = climbToSight(pane, at);
        if (up === null) continue;
        // Not the same way up every time.
        seconds += (1.3 * up) / (CRAWL_SPEED * scale) + 40 * rng();
        if ((pane !== 'back') === sideWanted) seconds -= 40;
        // A way through decor is a long one, and one out of sight is not liked.
        for (let share = 0.25; share <= 1; share += 0.25) {
          const px = centre.x + (x - centre.x) * share, pz = centre.z + (z - centre.z) * share;
          if (bumped(px, gravel(px, pz) + centreHeight, pz, shellReach)) seconds += 40;
          if (!inView(px, gravel(px, pz) + shellReach, pz)) seconds += 25;
        }
        if (seconds >= best) continue;
        best = seconds;
        goal.pane = pane;
        goal.u = at;
    }
    if (best === Infinity) {
      goal.pane = 'back';
      goal.u = nearestAllowed('back', centre.x, 0.3 * scale, reach).u;
    }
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
      let turn = turnRate;
      const floor = paneFoot(pane, u, reach);
      // Up from the foot of the glass, where it would neither be seen nor have far to fall.
      if (v < floor + 0.13 * scale || !snailMay(pane, u, v)) turn += clamp(angleTo(heading, Math.PI / 2), -0.1, 0.1);
      // Never far from the column it chose, from which it is seen to fall.
      else if (Math.abs(u - goal.u) > 0.012 * scale) {
        turn += clamp(angleTo(heading, Math.PI / 2 + Math.sign(u - goal.u) * 0.7), -0.06, 0.06);
      }
      // Out of the middle of the window, gently: its place is beside it and under it.
      else if (pane === 'back' && u > window.left && u < window.right && v > window.bottom + 0.08 * scale) {
        turn += clamp(angleTo(heading, u < (window.left + window.right) / 2 ? Math.PI : 0), -0.012, 0.012);
      }
      const ahead = 0.025 * scale;
      const clear = (angle: number) => snailMay(pane, u + Math.cos(angle) * ahead, v + Math.sin(angle) * ahead);
      let blocked = false;
      if (snailMay(pane, u, v) && !clear(heading)) {
        // Turns along the corner, or past what is in the way: the nearest heading that is free.
        for (let by = 0.3; by < 3.2; by += 0.3) {
          const side = clear(heading + by) ? 1 : clear(heading - by) ? -1 : 0;
          if (side === 0) continue;
          turn = side * 0.14;
          blocked = by > 0.8;
          break;
        }
      }
      heading += turn * dt;
      // It goes in little surges, one with each wave of its foot.
      const speed = CRAWL_SPEED * scale * (blocked ? 0.3 : 1) * (1 + 0.25 * Math.sin(snail.footPhase * Math.PI * 2));
      const nextU = u + Math.cos(heading) * speed * dt, nextV = v + Math.sin(heading) * speed * dt;
      // From a place that is not free, as at the foot, any way out is taken.
      if (snailMay(pane, nextU, nextV) || !snailMay(pane, u, v)) {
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
    if (time >= nextFall && v > paneFoot(pane, u, reach) + 0.09 * scale) {
      // It holds on until it would be seen to fall, but not for ever.
      if (planFall(pane, u, v) < 1 && time < nextFall + 45) {
        nextFall += 0.5;
        return;
      }
      nextFall = time + between(FALL_EVERY);
      fallFrom = pane;
      rollSign = rng() < 0.5 ? -1 : 1;
      enter('slip');
    }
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
    bounces = 0;
    snail.pane = null;
    enter('fall');
  }

  function stepFall(dt: number): void {
    const { ux, uz } = PANES[fallFrom];
    // Water takes up any speed within a moment.
    velocity.y += (-sinkSpeed - velocity.y) * Math.min(1, dt / (bounces ? 0.22 : 0.45));
    turnAbout(snail, spin.x, spin.y, spin.z, spin.rate * ease(since / 0.6) * dt);
    centre.y += velocity.y * dt;
    if (bounces === 0) {
      // Swaying, it comes to the place it was to land on as it gets there.
      const floorThere = gravel(landing.x, landing.z) + shellReach;
      const done = clamp((fallStart.y - centre.y) / Math.max(0.01, fallStart.y - floorThere), 0, 1);
      const sway = (Math.sin(since * 3.6 + swayPhase) - Math.sin(swayPhase)) * 0.008 * scale * (1 - done);
      const way = ease(done * 0.5 + 0.5) * 2 - 1;
      const x = fallStart.x + (landing.x - fallStart.x) * way + ux * sway;
      const z = fallStart.z + (landing.z - fallStart.z) * way + uz * sway;
      velocity.x = (x - centre.x) / dt;
      velocity.z = (z - centre.z) / dt;
    }
    centre.x += velocity.x * dt;
    centre.z += velocity.z * dt;
    keepInside();
    if (bounces) {
      velocity.x -= velocity.x * Math.min(1, 2 * dt);
      velocity.z -= velocity.z * Math.min(1, 2 * dt);
    }
    if (bumped(centre.x, centre.y, centre.z, shellReach * 0.7)) {
      // Off it, up and away.
      for (let tries = 0; tries < 80 && bumped(centre.x, centre.y, centre.z, shellReach * 0.7); tries++) {
        centre.x += push.x * 0.0008;
        centre.z += push.z * 0.0008;
        centre.y += 0.0003;
        keepInside();
      }
      velocity.x = push.x * 0.025;
      velocity.z = push.z * 0.025;
      velocity.y = Math.abs(velocity.y) * 0.35;
      spin.rate *= -0.6;
      bounces++;
    }
    const floor = gravel(centre.x, centre.z) + shellReach;
    if (centre.y <= floor) {
      centre.y = floor;
      if (velocity.y < -0.028 && bounces < 3) {
        velocity.y *= -0.45;
        velocity.x *= 0.15;
        velocity.z *= 0.15;
        spin.rate *= 0.55;
        bounces++;
      } else {
        // Lies down on its shell, facing as it came to rest.
        rotate(snail, 1, 0, 0, scratch);
        yaw = Math.atan2(scratch.z, scratch.x);
        onGravel(lying, centre.x, centre.z);
        turnAbout(lying, Math.cos(yaw), 0, Math.sin(yaw), rollSign * LYING);
        restSeconds = 3.5 + 4 * rng();
        enter('rest');
      }
    }
    snail.tuck = 1;
    snail.contact = 0;
    soleFromCentre();
  }

  function stepRest(dt: number): void {
    mixTurns(snail, snail, lying, Math.min(1, 3.5 * dt));
    centre.y += (gravel(centre.x, centre.z) + shellReach - centre.y) * Math.min(1, 6 * dt);
    soleFromCentre();
    snail.contact = ease(since / 0.5);
    if (since >= restSeconds) enter('emerge');
  }

  function stepEmerge(dt: number): void {
    // Peeps out, stops, and only then comes further.
    snail.tuck = 1 - 0.45 * ease(since / (EMERGE_SECONDS * 0.45)) - 0.2 * ease((since / EMERGE_SECONDS - 0.7) / 0.3);
    snail.feelers = 0.6 * ease((since / EMERGE_SECONDS - 0.25) / 0.6);
    snail.feelPhase += 3 * dt;
    centre.y = gravel(centre.x, centre.z) + shellReach;
    soleFromCentre();
    if (since >= EMERGE_SECONDS) enter('right');
  }

  function stepRight(dt: number): void {
    const t = Math.min(1, since / RIGHT_SECONDS);
    let i = 1;
    while (i < RIGHTING.length - 1 && RIGHTING[i]![0] < t) i++;
    const [t0, a0] = RIGHTING[i - 1]!;
    const [t1, a1] = RIGHTING[i]!;
    const angle = a0 + (a1 - a0) * ease((t - t0) / (t1 - t0));
    onGravel(to, centre.x, centre.z);
    Object.assign(snail, { qx: to.qx, qy: to.qy, qz: to.qz, qw: to.qw });
    turnAbout(snail, Math.cos(yaw), 0, Math.sin(yaw), rollSign * angle);
    const up = Math.min(1, Math.abs(angle) / LYING);
    centre.y = gravel(centre.x, centre.z) + centreHeight + (shellReach - centreHeight) * up;
    soleFromCentre();
    snail.tuck = 0.35 * (1 - ease(t / 0.9));
    snail.feelers = 0.6 + 0.4 * ease(t);
    // Waves its feelers hard with each try.
    snail.feelPhase += 6 * dt;
    if (t >= 1) {
      chooseGlass();
      snail.tuck = 0;
      enter('walk');
    }
  }

  /** Where the walk ends: before the glass, where the climb begins. */
  function footOfGlass(out: { x: number; z: number }): void {
    const pane = PANES[goal.pane];
    out.x = pane.x(d, goal.u) + pane.nx * reach;
    out.z = pane.z(d, goal.u) + pane.nz * reach;
  }

  function stepWalk(dt: number): void {
    footOfGlass(scratch);
    const tx = scratch.x, tz = scratch.z;
    const away = Math.hypot(tx - snail.x, tz - snail.z);
    let wanted = Math.atan2(tz - snail.z, tx - snail.x);
    const aheadX = snail.x + Math.cos(yaw) * length * 0.7, aheadZ = snail.z + Math.sin(yaw) * length * 0.7;
    // Once among the stems, or after a long while, it goes straight on: they are thin.
    const free = since < 60 && !bumped(snail.x, gravel(snail.x, snail.z) + centreHeight, snail.z, shellReach * 0.5);
    if (free && away > length && bumped(aheadX, gravel(aheadX, aheadZ) + centreHeight, aheadZ, shellReach * 0.5)) {
      // Round it, along whichever side of it is nearer the way it is already going.
      const outward = Math.atan2(push.z, push.x);
      wanted = outward + (Math.abs(angleTo(yaw, outward + 1.4)) < Math.abs(angleTo(yaw, outward - 1.4)) ? 1.4 : -1.4);
    }
    const turn = clamp(angleTo(yaw, wanted), -0.5 * dt, 0.5 * dt);
    yaw += turn;
    // Turns before it goes.
    const speed = GRAVEL_SPEED * scale * clamp(1.2 - Math.abs(angleTo(yaw, wanted)), 0.15, 1)
      * (1 + 0.3 * Math.sin(snail.footPhase * Math.PI * 2)) * ease(since / 1.5);
    snail.x += Math.cos(yaw) * speed * dt;
    snail.z += Math.sin(yaw) * speed * dt;
    snail.x = clamp(snail.x, -halfWidth + reach, halfWidth - reach);
    snail.z = clamp(snail.z, -halfDepth + reach, halfDepth - reach);
    snail.y += (gravel(snail.x, snail.z) - snail.y) * Math.min(1, 4 * dt);
    onGravel(to, snail.x, snail.z);
    mixTurns(snail, snail, to, Math.min(1, 4 * dt));
    centreFromSole();
    snail.footPhase += (speed * dt) / (0.22 * length);
    snail.footWave += (1 - snail.footWave) * Math.min(1, 1.5 * dt);
    snail.feelers = Math.min(1, snail.feelers + 0.5 * dt);
    snail.contact = 1;
    if (away < length * 0.3) {
      Object.assign(from, { x: snail.x, y: snail.y, z: snail.z, qx: snail.qx, qy: snail.qy, qz: snail.qz, qw: snail.qw });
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
    snail.footPhase += 0.6 * dt;
    snail.footWave = 1;
    if (t >= 1) {
      onPane(snail, goal.pane, u, v, heading);
      nextPause = stepped + 20;
      pauseUntil = 0;
      enter('crawl');
    }
  }

  for (const pane of ['back', 'left', 'right'] as const) {
    for (let at = -halfWidth; at <= halfWidth; at += 0.01 * scale) if (fallsInView(pane, at)) columns.push({ pane, u: at });
  }
  // It starts left of the window, the star right of it.
  const firsts = columns.filter((one) => one.pane === 'back' && one.u < window.left);
  const first = firsts[Math.floor(rng() * firsts.length)];
  const start = first
    ? { u: first.u, v: paneFoot('back', first.u, reach) + (0.22 + 0.04 * rng()) * scale }
    : nearestAllowed('back', -0.47 * scale, 0.32 * scale, reach);
  u = goal.u = start.u;
  v = start.v;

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
