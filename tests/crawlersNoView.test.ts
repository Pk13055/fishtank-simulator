import { expect, test, vi } from 'vitest';
import { createCrawlers } from '../src/sim/crawlers';
import { layoutDecor, layoutReef, layoutRocks, reefObstacles } from '../src/sim/layout';
import { createRng } from '../src/sim/rng';
import { tankDims } from '../src/sim/tank';

// A tank in which the glass is seen but nothing a finger's breadth off it: no fall is ever in view.
vi.mock('../src/sim/paneGlass', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/sim/paneGlass')>();
  return {
    ...real,
    isHidden: ({ d }: { d: { width: number; depth: number } }, x: number, _y: number, z: number) =>
      Math.min(z + d.depth / 2, d.width / 2 - Math.abs(x)) > 0.012,
  };
});

test('the snail still loses its grip when its fall is never in view', () => {
  const d = tankDims(130);
  const reef = reefObstacles(layoutReef(130), layoutRocks(130), d);
  const crawlers = createCrawlers(d, layoutDecor(130), reef, createRng(3));
  const falls: number[] = [];
  let last = crawlers.snail.mode;
  for (let i = 1; i <= 1500 * 60; i++) {
    crawlers.step(1 / 60);
    if (crawlers.snail.mode === 'slip' && last !== 'slip') falls.push(i / 60);
    last = crawlers.snail.mode;
  }
  expect(falls[0]).toBeLessThan(90);
  expect(falls.length).toBeGreaterThanOrEqual(3);
  for (let i = 1; i < falls.length; i++) expect(falls[i]! - falls[i - 1]!).toBeLessThanOrEqual(450);
});
