// The reef: every coral model drawn once, instanced over its pieces, with rubble about their feet.
import * as THREE from 'three/webgpu';
import { bakeGeometry } from '../fish/fishMesh';
import { LEAF_BEND, LEAF_MOTION } from '../flora/sway';
import { groundHeight, type Placement, type ReefModel, type ReefPiece } from '../sim/layout';
import { createRng } from '../sim/rng';
import type { TankDims } from '../sim/tank';
import {
  CORAL_INSTANCE_ATTRIBUTES,
  CORAL_PALETTES,
  createCoralMaterial,
  createMantleMaterial,
  MANTLE_SWAY_REACH,
  SWAY_REACH,
  type CoralContext,
} from './coralMaterial';

/** The clam's second part: its mantle, drawn wherever the clam's shell is. */
const MANTLE = 'clam_mantle';
/** A piece's foot is sunk this share of its height into the gravel; domes more, so that they do not sit like balls. */
const SINK_SHARE = 0.07;
const DOME_SINK_SHARE = 0.22;
const DOMES: readonly ReefModel[] = ['brain', 'star'];
/** The table's stem is drawn out this much, to lift its plate clear of what grows round it. */
const TABLE_STRETCH = 1.5;
/** Stones about each piece's foot, at most this many and this wide (130 cm tank, metres from their axis). */
export const RUBBLE_PER_PIECE = 3;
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
function lookUp(source: THREE.Group, pieces: readonly ReefPiece[]): Map<string, THREE.Mesh> {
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

/** Stands `geometry` as `piece` says, leaning, turned and as large as the piece's cylinder holds. */
function place(geometry: THREE.BufferGeometry, piece: ReefPiece, d: TankDims): THREE.Matrix4 {
  const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(piece.tilt, piece.rotY, 0, 'YXZ'));
  const position = geometry.getAttribute('position');
  const stretch = piece.model === 'table' ? TABLE_STRETCH : 1;
  const vertex = new THREE.Vector3();
  let reach = 0;
  let top = 0;
  for (let i = 0; i < position.count; i++) {
    vertex.fromBufferAttribute(position, i);
    vertex.y *= stretch;
    vertex.applyQuaternion(turn);
    reach = Math.max(reach, Math.hypot(vertex.x, vertex.z));
    top = Math.max(top, vertex.y);
  }
  const scale = Math.min(piece.radius / reach, piece.height / top);
  // The lowest gravel under its foot, so that no side of it floats.
  let ground = groundHeight(piece.x, piece.z, d);
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    ground = Math.min(ground, groundHeight(piece.x + Math.cos(angle) * piece.radius * 0.6, piece.z + Math.sin(angle) * piece.radius * 0.6, d));
  }
  const sink = DOMES.includes(piece.model) ? DOME_SINK_SHARE : SINK_SHARE;
  return new THREE.Matrix4().compose(
    new THREE.Vector3(piece.x, ground - top * scale * sink, piece.z),
    turn,
    new THREE.Vector3(scale, scale * stretch, scale),
  );
}

/** Small stones about the foot of everything in `feet`, inside the glass: the same for the same places. */
function rubbleAbout(feet: readonly Placement[], d: TankDims): Instance[] {
  const random = createRng(RUBBLE_SEED);
  const scale = d.depth / 0.7;
  return feet.flatMap((foot) =>
    Array.from({ length: 1 + Math.floor(random() * RUBBLE_PER_PIECE) }, () => {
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
 * and sway, and `ruins` what else has rubble lying about it.
 */
export function createReef(
  models: { reef: THREE.Group },
  pieces: ReefPiece[],
  d: TankDims,
  { ruins, ...ctx }: CoralContext & { ruins: readonly Placement[] },
): Reef {
  const meshes = lookUp(models.reef, pieces);
  const geometries = new Map([...meshes].map(([name, mesh]) => [name, bakeGeometry(mesh)]));

  const instancesOf = new Map<string, Instance[]>();
  for (const piece of pieces) {
    const instance = { matrix: place(geometries.get(piece.model)!, piece, d), tint: piece.tint };
    instancesOf.set(piece.model, [...(instancesOf.get(piece.model) ?? []), instance]);
  }
  instancesOf.set('rubble', rubbleAbout([...pieces, ...ruins], d));
  if (instancesOf.has('clam')) instancesOf.set(MANTLE, instancesOf.get('clam')!);

  const object = new THREE.Group();
  const materials: THREE.Material[] = [];
  const drawn: THREE.InstancedMesh[] = [];
  for (const [name, instances] of instancesOf) {
    const geometry = geometries.get(name)!;
    const reach = name === MANTLE ? MANTLE_SWAY_REACH : SWAY_REACH[name as ReefModel];
    if (reach !== undefined) addSway(geometry, reach, name === MANTLE);
    let material: THREE.Material;
    if (name === MANTLE) material = createMantleMaterial(ctx);
    else {
      const model = name as ReefModel | 'rubble';
      const colours = instanceColours(model, instances);
      CORAL_INSTANCE_ATTRIBUTES.forEach((attributeName, i) => {
        geometry.setAttribute(attributeName, new THREE.InterleavedBufferAttribute(colours, 3, i * 3));
      });
      material = createCoralMaterial(meshes.get(name)!.material as THREE.MeshStandardMaterial, model, ctx);
    }
    const mesh = new THREE.InstancedMesh(geometry, material, instances.length);
    mesh.name = name;
    instances.forEach(({ matrix }, i) => mesh.setMatrixAt(i, matrix));
    mesh.castShadow = true;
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
