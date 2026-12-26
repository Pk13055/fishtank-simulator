import * as THREE from 'three/webgpu';
import { expect, test } from 'vitest';
import { createPelletMesh } from '../src/food/pelletMesh';
import { createFood } from '../src/sim/food';
import { createRng } from '../src/sim/rng';
import { TANK } from '../src/sim/tank';

const DT = 1 / 60;
const make = () => ({ mesh: createPelletMesh(), food: createFood(TANK, createRng(1), () => 0.03) });
const at = (mesh: THREE.Mesh, name: string, i: number) => {
  const a = mesh.geometry.getAttribute(name);
  return [a.getX(i), a.getY(i), a.getZ(i), a.getW(i)];
};

test('a pellet is drawn between its last two steps, with its place in the last frame beside it', () => {
  const { mesh, food } = make();
  food.drop(0, 0);
  food.step(DT);
  mesh.write(food, 0);
  const first = at(mesh.object, 'pelletPlace', 0);
  const p = food.pellets[0]!;
  expect(first[1]).toBeCloseTo(p.beforeY, 5);
  expect(first[3]).toBeCloseTo(p.size, 6);
  food.step(DT);
  mesh.write(food, 0.5);
  expect(at(mesh.object, 'pelletPlace', 0)[1]).toBeCloseTo((p.beforeY + p.y) / 2, 5);
  expect(at(mesh.object, 'pelletPlacePrevious', 0)).toEqual(first);
});

test('an empty place is drawn at no size, and one taken anew has not flown there from its old one', () => {
  const { mesh, food } = make();
  mesh.write(food, 1);
  expect(at(mesh.object, 'pelletPlace', 0)[3]).toBe(0);
  food.drop(0.3, 0);
  mesh.write(food, 1);
  expect(at(mesh.object, 'pelletPlacePrevious', 0)).toEqual(at(mesh.object, 'pelletPlace', 0));
  for (let i = 0; i < 8; i++) food.eat(i);
  food.drop(-0.3, 0);
  mesh.write(food, 1);
  const [x] = at(mesh.object, 'pelletPlace', 0);
  expect(x).toBeLessThan(-0.2);
  expect(at(mesh.object, 'pelletPlacePrevious', 0)[0]).toBe(x);
});

test('it is there to be compiled while loading, before there is any food, in every view', () => {
  const { mesh } = make();
  expect(mesh.object.visible).toBe(true);
  expect(mesh.object.frustumCulled).toBe(false);
  expect(mesh.object.castShadow).toBe(true);
  // On the layer the mirrors and the shadows see too.
  expect(mesh.object.layers.mask).toBe(1);
});
