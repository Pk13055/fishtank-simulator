// The one authority on where a fish may go: the glass, the gravel and surface, the decor, the reef and the other
// fish. Every style of swimming asks here; none has avoidance of its own.
import { groundHeight, type Placement } from './layout';
import type { FishSpec, FishState } from './fishMotion';
import { NARROWEST_ASPECT, viewHalfWidthAt, viewTopAt, WIDEST_ASPECT, type TankDims } from './tank';

/** A gap past decor narrower than this many body lengths is no way past. */
const MIN_PASSAGE = 0.25;
/** Metres left between a fish's body and the decor, the gravel or the surface. */
export const CLEARANCE = 0.008;
/** Metres short of touching at which a body is stopped dead, well inside what steering leaves. */
const TOUCH = 0.001;
/** A heading that falls less steeply than this counts as level, which a pitch easing up to 0 has to pass. */
const LEVEL = 0.02;
/**
 * Centres of two fish stay at least this far apart, in multiples of their mean length (above 1, noses cannot meet),
 * and no closer than their mean height plus the clearance, which is more for tall, short fish.
 */
const FISH_GAP = 1.1;
/** Fish never close to less than this share of their gap, whatever carries them. */
export const HARD_GAP = 0.95;
/** The steepest a fish swims; a fish that stops to look may tilt further (`FishSpec.maxTilt`). */
export const MAX_PITCH = 0.4;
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
/**
 * Obstacles and fish farther off than this many body lengths, or than the distance in which a fish can stop if
 * that is more, do not bear on where a fish goes next.
 */
const NEAR_LENGTHS = 3;

export type Water = ReturnType<typeof createWater>;

/**
 * The tank as each fish of `specs` may use it. `scales` are the fish's own sizes against their specs; `fish` is
 * filled in by the caller as fish are placed, and read here.
 */
