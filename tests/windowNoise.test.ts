import { expect, it } from 'vitest';
import { PANE_AREA } from '../src/scene/window';
import { TANK } from '../src/sim/tank';

// Outside its area the baked noise repeats its edge row, which breaks nothing that another test would see.
it("the pane's baked noise covers the whole back pane", () => {
  const d = TANK;
  const [left, bottom] = PANE_AREA.from;
  const [across, up] = PANE_AREA.size;
  expect(left).toBeLessThanOrEqual(-d.width / 2);
  expect(left + across).toBeGreaterThanOrEqual(d.width / 2);
  expect(bottom).toBeLessThanOrEqual(0);
  expect(bottom + up).toBeGreaterThanOrEqual(d.waterHeight);
});
