import * as THREE from 'three/webgpu';
import { expect, test } from 'vitest';
import { getQuality } from '../src/renderer/quality';
import { FramedCamera } from '../src/scene/framedCamera';
import { bubbleSchedule } from '../src/sim/bubbleSchedule';
import { bubbleSources } from '../src/sim/layout';
import { cameraDriftX, cameraFrame, DRIFT_PERIOD_SECONDS, NARROWEST_ASPECT, tankDims } from '../src/sim/tank';
import { createMirrors } from '../src/water/mirrors';

const SIZES = [60, 95, 130] as const;
/** Metres the surface's ripples may dip below the still level: the deepest push of a bubble is about half of it. */
const RIPPLE_DIP = 0.006;

/** The height on screen (-1 bottom, 1 top) of the lowest the surface's underside comes over the camera's whole drift. */
function lowestSurfaceOnScreen(size: (typeof SIZES)[number], aspect: number): number {
  const d = tankDims(size), frame = cameraFrame(d);
  const camera = new FramedCamera();
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  const point = new THREE.Vector3();
  let lowest = Infinity;
  for (let time = 0; time <= DRIFT_PERIOD_SECONDS; time++) {
    camera.position.set(cameraDriftX(time), frame.y, frame.z);
    camera.lookAt(0, frame.targetY, 0);
    camera.updateMatrixWorld();
    for (let i = 0; i <= 20; i++) {
      for (let j = 0; j <= 20; j++) {
        point.set((i / 20 - 0.5) * d.width, d.waterHeight - RIPPLE_DIP, (j / 20 - 0.5) * d.depth).project(camera);
        lowest = Math.min(lowest, point.y);
      }
    }
  }
  return lowest;
}

test.each(SIZES)('the surface of the %i cm tank is never in view, at any shape of window', (size) => {
  for (const aspect of [32 / 9, 2.4, 16 / 9, 1.6, 1.5, 4 / 3, NARROWEST_ASPECT, 1]) {
    expect(lowestSurfaceOnScreen(size, aspect)).toBeGreaterThan(1);
  }
  // And the water is no deeper than the tallest picture needs.
  expect(lowestSurfaceOnScreen(size, NARROWEST_ASPECT)).toBeLessThan(1.1);
});

test.each(SIZES)('the bubbles of the %i cm tank burst at the surface, above the picture', (size) => {
  const d = tankDims(size);
  for (const { source, bubbles } of bubbleSchedule(d, bubbleSources(size))) {
    for (const b of bubbles) expect(source.y + b.speed * b.duration + b.radius).toBeCloseTo(d.waterHeight);
  }
});

test('the only mirrors are the side panes: none for the surface, at any tier', () => {
  const d = tankDims(130), camera = new THREE.PerspectiveCamera();
  for (const [tier, mirrors] of [['low', 0], ['high', 2], ['ultra', 2]] as const) {
    const { objects, dispose } = createMirrors(d, camera, getQuality(tier));
    expect(objects).toHaveLength(mirrors);
    for (const mirror of objects) expect(mirror.rotation.x).toBe(0);
    dispose();
  }
});
