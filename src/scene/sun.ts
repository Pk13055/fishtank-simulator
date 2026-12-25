// The sunlight that comes in through the window and the back pane: a distant spot light whose map is what the
// window lets through, so that it lights the tank only where the window does.
import * as THREE from 'three/webgpu';
import type { Quality } from '../renderer/quality';
import { ELEVATION_HIGH, ELEVATION_LOW, raysInWater, type SunState } from '../sim/dayCycle';
import { tankScale, type TankDims } from '../sim/tank';
import { windowOnPane } from '../sim/windowGeometry';
import { LAYER_DIRECT } from '../water/mirrors';
import { LAYER_SHAFTS, SHAFT_SCATTER } from '../water/shafts';
import { CLEAR_VIEW_CLARITY } from '../water/waterTint';
import { createSunMap, type SunMap } from './sunMap';

/** The sun's light at midday and when low; the window's glow has the same colours. */
export const SUN_NOON_COLOUR = new THREE.Color(1, 0.93, 0.8);
export const SUN_LOW_COLOUR = new THREE.Color(1, 0.45, 0.12);

/** Far enough that the rays are near parallel across the tank. */
const DISTANCE = 5;
/**
 * The light is aimed where the ray through the middle of the window comes down to `AIM_Y` above the floor; its
 * cone, of radius `CONE_RADIUS` there, holds the window but for this: at a low sun the lower corner on the sun's
 * side falls up to about 2 cm outside it, within the soft edge of clear water. Metres, for the 130 cm tank.
 */
const AIM_Y = 0.03;
const CONE_RADIUS = 0.44;
const INTENSITY = 34;
/** Added share of the intensity when the sun is low, whose rays only graze the gravel. */
const LOW_SUN_BOOST = 0.4;
/**
 * The light the sun's shafts add in clear water, linear, by day and when low: a luminous blue-white and a gold.
 * Given as what is added, and not as weights on the sun's light, whose orange would be warmed a second time.
 * The one gives way to the other between these two warmths.
 */
const SHAFT_LIGHT_DAY = new THREE.Vector3(2.3, 4.4, 5.8);
const SHAFT_LIGHT_GOLD = new THREE.Vector3(4.1, 3.2, 0.9);
const GOLD_FROM = 0.3;
const GOLD_FULL = 0.5;
/** The weakest sun its shafts are still brightened for: a low sun's beams glow sooner than its light grows. */
const FAINTEST_SHAFTS = 0.7;
/**
 * Factor on the shafts of the highest sun. Its beams fall steeply and stay low, where the shafts are thinned
 * over the decor and the eye crosses little of them, so they are given more.
 */
const SHAFT_NOON_EASE = 1.55;
/**
 * Between mid-morning and mid-afternoon, short of noon, the beams cross the window, the ruin's arch and the grass
 * behind it at full strength and would veil them: the factor on the shafts there, and the sun's elevations over
 * which it comes in and goes again.
 */
const SHAFT_MIDDAY_EASE = 0.7;
const MIDDAY_EASE_IN = [0.66, 0.84] as const;
const MIDDAY_EASE_OUT = [1.1, 1.22] as const;
/** Shares of the sun's light on surfaces and in the shafts that are left in the murkiest water. */
const MURKY_LIGHT = 0.5;
const MURKY_SHAFTS = 0.3;

export type Sun = {
  light: THREE.SpotLight;
  /** Weight of the light in the shafts: hand it to `createShafts`. `update` changes it in place. */
  shaftGain: THREE.Vector3;
  /** The direction the light travels, a unit vector, for `createShafts`. `update` changes it in place. */
  rays: THREE.Vector3;
  /** The bars of the window the light comes through, for `createShafts`. */
  barsAt: SunMap['barsAt'];
  /** Aims and colours the light. Call once per frame; the light's `target` must be in the scene. */
  update(sun: SunState): void;
  /** Softens and weakens the beams and the patch for a water clarity of 0 to 1. */
  setClarity(clarity: number): void;
  dispose(): void;
};

