// The decor made from scans: a part of a loaded model with its colour, normal and data maps, its material, and
// its place on the gravel.
import { float, mix, normalMap, texture, vec2 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { groundHeight, type Placement } from '../sim/layout';
import { tankScale, type TankDims } from '../sim/tank';
import { bakedGeometry, meshNamed } from './modelParts';
import { weathered } from './weathering';

/**
 * One textured mesh of a scenery model, as `tools/blender/scenery.py` writes it: the data map holds occlusion
 * (red), roughness (green) and a third thing of the model's own (blue).
 */
export type ScannedPart = {
  mesh: THREE.Mesh;
  colour: THREE.Texture;
  normal: THREE.Texture;
  normalScale: THREE.Vector2;
  data: THREE.Texture;
};

/** Looks the part up. Allocates nothing on the GPU. */
export function readScannedPart(model: THREE.Group, name: string): ScannedPart {
  const mesh = meshNamed(model, name);
  const { map, normalMap: normal, aoMap, normalScale } = mesh.material as THREE.MeshStandardMaterial;
  if (!map || !normal || !aoMap) throw new Error(`${name} lacks a texture`);
  return { mesh, colour: map, normal, normalScale, data: aoMap };
}

/**
 * How a part is shown: a factor on its textures' colour, which were made as seen in even light and here stand
 * under a lamp that leaves their near sides in shade, and how much algae and silt settle on it in the tank.
 */
export type Look = { brightness: number; algae: number; silt: number };

export function createScannedMaterial(part: ScannedPart, look: Look): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial();
  const data = texture(part.data);
  // The grooves are darkened in the colour too: occlusion alone dims only the fill, not the lamp.
  material.colorNode = weathered(texture(part.colour).rgb.mul(look.brightness), look).mul(mix(float(1), data.r, 0.3));
  material.normalNode = normalMap(texture(part.normal), vec2(part.normalScale.x, part.normalScale.y));
  material.aoNode = data.r;
  // Wet: smoother than dry stone and wood.
  material.roughnessNode = data.g.mul(0.85);
  return material;
}

/** A group standing at `p`, sunk `sink` metres (in the 130 cm tank) into the gravel, for a model 1 high. */
export function standOnGravel(p: Placement, d: TankDims, sink: number): THREE.Group {
  const group = new THREE.Group();
  group.position.set(p.x, groundHeight(p.x, p.z, d) - sink * tankScale(d), p.z);
  group.rotation.y = p.rotY;
  group.scale.setScalar(p.height);
  return group;
}

/** A mesh of a part with `material`, casting and receiving shadows. Its geometry is the tank's own copy. */
export function scannedMesh(source: THREE.Mesh, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(bakedGeometry(source), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
