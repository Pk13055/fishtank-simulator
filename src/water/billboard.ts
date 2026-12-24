// Small round things in the water (bubbles, specks): flat squares turned to face whichever camera draws them.
import { cameraPosition, cameraProjectionMatrix, cos, cross, float, max, positionGeometry, renderGroup, screenSize, sin, uniform, vec2, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';

/** The scene's environment brightness at the default lamp strength, where `lampLight` is 1. */
const DEFAULT_FILL = 1.3;

/** How brightly the lamp lights the water now, 1 at the default strength. It follows the scene's fill light. */
export function lampLightNode(): THREE.Node<'float'> {
  // In the render group, so that it also reaches objects that have not otherwise changed.
  return uniform(1)
    .setName('billboardLamp')
    .setGroup(renderGroup)
    .onRenderUpdate(({ scene }) => scene!.environmentIntensity / DEFAULT_FILL);
}

/** The square every billboard instance is drawn with: its corners are at -1 and 1 in x and y. */
export function createBillboardGeometry(instances: number): THREE.InstancedBufferGeometry {
  const square = new THREE.PlaneGeometry(2, 2);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(square.getIndex());
  geometry.setAttribute('position', square.getAttribute('position'));
  geometry.instanceCount = instances;
  return geometry;
}

/**
 * The vertex position of a round thing of `radius` metres at world `centre`. It is never drawn smaller than
 * `minPixels` in radius, which would flicker; `coverage` is the share of the drawn radius that is really filled,
 * to fade the thing by, and `pixelRadius` the drawn radius in pixels. `stretch` scales the square across and up,
 * and `tilt` turns it, in radians; a stretch of 0 hides it. The object must sit at the world origin.
 */
export function billboard(
  centre: THREE.Node<'vec3'>,
  radius: THREE.Node<'float'>,
  minPixels: number,
  stretch: THREE.Node<'vec2'> = vec2(1),
  tilt: THREE.Node<'float'> = float(0),
): { position: THREE.Node<'vec3'>; coverage: THREE.Node<'float'>; pixelRadius: THREE.Node<'float'> } {
  const toCamera = cameraPosition.sub(centre);
  const pixelsPerMetre = cameraProjectionMatrix.mul(vec4(0, 1, 0, 0)).y.mul(screenSize.y).mul(0.5).div(toCamera.length());
  const drawn = max(radius, pixelsPerMetre.reciprocal().mul(minPixels));
  const facing = toCamera.normalize();
  const right = cross(vec3(0, 1, 0), facing).normalize();
  const up = cross(facing, right);
  const flat = positionGeometry.xy.mul(stretch).mul(drawn);
  const corner = vec2(
    flat.x.mul(cos(tilt)).sub(flat.y.mul(sin(tilt))),
    flat.x.mul(sin(tilt)).add(flat.y.mul(cos(tilt))),
  );
  return {
    position: centre.add(right.mul(corner.x)).add(up.mul(corner.y)),
    coverage: radius.div(drawn),
    pixelRadius: drawn.mul(pixelsPerMetre),
  };
}
