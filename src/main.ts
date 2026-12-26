import type * as THREE from 'three/webgpu';
import { inject } from '@vercel/analytics';
import { injectSpeedInsights } from '@vercel/speed-insights';
import { keepMasksOffColour } from './crawlers/crawlerMesh';
import { loadFishModel } from './fish/fishModel';
import { createLeafTextures } from './flora/leafTextures';
import { SPECIES, type SpeciesName } from './fish/species';
import { createAssetLoader, createTextureLoader } from './renderer/assets';
import { createRenderer } from './renderer/createRenderer';
import { limitQuality, maxTextureSize, pictureSizes } from './renderer/deviceLimits';
import { parseMode, parseScale, type ScaleMode } from './renderer/dynamicScale';
import { parseView } from './renderer/pipeline';
import { getQuality, tierFor } from './renderer/quality';
import { createStage } from './scene/stage';
import { vividness } from './scene/vividness';
import { parseSunPin } from './sim/dayCycle';
import { parseSettings } from './sim/settings';
import { fitFrame } from './sim/tank';
import { createControls } from './ui/controls';
import { showCredit } from './ui/credit';
import { createMessage } from './ui/message';
import { createModeMemory, watchDeviceLoss } from './ui/modeMemory';
import { demoPointer, trackPointer } from './ui/pointer';

// Initialize Vercel Analytics and Speed Insights
inject();
injectSpeedInsights();

const canvas = document.querySelector('canvas');
if (!canvas) throw new Error('index.html has no canvas');

const params = new URLSearchParams(location.search);
const message = createMessage();
message.show('Loading the tank…', true);
// The page's own line from before the script had arrived.
document.getElementById('first-loading')?.remove();
const { renderer, isWebGPU } = await createRenderer(canvas, { forceWebGL: params.get('renderer') === 'webgl2' }).catch(
  (error: unknown) => {
    message.fix(
      "This browser can't draw the tank. It needs WebGPU or WebGL 2.\nTry a current Chrome or Edge, with hardware acceleration on.",
    );
    throw error;
  },
);
/** The mode chosen in the controls. A browser may refuse even the storage itself. */
const memory = createModeMemory({
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
});
const mode = parseMode(params.get('mode'), memory.remembered());
let modeInForce = () => mode;
// Watched from here on: a device can be lost while the models load, which nothing else would notice.
const whenDeviceLost = watchDeviceLoss(renderer, {
  message,
  memory,
  mode: () => modeInForce(),
  href: () => location.href,
  replace: (href) => history.replaceState(null, '', href),
});
showCredit();
/** Says that the tank could not be loaded, naming the file if one failed, and passes the error on. */
function fail(error: unknown, file?: string): never {
  message.show(`Couldn't load the tank. Reload to try again.${file ? `\n${file}` : ''}`);
  throw error;
}
const assets = createAssetLoader(renderer, { breakAsset: import.meta.env.DEV ? params.get('breakAsset') : null });
/** How far each model has loaded, 0 to 1; the message shows their mean. */
const loaded = new Map<string, number>();
/** Set by the first load that fails: from then on no progress may write over its message. */
let loadFailed = false;
function loading<T>(asset: string, load: (onProgress: (fraction: number) => void) => Promise<T>): Promise<T> {
  loaded.set(asset, 0);
  return load((fraction) => {
    // A host that compresses the files gives their packed length against the bytes unpacked, past the whole.
    loaded.set(asset, Math.min(1, fraction));
    if (loadFailed) return;
    const mean = [...loaded.values()].reduce((sum, one) => sum + one, 0) / loaded.size;
    message.show(`Loading the tank… ${Math.round(mean * 100)}%`, true);
  }).catch((error: unknown) => {
    loadFailed = true;
    return fail(error, `assets/${asset}.glb`);
  });
}
const fish = async (name: SpeciesName) =>
  [name, await loading(SPECIES[name].asset, (onProgress) => loadFishModel(assets, SPECIES[name], onProgress))] as const;
