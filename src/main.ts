import * as THREE from 'three/webgpu';
import { createAngelfishInspector } from './fish/angelfishInspector';
import { loadAngelfish } from './fish/angelfishModel';
import { SPECIES } from './fish/species';
import { createAssetLoader } from './renderer/assets';
import { createRenderer } from './renderer/createRenderer';
import { createPipeline, parseView, type Pipeline } from './renderer/pipeline';
import { getQuality, pickTier } from './renderer/quality';
import { createTankScene, type TankScene } from './scene/tankScene';
import { parseSunPin } from './sim/dayCycle';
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
/**
 * Frames a frozen picture is drawn for before it is ready, for the temporal effects to converge: two rounds of
 * the resolve's 32 jitter places.
 */
const SETTLE_FRAMES = 64;
/** The ambient occlusion's noise repeats after this many frames; a frozen picture starts at its beginning. */
const NOISE_FRAMES = 12;
/** Share of the preparing that is compiling the scene's shaders; the first frames are the rest. */
const COMPILING_SHARE = 0.9;
/** Highest `?t=` honoured; every step up to it runs before the first frame, so a huge value would hang the page. */
const MAX_FROZEN_SECONDS = 600;

const canvas = document.querySelector('canvas');
if (!canvas) throw new Error('index.html has no canvas');

const params = new URLSearchParams(location.search);
const { renderer, isWebGPU } = await createRenderer(canvas, { forceWebGL: params.get('renderer') === 'webgl2' });

const message = createMessage();
/** Says that the tank could not be loaded, naming the file if one failed, and passes the error on. */
function fail(error: unknown, file?: string): never {
  message.show(`Couldn't load the tank. Reload to try again.${file ? `\n${file}` : ''}`);
  throw error;
}
message.show('Loading the tank…');
const assets = createAssetLoader(renderer, { breakAsset: import.meta.env.DEV ? params.get('breakAsset') : null });
const angelfish = await loadAngelfish(assets, (fraction) =>
  message.show(`Loading the tank… ${Math.round(fraction * 100)}%`),
).catch((error: unknown) => fail(error, `assets/${SPECIES.angelfish.asset}.glb`));
assets.dispose();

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
/** The pointer for the step `time` seconds into the simulation. */
const pointerAt = (time: number) => (demo ? demoPointer(time) : mouse);

let frozenTime = 0;

/** Says how far the preparing of shaders has got, 0 to 1. */
function preparing(share: number): void {
  message.show(`Preparing the tank… ${Math.round(share * 100)}%`);
}

/** The scene to show and the way to draw it, run up to the frozen time if there is one, with its shaders compiled. */
async function prepareScene() {
  preparing(0);
  const quality = getQuality(pickTier(params.get('quality'), isWebGPU));
  let tank: Pick<TankScene, 'scene' | 'camera' | 'step' | 'update'>;
  let picture: Pick<Pipeline, 'render' | 'compile'>;
  if (params.get('inspect') === 'angelfish') {
    const inspector = createAngelfishInspector(renderer, angelfish, params);
    tank = inspector;
    picture = {
      render: () => renderer.render(inspector.scene, inspector.camera),
      compile: async () => {
        await renderer.compileAsync(inspector.scene, inspector.camera);
      },
    };
  } else {
    const scene = createTankScene({
      renderer,
      quality,
      settings: parseSettings(params),
      sunPin: parseSunPin(params.get('sun')),
      angelfish,
    });
    tank = scene;
    picture = createPipeline(renderer, scene, quality, parseView(params.get('view')));
  }
  if (frozen) {
    const steps = Math.round(Math.min(frozenAt, MAX_FROZEN_SECONDS) / STEP_SECONDS);
    for (let i = 0; i < steps; i++) tank.step(STEP_SECONDS, pointerAt((i + 1) * STEP_SECONDS));
    frozenTime = steps * STEP_SECONDS;
  }
  await picture.compile((share) => preparing(share * COMPILING_SHARE));
  preparing(COMPILING_SHARE);
  // The first frame compiles the rest without yielding, so the message has to be on screen before it.
  await new Promise((painted) => requestAnimationFrame(() => requestAnimationFrame(painted)));
  return { tank, picture };
}
const { tank, picture } = await prepareScene().catch((error: unknown) => fail(error));

const stats: NonNullable<Window['__stats']> = { backend: isWebGPU ? 'webgpu' : 'webgl2', drawCalls: 0, triangles: 0, mirrorRenders: 0 };
window.__stats = stats;
tank.scene.onBeforeRender = (_renderer, _scene, camera) => {
  if (camera.layers.isEnabled(LAYER_MIRRORED)) stats.mirrorRenders++;
};

const loop = createLoop((dt) => tank.step(dt, pointerAt(loop.time)));
const timer = new THREE.Timer();
timer.connect(document);

let settled = 0;
/** Frames drawn so far, counted only up to the second, which still compiles shaders (the seed quad's inputs). */
let drawnFrames = 0;
function drawFrame(timestamp: number): void {
  if (frozen) {
    if (settled === 0 && renderer.info.frame % NOISE_FRAMES !== 0) return;
    tank.update(0, frozenTime);
  } else {
    timer.update(timestamp);
    // The first frame's timestamp can be earlier than the timer's start.
    const alpha = loop.advance(Math.max(0, timer.getDelta()));
    tank.update(alpha, loop.time + alpha * STEP_SECONDS);
  }
  stats.mirrorRenders = 0;
  picture.render();
  stats.drawCalls = renderer.info.render.drawCalls;
  stats.triangles = renderer.info.render.triangles;
  if (frozen) {
    if (++settled < SETTLE_FRAMES) return;
    // The converged picture stays on the canvas.
    void renderer.setAnimationLoop(null);
  } else if (drawnFrames < 2 && ++drawnFrames < 2) {
    return;
  }
  if (!window.__ready) message.hide();
  window.__ready = true;
}
// A resized canvas is blank, so a frozen picture is drawn anew.
window.addEventListener('resize', () => {
  if (!frozen) return;
  settled = 0;
  void renderer.setAnimationLoop(drawFrame);
});
void renderer.setAnimationLoop(drawFrame);
