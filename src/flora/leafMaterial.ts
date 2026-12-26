// The surface of every leaf: wet and thin, lit from both sides, with the light from behind shining through.
import { attribute, float, mix, normalMap, positionWorld, smoothstep, texture, uv, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { tankBounce } from '../fish/fishMaterial';
import type { WaterTint } from '../water/waterTint';
import { LEAF_ALPHA_TEST, type LeafTextures } from './leafTextures';
import { LEAF_BEND, type Sway } from './sway';

/** The vertex attribute that tells one leaf from the next: a factor on the painted colour. */
export const LEAF_TINT = 'leafTint';

/** Share of the light left at the foot of a clump, where the leaves crowd each other. */
const ROOT_LIGHT = 0.4;
/** How far up its leaf the crowding ends. */
const ROOT_SHADE_SHARE = 0.5;
/**
 * Strength of the light shining through, on the leaf's own colour. Less of its red and blue than of its green, or
 * the sun would turn thin tips a neon yellow-green.
 */
const TRANSLUCENCY = vec3(0.34, 0.48, 0.45);
/**
 * A leaf looks up its shadow this far from where it is, up and back toward the sun and the lamp, as a fish's fins
 * do: it would otherwise shade its own viewer-facing side from the light that shines through it.
 */
const SHADOW_OFFSET = vec3(0, 0.008, -0.01);

export function createLeafMaterial(
  textures: LeafTextures,
  water: WaterTint,
  sway: Sway,
): THREE.MeshSSSNodeMaterial {
  const material = new THREE.MeshSSSNodeMaterial({ roughness: 0.42, side: THREE.DoubleSide });
  material.alphaTest = LEAF_ALPHA_TEST;
  const painted = texture(textures.colour, uv());
  const crowding = mix(float(ROOT_LIGHT), float(1), smoothstep(0, ROOT_SHADE_SHARE, attribute(LEAF_BEND, 'vec4').w));
  const colour = painted.rgb.mul(attribute(LEAF_TINT, 'vec3')).mul(crowding);
  // The alpha also shapes the leaves' shadows.
  material.colorNode = vec4(colour, painted.a);
  material.normalNode = normalMap(texture(textures.normal, uv()));
  material.emissiveNode = tankBounce(colour, water);
  material.thicknessColorNode = colour.mul(TRANSLUCENCY);
  material.thicknessDistortionNode = float(0.3);
  material.thicknessAmbientNode = float(0.15);
  material.thicknessAttenuationNode = float(0.3);
  material.thicknessPowerNode = float(3);
  material.thicknessScaleNode = float(1.5);
  material.receivedShadowPositionNode = positionWorld.add(SHADOW_OFFSET);
  material.positionNode = sway.position();
  return material;
}
