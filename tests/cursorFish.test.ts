// Each of the other fish takes the cursor in its own way, told by comparing with the same tank left alone.
// Set CURSOR_REPORT=1 to print the figures.
// The bounds come from those figures over 20 seeds: each holds for any three of them drawn together, with room to
// spare, and fails if the reaction it names is taken away.
import { expect, test } from 'vitest';
import { SPECIES, type SpeciesName } from '../src/fish/species';
import { createCursor } from '../src/sim/cursor';
import { createReactions } from '../src/sim/fishCursor';
import type { Wish } from '../src/sim/fishDrives';
import type { FishState } from '../src/sim/fishMotion';
import { createWater } from '../src/sim/fishSteering';
import { cameraFrame } from '../src/sim/tank';
import {
  DT, SEEDS, alone, away, d, decor, make, mean, of, off, onScreen, report, run, specs, sightThrough as sight,
} from './wholeCast';

const starts = [20, 25, 30, 35];

/**
 * Brings the cursor up to a species' first fish and holds it there, and the same fish with no cursor: how far it
 * keeps from that place with and without.
 */
function approach(name: SpeciesName, seconds: number) {
  const k = of(name)[0]!;
  const figures = { with: 0, without: 0, top: 0, topWithout: 0 };
  const runs = SEEDS.length * starts.length;
  for (const seed of SEEDS) {
    for (const start of starts) {
      const sim = make(seed);
      run(sim, start, away);
      // The line passes right by the fish.
      const { x, y } = onScreen(sim.fish[k]!);
      const near: number[] = [], nearAlone: number[] = [];
      let top = 0, topAlone = 0;
      run(sim, seconds, () => sight(x, y), (t) => {
        near.push(off(sim.fish[k]!, x, y));
        top = Math.max(top, Math.abs(sim.fish[k]!.speed));
        const other = alone(seed, start + t + DT)[k]!;
        nearAlone.push(off(other, x, y));
        topAlone = Math.max(topAlone, Math.abs(other.speed));
      });
      const last = Math.floor(near.length / 2);
      figures.with += mean(near.slice(last)) / runs;
      figures.without += mean(nearAlone.slice(last)) / runs;
      figures.top += top / runs;
      figures.topWithout += topAlone / runs;
    }
  }
  report(name, figures);
  return figures;
}

test('the fusiliers dodge: swimming up to a waiting cursor, a burst past it, and then back to their laps', () => {
  const k = of('fusilier')[0]!;
  const figures = { dash: 0, ordinary: 0, kept: 0, keptAlone: 0, lap: 9 };
  const runs = SEEDS.length * starts.length;
  for (const seed of SEEDS) for (const start of starts) {
    const sim = make(seed);
    run(sim, start, away);
    // Where it will be two seconds on, left alone, is where the cursor waits.
    const { x, y } = onScreen(alone(seed, start + 2)[k]!);
    let dash = 0, ordinary = 0, nearest = 9, nearestAlone = 9, met = -1;
    run(sim, 4, () => sight(x, y), (t) => {
      const other = alone(seed, start + t + DT)[k]!;
      const distance = off(sim.fish[k]!, x, y);
      nearest = Math.min(nearest, distance);
      nearestAlone = Math.min(nearestAlone, off(other, x, y));
      if (met < 0 && distance < SPECIES.fusilier.spec.cursor!.keep * 0.75) met = t;
      // The second and a half after it comes upon the cursor.
      if (met >= 0 && t < met + 1.5) {
        dash = Math.max(dash, sim.fish[k]!.speed);
        ordinary = Math.max(ordinary, other.speed);
      }
    });
    figures.dash += dash / runs;
    figures.ordinary += ordinary / runs;
    figures.kept += nearest / runs;
    figures.keptAlone += nearestAlone / runs;
    run(sim, 20, away);
    let path = 0;
    run(sim, 10, away, () => (path += Math.abs(sim.fish[k]!.speed) * DT));
    figures.lap = Math.min(figures.lap, path);
  }
  report('fusilier', figures);
  // Faster than it would have gone here: 0.23 m/s or more, by 0.035 or more.
  expect(figures.dash).toBeGreaterThan(0.22);
  expect(figures.dash).toBeGreaterThan(figures.ordinary + 0.025);
  // It swerves past rather than turning back, so it need not miss the line by much; left alone it swims through it.
  expect(figures.kept).toBeGreaterThan(figures.keptAlone + 0.005);
  // And laps on: in ten seconds, twice what an angelfish covers at the least.
  expect(figures.lap).toBeGreaterThan(0.7);
});

test('the coralfish turns away early, unhurried; the angelfish only leaves room', () => {
  const wary = approach('coralfish', 6);
  expect(wary.with).toBeGreaterThan(wary.without + 0.025);
  expect(wary.top).toBeLessThan(SPECIES.coralfish.spec.cruise * 1.5);
  const calm = approach('angelfish', 6);
  expect(calm.with).toBeGreaterThan(calm.without + 0.005);
  expect(calm.top).toBeLessThan(SPECIES.angelfish.spec.cruise * 1.25);
});

