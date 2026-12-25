import { expect, test } from 'vitest';
import { createLean } from '../src/sim/lean';
import { createStir, stirPoint } from '../src/sim/stir';
import { cameraFrame, tankDims } from '../src/sim/tank';

const dt = 1 / 60, d = tankDims(130);

test('a still or absent pointer leaves the water alone', () => {
  const s = createStir(d);
  for (let i = 0; i < 300; i++) s.step(dt, { x: 0.1, y: 0.4, z: 0 }, 0); expect(s.state.strength).toBeLessThan(0.01);
  for (let i = 0; i < 300; i++) s.step(dt, null, 0); expect(s.state.strength).toBeLessThan(0.01);
});

test('faster movement stirs more, never above 1, and settles within 3 s', () => {
  const run = (v: number) => { const s = createStir(d); for (let i = 0; i < 30; i++) s.step(dt, { x: -0.3 + v * i * dt, y: 0.4, z: 0 }, 0); return s; };
  const slow = run(0.1), fast = run(0.8);
  expect(fast.state.strength).toBeGreaterThan(slow.state.strength); expect(run(50).state.strength).toBeLessThanOrEqual(1);
  for (let i = 0; i < 180; i++) fast.step(dt, null, 0); expect(fast.state.strength).toBeLessThan(0.05);
});

test('coming back in elsewhere is not a huge swipe', () => {
  const s = createStir(d); for (let i = 0; i < 60; i++) s.step(dt, { x: -0.6, y: 0.4, z: 0 }, 0);
  for (let i = 0; i < 60; i++) s.step(dt, null, 0); s.step(dt, { x: 0.6, y: 0.4, z: 0 }, 0); expect(s.state.strength).toBeLessThan(0.1);
});

test('a fast swipe travels in short steps from where it was', () => {
  const s = createStir(d);
  s.step(dt, { x: -0.6, y: 0.4, z: 0 }, 0);
  for (let i = 0; i < 60; i++) {
    const before = s.state.x;
    s.step(dt, { x: 0.6, y: 0.4, z: 0 }, 0);
    expect(s.previous.x).toBe(before);
    expect(s.state.x - before).toBeLessThanOrEqual(0.04);
  }
  expect(s.state.x).toBeCloseTo(0.6, 2);
});

test('clicks are counted through to the state', () => {
  const s = createStir(d);
  s.step(dt, { x: 0, y: 0.4, z: 0 }, 2);
  expect(s.state.tap).toBe(2);
});

test('a click lands under the pointer, not under the finger trailing it', () => {
  const s = createStir(d);
  s.step(dt, { x: -0.5, y: 0.4, z: 0 }, 0);
  s.step(dt, { x: 0.5, y: 0.4, z: 0.1 }, 1);
  expect(s.state.x).toBeLessThan(0);
  expect(s.state.aimX).toBe(0.5);
  expect(s.state.aimZ).toBe(0.1);
});

/** The point stirred by the view ray that meets the back pane at height `y`, straight ahead. */
function pointAt(y: number) {
  const eye = cameraFrame(d);
  const origin = { x: 0, y: eye.y, z: eye.z };
  return stirPoint(d, origin, { x: 0, y: y - eye.y, z: -d.depth / 2 - eye.z }, { x: 0, y: 0, z: 0 });
}

test('the cursor stirs at mid-depth everywhere in the picture, up to its top edge', () => {
  const eye = cameraFrame(d);
  // The view ray through the middle of the top edge, at the depth of the back pane.
  const top = eye.y + (eye.z + d.depth / 2) * Math.tan((eye.fovDeg / 2) * (Math.PI / 180) - Math.atan((eye.y - eye.targetY) / eye.z));
  let last = -Infinity;
  for (let share = 0.1; share <= 1; share += 0.05) {
    const point = pointAt(share * top);
    expect(point.z).toBeCloseTo(0);
    expect(point.y).toBeGreaterThan(last);
    last = point.y;
  }
  expect(last).toBeGreaterThan(d.framedHeight);
  expect(last).toBeLessThan(d.waterHeight);
});

test('the stirred point stays inside the tank', () => {
  const eye = cameraFrame(d);
  const p = stirPoint(d, { x: 0, y: eye.y, z: eye.z }, { x: 3, y: -2, z: -1 }, { x: 0, y: 0, z: 0 });
  expect(Math.abs(p.x)).toBeLessThanOrEqual(d.width / 2);
  expect(p.y).toBeGreaterThanOrEqual(0);
  expect(Math.abs(p.z)).toBeLessThanOrEqual(d.depth / 2);
});

/** A finger and the lean it causes, stepped together; `x` of null means the pointer is away. */
function leaning() {
  const stir = createStir(d);
  const lean = createLean();
  return {
    lean,
    step(x: number | null) {
      stir.step(dt, x === null ? null : { x, y: 0.4, z: 0 }, 0);
      lean.step(dt, stir.state, stir.previous);
    },
  };
}
const size = (l: { offsetX: number; offsetY: number; offsetZ: number }) => Math.hypot(l.offsetX, l.offsetY, l.offsetZ);

test('things lean along the movement and ease back', () => {
  const s = leaning();
  for (let i = 0; i < 60; i++) s.step(0);
  expect(size(s.lean.state)).toBe(0);
  for (let i = 0; i < 40; i++) s.step(i * 0.012);
  expect(s.lean.state.offsetX).toBeGreaterThan(0.3);
  for (let i = 0; i < 180; i++) s.step(null);
  expect(size(s.lean.state)).toBeLessThan(0.02);
});

test('the lean never jumps when the stir starts, stops or comes back elsewhere', () => {
  const s = leaning();
  const script = (i: number) => (i < 40 ? -0.6 + i * 0.015 : i < 60 ? null : i < 100 ? 0.6 - (i - 60) * 0.015 : null);
  let last = { ...s.lean.state };
  for (let i = 0; i < 200; i++) {
    s.step(script(i));
    const now = s.lean.state;
    expect(Math.hypot(now.offsetX - last.offsetX, now.offsetY - last.offsetY, now.offsetZ - last.offsetZ)).toBeLessThan(0.08);
    // The place of the lean only moves fast while there is next to nothing leaning.
    if (size(last) > 0.05) expect(Math.abs(now.x - last.x)).toBeLessThanOrEqual(0.13);
    last = { ...now };
  }
});
