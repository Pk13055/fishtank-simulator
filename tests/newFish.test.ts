import { readFileSync } from 'node:fs';
import { getBounds, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { expect, test } from 'vitest';
import { SPECIES, type SpeciesName } from '../src/fish/species';
import { groundHeight } from '../src/sim/layout';
import { away, d, decor, DT, make, of, onScreen, run, sightThrough } from './wholeCast';

/** The most triangles of the full and light models and the most bytes of the file, which the shoal's count and the frame's budget set. */
const CAPS = {
  cardinalfish: { full: 6000, light: 1500, bytes: 1_500_000 },
  fusilier: { full: 18_000, light: 5000, bytes: 3_000_000 },
  puffer: { full: 14_000, light: 4000, bytes: 2_500_000 },
  wrasse: { full: 18_000, light: 5000, bytes: 2_500_000 },
  lionfish: { full: 26_000, light: 7000, bytes: 4_000_000 },
} satisfies Partial<Record<SpeciesName, { full: number; light: number; bytes: number }>>;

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
    for (const material of gltf.materials) expect(material.name).toMatch(/_(skin|eye|fin|veil|ray|web)$/);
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

test('the lionfish keeps its long spines and fans out of the glass, the gravel and the decor', () => {
  const { length, height, rearReach } = SPECIES.lionfish.spec;
  // The model's farthest tip in plan and its lowest ray, in lengths (`lionfish.py` prints them), and the fans'
  // ripple and flare at their widest.
  const ripple = SPECIES.lionfish.wave.plume.fan * 1.55 + SPECIES.lionfish.wave.plume.flare;
  const inPlan = 0.517 * length, below = 0.445 * length;
  expect(rearReach).toBeGreaterThanOrEqual(inPlan);
  expect(height / 2).toBeGreaterThanOrEqual(below);
  const [k] = of('lionfish');
  let wall = Infinity, gravel = Infinity, ornament = Infinity;
  for (const seed of [1, 2, 3]) {
    const sim = make(seed);
    for (let step = 0; step < 600 / DT; step++) {
      sim.step(DT);
      if (step % 30) continue;
      const f = sim.fish[k!]!;
      wall = Math.min(wall, d.width / 2 - Math.abs(f.x) - inPlan, d.depth / 2 - Math.abs(f.z) - inPlan);
      gravel = Math.min(gravel, f.y - below - groundHeight(f.x, f.z, d));
      for (const thing of decor) {
        // Plants' stems give way among the rays, as they do among other fish.
        if (thing.id !== 'plant' && f.y - below < thing.height)
          ornament = Math.min(ornament, Math.hypot(f.x - thing.x, f.z - thing.z) - thing.radius - inPlan);
      }
    }
  }
  // A ripple is out on the thin tips for a moment only, so they may come this close but no closer.
  expect(wall).toBeGreaterThan(0);
  expect(gravel).toBeGreaterThan(0);
  expect(ornament).toBeGreaterThan(-ripple * length * 0.25);
}, 180_000);

test('a swipe past the lionfish makes it flare its fins for a moment, and nothing more', () => {
  const [k] = of('lionfish');
  const swiped = make(1), watched = make(1);
  run(swiped, 20, away);
  run(watched, 20, away);
  // The cursor comes to rest by it in both, and in one it is swiped across.
  const { x, y } = onScreen(swiped.fish[k!]!);
  const sight = () => sightThrough(x, y);
  run(swiped, 0.5, sight);
  run(watched, 0.5, sight);
  let flared = 0, apart = 0;
  run(swiped, 1.5, (t) => sightThrough(x + (t < 0.4 ? 0.3 * Math.sin((t / 0.4) * 2 * Math.PI) : 0), y), () => (flared = Math.max(flared, swiped.fish[k!]!.brake)));
  run(watched, 1.5, sight);
  const a = swiped.fish[k!]!, b = watched.fish[k!]!;
  apart = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  expect(flared).toBeGreaterThan(0.6);
  expect(b.brake).toBeLessThan(0.2);
  expect(apart).toBeLessThan(0.003);
  // It settles again.
  run(swiped, 4, away);
  expect(a.brake).toBeLessThan(0.1);
});
