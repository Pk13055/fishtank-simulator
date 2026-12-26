import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getQuality, SCALE_STEPS } from '../src/renderer/quality';
import { blurTaps } from '../src/renderer/shaftBlur';

const RADIUS = getQuality('high').shaftBlur;

/** What the blur leaves, at its worst, of a wave of `period` texels, read between texels as the GPU reads. */
function passed(spread: number, period: number): number {
  const { centre, taps } = blurTaps(RADIUS, spread);
  let worst = 0;
  for (let phase = 0; phase < 1; phase += 0.05) {
    const texel = (i: number) => Math.cos(2 * Math.PI * (i / period + phase));
    const read = (at: number) => {
      const i = Math.floor(at);
      return texel(i) * (1 - (at - i)) + texel(i + 1) * (at - i);
    };
    const sum = taps.reduce((all, { offset, weight }) => all + weight * (read(offset) + read(-offset)), centre * texel(0));
    worst = Math.max(worst, Math.abs(sum));
  }
  return worst;
}

describe("the shafts' blur at every scale", () => {
  // The march's dither repeats every few texels: whatever of it the blur lets through shows as fine stripes.
  it.each(SCALE_STEPS)('takes out the dither at scale %f', (scale) => {
    for (const period of [2, 2.5, 3, 4]) expect(passed(scale, period)).toBeLessThan(0.07);
    expect(passed(scale, 2)).toBeLessThan(0.01);
  });

  it.each(SCALE_STEPS)('stays as wide on screen at scale %f', (scale) => {
    const { centre, taps } = blurTaps(RADIUS, scale);
    expect(centre + 2 * taps.reduce((sum, { weight }) => sum + weight, 0)).toBeCloseTo(1);
    // A wave that is the same size on screen at every scale is as long in texels as the scale.
    expect(passed(scale, 16 * scale)).toBeCloseTo(passed(1, 16), 1);
  });

  it("is three.js's own at full scale", () => {
    // `GaussianBlurNode`: nine weights with sigma 3, pairs of them read as one.
    const { taps } = blurTaps(RADIUS, 1);
    expect(taps).toHaveLength(4);
    const w = (i: number) => Math.exp((-0.5 * i * i) / 9);
    expect(taps[0]!.offset).toBeCloseTo(1 + w(2) / (w(1) + w(2)), 10);
  });

  // `spreadBlur` replaces two private members of the node; without them the taps would stay three.js's.
  it('finds GaussianBlurNode asking for its weights and taps as it did', () => {
    const source = readFileSync(new URL('../node_modules/three/examples/jsm/tsl/display/GaussianBlurNode.js', import.meta.url), 'utf8');
    expect(source).toContain('const kernelSize = 3 + ( 2 * this.sigma );');
    expect(source).toContain('const gaussianCoefficients = this._getCoefficients( kernelSize );');
    expect(source).toContain('const taps = this._getTaps( gaussianCoefficients, merge );');
    expect(source).toContain('uvStep.mul( offset )');
  });
});
