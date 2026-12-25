// The gravel: a textured bed with mounds and drifts, the pebbles that make up its surface where the floor is
// seen well, and the larger loose stones on it.
import {
  attribute,
  cameraPosition,
  color,
  dFdx,
  dFdy,
  float,
  floor,
  fract,
  max,
  mix,
  mx_noise_float,
  normalize,
  normalWorldGeometry,
  positionWorld,
  sin,
  smoothstep,
  texture,
  transformNormalToView,
  vec2,
  vec3,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { bedHeight } from '../sim/bed';
import type { Placement } from '../sim/layout';
import { grainScale, PEBBLE_SHAPES, scatterPebbles, scatterStones, STONE_SHAPES, type Stone } from '../sim/scatter';
import type { TankDims } from '../sim/tank';
import { LAYER_BED, LAYER_DIRECT } from '../water/mirrors';
import { bakedGeometry, meshNamed } from '../renderer/modelParts';
import { mergeStones, STONE_HEIGHT } from './mergeStones';

/** Gravel grid cells per metre: enough for the bed's mounds and drifts. */
const GRAVEL_SEGMENTS = 100;
/** Metres one repeat of each texture set covers in the 130 cm tank; a smaller tank's grain is a little finer. */
const PEBBLE_TILE = 0.24;
const RUBBLE_TILE = 0.4;
/** Factor on the textures' pale colour, which puts the floor's brightness where the lamp and the water want it. */
const ALBEDO = 1.38;
/** How steep the normal maps are taken to be. */
const RELIEF = 1.7;
/** Metres the texture's hollows seem to lie below its grains, seen at a slant. */
const PARALLAX_DEPTH = 0.004;

type Layer = { colour: THREE.Texture; normal: THREE.Texture; data: THREE.Texture };

export type GravelParts = { bed: { pebbles: Layer; rubble: Layer }; pebbles: THREE.Mesh[]; stones: THREE.Mesh[] };

/** The gravel's parts of the model built by `tools/blender/gravel.py`. Allocates nothing on the GPU. */
export function readGravelModel(model: THREE.Group): GravelParts {
  const layer = (name: string): Layer => {
    const { map, normalMap, aoMap } = meshNamed(model, name).material as THREE.MeshStandardMaterial;
    if (!map || !normalMap || !aoMap) throw new Error(`gravel: ${name} lacks a texture`);
    for (const each of [map, normalMap, aoMap]) {
      each.wrapS = each.wrapT = THREE.RepeatWrapping;
      each.anisotropy = 8; // the floor is seen at a grazing angle
    }
    return { colour: map, normal: normalMap, data: aoMap };
  };
  const shapes = (kind: string, count: number) =>
    Array.from({ length: count }, (_, i) => meshNamed(model, `gravel_${kind}_${i}`));
  return {
    bed: { pebbles: layer('gravel_pebbles'), rubble: layer('gravel_rubble') },
    pebbles: shapes('pebble', PEBBLE_SHAPES),
    stones: shapes('stone', STONE_SHAPES),
  };
}

/** A thin brown-green film of algae, here and there on the floor, its bed and its stones alike. */
function filmed(surface: THREE.Node<'vec3'>): THREE.Node<'vec3'> {
  const film = smoothstep(0.25, 0.65, mx_noise_float(positionWorld.xz.mul(11).add(19.1)));
  const drifts = mx_noise_float(positionWorld.xz.mul(6.3)).mul(0.08).add(1);
  return surface.mul(mix(vec3(1), color(0xb4c08c), film.mul(0.45))).mul(drifts);
}

/**
 * Samples of one texture set that do not repeat: the floor is cut into patches by noise, each patch reads the
 * textures shifted by its own offset, and neighbouring patches fade into each other. The grain stands up as the
 * eye sees it: what is low in the height map is read from a little further along the line of sight.
 */
function untiled(layer: Layer, tile: number, patchesPerMetre: number) {
  const flat = positionWorld.xz.div(tile);
  const dx = dFdx(flat);
  const dy = dFdy(flat);
  const patch = mx_noise_float(positionWorld.xz.mul(patchesPerMetre)).mul(0.5).add(0.5).mul(8);
  const offset = (index: THREE.Node<'float'>) => sin(vec2(3, 7).mul(index)).mul(17.3);
  const blend = smoothstep(0.25, 0.75, fract(patch));
  const read = (map: THREE.Texture, at: THREE.Node<'vec2'>) =>
    mix(
      texture(map, at.add(offset(floor(patch)))).grad(dx, dy),
      texture(map, at.add(offset(floor(patch).add(1)))).grad(dx, dy),
      blend,
    );
  const sight = normalize(positionWorld.sub(cameraPosition));
  const depth = read(layer.data, flat).b.oneMinus().mul(PARALLAX_DEPTH / tile);
  const at = flat.add(sight.xz.div(max(sight.y.negate(), 0.3)).mul(depth));
  return { colour: read(layer.colour, at).rgb, normal: read(layer.normal, at).xyz, data: read(layer.data, at).rgb };
}

function createBedMaterial({ pebbles, rubble }: GravelParts['bed'], grain: number): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial();
  const a = untiled(pebbles, PEBBLE_TILE * grain, 5.5);
  const b = untiled(rubble, RUBBLE_TILE * grain, 4.3);
  // A few small patches of coral rubble in the grit, its higher grains showing first at their edges.
  const patches = mx_noise_float(positionWorld.xz.mul(9).add(4.2)).add(mx_noise_float(positionWorld.xz.mul(29)).mul(0.35));
  const rubbleShare = smoothstep(0.45, 0.65, patches.add(b.data.z.sub(a.data.z).mul(0.6))).mul(0.85);
  const surface = mix(a.colour, b.colour, rubbleShare);
  const data = mix(a.data, b.data, rubbleShare);
  const tilt = mix(a.normal, b.normal, rubbleShare).mul(2).sub(1);

  // Hollows between the grains are darker.
  const hollows = mix(float(0.65), float(1.14), smoothstep(0.1, 0.7, data.z)).mul(mix(float(1), data.x, 0.7));
  material.colorNode = filmed(surface.mul(hollows).mul(ALBEDO));
  material.roughnessNode = mix(float(0.42), float(0.85), data.y);

  // The textures lie flat on the floor: their right is +x and their up is -z.
  const slope = normalWorldGeometry.xz.div(normalWorldGeometry.y);
  const normal = vec3(tilt.x.mul(RELIEF).add(slope.x.mul(tilt.z)), tilt.z, tilt.y.mul(-RELIEF).add(slope.y.mul(tilt.z)));
  // The bed's mesh is not moved or turned, so its own space is the world's.
  material.normalNode = transformNormalToView(normalize(normal));
  return material;
}

