import { expect, test } from 'vitest';
import { SPECIES } from '../src/fish/species';
import { createFishSim, type FishSpec } from '../src/sim/fishMotion';
import { fishObstacles, groundHeight, layoutDecor, layoutReef, layoutRocks, reefObstacles } from '../src/sim/layout';
import { createRng } from '../src/sim/rng';
import { LONG } from './wholeCast';
import { tankDims } from '../src/sim/tank';

const DT = 1 / 60;
/** Ten minutes with `npm run test:long`, three otherwise. */
const STEPS = LONG ? 36000 : 10800;
const little: FishSpec = { length: 0.035, cruise: 0.05, maxTurn: 2.5, depthBand: [0.45, 0.8] };
const middling: FishSpec = { length: 0.07, cruise: 0.05, maxTurn: 1.8, depthBand: [0.25, 0.7] };
/** The shipped two, a second coralfish, a middling one and a school of eight little ones. */
const crowd: FishSpec[] = [
  SPECIES.angelfish.spec,
  SPECIES.coralfish.spec,
  SPECIES.coralfish.spec,
  middling,
  ...Array<FishSpec>(8).fill(little),
];

test.each([60, 95, 130] as const)('twelve fish of mixed sizes keep apart and off the decor in the %i cm tank', (size) => {
  const d = tankDims(size);
  const decor = [...fishObstacles(layoutDecor(size)), ...reefObstacles(layoutReef(size), layoutRocks(size), d)];
  const sim = createFishSim(crowd, d, decor, createRng(1));
  expect(sim.fish).toHaveLength(12);
  // The smallest margin by which each limit holds, asserted once: asserting every step would take minutes.
  let apart = 9, ornament = 9, wall = 9, gravel = 9, surface = 9;
  for (let i = 0; i < STEPS; i++) {
    sim.step(DT);
    for (let k = 0; k < crowd.length; k++) {
      const f = sim.fish[k]!, half = crowd[k]!.length / 2;
      wall = Math.min(wall, d.width / 2 - Math.abs(f.x) - half * 0.9, d.depth / 2 - Math.abs(f.z) - half * 0.9);
      gravel = Math.min(gravel, f.y - groundHeight(f.x, f.z, d) - (crowd[k]!.height ?? crowd[k]!.length * 0.6) / 2);
      surface = Math.min(surface, d.framedHeight - f.y - (crowd[k]!.height ?? crowd[k]!.length * 0.6) / 2);
      for (const o of decor) if (f.y < o.height) ornament = Math.min(ornament, Math.hypot(f.x - o.x, f.z - o.z) - o.radius);
      for (let j = 0; j < k; j++) {
        const g = sim.fish[j]!;
        // Centre to centre, against half of each body.
        apart = Math.min(apart, Math.hypot(f.x - g.x, f.y - g.y, f.z - g.z) - half - crowd[j]!.length / 2);
      }
    }
  }
  expect({ apart, ornament, wall, gravel, surface }).toSatisfy((m: object) => Object.values(m).every((v) => v > 0));
});
