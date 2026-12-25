import * as THREE from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { SPECIES } from '../src/fish/species';
import { FramedCamera } from '../src/scene/framedCamera';
import { createFishSim, type FishSpec } from '../src/sim/fishMotion';
import { fishObstacles, groundHeight, layoutDecor, layoutReef, layoutRocks, reefObstacles } from '../src/sim/layout';
import { createRng } from '../src/sim/rng';
import { cameraFrame, fitFrame, NARROWEST_ASPECT, pictureWindow, tankDims, viewTopAt, WIDEST_ASPECT } from '../src/sim/tank';

// Ten simulated minutes take a while.
vi.setConfig({ testTimeout: 180_000 });

const d = tankDims(130);
const TAN = Math.tan((18.5 * Math.PI) / 180);
const WIDE = 16 / 9;

/** The tank's camera at `aspect`, posed as the tank scene poses it. */
function cameraAt(aspect: number): FramedCamera {
  const frame = cameraFrame(d), camera = new FramedCamera();
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  camera.position.set(0, frame.y, frame.z);
  camera.lookAt(0, frame.targetY, 0);
  camera.updateMatrixWorld();
  return camera;
}

test('at 16:9 the picture is the plain 37 degree view', () => {
  const { left, right, bottom, top } = pictureWindow(WIDE);
  [left / -WIDE, right / WIDE, -bottom, top].forEach((side) => expect(side).toBeCloseTo(TAN, 12));
  const plain = new THREE.PerspectiveCamera(37, WIDE, 0.05, 10);
  cameraAt(WIDE).projectionMatrix.elements.forEach((e, i) => expect(e).toBeCloseTo(plain.projectionMatrix.elements[i]!, 12));
});

test('a wider window keeps the width and the floor and trims the water at the top, up to 2.4:1', () => {
  for (const aspect of [2, 3440 / 1440, 2.4]) {
    const w = pictureWindow(aspect);
    expect(w.right).toBeCloseTo(TAN * WIDE);
    expect(w.left).toBeCloseTo(-TAN * WIDE);
    expect(w.bottom).toBeCloseTo(-TAN);
    expect((w.right - w.left) / (w.top - w.bottom)).toBeCloseTo(aspect);
  }
  expect(pictureWindow(32 / 9)).toEqual(pictureWindow(WIDEST_ASPECT));
});

test('a narrower window shows more water above, and loses some of the sides only past 3:2', () => {
  for (const aspect of [1.6, 1.5, 4 / 3, 5 / 4]) {
    const w = pictureWindow(aspect);
    expect(w.bottom).toBeCloseTo(-TAN);
    expect(w.top).toBeGreaterThan(TAN);
    expect((w.right - w.left) / (w.top - w.bottom)).toBeCloseTo(aspect);
    expect(w.left).toBeCloseTo(-w.right);
    if (aspect >= 1.5) expect(w.right).toBeCloseTo(TAN * WIDE);
    else {
      expect(w.right).toBeLessThan(TAN * WIDE);
      expect(w.top).toBeCloseTo(pictureWindow(1.5).top);
    }
  }
  expect(pictureWindow(1)).toEqual(pictureWindow(NARROWEST_ASPECT));
});

test('the canvas fills the window at normal screen shapes, with bars only beyond them', () => {
  for (const [w, h] of [[3440, 1440], [1920, 1080], [1512, 945], [1024, 768], [1280, 1024]] as const) {
    expect(fitFrame(w, h)).toEqual({ width: w, height: h });
  }
  expect(fitFrame(5120, 1440)).toEqual({ width: 3456, height: 1440 });
  expect(fitFrame(1000, 1600)).toEqual({ width: 1000, height: 800 });
});

test('the framing survives the temporal resolve jittering the camera', () => {
  const camera = cameraAt(2.4), framed = camera.projectionMatrix.clone();
  camera.setViewOffset(1920, 800, 0.25, -0.25, 1920, 800);
  // A quarter of a pixel of shift, and the framing still there.
  expect(camera.projectionMatrix.elements[5]).toBeCloseTo(framed.elements[5]!, 10);
  expect(camera.projectionMatrix.elements[9]! - framed.elements[9]!).toBeCloseTo(0.25 * (2 / 800), 6);
  camera.clearViewOffset();
  expect(camera.projectionMatrix.elements).toEqual(framed.elements);
});

test('the volcano and the staircase are whole in the widest picture', () => {
  for (const p of layoutDecor(130).filter((p) => p.id === 'volcano' || p.id === 'ruin')) {
    expect(groundHeight(p.x, p.z, d) + p.height).toBeLessThan(viewTopAt(d, p.z, WIDEST_ASPECT));
  }
});

test('the fish stay inside the picture at every shape for ten minutes', () => {
  // Small ones high up reach furthest into the corners.
  const little: FishSpec = { length: 0.035, cruise: 0.05, maxTurn: 2.5, depthBand: [0.45, 0.8] };
  const specs = [SPECIES.angelfish.spec, SPECIES.coralfish.spec, ...Array<FishSpec>(6).fill(little)];
  const decor = [...fishObstacles(layoutDecor(130)), ...reefObstacles(layoutReef(130), layoutRocks(130), d)];
  const sim = createFishSim(specs, d, decor, createRng(1));
  const cameras = [cameraAt(WIDEST_ASPECT), cameraAt(WIDE), cameraAt(NARROWEST_ASPECT)];
  const point = new THREE.Vector3();
  let outermost = 0;
  for (let i = 0; i < 36000; i++) {
    sim.step(1 / 60);
    if (i % 6) continue;
    sim.fish.forEach((f, k) => {
      const spec = specs[k]!, along = (Math.abs(Math.cos(f.yaw)) * spec.length) / 2, up = (spec.height ?? spec.length * 0.6) / 2;
      for (const camera of cameras) {
        for (const [dx, dy] of [[-along, up], [along, up], [-along, -up], [along, -up]] as const) {
          point.set(f.x + dx, f.y + dy, f.z).project(camera);
          outermost = Math.max(outermost, Math.abs(point.x), point.y);
        }
      }
    });
  }
  expect(outermost).toBeLessThan(1);
});
