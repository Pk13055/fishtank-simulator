import { describe, expect, it } from 'vitest';
import {
  createScaleController,
  parseMode,
  parseScale,
  scaleSteps,
  type ScaleMode,
} from '../src/renderer/dynamicScale';
import { createRng } from '../src/sim/rng';
import { createRefreshMeter, createRefreshReader, snapRefresh } from '../src/renderer/refreshRate';
import { SCALE_STEPS, getQuality } from '../src/renderer/quality';

const HIGH = getQuality('high').sceneScale;

type Controller = ReturnType<typeof createScaleController>;
const make = (mode: ScaleMode, hz: number) => createScaleController(HIGH, SCALE_STEPS, mode, hz);

/** A frame that takes the machine `ms` on a `hz` screen under vsync: whole refreshes. */
const vsynced = (ms: number, hz: number) => (Math.max(1, Math.ceil((ms * hz) / 1000 - 1e-6)) * 1000) / hz;

/** Runs the controller for `seconds` on a machine whose frames take `frameMs(scale)`, and lists its changes. */
function run(controller: Controller, seconds: number, hz: number, frameMs: (scale: number) => number) {
  const changes: number[] = [];
  let frames = 0, total = 0;
  let last = controller.scale;
  for (let at = 0; at < seconds * 1000; ) {
    const took = vsynced(frameMs(controller.scale), hz);
    at += took;
    total += took;
    frames++;
    const scale = controller.frame(took);
    if (scale !== last) changes.push(scale);
    last = scale;
  }
  return { changes, fps: (1000 * frames) / total };
}

/** A machine bound by pixels: `full` ms at scale 1, of which `fixed` ms do not shrink. */
const pixels = (full: number, fixed = 4) => (scale: number) => fixed + (full - fixed) * scale * scale;

/** How long a run is at each scale, as a mean, and how often the scale changed, over `seconds`. */
function held(controller: Controller, seconds: number, hz: number, frameMs: (scale: number) => number) {
  let weighted = 0, time = 0;
  const { changes } = run(controller, seconds, hz, (scale) => {
    const ms = frameMs(scale);
    const took = vsynced(ms, hz);
    weighted += scale * took;
    time += took;
    return ms;
  });
  return { scale: weighted / time, changes: changes.length };
}

/** A machine that takes `frameMs`, and of whose frames a `share` misses a refresh whatever the scale. */
function noisy(share: number, frameMs: (scale: number) => number, hz = 60, seed = 7) {
  const random = createRng(seed);
  return (scale: number) => (random() < share ? vsynced(frameMs(scale), hz) + 1000 / hz : frameMs(scale));
}

describe('late frames that no scale helps with: the picture is not given up for nothing', () => {
  it.each(['quality', 'performance'] as const)('%s mode, one frame in twenty late on a machine that keeps up', (mode) => {
    for (const seed of [1, 2, 3, 4]) {
      const controller = make(mode, 60);
      const ten = held(controller, 600, 60, noisy(0.05, () => 12, 60, seed));
      expect(ten.scale).toBeGreaterThan(0.95);
      // A few tries of a step down in ten minutes, each taken back after some seconds.
      expect(ten.changes).toBeLessThanOrEqual(10);
    }
  });

  it.each(['quality', 'performance'] as const)('%s mode, one in eight late: stays near full, and seldom moves', (mode) => {
    for (const seed of [1, 2, 3]) {
      const controller = make(mode, 60);
      const ten = held(controller, 600, 60, noisy(0.12, () => 12, 60, seed));
      expect(ten.scale).toBeGreaterThan(0.85);
      expect(ten.changes).toBeLessThanOrEqual(24);
    }
  });

  it('still finds the scale that pixels ask for, under the same noise', () => {
    for (const seed of [1, 2, 3, 4]) {
      const controller = make('quality', 60);
      const machine = noisy(0.05, pixels(26), 60, seed);
      held(controller, 30, 60, machine);
      const later = held(controller, 600, 60, machine);
      expect(later.scale).toBeGreaterThan(0.65);
      expect(later.scale).toBeLessThan(0.75);
      expect(later.changes).toBeLessThanOrEqual(24);
    }
  });

  it('does not learn to overlook a full scale that misses every fifth frame, after a time of heavy load', () => {
    const controller = make('quality', 60);
    held(controller, 120, 60, noisy(0.4, () => 12));
    let count = 0;
    held(controller, 600, 60, (scale) => (scale === 1 && ++count % 4 === 0 ? 20 : 12));
    expect(controller.scale).toBeLessThan(1);
  });

  it('a step down that does not help is taken back', () => {
    // Full scale: every ninth frame late, and as many at any other.
    let count = 0;
    const controller = make('quality', 60);
    const machine = () => (++count % 7 === 0 ? 20 : 12);
    held(controller, 60, 60, machine);
    expect(held(controller, 300, 60, machine).scale).toBeGreaterThan(0.95);
  });

  it('comes back up from a burst of load elsewhere, though frames are late now and then after it', () => {
    const controller = make('performance', 60);
    held(controller, 5, 60, () => 40);
    expect(held(controller, 120, 60, noisy(0.05, () => 12)).changes).toBeLessThanOrEqual(10);
    expect(controller.scale).toBe(1);
  });
});

