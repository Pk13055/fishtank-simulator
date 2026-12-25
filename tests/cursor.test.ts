// The fish notice the cursor, each in its own way. The cursor is the line the viewer looks along through the water.
// Set CURSOR_REPORT=1 to print the figures.
import { describe, expect, test } from 'vitest';
import { SPECIES, type SpeciesName } from '../src/fish/species';
import { createCursor, type Sight } from '../src/sim/cursor';
import type { FishState } from '../src/sim/fishMotion';
import { createRng } from '../src/sim/rng';
import { cameraFrame } from '../src/sim/tank';
import { createMargins, d, decor, DT, LONG, make, measureMargins, of, onScreen, SEEDS, sightThrough as sight, specs } from './wholeCast';

const camera = cameraFrame(d);
type Sim = ReturnType<typeof make>;

/** Metres from a fish to the nearest point of that line. */
function off(f: FishState, x: number, y: number): number {
  const dx = x, dy = y - camera.y, dz = -camera.z;
  const t = ((f.x * dx + (f.y - camera.y) * dy + (f.z - camera.z) * dz) / (dx * dx + dy * dy + dz * dz));
  return Math.hypot(f.x - dx * t, f.y - camera.y - dy * t, f.z - camera.z - dz * t);
}

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const report = (name: string, figures: Record<string, number>) => {
  if (process.env.CURSOR_REPORT) console.log(name, JSON.stringify(figures, (_, v) => (typeof v === 'number' ? +v.toFixed(3) : v)));
};

