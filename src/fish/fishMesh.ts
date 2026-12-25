import * as THREE from 'three/webgpu';
import { type FishState, LENGTHS_PER_BEAT } from '../sim/fishMotion';
import type { WaterTint } from '../water/waterTint';
import { createFishMaterial, FISH_INSTANCE_ATTRIBUTES, SWIM_PHASE_PERIOD } from './fishMaterial';
import type { Species } from './species';

/** Numbers per instance: this frame's pose and shape, then the last frame's. */
const FRAME_STRIDE = 8;
const INSTANCE_STRIDE = 2 * FRAME_STRIDE;

export type FishMesh = {
  /** One instanced mesh for each part of the model, all moved by the same instance data. */
  object: THREE.Object3D;
  /** Poses its `count` fish, from index `first` of the states on, a fraction `alpha` of the way from `previous` to `states`. */
  write(states: FishState[], previous: FishState[], alpha: number): void;
  /** Frees the geometries and materials. The model, and its textures, stay as they were for another mesh. */
  dispose(): void;
};

/**
 * A copy of the mesh's geometry in model units: meshopt packing keeps size and place in the node transform.
 * Nothing is shared with the model, so that disposing the copy frees no buffer another copy draws with.
 */
function bakeGeometry(mesh: THREE.Mesh): THREE.BufferGeometry {
  const source = mesh.geometry;
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(source.index?.clone() ?? null);
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const vector = new THREE.Vector3();
  for (const name of Object.keys(source.attributes)) {
    const attribute = source.getAttribute(name);
    if (name !== 'position' && name !== 'normal') {
      geometry.setAttribute(name, attribute.clone());
      continue;
    }
    const baked = new THREE.BufferAttribute(new Float32Array(attribute.count * 3), 3);
    for (let i = 0; i < attribute.count; i++) {
      vector.fromBufferAttribute(attribute, i);
      if (name === 'position') vector.applyMatrix4(mesh.matrixWorld);
      else vector.applyNormalMatrix(normalMatrix);
      baked.setXYZ(i, vector.x, vector.y, vector.z);
    }
    geometry.setAttribute(name, baked);
  }
  return geometry;
}

/**
 * `count` fish of one species, from its loaded model. `gltf` is the loaded scene, which is left unchanged: the
 * caller loads it once, keeps it, and may build from it again and again.
 */
export function createFishMesh(
  gltf: THREE.Group,
  species: Species,
  count: number,
  water: WaterTint,
  first = 0,
): FishMesh {
  /** Turns the simulation's swim phase into the drawn one: see `beatsPerMetre`. */
  const beatScale = species.wave.beatsPerMetre * LENGTHS_PER_BEAT * species.spec.length;
  const instances = new THREE.InstancedInterleavedBuffer(new Float32Array(count * INSTANCE_STRIDE), INSTANCE_STRIDE);
  instances.setUsage(THREE.DynamicDrawUsage);
  const data = instances.array as Float32Array;

  const object = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  gltf.updateMatrixWorld(true);
  gltf.traverse((part) => {
    if (!(part instanceof THREE.Mesh)) return;
    const source = part.material as THREE.MeshStandardMaterial;

    const geometry = bakeGeometry(part);
    FISH_INSTANCE_ATTRIBUTES.forEach((name, i) => {
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(instances, 4, i * 4));
    });
    const material = createFishMaterial(source, species, water);

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = part.name;
    mesh.count = count;
    // The shader places the fish, so the geometry's bounds say nothing about where they are.
    mesh.frustumCulled = false;
    // A clear fin would throw a shadow as solid as the body's, and an eye sits in the head's own.
    mesh.castShadow = !material.transparent && !source.name.endsWith('_eye');
    // Blended parts go after the bubbles and specks, which are mostly behind the fish.
    if (material.transparent) mesh.renderOrder = 1;
    mesh.receiveShadow = true;
    object.add(mesh);
    geometries.push(geometry);
    materials.push(material);
  });

  let written = false;

  return {
    object,
    write(states, previous, alpha) {
      for (let i = 0; i < count; i++) {
        const a = previous[first + i]!, b = states[first + i]!;
        const at = i * INSTANCE_STRIDE;
        data.copyWithin(at + FRAME_STRIDE, at, at + FRAME_STRIDE);
        data[at] = a.x + (b.x - a.x) * alpha;
        data[at + 1] = a.y + (b.y - a.y) * alpha;
        data[at + 2] = a.z + (b.z - a.z) * alpha;
        data[at + 3] = a.yaw + (b.yaw - a.yaw) * alpha;
        data[at + 4] = a.pitch + (b.pitch - a.pitch) * alpha;
        // Wrapped here, where it is exact: the shader's 32-bit floats lose a large phase's fraction.
        data[at + 5] = ((a.swimPhase + (b.swimPhase - a.swimPhase) * alpha) * beatScale) % SWIM_PHASE_PERIOD;
        data[at + 6] = a.bend + (b.bend - a.bend) * alpha;
        data[at + 7] = species.spec.length;
        // The first frame has no frame before it.
        if (!written) data.copyWithin(at + FRAME_STRIDE, at, at + FRAME_STRIDE);
      }
      written = true;
      instances.needsUpdate = true;
    },
    dispose() {
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
    },
  };
}
