// The volcano: scanned lava rock with a pool of lava in its crater, seen through the notch in its front, hairline
// cracks running down from there, the lava's light on the rock around it and a faint warm haze above. Nothing
// here is a light: it is all emission, so it costs no lamp.
import {
  abs,
  atan,
  attribute,
  exp,
  float,
  length,
  max,
  mix,
  mx_noise_float,
  mx_worley_noise_float,
  positionGeometry,
  positionWorld,
  renderGroup,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { createScannedMaterial, type ScannedPart } from './scanned';

/** Pores per metre across the rock. */
const PORE_FREQUENCY = 300;
/** Brightness of the lava in full daylight and in the dark of the evening, when it shows more. */
const GLOW_DAY = 2.6;
const GLOW_EVENING = 5;
/** How far the rock leans toward -x at its top, in the model's units, as `tools/blender/volcano.py` builds it. */
const LEAN = 0.08;
/** Height of the lava pool in the model (1 high), and the way the notch faces, in radians from the front. */
const POOL_HEIGHT = 0.7;
const NOTCH = 0.24;
/**
 * The cracks, from the notch's lip down the front: where each starts (radians from the notch), how far it runs
 * sideways for each unit it comes down, where it starts and ends, and its width, in the model's units.
 */
const CRACKS = [
  { from: -0.05, drift: -0.5, top: POOL_HEIGHT, end: 0.3, width: 0.009 },
  { from: 0.12, drift: 0.9, top: POOL_HEIGHT, end: 0.4, width: 0.008 },
  { from: -0.2, drift: -1.9, top: 0.62, end: 0.45, width: 0.006 },
  { from: -0.14, drift: 0.7, top: 0.5, end: 0.26, width: 0.005 },
] as const;
/** The haze above the vent: its size and the height of its middle, in the model's units. */
const HAZE_WIDTH = 0.5;
const HAZE_HEIGHT = 0.42;
const HAZE_Y = 0.9;
const HAZE_OPACITY = 0.1;

/**
 * The drift of the lava's crust and haze starts over this often, to keep the shader's 32-bit clock exact, and
 * fades over to its start in this many seconds before, so that it never jumps.
 */
const FLOW_PERIOD = 3600;
const FLOW_FADE = 20;

/** The two times the drift is drawn at, `seconds` into the game, and the share of the earlier one. */
export function flowClock(seconds: number): { time: number; earlier: number; blend: number } {
  const time = seconds % FLOW_PERIOD;
  return { time, earlier: time - FLOW_PERIOD, blend: THREE.MathUtils.smoothstep(time, FLOW_PERIOD - FLOW_FADE, FLOW_PERIOD) };
}

/** Slow and uneven: beats that never fall into step, so no two breaths are alike. */
const pulseAt = (time: number) => 0.86 + 0.13 * Math.sin(time * 0.83) + 0.08 * Math.sin(time * 1.97 + 1.3) + 0.05 * Math.sin(time * 3.41);

export type Volcano = {
  material: THREE.MeshStandardNodeMaterial;
  /** The haze, to stand in the volcano's group. It is blended: draw it with what writes no motion vectors. */
  haze: THREE.Mesh;
  /** The colour and strength of the light the lava gives now, for what rises out of the crater. */
  glow: THREE.Node<'vec3'>;
  /** Sets how light it is outside the tank, 0 to 1. */
  setDaylight(daylight: number): void;
  /** Draws the lava as at `time` seconds. */
  update(time: number): void;
};

export function createVolcano(part: ScannedPart): Volcano {
  const material = createScannedMaterial(part, { brightness: 1.4, algae: 0.5, silt: 0.25 });
  // In the render group, so that they reach the mirrors' renders of an otherwise unchanged object too.
  const strength = uniform(GLOW_DAY).setName('lavaStrength').setGroup(renderGroup);
  const time = uniform(0).setName('lavaTime').setGroup(renderGroup);
  const earlier = uniform(-FLOW_PERIOD).setName('lavaEarlierTime').setGroup(renderGroup);
  const fade = uniform(0).setName('lavaFade').setGroup(renderGroup);
  /** Noise that drifts with the time, as `flowClock` has it. */
  const drifting = (noise: (time: THREE.Node<'float'>) => THREE.Node<'float'>) => mix(noise(time), noise(earlier), fade);
  const light = uniform(new THREE.Vector3()).setName('lavaLight').setGroup(renderGroup);

  const at = positionGeometry;
  // From the tool's `_GLOW`: the lava itself, and its light on the rock that faces it.
  const baked = attribute<'vec3'>('_glow', 'vec3');
  const pool = baked.x;

  const axisX = at.x.add(at.y.max(0).pow(1.6).mul(LEAN));
  const angle = atan(axisX, at.z);
  const reach = length(vec2(axisX, at.z));
  let cracks: THREE.Node<'float'> = float(0);
  CRACKS.forEach((crack, i) => {
    const down = float(crack.top).sub(at.y);
    // A crooked line: broad meanders with sharp small kinks on them.
    const kinks = mx_noise_float(vec2(at.y.mul(11), i * 7.3)).mul(0.2).add(mx_noise_float(vec2(at.y.mul(34), i * 3.1)).mul(0.045));
    const line = down.mul(crack.drift).add(kinks).add(NOTCH + crack.from);
    const across = abs(angle.sub(line)).mul(reach);
    // Wider and narrower as it goes.
    const width = mx_noise_float(vec2(at.y.mul(23), i * 5.7)).mul(0.9).add(1).max(0.25).mul(crack.width);
    const core = smoothstep(width, 0, across);
    const edge = exp(across.div(width.mul(-2.5)).sub(0.02)).mul(0.28);
    const share = at.y.sub(crack.end).div(crack.top - crack.end);
    // Hottest at the top, gone at its end; nothing above its start.
    const along = smoothstep(0, 0.5, share).mul(0.45).add(share.mul(0.45)).mul(smoothstep(-0.01, 0.01, down));
    cracks = max(cracks, core.add(edge).mul(along));
  });

  // The pool's skin: dark crust drifting slowly over it, bright where it has torn.
  const flow = (t: THREE.Node<'float'>) => vec3(0, 0, t.mul(0.012));
  const torn = smoothstep(0.3, 0, abs(drifting((t) => mx_noise_float(at.mul(17).add(flow(t))))));
  const patches = drifting((t) => mx_noise_float(at.mul(8).sub(flow(t).mul(2.5))));
  // The pool's edge is torn too: taken straight from the vertices it would follow the mesh's triangles.
  const ragged = smoothstep(0.12, 0.95, pool.add(mx_noise_float(at.mul(38)).mul(0.45)).add(mx_noise_float(at.mul(90)).mul(0.18))).mul(pool.min(0.25).mul(4));
  const molten = ragged.mul(ragged).mul(torn.mul(0.4).add(patches.mul(0.25)).add(0.72));
  const heat = max(molten, cracks);
  // One fade: black, deep red, orange, and a small yellow core.
  const red = mix(vec3(0), vec3(0.22, 0.006, 0), smoothstep(0.04, 0.3, heat));
  const orange = mix(red, vec3(1, 0.17, 0.003), smoothstep(0.3, 0.68, heat));
  const lava = mix(orange, vec3(1, 0.6, 0.07), smoothstep(0.76, 1, heat));

  // The holes and grains of lava rock, finer than the model's textures hold; where it is molten, no rock shows.
  const pores = smoothstep(0.15, 0.6, mx_worley_noise_float(positionWorld.mul(PORE_FREQUENCY)));
  const grain = mx_noise_float(positionWorld.mul(PORE_FREQUENCY * 2.3)).mul(0.25);
  const rock = (material.colorNode as THREE.Node<'vec3'>).mul(mix(float(0.55), float(1.15), pores).add(grain));
  material.colorNode = rock.mul(smoothstep(0, 0.5, heat).oneMinus().mul(0.9).add(0.1));
  // The lava's light on the rock shows the rock: it is tinted by its colour.
  // The crater's walls are smooth where the mesh is light, so their pits come from the noise alone.
  const rough = pores.mul(0.75).add(mx_noise_float(at.mul(31)).mul(0.6)).add(0.35).max(0.12);
  const bounce = vec3(1, 0.2, 0.015).mul(baked.y.pow(1.3)).mul(rock.add(0.025)).mul(rough).mul(1.6);
  material.emissiveNode = lava.add(bounce).mul(strength);

  const hazeMaterial = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  // Additive: the water's tint would add water instead of dimming the haze.
  hazeMaterial.fog = false;
  const fromMiddle = uv().sub(vec2(0.5, 0.42)).mul(vec2(2.2, 1.9));
  const wisps = drifting((t) => mx_noise_float(uv().mul(vec2(5, 3.5)).sub(vec2(0, t.mul(0.22))))).mul(0.45).add(0.75);
  const soft = exp(fromMiddle.dot(fromMiddle).mul(-3.2)).mul(smoothstep(0.5, 0.3, abs(uv().x.sub(0.5)))).mul(smoothstep(0, 0.2, uv().y));
  hazeMaterial.colorNode = light;
  hazeMaterial.opacityNode = soft.mul(wisps).mul(HAZE_OPACITY);
  const haze = new THREE.Mesh(new THREE.PlaneGeometry(HAZE_WIDTH, HAZE_HEIGHT), hazeMaterial);
  haze.position.set(-LEAN * HAZE_Y ** 1.6 + 0.02, HAZE_Y, 0.1);

  let base = GLOW_DAY;
  let pulse = 1;
  const apply = () => {
    strength.value = base * pulse;
    light.value.set(1, 0.3, 0.04).multiplyScalar(strength.value);
  };
  return {
    material,
    haze,
    glow: light,
    setDaylight(daylight) {
      base = THREE.MathUtils.lerp(GLOW_EVENING, GLOW_DAY, daylight);
      apply();
    },
    update(seconds) {
      const clock = flowClock(seconds);
      time.value = clock.time;
      earlier.value = clock.earlier;
      fade.value = clock.blend;
      pulse = pulseAt(seconds);
      apply();
    },
  };
}
