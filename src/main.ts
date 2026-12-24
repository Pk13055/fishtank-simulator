import * as THREE from 'three/webgpu';
import { createAngelfishInspector } from './fish/angelfishInspector';
import { loadAngelfish } from './fish/angelfishModel';
import { SPECIES } from './fish/species';
import { createAssetLoader } from './renderer/assets';
import { createRenderer } from './renderer/createRenderer';
import { createPipeline, parseView, type Pipeline } from './renderer/pipeline';
import { getQuality, pickTier } from './renderer/quality';
import { createSwitcher } from './scene/switcher';
import { createTankScene, type TankScene } from './scene/tankScene';
import { vividness } from './scene/vividness';
import { CYCLE_START, parseSunPin } from './sim/dayCycle';
import { createLoop } from './sim/loop';
import { parseSettings, type Settings, type TankSize } from './sim/settings';
import { fitFrame } from './sim/tank';
import { createDebugPanel } from './ui/debugPanel';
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
/** How long the picture takes to fade out, and in, around a change of size. */
const FADE_MS = 250;
/** A new tank that takes longer than this to build behind the faded picture gets the loading message. */
const SLOW_BUILD_MS = 500;
/** How long a failed change of size is reported over the tank that stayed. */
const NOTICE_MS = 6000;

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
let settings = parseSettings(params);
let sunPin = parseSunPin(params.get('sun'));
/** `?inspect=angelfish` shows the model alone, in place of the tank. */
const inspect = params.get('inspect') === 'angelfish';
const quality = getQuality(pickTier(params.get('quality'), isWebGPU));
const view = parseView(params.get('view'));

const stats: NonNullable<Window['__stats']> = { backend: isWebGPU ? 'webgpu' : 'webgl2', drawCalls: 0, triangles: 0, mirrorRenders: 0 };
window.__stats = stats;

/** Whether the preparing is reported: always for the first tank, for a later one only once it is slow. */
let reporting = true;
let prepared = '';
/** Says how far the preparing of shaders has got, 0 to 1. */
function preparing(share: number): void {
  prepared = `Preparing the tank… ${Math.round(share * 100)}%`;
  if (reporting) message.show(prepared);
}

const nextFrame = () => new Promise((painted) => requestAnimationFrame(painted));

/** A tank ready to be shown, and the way to draw it. */
type Shown = {
  size: TankSize;
  tank: Pick<TankScene, 'scene' | 'camera' | 'step' | 'update'>;
  picture: Pick<Pipeline, 'render' | 'compile'>;
  /** Gives the tank the settings and the sun's pin as they are now. */
  apply(): void;
  dispose(): void;
};

function createInspected(size: TankSize): Shown {
  const inspector = createAngelfishInspector(renderer, angelfish, params);
  return {
    size,
    tank: inspector,
    picture: {
      render: () => renderer.render(inspector.scene, inspector.camera),
      compile: async () => {
        await renderer.compileAsync(inspector.scene, inspector.camera);
      },
    },
    apply() {},
    dispose() {},
  };
}

function createShown(size: TankSize): Shown {
  const tank = createTankScene({ renderer, quality, settings: { ...settings, size }, sunPin, angelfish });
  const picture = createPipeline(renderer, tank, quality, view);
  tank.scene.onBeforeRender = (_renderer, _scene, camera) => {
    if (camera.layers.isEnabled(LAYER_MIRRORED)) stats.mirrorRenders++;
  };
  return {
    size,
    tank,
    picture,
    apply() {
      tank.applySettings(settings);
      tank.setSunPin(sunPin);
    },
    dispose() {
      picture.dispose();
      tank.dispose();
    },
  };
}

/** A tank of `size`, run up to the frozen time if there is one, with its shaders compiled. */
async function buildTank(size: TankSize): Promise<Shown> {
  preparing(0);
  const built = inspect ? createInspected(size) : createShown(size);
  try {
    if (frozen) {
      const steps = Math.round(Math.min(frozenAt, MAX_FROZEN_SECONDS) / STEP_SECONDS);
      for (let i = 0; i < steps; i++) built.tank.step(STEP_SECONDS, pointerAt((i + 1) * STEP_SECONDS));
      frozenTime = steps * STEP_SECONDS;
    }
    await built.picture.compile((share) => preparing(share * COMPILING_SHARE));
    preparing(COMPILING_SHARE);
    // The first frame compiles the rest without yielding, so the message has to be on screen before it.
    if (reporting) {
      await nextFrame();
      await nextFrame();
    }
  } catch (error) {
    built.dispose();
    throw error;
  }
  return built;
}

