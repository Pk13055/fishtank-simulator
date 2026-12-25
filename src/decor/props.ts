// The volcano, the chest, the ruined staircase and the tiki, each standing where `layoutDecor` puts it.
import { color, float, mix, mx_noise_float, positionWorld, smoothstep, texture } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { DecorId, Placement } from '../sim/layout';
import type { TankDims } from '../sim/tank';
import { meshNamed } from './modelParts';
import { createScannedMaterial, readScannedPart, scannedMesh, standOnGravel, type ScannedPart } from './scanned';
import { createVolcanoMaterial } from './volcano';

/** How deep (metres, in the 130 cm tank) each stands in the gravel, so that no base floats on its bumps. */
const SINK = { volcano: 0.018, chest: 0.007, ruin: 0.01, tiki: 0.008 };

export type PropModels = Record<'volcano' | 'chest' | 'ruin' | 'tiki', THREE.Group>;

export type PropParts = { volcano: ScannedPart; chest: ScannedPart; gold: THREE.Mesh; ruin: ScannedPart; tiki: ScannedPart };

/** Looks the props' parts up in their models. Allocates nothing on the GPU. */
export function readPropModels(models: PropModels): PropParts {
  return {
    volcano: readScannedPart(models.volcano, 'volcano'),
    chest: readScannedPart(models.chest, 'chest'),
    gold: meshNamed(models.chest, 'chest_gold'),
    ruin: readScannedPart(models.ruin, 'ruin'),
    tiki: readScannedPart(models.tiki, 'tiki'),
  };
}

/** Old gold coins: dulled here and there, a little green in places. */
function createGold(): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0.6 });
  const tarnish = smoothstep(-0.1, 0.5, mx_noise_float(positionWorld.mul(260)));
  material.colorNode = mix(color(0xffd873), color(0x9a8334), tarnish);
  material.roughnessNode = mix(0.28, 0.6, tarnish);
  return material;
}

/** The props of one tank. The textures stay the models'; the rest is the tank's to dispose of. */
export function createProps(
  d: TankDims,
  placements: readonly Placement[],
  parts: PropParts,
): {
  object: THREE.Group;
  /** Sets how light it is outside the tank, 0 to 1. */
  setDaylight(daylight: number): void;
} {
  const object = new THREE.Group();
  const volcano = createVolcanoMaterial(parts.volcano);
  /** Adds the piece of decor `id`, if this tank has it, as these meshes. */
  const stand = (id: Exclude<DecorId, 'plant'>, meshes: () => THREE.Mesh[]) => {
    const placement = placements.find((p) => p.id === id);
    if (!placement) return;
    const group = standOnGravel(placement, d, SINK[id]);
    group.add(...meshes());
    object.add(group);
  };

  stand('volcano', () => [scannedMesh(parts.volcano.mesh, volcano.material)]);
  stand('chest', () => {
    const wood = createScannedMaterial(parts.chest, { brightness: 4, algae: 0.5, silt: 0.5 });
    // The blue of the chest's data map is its iron and brass, which the wood's brightening would turn white.
    const metal = texture(parts.chest.data).b;
    wood.metalnessNode = metal.mul(0.4);
    wood.colorNode = (wood.colorNode as THREE.Node<'vec3'>).mul(mix(float(1), float(0.4), metal));
    return [scannedMesh(parts.chest.mesh, wood), scannedMesh(parts.gold, createGold())];
  });
  stand('ruin', () => [scannedMesh(parts.ruin.mesh, createScannedMaterial(parts.ruin, { brightness: 2.2, algae: 0.4, silt: 0.6 }))]);
  stand('tiki', () => [scannedMesh(parts.tiki.mesh, createScannedMaterial(parts.tiki, { brightness: 2.2, algae: 0.25, silt: 0.3 }))]);

  return { object, setDaylight: volcano.setDaylight };
}
