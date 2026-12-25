import { loadFishModel } from './fish/fishModel';
import { createLeafTextures } from './flora/leafTextures';
import { SPECIES } from './fish/species';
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
import { createMessage } from './ui/message';
import { demoPointer, trackPointer } from './ui/pointer';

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
/** How much of each model being loaded has arrived, for the one progress figure. */
const arrived = new Map<string, number>();
/** Set by the first load that fails: from then on no progress may write over its message. */
let loadFailed = false;
const loadFish = (name: keyof typeof SPECIES) => {
  arrived.set(name, 0);
  return loadFishModel(assets, SPECIES[name], (fraction) => {
    arrived.set(name, fraction);
    if (loadFailed) return;
    const total = [...arrived.values()].reduce((sum, share) => sum + share, 0);
    message.show(`Loading the tank… ${Math.round((total / arrived.size) * 100)}%`);
  }).catch((error: unknown) => {
    loadFailed = true;
    return fail(error, `assets/${SPECIES[name].asset}.glb`);
  });
};
const [angelfish, coralfish] = await Promise.all([loadFish('angelfish'), loadFish('coralfish')]);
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

const settings = parseSettings(params);
const sunPin = parseSunPin(params.get('sun'));
/** `?inspect=angelfish` or `?inspect=coralfish` shows that model alone, in place of the tank. */
const inspected = params.get('inspect');
const inspect = inspected === 'angelfish' || inspected === 'coralfish' ? inspected : null;
const stage = createStage({
  canvas,
  renderer,
  isWebGPU,
  message,
  models: { angelfish, coralfish, leaves: createLeafTextures() },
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
