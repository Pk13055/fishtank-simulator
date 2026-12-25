// The volcano: scanned lava rock with a dim glow from deep in its crater and in a few hairline cracks.
import {
  color,
  float,
  mix,
  mx_noise_float,
  mx_worley_noise_float,
  positionWorld,
  renderGroup,
  smoothstep,
  texture,
  uniform,
} from 'three/tsl';
import type * as THREE from 'three/webgpu';
import { createScannedMaterial, type ScannedPart } from './scanned';

/** Pores per metre across the rock. */
const PORE_FREQUENCY = 300;
/** Patches per metre of dark crust on the lava. */
const CRUST_FREQUENCY = 140;
/** Brightness of the lava in full daylight and in the dark of the evening, when it shows more. */
const GLOW_DAY = 9;
const GLOW_EVENING = 16;

export function createVolcanoMaterial(part: ScannedPart): {
  material: THREE.MeshStandardNodeMaterial;
  /** Sets how light it is outside the tank, 0 to 1. */
  setDaylight(daylight: number): void;
} {
  const material = createScannedMaterial(part, { brightness: 2.6, algae: 0.5, silt: 0.55 });
  // In the render group, so that it reaches the mirrors' renders of an otherwise unchanged object too.
  const strength = uniform(GLOW_DAY).setName('lavaGlow').setGroup(renderGroup);
  // The data map's blue: 1 on the lava at the crater's floor, less up its walls and in the cracks.
  const heat = texture(part.data).b;
  const lava = mix(color(0x8a1200), color(0xff6a12), smoothstep(0.35, 0.95, heat));
  // Molten rock is crusted over in places: without this a lit wall reads as a patch of paint.
  const crust = smoothstep(-0.35, 0.45, mx_noise_float(positionWorld.mul(CRUST_FREQUENCY))).mul(0.92).add(0.08);
  material.emissiveNode = lava.mul(heat.pow(1.8)).mul(crust).mul(strength);
  // The holes and grains of lava rock, finer than the model's textures hold.
  const pores = smoothstep(0.15, 0.6, mx_worley_noise_float(positionWorld.mul(PORE_FREQUENCY)));
  const grain = mx_noise_float(positionWorld.mul(PORE_FREQUENCY * 2.3)).mul(0.25);
  material.colorNode = (material.colorNode as THREE.Node<'vec3'>).mul(mix(float(0.55), float(1.15), pores).add(grain));
  return {
    material,
    setDaylight(daylight) {
      strength.value = GLOW_EVENING + (GLOW_DAY - GLOW_EVENING) * daylight;
    },
  };
}
