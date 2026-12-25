// The window on the wall behind the tank, drawn in the back pane's own material: the view ray is bent out into
// the air at the pane and followed to the wall. So the water tint covers only the way through the water, and the
// mirrors show the window from their own side.
import { abs, cameraPosition, dot, exp, float, max, mix, mx_noise_float, positionWorld, renderGroup, sin, smoothstep, sqrt, texture, uniform, vec2, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { backingNode } from '../decor/glass';
import { bakeField } from '../renderer/bakedField';
import { sunOnWindow, sunSide, type SunState } from '../sim/dayCycle';
import { tankDims, tankScale, WATER_INDEX, type TankDims } from '../sim/tank';
import {
  BAR_HALF_WIDTH,
  BAR_X,
  CROSS_BAR_HALF_WIDTH,
  CROSS_BAR_HEIGHT,
  HALF_HEIGHT,
  HALF_WIDTH,
  WALL_DISTANCE,
  WINDOW_HEIGHT,
  WINDOW_X,
} from '../sim/windowGeometry';
import { CLEAR_VIEW_CLARITY, type WaterTint } from '../water/waterTint';
import { SUN_LOW_COLOUR, SUN_NOON_COLOUR } from './sun';
import { createTreeline, TREELINE_BOTTOM, TREELINE_HEIGHT, TREELINE_LEFT, TREELINE_WIDTH } from './treeline';

/** The wooden frame round the opening, and the masonry's depth seen round the frame. */
const FRAME_WIDTH = 0.032;
const REVEAL_WIDTH = 0.04;
/** The sill below: how far it reaches past the frame and reveal at each end, and half its height. */
const SILL_OVERHANG = 0.035;
const SILL_HALF_HEIGHT = 0.022;
/**
 * Factors on the wall's light: the frame's wood, and the reveal at the head, at the sill and at the sides, one
 * side more and the other less by up to `REVEAL_SIDE_SWING` as the sun crosses.
 */
const FRAME_SHADE = 0.3;
const REVEAL_HEAD = 0.55;
const REVEAL_FOOT = 1.9;
const REVEAL_SIDE = 1.1;
const REVEAL_SIDE_SWING = 0.4;
/** The sill catches the sky's light: factor on the wall's, and the share of the sky at the foot it adds. */
const SILL_WALL = 1.5;
const SILL_SKY = 0.1;
/**
 * Width of the soft edges, in clear and in murky water. The lens is focused on the fish, so even in clear water
 * the window, far behind them, is well out of focus.
 */
const SOFT_CLEAR = 0.032;
const SOFT_MURKY = 0.22;
/** How far the pane's unevenness bends the ray, and the slow shimmer of the water on top. Bars stay straight. */
const WAVINESS = 0.0015;
const WAVINESS_PER_METRE = 5;
const SHIMMER = 0.0022;
/** Banks of cloud that drift along: their size (per metre of wall, along and up) and speed (metres a second). */
const CLOUDS_ALONG = 2;
const CLOUDS_UP = 5;
const CLOUD_DRIFT = 0.004;
const CLOUD_SHARE = 0.45;
/** Factors on the sky: the far row of trees, which haze pales, and the near one's leaves in shade and lit. */
const FAR_TREES_SHADE = vec3(0.45, 0.56, 0.66);
const NEAR_TREES_DARK = vec3(0.09, 0.17, 0.19);
const NEAR_TREES_LIGHT = vec3(0.3, 0.45, 0.33);
/** Share of the sky at the foot that a glint between the leaves adds. */
const GLINT_SKY = 0.3;
/** How much the streaks drawn into the glass brighten and darken the view, and how many lie across a metre. */
const STREAKS = 0.04;
const STREAKS_PER_METRE = 9;
/**
 * The noise that never changes is baked: the pane's unevenness over all of the back pane, and the streaks over
 * all the places on the wall that a view ray through it can reach, in units of their noise. The back pane of
 * every tank, against its size (`tankScale`), lies within the first.
 */
/** To just above the water, which is as high as the pane: the same against the scale in every tank. */
const PANE_TOP = tankDims(130).waterHeight / tankScale(tankDims(130)) + 0.01;
export const PANE_AREA = { from: [-0.66, -0.01], size: [1.32, PANE_TOP + 0.01], texelsPerUnit: 32 * WAVINESS_PER_METRE } as const;
const STREAK_AREA = { from: [-30, -16], size: [60, 32], texelsPerUnit: 24 } as const;
/** Speeds of the two shimmer waves, in radians per second. */
const SHIMMER_RATES = [0.7, -0.53] as const;
/**
 * What the side panes show of the window: dimmer and softer, so that the copies do not compete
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
/** Brightness of the sun's disc and of the haze around it, and how fast each falls off (per square metre). */
const GLOW_CORE = 26;
const GLOW_CORE_FALLOFF = 600;
const GLOW_HAZE = 0.5;
const GLOW_HAZE_FALLOFF = 22;
/** The light that spills in the lens from the sun over the bars and frame, close by and farther out. */
const SPILL = 0.9;
const SPILL_FALLOFF = 130;
const SPILL_WIDE = 0.1;
const SPILL_WIDE_FALLOFF = 14;

export type BackWindow = {
  /** For the back pane as the main camera sees it, and as the mirrors do. */
  materials: { direct: THREE.NodeMaterial; mirrored: THREE.NodeMaterial };
  /** Shows the sky for `sun`, with the glass shimmering as at `time` seconds. */
  update(sun: SunState, time: number): void;
  dispose(): void;
};

type Float = THREE.Node<'float'>;
type Colour = THREE.Node<'vec3'>;

/** 0 to 1 across the soft edge where `distance`, in metres of wall, turns positive. */
const edge = (distance: Float, width: Float) => smoothstep(width.negate(), width, distance);

/** The window's opening at `at`, from its middle, grown by `grow` on every side. */
const inside = (at: THREE.Node<'vec2'>, grow: number, width: Float) =>
  edge(float(HALF_WIDTH + grow).sub(abs(at.x)), width).mul(edge(float(HALF_HEIGHT + grow).sub(abs(at.y)), width));

/** The window's glass between its bars, 0 to 1. */
const opening = (at: THREE.Node<'vec2'>, width: Float) => {
  const uprights = edge(abs(abs(at.x).sub(BAR_X)).sub(BAR_HALF_WIDTH), width);
  const cross = edge(abs(at.y.sub(CROSS_BAR_HEIGHT)).sub(CROSS_BAR_HALF_WIDTH), width);
  return inside(at, 0, width).mul(uprights).mul(cross);
};

/** What is outside, at `at`: sky, clouds and treetops, and how much of the sun shows there. */
function outside(
  at: THREE.Node<'vec2'>,
  colours: { foot: THREE.Node<'color'>; top: THREE.Node<'color'>; glow: THREE.Node<'color'> },
  drift: Float,
  treeline: THREE.DataTexture,
): { sky: Colour; sunShows: Float } {
  const foot = colours.foot.rgb;
  const top = colours.top.rgb;
  // The colour of the foot gives way to the sky's blue above, without a band.
  const height = smoothstep(-HALF_HEIGHT, HALF_HEIGHT * 0.6, at.y);
  const gradient = mix(foot, top, height.pow(0.8));
  // Banks of cloud, long and level, lit from below by the colour of the horizon.
  const cloudAt = at.mul(vec2(CLOUDS_ALONG, CLOUDS_UP)).add(vec2(drift, 0));
  const puffs = mx_noise_float(cloudAt).add(mx_noise_float(cloudAt.mul(2.1).add(17.3)).mul(0.25));
  const cloud = smoothstep(-0.4, 1, puffs).mul(CLOUD_SHARE);
  const clouded = mix(gradient, foot.mul(0.5).add(top.mul(0.2)).add(colours.glow.rgb.mul(0.55)), cloud);

  const trees = texture(treeline, at.sub(vec2(TREELINE_LEFT, TREELINE_BOTTOM)).div(vec2(TREELINE_WIDTH, TREELINE_HEIGHT)));
  const far = trees.r;
  const near = trees.g;
  const shadeLight = foot.mul(0.45).add(top.mul(0.55));
  const leaves = shadeLight.mul(mix(NEAR_TREES_DARK, NEAR_TREES_LIGHT, trees.b));
  const sky = mix(mix(clouded, clouded.mul(FAR_TREES_SHADE), far), leaves, near).add(foot.mul(trees.a).mul(GLINT_SKY));
  // The sun sets behind the trees.
  return { sky, sunShows: far.mul(0.5).oneMinus().mul(near.mul(0.85).oneMinus()) };
}

/** The wall round the window at `at`: the depth of the masonry, the sill and the wooden frame. */
function surround(
  at: THREE.Node<'vec2'>,
  wall: Colour,
  colours: { foot: THREE.Node<'color'>; top: THREE.Node<'color'> },
  side: Float,
  soft: Float,
): Colour {
  // The depth of the wall round the frame: the sill's side is lit by the sky, the head is in shade, and of the
  // two sides the one that faces the sun is the lighter.
  const reveal = FRAME_WIDTH + REVEAL_WIDTH;
  const sideShade = float(REVEAL_SIDE).sub(at.x.div(HALF_WIDTH).clamp(-1, 1).mul(side).mul(REVEAL_SIDE_SWING));
  const head = edge(at.y.sub(HALF_HEIGHT + FRAME_WIDTH * 0.5), soft);
  const foot = edge(float(-HALF_HEIGHT - FRAME_WIDTH * 0.5).sub(at.y), soft);
  const revealShade = mix(mix(sideShade, float(REVEAL_HEAD), head), float(REVEAL_FOOT), foot);
  const walled = mix(wall, wall.mul(revealShade), inside(at, reveal, soft));
  // The sill: a ledge wider than the reveal, lit along its top, with its shadow on the wall below.
  const sillY = -HALF_HEIGHT - reveal - SILL_HALF_HEIGHT * 0.5;
  const ledge = (y: number, width: Float) =>
    edge(float(HALF_WIDTH + reveal + SILL_OVERHANG).sub(abs(at.x)), width).mul(
      edge(float(SILL_HALF_HEIGHT).sub(abs(at.y.sub(y))), width),
    );
  const shadowed = walled.mul(ledge(sillY - SILL_HALF_HEIGHT * 2, soft.mul(2)).mul(-0.45).add(1));
  const sillLight = wall.mul(SILL_WALL).add(colours.foot.rgb.mul(SILL_SKY));
  const lit = edge(at.y.sub(sillY), float(SILL_HALF_HEIGHT));
  const silled = mix(shadowed, mix(sillLight.mul(0.4), sillLight, lit), ledge(sillY, soft));
  // Wood against the light, catching a little of it.
  const wood = wall.mul(FRAME_SHADE).add(colours.foot.rgb.add(colours.top.rgb).mul(0.012));
  return mix(silled, wood, inside(at, FRAME_WIDTH, soft));
}

export function createBackWindow(renderer: THREE.WebGPURenderer, d: TankDims, water: WaterTint): BackWindow {
  const scale = tankScale(d);
  // In the render group: the pane itself never changes, so per-object uniforms would not be uploaded again.
  const foot = uniform(new THREE.Color()).setName('windowSkyFoot').setGroup(renderGroup);
  const top = uniform(new THREE.Color()).setName('windowSkyTop').setGroup(renderGroup);
  const glowColour = uniform(new THREE.Color()).setName('windowSunColour').setGroup(renderGroup);
  const sunAtWall = uniform(new THREE.Vector2()).setName('windowSun').setGroup(renderGroup);
  const side = uniform(0).setName('windowSunSide').setGroup(renderGroup);
  const drift = uniform(0).setName('windowCloudDrift').setGroup(renderGroup);
  const phases = SHIMMER_RATES.map((rate) => ({ rate, phase: uniform(0).setGroup(renderGroup) }));
  const treeline = createTreeline();

  // The view ray, bent out into the air. Where it would be reflected back instead, only the wall shows.
  const view = positionWorld.sub(cameraPosition).normalize();
  const pane = positionWorld.xy.div(scale);
  const unevenness = bakeField(renderer, PANE_AREA, THREE.RGFormat, (point) =>
    vec4(mx_noise_float(point.mul(WAVINESS_PER_METRE)), mx_noise_float(point.mul(WAVINESS_PER_METRE).add(31.7)), 0, 1),
  );
  const streakNoise = bakeField(renderer, STREAK_AREA, THREE.RedFormat, (point) => vec4(mx_noise_float(point), 0, 0, 1));
  const uneven = unevenness.at(pane).rg.mul(WAVINESS);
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
  const halo = (falloff: number) => exp(squaredFromSun.mul(-falloff));
  const clearness = smoothstep(0, CLEAR_VIEW_CLARITY, water.clarityNode);
  const soft = mix(float(SOFT_MURKY), float(SOFT_CLEAR), clearness);
  const { sky: openSky, sunShows } = outside(at, { foot, top, glow: glowColour }, drift, treeline);
  // Murky water spreads the sun's disc into the haze around it.
  const glow = halo(GLOW_CORE_FALLOFF)
    .mul(clearness.pow(3).mul(GLOW_CORE))
    .add(halo(GLOW_HAZE_FALLOFF).mul(GLOW_HAZE));
  // Old glass: faint upright streaks that gather and spread the light.
  const streak = streakNoise.at(at.mul(vec2(STREAKS_PER_METRE, STREAKS_PER_METRE / 5)).add(shimmer.mul(60))).r;
  const glass = streak.mul(STREAKS).add(1);
  const sky = openSky.add(glowColour.rgb.mul(glow).mul(sunShows)).mul(glass);
  // In the lens the sun's light spills over whatever stands before it.
  const spill = glowColour.rgb
    .mul(halo(SPILL_FALLOFF).mul(SPILL).add(halo(SPILL_WIDE_FALLOFF).mul(SPILL_WIDE)))
    .mul(clearness)
    .mul(inside(at, FRAME_WIDTH, soft.mul(2)));
  const wall = backingNode(d, water);

  const seen = (colour: Colour) => {
    const material = new THREE.MeshBasicNodeMaterial();
    material.colorNode = mix(wall, colour, smoothstep(0, 0.25, squared));
    // A view through the glass, not a surface: ambient occlusion must not darken it.
    material.lights = false;
    return material;
  };
  // A copy shows only the sky's light, laid on the wall: with a dark frame it would stand out as a shape.
  const bend = mx_noise_float(at.mul(9)).mul(4).add(phases[0]!.phase);
  const glints = smoothstep(-1, 1.7, sin(at.y.mul(MIRRORED_GLINTS_PER_METRE * Math.PI * 2).add(bend)));
  // Without the sun's disc, whose copies would stand out as lights of their own.
  const copy = wall.add(openSky.mul(opening(at, soft.mul(MIRRORED_SOFTNESS))).mul(glints).mul(MIRRORED_SKY));
  const direct = mix(surround(at, wall, { foot, top }, side, soft), sky, opening(at, soft)).add(spill);
  const materials = { direct: seen(direct), mirrored: seen(copy) };

  const colour = new THREE.Color();
  const onWindow = { x: 0, y: 0 };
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
      const seenAt = sunOnWindow(sun, onWindow);
      sunAtWall.value.set(seenAt.x * HALF_WIDTH, seenAt.y * HALF_HEIGHT);
      side.value = sunSide(sun);
      drift.value = time * CLOUD_DRIFT * CLOUDS_ALONG;
      for (const { rate, phase } of phases) phase.value = (time * rate) % (Math.PI * 2);
    },
    dispose() {
      materials.direct.dispose();
      materials.mirrored.dispose();
      treeline.dispose();
      unevenness.dispose();
      streakNoise.dispose();
    },
  };
}
