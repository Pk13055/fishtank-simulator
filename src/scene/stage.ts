// The tank on the page: builds it at the size asked for, draws it, and fades from one size to the next.
import * as THREE from 'three/webgpu';
import { createFishInspector } from '../fish/fishInspector';
import { SPECIES, type SpeciesName } from '../fish/species';
import { setAnisotropy } from '../renderer/anisotropy';
import { watchGpu } from '../renderer/deviceLimits';
import { createPipeline, type Pipeline, type View } from '../renderer/pipeline';
import {
  applyUltraTextures,
  loadUltraTextures,
  ULTRA_TEXTURES,
  type LoadedTexture,
  type TextureLoader,
} from '../renderer/ultraTextures';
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
import { createGrowthWatch, leaveForQuality, lifeToCarry, modeOfShown, pinnedScale } from './switchRules';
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
/** What is said over the tank that stayed when the `ultra` one could not be had. */
const ULTRA_FAILED = "Couldn't switch to Ultra. Staying in Quality.";
/** And when a larger screen turns out to be more than the GPU can hold in `ultra`. */
const ULTRA_TOO_LARGE = 'Ultra is too much for this screen. Staying in Quality.';
/** How long a failed change of size is reported over the tank that stayed. */
const NOTICE_MS = 6000;

/** What an Ultra tank has fetched for itself; `dispose` frees it where no tank takes it. */
type Fetched = { textures: readonly LoadedTexture[]; dispose(): void };

