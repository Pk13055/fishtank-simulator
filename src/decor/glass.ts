import { cameraProjectionMatrix, mix, modelViewMatrix, positionLocal, positionWorld, saturation, smoothstep, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { vividness } from '../scene/vividness';
import { cameraFrame, type TankDims } from '../sim/tank';
import { LAYER_DIRECT, LAYER_MIRRORED } from '../water/mirrors';
import { CLEAR_VIEW_CLARITY, type WaterTint } from '../water/waterTint';

/** The plain backing's colour at the floor and at the water line, as factors on the colour of the water. */
const BACKING_BOTTOM = vec3(0, 0.14, 0.46);
const BACKING_TOP = vec3(0, 0.9, 2.3);
/** The side panes are a little darker than the back, so the corners read. */
const SIDE_SHADE = 0.75;
/** Width of the silicone bead in a back corner, as seen on one pane. */
const SEAM_WIDTH = 0.004;
/** What the backing at the water line looks like from the camera's side of the tank, as a factor on the water colour. */
const FAR_WATERLINE = vec3(0.46, 0.89, 2.09);

/** A factor on the water colour that fades to 1 (the water colour itself) as the water gets murkier. */
function backingColour(water: WaterTint, factor: THREE.Node<'vec3'>): THREE.Node<'vec3'> {
  const colour = water.colourNode.mul(mix(vec3(1), factor, smoothstep(0, CLEAR_VIEW_CLARITY, water.clarityNode)));
  // The factors deepen the blue again, so the vividness is applied to the result too.
  return saturation(colour, vividness);
}

/**
 * The colour for where nothing else is drawn. Only a mirror sees such places, beyond the water line, when a
 * ripple shifts its image there, so it is a dome for the mirror cameras alone and not the scene's background.
 */
function createDome(water: WaterTint): THREE.Mesh {
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthTest: false, depthWrite: false, fog: false });
  material.colorNode = backingColour(water, FAR_WATERLINE);
  // At the far plane, around whichever camera draws it, as three.js places its own backgrounds.
  const clip = cameraProjectionMatrix.mul(vec4(modelViewMatrix.mul(vec4(positionLocal, 0)).xyz, 1));
  material.vertexNode = vec4(clip.xy, clip.w, clip.w);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), material);
  dome.layers.set(LAYER_MIRRORED);
  dome.frustumCulled = false;
  dome.renderOrder = -1;
  return dome;
}

/** The plain blue of the tank's far side: deep at the floor, lighter toward the water line. */
export function backingNode(d: TankDims, water: WaterTint): THREE.Node<'vec3'> {
  const height = smoothstep(0, d.height * 1.05, positionWorld.y);
  return backingColour(water, mix(BACKING_BOTTOM, BACKING_TOP, height));
}

/**
 * The back pane, the dark seams in the back corners, and the plain side panes. The front pane is not drawn.
 * The back pane is drawn with what is seen through it: `back.direct` for the main camera, `back.mirrored`, a
 * twin of the pane, for the mirror cameras.
 * With `mirroredSides` the plain side panes, and a plain water surface, are only what a reflection shows:
 * the main camera sees the mirrors of `water/mirrors.ts` in their place.
 */
export function createGlass(
  d: TankDims,
  water: WaterTint,
  back: { direct: THREE.Material; mirrored: THREE.Material },
  mirroredSides: boolean,
): THREE.Group {
  const backing = backingNode(d, water);
  const sideMaterial = new THREE.MeshBasicNodeMaterial();
  sideMaterial.colorNode = backing.mul(SIDE_SHADE);
  const seamMaterial = new THREE.MeshBasicNodeMaterial({ color: 0x050807 });

  const halfWidth = d.width / 2;
  const halfDepth = d.depth / 2;
  const group = new THREE.Group();
  group.name = 'glass';
  group.add(createDome(water));

  const backGeometry = new THREE.PlaneGeometry(d.width, d.height);
  for (const [material, layer] of [
    [back.direct, LAYER_DIRECT],
    [back.mirrored, LAYER_MIRRORED],
  ] as const) {
    const pane = new THREE.Mesh(backGeometry, material);
    pane.position.set(0, d.height / 2, -halfDepth);
    pane.layers.set(layer);
    group.add(pane);
  }

  const sideGeometry = new THREE.PlaneGeometry(d.depth, d.height);
  // A side mirror shows its corner's bead a second time, beside the bead itself. The plain panes that the
  // surface mirror sees do not mirror, so they carry that reflection painted on, as wide as the camera sees it:
  // without it the seam would step sideways at the water line.
  const beadImageWidth = SEAM_WIDTH * (1 + (cameraFrame(d).z + halfDepth) / halfWidth);
  const beadImageGeometry = new THREE.PlaneGeometry(beadImageWidth, d.height);
  // One bead covers both panes of a corner: half of its square section is inside each.
  const seamGeometry = new THREE.BoxGeometry(SEAM_WIDTH * 2, d.height, SEAM_WIDTH * 2);
  for (const side of [-1, 1]) {
    const pane = new THREE.Mesh(sideGeometry, sideMaterial);
    pane.position.set(side * halfWidth, d.height / 2, 0);
    pane.rotation.y = (-side * Math.PI) / 2;
    if (mirroredSides) pane.layers.set(LAYER_MIRRORED);
    const seam = new THREE.Mesh(seamGeometry, seamMaterial);
    seam.position.set(side * halfWidth, d.height / 2, -halfDepth);
    group.add(pane, seam);
    if (mirroredSides) {
      const beadImage = new THREE.Mesh(beadImageGeometry, seamMaterial);
      // Just inside the pane, facing as it does.
      beadImage.position.set(side * (halfWidth - 0.0002), d.height / 2, beadImageWidth / 2 - halfDepth);
      beadImage.rotation.y = pane.rotation.y;
      beadImage.layers.set(LAYER_MIRRORED);
      group.add(beadImage);
    }
  }

  if (mirroredSides) {
    const surfaceMaterial = new THREE.MeshBasicNodeMaterial();
    surfaceMaterial.colorNode = backing;
    // Faces down, so only the side mirrors see it: the surface's own mirror looks at its back.
    const surface = new THREE.Mesh(new THREE.PlaneGeometry(d.width, d.depth), surfaceMaterial);
    surface.position.set(0, d.height, 0);
    surface.rotation.x = Math.PI / 2;
    surface.layers.set(LAYER_MIRRORED);
    group.add(surface);
  }

  return group;
}
