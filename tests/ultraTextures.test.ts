import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { applyUltraTextures, loadUltraTextures, ULTRA_TEXTURES, ultraPath, type UltraFile } from '../src/renderer/ultraTextures';
import { SPECIES } from '../src/fish/species';

const file = (model: string, material: string, slot: UltraFile['slot']): UltraFile => ({ model, material, slot });
const texture = (size = 2048) => {
  const one = new THREE.Texture();
  one.image = { width: size, height: size };
  return one;
};
const loader = (load: (url: string) => Promise<THREE.Texture>) => ({ load, dispose: vi.fn() });

describe('loading', () => {
  const files = [file('volcano', 'volcano', 'normal'), file('ruin', 'ruin', 'base')];

  it('fetches each file once, says how far it has got, and frees its loader', async () => {
    const asked: string[] = [];
    const from = loader(async (url) => (asked.push(url), texture()));
    const shares: number[] = [];
    const loaded = await loadUltraTextures(files, () => from, 8192, (share) => shares.push(share));
    expect(asked).toEqual(['assets/ultra/volcano.volcano.normal.ktx2', 'assets/ultra/ruin.ruin.base.ktx2']);
    expect(loaded.map((one) => one.file)).toEqual(files);
    expect(shares).toEqual([0.5, 1]);
    expect(from.dispose).toHaveBeenCalledOnce();
  });

  it('leaves out, quietly, a file that fails, one larger than the device holds and one that never comes', async () => {
    vi.useFakeTimers();
    const large = texture(16384);
    const freed = vi.spyOn(large, 'dispose');
    const many = [...files, file('tiki', 'tiki', 'normal'), file('chest', 'chest', 'normal')];
    const from = loader((url) => {
      if (url.includes('volcano')) return Promise.reject(new Error('404'));
      if (url.includes('ruin')) return Promise.resolve(large);
      if (url.includes('tiki')) return new Promise(() => {});
      return Promise.resolve(texture());
    });
    const loading = loadUltraTextures(many, () => from, 8192, () => {});
    await vi.runAllTimersAsync();
    expect((await loading).map((one) => one.file.model)).toEqual(['chest']);
    expect(freed).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('is given up at once when the signal says, freeing what has come and what comes later', async () => {
    const early = texture(), late = texture();
    const freed = [vi.spyOn(early, 'dispose'), vi.spyOn(late, 'dispose')];
    let arrive: (texture: THREE.Texture) => void = () => {};
    const from = loader((url) => (url.includes('volcano') ? Promise.resolve(early) : new Promise((done) => (arrive = done))));
    const cancel = new AbortController();
    const shares: number[] = [];
    const loading = loadUltraTextures(files, () => from, 8192, (share) => shares.push(share), cancel.signal);
    await new Promise((done) => setTimeout(done));
    cancel.abort();
    expect(await loading).toEqual([]);
    expect(freed[0]).toHaveBeenCalledOnce();
    // The loader is kept until its work is over.
    expect(from.dispose).not.toHaveBeenCalled();
    arrive(late);
    await new Promise((done) => setTimeout(done));
    expect(freed[1]).toHaveBeenCalledOnce();
    expect(from.dispose).toHaveBeenCalledOnce();
  });

  it('asks for nothing, and makes no loader, when there is nothing to load', async () => {
    const make = vi.fn();
    expect(await loadUltraTextures([], make, 8192, () => {})).toEqual([]);
    expect(make).not.toHaveBeenCalled();
  });
});

describe('putting them on the models', () => {
  function model() {
    const colour = texture(), normal = texture(), data = texture();
    normal.wrapS = THREE.RepeatWrapping;
    normal.channel = 1;
    const stone = new THREE.MeshStandardMaterial({ map: colour, normalMap: normal, aoMap: data, roughnessMap: data });
    stone.name = 'stone';
    const mantle = new THREE.MeshStandardMaterial({ map: colour });
    mantle.name = 'mantle';
    const root = new THREE.Group().add(
      new THREE.Mesh(new THREE.BufferGeometry(), stone),
      new THREE.Mesh(new THREE.BufferGeometry(), mantle),
    );
    return { root, stone, mantle, colour, normal, data };
  }

  it('in every place the texture they stand for is used, sampled as it was, and put back after', () => {
    const { root, stone, mantle, colour, normal, data } = model();
    const sharp = { normal: texture(), data: texture(), base: texture() };
    const applied = applyUltraTextures(
      { rock: root },
      [
        { file: file('rock', 'stone', 'normal'), texture: sharp.normal },
        { file: file('rock', 'stone', 'data'), texture: sharp.data },
        { file: file('rock', 'stone', 'base'), texture: sharp.base },
      ],
    );
    expect([stone.normalMap, stone.aoMap, stone.roughnessMap, stone.map, mantle.map]).toEqual([
      sharp.normal, sharp.data, sharp.data, sharp.base, sharp.base,
    ]);
    expect([sharp.normal.wrapS, sharp.normal.channel]).toEqual([THREE.RepeatWrapping, 1]);
    applied.restore();
    expect([stone.normalMap, stone.aoMap, stone.roughnessMap, stone.map, mantle.map]).toEqual([normal, data, data, colour, colour]);
  });

  it('frees them with the tank, also those that found no place', () => {
    const { root, stone, normal } = model();
    const used = texture(), lost = texture();
    const freed = [vi.spyOn(used, 'dispose'), vi.spyOn(lost, 'dispose')];
    const applied = applyUltraTextures({ rock: root }, [
      { file: file('rock', 'stone', 'normal'), texture: used },
      { file: file('rock', 'gone', 'normal'), texture: lost },
    ]);
    applied.restore();
    expect(stone.normalMap).toBe(normal);
    applied.dispose();
    for (const one of freed) expect(one).toHaveBeenCalledOnce();
  });
});

describe('the files listed', () => {
  const PROPERTY = { base: 'baseColorTexture', normal: 'normalTexture', data: 'occlusionTexture' } as const;

  it.each(ULTRA_TEXTURES.map((one) => [ultraPath(one), one] as const))('%s is there and has its place in the model', (path, one) => {
    const glb = readFileSync(`public/assets/${one.model}.glb`);
    const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString()) as {
      materials: { name: string; pbrMetallicRoughness?: object; normalTexture?: object; occlusionTexture?: object }[];
    };
    const material = json.materials.find((m) => m.name === one.material)!;
    expect({ ...material, ...material.pbrMetallicRoughness }).toHaveProperty(PROPERTY[one.slot]);
    expect(existsSync(`public/${path}`)).toBe(true);
    const file = readFileSync(`public/${path}`);
    expect(file.subarray(1, 7).toString()).toBe('KTX 20');
    const [width, height, levels] = [file.readUInt32LE(20), file.readUInt32LE(24), file.readUInt32LE(40)];
    expect([width % 4, height % 4]).toEqual([0, 0]);
    expect(Math.max(width, height)).toBeLessThanOrEqual(4096);
    expect(levels).toBe(Math.floor(Math.log2(Math.max(width, height))) + 1);
  });

  it('names only models the game loads', () => {
    const models = ['gravel', 'volcano', 'chest', 'ruin', 'tiki', 'reef', 'snail', 'batstar', ...Object.values(SPECIES).flatMap((one) => one.asset ?? [])];
    for (const one of ULTRA_TEXTURES) expect(models).toContain(one.model);
  });
});
