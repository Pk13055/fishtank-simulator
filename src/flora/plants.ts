// The plant clumps of a tank, grown from code: eelgrass, feathery Caulerpa and a low red alga. All leaves of all
// clumps are one mesh, so no two clumps are alike and they cost one draw call a pass.
import * as THREE from 'three/webgpu';
import { groundHeight, type Placement, type PlantSpecies } from '../sim/layout';
import { createRng } from '../sim/rng';
import { tankDims, type TankDims } from '../sim/tank';
import type { WaterTint } from '../water/waterTint';
import { createLeafMaterial, LEAF_TINT } from './leafMaterial';
import { createLeafTextures, leafColumn } from './leafTextures';
import { LEAF_BEND, LEAF_MOTION, type Sway } from './sway';

const SEED = 3;
/** Metres a root starts under the gravel. */
const ROOT_DEPTH = 0.006;
/** A leaf this long, in the 130 cm tank, has a sway reach of 1. */
const REACH_LENGTH = 0.35;
/** The share of a clump's radius and height beyond which its leaves are eased inward to stay inside. */
const EASE_FROM = 0.6;

/** One leaf, in metres and radians. Its angles about +y are measured from +x toward +z. */
type Leaf = {
  species: PlantSpecies;
  variant: number;
  rootX: number;
  rootZ: number;
  length: number;
  width: number;
  /** The way it leans, how far from upright at its foot, and how much further it has curved over by its tip. */
  azimuth: number;
  lean: number;
  droop: number;
  /** The way its width runs at the foot, and how far that turns by the tip. */
  facing: number;
  twist: number;
  /** How far the edges stand off the midrib, in half widths. */
  cup: number;
  /** Height of the margin's waves, as a share of the width, and how many run up the leaf. */
  ruffle: number;
  waves: number;
  /** A sideways meander of the midline, in radians of azimuth, and the leaf's own phase. */
  wander: number;
  phase: number;
  tint: [number, number, number];
  segments: number;
  /** Vertices across, odd. */
  across: number;
};

type Random = (low: number, high: number) => number;

/** The leaves of one clump. `size` is the tank's size against the 130 cm one, for the widths of leaves. */
const CLUMPS: Record<PlantSpecies, (p: Placement, size: number, between: Random) => Leaf[]> = {
  eelgrass: (p, size, between) =>
    Array.from({ length: 24 }, (_, i) => {
      // A third of the blades are young and short, which crowds the foot.
      const length = p.height * (i % 3 === 0 ? between(0.2, 0.5) : i % 3 === 1 ? between(0.55, 0.85) : between(0.85, 1.2));
      return leaf('eelgrass', i, p, between, {
        length,
        width: between(0.012, 0.021) * size,
        lean: between(0.02, 0.32),
        // Most blades arch over at the top, a few flop right down.
        droop: i % 7 === 2 ? between(1.6, 2.2) : between(0.2, 1.3),
        twist: between(-2.6, 2.6),
        cup: between(0.15, 0.5),
        ruffle: 0,
        waves: 0,
        wander: between(0, 0.6),
        segments: 11,
        across: 3,
      });
    }),
  feather: (p, size, between) =>
    Array.from({ length: 18 }, (_, i) =>
      leaf('feather', i, p, between, {
        length: p.height * (i % 3 === 0 ? between(0.3, 0.6) : between(0.6, 1.2)),
        width: between(0.028, 0.05) * size,
        lean: between(0.05, 0.75),
        droop: between(0.1, 1.5),
        // Fronds mostly show their flat to the front, as they turn to the light.
        facing: between(-0.8, 0.8),
        twist: between(-0.9, 0.9),
        cup: between(-0.1, 0.35),
        ruffle: 0,
        waves: 0,
        wander: between(0, 0.9),
        segments: 10,
        across: 3,
      }),
    ),
  red: (p, size, between) =>
    Array.from({ length: 16 }, (_, i) => {
      const length = p.height * between(0.55, 1.25);
      return leaf('red', i, p, between, {
        length,
        width: Math.min(length * between(0.5, 0.75), 0.07 * size),
        lean: between(0.15, 1.25),
        droop: between(-0.3, 1),
        twist: between(-1.2, 1.2),
        cup: between(-0.45, 0.45),
        ruffle: between(0.05, 0.13),
        waves: between(1.5, 3),
        wander: between(0, 0.5),
        segments: 7,
        across: 5,
      });
    }),
};

/** A leaf of clump `p`, rooted near its middle and leaning mostly outward. */
function leaf(
  species: PlantSpecies,
  i: number,
  p: Placement,
  between: Random,
  shape: Omit<Leaf, 'species' | 'variant' | 'rootX' | 'rootZ' | 'azimuth' | 'facing' | 'phase' | 'tint'> & { facing?: number },
): Leaf {
  const angle = between(0, Math.PI * 2);
  const out = p.radius * 0.55 * Math.sqrt(between(0, 1));
  const shade = between(0.75, 1.15);
  return {
    species,
    variant: Math.floor(between(0, 4)) + i,
    rootX: p.x + Math.cos(angle) * out,
    rootZ: p.z + Math.sin(angle) * out,
    azimuth: angle + between(-0.9, 0.9),
    facing: between(0, Math.PI * 2),
    phase: between(-1.3, 1.3),
    // Warmer or cooler, darker or lighter, from leaf to leaf.
    tint: [shade * between(0.85, 1.25), shade, shade * between(0.8, 1.2)],
    ...shape,
  };
}

type Buffers = { position: number[]; uv: number[]; bend: number[]; motion: number[]; tint: number[]; index: number[] };

