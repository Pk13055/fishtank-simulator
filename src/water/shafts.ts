// Light shafts: the water as a faintly scattering volume, lit by every spot light on `LAYER_SHAFTS`, each
// with its own map and shadow. Drawn by a pass of its own, which adds the result to the picture.
import { bayer16 } from 'three/addons/tsl/math/Bayer.js';
import { Fn, screenCoordinate, uniform, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { TankDims } from '../sim/tank';

/** Layer of the volume. A light reaches it only if it is on this layer too. */
export const LAYER_SHAFTS = 10;

/** Share of each colour the water scatters toward the eye, at full lamp strength. Water takes the red. */
const SCATTER = new THREE.Vector3(0.45, 0.85, 1);

export type Shafts = {
  mesh: THREE.Mesh;
  /** The pass sets `depthNode` to the depth of the opaque scene, so that shafts end at what is seen. */
  material: THREE.VolumeNodeMaterial;
  /** Sets the lamp strength, 0 to 1. */
  setLamp(lamp: number): void;
  dispose(): void;
};

export function createShafts(d: TankDims, steps: number): Shafts {
  const scatter = uniform(new THREE.Vector3()).setName('shaftScatter');
  const material = new THREE.VolumeNodeMaterial();
  material.steps = steps;
  // A fixed dither, so that a given time gives a given picture.
  material.offsetNode = bayer16(screenCoordinate);
  material.scatteringNode = Fn(() => vec3(scatter));
  // The volume is light added inside the water: the water tint must not be laid over it.
  material.fog = false;

  const geometry = new THREE.BoxGeometry(d.width, d.height, d.depth).translate(0, d.height / 2, 0);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.layers.set(LAYER_SHAFTS);

  return {
    mesh,
    material,
    setLamp(lamp) {
      // The light itself grows with the lamp, so this makes the shafts follow lamp squared.
      scatter.value.copy(SCATTER).multiplyScalar(lamp);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
