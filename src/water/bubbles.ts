// The bubbles of the volcano, the air stone and the chest. Each one's place is a function of the time alone, so any moment
// can be drawn directly. A little stylised in shape and rhythm, but lit like glass. Drawn after the temporal
// resolve, so they write no motion vectors.
import { attribute, exp, float, length, max, min, mix, mod, positionGeometry, sin, smoothstep, step, uniformArray, varying, vec2, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import {
  bubbleSchedule,
  COLUMN_WIDENING,
  isRising,
  mostRising,
  SMALL_WOBBLE,
  SWAY_PHASE,
  SWAY_SHARE,
  SWAY_X,
  SWAY_Z,
} from '../sim/bubbleSchedule';
import type { BubbleSource } from '../sim/layout';
import type { TankDims } from '../sim/tank';
import { billboard, createBillboardGeometry, billboardLightNode } from './billboard';
import type { Lean } from './lean';

/** Share by which a bubble has grown when it reaches the surface, as the water above it lessens. */
const GROWTH = 0.08;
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
/** Metres above its source to which a bubble of the volcano's column still catches the lava's light. */
const VENT_LIT_RISE = 0.12;
/** How far the stir takes a bubble at most, in the 130 cm tank. */
const STIR_REACH = 0.03;
/** A bubble takes to the stir over this far above its source, and stops moving up and down this far below the surface. */
const STIR_FROM_SOURCE = 0.08;
const STIR_UNDER_SURFACE = 0.1;
/** Smallest radius drawn, in pixels. */
const MIN_PIXELS = 1.5;
/**
 * Numbers per bubble: where it starts and its radius; its rise speed, seconds to the surface, seconds after its
 * column's period begins and that period; where in the column it ends up, its wobble's phase and its column's
 * number; and the radius of its column at the surface and at the source.
 */
const STRIDE = 14;

export type Bubbles = {
  object: THREE.Object3D;
  /** Draws the bubbles as at `time` seconds. */
  update(time: number): void;
  dispose(): void;
};

/** `ventGlow` is the light in the first source's mouth, the volcano's lava. */
export function createBubbles(d: TankDims, sources: BubbleSource[], lean: Lean, ventGlow: THREE.Node<'vec3'>): Bubbles {
  const columns = bubbleSchedule(d, sources);
  const total = columns.reduce((sum, column) => sum + column.bubbles.length, 0);

  /** Every scheduled bubble's numbers, in the schedule's order. */
  const scheduled = new Float32Array(total * STRIDE);
  let at = 0;
  columns.forEach(({ source, period, bubbles }, number) => {
    for (const b of bubbles) {
      scheduled.set(
        [
          source.x, source.y, source.z, b.radius,
          b.speed, b.duration, b.birth, period,
          b.outX, b.outZ, b.phase, number,
          source.spread, source.mouth,
        ],
        at,
      );
      at += STRIDE;
    }
  });

  // Only the bubbles in flight are drawn: `update` copies theirs here, in the schedule's order, so that they blend
  // over each other as they would if all were drawn.
  const capacity = columns.reduce((sum, column) => sum + mostRising(column), 0);
  const pool = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * STRIDE), STRIDE);
  pool.setUsage(THREE.DynamicDrawUsage);
  const pooled = pool.array as Float32Array;

  const geometry = createBillboardGeometry(0);
  geometry.setAttribute('bubbleStart', new THREE.InterleavedBufferAttribute(pool, 4, 0));
  geometry.setAttribute('bubbleRise', new THREE.InterleavedBufferAttribute(pool, 4, 4));
  geometry.setAttribute('bubblePath', new THREE.InterleavedBufferAttribute(pool, 4, 8));
  geometry.setAttribute('bubbleSpread', new THREE.InterleavedBufferAttribute(pool, 2, 12));

  // The clock of each column, wrapped here in full precision: the shader's 32-bit floats would lose it after
  // hours. x: seconds into the column's period; y and z: the phases of its meander along x and z.
  const clocks = columns.map(() => new THREE.Vector3());
  const startNode = attribute<'vec4'>('bubbleStart', 'vec4');
  const riseNode = attribute<'vec4'>('bubbleRise', 'vec4');
  const pathNode = attribute<'vec4'>('bubblePath', 'vec4');
  const columnNode = attribute<'vec2'>('bubbleSpread', 'vec2');
  const spreadNode = columnNode.x;
  /** 0 for a small bubble, 1 for a big one. */
  const bigness = smoothstep(SMALL_DIAMETER / 2, BIG_DIAMETER / 2, startNode.w);

  const sourceNumber = pathNode.w.toInt();
  const clockNode = uniformArray<'vec3'>(clocks, 'vec3').element(sourceNumber);

  /**
   * The bubble at its column's `clock`: its middle, its radius and shape, how far up the framed height it is (0 to 1) and how much
   * of it shows.
   */
  function bubbleAt(clock: THREE.Node<'vec3'>) {
    // Seconds since it last left its source; past `duration` it has burst and waits for its turn to come round.
    const age = mod(clock.x.add(riseNode.w).sub(riseNode.z), riseNode.w);
    const climbed = min(age, riseNode.y).mul(riseNode.x);
    const travel = riseNode.x.mul(riseNode.y);
    // Of the way up to the framed height, so that the column is as dense as it is tuned to be where it is seen.
    const share = min(climbed.div(float(d.framedHeight).sub(startNode.w).sub(startNode.y)), 1);
    const height = startNode.y.add(climbed);
    const columnRadius = mix(columnNode.y, spreadNode, share.pow(COLUMN_WIDENING));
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
    const nudge = lean.now(undisturbed, STIR_REACH)
      .mul(smoothstep(0, STIR_FROM_SOURCE, climbed))
      .mul(vec3(1, smoothstep(0, STIR_UNDER_SURFACE, float(d.waterHeight).sub(height)), 1));
    return {
      centre: undisturbed.add(nudge),
      radius: startNode.w.mul(share.mul(GROWTH).add(1)).mul(mix(float(BORN_SIZE), 1, appeared)),
      stretch: vec2(flat.add(1), flat.oneMinus()).mul(alive),
      tilt: sin(age.mul(SQUASH_RATE * 0.37).add(pathNode.z.mul(1.7))).mul(ROCK).mul(bigness),
      share,
      climbed,
      shows: appeared.mul(smoothstep(0, BURST_RISE, travel.sub(climbed))).mul(alive),
    };
  }

  const current = bubbleAt(clockNode);
  const quad = billboard(current.centre, current.radius, MIN_PIXELS, current.stretch, current.tilt);

  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  material.positionNode = quad.position;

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
    .mul(lit)
    // The lowest bubbles of the first column catch the lava's light, mostly on their undersides.
    .add(
      ventGlow
        .mul(varying(smoothstep(VENT_LIT_RISE, 0, current.climbed).mul(step(pathNode.w, 0.5))))
        .mul(mix(float(0.9), float(0.25), upper)),
    );
  const coverage = varying(quad.coverage.pow(0.7).mul(current.shows));
  const glassy = mix(mix(float(0.1), float(0.55), band), mix(float(0.6), float(0.95), upper), rim);
  material.opacityNode = max(max(glassy, glint), crescent.mul(0.65)).mul(edge).mul(coverage);

  const object = new THREE.Mesh(geometry, material);
  object.name = 'bubbles';
  // The square sits at the origin until the vertex shader moves it.
  object.frustumCulled = false;
  object.matrixAutoUpdate = false;

  /** Sets each column's clock and fills the pool with the bubbles in flight. Allocates nothing. */
  function update(time: number): void {
    let from = 0;
    let to = 0;
    for (let number = 0; number < columns.length; number++) {
      const { period, bubbles } = columns[number]!;
      const clock = time % period;
      clocks[number]!.set(clock, (time * SWAY_X.rate) % (Math.PI * 2), (time * SWAY_Z.rate) % (Math.PI * 2));
      for (let i = 0; i < bubbles.length; i++, from += STRIDE) {
        if (!isRising(bubbles[i]!, period, clock)) continue;
        for (let k = 0; k < STRIDE; k++) pooled[to + k] = scheduled[from + k]!;
        to += STRIDE;
      }
    }
    geometry.instanceCount = to / STRIDE;
    pool.needsUpdate = true;
  }
  // So that the pool holds bubbles when the shaders are compiled.
  update(0);

  return {
    object,
    update,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
