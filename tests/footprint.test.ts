import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { expect, test } from 'vitest';
import { FOOTPRINT_CELLS, FOOTPRINTS } from '../src/sim/footprints';

// The footprints are written from the models by `tools/footprints.mjs`; a model rebuilt without them shows here.
test.each(['volcano', 'chest', 'ruin', 'tiki'] as const)('the %s’s footprint covers every vertex of its model', async (name) => {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const document = await io.read(`public/assets/${name}.glb`);
  const { half, heights } = FOOTPRINTS[name];
  let outside = 0, vertices = 0;
  for (const node of document.getRoot().listNodes()) {
    const m = node.getWorldMatrix();
    for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
      const position = primitive.getAttribute('POSITION')!;
      for (let i = 0; i < position.getCount(); i++) {
        const [x, y, z] = position.getElement(i, [0, 0, 0]) as [number, number, number];
        const [wx, wy, wz] = [0, 1, 2].map((r) => m[r]! * x + m[r + 4]! * y + m[r + 8]! * z + m[r + 12]!) as [number, number, number];
        const column = Math.floor(((wx + half) / (2 * half)) * FOOTPRINT_CELLS), row = Math.floor(((wz + half) / (2 * half)) * FOOTPRINT_CELLS);
        vertices++;
        if (!(wy <= heights[row * FOOTPRINT_CELLS + column]! / 99 + 0.02)) outside++;
      }
    }
  }
  expect(vertices).toBeGreaterThan(100);
  expect(outside).toBe(0);
});
