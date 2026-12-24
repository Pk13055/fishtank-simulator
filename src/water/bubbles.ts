// The bubbles of the air stones and the chest. Each one's place is a function of the time alone, so any moment
// can be drawn directly, and the place one frame earlier comes from the same function.
import { attribute, exp, float, Fn, length, max, min, mix, mod, positionGeometry, positionPrevious, sin, smoothstep, uniform, varying, vec2, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { BubbleSource } from '../sim/layout';
import { createRng } from '../sim/rng';
import type { TankDims } from '../sim/tank';
import { billboard, createBillboardGeometry, lampLightNode } from './billboard';

const BUBBLE_SEED = 17;
/** Diameters in metres. The power skews them toward the small end. */
const DIAMETER_MIN = 0.001;
const DIAMETER_RANGE = 0.003;
const DIAMETER_SKEW = 2.6;
/** Rise speed in metres per second, 0.18 to 0.28: bigger bubbles are faster, and no two quite alike. */
const SPEED_MIN = 0.18;
const SPEED_BY_SIZE = 0.08;
const SPEED_VARIATION = 0.02;
/** Share by which a bubble has grown when it reaches the surface. */
const GROWTH = 0.12;
/** Radius of the column where it leaves its source. */
const MOUTH_RADIUS = 0.01;
/** Sideways wobble of one bubble, in metres at the source and at the surface, and its rates in radians per second. */
const WOBBLE_LOW = 0.0006;
const WOBBLE_HIGH = 0.0045;
const WOBBLE_RATE_MIN = 7;
const WOBBLE_RATE_RANGE = 7;
/** How far the whole column meanders at the surface, as a share of its radius. */
const SWAY_SHARE = 0.45;
/** Metres over which a bubble appears above its source and vanishes below the surface. */
const APPEAR_RISE = 0.004;
const BURST_RISE = 0.006;
/** Smallest radius drawn, in pixels. */
const MIN_PIXELS = 1.3;

export type Bubbles = {
  object: THREE.Object3D;
  /** Draws the bubbles as at `time` seconds; `previousTime` is the time of the frame before, for motion vectors. */
  update(time: number, previousTime: number): void;
  dispose(): void;
};

export function createBubbles(d: TankDims, sources: BubbleSource[]): Bubbles {
  const random = createRng(BUBBLE_SEED);
  const meanSpeed = SPEED_MIN + SPEED_BY_SIZE / (DIAMETER_SKEW + 1) + SPEED_VARIATION / 2;
  // Enough for each source to release `rate` bubbles a second, each coming round again when it has burst.
  const counts = sources.map((s) => Math.round((s.rate * (d.height - s.y)) / meanSpeed));
  const total = counts.reduce((sum, count) => sum + count, 0);

  /** Where it starts, and its radius there. */
  const start = new Float32Array(total * 4);
  /** Rise speed, seconds from start to surface, seconds it is ahead at time 0, and its source's number. */
  const rise = new Float32Array(total * 4);
  /** Where in the column it ends up (x, z within the unit circle), and its wobble's phase and rate. */
  const path = new Float32Array(total * 4);
  /** The radius of its column at the surface. */
  const spread = new Float32Array(total);
  let at = 0;
  sources.forEach((source, sourceNumber) => {
    for (let i = 0; i < counts[sourceNumber]!; i++, at++) {
      const share = random() ** DIAMETER_SKEW;
      const radius = (DIAMETER_MIN + DIAMETER_RANGE * share) / 2;
      const speed = SPEED_MIN + SPEED_BY_SIZE * share + SPEED_VARIATION * random();
      const duration = (d.height - radius * (1 + GROWTH) - source.y) / speed;
      const angle = random() * Math.PI * 2;
      const out = Math.sqrt(random());
      start.set([source.x, source.y, source.z, radius], at * 4);
      rise.set([speed, duration, random() * duration, sourceNumber], at * 4);
      path.set(
        [Math.cos(angle) * out, Math.sin(angle) * out, random() * Math.PI * 2, WOBBLE_RATE_MIN + WOBBLE_RATE_RANGE * random()],
        at * 4,
      );
      spread[at] = source.spread;
    }
  });

  const geometry = createBillboardGeometry(total);
  geometry.setAttribute('bubbleStart', new THREE.InstancedBufferAttribute(start, 4));
  geometry.setAttribute('bubbleRise', new THREE.InstancedBufferAttribute(rise, 4));
  geometry.setAttribute('bubblePath', new THREE.InstancedBufferAttribute(path, 4));
  geometry.setAttribute('bubbleSpread', new THREE.InstancedBufferAttribute(spread, 1));

  const now = uniform(0).setName('bubbleTime');
  const before = uniform(0).setName('bubblePreviousTime');
  const startNode = attribute<'vec4'>('bubbleStart', 'vec4');
  const riseNode = attribute<'vec4'>('bubbleRise', 'vec4');
  const pathNode = attribute<'vec4'>('bubblePath', 'vec4');
  const spreadNode = attribute<'float'>('bubbleSpread', 'float');

  /** The bubble at `time`: its middle, its radius, how far up it is (0 to 1) and how much of it shows. */
  function bubbleAt(time: THREE.Node<'float'>) {
    const age = mod(time.add(riseNode.z), riseNode.y);
    const share = age.div(riseNode.y);
    const climbed = age.mul(riseNode.x);
    const height = startNode.y.add(climbed);
    const columnRadius = mix(float(MOUTH_RADIUS), spreadNode, share.pow(0.8));
    // Shared by neighbouring bubbles, so the column snakes as one body of water, not as separate dots.
    const phase = riseNode.w.mul(2.4);
    const sway = vec2(
      sin(height.mul(13).sub(time.mul(1.6)).add(phase)),
      sin(height.mul(9).sub(time.mul(1.1)).add(phase.mul(3))),
    ).mul(spreadNode.mul(SWAY_SHARE)).mul(share);
    const turn = age.mul(pathNode.w).add(pathNode.z);
    const wobble = vec2(sin(turn), sin(turn.mul(0.83).add(pathNode.z.mul(2.7)))).mul(mix(WOBBLE_LOW, WOBBLE_HIGH, share));
    const xz = startNode.xz.add(pathNode.xy.mul(columnRadius)).add(sway).add(wobble);
    const travel = riseNode.x.mul(riseNode.y);
    return {
      centre: vec3(xz.x, height, xz.y),
      radius: startNode.w.mul(share.mul(GROWTH).add(1)),
      share,
      shows: smoothstep(0, APPEAR_RISE, climbed).mul(smoothstep(0, BURST_RISE, travel.sub(climbed))),
    };
  }

  const current = bubbleAt(now);
  const quad = billboard(current.centre, current.radius, MIN_PIXELS);
  const previous = bubbleAt(before);

  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  material.positionNode = Fn(() => {
    positionPrevious.assign(billboard(previous.centre, previous.radius, MIN_PIXELS).position);
    return quad.position;
  })();

  // An air bubble seen under water: light meeting its edge is turned back completely, a silver rim, while the
  // middle lets the view through, a little darkened. The lamp above lights the upper side and makes a glint there.
  const corner = positionGeometry.xy;
  const r = length(corner);
  const pixelRadius = varying(quad.pixelRadius);
  const edge = smoothstep(1, float(1).sub(min(pixelRadius.reciprocal(), 0.7)), r);
  const rim = smoothstep(0.45, 0.8, r);
  const glint = exp(length(corner.sub(vec2(-0.12, 0.52))).pow2().div(0.045).negate());
  const lit = lampLightNode().mul(mix(float(0.8), float(1.2), varying(current.share)));
  const rimColour = mix(vec3(0.22, 0.46, 0.54), vec3(2, 2.3, 2.3), smoothstep(-0.75, 0.85, corner.y));
  material.colorNode = mix(vec3(0.008, 0.05, 0.075), rimColour, rim).add(vec3(2.6, 2.5, 2.2).mul(glint)).mul(lit);
  const coverage = varying(quad.coverage.pow(0.7).mul(current.shows));
  material.opacityNode = max(mix(float(0.35), float(1), rim), glint).mul(edge).mul(coverage);

  const object = new THREE.Mesh(geometry, material);
  // The square sits at the origin until the vertex shader moves it.
  object.frustumCulled = false;

  return {
    object,
    update(time, previousTime) {
      now.value = time;
      before.value = previousTime;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
