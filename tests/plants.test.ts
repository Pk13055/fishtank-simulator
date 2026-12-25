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

/** The leaves of the geometry, each a list of rows from root to tip, each row its vertex indices. */
function leaves(geometry: ReturnType<typeof createPlantGeometry>): number[][][] {
  const bend = geometry.getAttribute('leafBend');
  const found: number[][][] = [];
  for (let i = 0, before = Infinity; i < bend.count; i++) {
    const share = bend.getW(i);
    if (share < before) found.push([[i]]);
    else if (share > before) found.at(-1)!.push([i]);
    else found.at(-1)!.at(-1)!.push(i);
    before = share;
  }
  return found;
}

// Fitting a clump into its cylinder by pressing vertices inward would crush its leaves into flat facets.
test.each([60, 95, 130] as const)('every leaf of the %i cm tank keeps its segment lengths, unsquashed', (size) => {
  const geometry = createPlantGeometry(layoutDecor(size).filter((p) => p.id === 'plant'), tankDims(size));
  const position = geometry.getAttribute('position'), bend = geometry.getAttribute('leafBend');
  let squashed = 0;
  for (const rows of leaves(geometry)) {
    for (let r = 1; r < rows.length; r++) {
      // The middle vertex of a row lies on the midrib, and `leafBend` is as long as one over the leaf's length.
      const from = rows[r - 1]![rows[r - 1]!.length >> 1]!, to = rows[r]![rows[r]!.length >> 1]!;
      const step = Math.hypot(position.getX(to) - position.getX(from), position.getY(to) - position.getY(from), position.getZ(to) - position.getZ(from));
      const meant = (bend.getW(to) - bend.getW(from)) / Math.hypot(bend.getX(from), bend.getY(from), bend.getZ(from));
      if (Math.abs(step / meant - 1) > 0.01) squashed++;
    }
  }
  expect(squashed).toBe(0);
});

test('a clump grows the same leaves whatever other clumps there are', () => {
  const clumps = layoutDecor(130).filter((p) => p.id === 'plant');
  const all = createPlantGeometry(clumps, tankDims(130)).getAttribute('position').array;
  const last = createPlantGeometry(clumps.slice(-1), tankDims(130)).getAttribute('position').array;
  expect(all.slice(-last.length)).toEqual(last);
});
