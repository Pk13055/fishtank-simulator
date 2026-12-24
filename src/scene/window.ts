// The window on the wall behind the tank, drawn in the back pane's own material: the view ray is bent out into
// the air at the pane and followed to the wall. So the water tint covers only the way through the water, and the
// mirrors show the window from their own side.
import { abs, cameraPosition, dot, exp, float, max, mix, mx_noise_float, positionWorld, renderGroup, sin, smoothstep, sqrt, uniform, vec2 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { backingNode } from '../decor/glass';
import { AZIMUTH_END, ELEVATION_HIGH, ELEVATION_LOW, type SunState } from '../sim/dayCycle';
import type { TankDims } from '../sim/tank';
import type { WaterTint } from '../water/waterTint';

const WATER_INDEX = 1.333;
/** Tank height (metres) the lengths below are chosen for; other tanks scale them. */
const REFERENCE_HEIGHT = 0.74;
/** From the back pane to the wall, and the window on it: the height of its middle above the tank floor and half its size. */
const WALL_DISTANCE = 1;
const WINDOW_HEIGHT = 0.58;
const HALF_WIDTH = 0.47;
const HALF_HEIGHT = 0.34;
const BAR_HALF_WIDTH = 0.022;
const FRAME_WIDTH = 0.07;
/** Width of the soft edges, in clear and in murky water. */
const SOFT_CLEAR = 0.035;
const SOFT_MURKY = 0.22;
/** How far the pane's waviness bends the ray: the fixed unevenness of the glass, and the slow shimmer. */
const WAVINESS = 0.022;
const WAVINESS_PER_METRE = 11;
const SHIMMER = 0.004;
/** How much the streaks drawn into the glass brighten and darken the view, and how many lie across a metre. */
const STREAKS = 0.18;
const STREAKS_PER_METRE = 13;
/** Speeds of the two shimmer waves, in radians per second. */
const SHIMMER_RATES = [0.7, -0.53] as const;
/** The wall is the blue of the tank's far side, a little darker. */
const WALL_SHADE = 0.5;
/** Linear colours of the sky at the foot and top of the window: midday, sunset and evening. */
const SKY = {
  noon: [new THREE.Color(0.95, 1.0, 0.9), new THREE.Color(0.16, 0.42, 0.95)],
  low: [new THREE.Color(1.6, 0.6, 0.18), new THREE.Color(0.3, 0.22, 0.5)],
  night: [new THREE.Color(0.045, 0.085, 0.17), new THREE.Color(0.012, 0.03, 0.09)],
} as const;
const SUN_NOON = new THREE.Color(1, 0.93, 0.78);
const SUN_LOW = new THREE.Color(1, 0.5, 0.16);
/** Brightness of the sun's glow: its core and the wide haze around it. */
const GLOW_CORE = 4;
const GLOW_HAZE = 0.8;

export type BackWindow = {
  material: THREE.NodeMaterial;
  /** Shows the sky for `sun`, with the glass shimmering as at `time` seconds. */
  update(sun: SunState, time: number): void;
  dispose(): void;
};

export function createBackWindow(d: TankDims, water: WaterTint): BackWindow {
  const scale = d.height / REFERENCE_HEIGHT;
  // In the render group: the pane itself never changes, so per-object uniforms would not be uploaded again.
  const foot = uniform(new THREE.Color()).setName('windowSkyFoot').setGroup(renderGroup);
  const top = uniform(new THREE.Color()).setName('windowSkyTop').setGroup(renderGroup);
  const glowColour = uniform(new THREE.Color()).setName('windowSunColour').setGroup(renderGroup);
  const sunAtWall = uniform(new THREE.Vector2()).setName('windowSun').setGroup(renderGroup);
  const phases = SHIMMER_RATES.map((rate) => ({ rate, phase: uniform(0).setGroup(renderGroup) }));

  // The view ray, bent out into the air. Where it would be reflected back instead, only the wall shows.
  const view = positionWorld.sub(cameraPosition).normalize();
  const pane = positionWorld.xy.div(scale);
  const uneven = vec2(
    mx_noise_float(pane.mul(WAVINESS_PER_METRE)),
    mx_noise_float(pane.mul(WAVINESS_PER_METRE).add(31.7)),
  ).mul(WAVINESS);
  const shimmer = vec2(
    sin(pane.y.mul(37).add(pane.x.mul(13)).add(phases[0]!.phase)),
    sin(pane.x.mul(29).sub(pane.y.mul(17)).add(phases[1]!.phase)),
  ).mul(SHIMMER);
  const across = view.xy.mul(WATER_INDEX).add(uneven).add(shimmer);
  const squared = float(1).sub(dot(across, across));
  const hit = pane.add(across.mul(sqrt(max(squared, 0.05)).reciprocal().mul(WALL_DISTANCE)));

  // Lengths on the wall from here on, measured from the middle of the window.
  const at = hit.sub(vec2(0, WINDOW_HEIGHT));
  const soft = mix(float(SOFT_MURKY), float(SOFT_CLEAR), water.clarityNode);
  const edge = (distance: THREE.Node<'float'>) => smoothstep(soft.negate(), soft, distance);
  const inside = (grow: number) =>
    edge(float(HALF_WIDTH + grow).sub(abs(at.x))).mul(edge(float(HALF_HEIGHT + grow).sub(abs(at.y))));
  const opening = inside(0);
  const bars = edge(abs(at.x).sub(BAR_HALF_WIDTH)).mul(edge(abs(at.y).sub(BAR_HALF_WIDTH)));

  const height = smoothstep(-HALF_HEIGHT, HALF_HEIGHT, at.y);
  const fromSun = at.sub(sunAtWall);
  const squaredFromSun = dot(fromSun, fromSun);
  const glow = exp(squaredFromSun.mul(-90)).mul(GLOW_CORE).add(exp(squaredFromSun.mul(-9)).mul(GLOW_HAZE));
  // Old glass: upright streaks that gather and spread the light, bending with the ripple of the pane.
  const streak = mx_noise_float(at.mul(vec2(STREAKS_PER_METRE, STREAKS_PER_METRE / 5)).add(shimmer.mul(60)));
  const sky = mix(foot.rgb, top.rgb, height).add(glowColour.rgb.mul(glow)).mul(streak.mul(STREAKS).add(1));

  // A dark wall, a darker frame, and a little of the window's light spilt around it.
  const beyond = max(abs(at).sub(vec2(HALF_WIDTH, HALF_HEIGHT)), 0);
  const spill = exp(beyond.length().mul(-5)).mul(0.07);
  const wall = backingNode(d, water).mul(WALL_SHADE);
  const frame = inside(FRAME_WIDTH);
  const surround = wall.mul(frame.mul(-0.55).add(1)).add(mix(foot.rgb, top.rgb, 0.5).mul(spill));
  const window = mix(surround, sky, opening.mul(bars));

  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = mix(wall, window, smoothstep(0, 0.25, squared));

  const colour = new THREE.Color();
  /** `out` = the sky's colour at one height: by warmth from noon to low sun, and by daylight from night. */
  const skyColour = (out: THREE.Color, at01: 0 | 1, sun: SunState) => {
    colour.lerpColors(SKY.noon[at01], SKY.low[at01], sun.warmth);
    out.lerpColors(SKY.night[at01], colour, sun.daylight * sun.daylight);
  };

  return {
    material,
    update(sun, time) {
      skyColour(foot.value, 0, sun);
      skyColour(top.value, 1, sun);
      glowColour.value.lerpColors(SUN_NOON, SUN_LOW, sun.warmth).multiplyScalar(sun.strength);
      // The sun moves across the panes as it crosses the sky: left in the morning, high at noon.
      const rise = (sun.elevation - ELEVATION_LOW) / (ELEVATION_HIGH - ELEVATION_LOW);
      sunAtWall.value.set((sun.azimuth / AZIMUTH_END) * HALF_WIDTH * 0.75, (rise - 0.5) * HALF_HEIGHT * 1.1);
      for (const { rate, phase } of phases) phase.value = (time * rate) % (Math.PI * 2);
    },
    dispose() {
      material.dispose();
    },
  };
}