function createBed(d: TankDims, placements: readonly Placement[], parts: GravelParts): THREE.Mesh {
  const geometry = new THREE.PlaneGeometry(
    d.width,
    d.depth,
    Math.ceil(d.width * GRAVEL_SEGMENTS),
    Math.ceil(d.depth * GRAVEL_SEGMENTS),
  );
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    position.setY(i, bedHeight(position.getX(i), position.getZ(i), d, placements));
  }
  geometry.computeVertexNormals();
  const bed = new THREE.Mesh(geometry, createBedMaterial(parts.bed, grainScale(d)));
  bed.name = 'gravel bed';
  bed.layers.set(LAYER_BED);
  bed.receiveShadow = true;
  return bed;
}

/** Linear colours of the gravel's stones, with the share of each: those of the bed's texture, the slate less often. */
const TONES = [
  { upTo: 0.12, colour: new THREE.Color().setRGB(0.22, 0.27, 0.33) },
  { upTo: 0.24, colour: new THREE.Color().setRGB(0.46, 0.38, 0.3) },
  { upTo: 0.52, colour: new THREE.Color().setRGB(0.58, 0.6, 0.6) },
  { upTo: 0.89, colour: new THREE.Color().setRGB(0.8, 0.8, 0.74) },
  { upTo: 1, colour: new THREE.Color().setRGB(0.95, 0.93, 0.86) },
];

/** The stones' material: each instance's own tone, mottled, and darker toward where it sits in the bed. */
function createStoneMaterial(): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ vertexColors: true });
  const speckle = mx_noise_float(positionWorld.mul(560)).mul(0.24).add(mx_noise_float(positionWorld.mul(210)).mul(0.2));
  // Its own shade and its neighbours': the underside of a stone among stones gets little light.
  const seated = mix(float(0.68), float(1.24), smoothstep(-0.4, 0.3, attribute(STONE_HEIGHT, 'float')));
  material.colorNode = filmed(vec3(speckle.add(1).mul(seated)));
  material.roughnessNode = speckle.mul(0.5).add(0.55);
  return material;
}

/**
 * The stones of these shapes, as one mesh. They are too small to matter in a reflection, so only the camera and
 * the shadows see them.
 *
 * The pebbles cast no shadow: they stand 2 to 6 mm proud among thousands of their like, and drawing them into the
 * lamp's and the sun's shadow maps changed a pixel here and there for 144,000 triangles a frame.
 */
function createStones(
  sources: readonly THREE.Mesh[],
  stones: readonly Stone[],
  material: THREE.Material,
  castShadow: boolean,
  name: 'pebbles' | 'loose stones',
): THREE.Mesh {
  const placer = new THREE.Object3D();
  placer.rotation.order = 'YXZ';
  const normal = new THREE.Vector3();
  const shapes = sources.map((source) => {
    const geometry = bakedGeometry(source);
    // Rounded off: each vertex faces out from the middle, so that no facet catches the light as a crystal's would.
    const position = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    for (let i = 0; i < position.count; i++) {
      normal.fromBufferAttribute(position, i).normalize();
      normals.setXYZ(i, normal.x, normal.y, normal.z);
    }
    return geometry;
  });
  const laid = stones.map((stone) => {
    placer.position.set(stone.x, stone.y, stone.z);
    placer.rotation.set(stone.tipX, stone.yaw, stone.tipZ);
    placer.scale.set(stone.width, stone.width * stone.flatness, stone.width);
    placer.updateMatrix();
    return { geometry: shapes[stone.shape]!, matrix: placer.matrix.clone(), tone: TONES.find((tone) => stone.tone <= tone.upTo)!.colour };
  });
  const mesh = new THREE.Mesh(mergeStones(laid), material);
  for (const shape of shapes) shape.dispose();
  mesh.name = name;
  mesh.layers.set(LAYER_DIRECT);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * The gravel bed with its pebbles and loose stones, `pebbleShare` of the pebbles laid. The textures stay the
 * model's; the rest is the tank's to dispose of.
 */
export function createGravel(
  d: TankDims,
  placements: readonly Placement[],
  parts: GravelParts,
  pebbleShare: number,
): THREE.Group {
  const gravel = new THREE.Group();
  const material = createStoneMaterial();
  gravel.add(
    createBed(d, placements, parts),
    createStones(parts.pebbles, scatterPebbles(d, placements, pebbleShare), material, false, 'pebbles'),
    createStones(parts.stones, scatterStones(d, placements), material, true, 'loose stones'),
  );
  return gravel;
}
