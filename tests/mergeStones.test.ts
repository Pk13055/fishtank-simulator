import * as THREE from 'three/webgpu';
import { expect, it } from 'vitest';
import { mergeStones } from '../src/decor/mergeStones';

it('lays every stone into one mesh where instancing drew it: place, normal, own height and tone', () => {
  const shape = new THREE.IcosahedronGeometry(1, 0).toNonIndexed();
  const other = new THREE.BoxGeometry(2, 2, 2);
  const placed = (x: number, turn: number, flat: number) =>
    new THREE.Matrix4().compose(
      new THREE.Vector3(x, 0.1, -0.2),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, turn, -0.2, 'YXZ')),
      new THREE.Vector3(0.01, 0.01 * flat, 0.01),
    );
  const stones = [
    { geometry: shape, matrix: placed(0, 1, 0.5), tone: new THREE.Color(0.2, 0.3, 0.4) },
    { geometry: other, matrix: placed(0.4, 2, 0.7), tone: new THREE.Color(0.9, 0.8, 0.7) },
  ];
  const merged = mergeStones(stones);
  const { position, normal, color, stoneHeight } = merged.attributes as Record<string, THREE.BufferAttribute>;
  expect(position!.count).toBe(shape.getAttribute('position').count + other.getAttribute('position').count);
  expect(merged.index!.count).toBe(shape.getAttribute('position').count + other.index!.count);
  let at = 0;
  for (const { geometry, matrix, tone } of stones) {
    const turn = new THREE.Matrix3().getNormalMatrix(matrix);
    const own = geometry.getAttribute('position');
    for (let i = 0; i < own.count; i++, at++) {
      const where = new THREE.Vector3().fromBufferAttribute(own, i).applyMatrix4(matrix);
      expect(new THREE.Vector3().fromBufferAttribute(position!, at).distanceTo(where)).toBeLessThan(1e-7);
      const facing = new THREE.Vector3().fromBufferAttribute(geometry.getAttribute('normal'), i).applyMatrix3(turn).normalize();
      expect(new THREE.Vector3().fromBufferAttribute(normal!, at).distanceTo(facing)).toBeLessThan(1e-6);
      expect(stoneHeight!.getX(at)).toBeCloseTo(own.getY(i), 6);
      expect([color!.getX(at), color!.getY(at), color!.getZ(at)].map((v) => v.toFixed(5))).toEqual([tone.r, tone.g, tone.b].map((v) => v.toFixed(5)));
    }
  }
});
