// The plant clumps of a tank, grown from code: eelgrass, feathery Caulerpa and a low, finely branched red alga. All leaves of all
// clumps are one mesh, so no two clumps are alike and they cost one draw call a pass. Clumps grow up against
// the props, whose stone no leaf enters.
import * as THREE from 'three/webgpu';
import { isInStone } from '../sim/footprint';
import { groundHeight, type Placement, type PlantSpecies } from '../sim/layout';
import { createRng } from '../sim/rng';
import { tankDims, tankScale, type TankDims } from '../sim/tank';
import type { WaterTint } from '../water/waterTint';
import { createLeafMaterial, LEAF_TINT } from './leafMaterial';
import { leafColumn, type LeafTextures } from './leafTextures';
import { IDLE_REACH, LEAF_BEND, LEAF_MOTION, STIR_REACH, type Sway } from './sway';

const SEED = 3;
/** Metres a root starts under the gravel; a blade of grass may start up to `GRASS_ROOT_DEPTH` under it. */
const ROOT_DEPTH = 0.006;
const GRASS_ROOT_DEPTH = 0.022;
/** A leaf this long, in the 130 cm tank, has a sway reach of 1. */
const REACH_LENGTH = 0.35;
/** How often a leaf that strays sideways is stood up straighter before it is made smaller as well. */
const UPRIGHT_ATTEMPTS = 10;
/** How often a leaf that meets stone is grown another way before it is left out. */
const STONE_ATTEMPTS = 40;
/** A clump this near a prop (metres, in the 130 cm tank) stands by stone: its leaves take little of the stir. */
const BY_STONE = 0.06;
const STIR_BY_STONE = 0.15;
/** A clump's radius, in the 130 cm tank, from which it has all the leaves of its species; a smaller one has fewer. */
const FULL_RADIUS: Record<PlantSpecies, number> = { eelgrass: 0.062, feather: 0.064, red: 0.052 };

/** How many of `full` leaves a clump of this radius grows. */
function leafCount(p: Placement, size: number, full: number): number {
  return Math.round(full * THREE.MathUtils.clamp(p.radius / (FULL_RADIUS[p.plant!] * size), 0.4, 1));
}

/** One leaf, in metres and radians. Its angles about +y are measured from +x toward +z. */
type Leaf = {
  species: PlantSpecies;
  variant: number;
  rootX: number;
  rootZ: number;
  /** Metres under the gravel that it starts. */
  rootDepth: number;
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
  /** Vertices across, odd, so that one row of them runs along the midrib. */
  across: number;
};

type Random = (low: number, high: number) => number;