const scenery = async (name: string) => (await loading(name, (onProgress) => assets.load(name, onProgress))).scene;
/** `?inspect=<species>` shows that model alone, in place of the tank. */
const inspected = params.get('inspect');
const inspect = inspected !== null && Object.hasOwn(SPECIES, inspected) ? inspected : null;
const models = Promise.all([
  Promise.all((Object.keys(SPECIES) as SpeciesName[]).map(fish)),
  scenery('gravel'),
  scenery('volcano'),
  scenery('chest'),
  scenery('ruin'),
  scenery('tiki'),
  scenery('reef'),
  scenery('snail').then(keepMasksOffColour),
  scenery('batstar').then(keepMasksOffColour),
]);
// The leaves are painted here, while the models are still on their way. A model alone needs none of them.
const leaves = inspect ? null : createLeafTextures();
const [fishModels, gravel, volcano, chest, ruin, tiki, reef, snail, batstar] = await models;
assets.dispose();

const maxTexture = maxTextureSize(renderer);
/**
 * Keeps the canvas filling the window; beyond the shapes the picture can take, the page behind gives dark bars.
 * Returns the supersampling the device can have of the `asked` for, or null for a window of no size.
 */
function sizeCanvas(mode: ScaleMode, asked: number): number | null {
  const { width, height } = fitFrame(window.innerWidth, window.innerHeight);
  // A window can be of no size for a moment; a canvas of that size fails on the GPU.
  if (width < 1 || height < 1) return null;
  const { pixelRatio, supersample } = pictureSizes(width, height, window.devicePixelRatio, mode, asked, maxTexture);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height);
  return supersample;
}

/** `?t=<seconds>` freezes the picture at that simulation time, for reproducible screenshots. */
const frozenParam = params.get('t');
const frozenAt = frozenParam?.trim() ? Number(frozenParam) : NaN;
const frozen = Number.isFinite(frozenAt) && frozenAt >= 0;
/** `?stir=demo` plays a fixed sweep and a click instead of following the mouse. */
const demo = params.get('stir') === 'demo';
// A frozen picture ignores the mouse, so that it stays exact.
const mouse = demo || frozen ? null : trackPointer(canvas);
/** The pointer for the step `time` seconds into the simulation. */
const pointerAt = (time: number) => (demo ? demoPointer(time) : mouse);

const settings = parseSettings(params);
const sunPin = parseSunPin(params.get('sun'));
const stage = createStage({
  canvas,
  renderer,
  isWebGPU,
  message,
  models: { fish: Object.fromEntries(fishModels) as Record<SpeciesName, THREE.Group>, leaves: leaves!, gravel, volcano, chest, ruin, tiki, reef, snail, batstar },
  quality: (ultra) =>
    limitQuality(getQuality(tierFor(ultra ? 'ultra' : 'quality', params.get('quality'), isWebGPU)), maxTexture),
  view: parseView(params.get('view')),
  settings,
  sunPin,
  snailFalls: params.get('snail') === 'fall',
  inspect: inspect ? params : null,
  frozenAt: frozen ? frozenAt : null,
  scalePin: parseScale(params.get('scale')),
  mode,
  sizeCanvas,
  textureLoader: () => createTextureLoader(renderer),
  maxTexture,
  onLeftUltra: () => memory.remember('quality'),
  pointerAt,
});
// `?lamp=` is as the slider moved by hand.
if (params.get('lamp')?.trim()) stage.setLampByHand(true);
whenDeviceLost(stage.stop);
modeInForce = stage.mode;
await stage.start().catch((error: unknown) => fail(error));
// An Ultra that could not be had at the start is not asked for again on every visit.
if (mode === 'ultra' && stage.mode() !== 'ultra') memory.remember(stage.mode());

// Frozen and inspected pictures stay clean for screenshots, unless `?debug` asks for the controls, open.
const debug = params.has('debug');
if (debug || (!frozen && !inspect)) {
  createControls(
    settings,
    stage.changeSettings,
    {
      sunSeconds: stage.sunSeconds,
      sunPin,
      setDay: stage.setDay,
      lampLevel: stage.lampLevel,
      setLampByHand: stage.setLampByHand,
      vividness: vividness.value,
      setVividness(value) {
        vividness.value = value;
        stage.redraw();
      },
      mode: stage.mode,
      async setMode(mode) {
        // Only what could be had is remembered.
        const inForce = await stage.setMode(mode);
        memory.remember(inForce);
        return inForce;
      },
      loading: stage.loading,
      refresh: stage.refresh,
      scale: stage.scale,
      canvas,
      graphics: isWebGPU ? 'WebGPU' : 'WebGL 2',
    },
    { open: debug },
  );
}
