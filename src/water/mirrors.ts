// The mirrors seen from inside the water: the underside of the surface and, on higher tiers, the side panes.
import { abs, cameraPosition, color, clamp, dot, float, max, positionWorld, reflector, smoothstep, sqrt, uniform, vec2, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { Quality } from '../renderer/quality';
import { LAYER_UNRESOLVED } from '../renderer/unresolvedPass';
import { LAMP_COLOUR } from '../scene/lamp';
import { WATER_INDEX, type TankDims } from '../sim/tank';
import type { Ripples } from './ripples';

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
/**
 * Layer of the gravel bed, which the surface mirror leaves out: seen from the front, that mirror reaches no lower
 * than about two thirds of the way down the back pane.
 */
export const LAYER_BED = 7;

/** Share of each colour a side pane reflects. */
const GLASS_TINT = vec3(0.8, 0.9, 0.88);
/** Shift of the reflected image, in screen widths and heights, per unit of ripple normal along x and z. */
const DISTORTION = vec2(0.12, 0.45);
/**
 * The ripple shift fades out this close to the back and side panes, as a share of the tank's depth, so it cannot
 * pull in what is beyond them.
 */
const DISTORTION_EDGE_SHARE = 0.23;
/**
 * Brightening of the reflection per unit of ripple normal tilted away from the viewer, where the true
 * reflection would reach down to the bright gravel, which the mirrored image does not hold.
 */
const RIPPLE_SHADE = 5;
const RIPPLE_SHADE_MIN = 0.6;
const RIPPLE_SHADE_MAX = 1.4;
/** The ripples are this much steeper to the Fresnel term, so that the steepest of them let the lamp glint through. */
const GLINT_STEEPEN = 7;
/** Brightness of the lamp seen through the surface, at full lamp strength. */
const GLINT_FULL = 10;

export type Mirrors = {
  objects: THREE.Object3D[];
  /** Sets how brightly the lamp glints through the surface: the lamp strength, 0 to 1. */
  setLamp(lamp: number): void;
  dispose(): void;
};

/**
 * Builds the mirrors and lets `camera` see them. Its mirror cameras see the plain panes on `LAYER_MIRRORED`
 * instead, so no reflection shows another, out of date one.
 */
export function createMirrors(
  d: TankDims,
  camera: THREE.Camera,
  ripples: Ripples,
  quality: Quality,
): Mirrors {
  camera.layers.enable(LAYER_DIRECT);
  camera.layers.enable(LAYER_FULL_DETAIL);
  camera.layers.enable(LAYER_BED);
  const objects: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicNodeMaterial>[] = [];
  const reflections: { dispose(): void }[] = [];

  /** A mirror facing its local +z, and the reflected image that falls on it. */
  function addMirror(width: number, height: number, resolutionScale: number) {
    const image = reflector({ bounces: false, resolutionScale });
    const mirrorCamera = image.reflector.getVirtualCamera(camera);
    mirrorCamera.layers.set(0);
    mirrorCamera.layers.enable(LAYER_MIRRORED);
    mirrorCamera.layers.enable(LAYER_UNRESOLVED);
    mirrorCamera.layers.enable(LAYER_LIGHT_DETAIL);

    const material = new THREE.MeshBasicNodeMaterial();
    // The reflected image is already tinted by the water it crossed.
    material.fog = false;
    // An image and not a surface: without lighting it also takes no ambient occlusion from the pane's corners.
    material.lights = false;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
    mesh.layers.set(LAYER_DIRECT);
    mesh.add(image.target);
    objects.push(mesh);
    reflections.push(image);
    return { mesh, material, image, mirrorCamera };
  }

  const glint = uniform(GLINT_FULL).setName('surfaceGlint');
  const surface = addMirror(d.width, d.depth, quality.surfaceMirrorScale);
  surface.mesh.position.set(0, d.height, 0);
  surface.mesh.rotation.x = Math.PI / 2;

  const normal = ripples.normalAt(positionWorld.xz);
  const edgeWidth = d.depth * DISTORTION_EDGE_SHARE;
  const edge = smoothstep(0, edgeWidth, positionWorld.z.add(d.depth / 2)).mul(
    smoothstep(0, edgeWidth, float(d.width / 2).sub(abs(positionWorld.x))),
  );
  surface.image.uvNode = surface.image.uvNode!.add(normal.xz.mul(DISTORTION).mul(edge));

  // Fresnel from inside the water: everything is reflected past the critical angle, where `cosOut` reaches 0.
  const view = positionWorld.sub(cameraPosition).normalize();
  const steep = normal.mul(vec3(GLINT_STEEPEN, 1, GLINT_STEEPEN)).normalize();
  // A ripple tilted so far that the view meets its upper side lets nothing through either.
  const cosIn = max(dot(view, steep), 0);
  const cosOut = sqrt(max(float(1).sub(cosIn.mul(cosIn).oneMinus().mul(WATER_INDEX * WATER_INDEX)), 0));
  const reflectance = cosOut.oneMinus().pow(5).mul(0.98).add(0.02);
  // Grows from nothing at the critical angle to a bright core where the ripple is steepest. Added to the
  // reflection, never in place of it, so a dim lamp cannot leave dark holes.
  const through = color(LAMP_COLOUR).mul(glint).mul(cosOut.pow(3)).mul(reflectance.oneMinus());
  const shade = clamp(float(1).sub(normal.z.mul(RIPPLE_SHADE)), RIPPLE_SHADE_MIN, RIPPLE_SHADE_MAX);
  const shaded = surface.image.rgb.mul(shade);
  surface.material.colorNode = shaded.add(through);

  if (quality.sideMirrors) {
    for (const side of [-1, 1]) {
      const pane = addMirror(d.depth, d.height, quality.sideMirrorScale);
      pane.mesh.position.set((side * d.width) / 2, d.height / 2, 0);
      pane.mesh.rotation.y = (-side * Math.PI) / 2;
      pane.material.colorNode = pane.image.rgb.mul(GLASS_TINT);
      pane.mirrorCamera.layers.enable(LAYER_BED);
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
