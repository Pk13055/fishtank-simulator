import { mix, positionWorld, saturation, smoothstep, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { vividness } from '../scene/vividness';
import { cameraFrame, type TankDims } from '../sim/tank';
import { LAYER_DIRECT, LAYER_MIRRORED } from '../water/mirrors';
import { CLEAR_VIEW_CLARITY, type WaterTint } from '../water/waterTint';

/** The plain backing's colour at the floor and at the framed height, as factors on the colour of the water. */
const BACKING_BOTTOM = vec3(0, 0.14, 0.46);
const BACKING_TOP = vec3(0, 0.9, 2.3);
/** Toward the surface, above the picture: the water brightens toward it, as if the light were just above. */
const BACKING_SURFACE = vec3(0, 1.35, 3.1);
/** And higher still, where only the narrower shapes of window look. */
const BACKING_ABOVE = vec3(0, 1.6, 3.5);
/** Shares of the framed height between which the water brightens to `BACKING_SURFACE`, and beyond which further. */
const BRIGHTENS_FROM = 0.9;
const BRIGHTENS_TO = 1.3;
const ABOVE_FROM = 1.28;
/** The side panes are a little darker than the back, so the corners read. */
const SIDE_SHADE = 0.75;
/** Width of the silicone bead in a back corner, as seen on one pane. */
const SEAM_WIDTH = 0.004;
/** A factor on the water colour that fades to 1 (the water colour itself) as the water gets murkier. */
function backingColour(water: WaterTint, factor: THREE.Node<'vec3'>): THREE.Node<'vec3'> {
  const colour = water.colourNode.mul(mix(vec3(1), factor, smoothstep(0, CLEAR_VIEW_CLARITY, water.clarityNode)));
  // The factors deepen the blue again, so the vividness is applied to the result too.
  return saturation(colour, vividness);
}

/** The plain blue of the tank's far side: deep at the floor, lighter all the way up to the surface. */
export function backingNode(d: TankDims, water: WaterTint): THREE.Node<'vec3'> {
  const height = smoothstep(0, d.framedHeight * 1.05, positionWorld.y);
  const upper = smoothstep(d.framedHeight * BRIGHTENS_FROM, d.framedHeight * BRIGHTENS_TO, positionWorld.y);
  const above = smoothstep(d.framedHeight * ABOVE_FROM, d.waterHeight, positionWorld.y);
  const lit = mix(mix(BACKING_BOTTOM, BACKING_TOP, height), BACKING_SURFACE, upper);
  return backingColour(water, mix(lit, BACKING_ABOVE, above));
}

/**
 * The back pane, the dark seams in the back corners, and the plain side panes. The front pane is not drawn.
 * The back pane is drawn with what is seen through it: `back.direct` for the main camera, `back.mirrored`, a
 * twin of the pane, for the mirror cameras.
 * With `mirroredSides` there are no plain side panes: the main camera sees the mirrors of `water/mirrors.ts` in
 * their place, and no mirror reaches as far as the pane across from it.
 */
export function createGlass(
  d: TankDims,
  water: WaterTint,
  back: { direct: THREE.Material; mirrored: THREE.Material },
  mirroredSides: boolean,
): THREE.Group {
  const seamMaterial = new THREE.MeshBasicNodeMaterial({ color: 0x050807 });

  const halfWidth = d.width / 2;
  const halfDepth = d.depth / 2;
  const group = new THREE.Group();
  group.name = 'glass';

  const backGeometry = new THREE.PlaneGeometry(d.width, d.waterHeight);
  for (const [material, layer] of [
    [back.direct, LAYER_DIRECT],
    [back.mirrored, LAYER_MIRRORED],
  ] as const) {
    const pane = new THREE.Mesh(backGeometry, material);
    pane.position.set(0, d.waterHeight / 2, -halfDepth);
    pane.layers.set(layer);
    group.add(pane);
  }

  // One bead covers both panes of a corner: half of its square section is inside each.
  const seamGeometry = new THREE.BoxGeometry(SEAM_WIDTH * 2, d.waterHeight, SEAM_WIDTH * 2);
  for (const side of [-1, 1]) {
    const seam = new THREE.Mesh(seamGeometry, seamMaterial);
    seam.position.set(side * halfWidth, d.waterHeight / 2, -halfDepth);
    group.add(seam);
  }

  if (mirroredSides) {
    // A side mirror shows its corner's bead a second time, beside the bead itself. At less than full resolution
    // that copy steps against the sharp bead, so a strip as wide as the camera sees it is drawn over it.
    const beadImageWidth = SEAM_WIDTH * (1 + (cameraFrame(d).z + halfDepth) / halfWidth);
    const beadImageGeometry = new THREE.PlaneGeometry(beadImageWidth, d.waterHeight);
    for (const side of [-1, 1]) {
      const beadImage = new THREE.Mesh(beadImageGeometry, seamMaterial);
      // Just inside the pane, facing as it does.
      beadImage.position.set(side * (halfWidth - 0.0002), d.waterHeight / 2, beadImageWidth / 2 - halfDepth);
      beadImage.rotation.y = (-side * Math.PI) / 2;
      beadImage.layers.set(LAYER_DIRECT);
      group.add(beadImage);
    }
  }

  if (!mirroredSides) {
    const sideMaterial = new THREE.MeshBasicNodeMaterial();
    sideMaterial.colorNode = backingNode(d, water).mul(SIDE_SHADE);
    const sideGeometry = new THREE.PlaneGeometry(d.depth, d.waterHeight);
    for (const side of [-1, 1]) {
      const pane = new THREE.Mesh(sideGeometry, sideMaterial);
      pane.position.set(side * halfWidth, d.waterHeight / 2, 0);
      pane.rotation.y = (-side * Math.PI) / 2;
      group.add(pane);
    }
  }

  return group;
}
