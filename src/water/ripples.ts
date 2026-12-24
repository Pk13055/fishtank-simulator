// The heightfield of the water surface: a damped wave equation on the GPU, advanced at the fixed step.
import { exp, float, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { BubbleSource } from '../sim/layout';
import { createRng } from '../sim/rng';
import type { TankDims } from '../sim/tank';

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
 * The churn where a column of bubbles breaks the surface: soft bumps like drops, but smaller, closer together and
 * overlapping. It has its own seed, so the drops do not depend on the columns.
 */
const CHURN_SEED = 23;
const CHURN_SLOTS = 2;
const CHURN_RADIUS_MIN = 0.01;
const CHURN_RADIUS_RANGE = 0.009;
/** Largest height (metres) of one bump of a column of `CHURN_RATE` bubbles a second; it scales with the rate. */
const CHURN_HEIGHT = 0.0045;
const CHURN_RATE = 200;
const CHURN_STEPS_MIN = 8;
const CHURN_STEPS_MAX = 14;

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
  /** Upward unit normal of the water surface at world (x, z). */
  normalAt(xz: THREE.Node<'vec2'>): THREE.Node<'vec3'>;
  step(dt: number): void;
  dispose(): void;
};

export function createRipples(
  renderer: THREE.WebGPURenderer,
  d: TankDims,
  resolution: number,
  sources: readonly BubbleSource[],
): Ripples {
  const options = { type: THREE.HalfFloatType, format: THREE.RGFormat, depthBuffer: false };
  // Red is the height now, green the height one pass ago. A step makes an even number of passes,
  // so the latest heights always end up in `current`.
  const current = new THREE.RenderTarget(resolution, resolution, options);
  const other = new THREE.RenderTarget(resolution, resolution, options);

  const dx = d.width / resolution;
  const dz = d.depth / resolution;
  const texel = 1 / resolution;

  const courant = uniform(new THREE.Vector2()).setName('rippleCourant');
  const motionKept = uniform(1).setName('rippleMotionKept');
  const levelKept = uniform(1).setName('rippleLevelKept');
  /** A soft bump rising into the surface, a drop or a part of a column's churn. */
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
  const churns = sources.flatMap((source, number) =>
    Array.from({ length: CHURN_SLOTS }, (_, slot) => ({ source, slot, ...createBump(`rippleChurn${number}_${slot}`) })),
  );
  const bumps = [...drops, ...churns];
  const outletRise = uniform(0).setName('rippleOutletRise');

  const here = texture(current.texture, uv());
  const neighbour = (x: number, y: number) => here.sample(uv().add(vec2(x * texel, y * texel))).r;
  const place = uv().sub(0.5).mul(vec2(d.width, d.depth));
  /** A soft bump with a shallow ring around it, so that it adds no water overall. */
  const bump = (centre: THREE.Node<'vec2'>, radius: THREE.Node<'float'>) => {
    const offset = place.sub(centre).div(radius);
    const r2 = offset.dot(offset);
    return float(1).sub(r2).mul(exp(r2.negate()));
  };

  const height = here.r;
  const spreadX = neighbour(-1, 0).add(neighbour(1, 0)).sub(height.mul(2)).mul(courant.x);
  const spreadZ = neighbour(0, -1).add(neighbour(0, 1)).sub(height.mul(2)).mul(courant.y);
  const outlet = bump(vec2(OUTLET_X * d.width, OUTLET_Z * d.depth), float(OUTLET_RADIUS)).mul(outletRise);
  const next = height.add(height.sub(here.g).mul(motionKept)).add(spreadX).add(spreadZ).add(outlet).mul(levelKept);
  // Drops move both heights, so they displace the water without giving it a speed.
  const lifted = bumps.map((one) => bump(one.centre, one.radius).mul(one.rise)).reduce((sum, one) => sum.add(one));

  const material = new THREE.NodeMaterial();
  material.fragmentNode = vec4(next.add(lifted), height.add(lifted), 0, 1);
  material.blending = THREE.NoBlending;
  const quad = new THREE.QuadMesh(material);

  /** Runs `passes` passes, an even number, of `passSeconds` each. The bumps rise in the first one. */
  function simulate(passes: number, passSeconds: number): void {
    const travel = WAVE_SPEED * passSeconds;
    courant.value.set((travel / dx) ** 2, (travel / dz) ** 2);
    motionKept.value = Math.exp(-passSeconds / MOTION_DECAY_SECONDS);
    levelKept.value = Math.exp(-passSeconds / LEVEL_DECAY_SECONDS);

    const previousTarget = renderer.getRenderTarget();
    for (let pass = 0; pass < passes; pass++) {
      const from = pass % 2 === 0 ? current : other;
      here.value = from.texture;
      renderer.setRenderTarget(from === current ? other : current);
      quad.render(renderer);
      for (const one of bumps) one.rise.value = 0;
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
  const churnRandom = createRng(CHURN_SEED);
  // The slots of one column start out of step, so that one bump is rising while the other ends.
  for (const churn of churns) {
    churn.steps = Math.round((CHURN_STEPS_MIN * churn.slot) / CHURN_SLOTS);
  }
  let time = 0;
  let nextDrop = 0;
  let dropCount = 0;
  /** Share of a drop's height reached after `share` of its steps: eased in and out. */
  const risen = (share: number) => share * share * (3 - 2 * share);

  return {
    heightTexture: current.texture,
    normalAt(xz) {
      const at = xz.div(vec2(d.width, d.depth)).add(0.5);
      const sample = (x: number, y: number) => texture(current.texture, at.add(vec2(x * texel, y * texel))).r;
      const slopeX = sample(1, 0).sub(sample(-1, 0)).div(2 * dx);
      const slopeZ = sample(0, 1).sub(sample(0, -1)).div(2 * dz);
      return vec3(slopeX.negate(), 1, slopeZ.negate()).normalize();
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
      for (const churn of churns) {
        if (churn.stepsDone < churn.steps) continue;
        const angle = Math.PI * 2 * churnRandom();
        const out = churn.source.spread * Math.sqrt(churnRandom());
        churn.centre.value.set(churn.source.x + out * Math.cos(angle), churn.source.z + out * Math.sin(angle));
        churn.radius.value = CHURN_RADIUS_MIN + CHURN_RADIUS_RANGE * churnRandom();
        churn.height = ((2 * churnRandom() - 1) * CHURN_HEIGHT * churn.source.rate) / CHURN_RATE;
        churn.steps = CHURN_STEPS_MIN + Math.floor((CHURN_STEPS_MAX - CHURN_STEPS_MIN + 1) * churnRandom());
        churn.stepsDone = 0;
      }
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
