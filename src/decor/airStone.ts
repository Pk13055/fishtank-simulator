// The air stones the bubble columns rise from, and their air lines.
import { bumpMap, color, mix, mx_noise_float, mx_worley_noise_float, positionWorld, smoothstep } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { AIR_STONE_HEIGHT, groundHeight, type BubbleSource } from '../sim/layout';
import type { TankDims } from '../sim/tank';

const STONE_RADIUS = 0.015;
const LINE_RADIUS = 0.0025;
/** Grains and pores per metre across the stone. */
const PORE_FREQUENCY = 520;
/** Depth of the pores as the light sees them, metres. */
const PORE_DEPTH = 0.0012;

/** Outline of a stone from its foot to the middle of its top, as [radius, height] in its own radius and height. */
const PROFILE = [
  [0.86, 0], [0.98, 0.12], [1, 0.45], [0.96, 0.74], [0.86, 0.91], [0.66, 0.985], [0.35, 1], [0, 1],
] as const;

/**
 * The air stones and their air lines: pale sintered stone, full of pores, and soft clear tube. `stones` are the
 * sources at their tops.
 */
export function createAirStones(d: TankDims, stones: readonly BubbleSource[]): THREE.Group {
  const pucks: THREE.BufferGeometry[] = [];
  const lines: THREE.BufferGeometry[] = [];
  for (const { x, y, z } of stones) {
    const outline = PROFILE.map(([r, h]) => new THREE.Vector2(r * STONE_RADIUS, h * AIR_STONE_HEIGHT));
    pucks.push(new THREE.LatheGeometry(outline, 28).translate(x, y - AIR_STONE_HEIGHT, z));

    // Along the gravel to the back pane, half buried, wandering a little as a soft tube lies.
    const points = [0, 0.3, 0.65, 1].map((t, i) => {
      const atZ = THREE.MathUtils.lerp(z - STONE_RADIUS * 0.8, -d.depth / 2 + LINE_RADIUS, t);
      const atX = x + [0, 0.007, -0.003, 0.004][i]!;
      return new THREE.Vector3(atX, groundHeight(atX, atZ, d) + (i === 0 ? y - groundHeight(x, z, d) - 0.005 : 0.001), atZ);
    });
    lines.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 24, LINE_RADIUS, 8));
  }

  const stone = new THREE.MeshStandardNodeMaterial({ roughness: 0.7 });
  const pores = smoothstep(0.1, 0.55, mx_worley_noise_float(positionWorld.mul(PORE_FREQUENCY)));
  const tone = mx_noise_float(positionWorld.mul(PORE_FREQUENCY * 0.25)).mul(0.25).add(1);
  stone.colorNode = mix(color(0x252c2e), color(0x879390), pores).mul(tone);
  stone.normalNode = bumpMap(pores.mul(PORE_DEPTH));

  // Silicone under water is mostly its glints: pale, smooth, and dark where the light does not catch it.
  const tube = new THREE.MeshStandardNodeMaterial({ color: 0x7f9695, roughness: 0.12 });

  const group = new THREE.Group();
  for (const [parts, material] of [[pucks, stone], [lines, tube]] as const) {
    const mesh = new THREE.Mesh(mergeGeometries(parts), material);
    for (const part of parts) part.dispose();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
