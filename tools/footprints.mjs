// Writes src/sim/footprints.ts: how high the stone of each prop model stands over each spot of the floor it
// covers, which the plants grow around. Run after rebuilding a prop: node tools/footprints.mjs
import { writeFile } from 'node:fs/promises';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

const CELLS = 40;
const PROPS = ['volcano', 'chest', 'ruin', 'tiki'];

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

const entries = [];
for (const name of PROPS) {
  const document = await io.read(`public/assets/${name}.glb`);
  const triangles = [];
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute('POSITION');
      const index = primitive.getIndices();
      const at = (i) => {
        const [x, y, z] = position.getElement(index.getScalar(i), []);
        return [0, 1, 2].map((r) => m[r] * x + m[r + 4] * y + m[r + 8] * z + m[r + 12]);
      };
      for (let i = 0; i < index.getCount(); i += 3) triangles.push([at(i), at(i + 1), at(i + 2)]);
    }
  }
  const half = Math.max(...triangles.flat().map(([x, , z]) => Math.max(Math.abs(x), Math.abs(z)))) + 1e-3;
  const heights = new Array(CELLS * CELLS).fill(0);
  const cell = (2 * half) / CELLS;
  for (const [a, b, c] of triangles) {
    const longest = Math.max(...[[a, b], [b, c], [c, a]].map(([p, q]) => Math.hypot(p[0] - q[0], p[2] - q[2])));
    const steps = Math.max(1, Math.ceil(longest / (cell / 3)));
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps - i; j++) {
        const [u, v] = [i / steps, j / steps];
        const [x, y, z] = [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * u + (c[k] - a[k]) * v);
        const at = Math.floor((z + half) / cell) * CELLS + Math.floor((x + half) / cell);
        heights[at] = Math.max(heights[at], Math.min(99, Math.ceil(y * 99)));
      }
    }
  }
  const rows = Array.from({ length: CELLS }, (_, i) => `    ${heights.slice(i * CELLS, (i + 1) * CELLS).join(', ')},`);
  entries.push(`  ${name}: {\n    half: ${half.toFixed(4)},\n    heights: [\n${rows.join('\n')}\n    ],\n  },`);
}

await writeFile(
  'src/sim/footprints.ts',
  `// Made by tools/footprints.mjs from the prop models; do not edit.

/** Cells along each side of a footprint. */
export const FOOTPRINT_CELLS = ${CELLS};

/**
 * Per prop, in the units of its model (1 high, standing on the origin): the square from -\`half\` to \`half\` in x
 * and z it is measured over, and row by row from -z the height of its stone in each cell, in 99ths.
 */
export const FOOTPRINTS = {
${entries.join('\n')}
} as const;
`,
);