/** Steps `sim` for `seconds`, with the cursor where `at` says, and calls `each` after every step. */
function run(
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
const away = () => null;

const middle = (sim: Sim, name: SpeciesName) => {
  const members = of(name);
  return {
    x: mean(members.map((k) => sim.fish[k]!.x)),
    y: mean(members.map((k) => sim.fish[k]!.y)),
    z: mean(members.map((k) => sim.fish[k]!.z)),
  };
};
const shoalOff = (sim: Sim, x: number, y: number) => mean(of('cardinalfish').map((k) => off(sim.fish[k]!, x, y)));
const shoalRadius = (sim: Sim) => {
  const c = middle(sim, 'cardinalfish');
  return mean(of('cardinalfish').map((k) => Math.hypot(sim.fish[k]!.x - c.x, sim.fish[k]!.y - c.y, sim.fish[k]!.z - c.z)));
};
/** A place for the cursor to rest: well to one side of where the shoal is, and a little above it. */
const beside = (sim: Sim) => {
  const c = middle(sim, 'cardinalfish');
  return { x: c.x > 0 ? c.x - 0.3 : c.x + 0.3, y: 0.3 };
};

test('a cursor that is away changes nothing at all', () => {
  const a = make(4), b = make(4);
  for (let i = 0; i < 3600; i++) {
    a.step(DT);
    b.step(DT, null, 0);
  }
  expect(b.fish).toEqual(a.fish);
});

test('same seed, same cursor, same swimming', () => {
  const a = make(4), b = make(4);
  const at = (t: number) => sight(0.3 * Math.sin(t), 0.3);
  run(a, 30, at);
  run(b, 30, at);
  expect(b.fish).toEqual(a.fish);
});

test('the shoal comes to a resting cursor, mills loosely round it facing it, and follows when it moves on', () => {
  const figures = { before: 0, during: 0, nearest: 0, spread: 0, facing: 0, followed: 0 };
  for (const seed of SEEDS) {
    const sim = make(seed);
    run(sim, 20, away);
    const { x, y } = beside(sim);
    figures.before += shoalOff(sim, x, y) / SEEDS.length;
    const during: number[] = [], nearest: number[] = [], spread: number[] = [], facing: number[] = [];
    run(sim, 16, () => sight(x, y), (t) => {
      if (t < 9) return;
      during.push(shoalOff(sim, x, y));
      spread.push(shoalRadius(sim));
      nearest.push(...of('cardinalfish').map((k) => off(sim.fish[k]!, x, y)));
      // Heads toward the line: the way it points, against the way to the line, seen from above.
      facing.push(mean(of('cardinalfish').map((k) => {
        const f = sim.fish[k]!;
        const toX = x * (1 - f.z / camera.z) - f.x;
        return Math.cos(f.yaw) * Math.sign(toX) > 0.3 ? 1 : 0;
      })));
    });
    figures.during += mean(during) / SEEDS.length;
    // All but the closest fiftieth of the time and fish: one may swim across the line now and then.
    figures.nearest += nearest.sort((a, b) => a - b)[Math.floor(nearest.length * 0.02)]! / SEEDS.length;
    figures.spread += mean(spread) / SEEDS.length;
    figures.facing += mean(facing) / SEEDS.length;
    // Slowly across, away from where it was.
    const step = x > 0 ? -0.025 : 0.025;
    run(sim, 10, (t) => sight(x + step * t, y));
    figures.followed += shoalOff(sim, x + step * 10, y) / SEEDS.length;
  }
  report('shoal', figures);
  expect(figures.before).toBeGreaterThan(0.2);
  expect(figures.during).toBeGreaterThan(0.06);
  expect(figures.during).toBeLessThan(0.13);
  expect(figures.nearest).toBeGreaterThan(0.025);
  // Never a ball on the pointer.
  expect(figures.spread).toBeGreaterThan(1.4 * SPECIES.cardinalfish.spec.length);
  expect(figures.facing).toBeGreaterThan(0.6);
  expect(figures.followed).toBeLessThan(0.16);
});

test('interest wears off: a cursor resting on and on is forgotten, and the tank returns to its own life', () => {
  const figures = { early: 0, late: 0, without: 0 };
  for (const seed of SEEDS) {
    const sim = make(seed);
    run(sim, 20, away);
    const { x, y } = beside(sim);
    const early: number[] = [], late: number[] = [], without: number[] = [];
    run(sim, 75, () => sight(x, y), (t) => {
      if (t > 8 && t < 14) early.push(shoalOff(sim, x, y));
      if (t > 50) {
        late.push(shoalOff(sim, x, y));
        const others = alone(seed, 20 + t);
        without.push(mean(of('cardinalfish').map((k) => off(others[k]!, x, y))));
      }
    });
    figures.early += mean(early) / SEEDS.length;
    figures.late += mean(late) / SEEDS.length;
    figures.without += mean(without) / SEEDS.length;
  }
  report('wearing off', figures);
  expect(figures.late).toBeGreaterThan(1.4 * figures.early);
  // As far off, give or take, as if the cursor had never been.
  expect(figures.late).toBeGreaterThan(0.7 * figures.without);
});

test('the puffer is the boldest: it comes close, tilts to look, and follows', () => {
  const figures = { nearest: 0, during: 0, followed: 0, tilt: 0 };
  const k = of('puffer')[0]!;
  for (const seed of SEEDS) {
    const sim = make(seed);
    run(sim, 20, away);
    const x = sim.fish[k]!.x + (sim.fish[k]!.x > 0 ? -0.2 : 0.2), y = 0.3;
    const during: number[] = [];
    let tilt = 0;
    run(sim, 18, () => sight(x, y), (t) => {
      if (t < 11) return;
      during.push(off(sim.fish[k]!, x, y));
      tilt = Math.max(tilt, Math.abs(sim.fish[k]!.pitch));
    });
    figures.during += mean(during) / SEEDS.length;
    figures.tilt += tilt / SEEDS.length;
    const step = x > 0 ? -0.015 : 0.015;
    run(sim, 10, (t) => sight(x + step * t, y));
    figures.followed += off(sim.fish[k]!, x + step * 10, y) / SEEDS.length;
  }
  report('puffer', figures);
  expect(figures.during).toBeLessThan(0.09);
  expect(figures.during).toBeGreaterThan(0.03);
  expect(figures.followed).toBeLessThan(0.14);
  expect(figures.tilt).toBeGreaterThan(0.15);
});

/** The tank of each seed with no cursor ever, simulated once, as far as asked, and remembered. */
const undisturbed = new Map<number, { sim: Sim; steps: FishState[][] }>();
/** Every fish of seed `seed`'s undisturbed tank, `seconds` after its start. */
function alone(seed: number, seconds: number): FishState[] {
  let tank = undisturbed.get(seed);
  if (!tank) undisturbed.set(seed, (tank = { sim: make(seed), steps: [] }));
  const step = Math.round(seconds / DT);
  while (tank.steps.length <= step) {
    tank.steps.push(tank.sim.fish.map((f) => ({ ...f })));
    tank.sim.step(DT);
  }
  return tank.steps[step]!;
}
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
  for (const seed of SEEDS) {
    const sim = make(seed);
    run(sim, 20, away);
    // Where it will be two seconds on, left alone, is where the cursor waits.
    const { x, y } = onScreen(alone(seed, 22)[k]!);
    let dash = 0, ordinary = 0, nearest = 9, nearestAlone = 9, met = -1;
    run(sim, 4, () => sight(x, y), (t) => {
      const other = alone(seed, 20 + t + DT)[k]!;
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
    figures.dash += dash / SEEDS.length;
    figures.ordinary += ordinary / SEEDS.length;
    figures.kept += nearest / SEEDS.length;
    figures.keptAlone += nearestAlone / SEEDS.length;
    run(sim, 20, away);
    let path = 0;
    run(sim, 10, away, () => (path += Math.abs(sim.fish[k]!.speed) * DT));
    figures.lap = Math.min(figures.lap, path);
  }
  report('fusilier', figures);
  // Faster than it goes at any other time, and much faster than it would have here.
  expect(figures.dash).toBeGreaterThan(0.26);
  expect(figures.dash).toBeGreaterThan(1.25 * figures.ordinary);
  expect(figures.kept).toBeGreaterThan(figures.keptAlone + 0.02);
  expect(figures.lap).toBeGreaterThan(1);
});

test('the coralfish turns away early, unhurried; the angelfish only leaves room', () => {
  const wary = approach('coralfish', 6);
  expect(wary.with).toBeGreaterThan(wary.without + 0.04);
  expect(wary.top).toBeLessThan(SPECIES.coralfish.spec.cruise * 1.5);
  const calm = approach('angelfish', 6);
  expect(calm.with).toBeGreaterThan(calm.without + 0.02);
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
  expect(figures.gone).toBeGreaterThan(figures.goneAlone + 0.02);
  expect(figures.sheltered).toBeGreaterThan(figures.shelteredAlone + 0.25);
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
    const toX = x * (1 - f.z / camera.z) - f.x;
    facing += (Math.cos(f.yaw) * Math.sign(toX)) / SEEDS.length;
  }
  report('lionfish', { facing, moved });
  expect(facing).toBeGreaterThan(0.7);
  expect(moved).toBeLessThan(0.05);
});

