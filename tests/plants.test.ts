import { expect, test } from 'vitest';
import { createPlantGeometry } from '../src/flora/plants';
import { groundHeight, layoutDecor } from '../src/sim/layout';
import { tankDims } from '../src/sim/tank';

test.each([60, 95, 130] as const)('every leaf of the %i cm tank stays in a clump’s cylinder, within the triangle cap', (size) => {
  const d = tankDims(size), clumps = layoutDecor(size).filter((p) => p.id === 'plant');
  const geometry = createPlantGeometry(clumps, d);
  expect(geometry.index!.count / 3).toBeLessThanOrEqual(15_000);
  const position = geometry.getAttribute('position');
  let strays = 0;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    if (!clumps.some((p) => Math.hypot(x - p.x, z - p.z) <= p.radius + 1e-6 && y <= groundHeight(p.x, p.z, d) + p.height + 1e-6)) strays++;
  }
  expect(strays).toBe(0);
});

test('the same clumps grow the same leaves', () => {
  const clumps = layoutDecor(130).filter((p) => p.id === 'plant');
  const positions = () => createPlantGeometry(clumps, tankDims(130)).getAttribute('position').array;
  expect(positions()).toEqual(positions());
});
