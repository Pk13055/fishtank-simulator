// The sunlight that comes in through the window and the back pane: a distant spot light whose map is the
// window with its bars, so that it lights the tank only where the window lets it.
import * as THREE from 'three/webgpu';
import type { Quality } from '../renderer/quality';
import { ELEVATION_HIGH, ELEVATION_LOW, raysInWater, sunOnWindow, type SunState } from '../sim/dayCycle';
import { tankScale, type TankDims } from '../sim/tank';
import { LAYER_DIRECT } from '../water/mirrors';
import { LAYER_SHAFTS } from '../water/shafts';
import { CLEAR_VIEW_CLARITY } from '../water/waterTint';

/** The sun's light at midday and when low; the window's glow has the same colours. */
export const SUN_NOON_COLOUR = new THREE.Color(1, 0.93, 0.8);
export const SUN_LOW_COLOUR = new THREE.Color(1, 0.45, 0.12);

/** Far enough that the rays are near parallel across the tank. */
const DISTANCE = 5;
/**
 * The window as the light carries it, seen along the rays: half width and height of the opening, where its two
 * upright bars and its low cross-bar stand, their half widths and the width of the soft edges, in clear and in
 * murky water. Metres, for the 130 cm tank; other tanks scale these and the aim below.
 */
const OPENING_HALF_WIDTH = 0.33;
const OPENING_HALF_HEIGHT = 0.15;
const BAR_X = OPENING_HALF_WIDTH / 3;
const BAR_HALF_WIDTH = 0.04;
const CROSS_BAR_HEIGHT = -0.05;
const CROSS_BAR_HALF_WIDTH = 0.015;
const EDGE_SOFTNESS_CLEAR = 0.015;
const EDGE_SOFTNESS_MURKY = 0.08;
/** Half the side of the square the map covers; the light's cone just fits inside it and holds the opening. */
const MAP_HALF = 0.44;
/** How much light the streaks of the pane take out of the patch in clear water, 0 to 1; the shafts split further. */
const STREAK_DEPTH = 0.5;
/**
 * Where the middle of the window's light is aimed. It comes through the back pane at `ENTRY_X` sideways from the
 * tank's middle, the window's place on the pane, moved toward the side the sun is seen on by `ENTRY_SPREAD` at
 * the most, so that the rays start at the sun; from there it goes sideways with the rays until it is `AIM_Z` in
 * front of the middle. `AIM_Y` is its height above the floor there.
 */
const ENTRY_X = -0.035;
const ENTRY_SPREAD = 0.2;
const AIM_Y = 0.025;
const AIM_Z = 0.18;
/** Texels per side of the window map. */
const MAP_SIZE = 256;
const INTENSITY = 46;
/** Added share of the intensity when the sun is low, whose rays only graze the gravel. */
const LOW_SUN_BOOST = 0.4;
/**
 * Weights of the sun's light in the shafts in clear water, at midday and when low. Against the blue water a beam
 * stays luminous only if it adds more blue than red by day. A low sun's light is orange already, so its weights
 * raise green and blue again: its beams are pale gold, where orange on blue would read brown.
 */
const SHAFT_GAIN_NOON = new THREE.Vector3(3.4, 4.3, 4.8);
const SHAFT_GAIN_LOW = new THREE.Vector3(13, 10, 9);
/**
 * Factor on the shafts of the highest sun, which fall steep and soft. The nearer the rays run to the line of
 * sight, the longer the eye looks along them and the more they veil the view, so the factor eases in with them.
 */
const SHAFT_NOON_EASE = 0.55;
/** Shares of the sun's light on surfaces and in the shafts that are left in the murkiest water. */
const MURKY_LIGHT = 0.5;
const MURKY_SHAFTS = 0.3;

export type Sun = {
  light: THREE.SpotLight;
  /** Weight of the light in the shafts: hand it to `createShafts`. `update` changes it in place. */
  shaftGain: THREE.Vector3;
  /** The direction the light travels, a unit vector, for `createShafts`. `update` changes it in place. */
  rays: THREE.Vector3;
  /** Aims and colours the light. Call once per frame; the light's `target` must be in the scene. */
  update(sun: SunState): void;
  /** Softens and weakens the beams and the patch for a water clarity of 0 to 1. */
  setClarity(clarity: number): void;
  dispose(): void;
};

/**
 * Draws the window with its three panes over a low row of three into `map`: black around, with `softness` metres
 * of soft edge.
 * The glass is streaked by `streakDepth` (0 to 1), which splits the light into separate rays.
 */
