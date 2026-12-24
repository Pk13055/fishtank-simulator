// The window on the wall behind the tank, drawn in the back pane's own material: the view ray is bent out into
// the air at the pane and followed to the wall. So the water tint covers only the way through the water, and the
// mirrors show the window from their own side.
import { abs, cameraPosition, dot, exp, float, max, mix, mx_noise_float, positionWorld, renderGroup, sin, smoothstep, sqrt, uniform, vec2 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { backingNode } from '../decor/glass';
import { AZIMUTH_START, ELEVATION_HIGH, ELEVATION_LOW, type SunState } from '../sim/dayCycle';
import { tankScale, WATER_INDEX, type TankDims } from '../sim/tank';
import { CLEAR_VIEW_CLARITY, type WaterTint } from '../water/waterTint';
import { SUN_LOW_COLOUR, SUN_NOON_COLOUR } from './sun';

/** From the back pane to the wall. Lengths on the wall are for the 130 cm tank; other tanks scale them. */
const WALL_DISTANCE = 1;
/** The window: its middle, sideways from the tank's and above the floor, and half its size. */
const WINDOW_X = -0.3;
const WINDOW_HEIGHT = 0.6;
const HALF_WIDTH = 0.28;
const HALF_HEIGHT = 0.3;
const BAR_HALF_WIDTH = 0.02;
const FRAME_WIDTH = 0.05;
/** How much of the wall's light the frame takes away. */
const FRAME_DARKENING = 0.75;
/** Width of the soft edges, in clear and in murky water. */
const SOFT_CLEAR = 0.012;
const SOFT_MURKY = 0.22;
/** How far the pane's unevenness bends the ray, in a broad and a fine ripple, and the slow shimmer on top. */
const WAVINESS = 0.01;
const WAVINESS_PER_METRE = 5;
const FINE_WAVINESS = 0.0015;
const FINE_WAVINESS_PER_METRE = 34;
const SHIMMER = 0.002;
/** How much the streaks drawn into the glass brighten and darken the view, and how many lie across a metre. */
const STREAKS = 0.08;
const STREAKS_PER_METRE = 13;
/** Speeds of the two shimmer waves, in radians per second. */
const SHIMMER_RATES = [0.7, -0.53] as const;
/**
 * What the side panes and the surface show of the window: dimmer and softer, so that the copies do not compete
 * with the window itself.
 */
const MIRRORED_SKY = 0.035;
const MIRRORED_SOFTNESS = 3;
/** The copies are broken into level glints this many times per metre of wall, as moving water breaks them. */
const MIRRORED_GLINTS_PER_METRE = 17;
/** Linear colours of the sky at the foot and at mid-height of the window and above: midday, sunset and evening. */
const SKY = {
  noon: [new THREE.Color(1.7, 1.9, 1.95), new THREE.Color(0.08, 0.42, 1.55)],
  low: [new THREE.Color(4.5, 0.65, 0), new THREE.Color(0.55, 0.22, 0.42)],
  night: [new THREE.Color(0.09, 0.16, 0.3), new THREE.Color(0.02, 0.05, 0.14)],
} as const;
/** Brightness of the sun's point and of the haze around it, and how fast each falls off (per square metre). */
const GLOW_CORE = 40;
const GLOW_CORE_FALLOFF = 1100;
const GLOW_HAZE = 0.6;
const GLOW_HAZE_FALLOFF = 25;

export type BackWindow = {
  /** For the back pane as the main camera sees it, and as the mirrors do. */
  materials: { direct: THREE.NodeMaterial; mirrored: THREE.NodeMaterial };
  /** Shows the sky for `sun`, with the glass shimmering as at `time` seconds. */
  update(sun: SunState, time: number): void;
  dispose(): void;
};

export function createBackWindow(d: TankDims, water: WaterTint): BackWindow {
  const scale = tankScale(d);
  // In the render group: the pane itself never changes, so per-object uniforms would not be uploaded again.
  const foot = uniform(new THREE.Color()).setName('windowSkyFoot').setGroup(renderGroup);
  const top = uniform(new THREE.Color()).setName('windowSkyTop').setGroup(renderGroup);
  const glowColour = uniform(new THREE.Color()).setName('windowSunColour').setGroup(renderGroup);
  const sunAtWall = uniform(new THREE.Vector2()).setName('windowSun').setGroup(renderGroup);
  const phases = SHIMMER_RATES.map((rate) => ({ rate, phase: uniform(0).setGroup(renderGroup) }));

  // The view ray, bent out into the air. Where it would be reflected back instead, only the wall shows.
  const view = positionWorld.sub(cameraPosition).normalize();
  const pane = positionWorld.xy.div(scale);
  const ripple = (perMetre: number) =>
    vec2(mx_noise_float(pane.mul(perMetre)), mx_noise_float(pane.mul(perMetre).add(31.7)));
  const uneven = ripple(WAVINESS_PER_METRE).mul(WAVINESS).add(ripple(FINE_WAVINESS_PER_METRE).mul(FINE_WAVINESS));
  const shimmer = vec2(
    sin(pane.y.mul(37).add(pane.x.mul(13)).add(phases[0]!.phase)),
    sin(pane.x.mul(29).sub(pane.y.mul(17)).add(phases[1]!.phase)),
  ).mul(SHIMMER);
  const across = view.xy.mul(WATER_INDEX).add(uneven).add(shimmer);
  const squared = float(1).sub(dot(across, across));
  const hit = pane.add(across.mul(sqrt(max(squared, 0.05)).reciprocal().mul(WALL_DISTANCE)));

  // Lengths on the wall from here on, measured from the middle of the window.
  const at = hit.sub(vec2(WINDOW_X, WINDOW_HEIGHT));
  const fromSun = at.sub(sunAtWall);
  const squaredFromSun = dot(fromSun, fromSun);
  const clearness = smoothstep(0, CLEAR_VIEW_CLARITY, water.clarityNode);
  // Murky water spreads the sun's point into the haze around it.
  const glow = exp(squaredFromSun.mul(-GLOW_CORE_FALLOFF))
    .mul(clearness.pow(3).mul(GLOW_CORE))
    .add(exp(squaredFromSun.mul(-GLOW_HAZE_FALLOFF)).mul(GLOW_HAZE));
  // Old glass: upright streaks that gather and spread the light, bending with the ripple of the pane.
  const streak = mx_noise_float(at.mul(vec2(STREAKS_PER_METRE, STREAKS_PER_METRE / 5)).add(shimmer.mul(60)));
  // The colour of the foot gives way to the sky's blue by mid-height.
  const height = smoothstep(-HALF_HEIGHT, 0, at.y);
  const glass = streak.mul(STREAKS).add(1);
  const openSky = mix(foot.rgb, top.rgb, height).mul(glass);
  const sky = openSky.add(glowColour.rgb.mul(glow).mul(glass));
  const wall = backingNode(d, water);

  /** The window's opening between its bars, 0 to 1, with edges `softness` times as soft; `inside` also gives the frame. */
  const openingAt = (softness: number) => {
    const soft = mix(float(SOFT_MURKY), float(SOFT_CLEAR), clearness).mul(softness);
    const edge = (distance: THREE.Node<'float'>) => smoothstep(soft.negate(), soft, distance);
    const inside = (grow: number) =>
      edge(float(HALF_WIDTH + grow).sub(abs(at.x))).mul(edge(float(HALF_HEIGHT + grow).sub(abs(at.y))));
    const bars = edge(abs(at.x).sub(BAR_HALF_WIDTH)).mul(edge(abs(at.y).sub(BAR_HALF_WIDTH)));
    return { inside, opening: inside(0).mul(bars) };
  };
  const seen = (colour: THREE.Node<'vec3'>) => {
    const material = new THREE.MeshBasicNodeMaterial();
    material.colorNode = mix(wall, colour, smoothstep(0, 0.25, squared));
    // A view through the glass, not a surface: ambient occlusion must not darken it.
    material.lights = false;
    return material;
  };
  const direct = openingAt(1);
  const surround = wall.mul(direct.inside(FRAME_WIDTH).mul(-FRAME_DARKENING).add(1));
  // A copy shows only the sky's light, laid on the wall: with a dark frame it would stand out as a shape.
  const bend = mx_noise_float(at.mul(9)).mul(4).add(phases[0]!.phase);
  const glints = smoothstep(-1, 1.7, sin(at.y.mul(MIRRORED_GLINTS_PER_METRE * Math.PI * 2).add(bend)));
  // Without the sun's point, whose copies would stand out as lights of their own.
  const copy = wall.add(openSky.mul(openingAt(MIRRORED_SOFTNESS).opening).mul(glints).mul(MIRRORED_SKY));
  const materials = { direct: seen(mix(surround, sky, direct.opening)), mirrored: seen(copy) };

  const colour = new THREE.Color();
  /** `out` = the sky's colour at one height: by `warmth` from noon to low sun, and by daylight from night. */
  const skyColour = (out: THREE.Color, at01: 0 | 1, sun: SunState, warmth: number) => {
    colour.lerpColors(SKY.noon[at01], SKY.low[at01], warmth);
    out.lerpColors(SKY.night[at01], colour, sun.daylight * sun.daylight);
  };

  return {
    materials,
    update(sun, time) {
      // The foot turns orange sooner than the sky above: the water takes much of its red again.
      skyColour(foot.value, 0, sun, Math.min(1, sun.warmth * 2.2));
      skyColour(top.value, 1, sun, sun.warmth);
      glowColour.value.lerpColors(SUN_NOON_COLOUR, SUN_LOW_COLOUR, sun.warmth).multiplyScalar(sun.strength);
      // The sun moves across the panes as it crosses the sky: left in the morning, high at noon.
      const rise = (sun.elevation - ELEVATION_LOW) / (ELEVATION_HIGH - ELEVATION_LOW);
      sunAtWall.value.set((sun.azimuth / -AZIMUTH_START) * HALF_WIDTH * 0.75, (rise - 0.5) * HALF_HEIGHT * 1.1);
      for (const { rate, phase } of phases) phase.value = (time * rate) % (Math.PI * 2);
    },
    dispose() {
      materials.direct.dispose();
      materials.mirrored.dispose();
    },
  };
}
