import { describe, expect, it } from 'vitest';
import { createScaleController, parseMode } from '../src/renderer/dynamicScale';
import { getQuality, SCALE_STEPS, tierFor } from '../src/renderer/quality';
import { limitQuality, MAX_SCENE_PIXELS, pictureSizes } from '../src/renderer/deviceLimits';

const vsynced = (ms: number) => (Math.max(1, Math.ceil((ms * 60) / 1000 - 1e-6)) * 1000) / 60;

describe('the ultra mode of the scale', () => {
  const make = (mode: 'ultra' | 'quality' | 'performance') =>
    createScaleController(getQuality('ultra').sceneScale, SCALE_STEPS, mode, 60);

  it.each([12, 40, 400, 2000])('holds full scale with %i ms frames', (ms) => {
    const controller = make('ultra');
    for (let i = 0; i < 2000; i++) expect(controller.frame(vsynced(ms))).toBe(1);
  });

  it('goes to full at once from a softened picture, and softens again only out of it', () => {
    const controller = make('quality');
    for (let i = 0; i < 300; i++) controller.frame(vsynced(8 + 22 * controller.scale ** 2));
    expect(controller.scale).toBeLessThan(1);
    controller.setMode('ultra');
    expect(controller.scale).toBe(1);
    for (let i = 0; i < 300; i++) controller.frame(50);
    expect(controller.scale).toBe(1);
    controller.restart();
    expect(controller.scale).toBe(1);
    controller.setMode('performance');
    // Now a machine bound by pixels.
    for (let i = 0; i < 300; i++) controller.frame(vsynced(8 + 22 * controller.scale ** 2));
    expect(controller.scale).toBeLessThan(1);
  });

  it('is taken from ?mode= and remembered like the others; quality stays the default', () => {
    expect(parseMode('ultra', null)).toBe('ultra');
    expect(parseMode(null, 'ultra')).toBe('ultra');
    expect(parseMode('quality', 'ultra')).toBe('quality');
    expect(parseMode(null, null)).toBe('quality');
  });

  it('draws the ultra tier whatever ?quality= says; the other modes draw the tier asked for', () => {
    expect(tierFor('ultra', 'low', false)).toBe('ultra');
    expect(tierFor('ultra', null, true)).toBe('ultra');
    expect(tierFor('quality', 'low', true)).toBe('low');
    expect(tierFor('performance', null, false)).toBe('low');
    expect(tierFor('quality', null, true)).toBe('high');
  });
});

describe('the ultra tier', () => {
  it('supersamples, filters sharply and sharpens what was seen to show', () => {
    expect(getQuality('ultra')).toMatchObject({ supersample: 1.5, anisotropy: 16, caustics: 2048, shadowMap: 4096, aoScale: 1, sideMirrorScale: 1 });
    for (const tier of ['low', 'high'] as const) expect(getQuality(tier)).toMatchObject({ supersample: 1, anisotropy: 0, caustics: 1024 });
  });
});

describe('device limits', () => {
  it('takes the screen ratio whole in ultra and caps it at 2 otherwise', () => {
    expect(pictureSizes(1000, 600, 3, 'ultra', 1.5, 16384)).toEqual({ pixelRatio: 3, supersample: 1.5 });
    expect(pictureSizes(1000, 600, 3, 'quality', 1, 16384)).toEqual({ pixelRatio: 2, supersample: 1 });
    expect(pictureSizes(1512, 945, 2, 'performance', 1, 8192)).toEqual({ pixelRatio: 2, supersample: 1 });
  });

  it.each([
    [3440, 1440, 1, 8192],
    [1512, 945, 2, 8192],
    [3440, 1440, 2, 8192],
    [2560, 1440, 2, 4096],
    [7680, 3200, 2, 16384],
    [3440, 1440, 1, 2048],
  ])('keeps every target of %i x %i at ratio %f within %i texels', (width, height, ratio, most) => {
    const { pixelRatio, supersample } = pictureSizes(width, height, ratio, 'ultra', 1.5, most);
    for (const side of [width, height]) expect(Math.floor(side * pixelRatio) * supersample).toBeLessThanOrEqual(most);
    expect(width * height * (pixelRatio * supersample) ** 2).toBeLessThanOrEqual(MAX_SCENE_PIXELS * 1.001);
    // Supersampling is given up before sharpness.
    if (supersample > 1) expect(pixelRatio).toBeCloseTo(ratio);
  });

  it('shrinks what a tier asks of a small device', () => {
    const q = limitQuality(getQuality('ultra'), 2048);
    expect(q).toMatchObject({ shadowMap: 2048, sunShadowMap: 2048, caustics: 2048, ripple: getQuality('ultra').ripple });
    expect(limitQuality(getQuality('ultra'), 16384)).toEqual(getQuality('ultra'));
  });
});
