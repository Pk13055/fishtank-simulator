// Light shafts: the water as a faintly scattering volume, lit by every spot light on `LAYER_SHAFTS`, each
// with its own map and shadow. Drawn by a pass of its own, which adds the result to the picture.
// Each light is weighted by its own gain.
import { bayer16 } from 'three/addons/tsl/math/Bayer.js';
import { Fn, renderGroup, screenCoordinate, uniform, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { TankDims } from '../sim/tank';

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

export type Shafts = {
  mesh: THREE.Mesh;
  /** The pass sets `depthNode` to the depth of the opaque scene, so that shafts end at what is seen. */
  material: THREE.VolumeNodeMaterial;
  dispose(): void;
};

/** A light on `LAYER_SHAFTS` and its weight in the shafts, per colour. The gain may be changed in place at any time. */
export type ShaftLight = { light: THREE.Light; gain: THREE.Vector3 };

/**
 * The gain of the lamp, `lampHeight` above the floor of a tank, at a lamp setting of 0 to 1. The light itself
 * grows with the lamp, so this makes the lamp's shafts follow the setting squared.
 */
export function lampShaftGain(d: TankDims, lampHeight: number, lamp: number): number {
  // With inverse-square falloff, the average from surface to floor is the floor's times this ratio of distances.
  const columnGain = lampHeight / (lampHeight - d.height);
  return lamp * (REFERENCE_COLUMN_GAIN / columnGain);
}

/** A light on the layer that is not in `lights` counts at its own strength. */
export function createShafts(d: TankDims, steps: number, lights: readonly ShaftLight[]): Shafts {
  const gains = new Map(
    lights.map(({ light, gain }, i) => [light, uniform(gain).setName(`shaftGain${i}`).setGroup(renderGroup)]),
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
      const gain = gains.get((data.lightNode as THREE.AnalyticLightNode<THREE.Light>).light!);
      const lightColor = data.lightColor as THREE.Node<'vec3'>;
      direct(gain ? { ...data, lightColor: lightColor.mul(gain) } : data, lightBuilder);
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
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
