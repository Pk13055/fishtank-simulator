import { describe, expect, test } from 'vitest';
import { createLoop } from '../src/sim/loop';
import { createRng } from '../src/sim/rng';
import { DEFAULT_SETTINGS, parseSettings } from '../src/sim/settings';
import { cameraFrame, fitFrame, tankDims, waterPath } from '../src/sim/tank';

describe('settings', () => {
  test('bad URL values never break settings', () => {
    expect(parseSettings(new URLSearchParams('clarity=abc&lamp=&size=500'))).toEqual({ size: 130, clarity: 0.75, lamp: 0.7 });
    expect(parseSettings(new URLSearchParams('clarity=7&lamp=-2&size=60'))).toEqual({ size: 60, clarity: 1, lamp: 0 });
  });

  test('a blank value is no value, not 0', () => {
    expect(parseSettings(new URLSearchParams('clarity=%20&lamp=+%09&size=%20'))).toEqual(DEFAULT_SETTINGS);
  });

  test('no URL values give the defaults', () => {
    expect(DEFAULT_SETTINGS).toEqual({ size: 130, clarity: 0.75, lamp: 0.7 });
    expect(parseSettings(new URLSearchParams())).toEqual(DEFAULT_SETTINGS);
  });
});

describe('tank', () => {
  test('130 cm tank', () => expect(tankDims(130)).toEqual({ width: 1.3, height: 0.74, depth: 0.7 }));

  test('the shared dimensions are not to be written to', () => {
    const dims = tankDims(130);
    // @ts-expect-error `tankDims` hands out its own table's entry.
    const write = () => (dims.width = 1);
    expect(write).toBeTypeOf('function');
  });

  test('60 and 95 cm tanks', () => {
    expect(tankDims(60)).toEqual({ width: 0.6, height: 0.35, depth: 0.32 });
    expect(tankDims(95)).toEqual({ width: 0.95, height: 0.545, depth: 0.51 });
  });

  test('camera frames the tank from in front of the pane', () => {
    const frame = cameraFrame(tankDims(130));
    expect(frame.fovDeg).toBe(37);
    expect(frame.y).toBeCloseTo(0.4181);
    expect(frame.targetY).toBeCloseTo(0.4033);
    // 0.35 + 0.425 * 0.74 / tan(18.5 deg)
    expect(frame.z).toBeCloseTo(1.289941, 5);
  });

  test('frame is always 16:9 inside the window', () => {
    expect(fitFrame(1920, 1080)).toEqual({ width: 1920, height: 1080 });
    expect(fitFrame(1000, 1000)).toEqual({ width: 1000, height: 562 });
    expect(fitFrame(3000, 900)).toEqual({ width: 1600, height: 900 });
  });

  test('water path counts only the part behind the front pane', () => {
    expect(waterPath({ x: 0, y: 0, z: -0.35 }, { x: 0, y: 0, z: 1.35 }, 0.35)).toBeCloseTo(0.7);
    expect(waterPath({ x: 0, y: 0, z: 0.35 }, { x: 0, y: 0, z: 1.35 }, 0.35)).toBeCloseTo(0);
  });

  test('a point in front of the pane has no water path, even past the camera', () => {
    const cam = { x: 0, y: 0, z: 1.35 };
    expect(waterPath({ x: 0, y: 0, z: 0.5 }, cam, 0.35)).toBe(0);
    expect(waterPath({ x: 0, y: 0, z: 2 }, cam, 0.35)).toBe(0);
  });
});

describe('loop', () => {
  test('a long pause does not fast-forward', () => {
    let n = 0; const loop = createLoop(() => { n++; });
    loop.advance(300); expect(n).toBeLessThanOrEqual(6);
  });

  test('a clock that runs backwards counts as no time', () => {
    let n = 0; const loop = createLoop(() => { n++; });
    expect(loop.advance(-5)).toBe(0);
    loop.advance(1 / 60);
    expect(n).toBe(1);
  });

  test('a second of 144 Hz frames makes 60 steps', () => {
    let n = 0; const loop = createLoop(() => { n++; });
    for (let i = 0; i < 144; i++) loop.advance(1 / 144);
    expect(n).toBe(60);
  });

  test('two 1/120 s frames make one step', () => {
    let n = 0; const loop = createLoop(() => { n++; });
    loop.advance(1 / 120); loop.advance(1 / 120); expect(n).toBe(1);
  });

  test('steps are 1/60 s, time counts them and advance returns the leftover fraction', () => {
    const steps: number[] = [];
    const loop = createLoop((dt) => { steps.push(dt); });
    expect(loop.advance(2.5 / 60)).toBeCloseTo(0.5);
    expect(steps).toEqual([1 / 60, 1 / 60]);
    expect(loop.time).toBeCloseTo(2 / 60);
  });
});

describe('rng', () => {
  test('same seed, same numbers', () => {
    const a = createRng(7), b = createRng(7); expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  test('different seeds differ and values stay in [0, 1)', () => {
    const a = createRng(7), b = createRng(8);
    expect(a()).not.toBe(b());
    for (let i = 0; i < 1000; i++) {
      const value = a();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});
