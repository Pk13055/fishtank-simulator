import { describe, expect, it } from 'vitest';
import { createLampSwitch, lampCurve, setDay, sunNow, type DayClock } from '../src/sim/dayClock';
import { CYCLE_START, DAY_SECONDS, EVENING_SECONDS, sunAt, type SunState } from '../src/sim/dayCycle';

const CYCLE = DAY_SECONDS + EVENING_SECONDS;

describe('the day clock', () => {
  it('runs on from wherever the day is put', () => {
    const clock: DayClock = { held: null, shift: 0 };
    expect(sunNow(clock, 40)).toBe(CYCLE_START + 40);
    setDay(clock, 450, true, 40);
    expect(sunNow(clock, 40)).toBe(450);
    expect(sunNow(clock, 100)).toBe(510);
  });

  it('holds a time, and runs on from it when let go', () => {
    const clock: DayClock = { held: null, shift: 0 };
    setDay(clock, 300, false, 40);
    expect(sunNow(clock, 500)).toBe(300);
    setDay(clock, 300, true, 500);
    expect(sunNow(clock, 520)).toBe(320);
  });
});

describe('the lamp curve', () => {
  const sun: SunState = { azimuth: 0, elevation: 0, strength: 0, warmth: 0, daylight: 0 };

  it('is full at sunrise, a third through the middle of the day, and full again by sunset and through the night', () => {
    expect(lampCurve(0)).toBe(1);
    for (let s = 150; s <= DAY_SECONDS - 150; s += 15) expect(lampCurve(s)).toBe(0.33);
    expect(lampCurve(DAY_SECONDS)).toBe(1);
    expect(lampCurve(DAY_SECONDS + EVENING_SECONDS / 2)).toBe(1);
  });

  it('dips to 17% while the rays are orange, after sunrise and before sunset', () => {
    for (const s of [90, DAY_SECONDS - 90]) {
      expect(lampCurve(s)).toBe(0.17);
      expect(sunAt(s, sun).strength).toBe(1);
      expect(sun.warmth).toBeGreaterThan(0.5);
    }
  });

  it('falls to the dip and comes back up from it, the same at both ends of the day', () => {
    for (let s = 1; s <= 90; s++) expect(lampCurve(s)).toBeLessThan(lampCurve(s - 1));
    for (let s = 91; s <= 150; s++) expect(lampCurve(s)).toBeGreaterThan(lampCurve(s - 1));
    for (let s = 0; s <= DAY_SECONDS / 2; s++) expect(lampCurve(DAY_SECONDS - s)).toBeCloseTo(lampCurve(s));
  });

  it('never jumps, over any number of days', () => {
    for (let s = -CYCLE; s < CYCLE * 2; s++) expect(Math.abs(lampCurve(s + 1) - lampCurve(s))).toBeLessThan(0.02);
    expect(lampCurve(CYCLE * 3 + 300)).toBe(0.33);
  });
});

describe('the lamp switch', () => {
  const NOON = DAY_SECONDS / 2;

  it('follows the curve until it is taken by hand', () => {
    const lamp = createLampSwitch();
    expect(lamp.level(0.7, NOON)).toBe(0.33);
    expect(lamp.level(0.7, 0)).toBe(1);
  });

  it('leaves a lamp set by hand until the curve comes to meet it, so that it never jumps', () => {
    const lamp = createLampSwitch();
    lamp.byHand(true);
    let before = 0.4;
    let followed = false;
    for (let s = NOON; s <= DAY_SECONDS; s++) {
      lamp.follow(0.4, s);
      const level = lamp.level(0.4, s);
      expect(Math.abs(level - before)).toBeLessThan(0.02);
      followed ||= level === lampCurve(s) && level > 0.4;
      before = level;
    }
    expect(followed).toBe(true);
    expect(before).toBe(1);
  });

  it('rejoins the curve when set by hand to its lowest', () => {
    const lamp = createLampSwitch();
    lamp.byHand(true);
    lamp.follow(0.33, NOON);
    expect(lamp.level(0.33, DAY_SECONDS)).toBe(1);
  });

  it('is not given up by being read at another time, as a tank being rebuilt reads it', () => {
    const lamp = createLampSwitch();
    lamp.byHand(true);
    lamp.follow(0.4, NOON);
    lamp.level(0.4, 0);
    expect(lamp.level(0.4, NOON)).toBe(0.4);
  });

  it('goes back to the curve when released', () => {
    const lamp = createLampSwitch();
    lamp.byHand(true);
    lamp.follow(0.4, NOON);
    lamp.byHand(false);
    expect(lamp.level(0.4, NOON)).toBe(0.33);
  });
});
