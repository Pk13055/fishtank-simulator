// The volcano, the chest, the ruined staircase and the tiki, each standing where `layoutDecor` puts it.
import { color, float, mix, mx_noise_float, positionWorld, smoothstep, texture } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { Placement, PropId } from '../sim/layout';
import type { TankDims } from '../sim/tank';
import { meshNamed } from '../renderer/modelParts';
import { createScannedMaterial, readScannedPart, scannedMesh, standOnGravel, type ScannedPart } from './scanned';
import { createVolcano } from './volcano';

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
  material.colorNode = mix(color(0xf0c25a), color(0x8a7230), tarnish);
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
  /** What of it is blended, to draw with what writes no motion vectors. */
  blended: THREE.Object3D[];
  /** The lava's light: see `Volcano`. */
  lavaGlow: THREE.Node<'vec3'>;
  /** Sets how light it is outside the tank, 0 to 1. */
  setDaylight(daylight: number): void;
  /** Draws what moves as at `time` seconds. */
  update(time: number): void;
} {
  const object = new THREE.Group();
  const volcano = createVolcano(parts.volcano);
  /** Adds the piece of decor `id` as these meshes, where the layout places it. */
  const stand = (id: PropId, meshes: () => THREE.Mesh[]) => {
    const placement = placements.find((p) => p.id === id);
    if (!placement) throw new Error(`the layout places no ${id}`);
    const group = standOnGravel(placement, d);
    group.name = id;
    group.add(...meshes());
    object.add(group);
  };

  stand('volcano', () => [scannedMesh(parts.volcano.mesh, volcano.material), volcano.haze]);
  stand('chest', () => {
    const wood = createScannedMaterial(parts.chest, { brightness: 2.5, algae: 0.25, silt: 0.25 });
    // The blue of the chest's data map is its iron and brass: brightened a little less than the wood, and only
    // partly metal, so that it shows under the lamp as worn iron and not as black straps.
    const metal = texture(parts.chest.data).b;
    wood.metalnessNode = metal.mul(0.2);
    wood.colorNode = (wood.colorNode as THREE.Node<'vec3'>).mul(mix(float(1), float(0.75), metal));
    return [scannedMesh(parts.chest.mesh, wood), scannedMesh(parts.gold, createGold())];
  });
  stand('ruin', () => [scannedMesh(parts.ruin.mesh, createScannedMaterial(parts.ruin, { brightness: 2.1, algae: 0.4, silt: 0.6 }))]);
  stand('tiki', () => [scannedMesh(parts.tiki.mesh, createScannedMaterial(parts.tiki, { brightness: 1.9, algae: 0.2, silt: 0.25 }))]);

  return { object, blended: [volcano.haze], lavaGlow: volcano.glow, setDaylight: volcano.setDaylight, update: volcano.update };
}
