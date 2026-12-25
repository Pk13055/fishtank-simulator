// Shared by the tests of the whole cast: the 130 cm tank it swims in, and how close anything came to anything.
import { rosterOf, SPECIES, type SpeciesName } from '../src/fish/species';
import type { Sight } from '../src/sim/cursor';
import { createFishSim, type FishState } from '../src/sim/fishMotion';
import {
  fishObstacles,
  groundHeight,
  layoutDecor,
  layoutReef,
  layoutRocks,
  pointsOfInterest,
  reefObstacles,
} from '../src/sim/layout';
import { createRng } from '../src/sim/rng';
import { cameraFrame, tankDims } from '../src/sim/tank';

export const DT = 1 / 60;
export const d = tankDims(130);
export const decor = [...fishObstacles(layoutDecor(130)), ...reefObstacles(layoutReef(130), layoutRocks(130), d)];
export const interests = pointsOfInterest(130);
export const { specs, schools } = rosterOf(SPECIES);
const names = specs.map((_, k) => schools.filter((s) => s.first <= k).at(-1)!.name);
export const of = (name: SpeciesName) => names.flatMap((n, k) => (n === name ? [k] : []));
export const make = (seed: number) => createFishSim(specs, d, decor, createRng(seed), interests);
export const distance = (a: FishState, b: FishState) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export type Margins = { wall: number; gravel: number; surface: number; ornament: number; apart: number };
export const createMargins = (): Margins => ({ wall: 9, gravel: 9, surface: 9, ornament: 9, apart: 9 });

/** Narrows `margins` to the closest any fish's whole body is now to the glass, gravel, surface, decor or another. */
export function measureMargins(fish: FishState[], margins: Margins): void {
  for (let k = 0; k < specs.length; k++) {
    const f = fish[k]!, spec = specs[k]!;
    const length = spec.length * f.scale, tall = ((spec.height ?? spec.length * 0.6) * f.scale) / 2;
    for (let along = -length / 2; along <= length / 2; along += length / 2) {
      const x = f.x + Math.cos(f.yaw) * Math.cos(f.pitch) * along;
      const y = f.y + Math.sin(f.pitch) * along;
      const z = f.z - Math.sin(f.yaw) * Math.cos(f.pitch) * along;
      const h = along === 0 ? tall : 0;
      margins.wall = Math.min(margins.wall, d.width / 2 - Math.abs(x), d.depth / 2 - Math.abs(z));
      margins.gravel = Math.min(margins.gravel, y - h - groundHeight(x, z, d));
      margins.surface = Math.min(margins.surface, d.framedHeight - y - h);
      for (let o = 0; o < decor.length; o++) {
        const thing = decor[o]!;
        // A plant's core holds off the fish's middle; its nose and tail may brush in among the stems.
        if ((thing.id !== 'plant' || along === 0) && y - h < thing.height)
          margins.ornament = Math.min(margins.ornament, Math.hypot(x - thing.x, z - thing.z) - thing.radius);
      }
    }
    for (let j = 0; j < k; j++) {
      const other = specs[j]!.length * fish[j]!.scale;
      margins.apart = Math.min(margins.apart, distance(f, fish[j]!) - (length + other) / 2);
    }
  }
}

/** `npm run test:long` sets it: every seed, ten minutes each, and what only a quiet machine can judge. */
export const LONG = !!process.env.LONG;
export const SEEDS = LONG ? [1, 2, 3, 11, 29] : [1, 2, 3];

const camera = cameraFrame(d);
/** The viewer's line of sight through (`x`, `y`) on the plane at mid-depth, the camera's drift aside. */
export const sightThrough = (x: number, y: number): Sight => ({
  origin: { x: 0, y: camera.y, z: camera.z },
  direction: { x, y: y - camera.y, z: -camera.z },
});
/** Where on the plane at mid-depth the viewer sees a point. */
export const onScreen = (p: { x: number; y: number; z: number }) => ({
  x: (p.x * camera.z) / (camera.z - p.z),
  y: camera.y + ((p.y - camera.y) * camera.z) / (camera.z - p.z),
});
