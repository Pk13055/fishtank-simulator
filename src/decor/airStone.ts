// The air stones the bubble columns rise from, and their air lines.
import { color, mix, mx_noise_float, mx_worley_noise_float, positionWorld, smoothstep } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { AIR_STONE_HEIGHT, groundHeight, type BubbleSource } from '../sim/layout';
import type { TankDims } from '../sim/tank';

const STONE_RADIUS = 0.015;
const LINE_RADIUS = 0.0025;
/** Grains and pores per metre across the stone. */
const PORE_FREQUENCY = 420;

/** One mesh of all the stones and their air lines. `stones` are the sources at their tops. */
export function createAirStones(d: TankDims, stones: readonly BubbleSource[]): THREE.Mesh {
  const parts = stones.flatMap(({ x, y, z }) => {
    const stone = new THREE.CylinderGeometry(STONE_RADIUS * 0.92, STONE_RADIUS, AIR_STONE_HEIGHT, 20);
    stone.translate(x, y - AIR_STONE_HEIGHT / 2, z);

    // Along the gravel to the back pane, half buried, wandering a little as a soft tube lies.
    const points = [0, 0.3, 0.65, 1].map((t, i) => {
      const atZ = THREE.MathUtils.lerp(z - STONE_RADIUS * 0.8, -d.depth / 2 + LINE_RADIUS, t);
      const atX = x + [0, 0.007, -0.003, 0.004][i]!;
      return new THREE.Vector3(atX, groundHeight(atX, atZ, d) + (i === 0 ? y - groundHeight(x, z, d) - 0.005 : 0.001), atZ);
    });
    const line = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 24, LINE_RADIUS, 6);
    return [stone, line];
  });

  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.95 });
  const grain = smoothstep(0.15, 0.7, mx_worley_noise_float(positionWorld.mul(PORE_FREQUENCY)));
  const tone = mx_noise_float(positionWorld.mul(PORE_FREQUENCY * 0.4)).add(0.5).saturate();
  material.colorNode = mix(color(0x2c3436), color(0x10151a), grain).mul(tone.add(0.5));

  const mesh = new THREE.Mesh(mergeGeometries(parts), material);
  for (const part of parts) part.dispose();
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