/** A tank ready to be shown, and the way to draw it. */
type Shown = {
  tank: Pick<TankScene, 'scene' | 'camera' | 'step' | 'update'> & Partial<Pick<TankScene, 'life'>>;
  size: TankSize;
  /** Whether it is built as the `ultra` mode draws it. */
  ultra: boolean;
  /** The scale it is held at, or null to follow the frame rate. */
  scalePin: number | null;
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
  /** The share of the frame that the scene is rendered at. */
  scale(): number;
  /** What comes first, the picture, its resolution or the screen's rate; and that rate as measured, Hz. */
  mode(): ScaleMode;
  /**
   * Between `quality` and `performance` at once. To or from `ultra` the tank is built anew behind a faded picture;
   * the answer is the mode then in force, which is not the one asked for if that tank could not be built.
   */
  setMode(mode: ScaleMode): Promise<ScaleMode>;
  refresh(): number;
  /** The share of Ultra's textures that have arrived while they are on their way, else null. */
  loading(): number | null;
  /** The graphics device is gone: nothing more is drawn or built. */
  stop(): void;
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
  /** The settings a tank is drawn with in `ultra`, and in the other modes. */
  quality(ultra: boolean): Quality;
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
  /**
   * Sizes the canvas to the window for `mode`, and returns the supersampling it can have of the `asked` for, or
   * null where the window is of no size.
   */
  sizeCanvas(mode: ScaleMode, asked: number): number | null;
  /** For the textures that only `ultra` loads, and the largest side of a texture the device makes. */
  textureLoader(): TextureLoader;
  maxTexture: number;
  /** Called when the stage has left `ultra` of its own accord. */
  onLeftUltra(): void;
  /** The pointer for the step `time` seconds into the simulation, or null for none. */
  pointerAt(time: number): Pointer | null;
}): Stage {
  const { canvas, renderer, message, models, view, inspect, frozenAt, pointerAt } = ctx;
  /** The loaded models by the names of their files. */
  const byFile: Record<string, THREE.Object3D> = {
    reef: models.reef, gravel: models.gravel, volcano: models.volcano, chest: models.chest, ruin: models.ruin,
    tiki: models.tiki, snail: models.snail, batstar: models.batstar,
  };
  for (const [name, model] of Object.entries(models.fish)) byFile[models.cast[name as SpeciesName]?.asset ?? name] = model;
  const modelRoots = Object.values(byFile);
  const leafMaps = models.leaves ? [models.leaves.colour, models.leaves.normal] : [];

  /** The mode the canvas is sized for, what its tank asks of supersampling and what it gets. */
  let sized = { ultra: ctx.mode === 'ultra', asked: ctx.quality(ctx.mode === 'ultra').supersample };
  let supersample = 1;
  const growth = createGrowthWatch(
    () => watchGpu(renderer),
    (error) => leaveUltra(error),
  );
  function resize(): void {
    supersample = ctx.sizeCanvas(sized.ultra ? 'ultra' : 'quality', sized.asked) ?? supersample;
    growth.sized(canvas.width * canvas.height, sized.ultra);
  }
  resize();
  /** Set once the graphics device is lost. */
  let lost = false;
  /** What the player last chose. The scale takes it on once a tank that can be drawn so is shown. */
  let chosen = ctx.mode;
  let loadingShare: number | null = null;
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
  function preparing(share: number, what = 'Preparing the tank…'): void {
    prepared = `${what} ${Math.round(share * 100)}%`;
    if (reporting) message.show(prepared, true);
  }

  const nextFrame = () => new Promise((painted) => requestAnimationFrame(painted));

  function createInspected(params: URLSearchParams): Shown {
    const name = params.get('inspect') as SpeciesName;
    const inspector = createFishInspector(renderer, models.fish[name], SPECIES[name], params);
    return {
      tank: inspector,
      size: settings.size,
      ultra: false,
      scalePin: pinnedScale(ctx.scalePin, frozen, ctx.quality(false)),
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

  /** `extra` are the textures only this tank shows, which are its own from here on. */
  function createShown(size: TankSize, ultra: boolean, extra: readonly LoadedTexture[]): Shown {
    const quality = ctx.quality(ultra);
    const applied = applyUltraTextures(byFile, extra);
    let tank: TankScene | undefined;
    let picture: Pipeline;
    try {
      setAnisotropy(modelRoots, leafMaps, quality.anisotropy);
      tank = createTankScene({
        renderer, quality, settings: { ...settings, size }, sunPin, snailFalls: ctx.snailFalls, models,
        // The same fish where they were, for a tank that is only drawn differently.
        life: lifeToCarry(switcher.current(), size, frozen),
      });
      picture = createPipeline(renderer, tank, quality, view, () => supersample);
    } catch (error) {
      tank?.dispose();
      applied.dispose();
      throw error;
    } finally {
      // The tank's materials hold what they read; the models get their own textures back.
      applied.restore();
    }
    tank.scene.onBeforeRender = (_renderer, _scene, camera) => {
      if (camera.layers.isEnabled(LAYER_MIRRORED)) stats.mirrorRenders++;
    };
    const built = tank;
    return {
      tank,
      size,
      ultra,
      scalePin: pinnedScale(ctx.scalePin, frozen, quality),
      picture,
      apply() {
        built.applySettings(settings);
        built.setSunPin(sunPin);
      },
      dispose() {
        picture.dispose();
        built.dispose();
        applied.dispose();
      },
    };
  }

  /** Which tank is wanted: its size, and whether as `ultra` draws it. */
  type Key = `${TankSize}` | `${TankSize} ultra`;
  const keyOf = (size: TankSize, ultra: boolean): Key => (ultra ? `${size} ultra` : `${size}`);

  /**
   * Fetches what only an Ultra tank shows, while the tank shown stays in view. At the start there is none, and the
   * loading message says how far it has got: a remembered Ultra is waited for, as the browser has the files.
   */
  async function prepare(key: Key, signal: AbortSignal): Promise<Fetched | undefined> {
    if (!key.endsWith('ultra') || inspect) return undefined;
    const report = (share: number) => {
      if (signal.aborted) return;
      loadingShare = share;
      if (!switcher.current()) preparing(share, 'Loading Ultra textures…');
    };
    signal.addEventListener('abort', () => (loadingShare = null), { once: true });
    report(0);
    const textures = await loadUltraTextures(ULTRA_TEXTURES, ctx.textureLoader, ctx.maxTexture, report, signal);
    if (!signal.aborted) loadingShare = null;
    return {
      textures,
      dispose() {
        for (const { texture } of textures) texture.dispose();
      },
    };
  }

  /**
   * The tank of `key`, run up to the frozen time if there is one, with its shaders compiled. It sizes the canvas
   * and filters the textures for itself, which `useShown` puts right if another stays.
   */
  async function buildTank(key: Key, fetched: Fetched | undefined): Promise<Shown> {
    const size = Number.parseInt(key, 10) as TankSize;
    const ultra = key.endsWith('ultra');
    preparing(0);
    // Building the tank holds the page, so the message goes on screen first.
    if (reporting) await nextFrame();
    if (lost) {
      fetched?.dispose();
      throw new Error('the graphics device is gone');
    }
    sized = { ultra, asked: ctx.quality(ultra).supersample };
    resize();
    const unwatch = ultra && !frozen ? watchGpu(renderer) : null;
    let built: Shown;
    try {
      built = inspect ? createInspected(inspect) : createShown(size, ultra, fetched?.textures ?? []);
    } catch (error) {
      await unwatch?.().catch(() => {});
      throw error;
    }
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
      if (unwatch) {
        // A frame drawn unseen makes every target, so that one the GPU cannot hold fails here.
        built.tank.update(0, loop.time);
        built.picture.setScale(1);
        built.picture.render();
        await unwatch();
      }
      // A lost device compiles and draws nothing, and says nothing of it.
      if (lost) throw new Error('the graphics device is gone');
    } catch (error) {
      await unwatch?.().catch(() => {});
      built.dispose();
      throw error;
    }
    return built;
  }

  const loop = createLoop((dt) => switcher.current()!.tank.step(dt, pointerAt(loop.time), loop.time));
  const timer = new THREE.Timer();
  timer.connect(document);
  const scaling = createScaleController(ctx.quality(false).sceneScale, SCALE_STEPS, ctx.mode, ASSUMED_REFRESH_HZ);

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
      resize();
      drawOnce = true;
      reader.again();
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
      // A frozen picture is its tier's full one, however long its frames take.
      stats.scale = shown.scalePin!;
      shown.tank.update(0, frozenTime);
    } else {
      // The first frame's timestamp can be earlier than the timer's start.
      const alpha = loop.advance(Math.max(0, timer.getDelta()));
      stats.scale = shown.scalePin ?? scaling.frame(interval);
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
    growth.draw(paint);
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
    // Not over what was just said of a picture that could not be had.
    if (!window.__ready && noticeEnd === undefined) message.hide();
    window.__ready = true;
  }

  /** Draws the tank shown at the scale chosen. A function of its own, so that a frame allocates none. */
  function paint(): void {
    const { picture } = switcher.current()!;
    picture.setScale(stats.scale);
    picture.render();
  }

  function redraw(): void {
    if (lost) return;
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

  /**
   * Gives the canvas, the textures and the mode back to the tank that is shown, after one that was not wanted by
   * the time it was built, or could not be.
   */
  function useShown(shown: Shown): void {
    if (inspect) return;
    sized = { ultra: shown.ultra, asked: ctx.quality(shown.ultra).supersample };
    resize();
    setAnisotropy(modelRoots, leafMaps, ctx.quality(shown.ultra).anisotropy);
    chosen = modeOfShown(shown.ultra, chosen);
    scaling.setMode(chosen);
  }

  const switcher = createSwitcher(buildTank, fade, useShown, prepare);
  // The canvas is filled again after a resize, which blanks it.
  window.addEventListener('resize', () => {
    resize();
    redraw();
  });

  /** Says over the tank that stayed what could not be changed. */
  function switchFailed(error: unknown, what = "Couldn't change the tank size."): void {
    // The GPU may refuse `ultra`, which is no fault of the game's.
    console.warn(error);
    message.show(what);
    clearTimeout(noticeEnd);
    noticeEnd = window.setTimeout(() => message.hide(), NOTICE_MS);
  }

  async function setMode(mode: ScaleMode): Promise<ScaleMode> {
    if (lost) return chosen;
    chosen = mode;
    const shown = switcher.current();
    if (!shown || inspect) {
      scaling.setMode(mode);
      return mode;
    }
    const ultra = mode === 'ultra';
    // A tank that can be drawn so is shown: at once. Else once one is.
    if (ultra === shown.ultra) {
      scaling.setMode(mode);
      redraw();
    }
    try {
      // Of the size asked for last, which may still be on its way. This also ends a fetch no longer wanted.
      await switcher.request(keyOf(Number.parseInt(switcher.wanted()!, 10) as TankSize, ultra));
    } catch (error) {
      // The tank shown stayed, and `useShown` has put the mode back to its own.
      switchFailed(error, switcher.current()!.ultra ? "Couldn't leave Ultra." : ULTRA_FAILED);
    }
    return chosen;
  }

  /** The GPU could not hold Ultra's targets at a new size of the canvas. */
  function leaveUltra(error: unknown): void {
    void leaveForQuality(
      () => setMode('quality'),
      () => {
        ctx.onLeftUltra();
        switchFailed(error, ULTRA_TOO_LARGE);
      },
    );
  }

  /** The change of size under way, so that its failure is reported once however many requests join it. */
  let changing: Promise<void> | null = null;

  return {
    async start() {
      void renderer.setAnimationLoop(drawFrame);
      const ultra = chosen === 'ultra';
      try {
        await switcher.request(keyOf(settings.size, ultra));
      } catch (error) {
        if (!ultra) throw error;
        chosen = 'quality';
        scaling.setMode(chosen);
        await switcher.request(keyOf(settings.size, false));
        switchFailed(error, ULTRA_FAILED);
      }
    },
    redraw,
    changeSettings(next) {
      if (lost) return;
      settings = next;
      switcher.current()!.apply();
      redraw();
      // Against the switcher's and not the last settings', whose size may be one that failed.
      const key = keyOf(next.size, chosen === 'ultra');
      if (key === switcher.wanted()) return;
      const change = switcher.request(key);
      if (change === changing) return;
      changing = change;
      change.catch((error: unknown) => switchFailed(error));
    },
    scale: () => stats.scale,
    mode: () => chosen,
    setMode,
    loading: () => loadingShare,
    stop() {
      lost = true;
      void renderer.setAnimationLoop(null);
      // A frozen picture waiting to settle never will.
      onSettled?.();
      onSettled = null;
    },
    refresh: () => scaling.refresh,
    sunSeconds: () => sunPin ?? CYCLE_START + (frozen ? frozenTime : loop.time),
    setSunPin(seconds) {
      sunPin = seconds;
      switcher.current()!.apply();
      redraw();
    },
  };
}