/**
 * The MacBook Air at 1512x945, ratio 2, measured pinned at each scale: the share of frames late, and a few late
 * after every change of scale.
 */
function air(seed: number) {
  const share: Record<number, number> = { 1: 0.92, 0.9: 0.78, 0.8: 0.115, 0.7: 0, 0.6: 0, 0.5: 0 };
  const random = createRng(seed);
  let last = 1, settling = 0;
  return (scale: number) => {
    if (scale !== last) settling = 6;
    last = scale;
    const late = random() < (settling-- > 0 ? 0.5 : share[scale]!);
    return late ? 25 : 12;
  };
}

/** Runs for `seconds` and gives each change with its time, and the share of frames late. */
function changesOf(controller: Controller, seconds: number, hz: number, frameMs: (scale: number) => number) {
  const changes: { at: number; scale: number }[] = [];
  let at = 0, late = 0, frames = 0, last = controller.scale;
  while (at < seconds * 1000) {
    const took = vsynced(frameMs(controller.scale), hz);
    at += took;
    frames++;
    if (took > 25) late++;
    const scale = controller.frame(took);
    if (scale !== last) changes.push({ at: at / 1000, scale });
    last = scale;
  }
  return { changes, late: late / frames };
}

/**
 * The same Air after a minute or two of the game: it has no fan and slows itself down, and the late frames then
 * grow with the pixels, step by step.
 */
const WARM: Record<number, number> = { 1: 0.95, 0.9: 0.7, 0.8: 0.34, 0.7: 0.2, 0.6: 0.09, 0.5: 0.04 };

function sharing(seed: number, share: Record<number, number>) {
  const random = createRng(seed);
  return (scale: number) => (random() < share[scale]! ? 25 : 12);
}

describe('a background of late frames after a burst of load: the picture comes back', () => {
  it.each([
    [60, 'quality', 0.06], [60, 'quality', 0.08], [60, 'quality', 0.1],
    [144, 'performance', 0.06], [144, 'performance', 0.08], [144, 'performance', 0.1],
  ] as const)('%i Hz, %s mode, %f of the frames late whatever the scale', (hz, mode, share) => {
    for (const seed of [1, 2, 3, 4]) {
      const controller = make(mode, hz);
      const machine = noisy(share, () => 500 / hz, hz, seed);
      held(controller, 60, hz, machine);
      // Two seconds of nothing but late frames.
      changesOf(controller, 2, hz, () => 2500 / hz);
      expect(controller.scale).toBeLessThan(0.9);
      const soon = held(controller, 180, hz, machine);
      expect(soon.changes).toBeLessThanOrEqual(16);
      expect(held(controller, 600, hz, machine).scale).toBeGreaterThan(0.9);
    }
  });
});

describe('a machine that no scale helps', () => {
  it('looks at the least scale ever more rarely: after a quarter of an hour, once in four minutes', () => {
    const controller = make('performance', 120);
    // Held to 60 frames a second, as a browser saving power holds a 120 Hz screen.
    const halfRate = () => 14;
    changesOf(controller, 900, 120, halfRate);
    const looks = changesOf(controller, 1200, 120, halfRate).changes.filter((c) => c.scale === 0.5);
    expect(looks.length).toBeGreaterThan(0);
    expect(looks.length).toBeLessThanOrEqual(5);
  });
});