test('a fast swipe scatters the shoal, which regroups and comes back', () => {
  const figures = { calm: 0, scattered: 0, regrouped: 0, seconds: 0, speed: 0 };
  for (const seed of SEEDS) {
    const sim = make(seed);
    run(sim, 20, away);
    const calm = shoalRadius(sim);
    const c = middle(sim, 'cardinalfish');
    const y = camera.y + (c.y - camera.y) * (camera.z / (camera.z - c.z));
    const x = c.x * (camera.z / (camera.z - c.z));
    let widest = 0, top = 0;
    // Half a metre in a third of a second, right through them.
    run(sim, 0.35, (t) => sight(x - 0.25 + t * 1.5, y));
    let back = -1;
    run(sim, 14, away, (t) => {
      const r = shoalRadius(sim);
      if (t < 2) {
        widest = Math.max(widest, r);
        top = Math.max(top, ...of('cardinalfish').map((k) => sim.fish[k]!.speed));
      } else if (back < 0 && r < calm * 1.2) back = t;
    });
    figures.calm += calm / SEEDS.length;
    figures.scattered += widest / SEEDS.length;
    figures.regrouped += shoalRadius(sim) / SEEDS.length;
    figures.seconds += (back < 0 ? 14 : back) / SEEDS.length;
    figures.speed += top / SEEDS.length;
  }
  report('swipe', figures);
  expect(figures.scattered).toBeGreaterThan(1.4 * figures.calm);
  expect(figures.speed).toBeGreaterThan(2.5 * SPECIES.cardinalfish.spec.cruise);
  expect(figures.seconds).toBeLessThan(10);
  expect(figures.regrouped).toBeLessThan(1.3 * figures.calm);
});

