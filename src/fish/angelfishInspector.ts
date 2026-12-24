import { color, mix, positionLocal, smoothstep, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { TankScene } from '../scene/tankScene';

/** Length of the fish in the tank, in metres. */
const FISH_LENGTH = 0.12;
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
 * `?inspect=angelfish`: the model alone in neutral light. `yaw` turns it (degrees; 0 shows the left side
 * with the head to the left of the picture, 90 the face), `zoom` moves in, and `x`, `y` pick the point
 * looked at, in fish lengths from the centre along the screen axes.
 */
export function createAngelfishInspector(
  renderer: THREE.WebGPURenderer,
  angelfish: THREE.Group,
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
  angelfish.scale.setScalar(FISH_LENGTH);
  angelfish.rotation.y = Math.PI + THREE.MathUtils.degToRad(number('yaw', 0));
  scene.add(angelfish);

  const camera = new THREE.PerspectiveCamera(FOV_DEGREES, 16 / 9, 0.01, 10);
  const framed = (FISH_LENGTH * 1.25) / number('zoom', 1);
  const distance = framed / (2 * Math.tan(THREE.MathUtils.degToRad(FOV_DEGREES / 2)) * camera.aspect);
  const x = number('x', 0) * FISH_LENGTH;
  const y = number('y', 0) * FISH_LENGTH;
  camera.position.set(x, y, distance);
  camera.lookAt(x, y, 0);

  return { scene, camera, step() {}, update() {} };
}
