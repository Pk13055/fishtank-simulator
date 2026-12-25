// The air stones the bubble columns rise from, and their air lines.
import { color, mix, mx_noise_float, mx_worley_noise_float, positionWorld, smoothstep } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bedHeight } from '../sim/bed';
import { AIR_STONE_HEIGHT, type BubbleSource, type Placement } from '../sim/layout';
import type { TankDims } from '../sim/tank';

const STONE_RADIUS = 0.015;
const LINE_RADIUS = 0.0025;
/** Grains and pores per metre across the stone. */
const PORE_FREQUENCY = 520;
/** Lengths the air line is cut into, each laid on the gravel by itself. */
const LINE_SEGMENTS = 32;

/** Outline of a stone from its foot to the middle of its top, as [radius, height] in its own radius and height. */
const PROFILE = [
  [0.86, 0], [0.98, 0.12], [1, 0.45], [0.96, 0.74], [0.86, 0.91], [0.66, 0.985], [0.35, 1], [0, 1],
] as const;

/**
 * The air stones and their air lines: pale sintered stone, full of pores, and soft clear tube. `stones` are the
 * sources at their tops.
 */
export function createAirStones(d: TankDims, placements: readonly Placement[], stones: readonly BubbleSource[]): THREE.Group {
  if (stones.length === 0) return new THREE.Group();
  const pucks: THREE.BufferGeometry[] = [];
  const lines: THREE.BufferGeometry[] = [];
  for (const { x, y, z } of stones) {
    const outline = PROFILE.map(([r, h]) => new THREE.Vector2(r * STONE_RADIUS, h * AIR_STONE_HEIGHT));
    pucks.push(new THREE.LatheGeometry(outline, 20).translate(x, y - AIR_STONE_HEIGHT, z));

    // To the back pane, wandering a little as a soft tube lies.
    const route = new THREE.CatmullRomCurve3(
      [0, 0.3, 0.65, 1].map((t, i) => {
        const atZ = THREE.MathUtils.lerp(z - STONE_RADIUS * 0.8, -d.depth / 2 + LINE_RADIUS, t);
        return new THREE.Vector3(x + [0, 0.007, -0.003, 0.004][i]!, 0, atZ);
      }),
    );
    // Half buried in the gravel as it is drawn, but for its start on the stone's flank.
    const points = route.getSpacedPoints(LINE_SEGMENTS).map((point, i) => {
      point.y = i === 0 ? y - 0.005 : bedHeight(point.x, point.z, d, placements) + 0.001;
      return point;
    });
    lines.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), LINE_SEGMENTS, LINE_RADIUS, 6));
  }

  const stone = new THREE.MeshStandardNodeMaterial({ roughness: 0.7 });
  const pores = smoothstep(0.1, 0.55, mx_worley_noise_float(positionWorld.mul(PORE_FREQUENCY)));
  const tone = mx_noise_float(positionWorld.mul(PORE_FREQUENCY * 0.25)).mul(0.25).add(1);
  stone.colorNode = mix(color(0x252c2e), color(0x879390), pores).mul(tone);

  // Silicone under water is mostly its glints: pale, smooth, and dark where the light does not catch it.
  const tube = new THREE.MeshStandardNodeMaterial({ color: 0x7f9695, roughness: 0.12 });

  const group = new THREE.Group();
  group.name = 'air stones';
  for (const [parts, material] of [[pucks, stone], [lines, tube]] as const) {
    const mesh = new THREE.Mesh(mergeGeometries(parts), material);
    for (const part of parts) part.dispose();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
