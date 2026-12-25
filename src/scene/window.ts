// The window on the wall behind the tank, drawn in the back pane's own material: the view ray is bent out into
// the air at the pane and followed to the wall. So the water tint covers only the way through the water, and the
// mirrors show the window from their own side.
import { abs, cameraPosition, dot, exp, float, max, mix, mx_noise_float, positionWorld, renderGroup, sin, smoothstep, sqrt, uniform, vec2, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { backingNode } from '../decor/glass';
import { sunOnWindow, type SunState } from '../sim/dayCycle';
import { cameraFrame, tankScale, WATER_INDEX, type TankDims } from '../sim/tank';
import { CLEAR_VIEW_CLARITY, type WaterTint } from '../water/waterTint';
import { SUN_LOW_COLOUR, SUN_NOON_COLOUR } from './sun';

/** From the back pane to the wall. Lengths on the wall are for the 130 cm tank; other tanks scale them. */
const WALL_DISTANCE = 1;
/**
 * The window: its middle, sideways from the tank's and above the floor, and half the size of its opening. Twice
 * as wide as tall, in the upper half of the view behind the tank, wide enough for the sun to sweep across.
 */
const WINDOW_X = -0.06;
const WINDOW_HEIGHT = 0.63;
const HALF_WIDTH = 0.62;
const HALF_HEIGHT = 0.3;
/** Three tall panes between two upright bars, with a thinner cross-bar low down, at this height from the middle. */
const BAR_HALF_WIDTH = 0.016;
const BAR_X = HALF_WIDTH / 3;
const CROSS_BAR_HALF_WIDTH = 0.011;
const CROSS_BAR_HEIGHT = -0.12;
/** The wooden frame round the opening, and the masonry's depth seen round the frame. */
const FRAME_WIDTH = 0.032;
const REVEAL_WIDTH = 0.04;
/** The sill below: how far it reaches past the frame and reveal at each end, and half its height. */
const SILL_OVERHANG = 0.035;
const SILL_HALF_HEIGHT = 0.022;
/** Factors on the wall's light: the frame's wood, and the reveal at the head, at the sill and at each side. */
const FRAME_SHADE = 0.3;
const REVEAL_HEAD = 0.55;
const REVEAL_FOOT = 1.9;
const REVEAL_SIDE_LIT = 1.45;
const REVEAL_SIDE_SHADED = 0.75;
/** The sill catches the sky's light: factor on the wall's, and the share of the sky at the foot it adds. */
const SILL_WALL = 1.5;
const SILL_SKY = 0.1;
/** Width of the soft edges, in clear and in murky water. */
const SOFT_CLEAR = 0.014;
const SOFT_MURKY = 0.22;
/** How far the pane's unevenness bends the ray, in a broad and a fine ripple, and the slow shimmer on top. */
const WAVINESS = 0.01;
const WAVINESS_PER_METRE = 5;
const FINE_WAVINESS = 0.0015;
const FINE_WAVINESS_PER_METRE = 34;
const SHIMMER = 0.002;
/**
 * Faint shapes far out of focus outside: banks of cloud that drift along (metres of wall per second), and at the
 * foot of the view two rows of treetops, the nearer one darker.
 */
const CLOUD_DRIFT = 0.004;
const CLOUD_SHARE = 0.5;
const FAR_TREES_SHADE = vec3(0.45, 0.56, 0.66);
const NEAR_TREES_SHADE = vec3(0.13, 0.24, 0.24);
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
const GLOW_HAZE = 0.5;
const GLOW_HAZE_FALLOFF = 25;

export type BackWindow = {
  /** For the back pane as the main camera sees it, and as the mirrors do. */
  materials: { direct: THREE.NodeMaterial; mirrored: THREE.NodeMaterial };
  /** Shows the sky for `sun`, with the glass shimmering as at `time` seconds. */
  update(sun: SunState, time: number): void;
  dispose(): void;
};

/** Where the window's left and right edges are seen on the back pane, metres from the middle of the tank. */
export function windowOnPane(d: TankDims): [number, number] {
  const scale = tankScale(d);
  // How much smaller a thing on the wall looks at the pane, the view ray being bent on its way out.
  const shrink = 1 + (WATER_INDEX * WALL_DISTANCE * scale) / (cameraFrame(d).z + d.depth / 2);
  return [((WINDOW_X - HALF_WIDTH) * scale) / shrink, ((WINDOW_X + HALF_WIDTH) * scale) / shrink];
}

export function createBackWindow(d: TankDims, water: WaterTint): BackWindow {
  const scale = tankScale(d);
  // In the render group: the pane itself never changes, so per-object uniforms would not be uploaded again.
  const foot = uniform(new THREE.Color()).setName('windowSkyFoot').setGroup(renderGroup);
  const top = uniform(new THREE.Color()).setName('windowSkyTop').setGroup(renderGroup);
  const glowColour = uniform(new THREE.Color()).setName('windowSunColour').setGroup(renderGroup);
  const sunAtWall = uniform(new THREE.Vector2()).setName('windowSun').setGroup(renderGroup);
  const drift = uniform(0).setName('windowCloudDrift').setGroup(renderGroup);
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
  // The colour of the foot gives way to the sky's blue above, without a band.
  const height = smoothstep(-HALF_HEIGHT, HALF_HEIGHT * 0.6, at.y);
  const glass = streak.mul(STREAKS).add(1);
  // Banks of cloud, long and level, lit from below by the colour of the horizon.
  const cloudAt = at.mul(vec2(2.3, 7)).add(vec2(drift, 0));
  const puffs = mx_noise_float(cloudAt).add(mx_noise_float(cloudAt.mul(2.6).add(17.3)).mul(0.45));
  const cloud = smoothstep(-0.05, 0.8, puffs).mul(CLOUD_SHARE);
  const gradient = mix(foot.rgb, top.rgb, height.pow(0.8));
  const clouded = mix(gradient, foot.rgb.mul(0.5).add(top.rgb.mul(0.2)).add(glowColour.rgb.mul(0.55)), cloud);
  /** A row of treetops whose crowns reach about `base` above the foot of the opening. */
  const trees = (base: number, seed: number) => {
    // Broad crowns, their outline broken up in both directions so that it billows and is no line of peaks.
    const swell = mx_noise_float(vec2(at.x.mul(3.5), seed)).mul(0.07);
    const leaves = mx_noise_float(at.mul(14).add(seed)).mul(0.055).add(mx_noise_float(at.mul(31).add(seed)).mul(0.022));
    return smoothstep(-0.018, 0.022, swell.add(leaves).add(base - HALF_HEIGHT).sub(at.y));
  };
  const farTrees = trees(0.14, 3.1);
  const nearTrees = trees(0.065, 11.7);
  const openSky = mix(mix(clouded, clouded.mul(FAR_TREES_SHADE), farTrees), foot.rgb.mul(0.45).add(top.rgb.mul(0.55)).mul(NEAR_TREES_SHADE), nearTrees).mul(glass);
  // The sun sets behind the trees.
  const sunShows = farTrees.mul(0.5).oneMinus().mul(nearTrees.mul(0.85).oneMinus());
  const sky = openSky.add(glowColour.rgb.mul(glow).mul(sunShows).mul(glass));
  const wall = backingNode(d, water);

  const soft = mix(float(SOFT_MURKY), float(SOFT_CLEAR), clearness);
  /** 0 to 1 across the soft edge where `distance`, in metres of wall, turns positive. */
  const edge = (distance: THREE.Node<'float'>, width: THREE.Node<'float'> = soft) =>
    smoothstep(width.negate(), width, distance);
  /** The opening grown by `grow` on every side. */
  const inside = (grow: number, width = soft) =>
    edge(float(HALF_WIDTH + grow).sub(abs(at.x)), width).mul(edge(float(HALF_HEIGHT + grow).sub(abs(at.y)), width));
  /** The window's glass between its bars, 0 to 1, with edges `softness` times as soft. */
  const openingAt = (softness: number) => {
    const width = soft.mul(softness);
    const uprights = edge(abs(abs(at.x).sub(BAR_X)).sub(BAR_HALF_WIDTH), width);
    const cross = edge(abs(at.y.sub(CROSS_BAR_HEIGHT)).sub(CROSS_BAR_HALF_WIDTH), width);
    return inside(0, width).mul(uprights).mul(cross);
  };
  const seen = (colour: THREE.Node<'vec3'>) => {
    const material = new THREE.MeshBasicNodeMaterial();
    material.colorNode = mix(wall, colour, smoothstep(0, 0.25, squared));
    // A view through the glass, not a surface: ambient occlusion must not darken it.
    material.lights = false;
    return material;
  };

  // The depth of the wall round the frame: the sill's side is lit by the sky, the head is in shade, and of the
  // two sides the one that faces the sun is the lighter.
  const reveal = FRAME_WIDTH + REVEAL_WIDTH;
  const side = mix(
    float(REVEAL_SIDE_SHADED),
    float(REVEAL_SIDE_LIT),
    edge(at.x.mul(sunAtWall.x.sign().negate()), float(HALF_WIDTH)),
  );
  const upright = edge(at.y.sub(HALF_HEIGHT + FRAME_WIDTH * 0.5));
  const lower = edge(float(-HALF_HEIGHT - FRAME_WIDTH * 0.5).sub(at.y));
  const revealShade = mix(mix(side, float(REVEAL_HEAD), upright), float(REVEAL_FOOT), lower);
  const walled = mix(wall, wall.mul(revealShade), inside(reveal));
  // The sill: a ledge wider than the reveal, lit along its top, with its shadow on the wall below.
  const sillY = -HALF_HEIGHT - reveal - SILL_HALF_HEIGHT * 0.5;
  const ledge = (y: number, halfHeight: number, width = soft) =>
    edge(float(HALF_WIDTH + reveal + SILL_OVERHANG).sub(abs(at.x)), width).mul(
      edge(float(halfHeight).sub(abs(at.y.sub(y))), width),
    );
  const shadowed = walled.mul(ledge(sillY - SILL_HALF_HEIGHT * 2, SILL_HALF_HEIGHT, soft.mul(3)).mul(-0.45).add(1));
  const sillLight = wall.mul(SILL_WALL).add(foot.rgb.mul(SILL_SKY));
  const lit = edge(at.y.sub(sillY), float(SILL_HALF_HEIGHT));
  const silled = mix(shadowed, mix(sillLight.mul(0.4), sillLight, lit), ledge(sillY, SILL_HALF_HEIGHT));
  // Wood against the light, catching a little of it on the edges of the bars.
  const wood = wall.mul(FRAME_SHADE).add(foot.rgb.add(top.rgb).mul(0.012));
  const surround = mix(silled, wood, inside(FRAME_WIDTH));
  // A copy shows only the sky's light, laid on the wall: with a dark frame it would stand out as a shape.
  const bend = mx_noise_float(at.mul(9)).mul(4).add(phases[0]!.phase);
  const glints = smoothstep(-1, 1.7, sin(at.y.mul(MIRRORED_GLINTS_PER_METRE * Math.PI * 2).add(bend)));
  // Without the sun's point, whose copies would stand out as lights of their own.
  const copy = wall.add(openSky.mul(openingAt(MIRRORED_SOFTNESS)).mul(glints).mul(MIRRORED_SKY));
  const materials = { direct: seen(mix(surround, sky, openingAt(1))), mirrored: seen(copy) };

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
      drift.value = time * CLOUD_DRIFT * 2.3;
      for (const { rate, phase } of phases) phase.value = (time * rate) % (Math.PI * 2);
    },
    dispose() {
      materials.direct.dispose();
      materials.mirrored.dispose();
    },
  };
}
