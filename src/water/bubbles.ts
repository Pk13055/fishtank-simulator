// The bubbles of the air stones and the chest. Each one's place is a function of the time alone, so any moment
// can be drawn directly, and the place one frame earlier comes from the same function. A little stylised in
// shape and rhythm, but lit like glass.
import { attribute, exp, float, Fn, length, max, min, mix, mod, positionGeometry, positionPrevious, sin, smoothstep, step, uniformArray, varying, vec2, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { bubbleSchedule, SMALL_WOBBLE, SWAY_PHASE, SWAY_SHARE, SWAY_X, SWAY_Z } from '../sim/bubbleSchedule';
import type { BubbleSource } from '../sim/layout';
import type { TankDims } from '../sim/tank';
import { billboard, createBillboardGeometry, billboardLightNode } from './billboard';
import type { Lean } from './lean';

/** Share by which a bubble has grown when it reaches the surface, as the water above it lessens. */
const GROWTH = 0.08;
/** Radius of the column where it leaves its source. */
const MOUTH_RADIUS = 0.01;
/** Diameters in metres between which a bubble goes from moving like a small one to moving like a big one. */
const SMALL_DIAMETER = 0.004;
const BIG_DIAMETER = 0.011;
/** Sideways wobble of a big bubble in metres at the surface; a small one's is `SMALL_WOBBLE`. */
const BIG_WOBBLE = 0.0025;
/** Radians per second of the wobble, for a small and for a big bubble. */
const SMALL_WOBBLE_RATE = 11;
const BIG_WOBBLE_RATE = 6;
/** How much wider than tall a big bubble is, as a share, and how far it squashes and stretches about that. */
const FLATTEN = 0.13;
const SQUASH = 0.11;
const SQUASH_RATE = 15;
/** Radians a big bubble rocks to each side. */
const ROCK = 0.14;
/** How much flatter the underside of a big bubble is than its dome. */
const DOME = 0.65;
/** A bubble spreads out this far below the surface before it bursts, by this share more. */
const SPLAT_RISE = 0.02;
const SPLAT = 0.2;
/**
 * A bubble swells from this share of its size, and fades in, while it climbs this many of its radii above its
 * source, so that a big and fast one takes several frames to appear.
 */
const BORN_SIZE = 0.4;
const APPEAR_RADII = 6;
/** Metres over which a bubble vanishes below the surface. */
const BURST_RISE = 0.004;
/** How far the stir takes a bubble at most, in the 130 cm tank. */
const STIR_REACH = 0.03;
/** A bubble takes to the stir over this far above its source, and stops moving up and down this far below the surface. */
const STIR_FROM_SOURCE = 0.08;
const STIR_UNDER_SURFACE = 0.1;
/** Smallest radius drawn, in pixels. */
const MIN_PIXELS = 1.5;

export type Bubbles = {
  object: THREE.Object3D;
  /** Draws the bubbles as at `time` seconds; `previousTime` is the time of the frame before, for motion vectors. */
  update(time: number, previousTime: number): void;
  dispose(): void;
};

export function createBubbles(d: TankDims, sources: BubbleSource[], lean: Lean): Bubbles {
  const columns = bubbleSchedule(d, sources);
  const total = columns.reduce((sum, column) => sum + column.bubbles.length, 0);

  /** Where it starts, and its radius. */
  const start = new Float32Array(total * 4);
  /** Rise speed, seconds from start to surface, seconds after its column's period begins, and that period. */
  const rise = new Float32Array(total * 4);
  /** Where in the column it ends up (x, z within the unit circle), its wobble's phase and its column's number. */
  const path = new Float32Array(total * 4);
  /** The radius of its column at the surface. */
  const spread = new Float32Array(total);
  let at = 0;
  columns.forEach(({ source, period, bubbles }, number) => {
    for (const b of bubbles) {
      start.set([source.x, source.y, source.z, b.radius], at * 4);
      rise.set([b.speed, b.duration, b.birth, period], at * 4);
      path.set([b.outX, b.outZ, b.phase, number], at * 4);
      spread[at] = source.spread;
      at++;
    }
  });

  const geometry = createBillboardGeometry(total);
  geometry.setAttribute('bubbleStart', new THREE.InstancedBufferAttribute(start, 4));
  geometry.setAttribute('bubbleRise', new THREE.InstancedBufferAttribute(rise, 4));
  geometry.setAttribute('bubblePath', new THREE.InstancedBufferAttribute(path, 4));
  geometry.setAttribute('bubbleSpread', new THREE.InstancedBufferAttribute(spread, 1));

  // The clock of each column, wrapped here in full precision: the shader's 32-bit floats would lose it after
  // hours. x: seconds into the column's period; y and z: the phases of its meander along x and z.
  const createClocks = () => columns.map(() => new THREE.Vector3());
  const nowClocks = createClocks();
  const previousClocks = createClocks();
  const setClocks = (clocks: THREE.Vector3[], time: number) => {
    for (let number = 0; number < columns.length; number++) {
      clocks[number]!.set(
        time % columns[number]!.period,
        (time * SWAY_X.rate) % (Math.PI * 2),
        (time * SWAY_Z.rate) % (Math.PI * 2),
      );
    }
  };
  const startNode = attribute<'vec4'>('bubbleStart', 'vec4');
  const riseNode = attribute<'vec4'>('bubbleRise', 'vec4');
  const pathNode = attribute<'vec4'>('bubblePath', 'vec4');
  const spreadNode = attribute<'float'>('bubbleSpread', 'float');
  /** 0 for a small bubble, 1 for a big one. */
  const bigness = smoothstep(SMALL_DIAMETER / 2, BIG_DIAMETER / 2, startNode.w);

  const sourceNumber = pathNode.w.toInt();
  const now = uniformArray<'vec3'>(nowClocks, 'vec3').element(sourceNumber);
  const before = uniformArray<'vec3'>(previousClocks, 'vec3').element(sourceNumber);

  /**
   * The bubble at its column's `clock`, leaning as `stirred` has it: its middle, its radius and shape, how far up
   * it is (0 to 1) and how much of it shows.
   */
  function bubbleAt(clock: THREE.Node<'vec3'>, stirred: Lean['now']) {
    // Seconds since it last left its source; past `duration` it has burst and waits for its turn to come round.
    const age = mod(clock.x.add(riseNode.w).sub(riseNode.z), riseNode.w);
    const share = min(age.div(riseNode.y), 1);
    const climbed = min(age, riseNode.y).mul(riseNode.x);
    const travel = riseNode.x.mul(riseNode.y);
    const height = startNode.y.add(climbed);
    const columnRadius = mix(float(MOUTH_RADIUS), spreadNode, share.pow(0.8));
    // Shared by neighbouring bubbles, so the column snakes as one body of water, not as separate dots.
    const phase = pathNode.w.mul(SWAY_PHASE);
    const sway = vec2(
      sin(height.mul(SWAY_X.waves).sub(clock.y).add(phase)),
      sin(height.mul(SWAY_Z.waves).sub(clock.z).add(phase.mul(3))),
    ).mul(spreadNode.mul(SWAY_SHARE)).mul(share);
    const turn = age.mul(mix(float(SMALL_WOBBLE_RATE), BIG_WOBBLE_RATE, bigness)).add(pathNode.z);
    const wobble = vec2(sin(turn), sin(turn.mul(0.83).add(pathNode.z.mul(2.7))))
      .mul(mix(float(SMALL_WOBBLE), BIG_WOBBLE, bigness))
      .mul(share.mul(0.8).add(0.2));
    const xz = startNode.xz.add(pathNode.xy.mul(columnRadius)).add(sway).add(wobble);

    const squash = sin(age.mul(SQUASH_RATE).add(pathNode.z)).mul(SQUASH).add(FLATTEN).mul(bigness);
    const splat = smoothstep(travel.sub(SPLAT_RISE), travel, climbed).mul(SPLAT).mul(bigness);
    const flat = squash.add(splat);
    const alive = step(age, riseNode.y);
    const appeared = smoothstep(0, startNode.w.mul(APPEAR_RADII), climbed);
    const undisturbed = vec3(xz.x, height, xz.y);
    // Not at the mouth, which it has to be seen to leave, and not up through the surface.
    const nudge = stirred(undisturbed, STIR_REACH)
      .mul(smoothstep(0, STIR_FROM_SOURCE, climbed))
      .mul(vec3(1, smoothstep(0, STIR_UNDER_SURFACE, float(d.height).sub(height)), 1));
    return {
      centre: undisturbed.add(nudge),
      radius: startNode.w.mul(share.mul(GROWTH).add(1)).mul(mix(float(BORN_SIZE), 1, appeared)),
      stretch: vec2(flat.add(1), flat.oneMinus()).mul(alive),
      tilt: sin(age.mul(SQUASH_RATE * 0.37).add(pathNode.z.mul(1.7))).mul(ROCK).mul(bigness),
      share,
      shows: appeared.mul(smoothstep(0, BURST_RISE, travel.sub(climbed))).mul(alive),
    };
  }

  const current = bubbleAt(now, lean.now);
  const quad = billboard(current.centre, current.radius, MIN_PIXELS, current.stretch, current.tilt);
  const previous = bubbleAt(before, lean.previous);

  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  material.positionNode = Fn(() => {
    positionPrevious.assign(billboard(previous.centre, previous.radius, MIN_PIXELS, previous.stretch, previous.tilt).position);
    return quad.position;
  })();

  // An air bubble seen under water: light meeting its edge is turned back completely, a silver rim with a darker
  // band just inside it, while the middle lets the view through. The lamp above lights the upper side, makes a
  // glint there and, having crossed the bubble, a fainter crescent along the bottom.
  const corner = positionGeometry.xy;
  // Big bubbles are domes: flatter underneath.
  const underside = min(corner.y, 0).mul(varying(bigness).mul(DOME));
  const r = length(vec2(corner.x, corner.y.add(underside)));
  const pixelRadius = varying(quad.pixelRadius);
  const edge = smoothstep(1, float(1).sub(min(pixelRadius.reciprocal().mul(1.4), 0.7)), r);
  // The more pixels a bubble has, the thinner its rim; a tiny one is mostly rim.
  const rimFrom = mix(float(0.45), float(0.76), smoothstep(2, 8, pixelRadius));
  const rim = smoothstep(rimFrom, rimFrom.add(0.22), r);
  const band = smoothstep(rimFrom.sub(0.32), rimFrom, r).mul(rim.oneMinus());
  const upper = smoothstep(-0.5, 0.9, corner.y);
  const glint = exp(length(corner.sub(vec2(-0.28, 0.42)).mul(vec2(1, 1.5))).pow2().div(0.025).negate());
  const crescent = smoothstep(0.35, 0.62, r).mul(smoothstep(0.82, 0.62, r)).mul(smoothstep(-0.1, -0.65, corner.y));
  const lit = billboardLightNode().mul(mix(float(0.8), float(1.2), varying(current.share)));
  const rimColour = mix(vec3(0.3, 0.62, 0.74), vec3(2.1, 2.5, 2.5), upper);
  const body = mix(vec3(0.14, 0.36, 0.45), vec3(0.008, 0.05, 0.08), band);
  material.colorNode = mix(body, rimColour, rim)
    .add(vec3(0.7, 1.1, 1.2).mul(crescent))
    .add(vec3(5, 4.8, 4.2).mul(glint))
    .mul(lit);
  const coverage = varying(quad.coverage.pow(0.7).mul(current.shows));
  const glassy = mix(mix(float(0.1), float(0.55), band), mix(float(0.6), float(0.95), upper), rim);
  material.opacityNode = max(max(glassy, glint), crescent.mul(0.65)).mul(edge).mul(coverage);

  const object = new THREE.Mesh(geometry, material);
  // The square sits at the origin until the vertex shader moves it.
  object.frustumCulled = false;
  object.matrixAutoUpdate = false;

  return {
    object,
    update(time, previousTime) {
      setClocks(nowClocks, time);
      setClocks(previousClocks, previousTime);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
