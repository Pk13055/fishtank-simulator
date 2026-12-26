// The food as drawn: every pellet an instance of one small rough lump, in one mesh.
import { attribute, color, cos, Fn, mix, normalLocal, positionGeometry, positionPrevious, sin, varying, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { writesMotion } from '../fish/fishMaterial';
import { MAX_PELLETS, type Food } from '../sim/food';

/** Numbers per instance: where it is and its size, where it was in the last frame, and how it lies. */
const STRIDE = 9;

export type PelletMesh = {
  object: THREE.Mesh;
  /** Poses the pellets a fraction `alpha` of the way from the step before. */
  write(food: Food, alpha: number): void;
  dispose(): void;
};

/** A lump of pressed food, 1 in radius: a short rounded barrel with uneven sides. */
function createLump(): THREE.BufferGeometry {
  const lump = new THREE.IcosahedronGeometry(1, 1);
  const position = lump.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const uneven = 1 + 0.12 * Math.sin(5 * x + 3 * z) * Math.cos(4 * y + 2 * x);
    position.setXYZ(i, x * uneven, y * 0.78 * uneven, z * uneven);
  }
  lump.computeVertexNormals();
  return lump;
}

/** `v` turned about y, and then tipped, by what is each pellet's own. */
function lying(v: THREE.Node<'vec3'>, turn: THREE.Node<'float'>): THREE.Node<'vec3'> {
  const s = sin(turn), c = cos(turn), tipS = sin(turn.mul(3.7)).mul(0.5);
  const tipC = tipS.mul(tipS).oneMinus().sqrt();
  const x = v.x.mul(c).add(v.z.mul(s)), z = v.z.mul(c).sub(v.x.mul(s));
  return vec3(x, v.y.mul(tipC).sub(z.mul(tipS)), v.y.mul(tipS).add(z.mul(tipC)));
}

export function createPelletMesh(): PelletMesh {
  const instances = new THREE.InstancedInterleavedBuffer(new Float32Array(MAX_PELLETS * STRIDE), STRIDE);
  instances.setUsage(THREE.DynamicDrawUsage);
  const data = instances.array as Float32Array;
  const geometry = createLump();
  geometry.setAttribute('pelletPlace', new THREE.InterleavedBufferAttribute(instances, 4, 0));
  geometry.setAttribute('pelletPlacePrevious', new THREE.InterleavedBufferAttribute(instances, 4, 4));
  geometry.setAttribute('pelletTurn', new THREE.InterleavedBufferAttribute(instances, 1, 8));

  const place = attribute<'vec4'>('pelletPlace', 'vec4');
  const placePrevious = attribute<'vec4'>('pelletPlacePrevious', 'vec4');
  const turn = attribute<'float'>('pelletTurn', 'float');
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.85 });
  // From red-brown to a light ochre, which shows against the blue, each its own.
  material.colorNode = mix(color(0xb0521c), color(0xf0b050), varying(sin(turn.mul(11)).mul(0.5).add(0.5)));
  material.positionNode = Fn((_inputs: unknown, builder: THREE.NodeBuilder) => {
    const shape = lying(positionGeometry, turn).toVar();
    normalLocal.assign(lying(normalLocal, turn));
    if (writesMotion(builder)) positionPrevious.assign(shape.mul(placePrevious.w).add(placePrevious.xyz));
    return shape.mul(place.w).add(place.xyz);
  })() as THREE.Node<'vec3'>;

  const object = new THREE.Mesh(geometry, material);
  object.name = 'pellets';
  object.count = MAX_PELLETS;
  object.castShadow = true;
  object.receiveShadow = true;
  // Small, and few: not worth working out their bounds. Always there, so that its shaders are compiled while loading.
  object.frustumCulled = false;
  /** The number of the pellet each instance drew in the last frame. */
  const drawn = new Int32Array(MAX_PELLETS);

  return {
    object,
    write(food, alpha) {
      for (let i = 0, at = 0; i < MAX_PELLETS; i++, at += STRIDE) {
        const p = food.pellets[i]!;
        data.copyWithin(at + 4, at, at + 4);
        data[at] = p.beforeX + (p.x - p.beforeX) * alpha;
        data[at + 1] = p.beforeY + (p.y - p.beforeY) * alpha;
        data[at + 2] = p.beforeZ + (p.z - p.beforeZ) * alpha;
        data[at + 3] = p.live ? p.sizeBefore + (p.size - p.sizeBefore) * alpha : 0;
        data[at + 8] = p.turn;
        // A new one was not anywhere before.
        if (drawn[i] !== p.id) data.copyWithin(at + 4, at, at + 4);
        drawn[i] = p.id;
      }
      instances.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
