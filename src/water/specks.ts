// Fine matter drifting in the water, more of it the murkier the water. Each speck's place is a function of the
// time alone, like a bubble's.
import { attribute, float, Fn, length, mix, mod, positionGeometry, positionPrevious, sin, smoothstep, uniform, varying, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { BubbleSource } from '../sim/layout';
import { createRng } from '../sim/rng';
import type { Settings } from '../sim/settings';
import type { TankDims } from '../sim/tank';
import { billboard, createBillboardGeometry, billboardLightNode } from './billboard';

const SPECK_SEED = 29;
/** Specks in the murkiest water, per square metre of the back pane. */
const SPECKS_PER_SQUARE_METRE = 3400;
/** Share of them left in perfectly clear water. */
const CLEAR_SHARE = 0.05;
/** Over 1, so that the water thickens mostly toward the murky end. */
const MURK_CURVE = 1.9;
const RADIUS_MIN = 0.0003;
const RADIUS_RANGE = 0.0011;
/** Reach in metres of the slow currents that carry the specks to and fro, and their rates in radians per second. */
const CURRENT_REACH = 0.018;
const CURRENT_RATE = 0.13;
/** Metres per second: how fast specks settle, and how fast one in the middle of a stone's column is lifted. */
const SETTLE_SPEED = 0.0015;
const LIFT_SPEED = 0.045;
/** The bubbles a second of a source that lifts at `LIFT_SPEED`; a slower source lifts less, in proportion. */
const LIFT_RATE = 30;
/** A column lifts the water within about this many times its radius at the surface. */
const LIFT_REACH = 1.6;
/** Height of the lowest specks, and the distance over which one fades where it wraps from top to bottom. */
const FLOOR = 0.02;
const WRAP_FADE = 0.03;
const MIN_PIXELS = 1;

export type Specks = {
  object: THREE.Object3D;
  /** Draws the specks as at `time` seconds; `previousTime` is the time of the frame before, for motion vectors. */
  update(time: number, previousTime: number): void;
  /** Sets how thick they are from the clarity. */
  applySettings(s: Settings): void;
  dispose(): void;
};

export function createSpecks(d: TankDims, sources: BubbleSource[]): Specks {
  const random = createRng(SPECK_SEED);
  const total = Math.round(SPECKS_PER_SQUARE_METRE * d.width * d.height);
  /** Its place but for the currents, and its radius. */
  const home = new Float32Array(total * 4);
  /** Its climb in metres per second, two phases of its own, and how strongly it shows. */
  const drift = new Float32Array(total * 4);
  const margin = CURRENT_REACH * 1.5;
  for (let i = 0; i < total; i++) {
    const x = (random() - 0.5) * (d.width - 2 * margin);
    const y = FLOOR + random() * (d.height - FLOOR);
    const z = (random() - 0.5) * (d.depth - 2 * margin);
    let lift = 0;
    for (const source of sources) {
      const away = Math.hypot(x - source.x, z - source.z) / (source.spread * LIFT_REACH);
      lift += ((LIFT_SPEED * source.rate) / LIFT_RATE) * Math.exp(-away * away);
    }
    home.set([x, y, z, RADIUS_MIN + RADIUS_RANGE * random() ** 2], i * 4);
    drift.set([lift - SETTLE_SPEED, random() * Math.PI * 2, random() * Math.PI * 2, 0.3 + 0.5 * random()], i * 4);
  }

  const geometry = createBillboardGeometry(total);
  geometry.setAttribute('speckHome', new THREE.InstancedBufferAttribute(home, 4));
  geometry.setAttribute('speckDrift', new THREE.InstancedBufferAttribute(drift, 4));

  const now = uniform(0).setName('speckTime');
  const before = uniform(0).setName('speckPreviousTime');
  const homeNode = attribute<'vec4'>('speckHome', 'vec4');
  const driftNode = attribute<'vec4'>('speckDrift', 'vec4');

  /** The speck at `time`: its middle, and how much of it shows. */
  function speckAt(time: THREE.Node<'float'>) {
    const turn = time.mul(CURRENT_RATE);
    // The phases follow the place, so that neighbours drift together, as in one current.
    const flow = vec3(
      sin(turn.add(homeNode.y.mul(9)).add(homeNode.z.mul(7))),
      sin(turn.mul(0.8).add(homeNode.x.mul(8)).add(driftNode.y.mul(0.3))),
      sin(turn.mul(1.2).add(homeNode.x.mul(6)).add(homeNode.y.mul(5))),
    ).mul(CURRENT_REACH);
    const own = vec3(sin(turn.mul(3.1).add(driftNode.y)), sin(turn.mul(2.3).add(driftNode.z)), sin(turn.mul(2.7).add(driftNode.y.add(driftNode.z))))
      .mul(CURRENT_REACH * 0.25);
    const span = d.height - FLOOR;
    const y = mod(homeNode.y.sub(FLOOR).add(driftNode.x.mul(time)), span).add(FLOOR);
    return {
      centre: vec3(homeNode.x, y, homeNode.z).add(flow).add(own),
      shows: smoothstep(0, WRAP_FADE, y.sub(FLOOR)).mul(smoothstep(0, WRAP_FADE, float(d.height).sub(y))),
    };
  }

  const current = speckAt(now);
  const quad = billboard(current.centre, homeNode.w, MIN_PIXELS);
  const previous = speckAt(before);

  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  material.positionNode = Fn(() => {
    positionPrevious.assign(billboard(previous.centre, homeNode.w, MIN_PIXELS).position);
    return quad.position;
  })();
  // Brighter near the lamp.
  const lit = billboardLightNode().mul(mix(float(0.6), float(1.2), varying(current.centre.y).div(d.height)));
  material.colorNode = vec3(0.62, 0.72, 0.56).mul(lit);
  const soft = smoothstep(1, 0.2, length(positionGeometry.xy));
  material.opacityNode = soft.mul(varying(quad.coverage.mul(current.shows).mul(driftNode.w)));

  const object = new THREE.Mesh(geometry, material);
  // The square sits at the origin until the vertex shader moves it.
  object.frustumCulled = false;
  object.matrixAutoUpdate = false;

  return {
    object,
    update(time, previousTime) {
      now.value = time;
      before.value = previousTime;
    },
    applySettings(s) {
      const share = CLEAR_SHARE + (1 - CLEAR_SHARE) * (1 - s.clarity) ** MURK_CURVE;
      geometry.instanceCount = Math.round(share * total);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
