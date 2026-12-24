// Light shafts: the water as a faintly scattering volume, lit by every spot light on `LAYER_SHAFTS`, each
// with its own map and shadow. Drawn by a pass of its own, which adds the result to the picture.
// Each light is weighted by its own gain.
import { bayer16 } from 'three/addons/tsl/math/Bayer.js';
import { abs, float, Fn, positionWorld, renderGroup, screenCoordinate, sin, smoothstep, uniform, vec2, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { TankDims } from '../sim/tank';
import type { Ripples } from './ripples';

/** Layer of the volume. A light reaches it only if it is on this layer too. */
export const LAYER_SHAFTS = 10;

/** Share of each colour the water scatters toward the eye, in a tank of the reference depth. Water takes the red. */
const SCATTER = new THREE.Vector3(0.45, 0.85, 1);
/**
 * Tank depth (metres) that `SCATTER` is chosen for. A shallower tank gives a shorter way through the water, so
 * it scatters more per metre, and the shafts look as strong in every size.
 */
const REFERENCE_DEPTH = 0.7;
/**
 * The lamp stands the same height above every tank, so its light falls off less across a shallow one: this is
 * the average over the water, relative to the floor, at the reference size. Every size is weighted to match it.
 */
const REFERENCE_COLUMN_GAIN = 1.62;

/**
 * The lamp's shafts are gathered into broad soft beams that fan out from it, as the gentle swell of a surface
 * gathers them: waves across the rays' slope from the lamp, as [beams per unit of slope along x and z, radians
 * per second, strength]. Where the waves add up there is a beam. This is drawn, not traced; only the bending by
 * the water's ripples follows the surface.
 */
const BEAM_WAVES = [
  [61, 19, 0.23, 1],
  [97, -31, -0.17, 0.8],
  [23, 11, 0.11, 0.7],
] as const;
/**
 * Slower, broader waves that make the beams uneven, in the same units as `BEAM_WAVES`: one shifts them sideways
 * (their spacing), one moves the sum at which they fade in (their width), one scales them (their strength).
 */
const SPACING_WAVE = [29, 13, 0.07] as const;
const WIDTH_WAVE = [13, -7, -0.05] as const;
const STRENGTH_WAVE = [8.3, 5, 0.09] as const;
const SPACING_SHIFT = 0.022;
const WIDTH_SHIFT = 0.6;
const STRENGTH_SWING = 0.6;
/** Sum of the waves between which a beam fades in, and the light between the beams and in the middle of one. */
const BEAM_FROM = -0.2;
const BEAM_TO = 1.9;
const BEAM_GAP = 0.25;
const BEAM_PEAK = 3.4;
/**
 * How far a beam is swayed where it crosses the surface, per unit of the surface's slope there and per metre
 * below it. Water alone would be about 0.25; far more, so that drops and bubbles can be seen in it. The stir's
 * own slopes, which are gentler, count this much more again, so that the cursor can.
 */
const BEAM_BEND = 3;
const BEAM_STIR_GAIN = 5;
/**
 * Share of the lamp's shafts left at the floor, as the beams fade on the way down; the share of the height below
 * the surface over which they gather, and the share of the width over which they fade out toward each side pane,
 * so that their cut ends do not show on either as blobs.
 */
const BEAM_AT_FLOOR = 0.3;
const BEAM_GATHERS_OVER = 0.16;
const BEAM_FADES_OVER = 0.2;

export type Shafts = {
  mesh: THREE.Mesh;
  /** The pass sets `depthNode` to the depth of the opaque scene, so that shafts end at what is seen. */
  material: THREE.VolumeNodeMaterial;
  /** Drifts the lamp's beams to where they are at `time` seconds. */
  update(time: number): void;
  dispose(): void;
};

/**
 * A light on `LAYER_SHAFTS` and its weight in the shafts, per colour. The gain may be changed in place at any
 * time. A light with `beamsFrom`, its height above the floor straight over the middle, shines in beams.
 */
export type ShaftLight = { light: THREE.Light; gain: THREE.Vector3; beamsFrom?: number };

/**
 * The gain of the lamp, `lampHeight` above the floor of a tank, at a lamp setting of 0 to 1. The light itself
 * grows with the lamp, so this makes the lamp's shafts follow the setting squared.
 */
export function lampShaftGain(d: TankDims, lampHeight: number, lamp: number): number {
  // With inverse-square falloff, the average from surface to floor is the floor's times this ratio of distances.
  const columnGain = lampHeight / (lampHeight - d.height);
  return lamp * (REFERENCE_COLUMN_GAIN / columnGain);
}

/** A light on the layer that is not in `lights` counts at its own strength. `ripples` sway the beams. */
export function createShafts(d: TankDims, steps: number, lights: readonly ShaftLight[], ripples: Ripples): Shafts {
  // Wrapped on the CPU, so that the beams drift smoothly however long the game runs.
  const createWave = (alongX: number, alongZ: number, rate: number) => ({
    alongX,
    alongZ,
    rate,
    phase: uniform(0).setGroup(renderGroup),
  });
  const beams = BEAM_WAVES.map(([alongX, alongZ, rate, strength]) => ({ ...createWave(alongX, alongZ, rate), strength }));
  const spacing = createWave(...SPACING_WAVE);
  const width = createWave(...WIDTH_WAVE);
  const strength = createWave(...STRENGTH_WAVE);
  const waves = [...beams, spacing, width, strength];
  /** A wave at `at`, a slope from the lamp. */
  const waveAt = (one: ReturnType<typeof createWave>, at: THREE.Node<'vec2'>) =>
    sin(at.x.mul(one.alongX).add(at.y.mul(one.alongZ)).add(one.phase));
  /** The share of a lamp `height` above the floor that reaches the point being marched: `positionWorld` in the loop. */
  const beamsFrom = (height: number) => {
    const fall = float(height).sub(positionWorld.y);
    // Where the ray from the lamp to here crosses the surface, and the surface's slope there.
    const crossing = positionWorld.xz.mul(height - d.height).div(fall);
    const normal = ripples.normalAt(crossing, 0);
    const slope = ripples.stirSlopeAt(crossing, 0).mul(BEAM_STIR_GAIN).sub(normal.xz.div(normal.y));
    const depth = float(d.height).sub(positionWorld.y);
    // As a slope from the lamp again, swayed more the deeper the light has gone.
    const swayed = crossing.add(slope.mul(depth).mul(BEAM_BEND)).div(height - d.height);
    const at = vec2(swayed.x.add(waveAt(spacing, swayed).mul(SPACING_SHIFT)), swayed.y);
    let sum: THREE.Node<'float'> = float(0);
    for (const one of beams) sum = sum.add(waveAt(one, at).mul(one.strength));
    const from = waveAt(width, swayed).mul(WIDTH_SHIFT).add(BEAM_FROM);
    const beam = smoothstep(from, BEAM_TO, sum)
      .mul(BEAM_PEAK)
      .mul(waveAt(strength, swayed).mul(STRENGTH_SWING).add(1))
      .add(BEAM_GAP);
    const fallOff = smoothstep(0, d.height, positionWorld.y).mul(1 - BEAM_AT_FLOOR).add(BEAM_AT_FLOOR);
    const gathered = smoothstep(0, d.height * BEAM_GATHERS_OVER, depth);
    const clearOfPanes = smoothstep(0, d.width * BEAM_FADES_OVER, float(d.width / 2).sub(abs(positionWorld.x)));
    return beam.mul(fallOff).mul(gathered).mul(clearOfPanes);
  };
  const weights = new Map(
    lights.map(({ light, gain, beamsFrom: height }, i) => {
      const weight = uniform(gain).setName(`shaftGain${i}`).setGroup(renderGroup);
      return [light, { weight, height }];
    }),
  );
  const scatter = SCATTER.clone().multiplyScalar(REFERENCE_DEPTH / d.depth);
  const material = new THREE.VolumeNodeMaterial();
  material.steps = steps;
  // A fixed dither, so that a given time gives a given picture.
  material.offsetNode = bayer16(screenCoordinate);
  material.scatteringNode = Fn(() => vec3(scatter.x, scatter.y, scatter.z));
  // One march gathers all the lights; each one's gain is applied as the march adds it.
  const createLightingModel = material.setupLightingModel.bind(material);
  material.setupLightingModel = () => {
    const model = createLightingModel();
    const direct = model.direct.bind(model);
    model.direct = (data, lightBuilder) => {
      const own = weights.get((data.lightNode as THREE.AnalyticLightNode<THREE.Light>).light!);
      if (!own) return direct(data, lightBuilder);
      let lightColor = (data.lightColor as THREE.Node<'vec3'>).mul(own.weight);
      if (own.height !== undefined) lightColor = lightColor.mul(beamsFrom(own.height));
      direct({ ...data, lightColor }, lightBuilder);
    };
    return model;
  };
  // The volume is light added inside the water: the water tint must not be laid over it.
  material.fog = false;

  const geometry = new THREE.BoxGeometry(d.width, d.height, d.depth).translate(0, d.height / 2, 0);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.layers.set(LAYER_SHAFTS);

  return {
    mesh,
    material,
    update(time) {
      for (const { rate, phase } of waves) phase.value = (time * rate) % (Math.PI * 2);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
