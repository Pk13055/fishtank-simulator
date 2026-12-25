import { expect, test } from 'vitest';
import { tankDims } from '../src/sim/tank';
import { beamSpans, windowOnPane } from '../src/sim/windowGeometry';

test.each([60, 95, 130] as const)('the window of the %i cm tank is seen on the back pane, under the water line', (size) => {
  const d = tankDims(size), glass = windowOnPane(d);
  expect(glass.left).toBeGreaterThan(-d.width / 2);
  expect(glass.right).toBeLessThan(d.width / 2);
  expect(glass.bottom).toBeGreaterThan(0.4 * d.framedHeight);
  expect(glass.top).toBeLessThan(d.framedHeight);
  expect((glass.right - glass.left) / (glass.top - glass.bottom)).toBeCloseTo(2.07, 1);
});

test.each([60, 95, 130] as const)('one beam per pane of the %i cm window, inside the glass, with gaps at the bars', (size) => {
  const glass = windowOnPane(tankDims(size)), spans = beamSpans(glass);
  expect(spans).toHaveLength(3);
  const edges = [glass.left, ...glass.uprights, glass.right];
  spans.forEach(([from, to], i) => {
    expect(from).toBeGreaterThan(edges[i]! + glass.barHalfWidth);
    expect(to).toBeLessThan(edges[i + 1]! - glass.barHalfWidth);
    // The beam still fills most of its pane.
    expect((to - from) / (edges[i + 1]! - edges[i]!)).toBeGreaterThan(0.5);
  });
});
