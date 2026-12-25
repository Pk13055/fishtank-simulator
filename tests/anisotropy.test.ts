import * as THREE from 'three/webgpu';
import { expect, it } from 'vitest';
import { setAnisotropy } from '../src/renderer/anisotropy';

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
