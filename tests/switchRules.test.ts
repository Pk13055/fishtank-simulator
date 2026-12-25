import { describe, expect, it, vi } from 'vitest';
import { createGrowthWatch, lifeToCarry, pinnedScale } from '../src/scene/switchRules';
import { getQuality } from '../src/renderer/quality';

describe('what a new tank takes over', () => {
  const life = { steps: 1 };
  const shown = { size: 130, tank: { life } };

  it('the life of a tank of its size', () => {
    expect(lifeToCarry(shown, 130, false)).toBe(life);
    expect(lifeToCarry(shown, 60, false)).toBeUndefined();
    expect(lifeToCarry(null, 130, false)).toBeUndefined();
  });

  it('none for a frozen picture, which runs its own from the start', () => {
    expect(lifeToCarry(shown, 130, true)).toBeUndefined();
  });
});

describe('the scale a picture is held at', () => {
  it('is ?scale=, else for a frozen picture the full scale of the tier shown', () => {
    expect(pinnedScale(0.7, true, getQuality('low'))).toBe(0.7);
    expect(pinnedScale(null, true, getQuality('low'))).toBe(0.67);
    expect(pinnedScale(null, true, getQuality('ultra'))).toBe(1);
    expect(pinnedScale(null, false, getQuality('low'))).toBeNull();
  });
});

describe('a canvas that grows in Ultra is watched', () => {
  function setUp(failure: Error | null = null) {
    const end = vi.fn(async () => { if (failure) throw failure; });
    const watch = vi.fn(() => end);
    const failed = vi.fn();
    const growth = createGrowthWatch(watch, failed);
    const render = vi.fn();
    return { growth, watch, end, failed, render };
  }

  it('for the first frame drawn at the larger size, and only then', () => {
    const { growth, watch, end, render } = setUp();
    growth.sized(1000, true);
    growth.draw(render);
    expect(watch).not.toHaveBeenCalled();
    growth.sized(4000, true);
    growth.draw(render);
    growth.draw(render);
    expect(watch).toHaveBeenCalledTimes(1);
    expect(end).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledTimes(3);
  });

  it('not one that shrinks, nor outside Ultra', () => {
    const { growth, watch, render } = setUp();
    growth.sized(4000, true);
    growth.draw(render);
    growth.sized(1000, true);
    growth.draw(render);
    growth.sized(9000, false);
    growth.draw(render);
    expect(watch).not.toHaveBeenCalled();
  });

  it('says when the GPU could not hold it', async () => {
    const error = new Error('out of memory');
    const { growth, failed, render } = setUp(error);
    growth.sized(1000, true);
    growth.draw(render);
    growth.sized(4000, true);
    growth.draw(render);
    await Promise.resolve();
    await Promise.resolve();
    expect(failed).toHaveBeenCalledWith(error);
  });
});
