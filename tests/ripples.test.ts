// What the ripples are told of the stir, seen in the uniforms their passes take.
import * as THREE from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { TANK } from '../src/sim/tank';
import { createRipples } from '../src/water/ripples';

const made = vi.hoisted(() => [] as { name: string; value: unknown }[]);
vi.mock('three/tsl', async (original) => {
  const actual = await original<typeof import('three/tsl')>();
  return {
    ...actual,
    uniform: (...args: Parameters<typeof actual.uniform>) => {
      const one = actual.uniform(...args);
      made.push(one as unknown as (typeof made)[number]);
      return one;
    },
  };
});

/** Takes every call and does nothing: the passes themselves are not run. */
const renderer = new Proxy({}, { get: () => () => null }) as THREE.WebGPURenderer;
const value = (name: string) => made.find((one) => one.name === name)!.value;

test('a tank that takes over a stir not yet died away draws no streak to it from its middle', () => {
  const ripples = createRipples(renderer, TANK, 16, []);
  ripples.stir({ x: 0.3, y: 0.3, z: 0.1, vx: 0, vy: 0, strength: 1e-4, tap: 0, aimX: 0.3, aimZ: 0.1 });
  expect(value('rippleStirFrom')).toEqual(new THREE.Vector2(0.3, 0.1));
  expect(value('rippleStirTo')).toEqual(new THREE.Vector2(0.3, 0.1));
  expect(value('rippleStirRise')).toBeCloseTo(0, 12);
  expect(value('rippleStirLightRise')).toBeCloseTo(0, 12);
  // The next step draws the path from there.
  ripples.stir({ x: 0.31, y: 0.3, z: 0.1, vx: 0, vy: 0, strength: 0.5, tap: 0, aimX: 0.31, aimZ: 0.1 });
  expect(value('rippleStirFrom')).toEqual(new THREE.Vector2(0.3, 0.1));
  expect(value('rippleStirLightRise')).toBeLessThan(0);
});
