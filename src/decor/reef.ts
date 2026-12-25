// The reef: every coral and rock model drawn once, instanced over its places, with rubble about the feet.
import * as THREE from 'three/webgpu';
import { bakedGeometry } from '../renderer/modelParts';
import { LEAF_BEND, LEAF_MOTION } from '../flora/sway';
import { groundHeight, type Placement, type ReefModel, type ReefPiece, type ReefRock } from '../sim/layout';
import { createRng } from '../sim/rng';
import type { TankDims } from '../sim/tank';
import {
  CORAL_INSTANCE_ATTRIBUTES,
  CORAL_PALETTES,
  createCoralMaterial,
  createMantleMaterial,
  createRockMaterial,
  MANTLE_SWAY_REACH,
  SWAY_REACH,
  type CoralContext,
} from './coralMaterial';

/** The clam's second part: its mantle, drawn wherever the clam's shell is. */
const MANTLE = 'clam_mantle';
/** A foot is sunk this share of its height into what it stands on; domes much more, to be bedded and not balls. */
const SINK_SHARE = 0.1;
const DOME_SINK_SHARE = 0.38;
const ROCK_SINK_SHARE = 0.18;
const DOMES: readonly ReefModel[] = ['brain', 'star'];
/** Stones about each piece's foot, at most this many and this wide (130 cm tank, metres from their axis). */
export const RUBBLE_PER_PIECE = 2;
/** Stones in a patch of their own, at most. */
export const RUBBLE_PER_PATCH = 5;
const RUBBLE_MIN = 0.008;
const RUBBLE_MAX = 0.02;
const RUBBLE_SEED = 7;

/** A swaying part's bend per metre toward its tip: a soft coral is about a tenth of a metre long. */
const BEND_PER_METRE = 8;

/**
 * Adds what `Sway.position` reads, in one buffer. A vertex bends more the further up the model it is (the
 * blue of its vertex colour), and the mantle the further out toward a lip (its green is the way across).
 */
function addSway(geometry: THREE.BufferGeometry, reach: number, mantle: boolean): void {
  const mask = geometry.getAttribute('color');
  const position = geometry.getAttribute('position');
  const stride = 6;
  const data = new Float32Array(position.count * stride);
  for (let i = 0; i < position.count; i++) {
    const share = mantle ? Math.abs(mask.getY(i) * 2 - 1) : mask.getZ(i);
    data.set([0, BEND_PER_METRE, 0, share, reach, position.getX(i) * 3], i * stride);
  }
  const buffer = new THREE.InterleavedBuffer(data, stride);
  geometry.setAttribute(LEAF_BEND, new THREE.InterleavedBufferAttribute(buffer, 4, 0));
  geometry.setAttribute(LEAF_MOTION, new THREE.InterleavedBufferAttribute(buffer, 2, 4));
}

/** One instance of a model: where it stands, and which of the model's colourings it takes and how bright. */
type Instance = { matrix: THREE.Matrix4; tint: number };

export type Reef = {
  object: THREE.Object3D;
  /** Frees the geometries and materials. The model, and its textures, stay as they were for another reef. */
  dispose(): void;
};

/** The mesh of each name `pieces` need, or an error naming the one `reef.glb` lacks. */
function lookUp(source: THREE.Group, pieces: readonly (ReefPiece | ReefRock)[]): Map<string, THREE.Mesh> {
  const names = new Set<string>(['rubble', ...pieces.map((p) => p.model)]);
  if (names.has('clam')) names.add(MANTLE);
  source.updateMatrixWorld(true);
  return new Map(
    [...names].map((name) => {
      const mesh = source.getObjectByName(name);
      if (!(mesh instanceof THREE.Mesh)) throw new Error(`reef.glb has no mesh named ${name}`);
      return [name, mesh];
    }),
  );
}

/** The lowest gravel under the middle of a circle, so that no side of what stands on it floats. */
function lowestGround(x: number, z: number, radius: number, d: TankDims): number {
  let ground = groundHeight(x, z, d);
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    ground = Math.min(ground, groundHeight(x + Math.cos(angle) * radius * 0.6, z + Math.sin(angle) * radius * 0.6, d));
  }
  return ground;
}

/** How far `geometry`, turned by `turn`, reaches from its axis and above its foot. */
function extent(geometry: THREE.BufferGeometry, turn: THREE.Quaternion): { reach: number; top: number } {
  const position = geometry.getAttribute('position');
  const vertex = new THREE.Vector3();
  let reach = 0;
  let top = 0;
  for (let i = 0; i < position.count; i++) {
    vertex.fromBufferAttribute(position, i).applyQuaternion(turn);
    reach = Math.max(reach, Math.hypot(vertex.x, vertex.z));
    top = Math.max(top, vertex.y);
  }
  return { reach, top };
}

