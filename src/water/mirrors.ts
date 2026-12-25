// The mirrors seen from inside the water: the side panes, on the higher tiers. The water's surface is above the
// picture, so it has none.
import { reflector, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { Quality } from '../renderer/quality';
import { LAYER_UNRESOLVED } from '../renderer/unresolvedPass';
import type { TankDims } from '../sim/tank';

/** Layer of the mirrors themselves, seen by the main camera only. */
export const LAYER_DIRECT = 1;
/** Layer of the plain water-coloured panes that stand in for the mirrors inside a reflection. */
export const LAYER_MIRRORED = 2;
/** Layer of the models that have a light version for the mirrors and shadows: their full form, for the main camera. */
export const LAYER_FULL_DETAIL = 4;
/** Layer of the light versions, seen by the mirror and shadow cameras only. */
export const LAYER_LIGHT_DETAIL = 5;
/** `LAYER_FULL_DETAIL` for what is drawn after the temporal resolve, whose pass the mirrors' layers would share. */
export const LAYER_UNRESOLVED_FULL_DETAIL = 6;
/** Layer of the gravel bed, which the lamp's and the sun's shadow cameras leave out. */
export const LAYER_BED = 7;

/** Share of each colour a side pane reflects. */
const GLASS_TINT = vec3(0.8, 0.9, 0.88);

export type Mirrors = {
  objects: THREE.Object3D[];
  dispose(): void;
};

/**
 * Builds the mirrors and lets `camera` see them. Its mirror cameras see the plain panes on `LAYER_MIRRORED`
 * instead, so no reflection shows another, out of date one.
 */
export function createMirrors(d: TankDims, camera: THREE.Camera, quality: Quality): Mirrors {
  camera.layers.enable(LAYER_DIRECT);
  camera.layers.enable(LAYER_FULL_DETAIL);
  camera.layers.enable(LAYER_BED);
  const objects: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicNodeMaterial>[] = [];
  const reflections: { dispose(): void }[] = [];

  for (const side of quality.sideMirrors ? [-1, 1] : []) {
    const image = reflector({ bounces: false, resolutionScale: quality.sideMirrorScale });
    const mirrorCamera = image.reflector.getVirtualCamera(camera);
    mirrorCamera.layers.set(0);
    mirrorCamera.layers.enable(LAYER_MIRRORED);
    mirrorCamera.layers.enable(LAYER_UNRESOLVED);
    mirrorCamera.layers.enable(LAYER_LIGHT_DETAIL);
    mirrorCamera.layers.enable(LAYER_BED);

    const material = new THREE.MeshBasicNodeMaterial();
    // The reflected image is already tinted by the water it crossed.
    material.fog = false;
    // An image and not a surface: without lighting it also takes no ambient occlusion from the pane's corners.
    material.lights = false;
    material.colorNode = image.rgb.mul(GLASS_TINT);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(d.depth, d.waterHeight), material);
    mesh.position.set((side * d.width) / 2, d.waterHeight / 2, 0);
    // A mirror faces its local +z.
    mesh.rotation.y = (-side * Math.PI) / 2;
    mesh.layers.set(LAYER_DIRECT);
    mesh.add(image.target);
    objects.push(mesh);
    reflections.push(image);
  }

  return {
    objects,
    dispose() {
      for (const mesh of objects) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      for (const image of reflections) image.dispose();
    },
  };
}
