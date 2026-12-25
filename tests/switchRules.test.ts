import { describe, expect, it, vi } from 'vitest';
import { createGrowthWatch, leaveForQuality, lifeToCarry, modeOfShown, pinnedScale } from '../src/scene/switchRules';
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

describe('the mode of the tank shown', () => {
  it('is the chosen one where the two agree, else what the tank was built for', () => {
    expect(modeOfShown(true, 'ultra')).toBe('ultra');
    expect(modeOfShown(true, 'performance')).toBe('ultra');
    expect(modeOfShown(false, 'performance')).toBe('performance');
    expect(modeOfShown(false, 'ultra')).toBe('quality');
  });
});

describe('leaving Ultra because the screen is too large for it', () => {
  it.each(['ultra', 'performance'] as const)('says nothing of Quality when the mode in force is %s', async (inForce) => {
    const said = vi.fn();
    await leaveForQuality(async () => inForce, said);
    expect(said).not.toHaveBeenCalled();
  });

  it('remembers and reports Quality when that is what came of it', async () => {
    const said = vi.fn();
    await leaveForQuality(async () => 'quality', said);
    expect(said).toHaveBeenCalledOnce();
  });
});