/** Stands a rock's `geometry` on the gravel, turned, and stretched to fill its cylinder. */
function placeRock(geometry: THREE.BufferGeometry, rock: ReefRock, d: TankDims): THREE.Matrix4 {
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rock.rotY);
  const { reach, top } = extent(geometry, turn);
  const up = rock.height / (top * (1 - ROCK_SINK_SHARE));
  return new THREE.Matrix4().compose(
    new THREE.Vector3(rock.x, lowestGround(rock.x, rock.z, rock.radius, d) - top * up * ROCK_SINK_SHARE, rock.z),
    turn,
    new THREE.Vector3(rock.radius / reach, up, rock.radius / reach),
  );
}

/**
 * The height of the rock or gravel that a piece stands on: the rock's own surface under its middle, no higher
 * than the piece's cylinder allows, so that what the fish steer round holds the coral.
 */
function footHeight(piece: ReefPiece, rocks: readonly THREE.Mesh[], d: TankDims): number {
  const ground = lowestGround(piece.x, piece.z, piece.radius, d);
  if (piece.lift === 0) return ground;
  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const above = new THREE.Vector3();
  let sum = 0;
  for (let i = 0; i < 5; i++) {
    // The middle, then four points close about it.
    const angle = (i / 4) * Math.PI * 2;
    const out = i === 0 ? 0 : piece.radius * 0.25;
    ray.set(above.set(piece.x + Math.cos(angle) * out, d.framedHeight, piece.z + Math.sin(angle) * out), down);
    sum += ray.intersectObjects(rocks as THREE.Mesh[], false)[0]?.point.y ?? ground;
  }
  return THREE.MathUtils.clamp(sum / 5, ground, groundHeight(piece.x, piece.z, d) + piece.lift);
}

/** Stands `geometry` as `piece` says, leaning, turned and as large as the piece's cylinder holds, on `foot`. */
function place(geometry: THREE.BufferGeometry, piece: ReefPiece, foot: number): THREE.Matrix4 {
  const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(piece.tilt, piece.rotY, 0, 'YXZ'));
  const { reach, top } = extent(geometry, turn);
  const scale = Math.min(piece.radius / reach, piece.height / top);
  const sink = DOMES.includes(piece.model) ? DOME_SINK_SHARE : SINK_SHARE;
  return new THREE.Matrix4().compose(
    new THREE.Vector3(piece.x, foot - top * scale * sink, piece.z),
    turn,
    new THREE.Vector3().setScalar(scale),
  );
}

/**
 * Small stones about the foot of everything in `feet` and thicker in the `patches` of their own, inside the
 * glass: the same for the same places.
 */
function rubbleAbout(feet: readonly Placement[], patches: readonly Placement[], d: TankDims): Instance[] {
  const random = createRng(RUBBLE_SEED);
  const scale = d.depth / 0.7;
  const places = [
    ...feet.map((foot) => ({ foot, most: RUBBLE_PER_PIECE })),
    ...patches.map((foot) => ({ foot, most: RUBBLE_PER_PATCH })),
  ];
  return places.flatMap(({ foot, most }) =>
    Array.from({ length: most - Math.floor(random() * 2) }, () => {
      const size = (RUBBLE_MIN + (RUBBLE_MAX - RUBBLE_MIN) * random() ** 2) * scale;
      // Toward the front more often than not, where they are seen.
      const angle = (random() - 0.3) * Math.PI * 1.7;
      // A ruin's stones lie outside it, a coral's partly under its branches.
      const away = foot.radius * (foot.id === 'coral' ? 0.55 + 0.55 * random() : 1 + 0.2 * random());
      const x = THREE.MathUtils.clamp(foot.x + Math.cos(angle) * away, -d.width / 2 + size, d.width / 2 - size);
      const z = THREE.MathUtils.clamp(foot.z + Math.sin(angle) * away, -d.depth / 2 + size, d.depth / 2 - size);
      const turn = new THREE.Quaternion().setFromEuler(
        new THREE.Euler((random() - 0.5) * 1.2, random() * Math.PI * 2, (random() - 0.5) * 1.2),
      );
      const matrix = new THREE.Matrix4().compose(
        new THREE.Vector3(x, groundHeight(x, z, d) - size * 0.45, z),
        turn,
        new THREE.Vector3(size, size * (0.45 + 0.35 * random()), size),
      );
      return { matrix, tint: random() };
    }),
  );
}

