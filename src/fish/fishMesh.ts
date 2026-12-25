import * as THREE from 'three/webgpu';
import { bakedGeometry } from '../renderer/modelParts';
import { LAYER_FULL_DETAIL, LAYER_LIGHT_DETAIL, LAYER_UNRESOLVED_FULL_DETAIL } from '../water/mirrors';
import { type FishState, LENGTHS_PER_BEAT } from '../sim/fishMotion';
import type { WaterTint } from '../water/waterTint';
import { createFishMaterial, FISH_INSTANCE_ATTRIBUTES, SWIM_PHASE_PERIOD, swimReach } from './fishMaterial';
import { LAYER_UNRESOLVED } from '../renderer/unresolvedPass';
import type { Species } from './species';

/** Numbers per instance: this frame's pose, shape and fins, then the last frame's. */
const FRAME_STRIDE = 12;
const INSTANCE_STRIDE = 2 * FRAME_STRIDE;
/** The end of the name of a part's light version in a model: see `loadFishModel`. */
export const LIGHT_PART = '_far';

export type FishMesh = {
  /** One instanced mesh for each part of the model, all moved by the same instance data. */
  object: THREE.Object3D;
  /** Poses its `count` fish, from index `first` of the states on, a fraction `alpha` of the way from `previous` to `states`. */
  write(states: FishState[], previous: FishState[], alpha: number): void;
  /** Frees the geometries and materials. The model, and its textures, stay as they were for another mesh. */
  dispose(): void;
};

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
  // One for each material of the model, which a part and its light version share.
  const materials = new Map<THREE.Material, THREE.Material>();
  /** The model's farthest vertex from its centre and its least x, in lengths. */
  let radius = 0;
  let rearmost = 0;

  gltf.updateMatrixWorld(true);
  const sources: THREE.Mesh[] = [];
  gltf.traverse((part) => {
    if (part instanceof THREE.Mesh) sources.push(part);
  });
  const names = new Set(sources.map((part) => part.name));
  for (const part of sources) {
    const source = part.material as THREE.MeshStandardMaterial;

    const geometry = bakedGeometry(part);
    FISH_INSTANCE_ATTRIBUTES.forEach((name, i) => {
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(instances, 4, i * 4));
    });
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      radius = Math.max(radius, Math.hypot(position.getX(i), position.getY(i), position.getZ(i)));
      rearmost = Math.min(rearmost, position.getX(i));
    }
    // Set by `write`, which knows where the fish are. Until then without end, so that compiling ahead, which
    // skips what is culled, prepares the fish too.
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
    let material = materials.get(source);
    if (!material) materials.set(source, (material = createFishMaterial(source, species, water)));

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = part.name;
    mesh.count = count;
    const light = part.name.endsWith(LIGHT_PART);
    const stoodIn = names.has(part.name + LIGHT_PART);
    // Blended parts are drawn after the temporal resolve.
    if (light) mesh.layers.set(LAYER_LIGHT_DETAIL);
    else if (material.transparent) mesh.layers.set(stoodIn ? LAYER_UNRESOLVED_FULL_DETAIL : LAYER_UNRESOLVED);
    else if (stoodIn) mesh.layers.set(LAYER_FULL_DETAIL);
    // A clear fin would throw a shadow as solid as the body's, and an eye sits in the head's own.
    mesh.castShadow = !stoodIn && !material.transparent && !source.name.endsWith('_eye');
    // Blended parts go after the bubbles and specks, which are mostly behind the fish.
    if (material.transparent) mesh.renderOrder = 1;
    mesh.receiveShadow = true;
    object.add(mesh);
    geometries.push(geometry);
  }
  /** How far from a fish's centre anything of it can be drawn, in metres. */
  const reach =
    (radius + swimReach(species.wave, rearmost)) * species.spec.length * (1 + (species.spec.sizeSpread ?? 0));
  const low = new THREE.Vector3();
  const high = new THREE.Vector3();
  const corner = new THREE.Vector3();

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
        data[at + 7] = species.spec.length * b.scale;
        data[at + 8] = a.beat + (b.beat - a.beat) * alpha;
        data[at + 9] = (a.finPhase + (b.finPhase - a.finPhase) * alpha) % SWIM_PHASE_PERIOD;
        data[at + 10] = a.stroke + (b.stroke - a.stroke) * alpha;
        data[at + 11] = a.brake + (b.brake - a.brake) * alpha;
        // The first frame has no frame before it.
        if (!written) data.copyWithin(at + FRAME_STRIDE, at, at + FRAME_STRIDE);
      }
      written = true;
      instances.needsUpdate = true;

      // One sphere round every fish, in this frame and the last, for the passes whose view it lies outside.
      low.setScalar(Infinity);
      high.setScalar(-Infinity);
      for (let at = 0; at < data.length; at += FRAME_STRIDE) {
        corner.set(data[at]!, data[at + 1]!, data[at + 2]!);
        low.min(corner);
        high.max(corner);
      }
      for (const { boundingSphere } of geometries) {
        boundingSphere!.center.addVectors(low, high).multiplyScalar(0.5);
        boundingSphere!.radius = boundingSphere!.center.distanceTo(high) + reach;
      }
    },
    dispose() {
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials.values()) material.dispose();
    },
  };
}