describe('the scale settles where the machine is smooth', () => {
  it('goes down a warm machine step by step, though each step only thins the late frames, and stays there', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const controller = make('quality', 60);
      const machine = sharing(seed, WARM);
      changesOf(controller, 30, 60, machine);
      expect(controller.scale).toBeLessThanOrEqual(0.6);
      const rest = changesOf(controller, 90, 60, machine);
      expect(rest.changes.filter((c) => c.scale > 0.6)).toEqual([]);
      // At most one try of 0.6 and back, and a step down.
      expect(rest.changes.length).toBeLessThanOrEqual(3);
    }
  });

  it('follows the machine down as it warms, and does not go back up', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const controller = make('quality', 60);
      changesOf(controller, 90, 60, air(seed));
      expect(controller.scale).toBe(0.7);
      const machine = sharing(seed, WARM);
      // The machine warms in an instant here: a first step, judged against cool time, may be taken back and wait.
      changesOf(controller, 90, 60, machine);
      expect(controller.scale).toBeLessThanOrEqual(0.6);
      const rest = changesOf(controller, 180, 60, machine);
      // A try of 0.7 once in the three minutes at most, given up at once.
      expect(rest.changes.filter((c) => c.scale > 0.6).length).toBeLessThanOrEqual(1);
      expect(controller.scale).toBeLessThanOrEqual(0.6);
    }
  });

  it.each(['quality', 'performance'] as const)('%s mode, on the Air: at 0.7 within 15 s, and there it stays', (mode) => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const controller = make(mode, 60);
      const machine = air(seed);
      // Down by 0.7 and, within the first seconds there, one try of 0.8 and back.
      const first = changesOf(controller, 20, 60, machine);
      expect(first.changes.find((c) => c.scale === 0.7)!.at).toBeLessThan(12);
      expect(first.changes.length).toBeLessThanOrEqual(5);
      expect(controller.scale).toBe(0.7);
      const rest = changesOf(controller, 45, 60, machine);
      // At most one try upwards, and back.
      expect(rest.changes.length).toBeLessThanOrEqual(2);
      expect(rest.late).toBeLessThan(0.02);
      expect(controller.scale).toBe(0.7);
    }
  });

  it('does not climb from one scale that has failed straight on to the next', () => {
    const controller = make('quality', 60);
    changesOf(controller, 120, 60, sharing(1, WARM));
    expect(controller.scale).toBeLessThanOrEqual(0.6);
    // Long enough, on time but not calm, for every back-off to run out. Then nothing is late any more.
    let count = 0;
    changesOf(controller, 300, 60, () => (++count % 12 === 0 ? 25 : 12));
    const climbed = changesOf(controller, 180, 60, () => 12).changes;
    for (let i = 1; i < climbed.length; i++) {
      // Those the warm spell tried and gave up: each step before them has held a while.
      if (climbed[i]!.scale > 0.6 && climbed[i]!.scale <= 0.8) expect(climbed[i]!.at - climbed[i - 1]!.at).toBeGreaterThan(20);
    }
    expect(controller.scale).toBeGreaterThan(0.7);
  });

  it('tries a scale that has failed ever more rarely', () => {
    const controller = make('quality', 60);
    const machine = air(7);
    changesOf(controller, 60, 60, machine);
    const tries = changesOf(controller, 900, 60, machine).changes.filter((c) => c.scale > 0.7);
    // Once a minute at first, then every two, then every four.
    expect(tries.length).toBeLessThanOrEqual(6);
    for (let i = 1; i < tries.length; i++) expect(tries[i]!.at - tries[i - 1]!.at).toBeGreaterThan(55);
  });
});

describe('the settings', () => {
  it('reads ?scale=, within a quarter and full', () => {
    expect(parseScale('0.7')).toBe(0.7);
    expect(parseScale('3')).toBe(1);
    expect(parseScale('0')).toBe(0.25);
    expect([null, '', ' ', 'auto'].map(parseScale)).toEqual([null, null, null, null]);
  });

  it('takes the mode from ?mode=, then from what was remembered, else quality', () => {
    expect(parseMode('performance', 'quality')).toBe('performance');
    expect(parseMode(null, 'performance')).toBe('performance');
    expect(parseMode('fast', 'performance')).toBe('performance');
    expect(parseMode(null, null)).toBe('quality');
    expect(parseMode(null, 'junk')).toBe('quality');
  });

  it('goes from the most to the least a tier allows, in the fixed increments', () => {
    expect(scaleSteps(HIGH, SCALE_STEPS)).toEqual([1, 0.9, 0.8, 0.7, 0.6, 0.5]);
    expect(scaleSteps(getQuality('low').sceneScale, SCALE_STEPS)).toEqual([0.67, 0.6, 0.5]);
  });
});

