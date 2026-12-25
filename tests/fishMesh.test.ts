import * as THREE from 'three/webgpu';
import { expect, test } from 'vitest';
import { SWIM_PHASE_PERIOD } from '../src/fish/fishMaterial';
import { createFishMesh } from '../src/fish/fishMesh';
import { SPECIES, type Species } from '../src/fish/species';
import type { FishState } from '../src/sim/fishMotion';
import { tankDims } from '../src/sim/tank';
import { LAYER_FULL_DETAIL, LAYER_LIGHT_DETAIL, LAYER_UNRESOLVED_FULL_DETAIL } from '../src/water/mirrors';
import { createWaterTint } from '../src/water/waterTint';

/** A stand-in for a loaded fish: a skin and a pectoral with their light versions, and a streamer without one. */
function model(): THREE.Group {
  const group = new THREE.Group();
  const material = (name: string, transparent = false) => {
    const one = new THREE.MeshStandardMaterial({ map: new THREE.Texture(), transparent });
    one.name = `fish_${name}`;
    return one;
  };
  const skin = material('skin'), fin = material('fin', true), streamer = material('streamer');
  for (const [name, used] of [
    ['body', skin], ['body_far', skin], ['pectorals', fin], ['pectorals_far', fin], ['streamer', streamer],
  ] as const) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 0.6, 0.2), used);
    mesh.name = `fish_${name}`;
    group.add(mesh);
  }
  return group;
}

const state = (x: number, y: number, z: number): FishState => ({
  x, y, z, yaw: 0, pitch: 0, speed: 0, swimPhase: 0, bend: 0, beat: 1, finPhase: 0, stroke: 1, brake: 0, scale: 1,
});
const water = () => createWaterTint(tankDims(130));
const build = (count: number, first = 0) => createFishMesh(model(), SPECIES.coralfish, count, water(), first);
const parts = (mesh: ReturnType<typeof build>) =>
  Object.fromEntries((mesh.object.children as THREE.Mesh[]).map((part) => [part.name.slice('fish_'.length), part]));
const layers = (mesh: THREE.Mesh) => Array.from({ length: 32 }, (_, i) => i).filter((i) => mesh.layers.mask & (1 << i));

test('one instanced mesh draws its own `count` fish of the simulation', () => {
  const fish = build(3, 2);
  const states = Array.from({ length: 6 }, (_, i) => state(i / 10, 0.2, 0));
  fish.write(states, states, 1);
  for (const part of Object.values(parts(fish))) {
    expect((part as THREE.Mesh & { count: number }).count).toBe(3);
    const pose = part.geometry.getAttribute('fishPose');
    expect([0, 1, 2].map((i) => pose.getX(i))).toEqual([2, 3, 4].map((i) => Math.fround(i / 10)));
  }
});

test('each fish is drawn at its own size, with its own fins and tail, this frame and the last', () => {
  const fish = build(2);
  const before = [state(0, 0.2, 0), state(0.1, 0.2, 0)];
  const now = [
    { ...before[0]!, scale: 0.9, beat: 0.5, finPhase: 200, stroke: 1.2, brake: 0.4 },
    { ...before[1]!, scale: 1.1 },
  ];
  fish.write(before, before, 1);
  fish.write(now, before, 1);
  const { body } = parts(fish);
  const at = (name: string, i: number) => {
    const attribute = body!.geometry.getAttribute(name);
    return [attribute.getX(i), attribute.getY(i), attribute.getZ(i), attribute.getW(i)];
  };
  const length = SPECIES.coralfish.spec.length;
  expect(at('fishShape', 0)[3]).toBeCloseTo(0.9 * length);
  expect(at('fishShape', 1)[3]).toBeCloseTo(1.1 * length);
  const [beat, finPhase, stroke, brake] = at('fishFin', 0);
  expect(beat).toBeCloseTo(0.5);
  // Wrapped, so that 32-bit floats keep its fraction.
  expect(finPhase).toBeCloseTo(200 % SWIM_PHASE_PERIOD, 4);
  expect(stroke).toBeCloseTo(1.2);
  expect(brake).toBeCloseTo(0.4);
  expect(at('fishFinPrevious', 0)).toEqual([1, 0, 1, 0]);
});

test('the bounds grow with the swim: a species that sweeps wider reaches farther', () => {
  const wide = { ...SPECIES.coralfish, wave: { ...SPECIES.coralfish.wave, swing: 0.08, fan: 0.04, rudder: 0.2 } };
  const radius = (species: Species) => {
    const fish = createFishMesh(model(), species, 1, water());
    fish.write([state(0, 0.3, 0)], [state(0, 0.3, 0)], 1);
    return parts(fish).body!.geometry.boundingSphere!.radius;
  };
  expect(radius(wide)).toBeGreaterThan(radius(SPECIES.coralfish) + 0.15 * SPECIES.coralfish.spec.length);
});

test('the light parts stand in for the full ones in the mirrors and shadows', () => {
  const { body, body_far, pectorals, pectorals_far, streamer } = parts(build(1));
  expect(layers(body!)).toEqual([LAYER_FULL_DETAIL]);
  expect(body!.castShadow).toBe(false);
  expect(layers(body_far!)).toEqual([LAYER_LIGHT_DETAIL]);
  expect(body_far!.castShadow).toBe(true);
  expect(body_far!.material).toBe(body!.material);
  expect(layers(pectorals!)).toEqual([LAYER_UNRESOLVED_FULL_DETAIL]);
  expect(layers(pectorals_far!)).toEqual([LAYER_LIGHT_DETAIL]);
  expect(pectorals_far!.castShadow).toBe(false);
  // Without a light version it is drawn everywhere, as it is.
  expect(layers(streamer!)).toEqual([0]);
  expect(streamer!.castShadow).toBe(true);
});

test('the bounds hold every fish, where it is and where it was, with its pennant', () => {
  const fish = build(2);
  const before = [state(-0.4, 0.1, -0.1), state(0.3, 0.5, 0.2)];
  const now = [state(-0.3, 0.15, -0.1), state(0.45, 0.55, 0.2)];
  fish.write(before, before, 1);
  fish.write(now, before, 1);
  const reach = SPECIES.coralfish.spec.length * 0.9;
  for (const part of Object.values(parts(fish))) {
    expect(part.frustumCulled).toBe(true);
    const sphere = part.geometry.boundingSphere!;
    for (const f of [...before, ...now]) {
      expect(sphere.center.distanceTo(new THREE.Vector3(f.x, f.y, f.z)) + reach).toBeLessThanOrEqual(sphere.radius);
    }
    // And not the whole tank and more, or nothing would ever be culled.
    expect(sphere.radius).toBeLessThan(0.75);
  }
});

test('a fish that has not been placed yet is never culled, so that its shaders are compiled while loading', () => {
  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.05, 10);
  camera.position.set(0, 0.3, 1);
  camera.updateMatrixWorld();
  const view = new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
  );
  for (const part of Object.values(parts(build(1)))) expect(view.intersectsObject(part)).toBe(true);
});
