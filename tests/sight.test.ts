// The sight line of a simulation step depends on that step's own time, the window's shape and the pointer: never on
// where the last drawn frame left the camera.
import * as THREE from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { FramedCamera } from '../src/scene/framedCamera';
import { sightAt } from '../src/sim/sight';
import { cameraDriftX, cameraFrame, pictureWindow, TANK } from '../src/sim/tank';

// Counted, to see that a step does not allocate.
vi.mock('../src/sim/tank', async (original) => {
  const actual = await original<typeof import('../src/sim/tank')>();
  return { ...actual, cameraFrame: vi.fn(actual.cameraFrame), pictureWindow: vi.fn(actual.pictureWindow) };
});

const d = TANK;

/** The camera as the tank scene draws it at `time`. */
function drawn(time: number, aspect: number): FramedCamera {
  const frame = cameraFrame(d), camera = new FramedCamera();
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  camera.position.set(cameraDriftX(time), frame.y, frame.z);
  camera.lookAt(0, frame.targetY, 0);
  camera.updateMatrixWorld();
  return camera;
}

test('a step sees along the line the camera of its own time draws under the pointer, at every window shape', () => {
  const sight = { origin: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 0 } };
  for (const time of [0, 7.3, 12, 36, 500]) {
    for (const aspect of [5 / 4, 16 / 9, 2.4]) {
      for (const [x, y] of [[0, 0], [-1, -1], [1, 1], [0.6, -0.3]] as const) {
        const camera = drawn(time, aspect);
        sightAt(d, time, aspect, x, y, sight);
        const origin = new THREE.Vector3().copy(sight.origin as THREE.Vector3);
        const through = new THREE.Vector3(x, y, 0.5).unproject(camera).sub(camera.position).normalize();
        expect(origin.distanceTo(camera.position)).toBeLessThan(1e-9);
        expect(new THREE.Vector3().copy(sight.direction as THREE.Vector3).normalize().distanceTo(through)).toBeLessThan(1e-6);
      }
    }
  }
});

test('steps at one window shape work nothing out anew', () => {
  const sight = { origin: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 0 } };
  sightAt(d, 0, 1.9, 0, 0, sight);
  vi.mocked(cameraFrame).mockClear();
  vi.mocked(pictureWindow).mockClear();
  for (let i = 0; i < 100; i++) sightAt(d, i / 60, 1.9, 0.5, 0.5, sight);
  // `AGENTS.md` section 10: each of these returns a new object.
  expect(cameraFrame).not.toHaveBeenCalled();
  expect(pictureWindow).not.toHaveBeenCalled();
});
