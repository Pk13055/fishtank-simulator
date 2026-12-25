// The gravel bed, pale pebbles with patches of coral rubble, and the loose stones lying on it.
import {
  color,
  dFdx,
  dFdy,
  float,
  floor,
  fract,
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
import { groundHeight, type Placement } from '../sim/layout';
import { scatterStones, STONE_SHAPES } from '../sim/scatter';
import type { TankDims } from '../sim/tank';
import { bakedGeometry, meshNamed } from './modelParts';

/** Gravel grid cells per metre: enough for the gentle rise and fall of `groundHeight`. */
const GRAVEL_SEGMENTS = 60;
/** Metres one repeat of each texture set covers. */
const PEBBLE_TILE = 0.33;
const RUBBLE_TILE = 0.47;
/** Factor on the textures' pale colour, which puts the floor's brightness where the lamp and the water want it. */
const ALBEDO = 1.12;
/** How steep the normal maps are taken to be. */
const RELIEF = 1.5;

type Layer = { colour: THREE.Texture; normal: THREE.Texture; data: THREE.Texture };

export type GravelParts = { pebbles: Layer; rubble: Layer; stones: THREE.Mesh[] };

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
  return {
    pebbles: layer('gravel_pebbles'),
    rubble: layer('gravel_rubble'),
    stones: Array.from({ length: STONE_SHAPES }, (_, i) => meshNamed(model, `gravel_stone_${i}`)),
  };
}

/**
 * Samples of one texture set that do not repeat: the floor is cut into patches by noise, each patch reads the
 * textures shifted by its own offset, and neighbouring patches fade into each other.
 */
function untiled(layer: Layer, tile: number, patchesPerMetre: number) {
  const at = positionWorld.xz.div(tile);
  const dx = dFdx(at);
  const dy = dFdy(at);
  const patch = mx_noise_float(positionWorld.xz.mul(patchesPerMetre)).mul(0.5).add(0.5).mul(8);
  const offset = (index: THREE.Node<'float'>) => sin(vec2(3, 7).mul(index)).mul(17.3);
  const blend = smoothstep(0.25, 0.75, fract(patch));
  const read = (map: THREE.Texture) =>
    mix(
      texture(map, at.add(offset(floor(patch)))).grad(dx, dy),
      texture(map, at.add(offset(floor(patch).add(1)))).grad(dx, dy),
      blend,
    );
  return { colour: read(layer.colour).rgb, normal: read(layer.normal).xyz, data: read(layer.data).rgb };
}

function createBedMaterial({ pebbles, rubble }: GravelParts): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial();
  const a = untiled(pebbles, PEBBLE_TILE, 5.5);
  const b = untiled(rubble, RUBBLE_TILE, 4.3);
  // Patches of coral rubble in the grit, its higher grains showing first at their edges.
  const patches = mx_noise_float(positionWorld.xz.mul(7).add(4.2)).add(mx_noise_float(positionWorld.xz.mul(23)).mul(0.35));
  const rubbleShare = smoothstep(0.2, 0.5, patches.add(b.data.z.sub(a.data.z).mul(0.6)));
  const surface = mix(a.colour, b.colour, rubbleShare);
  const data = mix(a.data, b.data, rubbleShare);
  const tilt = mix(a.normal, b.normal, rubbleShare).mul(2).sub(1);

  // Hollows between the grains are darker, and broad drifts keep the floor from reading as one sheet.
  const hollows = mix(float(0.75), float(1.1), smoothstep(0.1, 0.7, data.z)).mul(mix(float(1), data.x, 0.6));
  const drifts = mx_noise_float(positionWorld.xz.mul(6.3)).mul(0.08).add(1);
  // A thin brown-green film of algae, here and there.
  const film = smoothstep(0.25, 0.65, mx_noise_float(positionWorld.xz.mul(11).add(19.1)));
  const filmed = mix(vec3(1), color(0xb4c08c), film.mul(0.45));
  material.colorNode = surface.mul(filmed).mul(hollows).mul(drifts).mul(ALBEDO);
  material.roughnessNode = mix(float(0.42), float(0.85), data.y);

  // The textures lie flat on the floor: their right is +x and their up is -z.
  const slope = normalWorldGeometry.xz.div(normalWorldGeometry.y);
  const normal = vec3(tilt.x.mul(RELIEF).add(slope.x.mul(tilt.z)), tilt.z, tilt.y.mul(-RELIEF).add(slope.y.mul(tilt.z)));
  // The bed's mesh is not moved or turned, so its own space is the world's.
  material.normalNode = transformNormalToView(normalize(normal));
  return material;
}

function createBed(d: TankDims, parts: GravelParts): THREE.Mesh {
  const geometry = new THREE.PlaneGeometry(
    d.width,
    d.depth,
    Math.ceil(d.width * GRAVEL_SEGMENTS),
    Math.ceil(d.depth * GRAVEL_SEGMENTS),
  );
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) position.setY(i, groundHeight(position.getX(i), position.getZ(i), d));
  geometry.computeVertexNormals();
  const bed = new THREE.Mesh(geometry, createBedMaterial(parts));
  bed.receiveShadow = true;
  return bed;
}

/** Pale limestone and shell, grey pebbles and a few dark ones: the colour of the stone of `tone` 0 to 1. */
function stoneColour(tone: number, out: THREE.Color): THREE.Color {
  if (tone < 0.12) return out.setHex(0x59636b);
  if (tone < 0.18) return out.setHex(0x9d8774);
  if (tone > 0.9) return out.setHex(0xe4e1d8);
  return out.setHex(0x8f9492).lerp(STONE_PALE, (tone - 0.18) / 0.72);
}
const STONE_PALE = new THREE.Color(0xd8d6cc);

function createStones(d: TankDims, placements: readonly Placement[], parts: GravelParts): THREE.InstancedMesh[] {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.6 });
  // Grain on top of each stone's own colour.
  const grain = mx_noise_float(positionWorld.mul(520)).mul(0.22).add(mx_noise_float(positionWorld.mul(190)).mul(0.18)).add(1);
  const film = smoothstep(0.1, 0.55, mx_noise_float(positionWorld.mul(45)));
  material.colorNode = vec3(grain).mul(mix(vec3(1), color(0x9aa874), film.mul(0.5))).mul(0.82);

  const stones = scatterStones(d, placements);
  const placer = new THREE.Object3D();
  placer.rotation.order = 'YXZ';
  const tint = new THREE.Color();
  return parts.stones.map((source, shape) => {
    const ofShape = stones.filter((stone) => stone.shape === shape);
    const mesh = new THREE.InstancedMesh(bakedGeometry(source), material, ofShape.length);
    ofShape.forEach((stone, i) => {
      placer.position.set(stone.x, stone.y, stone.z);
      placer.rotation.set(stone.tip, stone.yaw, 0);
      placer.scale.setScalar(stone.width);
      placer.updateMatrix();
      mesh.setMatrixAt(i, placer.matrix);
      mesh.setColorAt(i, stoneColour(stone.tone, tint));
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  });
}

/** The gravel bed with its loose stones. The textures stay the model's; the rest is the tank's to dispose of. */
export function createGravel(d: TankDims, placements: readonly Placement[], parts: GravelParts): THREE.Group {
  const gravel = new THREE.Group();
  gravel.add(createBed(d, parts), ...createStones(d, placements, parts));
  return gravel;
}
