import { expect, it } from 'vitest';
import { PANE_AREA } from '../src/scene/window';
import { tankDims, tankScale } from '../src/sim/tank';

// Outside its area the baked noise repeats its edge row, which breaks nothing that another test would see.
it.each([60, 95, 130] as const)("the pane's baked noise covers the whole back pane of the %i cm tank", (size) => {
  const d = tankDims(size);
  const scale = tankScale(d);
  const [left, bottom] = PANE_AREA.from;
  const [across, up] = PANE_AREA.size;
  expect(left).toBeLessThanOrEqual(-d.width / 2 / scale);
  expect(left + across).toBeGreaterThanOrEqual(d.width / 2 / scale);
  expect(bottom).toBeLessThanOrEqual(0);
  expect(bottom + up).toBeGreaterThanOrEqual(d.waterHeight / scale);
});
