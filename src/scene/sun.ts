// The sunlight that comes in through the window and the back pane: a distant spot light whose map is the
// window with its bars, so that it lights the tank only where the window lets it.
import * as THREE from 'three/webgpu';
import type { Quality } from '../renderer/quality';
import type { SunState } from '../sim/dayCycle';
import type { TankDims } from '../sim/tank';
import { LAYER_DIRECT } from '../water/mirrors';
import { LAYER_SHAFTS } from '../water/shafts';

const WATER_INDEX = 1.333;
/** Tank height (metres) the lengths below are chosen for; other tanks scale them. */
const REFERENCE_HEIGHT = 0.74;
/** Far enough that the rays are near parallel across the tank. */
const DISTANCE = 5;
/** Half the side of the square the map covers where the light is aimed; the light's cone just fits inside it. */
const MAP_HALF = 0.6;
/** How far either side of the light the shadow camera and the map reach: the whole tank lies within. */
const DEPTH_REACH = 1.4;
/**
 * The window as the light carries it, seen along the rays: half width and height of the opening, half width of
 * its bars and the width of its soft edges, all in metres.
 */
const OPENING_HALF_WIDTH = 0.36;
const OPENING_HALF_HEIGHT = 0.26;
const BAR_HALF_WIDTH = 0.05;
const EDGE_SOFTNESS = 0.025;
/**
 * Where the middle of the window's light is aimed: this high above the floor, at mid depth. It slides toward
 * the far side from the sun, by this many metres for each metre the rays go sideways per metre forward.
 */
const AIM_HEIGHT = 0.025;
const SLIDE = 0.65;
/** Texels per side of the window map. */
const MAP_SIZE = 256;
const INTENSITY = 24;
/** Added share of the intensity when the sun is low, whose rays only graze the gravel. */
const LOW_SUN_BOOST = 0.5;
const NOON_COLOUR = new THREE.Color(0xffd394);
const LOW_COLOUR = new THREE.Color(0xffa044);

export type Sun = {
  light: THREE.SpotLight;
  /** Aims and colours the light. Call once per frame; the light's `target` must be in the scene. */
  update(sun: SunState): void;
  dispose(): void;
};

function smoothstep(from: number, to: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/**
 * The window with its two by two panes, soft at the edges and black around. The panes are a little uneven,
 * as old glass is, which breaks the light into separate rays.
 */
function createWindowMap(): THREE.DataTexture {
  const data = new Uint8Array(MAP_SIZE * MAP_SIZE * 4);
  for (let row = 0; row < MAP_SIZE; row++) {
    for (let column = 0; column < MAP_SIZE; column++) {
      const x = (((column + 0.5) / MAP_SIZE) * 2 - 1) * MAP_HALF;
      const y = (((row + 0.5) / MAP_SIZE) * 2 - 1) * MAP_HALF;
      // The edges wander a little, as seen through wavy glass.
      const u = x + 0.008 * Math.sin(y * 29 + 1.3) + 0.004 * Math.sin(y * 67);
      const v = y + 0.007 * Math.sin(x * 31 + 0.4);
      const edge = (distance: number) => smoothstep(-EDGE_SOFTNESS, EDGE_SOFTNESS, distance);
      const opening = edge(OPENING_HALF_WIDTH - Math.abs(u)) * edge(OPENING_HALF_HEIGHT - Math.abs(v));
      const bars = edge(Math.abs(u) - BAR_HALF_WIDTH) * edge(Math.abs(v) - BAR_HALF_WIDTH);
      const streaks = 0.66 + 0.24 * Math.sin(u * 61 + 2.5 * Math.sin(u * 17 + v * 5)) + 0.1 * Math.sin(u * 139 + v * 23);
      const level = Math.round(255 * opening * bars * streaks);
      data.set([level, level, level, 255], (row * MAP_SIZE + column) * 4);
    }
  }
  const map = new THREE.DataTexture(data, MAP_SIZE, MAP_SIZE);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function createSun(d: TankDims, quality: Quality): Sun {
  const scale = d.height / REFERENCE_HEIGHT;
  const angle = Math.atan((MAP_HALF * scale) / DISTANCE);
  // No falloff with distance: the sun is as bright at the front of the tank as at the back.
  const light = new THREE.SpotLight(NOON_COLOUR, 0, 0, angle, 0.02, 0);
  light.map = createWindowMap();
  light.castShadow = true;
  light.shadow.mapSize.setScalar(quality.sunShadowMap);
  light.shadow.camera.near = DISTANCE - DEPTH_REACH;
  light.shadow.camera.far = DISTANCE + DEPTH_REACH;
  light.shadow.normalBias = 0.003;
  // As the lamp's shadow: rendered once per frame, and only when `update` asks.
  light.shadow.autoUpdate = false;
  light.shadow.camera.layers.enable(LAYER_DIRECT);
  light.layers.enable(LAYER_SHAFTS);

  const rays = new THREE.Vector3();

  return {
    light,
    update(sun) {
      // The direction the rays travel in the water: bent at the upright back pane, toward straight ahead.
      const level = Math.cos(sun.elevation);
      rays.set((-Math.sin(sun.azimuth) * level) / WATER_INDEX, -Math.sin(sun.elevation) / WATER_INDEX, 0);
      rays.z = Math.sqrt(1 - rays.lengthSq());
      light.target.position.set((rays.x / rays.z) * SLIDE * scale, AIM_HEIGHT * scale, 0);
      light.position.copy(light.target.position).addScaledVector(rays, -DISTANCE);
      light.color.lerpColors(NOON_COLOUR, LOW_COLOUR, sun.warmth);
      light.intensity = INTENSITY * sun.strength * (1 + LOW_SUN_BOOST * sun.warmth);
      light.shadow.needsUpdate = sun.strength > 0;
    },
    dispose() {
      light.map?.dispose();
      light.dispose(); // also frees the shadow map
    },
  };
}