function growLeaf(l: Leaf, d: TankDims, size: number, out: Buffers): void {
  const column = leafColumn(l.species, l.variant);
  const first = out.position.length / 3;
  const centre = new THREE.Vector3(l.rootX, groundHeight(l.rootX, l.rootZ, d) - ROOT_DEPTH, l.rootZ);
  const tangent = new THREE.Vector3(), side = new THREE.Vector3(), normal = new THREE.Vector3(), point = new THREE.Vector3();
  const reach = THREE.MathUtils.clamp(l.length / (REACH_LENGTH * size), 0.15, 1.6);
  for (let segment = 0; segment <= l.segments; segment++) {
    const s = segment / l.segments;
    const tilt = l.lean + l.droop * s * s;
    const azimuth = l.azimuth + l.wander * Math.sin(s * Math.PI * 1.7 + l.phase * 2);
    tangent.set(Math.sin(tilt) * Math.cos(azimuth), Math.cos(tilt), Math.sin(tilt) * Math.sin(azimuth));
    const facing = l.facing + l.twist * s;
    side.set(Math.cos(facing), 0, Math.sin(facing)).addScaledVector(tangent, -(Math.cos(facing) * tangent.x + Math.sin(facing) * tangent.z)).normalize();
    normal.crossVectors(side, tangent);
    // Grass narrows toward its tip; the fronds' and the red blades' outlines are painted.
    const half = (l.width / 2) * (l.species === 'eelgrass' ? Math.min(1, 0.7 + s) * (1 - 0.3 * s * s * s) : 1);
    for (let i = 0; i < l.across; i++) {
      const a = (i / (l.across - 1)) * 2 - 1;
      const wave = l.ruffle * l.width * a * a * s * Math.sin(s * Math.PI * 2 * l.waves + a * 2.5 + l.phase * 3);
      point.copy(centre).addScaledVector(side, a * half).addScaledVector(normal, Math.abs(a) * l.cup * half + wave);
      out.position.push(point.x, point.y, point.z);
      out.uv.push(column.left + ((column.right - column.left) * (a + 1)) / 2, s);
      out.bend.push(tangent.x / l.length, tangent.y / l.length, tangent.z / l.length, s);
      out.motion.push(reach, l.phase);
      out.tint.push(...l.tint);
      if (segment < l.segments && i < l.across - 1) {
        const at = first + segment * l.across + i;
        out.index.push(at, at + 1, at + l.across, at + 1, at + l.across + 1, at + l.across);
      }
    }
    centre.addScaledVector(tangent, l.length / l.segments);
  }
}

/** `value`, or where it passes most of `limit`, eased so that it never does: what is well inside keeps its shape. */
function eased(value: number, limit: number): number {
  const from = limit * EASE_FROM, room = limit - from;
  return value <= from ? value : from + room * (1 - Math.exp(-(value - from) / room));
}

/** Draws clump `p`'s vertices, from `from` on, into its cylinder. */
function fitClump(position: number[], from: number, p: Placement, d: TankDims): void {
  const floor = groundHeight(p.x, p.z, d);
  for (let i = from; i < position.length; i += 3) {
    const x = position[i]! - p.x, z = position[i + 2]! - p.z;
    const out = Math.hypot(x, z);
    if (out > 0) {
      position[i] = p.x + (x * eased(out, p.radius)) / out;
      position[i + 2] = p.z + (z * eased(out, p.radius)) / out;
    }
    const above = position[i + 1]! - floor;
    if (above > 0) position[i + 1] = floor + eased(above, p.height);
  }
}

/** Every leaf of every clump in `clumps`, in world space, with the attributes of `sway.ts` and `leafMaterial.ts`. */
export function createPlantGeometry(clumps: readonly Placement[], d: TankDims): THREE.BufferGeometry {
  const random = createRng(SEED);
  const between: Random = (low, high) => low + (high - low) * random();
  const size = d.height / tankDims(130).height;
  const out: Buffers = { position: [], uv: [], bend: [], motion: [], tint: [], index: [] };
  for (const p of clumps) {
    const from = out.position.length;
    for (const l of CLUMPS[p.plant!](p, size, between)) growLeaf(l, d, size, out);
    fitClump(out.position, from, p, d);
  }
  const geometry = new THREE.BufferGeometry();
  const attribute = (values: number[], itemSize: number) => new THREE.Float32BufferAttribute(values, itemSize);
  geometry.setAttribute('position', attribute(out.position, 3));
  geometry.setAttribute('uv', attribute(out.uv, 2));
  geometry.setAttribute(LEAF_BEND, attribute(out.bend, 4));
  geometry.setAttribute(LEAF_MOTION, attribute(out.motion, 2));
  geometry.setAttribute(LEAF_TINT, attribute(out.tint, 3));
  geometry.setIndex(out.index);
  geometry.computeVertexNormals();
  return geometry;
}

export type Plants = { object: THREE.Mesh; dispose(): void };

/** The plants of the placements that are plants. The object stays at the world origin. */
export function createPlants(placements: readonly Placement[], d: TankDims, water: WaterTint, sway: Sway): Plants {
  const geometry = createPlantGeometry(placements.filter((p) => p.id === 'plant'), d);
  const textures = createLeafTextures();
  const material = createLeafMaterial(textures, water, sway);
  const object = new THREE.Mesh(geometry, material);
  object.castShadow = true;
  object.receiveShadow = true;
  return {
    object,
    dispose() {
      geometry.dispose();
      material.dispose();
      textures.colour.dispose();
      textures.normal.dispose();
    },
  };
}
