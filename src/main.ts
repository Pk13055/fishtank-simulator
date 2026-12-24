import * as THREE from 'three/webgpu';
import { createRenderer } from './renderer/createRenderer';

declare global {
  interface Window {
    /** Set once a frame has been rendered; `scripts/shot.mjs` waits for it. */
    __ready?: boolean;
    /** Figures for the last frame, printed by `scripts/shot.mjs`. */
    __stats?: { backend: 'webgpu' | 'webgl2'; drawCalls: number; triangles: number };
  }
}

const canvas = document.querySelector('canvas');
if (!canvas) throw new Error('index.html has no canvas');

const params = new URLSearchParams(location.search);
const { renderer, isWebGPU } = await createRenderer(canvas, { forceWebGL: params.get('renderer') === 'webgl2' });
renderer.setSize(window.innerWidth, window.innerHeight, false);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b1a24);

const camera = new THREE.PerspectiveCamera(37, window.innerWidth / window.innerHeight, 0.05, 10);
camera.position.set(0, 0, 1);

const sphere = new THREE.Mesh(
  new THREE.SphereGeometry(0.15, 64, 32),
  new THREE.MeshStandardNodeMaterial({ color: 0x3f8fb5, roughness: 0.35 }),
);
scene.add(sphere);

const keyLight = new THREE.SpotLight(0xffffff, 8, 0, Math.PI / 6, 0.5);
keyLight.position.set(0.4, 0.8, 0.5);
scene.add(keyLight);

await renderer.compileAsync(scene, camera);

const stats: NonNullable<Window['__stats']> = { backend: isWebGPU ? 'webgpu' : 'webgl2', drawCalls: 0, triangles: 0 };
window.__stats = stats;

renderer.setAnimationLoop(() => {
  renderer.render(scene, camera);
  stats.drawCalls = renderer.info.render.drawCalls;
  stats.triangles = renderer.info.render.triangles;
  window.__ready = true;
});
