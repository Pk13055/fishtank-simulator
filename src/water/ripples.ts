// The heightfield of the water surface: a damped wave equation on the GPU, advanced at the fixed step.
import { exp, float, int, mix, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { arrivalPoint, bubbleSchedule, createArrivals } from '../sim/bubbleSchedule';
import type { BubbleSource } from '../sim/layout';
import { createRng } from '../sim/rng';
import type { StirState } from '../sim/stir';
import { tankDims, type TankDims } from '../sim/tank';

/** Metres per second. Slower than real ripples, for calm water. */
const WAVE_SPEED = 0.16;
/** Largest `speed * dt * sqrt(1/dx² + 1/dz²)` of one pass; the wave equation blows up above 1. */
const MAX_COURANT = 0.9;
/** Seconds for wave motion, and for any lasting offset of the level, to fade to 1/e. */
const MOTION_DECAY_SECONDS = 5;
const LEVEL_DECAY_SECONDS = 6;

const RIPPLE_SEED = 11;
/** Seconds between drops, about three a second. */
const DROP_GAP_MIN = 0.2;
const DROP_GAP_RANGE = 0.27;
/** Radius and height (metres) of a drop's soft bump; it is pushed up or down. */
const DROP_RADIUS_MIN = 0.012;
const DROP_RADIUS_RANGE = 0.012;
const DROP_HEIGHT_MIN = 0.001;
const DROP_HEIGHT_RANGE = 0.001;
/** A drop rises over this many steps, so that it swells into the reflection instead of popping up. */
const DROP_STEPS_MIN = 6;
const DROP_STEPS_MAX = 10;
/** Drops that can be rising at once; each new one takes the place of the oldest. */
const DROP_SLOTS = 2;

/**
 * The soft push of a bubble breaking the surface, when and where the bubble schedule has it arrive: a big one
 * makes a ring that shows. Small bubbles, under `PUSH_FROM` metres in radius, are too slight to move the water.
 */
const PUSH_FROM = 0.0025;
/** Bubbles of this radius and up are big, and their rings have slots of their own, so no smaller one cuts them off. */
const BIG_FROM = 0.005;
/** A push's height (metres) for a bubble of 8 mm radius; it falls with the square of the radius. */
const PUSH_HEIGHT = 0.0045;
/** A push's radius (metres): this much more than twice the bubble's. */
const PUSH_RADIUS_BASE = 0.012;
const PUSH_STEPS = 8;
const BIG_PUSH_STEPS = 12;
const PUSH_SLOTS = 14;
const BIG_PUSH_SLOTS = 5;

/**
 * The finger's push on the water, in the 130 cm tank: its radius, and the depth (metres) of the trail it would
 * leave at the strongest stir if the water did not move away. Wide and low, so that it bends light without
 * glinting.
 */
const STIR_RADIUS = 0.06;
const STIR_DEPTH = 0.0022;
/** Points along the finger's path of one step at which the push is laid down, so a swipe leaves no dots. */
const STIR_SAMPLES = 6;
/** A click's drop in the 130 cm tank: radius and depth (metres), and the steps it takes to sink. */
const TAP_RADIUS = 0.05;
const TAP_DEPTH = 0.0033;
const TAP_STEPS = 10;
const TAP_SLOTS = 2;
/** Seconds for the light's copy of the stir to fade to 1/e, on top of the water's own decay. */
const STIR_LIGHT_DECAY_SECONDS = 1.5;
/**
 * A slow finger's waves run off ahead of it and would not show in the light, so the light's copy is pushed this
 * many times `STIR_DEPTH` more when the finger moves little in a step: under `STIR_SLOW_TRAVEL` metres in the
 * 130 cm tank, falling away steeply above, so that a swipe gets next to none of it.
 */
const STIR_LIGHT_SLOW_BOOST = 6;
const STIR_SLOW_TRAVEL = 0.004;
/**
 * Metres to each side over which the light's slope is taken: wider than a texel, to leave out the finest waves,
 * which the light would magnify into a shimmering hatch.
 */
const STIR_SLOPE_SPAN = 0.012;

/** The filter outlet: its place as fractions of the width and depth from the centre (back right). */
const OUTLET_X = 0.36;
const OUTLET_Z = -0.34;
const OUTLET_RADIUS = 0.018;
/** Peak push of the outlet on the water, m/s². Two unrelated beats keep it from looking periodic. */
const OUTLET_PUSH = 0.55;
const OUTLET_HERTZ = [2.9, 4.3] as const;

export type Ripples = {
  /** Height above the still level in metres (red), over the whole surface: u = x / width + 0.5, v = z / depth + 0.5. */
  heightTexture: THREE.Texture;
  /**
   * Upward unit normal of the water surface at world (x, z). Inside a loop or a branch of a shader, where the
   * mip level cannot be worked out, give the `level` to sample.
   */
  normalAt(xz: THREE.Node<'vec2'>, level?: number): THREE.Node<'vec3'>;
  /** Slope (dh/dx, dh/dz) at world (x, z) of the waves made by the stir and the clicks alone, for the light. */
  stirSlopeAt(xz: THREE.Node<'vec2'>, level?: number): THREE.Node<'vec2'>;
  /** Pushes the water along the finger's path since the last call, and drops into it for a new click. */
  stir(s: StirState): void;
  step(dt: number): void;
  dispose(): void;
};

export function createRipples(
  renderer: THREE.WebGPURenderer,
  d: TankDims,
  resolution: number,
  sources: readonly BubbleSource[],
  /** The age in seconds it starts at: the bubbles whose pushes it takes are that old already. */
  startAt = 0,
): Ripples {
  const options = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false };
  // Red is the height now, green the height one pass ago. Blue and alpha are the same for a second sheet that
  // only the stir and the clicks move, so that the light can follow them without the rest of the ripples.
  // A step makes an even number of passes, so the latest heights always end up in `current`.
  const current = new THREE.RenderTarget(resolution, resolution, options);
  const other = new THREE.RenderTarget(resolution, resolution, options);

  const dx = d.width / resolution;
  const dz = d.depth / resolution;
  const texel = 1 / resolution;

  const courant = uniform(new THREE.Vector2()).setName('rippleCourant');
  const motionKept = uniform(1).setName('rippleMotionKept');
  const levelKept = uniform(1).setName('rippleLevelKept');
  const stirKept = uniform(1).setName('rippleStirKept');
  /** A soft bump rising into the surface: a drop, or the push of an arriving bubble. */
  const createBump = (name: string) => ({
    centre: uniform(new THREE.Vector2()).setName(`${name}Centre`),
    radius: uniform(1).setName(`${name}Radius`),
    /** How far this pass lifts the bump's middle. */
    rise: uniform(0).setName(`${name}Rise`),
    height: 0,
    steps: 0,
    stepsDone: 0,
  });
  const drops = Array.from({ length: DROP_SLOTS }, (_, slot) => createBump(`rippleDrop${slot}`));
  const pushes = Array.from({ length: PUSH_SLOTS }, (_, slot) => createBump(`ripplePush${slot}`));
  const bigPushes = Array.from({ length: BIG_PUSH_SLOTS }, (_, slot) => createBump(`rippleBigPush${slot}`));
  const taps = Array.from({ length: TAP_SLOTS }, (_, slot) => createBump(`rippleTap${slot}`));
  const bumps = [...drops, ...pushes, ...bigPushes, ...taps];
  // A smaller tank has a shallower push, but not one as much narrower: narrow and steep water glints, and is
  // lost among the tank's own ripples.
  const stirScale = d.width / tankDims(130).width;
  const stirRadius = STIR_RADIUS * Math.sqrt(stirScale);
  const stirFrom = uniform(new THREE.Vector2()).setName('rippleStirFrom');
  const stirTo = uniform(new THREE.Vector2()).setName('rippleStirTo');
  /** How far this pass lifts the water, and the light's copy of it, at each point of the path. */
  const stirRise = uniform(0).setName('rippleStirRise');
  const stirLightRise = uniform(0).setName('rippleStirLightRise');
  const outletRise = uniform(0).setName('rippleOutletRise');

  const here = texture(current.texture, uv());
  const neighbour = (x: number, y: number) => here.sample(uv().add(vec2(x * texel, y * texel)));
  const around = [neighbour(-1, 0), neighbour(1, 0), neighbour(0, -1), neighbour(0, 1)] as const;
  const place = uv().sub(0.5).mul(vec2(d.width, d.depth));
  /** A soft bump with a shallow ring around it, so that it adds no water overall. */
  const bump = (centre: THREE.Node<'vec2'>, radius: THREE.Node<'float'>) => {
    const offset = place.sub(centre).div(radius);
    const r2 = offset.dot(offset);
    return float(1).sub(r2).mul(exp(r2.negate()));
  };

  /** The wave equation over one pass, without pushes, for a sheet now at `now`, at `before` one pass ago. */
  const wave = (now: THREE.Node<'float'>, before: THREE.Node<'float'>, [left, right, down, up]: THREE.Node<'float'>[]) => {
    const spreadX = left!.add(right!).sub(now.mul(2)).mul(courant.x);
    const spreadZ = down!.add(up!).sub(now.mul(2)).mul(courant.y);
    return now.add(now.sub(before).mul(motionKept)).add(spreadX).add(spreadZ);
  };
  const height = here.r;
  const outlet = bump(vec2(OUTLET_X * d.width, OUTLET_Z * d.depth), float(OUTLET_RADIUS)).mul(outletRise);
  const next = wave(height, here.g, around.map((one) => one.r))
    .add(outlet)
    .mul(levelKept);
  // Bumps move both heights, so they displace the water without giving it a speed.
  const path = Array.from({ length: STIR_SAMPLES }, (_, i) =>
    bump(mix(stirFrom, stirTo, (i + 0.5) / STIR_SAMPLES), float(stirRadius)),
  ).reduce((sum, one) => sum.add(one));
  const stirred = path.mul(stirRise);
  const lift = (some: typeof bumps, onto: THREE.Node<'float'>) =>
    some.reduce((sum, one) => sum.add(bump(one.centre, one.radius).mul(one.rise)), onto);
  const lifted = lift(bumps, stirred);
  const stirLifted = lift(taps, path.mul(stirLightRise));
  const stirNext = wave(here.b, here.a, around.map((one) => one.b)).mul(levelKept);

  const material = new THREE.NodeMaterial();
  material.fragmentNode = vec4(
    next.add(lifted),
    height.add(lifted),
    stirNext.add(stirLifted).mul(stirKept),
    here.b.add(stirLifted).mul(stirKept),
  );
  material.blending = THREE.NoBlending;
  const quad = new THREE.QuadMesh(material);

  /** Runs `passes` passes, an even number, of `passSeconds` each. The bumps rise in the first one. */
  function simulate(passes: number, passSeconds: number): void {
    const travel = WAVE_SPEED * passSeconds;
    courant.value.set((travel / dx) ** 2, (travel / dz) ** 2);
    motionKept.value = Math.exp(-passSeconds / MOTION_DECAY_SECONDS);
    levelKept.value = Math.exp(-passSeconds / LEVEL_DECAY_SECONDS);
    stirKept.value = Math.exp(-passSeconds / STIR_LIGHT_DECAY_SECONDS);

    const previousTarget = renderer.getRenderTarget();
    for (let pass = 0; pass < passes; pass++) {
      const from = pass % 2 === 0 ? current : other;
      here.value = from.texture;
      renderer.setRenderTarget(from === current ? other : current);
      quad.render(renderer);
      for (const one of bumps) one.rise.value = 0;
      stirRise.value = 0;
      stirLightRise.value = 0;
    }
    renderer.setRenderTarget(previousTarget);
  }

  const previousTarget = renderer.getRenderTarget();
  for (const target of [current, other]) {
    renderer.setRenderTarget(target);
    renderer.clear();
  }
  renderer.setRenderTarget(previousTarget);
  // Flat water stays flat, so this only compiles the shader before the first visible frame.
  simulate(2, 0);

  const random = createRng(RIPPLE_SEED);
  let time = startAt;
  let nextDrop = startAt;
  let dropCount = 0;
  /** Share of a bump's height reached after `share` of its steps: eased in and out. */
  const risen = (share: number) => share * share * (3 - 2 * share);

  let tapCount = 0;
  /** Clicks before this surface was made are not its own: a new tank takes the count as it finds it. */
  let tapsSeen: number | undefined;

  let pushCount = 0;
  let bigPushCount = 0;
  /** Starts a push for every bubble that has reached the surface by now. */
  const pushArrivals = createArrivals(bubbleSchedule(d, sources), PUSH_FROM, (bubble, column, number, due) => {
    const big = bubble.radius >= BIG_FROM;
    const push = big ? bigPushes[bigPushCount++ % BIG_PUSH_SLOTS]! : pushes[pushCount++ % PUSH_SLOTS]!;
    arrivalPoint(push.centre.value, d, column, number, bubble, due);
    push.radius.value = PUSH_RADIUS_BASE + 2 * bubble.radius;
    push.height = PUSH_HEIGHT * (bubble.radius / 0.008) ** 2;
    push.steps = big ? BIG_PUSH_STEPS : PUSH_STEPS;
    push.stepsDone = 0;
  }, startAt);

  /** The sheet at world (x, z), moved by whole texels. */
  const sampleAt = (xz: THREE.Node<'vec2'>, x: number, y: number, level: number | undefined) => {
    const sheet = texture(current.texture, xz.div(vec2(d.width, d.depth)).add(0.5).add(vec2(x * texel, y * texel)));
    return level === undefined ? sheet : sheet.level(int(level));
  };

  return {
    heightTexture: current.texture,
    normalAt(xz, level) {
      const slopeX = sampleAt(xz, 1, 0, level).r.sub(sampleAt(xz, -1, 0, level).r).div(2 * dx);
      const slopeZ = sampleAt(xz, 0, 1, level).r.sub(sampleAt(xz, 0, -1, level).r).div(2 * dz);
      return vec3(slopeX.negate(), 1, slopeZ.negate()).normalize();
    },
    stirSlopeAt(xz, level) {
      // At least a texel to each side.
      const spanX = Math.max(1, STIR_SLOPE_SPAN / dx);
      const spanZ = Math.max(1, STIR_SLOPE_SPAN / dz);
      const slopeX = sampleAt(xz, spanX, 0, level).b.sub(sampleAt(xz, -spanX, 0, level).b).div(2 * spanX * dx);
      const slopeZ = sampleAt(xz, 0, spanZ, level).b.sub(sampleAt(xz, 0, -spanZ, level).b).div(2 * spanZ * dz);
      return vec2(slopeX, slopeZ);
    },
    stir(s) {
      stirFrom.value.copy(stirTo.value);
      stirTo.value.set(s.x, s.z);
      // The push is proportional to the length of path, so the trail is as deep however far one step goes.
      const travel = stirFrom.value.distanceTo(stirTo.value);
      const fullRise = (-STIR_DEPTH * stirScale * (travel / stirRadius)) / STIR_SAMPLES;
      // Its root, so that a slow movement, whose waves run off ahead of it, still shows.
      stirRise.value = fullRise * Math.sqrt(s.strength);
      // Nothing without strength: a finger that has just come in has jumped, not moved.
      const slow = Math.exp(-((travel / (STIR_SLOW_TRAVEL * stirScale)) ** 2));
      stirLightRise.value = s.strength > 0 ? fullRise * (1 + STIR_LIGHT_SLOW_BOOST * slow) : 0;
      if (tapsSeen !== undefined && s.tap > tapsSeen) {
        const tap = taps[tapCount++ % TAP_SLOTS]!;
        tap.centre.value.set(s.aimX, s.aimZ);
        tap.radius.value = TAP_RADIUS * Math.sqrt(stirScale);
        tap.height = -TAP_DEPTH * stirScale;
        tap.steps = TAP_STEPS;
        tap.stepsDone = 0;
      }
      tapsSeen = s.tap;
    },
    step(dt) {
      time += dt;
      if (time >= nextDrop) {
        nextDrop += DROP_GAP_MIN + DROP_GAP_RANGE * random();
        const drop = drops[dropCount++ % DROP_SLOTS]!;
        drop.centre.value.set((random() - 0.5) * d.width, (random() - 0.5) * d.depth);
        drop.radius.value = DROP_RADIUS_MIN + DROP_RADIUS_RANGE * random();
        drop.height = (random() < 0.5 ? -1 : 1) * (DROP_HEIGHT_MIN + DROP_HEIGHT_RANGE * random());
        drop.steps = DROP_STEPS_MIN + Math.floor((DROP_STEPS_MAX - DROP_STEPS_MIN + 1) * random());
        drop.stepsDone = 0;
      }
      pushArrivals(time);
      for (const one of bumps) {
        if (one.stepsDone >= one.steps) continue;
        const before = risen(one.stepsDone / one.steps);
        one.stepsDone++;
        one.rise.value = one.height * (risen(one.stepsDone / one.steps) - before);
      }
      const passes = 2 * Math.ceil((WAVE_SPEED * dt * Math.hypot(1 / dx, 1 / dz)) / (2 * MAX_COURANT));
      const passSeconds = dt / passes;
      const beat = Math.sin(Math.PI * 2 * OUTLET_HERTZ[0] * time) + Math.sin(Math.PI * 2 * OUTLET_HERTZ[1] * time);
      outletRise.value = (OUTLET_PUSH / 2) * beat * passSeconds * passSeconds;
      simulate(passes, passSeconds);
    },
    dispose() {
      current.dispose();
      other.dispose();
      material.dispose();
    },
  };
}