describe('quality mode: full resolution first, down only below 60 fps', () => {
  it.each([60, 120, 144])('stays at full scale at %i Hz on a fast machine', (hz) => {
    expect(run(make('quality', hz), 300, hz, pixels(5, 2)).changes).toEqual([]);
  });

  it('stays at full scale at 144 Hz where full gives 72 fps, short of the screen', () => {
    expect(run(make('quality', 144), 300, 144, pixels(13)).changes).toEqual([]);
  });

  it.each([60, 120, 144])('comes down within a few seconds at %i Hz on a slow machine, and stays', (hz) => {
    const controller = make('quality', hz);
    run(controller, 8, hz, pixels(26));
    const later = run(controller, 300, hz, pixels(26));
    expect(later.fps).toBeGreaterThan(59);
    // The highest step that still gives 60 fps in whole refreshes of this screen.
    const holds = SCALE_STEPS.find((scale) => vsynced(pixels(26)(scale), hz) <= 1000 / 60 + 0.1)!;
    expect(controller.scale).toBe(holds);
  });

  it('does not swing with a machine just at the line: a step up that fails is tried ever more rarely', () => {
    const controller = make('quality', 60);
    run(controller, 10, 60, pixels(16.9));
    expect(controller.scale).toBe(0.9);
    expect(run(controller, 600, 60, pixels(16.9)).changes.length).toBeLessThanOrEqual(20);
    expect(run(controller, 300, 60, pixels(16.9)).changes.length).toBeLessThanOrEqual(6);
    expect(held(controller, 300, 60, pixels(16.9)).scale).toBeCloseTo(0.9, 2);
  });

  it('does not swing where a step up holds for a moment and then does not', () => {
    // Full scale is on time for its first two seconds, as a try finds it, and late from then on: as a machine
    // does that warms up, or is at the line.
    const controller = make('quality', 60);
    let atFull = 0;
    const machine = (scale: number) => {
      if (scale < 1) atFull = 0;
      const ms = scale === 1 && atFull > 2000 ? 20 : 12;
      atFull += vsynced(ms, 60);
      return ms;
    };
    run(controller, 30, 60, machine);
    expect(run(controller, 600, 60, machine).changes.length).toBeLessThanOrEqual(20);
  });

  it('returns to full within a minute and a half of a spike of load', () => {
    const controller = make('quality', 60);
    run(controller, 10, 60, pixels(40));
    expect(controller.scale).toBeLessThan(0.8);
    // A try up that failed during the spike holds the next back for a minute.
    run(controller, 90, 60, pixels(11));
    expect(controller.scale).toBe(1);
  });

  it('takes a display held at 30 fps after it was measured for what it is, and keeps full scale', () => {
    const controller = make('quality', 60);
    run(controller, 120, 30, pixels(12));
    expect(controller.scale).toBe(1);
  });
});

describe('performance mode: the refresh rate first', () => {
  it.each([60, 120, 144])('keeps full scale at %i Hz where it holds the rate', (hz) => {
    expect(run(make('performance', hz), 300, hz, pixels(6, 2)).changes).toEqual([]);
  });

  it.each([60, 120, 144])('settles on the highest scale that holds %i Hz', (hz) => {
    const frame = pixels(hz === 60 ? 26 : 12, 2);
    const controller = make('performance', hz);
    run(controller, 30, hz, frame);
    const later = run(controller, 300, hz, frame);
    const holds = SCALE_STEPS.find((scale) => frame(scale) <= 1000 / hz)!;
    expect(controller.scale).toBe(holds);
    expect(later.fps).toBeGreaterThan(hz * 0.98);
  });

  it('where even the floor misses the rate, keeps the highest scale with the best rate and does not hunt', () => {
    // Full: 20 ms. The floor gives 8 ms, two refreshes of 144 Hz, and so does everything up to 0.7.
    const controller = make('performance', 144);
    run(controller, 30, 144, pixels(20));
    expect(controller.scale).toBe(0.7);
    // Five minutes: a few short tries up, and a look at the floor each minute, which change it twice each.
    expect(run(controller, 300, 144, pixels(20)).changes.length).toBeLessThanOrEqual(20);
  });

  it('gives back full scale when fewer pixels do not help', () => {
    const controller = make('performance', 144);
    run(controller, 60, 144, () => 10);
    expect(controller.scale).toBe(1);
    // The floor is looked at again each minute, in case what made the frames long has gone.
    expect(run(controller, 300, 144, () => 10).changes.length).toBeLessThanOrEqual(12);
  });
});

