// What the crawlers leave on the panes: a soft contact shade under each, without which they would seem to hang
// before the glass, and the snail's clean streak, which fades. Flat quads, blended, so drawn after the temporal
// resolve.
import { atan, attribute, cos, float, smoothstep, uv, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { addedLightLevel } from '../fish/fishMaterial';
import { LAYER_UNRESOLVED } from '../renderer/unresolvedPass';

/** How dark the contact shade is at its heart. */
const SHADE_OPACITY = 0.5;
/** Light the clean streak adds where one mark is fresh. */
const STREAK_LIGHT = [0.016, 0.028, 0.034] as const;
/** How far off the pane the marks lie, metres, the shades in front of the streak. */
export const SHADE_LIFT = 0.0003;
export const STREAK_LIFT = 0.00015;

export type FlatQuads = {
  object: THREE.Mesh;
  /**
   * Lays quad `index` at (`x`, `y`, `z`), reaching `alongHalf` to each side along (`ax`, `ay`, `az`) and
   * `acrossHalf` along (`bx`, `by`, `bz`), at `strength` 0 to 1. With `arms` above 0 its round shape has that
   * many lobes, the first along the first axis.
   */
  set(
    index: number, x: number, y: number, z: number,
    ax: number, ay: number, az: number, alongHalf: number,
    bx: number, by: number, bz: number, acrossHalf: number,
    strength: number, arms: number,
  ): void;
  dispose(): void;
};

const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;

function flatQuads(count: number, material: THREE.MeshBasicNodeMaterial): FlatQuads {
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array(count * 12), 3).setUsage(THREE.DynamicDrawUsage);
  /** Strength and lobes of each corner's quad. */
  const look = new THREE.BufferAttribute(new Float32Array(count * 8), 2).setUsage(THREE.DynamicDrawUsage);
  const uvs = new Float32Array(count * 8);
  const index: number[] = [];
  for (let quad = 0; quad < count; quad++) {
    CORNERS.forEach(([a, b], corner) => uvs.set([a, b], (quad * 4 + corner) * 2));
    index.push(...[0, 1, 2, 0, 2, 3].map((corner) => quad * 4 + corner));
  }
  geometry.setAttribute('position', position);
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('markLook', look);
  geometry.setIndex(index);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
  const object = new THREE.Mesh(geometry, material);
  object.layers.set(LAYER_UNRESOLVED);
  const corners = position.array as Float32Array;
  const looks = look.array as Float32Array;
  return {
    object,
    set(quad, x, y, z, ax, ay, az, alongHalf, bx, by, bz, acrossHalf, strength, arms) {
      for (let corner = 0; corner < 4; corner++) {
        const a = CORNERS[corner]![0] * alongHalf, b = CORNERS[corner]![1] * acrossHalf;
        const at = quad * 12 + corner * 3;
        corners[at] = x + ax * a + bx * b;
        corners[at + 1] = y + ay * a + by * b;
        corners[at + 2] = z + az * a + bz * b;
        looks[quad * 8 + corner * 2] = strength;
        looks[quad * 8 + corner * 2 + 1] = arms;
      }
      position.needsUpdate = true;
      look.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

function markMaterial(): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  // Marks on the pane itself: the water in front of it has tinted the pane already.
  material.fog = false;
  return material;
}

/** Soft dark patches under `count` animals. */
export function contactShades(count: number): FlatQuads {
  const material = markMaterial();
  const look = attribute('markLook', 'vec2');
  const at = uv();
  // A lobed outline for a star: the arms reach to the quad's edge, the hollows between them less far.
  const lobes = cos(atan(at.y, at.x).mul(look.y)).mul(0.5).add(0.5).mul(0.42).add(0.58);
  const edge = look.y.greaterThan(0).select(lobes, float(1));
  material.colorNode = vec3(0, 0.004, 0.008);
  material.opacityNode = smoothstep(0.4, 1, at.length().div(edge)).oneMinus().mul(look.x).mul(SHADE_OPACITY);
  return flatQuads(count, material);
}

/** A faint streak of up to `count` soft marks, which lighten the glass a little as clean glass does. */
export function cleanStreak(count: number): FlatQuads {
  const material = markMaterial();
  material.blending = THREE.AdditiveBlending;
  const look = attribute('markLook', 'vec2');
  material.colorNode = vec3(...STREAK_LIGHT).mul(addedLightLevel());
  material.opacityNode = smoothstep(0.2, 1, uv().length()).oneMinus().mul(look.x);
  return flatQuads(count, material);
}