export function createWater(
  specs: FishSpec[],
  scales: number[],
  d: TankDims,
  obstacles: Placement[],
  fish: FishState[],
) {
  const count = specs.length;
  /** Each fish's own length and half height, and how far it reaches along its length from its centre. */
  const length = new Float64Array(count), halfHeight = new Float64Array(count), reach = new Float64Array(count);
  const glassHalfWidth = new Float64Array(count), halfDepth = new Float64Array(count), glassCeiling = new Float64Array(count);
  /**
   * Fish of one spec that swim together (shoal or cruise) are one group, named by its first fish, and give way to
   * each other by their movement, not only their places. Any other fish is a group of its own.
   */
  const group = new Int32Array(count);
  const lowest = new Float64Array(count);
  const range = new Float64Array(count);

  for (let k = 0; k < count; k++) {
    const spec = specs[k]!, scale = scales[k]!;
    length[k] = spec.length * scale;
    halfHeight[k] = ((spec.height ?? spec.length * 0.6) / 2) * scale;
    reach[k] = Math.max(spec.length * 0.5, spec.rearReach ?? 0) * scale;
    // Each margin grows with the fish, so that its body stays out of things. After a turn its reach may be toward
    // anything.
    const fromGlass = Math.max(length[k]! * 0.55, reach[k]! + CLEARANCE / 2);
    glassHalfWidth[k] = d.width / 2 - fromGlass;
    halfDepth[k] = d.depth / 2 - fromGlass;
    glassCeiling[k] = d.framedHeight - Math.max(0.045, halfHeight[k]! + CLEARANCE);
    group[k] = spec.style === 'shoal' || spec.style === 'cruise' ? specs.indexOf(spec) : k;
    const fastest = spec.cruise * Math.max(1, spec.burst?.boost ?? 1) * 1.5;
    lowest[k] = (spec.keepAbove ?? 0) * d.framedHeight;
    range[k] = Math.max(NEAR_LENGTHS * length[k]!, fastest / 1.2 + length[k]!, 0.25);
  }

  // So that the nose of a fish heading straight at the decor stops short of it, and nothing trailing sweeps in.
  const keepOutRadius = (o: Placement, k: number) => o.radius + reach[k]! + CLEARANCE / 2;
  const keepOutTop = (o: Placement, k: number) => o.height + halfHeight[k]! + CLEARANCE;

  // Decor that leaves a fish no way past, in front or behind, cuts off dead ends too small for it to turn and climb
  // out of. Such a fish stays above that decor everywhere.
  for (let k = 0; k < count; k++) {
    for (const o of obstacles) {
      const passage = halfDepth[k]! + Math.abs(o.z) - keepOutRadius(o, k);
      if (passage <= MIN_PASSAGE * length[k]!) lowest[k] = Math.max(lowest[k]!, keepOutTop(o, k));
    }
  }

  /** The obstacles and fish near the fish last surveyed. */
  const nearObstacles = new Int32Array(obstacles.length), nearFish = new Int32Array(count);
  let nearObstacleCount = 0, nearFishCount = 0;

  // The picture's half width in the narrowest window and its top in the widest, both linear in depth: their values
  // at z = 0 and how much they close in for each metre toward the viewer.
  const viewSide = viewHalfWidthAt(d, 0, NARROWEST_ASPECT), sideClosing = viewSide - viewHalfWidthAt(d, 1, NARROWEST_ASPECT);
  const viewTop = viewTopAt(d, 0, WIDEST_ASPECT), topClosing = viewTop - viewTopAt(d, 1, WIDEST_ASPECT);

  // Inside the glass, and inside the picture of the narrowest window: the same for every window, so that the
  // window's shape never changes what the fish do.
  const halfWidthAt = (k: number, z: number) =>
    Math.min(glassHalfWidth[k]!, viewSide - sideClosing * z - length[k]! / 2);
  // Below the top of the picture of the widest window, which trims the most water.
  const ceilingAt = (k: number, z: number) =>
    Math.min(glassCeiling[k]!, viewTop - topClosing * z - halfHeight[k]! - CLEARANCE);

  const floorAt = (k: number, x: number, z: number) =>
    Math.max(groundHeight(x, z, d) + Math.max(0.032, halfHeight[k]! + CLEARANCE), lowest[k]!);

  function isOpen(k: number, x: number, y: number, z: number): boolean {
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i]!;
      if (y >= keepOutTop(o, k)) continue;
      const dx = x - o.x, dz = z - o.z, radius = keepOutRadius(o, k);
      if (dx * dx + dz * dz < radius * radius) return false;
    }
    return true;
  }

  function gap(k: number, i: number): number {
    const apart = Math.max(
      (FISH_GAP * (length[k]! + length[i]!)) / 2,
      halfHeight[k]! + halfHeight[i]! + CLEARANCE,
    );
    const fins = specs[k]!.finReach, others = specs[i]!.finReach;
    if (fins === undefined && others === undefined) return apart;
    // Long fins stay clear even where the fish are as close as they ever get.
    return Math.max(apart, ((fins ?? length[k]! / 2) + (others ?? length[i]! / 2) + CLEARANCE) / HARD_GAP);
  }

  /**
   * Metres by which the nose or tail of fish `k`, posed so, is past where it would touch the gravel or decor; 0 or
   * less while both are clear. Into a plant's leaves they may brush.
   */
  function tips(k: number, x: number, y: number, z: number, yaw: number, pitch: number): number {
    const half = length[k]! / 2;
    const ahead = Math.cos(pitch) * half, up = Math.sin(pitch) * half;
    let worst = -1;
    for (let end = -1; end <= 1; end += 2) {
      const px = x + Math.cos(yaw) * ahead * end, py = y + up * end, pz = z - Math.sin(yaw) * ahead * end;
      worst = Math.max(worst, groundHeight(px, pz, d) + TOUCH - py);
      for (let i = 0; i < obstacles.length; i++) {
        const o = obstacles[i]!;
        const below = o.height + TOUCH - py;
        if (below <= worst || o.id === 'plant') continue;
        const dx = px - o.x, dz = pz - o.z, radius = o.radius + TOUCH;
        const squared = dx * dx + dz * dz;
        if (squared < radius * radius) worst = Math.max(worst, Math.min(radius - Math.sqrt(squared), below));
      }
    }
    return worst;
  }

  /** Notes what is near fish `k`, for `freeDistance` to look at. Call it before steering that fish. */
  function survey(k: number): void {
    const f = fish[k]!, within = range[k]!;
    nearObstacleCount = 0;
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i]!;
      const dx = f.x - o.x, dz = f.z - o.z, far = keepOutRadius(o, k) + within;
      if (dx * dx + dz * dz < far * far) nearObstacles[nearObstacleCount++] = i;
    }
    nearFishCount = 0;
    for (let i = 0; i < fish.length; i++) {
      if (i === k) continue;
      const dx = f.x - fish[i]!.x, dy = f.y - fish[i]!.y, dz = f.z - fish[i]!.z, far = gap(k, i) + within;
      if (dx * dx + dy * dy + dz * dz < far * far) nearFish[nearFishCount++] = i;
    }
  }

  /** How far fish `k` can go along the heading before it is within `berth` of the glass, gravel or surface. */
  function boundDistance(k: number, hx: number, hy: number, hz: number, berth: number): number {
    const f = fish[k]!;
    // The sides and top that the picture sets close in toward the viewer, so a heading meets them where the two
    // lines cross, not where they are at the fish's own depth.
    const side = viewSide - sideClosing * f.z - length[k]! / 2 - berth;
    const top = viewTop - topClosing * f.z - halfHeight[k]! - CLEARANCE - berth / 2;
    return Math.min(
      distanceToBound(f.x, hx, -glassHalfWidth[k]! + berth, glassHalfWidth[k]! - berth),
      distanceToBound(f.z, hz, -halfDepth[k]! + berth, halfDepth[k]! - berth),
      distanceToBound(f.y, hy, floorAt(k, f.x, f.z) + berth / 2, glassCeiling[k]! - berth / 2),
      distanceToCrossing(side - f.x, hx + sideClosing * hz),
      distanceToCrossing(side + f.x, -hx + sideClosing * hz),
      distanceToCrossing(top - f.y, hy + topClosing * hz),
    );
  }

  /** `free`, cut to the distance along the heading to decor `o`. */
  function decorDistance(
    k: number,
    o: Placement,
    hx: number,
    hy: number,
    hz: number,
    berth: number,
    free: number,
  ): number {
    const f = fish[k]!;
    const dx = f.x - o.x, dz = f.z - o.z, radius = keepOutRadius(o, k) + berth, top = keepOutTop(o, k);
    const a = hx * hx + hz * hz, b = dx * hx + dz * hz;
    const discriminant = b * b - a * (dx * dx + dz * dz - radius * radius);
    if (discriminant <= 0) return free;
    // The stretch of the heading inside the circle, cut to the part below the top.
    let enter = (-b - Math.sqrt(discriminant)) / a;
    let leave = (-b + Math.sqrt(discriminant)) / a;
    if (hy < 0) enter = Math.max(enter, (top - f.y) / hy);
    else if (hy > 0) leave = Math.min(leave, (top - f.y) / hy);
    else if (f.y >= top) return free;
    if (enter >= leave || leave <= 0) return free;
    // Already inside: going further in or further down is blocked, which leaves level and rising ways out.
    if (enter > 0) return Math.min(free, enter);
    return b < 0 || hy < -LEVEL ? 0 : free;
  }

  /** The distance along the heading at which fish `k` would be within `spare` of its gap from fish `i`. */
  function fishDistance(k: number, i: number, hx: number, hy: number, hz: number, spare: number): number {
    const f = fish[k]!, other = fish[i]!;
    const dx = f.x - other.x, dy = f.y - other.y, dz = f.z - other.z;
    const b = dx * hx + dy * hy + dz * hz;
    if (b >= 0) return Infinity;
    const discriminant = b * b - (dx * dx + dy * dy + dz * dz - (gap(k, i) + spare) ** 2);
    return discriminant > 0 ? Math.max(0, -b - Math.sqrt(discriminant)) : Infinity;
  }

  /**
   * How far fish `k` can go along the heading (`yaw`, `pitch`) before it comes within `berth` metres of the limit
   * of open water. Another fish is given twice the `berth`, since it is moving too. With `everywhere` all the
   * water is looked at, and otherwise only what `survey` found near.
   */
  function freeDistance(k: number, yaw: number, pitch: number, berth: number, everywhere = false): number {
    const hx = Math.cos(yaw) * Math.cos(pitch), hy = Math.sin(pitch), hz = -Math.sin(yaw) * Math.cos(pitch);
    let free = boundDistance(k, hx, hy, hz, berth);
    const decorCount = everywhere ? obstacles.length : nearObstacleCount;
    for (let n = 0; n < decorCount; n++) {
      free = decorDistance(k, obstacles[everywhere ? n : nearObstacles[n]!]!, hx, hy, hz, berth, free);
    }
    const fishCount = everywhere ? fish.length : nearFishCount;
    for (let n = 0; n < fishCount; n++) {
      const i = everywhere ? n : nearFish[n]!;
      if (i !== k) free = Math.min(free, fishDistance(k, i, hx, hy, hz, 2 * berth));
    }
    return free;
  }

  /**
   * The fastest fish `k` may go along the heading, at `approach` times the free distance (1/s). A fish of its own
   * group that moves off the same way lets it follow as fast as that one goes.
   */
  function speedLimit(k: number, yaw: number, pitch: number, approach: number): number {
    const hx = Math.cos(yaw) * Math.cos(pitch), hy = Math.sin(pitch), hz = -Math.sin(yaw) * Math.cos(pitch);
    let free = boundDistance(k, hx, hy, hz, 0);
    for (let n = 0; n < nearObstacleCount; n++) {
      free = decorDistance(k, obstacles[nearObstacles[n]!]!, hx, hy, hz, 0, free);
    }
    let limit = approach * free;
    for (let n = 0; n < nearFishCount; n++) {
      const i = nearFish[n]!;
      let follow = 0;
      if (group[i] === group[k]) {
        const o = fish[i]!;
        const along =
          Math.cos(o.yaw) * Math.cos(o.pitch) * hx + Math.sin(o.pitch) * hy - Math.sin(o.yaw) * Math.cos(o.pitch) * hz;
        follow = Math.max(0, o.speed * along);
      }
      limit = Math.min(limit, approach * fishDistance(k, i, hx, hy, hz, 0) + follow);
    }
    return limit;
  }

  /** The heading `chooseHeading` settled on, reused for each fish in turn. */
  const aim = { yaw: 0, pitch: 0, side: 0 };

  /**
   * Sets `aim` to the heading with the best mix of pointing at (`bearing`, `climb`) and having open water for
   * `look` metres ahead. Candidates are turned away from the bearing, not from the fish's yaw, so that the choice
   * holds still while it turns. `side` is which way round obstacles the fish last chose.
   */
  function chooseHeading(k: number, bearing: number, climb: number, look: number, side: number): void {
    const f = fish[k]!;
    const berth = length[k]! * BERTH;
    // One more candidate, dead level, when the target is so steeply above or below that all the others are
    // tilted the same way.
    const pitches = PITCH_OFFSETS.length + (Math.abs(climb) > PITCH_SPREAD ? 1 : 0);
    let best = -Infinity;
    for (let i = 0; i < YAW_OFFSETS.length; i++) {
      const offset = YAW_OFFSETS[i]!;
      for (let j = 0; j < pitches; j++) {
        const yaw = bearing + offset;
        const pitch =
          j < PITCH_OFFSETS.length ? Math.min(MAX_PITCH, Math.max(-MAX_PITCH, climb + PITCH_OFFSETS[j]!)) : 0;
        // What a heading scores without the room ahead of it; if even all the room would not win, skip the look.
        const liking =
          -Math.abs(offset) -
          Math.abs(pitch - climb) +
          (offset * side > 0 ? SIDE_BONUS : 0) +
          AHEAD_BONUS * Math.cos(yaw - f.yaw);
        if (liking + OPEN_WATER_WEIGHT <= best) continue;
        const roomy = freeDistance(k, yaw, pitch, berth);
        // A heading with no room at all would leave the fish stuck facing it, so any other is better.
        const blocked = roomy < NO_ROOM && freeDistance(k, yaw, pitch, 0) < NO_ROOM;
        const score = liking + OPEN_WATER_WEIGHT * Math.min(1, roomy / look) - (blocked ? BLOCKED_PENALTY : 0);
        if (score > best) {
          best = score;
          aim.yaw = yaw;
          aim.pitch = pitch;
        }
      }
    }
    const offset = aim.yaw - bearing;
    aim.side = offset !== 0 ? Math.sign(offset) : side;
  }

  /**
   * The steepest fish `k` may tilt where it is without its nose or tail coming down on the gravel or the top of
   * anything under them, in radians.
   */
  function tiltRoom(k: number, pitch: number): number {
    const f = fish[k]!, half = length[k]! / 2;
    // The end that goes down: the nose when the pitch is negative, the tail when it is positive.
    const along = (pitch < 0 ? half : -half) * Math.cos(pitch);
    const x = f.x + Math.cos(f.yaw) * along, z = f.z - Math.sin(f.yaw) * along;
    let under = groundHeight(x, z, d);
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i]!;
      const dx = x - o.x, dz = z - o.z;
      if (dx * dx + dz * dz < o.radius * o.radius) under = Math.max(under, o.height);
    }
    return Math.asin(Math.min(1, Math.max(0, f.y - under - CLEARANCE) / half));
  }

  /**
   * Metres by which fish `k`, with its middle at (`x`, `y`, `z`), is past where its body would touch glass, gravel,
   * the surface or decor; 0 or less while it is clear of all. Steering keeps well short of this: it is the wall
   * behind the brakes.
   */
  function past(k: number, x: number, y: number, z: number): number {
    const half = length[k]! / 2, tall = halfHeight[k]!;
    let worst = Math.max(
      Math.abs(x) - (d.width / 2 - reach[k]! - TOUCH),
      Math.abs(z) - (d.depth / 2 - reach[k]! - TOUCH),
      groundHeight(x, z, d) + tall + TOUCH - y,
      y - (d.framedHeight - tall - TOUCH),
    );
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i]!;
      const below = o.height + tall + TOUCH - y;
      if (below <= worst) continue;
      const dx = x - o.x, dz = z - o.z, radius = o.radius + half + TOUCH;
      const squared = dx * dx + dz * dz;
      // Over its top or clear beside it is out of it, whichever is nearer.
      if (squared < radius * radius) worst = Math.max(worst, Math.min(radius - Math.sqrt(squared), below));
    }
    return worst;
  }

  /**
   * Holds `f`, which has just moved from (`fromX`, `fromY`, `fromZ`), at the surfaces its body would touch: only
   * the part of the move that goes into one is taken back, so that it slides along it. Where two surfaces leave no
   * such way, the whole move is.
   */
  function slide(k: number, f: FishState, fromX: number, fromY: number, fromZ: number): void {
    if (past(k, f.x, f.y, f.z) <= 0) return;
    const half = length[k]! / 2, tall = halfHeight[k]!;
    const across = Math.max(d.width / 2 - reach[k]! - TOUCH, Math.abs(fromX));
    const deep = Math.max(d.depth / 2 - reach[k]! - TOUCH, Math.abs(fromZ));
    f.x = Math.min(across, Math.max(-across, f.x));
    f.z = Math.min(deep, Math.max(-deep, f.z));
    // Never lower than both where the surface is and where the fish was, nor higher likewise.
    const floor = groundHeight(f.x, f.z, d) + tall + TOUCH;
    if (f.y < floor) f.y = Math.min(floor, Math.max(f.y, fromY));
    const top = d.framedHeight - tall - TOUCH;
    if (f.y > top) f.y = Math.max(top, Math.min(f.y, fromY));
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i]!;
      const over = o.height + tall + TOUCH;
      if (f.y >= over) continue;
      const dx = f.x - o.x, dz = f.z - o.z, radius = o.radius + half + TOUCH;
      const distance = Math.hypot(dx, dz);
      if (distance >= radius) continue;
      // Coming down on its top, it stays on the top; coming at its side, as far out as it was.
      if (fromY >= over) {
        f.y = over;
        continue;
      }
      const out = Math.min(radius, Math.hypot(fromX - o.x, fromZ - o.z));
      if (distance < out && distance > 0) {
        f.x = o.x + (dx / distance) * out;
        f.z = o.z + (dz / distance) * out;
      }
    }
    const now = past(k, f.x, f.y, f.z);
    if (now > 0 && now > past(k, fromX, fromY, fromZ) + 1e-9) {
      f.x = fromX;
      f.y = fromY;
      f.z = fromZ;
    }
  }

  return {
    tips,
    slide,
    past,
    d,
    obstacles,
    length,
    halfHeight,
    halfWidthAt,
    halfDepth,
    ceilingAt,
    group,
    aim,
    floorAt,
    isOpen,
    gap,
    survey,
    freeDistance,
    speedLimit,
    chooseHeading,
    tiltRoom,
  };
}

/** Distance along one axis, moving at `rate` per metre travelled, until `position` passes `low` or `high`. */
function distanceToBound(position: number, rate: number, low: number, high: number): number {
  if (rate === 0) return Infinity;
  return Math.max(0, ((rate > 0 ? high : low) - position) / rate);
}

/** Distance until a margin that shrinks by `rate` per metre travelled is used up. */
function distanceToCrossing(margin: number, rate: number): number {
  return rate > 0 ? Math.max(0, margin / rate) : Infinity;
}
