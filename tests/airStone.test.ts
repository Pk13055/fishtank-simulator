import type * as THREE from 'three/webgpu';
import { expect, test } from 'vitest';
import { createAirStones } from '../src/decor/airStone';
import { bedHeight } from '../src/sim/bed';
import { bubbleSources, layoutDecor } from '../src/sim/layout';
import { tankDims } from '../src/sim/tank';

test.each([95, 130] as const)('the air line of the %i cm tank lies on the gravel as drawn, all the way to the back pane', (size) => {
  const d = tankDims(size), decor = layoutDecor(size);
  const stones = bubbleSources(size).filter((source) => source.rhythm === 'lazy');
  const [, lines] = createAirStones(d, decor, stones).children as THREE.Mesh[];
  const position = lines!.geometry.getAttribute('position');
  /** The tube's radius and sides, as `airStone.ts` makes it. */
  const radius = 0.0025, radialSegments = 6;
  const ring = radialSegments + 1;
  let hovering = 0, buried = 0, reached = 9;
  for (let at = 0; at < position.count; at += ring) {
    let x = 0, z = 0, low = 9, high = -9;
    for (let i = 0; i < radialSegments; i++) {
      x += position.getX(at + i) / radialSegments;
      z += position.getZ(at + i) / radialSegments;
      low = Math.min(low, position.getY(at + i));
      high = Math.max(high, position.getY(at + i));
    }
    reached = Math.min(reached, z + d.depth / 2);
    // At its start it climbs onto the stone.
    if (stones.some((s) => Math.hypot(x - s.x, z - s.z) < 0.04)) continue;
    const bed = bedHeight(x, z, d, decor);
    if (low > bed + 0.0005) hovering++;
    if (high < bed) buried++;
  }
  expect({ hovering, buried }).toEqual({ hovering: 0, buried: 0 });
  expect(reached).toBeLessThan(radius * 2);
});
