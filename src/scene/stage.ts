// The tank on the page: builds it at the size asked for, draws it, and fades from one size to the next.
import * as THREE from 'three/webgpu';
import { createFishInspector } from '../fish/fishInspector';
import { SPECIES, type SpeciesName } from '../fish/species';
import { createPipeline, type Pipeline, type View } from '../renderer/pipeline';
import { SCALE_STEPS, type Quality } from '../renderer/quality';
import { createRefreshReader } from '../renderer/refreshRate';
import { createScaleController, type ScaleMode } from '../renderer/dynamicScale';
import { CYCLE_START } from '../sim/dayCycle';
import { createLoop } from '../sim/loop';
import type { Settings, TankSize } from '../sim/settings';
import type { createMessage } from '../ui/message';
import type { Pointer } from '../ui/pointer';
import { LAYER_MIRRORED } from '../water/mirrors';
import { createSwitcher } from './switcher';
import { createTankScene, type Models, type TankScene } from './tankScene';

declare global {
  interface Window {
    /** Set once a frame has been rendered; `scripts/shot.mjs` waits for it. */
    __ready?: boolean;
    /** Figures for the last frame, printed by `scripts/shot.mjs`. */
    __stats?: { backend: 'webgpu' | 'webgl2'; drawCalls: number; triangles: number; mirrorRenders: number; scale: number; refresh: number };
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
/** The screen's refresh rate until it is read. */
const ASSUMED_REFRESH_HZ = 60;
/** Highest `?t=` honoured; every step up to it runs before the first frame, so a huge value would hang the page. */
const MAX_FROZEN_SECONDS = 600;
/** How long the picture takes to fade out, and in, around a change of size. */
const FADE_MS = 250;
/** A new tank that takes longer than this to build behind the faded picture gets the loading message. */
const SLOW_BUILD_MS = 500;
/** How long a failed change of size is reported over the tank that stayed. */
const NOTICE_MS = 6000;

/** A tank ready to be shown, and the way to draw it. */
type Shown = {
  tank: Pick<TankScene, 'scene' | 'camera' | 'step' | 'update'>;
  picture: Pick<Pipeline, 'render' | 'compile' | 'setScale'>;
  /** Gives the tank the settings and the sun's pin as they are now. */
  apply(): void;
  dispose(): void;
};

export type Stage = {
  /** Starts drawing and shows the first tank; rejects if it cannot be built. */
  start(): Promise<void>;
  /** Draws a frozen picture anew, after something in it has changed. */
  redraw(): void;
  /** Clarity and lamp strength show at once; a new size needs a new tank. */
  changeSettings(next: Settings): void;
  /** The tank size last asked for, which goes back to that of the tank shown when a change of size fails. */
  size(): TankSize;
  /** The share of the frame that the scene is rendered at. */
  scale(): number;
  /** What comes first, resolution or the screen's rate, and that rate as measured, Hz. */
  mode(): ScaleMode;
  setMode(mode: ScaleMode): void;
  refresh(): number;
  /** Where the day is as drawn, in seconds after sunrise; any number of whole days may be added. */
  sunSeconds(): number;
  /** As `?sun=`: the seconds after sunrise to hold the sun at, or null to let the day run. */
  setSunPin(seconds: number | null): void;
};

/** The renderer must be initialised and sized. Nothing is drawn before `start`. */
export function createStage(ctx: {
  canvas: HTMLCanvasElement;
  renderer: THREE.WebGPURenderer;
  isWebGPU: boolean;
  message: ReturnType<typeof createMessage>;
  models: Models;
  quality: Quality;
  view: View | null;
  settings: Settings;
  sunPin: number | null;
  /** Whether the snail loses its grip at once (`?snail=fall`). */
  snailFalls: boolean;
  /** The page's parameters, to show the model alone in place of the tank (`?inspect=`), or null for the tank. */
  inspect: URLSearchParams | null;
  /** The time in seconds to freeze the picture at (`?t=`), or null to let it run. */
  frozenAt: number | null;
  /** As `?scale=`: the scene's scale held there, or null to follow the frame rate. */
  scalePin: number | null;
  mode: ScaleMode;
  /** Called when the window has moved to another screen or its ratio changed, to size the canvas anew. */
  onScreenChange(): void;
  /** The pointer for the step `time` seconds into the simulation, or null for none. */
  pointerAt(time: number): Pointer | null;
}): Stage {
  const { canvas, renderer, message, models, quality, view, inspect, frozenAt, pointerAt } = ctx;
  const frozen = frozenAt !== null;
  let frozenTime = 0;
  let settings = ctx.settings;
  let sunPin = ctx.sunPin;

  const stats: NonNullable<Window['__stats']> = {
    backend: ctx.isWebGPU ? 'webgpu' : 'webgl2',
    drawCalls: 0,
    triangles: 0,
    mirrorRenders: 0,
    scale: 0,
    refresh: ASSUMED_REFRESH_HZ,
  };
  window.__stats = stats;

  /** Whether the preparing is reported: always for the first tank, for a later one only once it is slow. */
  let reporting = true;
  let prepared = '';
  /** Says how far the preparing of shaders has got, 0 to 1. */
  function preparing(share: number): void {
    prepared = `Preparing the tank… ${Math.round(share * 100)}%`;
    if (reporting) message.show(prepared, true);
  }

  const nextFrame = () => new Promise((painted) => requestAnimationFrame(painted));

  function createInspected(params: URLSearchParams): Shown {
    const name = params.get('inspect') as SpeciesName;
    const inspector = createFishInspector(renderer, models.fish[name], SPECIES[name], params);
    return {
      tank: inspector,
      picture: {
        render: () => renderer.render(inspector.scene, inspector.camera),
        setScale() {},
        compile: async () => {
          await renderer.compileAsync(inspector.scene, inspector.camera);
        },
      },
      apply() {},
      dispose() {},
    };
  }

  /** Gives the camera the shape of the canvas, which follows the window. */
  function fitCamera(camera: THREE.PerspectiveCamera): void {
    const aspect = canvas.width / canvas.height;
    if (camera.aspect === aspect) return;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
  }

  function createShown(size: TankSize): Shown {
    const tank = createTankScene({ renderer, quality, settings: { ...settings, size }, sunPin, snailFalls: ctx.snailFalls, models });
    let picture: Pipeline;
    try {
      picture = createPipeline(renderer, tank, quality, view);
    } catch (error) {
      tank.dispose();
      throw error;
    }
    tank.scene.onBeforeRender = (_renderer, _scene, camera) => {
      if (camera.layers.isEnabled(LAYER_MIRRORED)) stats.mirrorRenders++;
    };
    return {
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
    // Building the tank holds the page, so the message goes on screen first.
    if (reporting) await nextFrame();
    const built = inspect ? createInspected(inspect) : createShown(size);
    try {
      // Before the first step: the pointer's ray and the compiled mirrors go by it.
      fitCamera(built.tank.camera);
      if (frozen) {
        const steps = Math.round(Math.min(frozenAt, MAX_FROZEN_SECONDS) / STEP_SECONDS);
        for (let i = 0; i < steps; i++) built.tank.step(STEP_SECONDS, pointerAt((i + 1) * STEP_SECONDS), (i + 1) * STEP_SECONDS);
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

  const loop = createLoop((dt) => switcher.current()!.tank.step(dt, pointerAt(loop.time), loop.time));
  const timer = new THREE.Timer();
  timer.connect(document);
  // A frozen picture is the tier's full one, however long its frames take.
  const fixedScale = ctx.scalePin ?? (frozen ? quality.sceneScale.max : null);
  const scaling = createScaleController(quality.sceneScale, SCALE_STEPS, ctx.mode, ASSUMED_REFRESH_HZ);

  // The screen's refresh rate is read from frames left undrawn, the canvas holding the last picture: once the
  // first tank is ready, and after a move to another screen. Not while loading, whose frames are slow.
  const reader = createRefreshReader();
  /** Draws one frame in the middle of a reading, as a resized canvas is blank. */
  let drawOnce = false;
  let lastTimestamp: number | undefined;
  /** The screen the rate was read on: its ratio, size and place. */
  let screenRatio = window.devicePixelRatio, screenWidth = screen.width, screenHeight = screen.height;
  const place = screen as { availLeft?: number; availTop?: number };
  let screenLeft = place.availLeft, screenTop = place.availTop;
  function onAnotherScreen(): boolean {
    const { availLeft: left, availTop: top } = place;
    if (
      window.devicePixelRatio === screenRatio && screen.width === screenWidth && screen.height === screenHeight &&
      left === screenLeft && top === screenTop
    ) {
      return false;
    }
    screenRatio = window.devicePixelRatio;
    screenWidth = screen.width;
    screenHeight = screen.height;
    screenLeft = left;
    screenTop = top;
    return true;
  }

  /** Set while the picture is faded out, when the tank in it is not drawn or stepped. */
  let paused = false;
  let settled = 0;
  /** Called once the frozen picture being drawn has settled. */
  let onSettled: (() => void) | null = null;
  /** Frames drawn so far, counted only up to the second, which still compiles shaders (the seed quad's inputs). */
  let drawnFrames = 0;
  /** The canvas's size in the last frame drawn. */
  let drawnWidth = 0, drawnHeight = 0;
  function drawFrame(timestamp: number): void {
    timer.update(timestamp);
    const interval = lastTimestamp === undefined ? 0 : timestamp - lastTimestamp;
    lastTimestamp = timestamp;
    const shown = switcher.current();
    if (!frozen && onAnotherScreen()) {
      ctx.onScreenChange();
      drawOnce = true;
      // Before the first tank is ready there is no reading to make again.
      if (window.__ready) reader.start();
    }
    if (reader.reading) {
      const rate = reader.add(interval);
      if (!reader.reading) {
        scaling.setRefresh(rate ?? scaling.refresh);
        scaling.interrupt();
      } else if (!drawOnce) {
        // The picture and the fish wait, so that neither jumps.
        return;
      }
      drawOnce = false;
    }
    if (!shown || paused) return;
    if (frozen) {
      if (settled === 0 && renderer.info.frame % NOISE_FRAMES !== 0) return;
      stats.scale = fixedScale!;
      shown.tank.update(0, frozenTime);
    } else {
      // The first frame's timestamp can be earlier than the timer's start.
      const alpha = loop.advance(Math.max(0, timer.getDelta()));
      stats.scale = fixedScale ?? scaling.frame(interval);
      shown.tank.update(alpha, loop.time + alpha * STEP_SECONDS);
    }
    if (canvas.width !== drawnWidth || canvas.height !== drawnHeight) {
      drawnWidth = canvas.width;
      drawnHeight = canvas.height;
      scaling.restart();
    }
    stats.mirrorRenders = 0;
    stats.refresh = scaling.refresh;
    fitCamera(shown.tank.camera);
    shown.picture.setScale(stats.scale);
    shown.picture.render();
    stats.drawCalls = renderer.info.render.drawCalls;
    stats.triangles = renderer.info.render.triangles;
    if (frozen) {
      if (++settled < SETTLE_FRAMES) return;
      // The converged picture stays on the canvas.
      void renderer.setAnimationLoop(null);
      onSettled?.();
      onSettled = null;
    } else if (drawnFrames < 2) {
      // The first tank is ready: the loading message stays over its still picture while the rate is read.
      if (++drawnFrames === 2) reader.start();
      return;
    } else if (reader.reading && !window.__ready) {
      return;
    }
    if (!window.__ready) message.hide();
    window.__ready = true;
  }

  function redraw(): void {
    drawOnce = true;
    if (!frozen) return;
    settled = 0;
    void renderer.setAnimationLoop(drawFrame);
  }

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
      canvas.style.opacity = '0';
      await faded();
      paused = true;
      // What the frames of building cost says nothing of the tank's.
      scaling.interrupt();
      slowReport = window.setTimeout(() => {
        reporting = true;
        message.show(prepared, true);
      }, SLOW_BUILD_MS);
      return;
    }
    clearTimeout(slowReport);
    const shown = switcher.current();
    if (!shown) return;
    // The settings may have changed while it was built.
    shown.apply();
    paused = false;
    // Another tank is another load on the machine.
    scaling.restart();
    redraw();
    if (frozen && canvas.style.opacity === '0') {
      // Its drawing waits for the noise's cycle, and until then the canvas holds the picture faded out.
      await new Promise<void>((done) => (onSettled = done));
    } else {
      // Its first frames are drawn while it is still out.
      await nextFrame();
      await nextFrame();
    }
    if (canvas.style.opacity !== '0') return;
    message.hide();
    canvas.style.opacity = '';
    await faded();
  }

  const switcher = createSwitcher(buildTank, fade);

  /** Says over the tank that stayed that its size could not be changed. */
  function switchFailed(error: unknown): void {
    console.error(error);
    message.show("Couldn't change the tank size.");
    clearTimeout(noticeEnd);
    noticeEnd = window.setTimeout(() => message.hide(), NOTICE_MS);
  }

  /** The change of size under way, so that its failure is reported once however many requests join it. */
  let changing: Promise<void> | null = null;

  return {
    async start() {
      void renderer.setAnimationLoop(drawFrame);
      await switcher.request(settings.size);
    },
    redraw,
    changeSettings(next) {
      settings = next;
      switcher.current()!.apply();
      redraw();
      // Against the switcher's and not the last settings', whose size may be one that failed.
      if (next.size === switcher.wanted()) return;
      const change = switcher.request(next.size);
      if (change === changing) return;
      changing = change;
      change.catch(switchFailed);
    },
    size: () => switcher.wanted() ?? settings.size,
    scale: () => stats.scale,
    mode: () => scaling.mode,
    setMode: (mode) => scaling.setMode(mode),
    refresh: () => scaling.refresh,
    sunSeconds: () => sunPin ?? CYCLE_START + (frozen ? frozenTime : loop.time),
    setSunPin(seconds) {
      sunPin = seconds;
      switcher.current()!.apply();
      redraw();
    },
  };
}