export function createSun(renderer: THREE.WebGPURenderer, d: TankDims, quality: Quality): Sun {
  const scale = tankScale(d);
  // No falloff with distance: the sun is as bright at the front of the tank as at the back.
  const light = new THREE.SpotLight(SUN_NOON_COLOUR, 0, 0, Math.atan((CONE_RADIUS * scale) / DISTANCE), 0.02, 0);
  const map = createSunMap(d);
  light.map = map.texture;
  const glass = windowOnPane(d);
  const middle = new THREE.Vector3((glass.left + glass.right) / 2, (glass.bottom + glass.top) / 2, -d.depth / 2);
  light.castShadow = true;
  light.shadow.mapSize.setScalar(quality.sunShadowMap);
  // No point of the tank is farther from the aim than this, wherever the day puts it, so the shadow camera and
  // the map reach all of it.
  const reach = Math.hypot(d.width, d.framedHeight, d.depth * 1.5);
  light.shadow.camera.near = DISTANCE - reach;
  light.shadow.camera.far = DISTANCE + reach;
  light.shadow.normalBias = 0.003;
  // As the lamp's shadow: rendered once per frame, and only when `update` asks.
  light.shadow.autoUpdate = false;
  light.shadow.camera.layers.enable(LAYER_DIRECT);
  light.layers.enable(LAYER_SHAFTS);

  const rays = new THREE.Vector3();
  const shaftGain = new THREE.Vector3();
  /** Share of the light the water lets through to surfaces, by its clarity. */
  let clarityShare = 1;
  /** Share of the sun's weight in the shafts that the water's clarity leaves. */
  let shaftShare = 1;

  return {
    light,
    shaftGain,
    rays,
    barsAt: map.barsAt,
    update(sun) {
      raysInWater(sun, rays);
      light.target.position.copy(middle).addScaledVector(rays, (middle.y - AIM_Y * scale) / -rays.y);
      light.position.copy(light.target.position).addScaledVector(rays, -DISTANCE);
      light.color.lerpColors(SUN_NOON_COLOUR, SUN_LOW_COLOUR, sun.warmth);
      light.intensity = INTENSITY * clarityShare * sun.strength * (1 + LOW_SUN_BOOST * sun.warmth);
      light.shadow.needsUpdate = sun.strength > 0;
      map.draw(renderer, light.position, rays, light.angle);
      const steep = THREE.MathUtils.smoothstep(sun.elevation, ELEVATION_LOW, ELEVATION_HIGH);
      const noon = THREE.MathUtils.lerp(1, SHAFT_NOON_EASE, steep);
      const midday =
        THREE.MathUtils.smoothstep(sun.elevation, MIDDAY_EASE_IN[0], MIDDAY_EASE_IN[1]) *
        (1 - THREE.MathUtils.smoothstep(sun.elevation, MIDDAY_EASE_OUT[0], MIDDAY_EASE_OUT[1]));
      const veil = THREE.MathUtils.lerp(1, SHAFT_MIDDAY_EASE, midday);
      const gold = THREE.MathUtils.smoothstep(sun.warmth, GOLD_FROM, GOLD_FULL);
      shaftGain.lerpVectors(SHAFT_LIGHT_DAY, SHAFT_LIGHT_GOLD, gold);
      // Undone here, what the light's own colour and the water's scatter will do to it.
      shaftGain.x /= light.color.r * SHAFT_SCATTER.x;
      shaftGain.y /= light.color.g * SHAFT_SCATTER.y;
      shaftGain.z /= light.color.b * SHAFT_SCATTER.z;
      shaftGain.multiplyScalar((shaftShare * noon * veil) / Math.sqrt(Math.max(sun.strength, FAINTEST_SHAFTS)));
    },
    setClarity(clarity) {
      clarityShare = THREE.MathUtils.lerp(MURKY_LIGHT, 1, clarity);
      shaftShare = THREE.MathUtils.lerp(MURKY_SHAFTS, 1, clarity);
      map.setClearness(THREE.MathUtils.smoothstep(clarity, 0, CLEAR_VIEW_CLARITY));
    },
    dispose() {
      map.dispose();
      light.dispose(); // also frees the shadow map
    },
  };
}
