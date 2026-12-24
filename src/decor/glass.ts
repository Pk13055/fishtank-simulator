import { mix, positionWorld, smoothstep, uniform, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { TankDims } from '../sim/tank';

/** Linear colours of the plain blue backing, at the floor and above the water line. */
const BACKING_BOTTOM = vec3(0, 0.03, 0.11);
const BACKING_TOP = vec3(0, 0.18, 0.55);
/** The side panes are a little darker than the back, so the corners read. */
const SIDE_SHADE = 0.75;
/** Until the water surface exists, the panes run this far up, as multiples of the water height, out of the frame. */
const PANE_HEIGHT = 1.4;
/** Width of the silicone bead in a back corner, as seen on one pane. */
const SEAM_WIDTH = 0.004;

/**
 * The back and side panes and the dark seams in the back corners. The front pane is not drawn.
 * `lampLight` sets how brightly the lamp lights the backing (1 at full strength).
 */
export function createGlass(d: TankDims): { group: THREE.Group; lampLight: { value: number } } {
  const lampLight = uniform(1).setName('backingLampLight');
  const backing = mix(BACKING_BOTTOM, BACKING_TOP, smoothstep(0, d.height * 1.05, positionWorld.y)).mul(lampLight);

  const backMaterial = new THREE.MeshBasicNodeMaterial();
  backMaterial.colorNode = backing;
  const sideMaterial = new THREE.MeshBasicNodeMaterial();
  sideMaterial.colorNode = backing.mul(SIDE_SHADE);
  const seamMaterial = new THREE.MeshBasicNodeMaterial({ color: 0x050807 });

  const paneHeight = d.height * PANE_HEIGHT;
  const halfWidth = d.width / 2;
  const halfDepth = d.depth / 2;
  const group = new THREE.Group();

  const back = new THREE.Mesh(new THREE.PlaneGeometry(d.width, paneHeight), backMaterial);
  back.position.set(0, paneHeight / 2, -halfDepth);
  group.add(back);

  const sideGeometry = new THREE.PlaneGeometry(d.depth, paneHeight);
  // One bead covers both panes of a corner: half of its square section is inside each.
  const seamGeometry = new THREE.BoxGeometry(SEAM_WIDTH * 2, paneHeight, SEAM_WIDTH * 2);
  for (const side of [-1, 1]) {
    const pane = new THREE.Mesh(sideGeometry, sideMaterial);
    pane.position.set(side * halfWidth, paneHeight / 2, 0);
    pane.rotation.y = (-side * Math.PI) / 2;
    const seam = new THREE.Mesh(seamGeometry, seamMaterial);
    seam.position.set(side * halfWidth, paneHeight / 2, -halfDepth);
    group.add(pane, seam);
  }

  return { group, lampLight };
}
