import { expect, test } from 'vitest';
import { flowClock } from '../src/decor/volcano';

/** A stand-in for the lava's noise, which drifts with time: the drawing fades between it at two times. */
const drawn = (seconds: number) => {
  const { time, earlier, blend } = flowClock(seconds);
  const noise = (t: number) => Math.sin(t * 1.7) + Math.sin(t * 0.31);
  return noise(time) * (1 - blend) + noise(earlier) * blend;
};

test('the lava’s drift runs on without a jump, also where its clock starts over', () => {
  let largest = 0;
  for (const hours of [1, 2, 24]) {
    for (let t = hours * 3600 - 40; t < hours * 3600 + 40; t += 1 / 60) {
      largest = Math.max(largest, Math.abs(drawn(t + 1 / 60) - drawn(t)));
    }
  }
  // A frame's drift of the stand-in is at most (1.7 + 0.31) / 60.
  expect(largest).toBeLessThan(0.1);
});

test('the clock stays small, and for all but the last seconds of each hour it is the plain time', () => {
  for (const seconds of [0, 14, 599, 3500, 3600 * 30 + 14]) {
    expect(flowClock(seconds)).toMatchObject({ time: seconds % 3600, blend: 0 });
  }
  const late = flowClock(3600 * 1000 - 0.5);
  expect(late.time).toBeLessThan(3600);
  expect(late.blend).toBeGreaterThan(0.9);
});
