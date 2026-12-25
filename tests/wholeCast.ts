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
      // Each as far as its body goes, or its long fins spread.
      const other = specs[j]!.finReach ?? (specs[j]!.length * fish[j]!.scale) / 2;
      margins.apart = Math.min(margins.apart, distance(f, fish[j]!) - (spec.finReach ?? length / 2) - other);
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

export type Sim = ReturnType<typeof make>;

/** Metres from a fish to the nearest point of that line. */
export function off(f: FishState, x: number, y: number): number {
  const dx = x, dy = y - camera.y, dz = -camera.z;
  const t = ((f.x * dx + (f.y - camera.y) * dy + (f.z - camera.z) * dz) / (dx * dx + dy * dy + dz * dz));
  return Math.hypot(f.x - dx * t, f.y - camera.y - dy * t, f.z - camera.z - dz * t);
}

export const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
export const report = (name: string, figures: Record<string, number>) => {
  if (process.env.CURSOR_REPORT) console.log(name, JSON.stringify(figures, (_, v) => (typeof v === 'number' ? +v.toFixed(3) : v)));
};

/** Steps `sim` for `seconds`, with the cursor where `at` says, and calls `each` after every step. */
export function run(
  sim: Sim,
  seconds: number,
  at: (time: number) => Sight | null,
  each?: (time: number) => void,
  clicks = 0,
): void {
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    sim.step(DT, at(i * DT), clicks);
    each?.(i * DT);
  }
}
export const away = () => null;

export const middle = (sim: Sim, name: SpeciesName) => {
  const members = of(name);
  return {
    x: mean(members.map((k) => sim.fish[k]!.x)),
    y: mean(members.map((k) => sim.fish[k]!.y)),
    z: mean(members.map((k) => sim.fish[k]!.z)),
  };
};
export const shoalOff = (sim: Sim, x: number, y: number) => mean(of('cardinalfish').map((k) => off(sim.fish[k]!, x, y)));
export const shoalRadius = (sim: Sim) => {
  const c = middle(sim, 'cardinalfish');
  return mean(of('cardinalfish').map((k) => Math.hypot(sim.fish[k]!.x - c.x, sim.fish[k]!.y - c.y, sim.fish[k]!.z - c.z)));
};
/** A place for the cursor to rest: well to one side of where the shoal is, and a little above it. */
export const beside = (sim: Sim) => {
  const c = middle(sim, 'cardinalfish');
  return { x: c.x > 0 ? c.x - 0.3 : c.x + 0.3, y: 0.3 };
};

/** The tank of each seed with no cursor ever, simulated once, as far as asked, and remembered. */
const undisturbed = new Map<number, { sim: Sim; steps: FishState[][] }>();
/** Every fish of seed `seed`'s undisturbed tank, `seconds` after its start. */
export function alone(seed: number, seconds: number): FishState[] {
  let tank = undisturbed.get(seed);
  if (!tank) undisturbed.set(seed, (tank = { sim: make(seed), steps: [] }));
  const step = Math.round(seconds / DT);
  while (tank.steps.length <= step) {
    tank.steps.push(tank.sim.fish.map((f) => ({ ...f })));
    tank.sim.step(DT);
  }
  return tank.steps[step]!;
}