/** The colours of each instance, interleaved in one buffer, which keeps within WebGPU's eight vertex buffers. */
function instanceColours(name: ReefModel | 'rubble', instances: readonly Instance[]): THREE.InstancedInterleavedBuffer {
  const palettes = CORAL_PALETTES[name];
  const stride = CORAL_INSTANCE_ATTRIBUTES.length * 3;
  const data = new Float32Array(instances.length * stride);
  const colour = new THREE.Color();
  instances.forEach(({ tint }, i) => {
    const chosen = tint * palettes.length;
    const palette = palettes[Math.floor(chosen)]!;
    // What is left of `tint` after the choice: a little darker or lighter.
    const brightness = 0.85 + 0.3 * (chosen % 1);
    [palette.valley, palette.flesh, palette.tip, palette.glow].forEach((hex, k) => {
      colour.set(hex).multiplyScalar(brightness).toArray(data, i * stride + k * 3);
    });
  });
  return new THREE.InstancedInterleavedBuffer(data, stride);
}

/**
 * The reef of one tank. `models` holds the loaded `reef.glb`, which is left unchanged; `ctx` is the tank's water
 * and sway, the `rocks` of the mounds, in `ruins` what else has rubble lying about it and in `patches` where
 * rubble lies on its own.
 */
export function createReef(
  models: { reef: THREE.Group },
  pieces: ReefPiece[],
  d: TankDims,
  {
    rocks,
    ruins,
    patches,
    ...ctx
  }: CoralContext & { rocks: readonly ReefRock[]; ruins: readonly Placement[]; patches: readonly Placement[] },
): Reef {
  const meshes = lookUp(models.reef, [...rocks, ...pieces]);
  const geometries = new Map([...meshes].map(([name, mesh]) => [name, bakedGeometry(mesh)]));

  const instancesOf = new Map<string, Instance[]>();
  const add = (model: string, matrix: THREE.Matrix4, tint: number) =>
    instancesOf.set(model, [...(instancesOf.get(model) ?? []), { matrix, tint }]);
  // The rocks as they will stand, for the corals to be seated on.
  const standing = rocks.map((rock) => {
    const matrix = placeRock(geometries.get(rock.model)!, rock, d);
    add(rock.model, matrix, 0);
    const mesh = new THREE.Mesh(geometries.get(rock.model)!);
    mesh.matrixWorld.copy(matrix);
    return mesh;
  });
  for (const piece of pieces) {
    add(piece.model, place(geometries.get(piece.model)!, piece, footHeight(piece, standing, d)), piece.tint);
  }
  instancesOf.set('rubble', rubbleAbout([...rocks, ...pieces.filter((p) => p.lift === 0), ...ruins], patches, d));
  if (instancesOf.has('clam')) instancesOf.set(MANTLE, instancesOf.get('clam')!);

  const object = new THREE.Group();
  const materials: THREE.Material[] = [];
  const drawn: THREE.InstancedMesh[] = [];
  for (const [name, instances] of instancesOf) {
    const geometry = geometries.get(name)!;
    const reach = name === MANTLE ? MANTLE_SWAY_REACH : SWAY_REACH[name as ReefModel];
    if (reach !== undefined) addSway(geometry, reach, name === MANTLE);
    let material: THREE.Material;
    const source = () => meshes.get(name)!.material as THREE.MeshStandardMaterial;
    if (name === MANTLE) material = createMantleMaterial(ctx);
    else if (name.startsWith('rock_')) material = createRockMaterial(source(), ctx);
    else {
      const model = name as ReefModel | 'rubble';
      const colours = instanceColours(model, instances);
      CORAL_INSTANCE_ATTRIBUTES.forEach((attributeName, i) => {
        geometry.setAttribute(attributeName, new THREE.InterleavedBufferAttribute(colours, 3, i * 3));
      });
      material = createCoralMaterial(source(), model, ctx);
    }
    const mesh = new THREE.InstancedMesh(geometry, material, instances.length);
    mesh.name = name;
    instances.forEach(({ matrix }, i) => mesh.setMatrixAt(i, matrix));
    // The rubble's shadows are too small to see, and would be drawn twice over.
    mesh.castShadow = name !== 'rubble';
    mesh.receiveShadow = true;
    object.add(mesh);
    materials.push(material);
    drawn.push(mesh);
  }

  return {
    object,
    dispose() {
      for (const mesh of drawn) mesh.dispose();
      for (const geometry of geometries.values()) geometry.dispose();
      for (const material of materials) material.dispose();
    },
  };
}