function drawWindowMap(map: THREE.DataTexture, softness: number, streakDepth: number): void {
  const data = map.image.data as Uint8Array;
  const edge = (distance: number) => THREE.MathUtils.smoothstep(distance, -softness, softness);
  for (let row = 0; row < MAP_SIZE; row++) {
    for (let column = 0; column < MAP_SIZE; column++) {
      const x = (((column + 0.5) / MAP_SIZE) * 2 - 1) * MAP_HALF;
      const y = (((row + 0.5) / MAP_SIZE) * 2 - 1) * MAP_HALF;
      // The edges wander a little, as seen through wavy glass.
      const u = x + 0.006 * Math.sin(y * 29 + 1.3) + 0.003 * Math.sin(y * 67);
      const v = y + 0.005 * Math.sin(x * 31 + 0.4);
      const opening = edge(OPENING_HALF_WIDTH - Math.abs(u)) * edge(OPENING_HALF_HEIGHT - Math.abs(v));
      const bars =
        edge(Math.abs(Math.abs(u) - BAR_X) - BAR_HALF_WIDTH) *
        edge(Math.abs(v - CROSS_BAR_HEIGHT) - CROSS_BAR_HALF_WIDTH);
      const wave = 0.5 + 0.5 * Math.sin(u * 52 + 1.6 * Math.sin(u * 19 + v * 3));
      const streak = 1 - streakDepth * (1 - THREE.MathUtils.smoothstep(wave, 0.45, 0.78));
      const level = Math.round(255 * opening * bars * streak);
      data.set([level, level, level, 255], (row * MAP_SIZE + column) * 4);
    }
  }
  map.needsUpdate = true;
}

export function createSun(d: TankDims, quality: Quality): Sun {
  const scale = tankScale(d);
  // No falloff with distance: the sun is as bright at the front of the tank as at the back.
  const light = new THREE.SpotLight(SUN_NOON_COLOUR, 0, 0, Math.atan((MAP_HALF * scale) / DISTANCE), 0.02, 0);
  const map = new THREE.DataTexture(new Uint8Array(MAP_SIZE * MAP_SIZE * 4), MAP_SIZE, MAP_SIZE);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearFilter;
  light.map = map;
  light.castShadow = true;
  light.shadow.mapSize.setScalar(quality.sunShadowMap);
  // No point of the tank is farther from the aim than this, wherever the day puts it, so the shadow camera and
  // the map reach all of it.
  const reach = Math.hypot(d.width * 0.75, d.height, d.depth);
  light.shadow.camera.near = DISTANCE - reach;
  light.shadow.camera.far = DISTANCE + reach;
  light.shadow.normalBias = 0.003;
  // As the lamp's shadow: rendered once per frame, and only when `update` asks.
  light.shadow.autoUpdate = false;
  light.shadow.camera.layers.enable(LAYER_DIRECT);
  light.layers.enable(LAYER_SHAFTS);

  const rays = new THREE.Vector3();
  const onWindow = { x: 0, y: 0 };
  const shaftGain = new THREE.Vector3();
  /** Share of the light the water lets through to surfaces, by its clarity. */
  let clarityShare = 1;
  /** Share of the sun's weight in the shafts that the water's clarity leaves. */
  let shaftShare = 1;
  /** The clarity the map is drawn for: redrawing it takes a few milliseconds. */
  let drawnClarity: number | undefined;

  return {
    light,
    shaftGain,
    rays,
    update(sun) {
      raysInWater(sun, rays);
      const entry = ENTRY_X + sunOnWindow(sun, onWindow).x * ENTRY_SPREAD;
      light.target.position.set(entry, AIM_Y, AIM_Z).multiplyScalar(scale);
      // The back pane is half the depth behind the middle.
      light.target.position.x += (rays.x / rays.z) * (light.target.position.z + d.depth / 2);
      light.position.copy(light.target.position).addScaledVector(rays, -DISTANCE);
      light.color.lerpColors(SUN_NOON_COLOUR, SUN_LOW_COLOUR, sun.warmth);
      light.intensity = INTENSITY * clarityShare * sun.strength * (1 + LOW_SUN_BOOST * sun.warmth);
      light.shadow.needsUpdate = sun.strength > 0;
      const steep = THREE.MathUtils.smoothstep(sun.elevation, ELEVATION_LOW, ELEVATION_HIGH);
      const ease = THREE.MathUtils.lerp(1, SHAFT_NOON_EASE, steep);
      shaftGain.lerpVectors(SHAFT_GAIN_NOON, SHAFT_GAIN_LOW, Math.min(1, sun.warmth * 1.3)).multiplyScalar(shaftShare * ease);
    },
    setClarity(clarity) {
      const clearness = THREE.MathUtils.smoothstep(clarity, 0, CLEAR_VIEW_CLARITY);
      clarityShare = THREE.MathUtils.lerp(MURKY_LIGHT, 1, clarity);
      shaftShare = THREE.MathUtils.lerp(MURKY_SHAFTS, 1, clarity);
      if (clarity === drawnClarity) return;
      drawnClarity = clarity;
      const softness = THREE.MathUtils.lerp(EDGE_SOFTNESS_MURKY, EDGE_SOFTNESS_CLEAR, clearness);
      drawWindowMap(map, softness, STREAK_DEPTH * clearness);
    },
    dispose() {
      map.dispose();
      light.dispose(); // also frees the shadow map
    },
  };
}