/** The leaves of one clump. `size` is the tank's size against the 130 cm one, for the widths of leaves. */
const CLUMPS: Record<PlantSpecies, (p: Placement, size: number, between: Random) => Leaf[]> = {
  eelgrass: (p, size, between) =>
    Array.from({ length: leafCount(p, size, 24) }, (_, i) => {
      // A third of the blades are young and short, and splay at the foot.
      const young = i % 3 === 0;
      const length = p.height * (young ? between(0.18, 0.45) : i % 3 === 1 ? between(0.55, 0.85) : between(0.85, 1.2));
      const blade = leaf('eelgrass', i, p, between, 0.42, {
        length,
        // Narrower in a smaller tank, but by less than the tank is, or the blades would be thinner than a pixel.
        width: between(0.01, 0.017) * Math.sqrt(size),
        rootDepth: between(ROOT_DEPTH, GRASS_ROOT_DEPTH),
        lean: young ? between(0.15, 0.7) : between(0.02, 0.3),
        // Most blades arch over at the top, a few flop right down.
        droop: i % 7 === 2 ? between(1.8, 2.5) : between(0.3, 1.6),
        // A blade turned edge on is thinner than a pixel and breaks into dashes, so none turns that far.
        facing: between(-0.7, 0.7),
        twist: between(-0.6, 0.6),
        cup: between(0.3, 0.55),
        ruffle: 0,
        waves: 0,
        wander: between(0, 0.6),
        segments: 11,
        across: 3,
      });
      // Every other grown blade arches across its clump, which gives it more room to bend over in before it
      // strays. The rest lean out, so that the clump opens toward the top.
      return young || i % 2 === 0 ? blade : { ...blade, azimuth: blade.azimuth + Math.PI };
    }),
  feather: (p, size, between) =>
    Array.from({ length: leafCount(p, size, 18) }, (_, i) =>
      leaf('feather', i, p, between, 0.55, {
        length: p.height * (i % 3 === 0 ? between(0.3, 0.6) : between(0.6, 1.2)),
        width: between(0.028, 0.05) * size,
        rootDepth: ROOT_DEPTH,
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
    Array.from({ length: leafCount(p, size, 14) }, (_, i) => {
      const length = p.height * between(0.85, 1.35);
      // Each is a flat spray of branches; crossed and curved, they make a bush.
      return leaf('red', i, p, between, 0.4, {
        length,
        width: Math.min(length * between(0.7, 0.9), 0.09 * size),
        rootDepth: ROOT_DEPTH,
        lean: between(0.05, 0.85),
        droop: between(-0.3, 0.5),
        facing: between(-1.2, 1.2),
        twist: between(-0.8, 0.8),
        cup: between(-0.6, 0.6),
        ruffle: between(0.06, 0.12),
        waves: between(1, 1.5),
        wander: between(0, 0.25),
        segments: 7,
        across: 5,
      });
    }),
};

/** A leaf of clump `p`, rooted within `spread` of its radius from the middle and leaning mostly outward. */
function leaf(
  species: PlantSpecies,
  i: number,
  p: Placement,
  between: Random,
  spread: number,
  shape: Omit<Leaf, 'species' | 'variant' | 'rootX' | 'rootZ' | 'azimuth' | 'phase' | 'tint'>,
): Leaf {
  const angle = between(0, Math.PI * 2);
  const out = p.radius * spread * Math.sqrt(between(0, 1));
  // Red blades vary toward the dark only: a bright one would outshine the fish.
  const shade = species === 'red' ? between(0.7, 1) : between(0.75, 1.15);
  return {
    species,
    variant: Math.floor(between(0, 4)) + i,
    rootX: p.x + Math.cos(angle) * out,
    rootZ: p.z + Math.sin(angle) * out,
    azimuth: angle + between(-0.9, 0.9),
    phase: between(-1.3, 1.3),
    // Warmer or cooler, darker or lighter, from leaf to leaf.
    tint: [shade * between(0.85, 1.2), shade, shade * between(0.8, 1.2)],
    ...shape,
  };
}

type Buffers = { position: number[]; uv: number[]; bend: number[]; motion: number[]; tint: number[]; index: number[] };

function growLeaf(l: Leaf, d: TankDims, size: number, stirShare: number, out: Buffers): void {
  const column = leafColumn(l.species, l.variant);
  const first = out.position.length / 3;
  const centre = new THREE.Vector3(l.rootX, groundHeight(l.rootX, l.rootZ, d) - l.rootDepth, l.rootZ);
  const tangent = new THREE.Vector3(), side = new THREE.Vector3(), normal = new THREE.Vector3(), point = new THREE.Vector3();
  const reach = THREE.MathUtils.clamp(l.length / (REACH_LENGTH * size), 0.15, 1.6);
  for (let segment = 0; segment <= l.segments; segment++) {
    const s = segment / l.segments;
    // Grass stands straight and bends over only toward its tip; the others curve all the way up.
    const tilt = l.lean + l.droop * (l.species === 'eelgrass' ? s * s * s * s : s * s);
    const azimuth = l.azimuth + l.wander * Math.sin(s * Math.PI * 1.7 + l.phase * 2);
    tangent.set(Math.sin(tilt) * Math.cos(azimuth), Math.cos(tilt), Math.sin(tilt) * Math.sin(azimuth));
    const facing = l.facing + l.twist * s;
    side.set(Math.cos(facing), 0, Math.sin(facing)).addScaledVector(tangent, -(Math.cos(facing) * tangent.x + Math.sin(facing) * tangent.z)).normalize();
    normal.crossVectors(side, tangent);
    // Grass is drawn in at its sheath and narrows a little toward its tip; the others' outlines are painted.
    const half = (l.width / 2) * (l.species === 'eelgrass' ? Math.min(1, 0.45 + 3 * s) * (1 - 0.15 * s * s * s) : 1);
    for (let i = 0; i < l.across; i++) {
      const a = (i / (l.across - 1)) * 2 - 1;
      // The two margins of a ruffled blade wave out of step.
      const wave = l.ruffle * l.width * a * a * s * Math.sin(s * Math.PI * 2 * l.waves + Math.sign(a) * 0.8 + l.phase * 3);
      // Grass and fronds fold at the midrib; a red blade curves smoothly across.
      const bowl = l.species === 'red' ? a * a : Math.abs(a);
      point.copy(centre).addScaledVector(side, a * half).addScaledVector(normal, bowl * l.cup * half + wave);
      out.position.push(point.x, point.y, point.z);
      out.uv.push(column.left + ((column.right - column.left) * (a + 1)) / 2, s);
      out.bend.push(tangent.x / l.length, tangent.y / l.length, tangent.z / l.length, s);
      out.motion.push(reach, l.phase, stirShare);
      out.tint.push(...l.tint);
      if (segment < l.segments && i < l.across - 1) {
        const at = first + segment * l.across + i;
        out.index.push(at, at + 1, at + l.across, at + 1, at + l.across + 1, at + l.across);
      }
    }
    centre.addScaledVector(tangent, l.length / l.segments);
  }
}

/** Where a swaying vertex is tried, in x and z: at rest and along each axis, and then at the four corners. */
const SWAY_AXES = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const SWAY_CORNERS = [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
/** Share of its sway that a leaf keeps, each time it still meets stone at a corner of it. */
const SWAY_DAMPING = 0.8;

/** The props near enough to a clump for its leaves to meet, and whether it stands right by one. */
function stoneNear(p: Placement, props: readonly Placement[], size: number): { near: Placement[]; by: boolean } {
  const gap = (q: Placement) => Math.hypot(p.x - q.x, p.z - q.z) - p.radius - q.radius;
  const near = props.filter((q) => gap(q) < BY_STONE * size);
  return { near, by: near.length > 0 };
}

/**
 * Whether the leaf in `position` from `from` on, `across` vertices to a row, meets stone at any of the `tries` of
 * its sway: `motion` from `fromMotion` on says how far each vertex goes. A try moves x and z by the leaf's own sway
 * and by `stirShare` of the stir each.
 */
function meetsStone(
  out: Buffers,
  from: number,
  fromMotion: number,
  across: number,
  near: readonly Placement[],
  d: TankDims,
  tries: readonly (readonly [number, number])[],
  stirShare: number,
): boolean {
  const scale = tankScale(d);
  const widthScale = d.width / tankDims(130).width;
  const vertices = (out.position.length - from) / 3;
  for (let v = 0; v < vertices; v++) {
    const i = from + v * 3;
    const share = out.bend[(i / 3) * 4 + 3]!;
    const m = fromMotion + v * 3;
    const idle = out.motion[m]! * IDLE_REACH * scale * share * share;
    const stir = out.motion[m]! * STIR_REACH * widthScale * out.motion[m + 2]! * share * share;
    const reach = idle + stir * stirShare;
    // The vertex, and halfway on to the one a row further up.
    const next = v + across < vertices ? i + across * 3 : i;
    for (const t of [0, 0.5]) {
      const x = out.position[i]! + (out.position[next]! - out.position[i]!) * t;
      const y = out.position[i + 1]! + (out.position[next + 1]! - out.position[i + 1]!) * t;
      const z = out.position[i + 2]! + (out.position[next + 2]! - out.position[i + 2]!) * t;
      for (const q of near) {
        for (const [dx, dz] of tries) {
          if (isInStone(q, d, x + dx * reach, y, z + dz * reach)) return true;
        }
      }
    }
  }
  return false;
}

/**
 * Grows leaf `l` of clump `p` so that it stays in the clump's cylinder and out of the props' stone. A leaf that
 * would not is grown anew: more upright or shorter, or turned from the stone, and never pressed inward, which
 * would crush it into flat facets. One that finds no way past the stone is left out.
 */
function growInside(
  l: Leaf,
  p: Placement,
  stone: ReturnType<typeof stoneNear>,
  d: TankDims,
  size: number,
  out: Buffers,
): void {
  const top = groundHeight(p.x, p.z, d) + p.height;
  const marks = [out.position.length, out.uv.length, out.bend.length, out.motion.length, out.tint.length, out.index.length];
  const undo = () =>
    [out.position, out.uv, out.bend, out.motion, out.tint, out.index].forEach((values, i) => (values.length = marks[i]!));
  let shape = l;
  let turned = 0;
  for (let attempt = 0; ; attempt++) {
    growLeaf(shape, d, size, stone.by ? STIR_BY_STONE : 1, out);
    let wide = false, tall = false;
    for (let i = marks[0]!; i < out.position.length; i += 3) {
      wide ||= Math.hypot(out.position[i]! - p.x, out.position[i + 2]! - p.z) > p.radius;
      tall ||= out.position[i + 1]! > top;
    }
    const met = !wide && !tall && meetsStone(out, marks[0]!, marks[3]!, shape.across, stone.near, d, SWAY_AXES, 1);
    if (!wide && !tall && !met) {
      // The leaf's own sway moves x and z each on its own, so both can be at their ends at once; the stir pushes it
      // one way, whichever that is. A leaf that meets stone only there keeps its shape and sways less. This ends:
      // with no sway left it is where it was at rest.
      while (meetsStone(out, marks[0]!, marks[3]!, shape.across, stone.near, d, SWAY_CORNERS, Math.SQRT1_2)) {
        for (let m = marks[3]!; m < out.motion.length; m += 3) out.motion[m]! *= SWAY_DAMPING;
      }
      return;
    }
    undo();
    if (met) {
      if (++turned > STONE_ATTEMPTS) return;
      // From the nearest prop's middle: first the root drawn that way, then the leaf leant that way and shortened.
      const q = stone.near.reduce((a, b) => (Math.hypot(a.x - p.x, a.z - p.z) < Math.hypot(b.x - p.x, b.z - p.z) ? a : b));
      const away = Math.atan2(p.z - q.z, p.x - q.x);
      const spread = p.radius * 0.6;
      shape = {
        ...shape,
        rootX: shape.rootX + (p.x + Math.cos(away) * spread - shape.rootX) * 0.2,
        rootZ: shape.rootZ + (p.z + Math.sin(away) * spread - shape.rootZ) * 0.2,
        azimuth: away + Math.sin(turned * 2.4) * 1.2,
        lean: shape.lean * 0.9,
        droop: shape.droop * 0.92,
        length: turned > 8 ? shape.length * 0.94 : shape.length,
      };
      continue;
    }
    // Standing a leaf up is tried first; a leaf too wide even upright has to be smaller.
    const smaller = wide && attempt >= UPRIGHT_ATTEMPTS;
    shape = {
      ...shape,
      lean: wide ? shape.lean * 0.85 : shape.lean,
      droop: wide ? shape.droop * 0.85 : shape.droop,
      wander: wide ? shape.wander * 0.85 : shape.wander,
      length: tall || smaller ? shape.length * 0.95 : shape.length,
      width: smaller ? shape.width * 0.95 : shape.width,
    };
  }
}

/** A clump's own seed, from where it stands, so that adding a clump leaves the others as they were. */
function clumpSeed(p: Placement, d: TankDims): number {
  return SEED + Math.round((p.x / d.width + 0.5) * 1000) * 1009 + Math.round((p.z / d.depth + 0.5) * 1000);
}

/**
 * Every leaf of every plant clump in `placements`, in world space, with the attributes of `sway.ts` and
 * `leafMaterial.ts`. The other placements are the props the leaves grow around.
 */
export function createPlantGeometry(placements: readonly Placement[], d: TankDims): THREE.BufferGeometry {
  const props = placements.filter((p) => p.id !== 'plant');
  const size = tankScale(d);
  const out: Buffers = { position: [], uv: [], bend: [], motion: [], tint: [], index: [] };
  for (const p of placements) {
    if (p.id !== 'plant') continue;
    const stone = stoneNear(p, props, size);
    const random = createRng(clumpSeed(p, d));
    const between: Random = (low, high) => low + (high - low) * random();
    for (const l of CLUMPS[p.plant!](p, size, between)) growInside(l, p, stone, d, size, out);
  }
  const geometry = new THREE.BufferGeometry();
  const attribute = (values: number[], itemSize: number) => new THREE.Float32BufferAttribute(values, itemSize);
  geometry.setAttribute('position', attribute(out.position, 3));
  geometry.setAttribute('uv', attribute(out.uv, 2));
  geometry.setAttribute(LEAF_BEND, attribute(out.bend, 4));
  geometry.setAttribute(LEAF_MOTION, attribute(out.motion, 3));
  geometry.setAttribute(LEAF_TINT, attribute(out.tint, 3));
  geometry.setIndex(out.index);
  geometry.computeVertexNormals();
  return geometry;
}

export type Plants = { object: THREE.Mesh; dispose(): void };

/**
 * The plants of the placements that are plants, painted with `textures`, which stay the caller's. The object
 * stays at the world origin.
 */
export function createPlants(
  placements: readonly Placement[],
  d: TankDims,
  textures: LeafTextures,
  water: WaterTint,
  sway: Sway,
): Plants {
  const geometry = createPlantGeometry(placements, d);
  const material = createLeafMaterial(textures, water, sway);
  const object = new THREE.Mesh(geometry, material);
  object.name = 'plants';
  object.castShadow = true;
  object.receiveShadow = true;
  return {
    object,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
