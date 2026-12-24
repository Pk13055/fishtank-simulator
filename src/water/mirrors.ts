// The mirrors seen from inside the water: the underside of the surface and, on higher tiers, the side panes.
import { abs, cameraPosition, color, dot, float, max, positionWorld, reflector, smoothstep, sqrt, uniform, vec2, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { Quality } from '../renderer/quality';
import type { TankDims } from '../sim/tank';
import type { Ripples } from './ripples';

/** Layer of the mirrors themselves, seen by the main camera only. */
export const LAYER_DIRECT = 1;
/** Layer of the plain water-coloured panes that stand in for the mirrors inside a reflection. */
export const LAYER_MIRRORED = 2;

/** Share of each colour a side pane reflects. */
const GLASS_TINT = vec3(0.8, 0.9, 0.88);
/** Shift of the reflected image, in screen widths and heights, per unit of ripple normal along x and z. */
const DISTORTION = vec2(0.12, 0.45);
/** The ripple shift fades out this close to the back and side panes, so it cannot pull in what is beyond them. */
const DISTORTION_EDGE = 0.16;
/**
 * Brightening of the reflection per unit of ripple normal tilted away from the viewer, where the true
 * reflection would reach down to the bright gravel, which the mirrored image does not hold.
 */
const RIPPLE_SHADE = 5;
const WATER_INDEX = 1.333;
/** The ripples are this much steeper to the Fresnel term, so that the steepest of them let the lamp glint through. */
const GLINT_STEEPEN = 6;
/** Brightness of the lamp seen through the surface, at full lamp strength. */
const GLINT_FULL = 4;
const LAMP_COLOUR = 0xfff2d8;

export type Mirrors = {
  objects: THREE.Object3D[];
  /** Sets how brightly the lamp glints through the surface: the lamp strength, 0 to 1. */
  setLamp(lamp: number): void;
  dispose(): void;
};

/**
 * Builds the mirrors and lets `camera` see them. Its mirror cameras see the plain panes on `LAYER_MIRRORED`
 * instead, so no reflection shows another, out of date one. `lampPosition` is where the lamp hangs.
 */
export function createMirrors(
  d: TankDims,
  camera: THREE.Camera,
  ripples: Ripples,
  quality: Quality,
  lampPosition: THREE.Vector3,
): Mirrors {
  camera.layers.enable(LAYER_DIRECT);
  const objects: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicNodeMaterial>[] = [];
  const reflections: { dispose(): void }[] = [];

  /** A mirror facing its local +z, and the reflected image that falls on it. */
  function addMirror(width: number, height: number) {
    const image = reflector({ bounces: false, resolutionScale: quality.surfaceMirrorScale });
    const mirrorCamera = image.reflector.getVirtualCamera(camera);
    mirrorCamera.layers.set(0);
    mirrorCamera.layers.enable(LAYER_MIRRORED);

    const material = new THREE.MeshBasicNodeMaterial();
    // The reflected image is already tinted by the water it crossed.
    material.fog = false;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
    mesh.layers.set(LAYER_DIRECT);
    mesh.add(image.target);
    objects.push(mesh);
    reflections.push(image);
    return { mesh, material, image };
  }

  const glint = uniform(GLINT_FULL).setName('surfaceGlint');
  const surface = addMirror(d.width, d.depth);
  surface.mesh.position.set(0, d.height, 0);
  surface.mesh.rotation.x = Math.PI / 2;

  const normal = ripples.normalAt(positionWorld.xz);
  const edge = smoothstep(0, DISTORTION_EDGE, positionWorld.z.add(d.depth / 2)).mul(
    smoothstep(0, DISTORTION_EDGE, float(d.width / 2).sub(abs(positionWorld.x))),
  );
  surface.image.uvNode = surface.image.uvNode!.add(normal.xz.mul(DISTORTION).mul(edge));

  // Fresnel from inside the water: everything is reflected past the critical angle, where `cosOut` reaches 0.
  const view = positionWorld.sub(cameraPosition).normalize();
  const steep = normal.mul(vec3(GLINT_STEEPEN, 1, GLINT_STEEPEN)).normalize();
  const cosIn = dot(view, steep);
  const cosOut = sqrt(max(float(1).sub(cosIn.mul(cosIn).oneMinus().mul(WATER_INDEX * WATER_INDEX)), 0));
  const reflectance = cosOut.oneMinus().pow(5).mul(0.98).add(0.02);
  const refracted = view.mul(WATER_INDEX).sub(steep.mul(cosIn.mul(WATER_INDEX).sub(cosOut)));
  const towardLamp = max(dot(refracted, vec3(lampPosition).sub(positionWorld).normalize()), 0).pow(4);
  // Added to the reflection, never in place of it, so a dim lamp cannot leave dark holes.
  const through = color(LAMP_COLOUR).mul(glint).mul(towardLamp.add(0.1)).mul(reflectance.oneMinus());
  const shaded = surface.image.rgb.mul(max(float(1).sub(normal.z.mul(RIPPLE_SHADE)), 0.6));
  surface.material.colorNode = shaded.add(through);

  if (quality.sideMirrors) {
    for (const side of [-1, 1]) {
      const pane = addMirror(d.depth, d.height);
      pane.mesh.position.set((side * d.width) / 2, d.height / 2, 0);
      pane.mesh.rotation.y = (-side * Math.PI) / 2;
      pane.material.colorNode = pane.image.rgb.mul(GLASS_TINT);
    }
  }

  return {
    objects,
    setLamp(lamp) {
      glint.value = GLINT_FULL * lamp;
    },
    dispose() {
      for (const mesh of objects) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      for (const image of reflections) image.dispose();
    },
  };
}
