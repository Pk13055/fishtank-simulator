import { readFileSync } from 'node:fs';
import { getBounds, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { expect, test } from 'vitest';
import { SPECIES } from '../src/fish/species';

/** The most triangles of the full and light models and the most bytes of the file, which the shoal's count and the frame's budget set. */
const CAPS = {
  cardinalfish: { full: 6000, light: 1500, bytes: 1_500_000 },
  fusilier: { full: 18_000, light: 5000, bytes: 3_000_000 },
  puffer: { full: 14_000, light: 4000, bytes: 2_500_000 },
  wrasse: { full: 18_000, light: 5000, bytes: 2_500_000 },
} satisfies Record<'cardinalfish' | 'fusilier' | 'puffer' | 'wrasse', { full: number; light: number; bytes: number }>;

type Gltf = {
  nodes: { name: string; mesh?: number }[];
  meshes: { primitives: { indices: number; material: number }[] }[];
  accessors: { count: number }[];
  materials: { name: string }[];
};

/** The JSON chunk of a .glb, which holds the counts and names even when the buffers are compressed. */
function readGltf(glb: Buffer): Gltf {
  return JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString()) as Gltf;
}

for (const name of Object.keys(CAPS) as (keyof typeof CAPS)[]) {
  test(`${name}: within its triangle and download caps, with a light copy of every part`, () => {
    const glb = readFileSync(`public/assets/${SPECIES[name].asset}.glb`);
    const gltf = readGltf(glb);
    const parts = gltf.nodes.filter((node) => node.mesh !== undefined);
    const triangles = (light: boolean) =>
      parts
        .filter((part) => part.name.endsWith('_far') === light)
        .flatMap((part) => gltf.meshes[part.mesh!]!.primitives)
        .reduce((sum, primitive) => sum + gltf.accessors[primitive.indices]!.count / 3, 0);

    expect(glb.length).toBeLessThanOrEqual(CAPS[name].bytes);
    expect(triangles(false)).toBeLessThanOrEqual(CAPS[name].full);
    expect(triangles(true)).toBeLessThanOrEqual(CAPS[name].light);
    const names = parts.map((part) => part.name);
    for (const full of names.filter((part) => !part.endsWith('_far'))) expect(names).toContain(`${full}_far`);
    // The fish's shaders are chosen by the end of each material's name.
    for (const material of gltf.materials) expect(material.name).toMatch(/_(skin|eye|fin|veil)$/);
  });
}

for (const name of Object.keys(CAPS) as (keyof typeof CAPS)[]) {
  test(`${name}: 1 unit long, with KTX2 textures`, async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    const document = await io.read(`public/assets/${SPECIES[name].asset}.glb`);
    const { min, max } = getBounds(document.getRoot().listScenes()[0]!);
    expect(max[0] - min[0]).toBeCloseTo(1, 2);
    for (const texture of document.getRoot().listTextures()) expect(texture.getMimeType()).toBe('image/ktx2');
  });
}
