// node tools/unpack-glb.mjs <in.glb> <out dir>
// Undoes the packing of a shipped model so that Blender can read it: writes `<name>.glb` with plain float
// geometry and no textures, and each material's textures beside it as `<name>.<material>.<slot>.ktx2`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';

const [input, out] = process.argv.slice(2);
const name = basename(input, '.glb');
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const document = await io.read(input);
mkdirSync(out, { recursive: true });
for (const material of document.getRoot().listMaterials()) {
  const slots = { base: material.getBaseColorTexture(), normal: material.getNormalTexture(), data: material.getOcclusionTexture() };
  for (const [slot, texture] of Object.entries(slots)) {
    if (texture) writeFileSync(join(out, `${name}.${material.getName()}.${slot}.ktx2`), texture.getImage());
  }
}
await document.transform(dequantize());
for (const texture of document.getRoot().listTextures()) texture.dispose();
for (const extension of document.getRoot().listExtensionsUsed()) {
  if (['EXT_meshopt_compression', 'KHR_texture_basisu', 'KHR_mesh_quantization'].includes(extension.extensionName)) extension.dispose();
}
await io.write(join(out, `${name}.glb`), document);
