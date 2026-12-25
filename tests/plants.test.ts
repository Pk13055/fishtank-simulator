import { expect, test } from 'vitest';
import { createPlantGeometry } from '../src/flora/plants';
import { IDLE_REACH, STIR_REACH } from '../src/flora/sway';
import { isInStone } from '../src/sim/footprint';
import { groundHeight, layoutDecor, propBase } from '../src/sim/layout';
import { cameraFrame, tankDims, tankScale } from '../src/sim/tank';

test.each([60, 95, 130] as const)('every leaf of the %i cm tank stays in a clump’s cylinder, within the triangle cap', (size) => {
  const d = tankDims(size), decor = layoutDecor(size), clumps = decor.filter((p) => p.id === 'plant');
  // The whole layout, so that the leaves are those drawn, turned from the props.
  const geometry = createPlantGeometry(decor, d);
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
  const geometry = createPlantGeometry(layoutDecor(size), tankDims(size));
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

// A leaf that finds no way past a prop's stone is left out, without a word.
test.each([60, 95, 130] as const)('no clump of the %i cm tank loses most of its leaves to the props', (size) => {
  const d = tankDims(size), decor = layoutDecor(size), props = decor.filter((p) => p.id !== 'plant');
  for (const clump of decor.filter((p) => p.id === 'plant')) {
    const alone = leaves(createPlantGeometry([clump], d)).length;
    const among = leaves(createPlantGeometry([...props, clump], d)).length;
    expect(among, `the ${clump.plant} at ${clump.x.toFixed(3)}, ${clump.z.toFixed(3)}`).toBeGreaterThan(alone / 2);
  }
});

// How far a vertex goes is in `leafMotion`, as `sway.ts` reads it.
test.each([60, 95, 130] as const)('no leaf of the %i cm tank is in a prop’s stone, at rest or anywhere in its sway', (size) => {
  const d = tankDims(size), decor = layoutDecor(size), props = decor.filter((p) => p.id !== 'plant');
  const geometry = createPlantGeometry(decor, d);
  const position = geometry.getAttribute('position'), bend = geometry.getAttribute('leafBend'), motion = geometry.getAttribute('leafMotion');
  let inside = 0;
  for (let i = 0; i < position.count; i++) {
    const idle = motion.getX(i) * IDLE_REACH * tankScale(d) * bend.getW(i) ** 2;
    const stir = motion.getX(i) * STIR_REACH * (d.width / tankDims(130).width) * motion.getZ(i) * bend.getW(i) ** 2;
    const along = idle + stir;
    // The leaf's own sway moves x and z each on its own, so both can be at their ends at once; the stir pushes one way.
    const across = idle + stir * Math.SQRT1_2;
    const offsets = [[0, 0], [along, 0], [-along, 0], [0, along], [0, -along]];
    for (const dx of [-across, across]) for (const dz of [-across, across]) offsets.push([dx, dz]);
    for (const [dx, dz] of offsets) {
      if (props.some((p) => isInStone(p, d, position.getX(i) + dx!, position.getY(i), position.getZ(i) + dz!))) inside++;
    }
  }
  expect(inside).toBe(0);
});

/** Parts of the props that no leaf may hide, as boxes in the units of each model: [x, y, z] from and to. */
const IN_VIEW = [
  { id: 'ruin', what: 'lower steps', from: [-0.08, 0.02, 0.12], to: [0.3, 0.4, 0.45] },
  { id: 'ruin', what: 'arch opening', from: [-0.11, 0.62, -0.4], to: [-0.01, 0.86, -0.36] },
  { id: 'tiki', what: 'face', from: [-0.09, 0.56, 0.08], to: [0.09, 0.9, 0.14] },
  { id: 'chest', what: 'mouth', from: [-0.35, 0.3, -0.1], to: [0.35, 0.5, 0.2] },
] as const;

test.each([60, 95, 130] as const)('no leaf of the %i cm tank stands before the steps, the arch, the face or the chest', (size) => {
  const d = tankDims(size), decor = layoutDecor(size), camera = cameraFrame(d);
  const position = createPlantGeometry(decor, d).getAttribute('position');
  /** Where the camera sees a world point, and how far in front of the camera it is. */
  const seen = (x: number, y: number, z: number) => [x / (camera.z - z), (y - camera.y) / (camera.z - z), camera.z - z] as const;
  for (const { id, what, from, to } of IN_VIEW) {
    const p = decor.find((q) => q.id === id);
    if (!p) continue;
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((c) => {
      const [x, y, z] = [0, 1, 2].map((a) => (c & (1 << a) ? to[a]! : from[a]!) * p.height) as [number, number, number];
      return seen(p.x + x * Math.cos(p.rotY) + z * Math.sin(p.rotY), propBase(p, d) + y, p.z + z * Math.cos(p.rotY) - x * Math.sin(p.rotY));
    });
    const [left, right] = [Math.min(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[0]))];
    const [bottom, top] = [Math.min(...corners.map((c) => c[1])), Math.max(...corners.map((c) => c[1]))];
    const near = Math.min(...corners.map((c) => c[2]));
    let hiding = 0;
    for (let i = 0; i < position.count; i++) {
      const [u, v, away] = seen(position.getX(i), position.getY(i), position.getZ(i));
      if (away < near && u > left && u < right && v > bottom && v < top) hiding++;
    }
    expect(hiding, what).toBe(0);
  }
});
