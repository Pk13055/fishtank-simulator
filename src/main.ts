import type * as THREE from 'three/webgpu';
import { loadFishModel } from './fish/fishModel';
import { createLeafTextures } from './flora/leafTextures';
import { modelled, SPECIES, type SpeciesName } from './fish/species';
import { createAssetLoader } from './renderer/assets';
import { createRenderer } from './renderer/createRenderer';
import { parseView } from './renderer/pipeline';
import { getQuality, pickTier } from './renderer/quality';
import { createStage } from './scene/stage';
import { vividness } from './scene/vividness';
import { parseSunPin } from './sim/dayCycle';
import { parseSettings } from './sim/settings';
import { fitFrame } from './sim/tank';
import { createDebugPanel } from './ui/debugPanel';
import { showCredit } from './ui/credit';
import { createMessage } from './ui/message';
import { demoPointer, trackPointer } from './ui/pointer';

const canvas = document.querySelector('canvas');
if (!canvas) throw new Error('index.html has no canvas');

const params = new URLSearchParams(location.search);
const { renderer, isWebGPU } = await createRenderer(canvas, { forceWebGL: params.get('renderer') === 'webgl2' });

const message = createMessage();
showCredit();
/** Says that the tank could not be loaded, naming the file if one failed, and passes the error on. */
function fail(error: unknown, file?: string): never {
  message.show(`Couldn't load the tank. Reload to try again.${file ? `\n${file}` : ''}`);
  throw error;
}
message.show('Loading the tank…');
const assets = createAssetLoader(renderer, { breakAsset: import.meta.env.DEV ? params.get('breakAsset') : null });
/** How far each model has loaded, 0 to 1; the message shows their mean. */
const loaded = new Map<string, number>();
/** Set by the first load that fails: from then on no progress may write over its message. */
let loadFailed = false;
function loading<T>(asset: string, load: (onProgress: (fraction: number) => void) => Promise<T>): Promise<T> {
  loaded.set(asset, 0);
  return load((fraction) => {
    loaded.set(asset, fraction);
    if (loadFailed) return;
    const mean = [...loaded.values()].reduce((sum, one) => sum + one, 0) / loaded.size;
    message.show(`Loading the tank… ${Math.round(mean * 100)}%`);
  }).catch((error: unknown) => {
    loadFailed = true;
    return fail(error, `assets/${asset}.glb`);
  });
}
const fish = async (name: SpeciesName) =>
  [name, await loading(SPECIES[name].asset!, (onProgress) => loadFishModel(assets, SPECIES[name], onProgress))] as const;
const scenery = async (name: string) => (await loading(name, (onProgress) => assets.load(name, onProgress))).scene;
const [fishModels, gravel, volcano, chest, ruin, tiki, reef] = await Promise.all([
  Promise.all((Object.keys(modelled(SPECIES)) as SpeciesName[]).map(fish)),
  scenery('gravel'),
  scenery('volcano'),
  scenery('chest'),
  scenery('ruin'),
  scenery('tiki'),
  scenery('reef'),
]);
assets.dispose();
const made = Object.fromEntries(fishModels) as Record<SpeciesName, THREE.Group>;
/** Development only: `?life` adds the species whose models are not made yet, as stand-ins. */
const fishCast =
  import.meta.env.DEV && params.has('life')
    ? (await import('./fish/standIns')).withStandIns(made)
    : { cast: modelled(SPECIES), fish: made };

/** Keeps the canvas filling the window; beyond the shapes the picture can take, the page behind gives dark bars. */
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

const settings = parseSettings(params);
const sunPin = parseSunPin(params.get('sun'));
/** `?inspect=<species>` shows that model alone, in place of the tank. */
const inspected = params.get('inspect');
const inspect = inspected !== null && Object.hasOwn(modelled(SPECIES), inspected) ? inspected : null;
const stage = createStage({
  canvas,
  renderer,
  isWebGPU,
  message,
  models: { ...fishCast, leaves: createLeafTextures(), gravel, volcano, chest, ruin, tiki, reef },
  quality: getQuality(pickTier(params.get('quality'), isWebGPU)),
  view: parseView(params.get('view')),
  settings,
  sunPin,
  inspect: inspect ? params : null,
  frozenAt: frozen ? frozenAt : null,
  pointerAt,
});
// A resized canvas is blank.
window.addEventListener('resize', stage.redraw);
await stage.start().catch((error: unknown) => fail(error));

if (params.has('debug') && !inspect) {
  createDebugPanel(settings, stage.changeSettings, {
    size: stage.size,
    sunSeconds: stage.sunSeconds,
    sunPin,
    setSunPin: stage.setSunPin,
    vividness: vividness.value,
    setVividness(value) {
      vividness.value = value;
      stage.redraw();
    },
  });
}
