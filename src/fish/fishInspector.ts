import { color, mix, positionLocal, smoothstep, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { TankScene } from '../scene/tankScene';
import { LIGHT_PART } from './fishMesh';
import type { FishLook } from './species';

/** Width of the picture at `zoom` 1, in fish lengths, if the model's height does not need more. */
const FRAMED_LENGTHS = 1.25;
/** Room left above and below a tall model. */
const HEIGHT_MARGIN = 1.05;
const FOV_DEGREES = 20;

/** A grey studio dome, bright above, with one soft lamp up and to the front for the eyes to catch. */
function createStudioEnvironment(renderer: THREE.WebGPURenderer): THREE.RenderTarget {
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide });
  const direction = positionLocal.normalize();
  const lamp = smoothstep(0.93, 0.98, direction.dot(vec3(0.35, 0.6, 0.72).normalize()));
  material.colorNode = mix(color(0x3f3d3a), color(0xb4b9bd), smoothstep(-0.6, 0.9, direction.y)).add(lamp.mul(6));
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), material);
  const source = new THREE.Scene();
  source.add(dome);

  const generator = new THREE.PMREMGenerator(renderer);
  const target = generator.fromScene(source);
  generator.dispose();
  dome.geometry.dispose();
  material.dispose();
  return target;
}

/**
 * `?inspect=<model>`: the model alone in neutral light. `yaw` turns it (degrees; 0 shows the left side
 * with the head to the left of the picture, 90 the face), `zoom` moves in, and `x`, `y` pick the point
 * looked at, in fish lengths from the centre along the screen axes.
 */
export function createFishInspector(
  renderer: THREE.WebGPURenderer,
  model: THREE.Group,
  species: FishLook,
  params: URLSearchParams,
): Pick<TankScene, 'scene' | 'camera' | 'step' | 'update'> {
  const number = (name: string, fallback: number) => Number(params.get(name) ?? fallback);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x44484c);
  scene.environment = createStudioEnvironment(renderer).texture;
  const key = new THREE.DirectionalLight(0xffffff, 1.1);
  key.position.set(-0.4, 0.8, 1);
  scene.add(key);

  // At yaw 0 the head points to -x, so the camera on +z sees the fish's left side (-z in the model).
  const length = species.spec.length;
  const bounds = new THREE.Box3().setFromObject(model);
  const tallest = 2 * Math.max(bounds.max.y, -bounds.min.y);
  model.scale.setScalar(length);
  // The light versions, which the tank draws in mirrors and shadows, show only with `detail=light`.
  const light = params.get('detail') === 'light';
  const names = new Set(model.children.map((part) => part.name));
  model.traverse((part) => {
    if (part.name.endsWith(LIGHT_PART)) part.visible = light;
    else if (names.has(part.name + LIGHT_PART)) part.visible = !light;
  });
  model.rotation.y = Math.PI + THREE.MathUtils.degToRad(number('yaw', 0));
  scene.add(model);

  const camera = new THREE.PerspectiveCamera(FOV_DEGREES, 16 / 9, 0.01, 10);
  const framed = (length * Math.max(FRAMED_LENGTHS, tallest * camera.aspect * HEIGHT_MARGIN)) / number('zoom', 1);
  const distance = framed / (2 * Math.tan(THREE.MathUtils.degToRad(FOV_DEGREES / 2)) * camera.aspect);
  const x = number('x', 0) * length;
  const y = number('y', 0) * length;
  camera.position.set(x, y, distance);
  camera.lookAt(x, y, 0);

  return { scene, camera, step() {}, update() {} };
}