test('a tap on the glass startles those nearby, not all at once, and then the curious come to look', () => {
  const figures = { apart: 0, came: 0 };
  for (const seed of SEEDS) {
    const sim = make(seed);
    run(sim, 20, away);
    const { x, y } = (() => {
      const c = middle(sim, 'cardinalfish');
      return { x: (c.x * camera.z) / (camera.z - c.z), y: camera.y + ((c.y - camera.y) * camera.z) / (camera.z - c.z) };
    })();
    const began = new Map<number, number>();
    run(sim, 0.7, () => sight(x, y), (t) => {
      for (const k of of('cardinalfish')) {
        if (!began.has(k) && sim.fish[k]!.speed > 2 * SPECIES.cardinalfish.spec.cruise) began.set(k, t);
      }
    }, 1);
    expect(began.size).toBeGreaterThan(3);
    figures.apart += (Math.max(...began.values()) - Math.min(...began.values())) / SEEDS.length;
    run(sim, 12, () => sight(x, y), undefined, 1);
    figures.came += shoalOff(sim, x, y) / SEEDS.length;
  }
  report('tap', figures);
  expect(figures.apart).toBeGreaterThan(0.08);
  expect(figures.came).toBeLessThan(0.15);
});

test('a trembling cursor sets nobody jittering or starting', () => {
  const still = make(2), trembling = make(2);
  const rng = createRng(7);
  const turning = (sim: Sim) => mean(sim.fish.map((f, k) => Math.abs(f.yaw - sim.previous[k]!.yaw)));
  let a = 0, b = 0, fastest = 0;
  run(still, 20, away);
  run(trembling, 20, away);
  const { x, y } = beside(still);
  run(still, 15, () => sight(x, y), () => (a += turning(still)));
  run(trembling, 15, () => sight(x + 0.004 * (rng() - 0.5), y + 0.004 * (rng() - 0.5)), () => {
    b += turning(trembling);
    fastest = Math.max(fastest, ...of('cardinalfish').map((k) => trembling.fish[k]!.speed));
  });
  report('tremble', { still: a, trembling: b, fastest });
  expect(b).toBeLessThan(a * 1.25);
  expect(fastest).toBeLessThan(0.12);
});

test('the cursor tells a resting finger from a swipe, and is forgotten after some 30 seconds', () => {
  const cursor = createCursor(d);
  for (let i = 0; i < 120; i++) cursor.step(DT, sight(0.1, 0.3), 0);
  expect(cursor.state.speed).toBeLessThan(0.02);
  expect(cursor.state.interest).toBeGreaterThan(0.95);
  for (let i = 0; i < 2000; i++) cursor.step(DT, sight(0.1, 0.3), 0);
  expect(cursor.state.interest).toBeLessThan(0.05);
  for (let i = 0; i < 20; i++) cursor.step(DT, sight(0.1 - i * 0.02, 0.3), 0);
  expect(cursor.state.speed).toBeGreaterThan(0.6);
  cursor.step(DT, null, 0);
  expect(cursor.state.present).toBe(false);
});

describe('random mouse play', () => {
  test.each(LONG ? [1, 2, 3, 11] : [1])(
    'at seed %i: nobody touches glass, decor or another fish, and nothing snaps',
    (seed) => {
      const sim = make(seed), rng = createRng(seed + 100);
      const margins = createMargins();
      // Rests, slow drifts, swipes, clicks and absences.
      let x = 0, y = 0.3, vx = 0, vy = 0, here = true, until = 0, clicks = 0, snap = 0;
      for (let i = 0; i < (LONG ? 36000 : 10800); i++) {
        if (i >= until) {
          until = i + 30 + Math.floor(rng() * 500);
          const mood = rng();
          here = mood > 0.12;
          const speed = mood > 0.85 ? 1.5 : mood > 0.5 ? 0.08 : 0;
          vx = (rng() - 0.5) * 2 * speed;
          vy = (rng() - 0.5) * speed;
          if (rng() < 0.3) {
            x = (rng() - 0.5) * 1.3;
            y = 0.05 + rng() * 0.6;
          }
          if (rng() < 0.2) clicks++;
        }
        x = Math.min(0.65, Math.max(-0.65, x + vx * DT));
        y = Math.min(0.65, Math.max(0.03, y + vy * DT));
        sim.step(DT, here ? sight(x, y) : null, clicks);
        measureMargins(sim.fish, margins);
        for (let k = 0; k < specs.length; k++) {
          const f = sim.fish[k]!, p = sim.previous[k]!;
          snap = Math.max(snap, Math.abs(f.yaw - p.yaw) / DT / specs[k]!.maxTurn, Math.abs(f.speed - p.speed) / 0.012);
        }
      }
      expect(margins).toSatisfy((m: object) => Object.values(m).every((v) => v > 0));
      expect(snap).toBeLessThanOrEqual(1.001);
    },
  );
});
