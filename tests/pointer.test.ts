import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { trackPointer } from '../src/ui/pointer';

type Init = { type?: string; id?: number; x?: number; y?: number; button?: number; at?: number };
let heard: Map<string, (event: object) => void>;
let canvas: HTMLCanvasElement;
const fire = (name: string, { type = 'touch', id = 1, x = 50, y = 50, button = 0, at = 0 }: Init = {}) =>
  heard.get(name)!({ pointerType: type, pointerId: id, clientX: x, clientY: y, button, timeStamp: at });

beforeEach(() => {
  heard = new Map();
  const addEventListener = (name: string, listener: (event: object) => void) => heard.set(name, listener);
  vi.stubGlobal('window', { addEventListener });
  canvas = {
    addEventListener,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
  } as unknown as HTMLCanvasElement;
});
afterEach(() => void vi.unstubAllGlobals());

test('the mouse clicks as it is pressed, where it is', () => {
  const pointer = trackPointer(canvas);
  fire('pointerdown', { type: 'mouse', x: 75, y: 25 });
  expect(pointer).toMatchObject({ clicks: 1, clickX: 0.5, clickY: 0.5, inside: true });
  fire('pointerdown', { type: 'mouse', button: 2 });
  fire('pointerup', { type: 'mouse' });
  expect(pointer).toMatchObject({ clicks: 1, inside: true });
});

test('a tap clicks on lifting, where the finger was, and the finger is then gone', () => {
  const pointer = trackPointer(canvas);
  fire('pointerdown', { x: 75, y: 25 });
  expect(pointer).toMatchObject({ clicks: 0, inside: true, x: 0.5 });
  fire('pointermove', { x: 78, y: 25, at: 50 });
  fire('pointerup', { x: 78, y: 25, at: 180 });
  expect(pointer).toMatchObject({ clicks: 1, clickY: 0.5, inside: false });
  expect(pointer.clickX).toBeCloseTo(0.56);
});

test.each([
  ['a drag', () => {
    fire('pointerdown');
    fire('pointermove', { x: 80, at: 90 });
    // Even one that ends where it began.
    fire('pointermove', { at: 180 });
    fire('pointerup', { at: 200 });
  }],
  ['a finger held down for long', () => {
    fire('pointerdown');
    fire('pointerup', { at: 900 });
  }],
  ['a touch the browser took over', () => {
    fire('pointerdown');
    fire('pointercancel', { at: 90 });
    fire('pointerup', { at: 100 });
  }],
  ['a finger whose landing the panel used up', () => {
    fire('pointermove', { at: 50 });
    fire('pointerup', { at: 100 });
  }],
])('%s does not click', (_, act) => {
  const pointer = trackPointer(canvas);
  act();
  expect(pointer).toMatchObject({ clicks: 0, inside: false });
});

test('a finger moves the pointer, and a second one is ignored', () => {
  const pointer = trackPointer(canvas);
  fire('pointerdown');
  fire('pointermove', { x: 100, at: 90 });
  expect(pointer).toMatchObject({ x: 1, inside: true });
  fire('pointerdown', { id: 2, x: 0, at: 100 });
  fire('pointermove', { id: 2, x: 10, at: 110 });
  fire('pointerup', { id: 2, x: 10, at: 120 });
  expect(pointer).toMatchObject({ x: 1, inside: true, clicks: 0 });
});