describe('a load that passes never leaves the wrong scale for good', () => {
  /** What `pixels(26)` costs beside `load` ms of something else: at 60 Hz, 0.7 is the best scale without it. */
  const loaded = (load: number) => (scale: number) => pixels(26)(scale) + load;

  it.each([
    ['one that even the floor missed by far', 25],
    ['one after which frames take as long as before at the scale it left', 10],
  ])('%s', (_, load) => {
    const controller = make('quality', 60);
    run(controller, 60, 60, loaded(load));
    run(controller, 300, 60, loaded(0));
    expect(controller.scale).toBe(0.7);
    expect(run(controller, 60, 60, loaded(0)).fps).toBeGreaterThan(59);
  });

  it('a long one, on a screen at 144 Hz in performance mode', () => {
    const controller = make('performance', 144);
    run(controller, 600, 144, (scale) => pixels(12, 2)(scale) + 12);
    run(controller, 600, 144, pixels(12, 2));
    expect(controller.scale).toBe(0.7);
  });
});

describe('at the floor', () => {
  it('waits longer after a failed step up, however often a few frames are late', () => {
    // 0.5 holds 60 but for four frames every 5 s; 0.6 does not.
    const controller = make('quality', 60);
    let sinceHitch = 0, hitches = 0;
    const machine = (scale: number) => {
      const ms = scale > 0.5 ? 18 : sinceHitch > 5000 && hitches < 4 ? 20 : 12;
      if (sinceHitch > 5000 && ++hitches >= 4) sinceHitch = hitches = 0;
      sinceHitch += vsynced(ms, 60);
      return ms;
    };
    run(controller, 30, 60, machine);
    expect(run(controller, 300, 60, machine).changes.length).toBeLessThanOrEqual(16);
  });

  it('is back at the best scale about a minute after a load that left it at half the rate', () => {
    const controller = make('quality', 60);
    run(controller, 60, 60, (scale) => pixels(26)(scale) + 10);
    run(controller, 75, 60, pixels(26));
    expect(controller.scale).toBe(0.7);
    expect(run(controller, 30, 60, pixels(26)).fps).toBeGreaterThan(59);
  });
});

describe('climbing back', () => {
  /** A controller at the floor on a machine that now has room to spare. */
  const atFloor = (mode: ScaleMode, hz: number) => {
    const controller = make(mode, hz);
    run(controller, 30, hz, (scale) => 400 * scale * scale + 4);
    expect(controller.scale).toBe(0.5);
    return controller;
  };

  /** Frames of `ms`, of which two in a row are late every `every` frames, for `seconds`. */
  function hitching(controller: Controller, seconds: number, ms: number, every: number) {
    for (let at = 0, frame = 0; at < seconds * 1000; frame++) {
      const took = frame % every < 2 ? 2 * ms : ms;
      at += took;
      controller.frame(took);
    }
  }

  it('gets to full scale although two frames are late every second', () => {
    const controller = atFloor('quality', 60);
    hitching(controller, 120, 1000 / 60, 57);
    expect(controller.scale).toBe(1);
  });

  it('judges a try by the share of late frames, not their number: the same at 144 Hz', () => {
    const controller = atFloor('performance', 144);
    hitching(controller, 120, 1000 / 144, 100);
    expect(controller.scale).toBe(1);
  });

  it('waits no longer than at first once the canvas or the tank has changed', () => {
    // Every try of a step up fails, so the waits grow long.
    const controller = make('quality', 60);
    run(controller, 600, 60, pixels(16.9));
    expect(controller.scale).toBe(0.9);
    controller.restart();
    run(controller, 8, 60, pixels(12));
    expect(controller.scale).toBe(1);
  });
});

describe('limits', () => {
  it('quality mode does not accept 55 fps on a screen at 165 Hz', () => {
    const controller = make('quality', 165);
    run(controller, 30, 165, (scale) => pixels(17)(scale));
    expect(controller.scale).toBeLessThan(1);
  });

  it('brings a machine under 4 frames a second down', () => {
    const controller = make('quality', 60);
    run(controller, 60, 60, pixels(900, 100));
    expect(controller.scale).toBe(0.5);
  });

  it('takes a few long frames among others for pauses', () => {
    const controller = make('quality', 60);
    for (let i = 0; i < 3600; i++) controller.frame(i % 300 < 2 && i > 100 ? 400 : 1000 / 60);
    expect(controller.scale).toBe(1);
  });
});