const loop = createLoop((dt) => switcher.current()!.tank.step(dt, pointerAt(loop.time)));
const timer = new THREE.Timer();
timer.connect(document);

/** Set while the picture is faded out, when the tank in it is not drawn or stepped. */
let paused = false;
let settled = 0;
/** Frames drawn so far, counted only up to the second, which still compiles shaders (the seed quad's inputs). */
let drawnFrames = 0;
function drawFrame(timestamp: number): void {
  timer.update(timestamp);
  const shown = switcher.current();
  if (!shown || paused) return;
  if (frozen) {
    if (settled === 0 && renderer.info.frame % NOISE_FRAMES !== 0) return;
    shown.tank.update(0, frozenTime);
  } else {
    // The first frame's timestamp can be earlier than the timer's start.
    const alpha = loop.advance(Math.max(0, timer.getDelta()));
    shown.tank.update(alpha, loop.time + alpha * STEP_SECONDS);
  }
  stats.mirrorRenders = 0;
  shown.picture.render();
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

/** Draws a frozen picture anew, after something in it has changed. */
function redraw(): void {
  if (!frozen) return;
  settled = 0;
  void renderer.setAnimationLoop(drawFrame);
}
// A resized canvas is blank.
window.addEventListener('resize', redraw);

canvas.style.transition = `opacity ${FADE_MS}ms`;
const faded = () => new Promise((done) => setTimeout(done, FADE_MS));
/** Pending: the report of a slow build, and the end of the notice that a change of size failed. */
let slowReport: number | undefined;
let noticeEnd: number | undefined;

/** Fades the picture out to the page's colour, or in again with the tank that is shown by then. */
async function fade(to: 0 | 1): Promise<void> {
  if (to === 0) {
    // Before the first tank there is no picture to take out.
    if (!switcher.current()) return;
    clearTimeout(noticeEnd);
    message.hide();
    reporting = false;
    canvas!.style.opacity = '0';
    await faded();
    paused = true;
    slowReport = window.setTimeout(() => {
      reporting = true;
      message.show(prepared);
    }, SLOW_BUILD_MS);
    return;
  }
  clearTimeout(slowReport);
  const shown = switcher.current();
  if (!shown) return;
  // The settings may have changed while it was built.
  shown.apply();
  paused = false;
  redraw();
  // Its first frames are drawn while it is still out.
  await nextFrame();
  await nextFrame();
  if (canvas!.style.opacity !== '0') return;
  message.hide();
  canvas!.style.opacity = '';
  await faded();
}

const switcher = createSwitcher(buildTank, fade);

/** Says over the tank that stayed that its size could not be changed. */
function switchFailed(error: unknown): void {
  console.error(error);
  settings = { ...settings, size: switcher.current()!.size };
  message.show("Couldn't change the tank size.");
  clearTimeout(noticeEnd);
  noticeEnd = window.setTimeout(() => message.hide(), NOTICE_MS);
}

/** Clarity and lamp strength show at once; a new size needs a new tank. */
function changeSettings(next: Settings): void {
  const resized = next.size !== settings.size;
  settings = next;
  switcher.current()!.apply();
  redraw();
  if (resized) switcher.request(next.size).catch(switchFailed);
}

void renderer.setAnimationLoop(drawFrame);
await switcher.request(settings.size).catch((error: unknown) => fail(error));

if (params.has('debug') && !inspect) {
  createDebugPanel(settings, changeSettings, {
    size: () => settings.size,
    sunSeconds: () => sunPin ?? CYCLE_START + (frozen ? frozenTime : loop.time),
    sunPin,
    setSunPin(seconds) {
      sunPin = seconds;
      switcher.current()!.apply();
      redraw();
    },
    vividness: vividness.value,
    setVividness(value) {
      vividness.value = value;
      redraw();
    },
  });
}
