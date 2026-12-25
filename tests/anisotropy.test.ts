import * as THREE from 'three/webgpu';
import { expect, it } from 'vitest';
import { readGravelModel } from '../src/decor/gravel';
import { filterTextures, setAnisotropy } from '../src/renderer/anisotropy';
import { getQuality } from '../src/renderer/quality';

it('filters every texture of the models as asked, and puts each back as it was loaded', () => {
  const colour = new THREE.Texture(), normal = new THREE.Texture(), leaf = new THREE.Texture();
  colour.anisotropy = 8;
  const model = new THREE.Group().add(
    new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ map: colour, normalMap: normal })),
  );
  const versions = () => [colour, normal, leaf].map((texture) => texture.version);
  const loaded = versions();

  setAnisotropy([model], [leaf], 0);
  expect(versions()).toEqual(loaded); // nothing to upload again
  setAnisotropy([model], [leaf], 16);
  expect([colour, normal, leaf].map((texture) => texture.anisotropy)).toEqual([16, 16, 16]);
  expect(versions()).toEqual(loaded.map((version) => version + 1));
  setAnisotropy([model], [leaf], 16);
  expect(versions()).toEqual(loaded.map((version) => version + 1));
  setAnisotropy([model], [leaf], 0);
  expect([colour, normal, leaf].map((texture) => texture.anisotropy)).toEqual([8, 1, 1]);
});

/** A model with the meshes `readGravelModel` looks for, the bed's two with their textures as loaded. */
function fakeGravel() {
  const textures: THREE.Texture[] = [];
  const texture = () => textures[textures.push(new THREE.Texture()) - 1]!;
  const model = new THREE.Group();
  const add = (name: string, material = new THREE.MeshStandardMaterial()) => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    mesh.name = name;
    model.add(mesh);
  };
  for (const name of ['gravel_pebbles', 'gravel_rubble']) {
    add(name, new THREE.MeshStandardMaterial({ map: texture(), normalMap: texture(), aoMap: texture() }));
  }
  for (let i = 0; i < 16; i++) for (const kind of ['pebble', 'stone']) add(`gravel_${kind}_${i}`);
  return { model, textures };
}

it.each(['low', 'high', 'ultra'] as const)('%s: the floor stays filtered for its grazing view when the tank is shown after its build', (tier) => {
  const gravel = fakeGravel(), other = new THREE.Texture(), leaf = new THREE.Texture();
  const prop = new THREE.Group().add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ map: other })));
  const floor = () => gravel.textures.map((texture) => texture.anisotropy);
  const show = () => filterTextures([prop, gravel.model], gravel.model, [leaf], getQuality(tier));

  // The stage's order: it filters, the tank reads the gravel while it is built, and the switcher shows it.
  show();
  readGravelModel(gravel.model);
  const uploads = () => gravel.textures.map((texture) => texture.version);
  const built = uploads();
  show();

  const expected = getQuality(tier).floorAnisotropy;
  expect(expected).toBeGreaterThanOrEqual(8);
  expect(floor()).toEqual(floor().map(() => expected));
  expect(uploads()).toEqual(built); // nothing uploaded again
  expect(other.anisotropy).toBe(getQuality(tier).anisotropy || 1);
});
