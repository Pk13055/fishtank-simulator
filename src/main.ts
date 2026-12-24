import * as THREE from 'three/webgpu';
import { createAngelfishInspector } from './fish/angelfishInspector';
import { loadAngelfish } from './fish/angelfishModel';
import { createAssetLoader } from './renderer/assets';
import { createRenderer } from './renderer/createRenderer';
import { getQuality, pickTier } from './renderer/quality';
import { createTankScene } from './scene/tankScene';
import { createLoop } from './sim/loop';
import { parseSettings } from './sim/settings';
import { fitFrame } from './sim/tank';
import { createMessage } from './ui/message';
import { demoPointer, trackPointer } from './ui/pointer';
import { LAYER_MIRRORED } from './water/mirrors';

declare global {
  interface Window {
    /** Set once a frame has been rendered; `scripts/shot.mjs` waits for it. */
    __ready?: boolean;
    /** Figures for the last frame, printed by `scripts/shot.mjs`. */
    __stats?: { backend: 'webgpu' | 'webgl2'; drawCalls: number; triangles: number; mirrorRenders: number };
  }
}

const STEP_SECONDS = 1 / 60;
/** Highest `?t=` honoured; every step up to it runs before the first frame, so a huge value would hang the page. */
const MAX_FROZEN_SECONDS = 600;

const canvas = document.querySelector('canvas');
if (!canvas) throw new Error('index.html has no canvas');

const params = new URLSearchParams(location.search);
const { renderer, isWebGPU } = await createRenderer(canvas, { forceWebGL: params.get('renderer') === 'webgl2' });

const message = createMessage();
message.show('Loading the tank…');
const assets = createAssetLoader(renderer, { breakAsset: import.meta.env.DEV ? params.get('breakAsset') : null });
const angelfish = await loadAngelfish(assets, (fraction) =>
  message.show(`Loading the tank… ${Math.round(fraction * 100)}%`),
).catch((error: Error) => {
  // The loader's message ends with the file name.
  message.show(`Couldn't load the tank. Reload to try again.\n${error.message.split(' ').at(-1)}`);
  throw error;
});
assets.dispose();

const inspecting = params.get('inspect') === 'angelfish';
const tank = inspecting
  ? createAngelfishInspector(renderer, angelfish, params)
  : createTankScene({
      renderer,
      quality: getQuality(pickTier(params.get('quality'), isWebGPU)),
      settings: parseSettings(params),
    });

/** Keeps the canvas the largest 16:9 frame in the window; the page behind it gives the dark bars. */
function resize(): void {
  const { width, height } = fitFrame(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(width, height);
}
resize();
window.addEventListener('resize', resize);

/** `?t=<seconds>` freezes the picture at that simulation time, for reproducible screenshots. */
const frozenParam = params.get('t');
const frozenAt = frozenParam ? Number(frozenParam) : NaN;
const frozen = Number.isFinite(frozenAt) && frozenAt >= 0;
/** `?stir=demo` plays a fixed sweep and a click instead of following the mouse. */
const demo = params.get('stir') === 'demo';
// A frozen picture ignores the mouse, so that it stays exact.
const mouse = demo || frozen ? null : trackPointer(canvas);
/** One fixed step, `time` seconds into the simulation. */
const step = (dt: number, time: number) => tank.step(dt, demo ? demoPointer(time) : mouse);

let frozenTime = 0;
if (frozen) {
  const steps = Math.round(Math.min(frozenAt, MAX_FROZEN_SECONDS) / STEP_SECONDS);
  for (let i = 0; i < steps; i++) step(STEP_SECONDS, (i + 1) * STEP_SECONDS);
  frozenTime = steps * STEP_SECONDS;
}

await renderer.compileAsync(tank.scene, tank.camera);
// The fish is not in the tank yet; compile it now so adding it never stalls a frame.
if (!inspecting) await renderer.compileAsync(angelfish, tank.camera, tank.scene);

const stats: NonNullable<Window['__stats']> = { backend: isWebGPU ? 'webgpu' : 'webgl2', drawCalls: 0, triangles: 0, mirrorRenders: 0 };
window.__stats = stats;
tank.scene.onBeforeRender = (_renderer, _scene, camera) => {
  if (camera.layers.isEnabled(LAYER_MIRRORED)) stats.mirrorRenders++;
};

const loop = createLoop((dt) => step(dt, loop.time));
const timer = new THREE.Timer();
timer.connect(document);

renderer.setAnimationLoop((timestamp: number) => {
  if (frozen) {
    tank.update(0, frozenTime);
  } else {
    timer.update(timestamp);
    // The first frame's timestamp can be earlier than the timer's start.
    const alpha = loop.advance(Math.max(0, timer.getDelta()));
    tank.update(alpha, loop.time + alpha * STEP_SECONDS);
  }
  stats.mirrorRenders = 0;
  renderer.render(tank.scene, tank.camera);
  stats.drawCalls = renderer.info.render.drawCalls;
  stats.triangles = renderer.info.render.triangles;
  if (!window.__ready) message.hide();
  window.__ready = true;
});
