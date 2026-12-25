import { expect, test } from 'vitest';
import { getQuality, pickTier } from '../src/renderer/quality';

test('tiers follow AGENTS.md section 11', () => {
  expect(getQuality('high')).toMatchObject({ sceneScale: { min: 0.5, start: 1, max: 1 }, shadowMap: 2048, ripple: 256, shaftSteps: 16, aoScale: 0.5, sideMirrors: true });
  expect(getQuality('low')).toMatchObject({ sceneScale: { min: 0.5, start: 0.67, max: 0.67 }, shadowMap: 1024, ripple: 128, shaftSteps: 0, aoScale: 0, sideMirrors: false });
  expect(getQuality('ultra')).toMatchObject({ shadowMap: 4096, ripple: 512, shaftSteps: 32, aoScale: 1 });
});

test('low draws no shafts, ambient occlusion or bloom', () => {
  expect(getQuality('low')).toMatchObject({ shaftSteps: 0, aoScale: 0, bloomScale: 0 });
});

test('the sun has its own shadow map size', () => {
  expect(getQuality('low').sunShadowMap).toBe(512);
  expect(getQuality('high').sunShadowMap).toBe(1024);
  expect(getQuality('ultra').sunShadowMap).toBe(2048);
});

test('side mirrors are at half resolution on high', () => {
  expect(getQuality('high').sideMirrorScale).toBe(0.5);
  expect(getQuality('ultra').sideMirrorScale).toBe(1);
});

test('surface mirror is reduced on low only', () => {
  expect(getQuality('low').surfaceMirrorScale).toBe(0.5);
  expect(getQuality('high').surfaceMirrorScale).toBe(1);
  expect(getQuality('ultra').surfaceMirrorScale).toBe(1);
});

test('fallback backend starts low; unknown values use the default', () => {
  expect(pickTier(null, true)).toBe('high');
  expect(pickTier(null, false)).toBe('low');
  expect(pickTier('ultra', false)).toBe('ultra');
  expect(pickTier('banana', true)).toBe('high');
  expect(pickTier('banana', false)).toBe('low');
  expect(pickTier('toString', true)).toBe('high');
});