test('the wrasse is shy: it goes farther off than it would have, in among the rocks, and comes out again', () => {
  const k = of('wrasse')[0]!;
  const figures = { gone: 0, goneAlone: 0, sheltered: 0, shelteredAlone: 0, peek: 0 };
  /** Solid things close about the fish: within their radius and its length. */
  const about = (f: FishState) =>
    decor.filter((o) => o.height > f.y - 0.02 && Math.hypot(o.x - f.x, o.z - f.z) < o.radius + specs[k]!.length).length;
  const runs = SEEDS.length * starts.length;
  for (const seed of SEEDS) {
    for (const start of starts) {
      const sim = make(seed);
      run(sim, start, away);
      const { x, y } = onScreen(sim.fish[k]!);
      run(sim, 8, () => sight(x, y), (t) => {
        // From the third second to the seventh, when it has had time to get there.
        if (t < 2 || t >= 6) return;
        figures.gone += off(sim.fish[k]!, x, y) / (4 / DT) / runs;
        figures.goneAlone += off(alone(seed, start + t + DT)[k]!, x, y) / (4 / DT) / runs;
      });
      figures.sheltered += about(sim.fish[k]!) / runs;
      figures.shelteredAlone += about(alone(seed, start + 8)[k]!) / runs;
      const hidden = { x: sim.fish[k]!.x, z: sim.fish[k]!.z };
      // The cursor goes; it comes out again.
      let out = 0;
      run(sim, 14, away, () => (out = Math.max(out, Math.hypot(sim.fish[k]!.x - hidden.x, sim.fish[k]!.z - hidden.z))));
      figures.peek += out / runs;
    }
  }
  report('wrasse', figures);
  expect(figures.gone).toBeGreaterThan(figures.goneAlone + 0.005);
  // It is often among things anyway, so this only says that it does not flee into the open.
  expect(figures.sheltered).toBeGreaterThan(2);
  expect(figures.peek).toBeGreaterThan(0.03);
});

test('the lionfish is unmoved, and turns slowly to face the cursor', () => {
  const k = of('lionfish')[0]!;
  let facing = 0, moved = 0;
  for (const seed of SEEDS) {
    const sim = make(seed);
    run(sim, 20, away);
    const f = sim.fish[k]!;
    const x = f.x + (f.x > 0 ? -0.18 : 0.18), y = f.y;
    const from = { x: f.x, z: f.z };
    run(sim, 14, () => sight(x, y));
    moved += Math.hypot(f.x - from.x, f.z - from.z) / SEEDS.length;
    const toX = x * (1 - f.z / cameraFrame(d).z) - f.x;
    facing += (Math.cos(f.yaw) * Math.sign(toX)) / SEEDS.length;
  }
  report('lionfish', { facing, moved });
  expect(facing).toBeGreaterThan(0.7);
  expect(moved).toBeLessThan(0.05);
});


test('the puffer rests beside the pointer and in front of it, where the hand cursor does not cover it', () => {
  const k = of('puffer')[0]!;
  let beside = 0, ahead = 0, steps = 0;
  for (const seed of SEEDS) {
    const sim = make(seed);
    run(sim, 20, away);
    const x = sim.fish[k]!.x + (sim.fish[k]!.x > 0 ? -0.2 : 0.2), y = 0.3;
    run(sim, 20, () => sight(x, y), (t) => {
      if (t < 12) return;
      const f = sim.fish[k]!;
      // Across the screen from the pointer: a hand cursor reaches some 3 cm from its tip.
      if (Math.abs(f.x - x * (1 - f.z / cameraFrame(d).z)) > 0.035) beside++;
      ahead += f.z;
      steps++;
    });
  }
  report('puffer resting', { beside: beside / steps, ahead: ahead / steps });
  // Not all the time: the shoal, gathered at the same pointer, can be in its way for a while.
  expect(beside / steps).toBeGreaterThan(0.7);
  expect(ahead / steps).toBeGreaterThan(0.02);
});

test('a shy fish with nowhere to hide does not search the tank again on every step', () => {
  // A wrasse in bare water, the cursor on it: there is nothing to hide behind.
  const f: FishState = {
    x: 0, y: 0.1, z: 0, yaw: 0, pitch: 0, speed: 0, swimPhase: 0, bend: 0, beat: 1, finPhase: 0, stroke: 1,
    brake: 0, scale: 1,
  };
  const fish = [f];
  const specs = [SPECIES.wrasse.spec];
  const water = createWater(specs, [1], d, [], fish);
  let places = 0;
  const cursor = createCursor(d);
  const reactions = createReactions(specs, {
    ...water,
    halfWidthAt: (k: number, z: number) => {
      places++;
      return water.halfWidthAt(k, z);
    },
  }, fish, cursor);
  const wish: Wish = {
    yaw: 0, pitch: 0, speed: 0, steer: true, look: 0, turn: 0, slowInTurns: 0, driftX: 0, driftY: 0, driftZ: 0,
    beat: 1, acceleration: 0,
  };
  for (let i = 0; i < 600; i++) {
    cursor.step(DT, sight(f.x, f.y), 0);
    reactions.notice(0, DT);
    reactions.react(0, DT, wish);
  }
  // Ten seconds: a search of a couple of hundred places, a few times over.
  expect(places).toBeGreaterThan(0);
  expect(places).toBeLessThan(15 * 221);
});
