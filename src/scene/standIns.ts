// Simple shapes that hold the place of the second fish until the real model arrives.
import { color, mix, positionGeometry, smoothstep } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { FishSpec } from '../sim/fishMotion';

function solid(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** An ellipsoid fish with a tail, `length` metres long, facing +x. */
function createFish(length: number, deep: number, skin: THREE.Material, tailSkin: THREE.Material): THREE.Group {
  const body = solid(new THREE.SphereGeometry(1, 32, 16), skin);
  body.scale.set(length * 0.4, (length * deep) / 2, length * 0.09);
  const tailGeometry = new THREE.ConeGeometry(length * 0.16, length * 0.24, 16);
  tailGeometry.rotateZ(-Math.PI / 2);
  tailGeometry.scale(1, 1, 0.12);
  const fish = new THREE.Group();
  fish.add(body, solid(tailGeometry, tailSkin, -length * 0.46, 0, 0));
  return fish;
}

/** How the second fish swims: the smaller one that keeps the angelfish company until its model arrives. */
export const SECOND_FISH_SPEC: FishSpec = { length: 0.07, cruise: 0.06, maxTurn: 1.8, depthBand: [0.2, 0.55] };

/** The stand-in for the second fish, orange with a white band, facing +x. */
export function createSecondFishStandIn(): THREE.Group {
  const skin = new THREE.MeshStandardNodeMaterial({ roughness: 0.35 });
  const stripe = smoothstep(0.36, 0.42, positionGeometry.x).mul(smoothstep(0.62, 0.56, positionGeometry.x));
  skin.colorNode = mix(color(0xee8a1c), color(0xf2f2ee), stripe);
  const tailSkin = new THREE.MeshStandardNodeMaterial({ color: 0xee8a1c, roughness: 0.35 });
  return createFish(SECOND_FISH_SPEC.length, 0.4, skin, tailSkin);
}