describe('changes while running', () => {
  it('follows the window to another screen', () => {
    const frame = pixels(12, 2);
    const controller = make('performance', 60);
    run(controller, 30, 60, frame);
    expect(controller.scale).toBe(1);
    controller.setRefresh(144);
    run(controller, 30, 144, frame);
    expect(controller.scale).toBe(0.7);
    controller.setRefresh(60);
    run(controller, 60, 60, frame);
    expect(controller.scale).toBe(1);
  });

  it('switches mode at once: quality goes straight back to full', () => {
    const controller = make('performance', 144);
    run(controller, 30, 144, pixels(12, 2));
    controller.setMode('quality');
    expect(controller.scale).toBe(1);
    expect(run(controller, 60, 144, pixels(12, 2)).changes).toEqual([]);
  });

  it('raises the refresh rate it was given when frames keep coming faster, and never lowers it', () => {
    const controller = make('performance', 60);
    run(controller, 5, 144, pixels(5, 2));
    expect(controller.refresh).toBe(144);
    run(controller, 30, 60, pixels(30));
    expect(controller.refresh).toBe(144);
  });

  it('takes no notice of a hitch now and then, or of a hidden tab', () => {
    const controller = make('quality', 60);
    for (let i = 0; i < 3600; i++) controller.frame(i % 200 === 100 ? 90 : 1000 / 60);
    controller.frame(120_000);
    for (let i = 0; i < 10; i++) controller.frame(90);
    expect(controller.scale).toBe(1);
  });

  it('forgets what it counted when interrupted', () => {
    const controller = make('quality', 60);
    for (let i = 0; i < 40; i++) controller.frame(40);
    const scale = controller.scale;
    controller.interrupt();
    for (let i = 0; i < 24; i++) controller.frame(40);
    expect(controller.scale).toBe(scale);
  });
});

describe('the refresh rate', () => {
  it('is snapped to the rates screens have', () => {
    expect([59.94, 61, 47.95, 74.9, 119.88, 143.86, 164.9, 239].map(snapRefresh)).toEqual([60, 60, 48, 75, 120, 144, 165, 240]);
    expect(snapRefresh(29.97)).toBe(30);
    expect(snapRefresh(83)).toBe(83);
    expect(snapRefresh(2000)).toBe(360);
  });

  it.each([60, 120, 144, 165])('is read as %i Hz through the busy frames of loading', (hz) => {
    const meter = createRefreshMeter();
    for (let i = 0; i < 120; i++) meter.add(i % 3 === 0 ? 40 : 1000 / hz + (i % 2 ? 0.4 : -0.4));
    expect(meter.rate()).toBe(hz);
  });

  it('is not read as a slow screen from a page that is slow and uneven', () => {
    const meter = createRefreshMeter();
    for (let i = 0; i < 120; i++) meter.add(33 + ((i * 37) % 50));
    expect(meter.rate()).toBeNull();
    meter.clear();
    for (let i = 0; i < 120; i++) meter.add(1000 / 30 + (i % 2 ? 0.3 : -0.3));
    expect(meter.rate()).toBe(30);
  });

  it.each([60, 120, 144, 165])('is read as %i Hz once the tank is ready, however busy loading was', (hz) => {
    const reader = createRefreshReader();
    // While shaders compile, each frame takes two refreshes: none of it counts.
    for (let i = 0; i < 600; i++) expect(reader.add(2000 / hz)).toBeNull();
    reader.start();
    expect(reader.reading).toBe(true);
    let read = reader.add(90);
    while (reader.reading) read = reader.add(1000 / hz);
    expect(read).toBe(hz);
  });

  it('is read anew after a move to another screen, also during the first reading, but not before it', () => {
    const reader = createRefreshReader();
    reader.again();
    expect(reader.reading).toBe(false);
    reader.start();
    for (let i = 0; i < 10; i++) reader.add(1000 / 60);
    reader.again();
    let read: number | null = null;
    while (reader.reading) read = reader.add(1000 / 144);
    expect(read).toBe(144);
    reader.again();
    expect(reader.reading).toBe(true);
  });

  it('is unknown from too few frames', () => {
    const meter = createRefreshMeter();
    for (let i = 0; i < 5; i++) meter.add(16.7);
    expect(meter.rate()).toBeNull();
  });
});
