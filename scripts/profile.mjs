// What each pass draws, and what a frame costs, in headless Chrome Beta.
//
//   node scripts/profile.mjs "<query>" [--size WxH] [--root <repo>]            draws and triangles per pass
//   node scripts/profile.mjs "<query>" --time [--size WxH] [--root <repo>]     frame, CPU and GPU time per pass
//
// The first freezes the picture, so give it `t=`; the second lets the game run, uncapped by the display, so leave
// `t=` out. A pass's CPU time is that of recording its draws; a pass drawn inside another is counted for itself
// only. A tile-based GPU runs passes over one another, so their GPU times overlap and do not add up. `--root` profiles another checkout, to compare with. The page is served unchanged but for one line
// that hands the renderer to this script.
import { rmSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

const CHROME = '/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta';
const READY_TIMEOUT_MS = 90_000;
const WARM_UP_MS = 4000;
const MEASURE_MS = 8000;
const HOOK_LINE = 'window.__stats = stats;';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at < 0 ? fallback : args.splice(at, 2)[1];
};
const [width, height] = option('--size', '1920x1080').split('x').map(Number);
const root = resolve(option('--root', fileURLToPath(new URL('..', import.meta.url))));
const timeAt = args.indexOf('--time');
const timing = timeAt >= 0;
if (timing) args.splice(timeAt, 1);
const [query = ''] = args;

/** Runs in the page: labels every render pass and records what it draws and, if timed, what the GPU takes. */
function installHooks(timed) {
  window.__onRenderer = (renderer) => {
    const profile = (window.__profile = { frame: {}, last: {}, gpu: {}, passCpu: {}, cpu: [], intervals: [], recording: false });
    /** The passes being drawn, innermost last, each with its start and the time of those drawn inside it. */
    const open = [];
    let scene = null;
    const infoBeginRender = renderer.info.beginRender.bind(renderer.info);
    renderer.info.beginRender = (...renderArgs) => {
      if (!scene && renderArgs[0].getObjectByProperty?.('isSpotLight', true)) scene = renderArgs[0];
      return infoBeginRender(...renderArgs);
    };

    const label = (context) => {
      const { camera, renderTarget } = context;
      const size = renderTarget ? `${renderTarget.width}x${renderTarget.height}` : 'canvas';
      const lights = scene?.getObjectsByProperty('isSpotLight', true) ?? [];
      const shadowOf = lights.findIndex((light) => light.shadow.camera === camera);
      if (shadowOf >= 0) return `${lights[shadowOf].map?.isDataTexture ? 'sun' : 'lamp'} shadow`;
      if (camera.isOrthographicCamera) return `full screen ${size}`;
      const layers = camera.layers.mask;
      if (layers === ((1 << 3) | (1 << 6))) return 'unresolved (billboards, haze, pectorals)';
      if (layers === 1 << 10) return 'light shafts';
      // A mirror camera sees the plain panes (layer 2) and not the mirrors themselves (layer 1).
      if (layers & (1 << 2) && !(layers & (1 << 1))) {
        const at = camera.matrixWorld.elements;
        // The surface mirror looks up from above the water; a side mirror looks from beyond its pane.
        return Math.abs(at[12]) > 0.1 ? `${at[12] < 0 ? 'left' : 'right'} mirror` : 'surface mirror';
      }
      if (layers & (1 << 1)) return renderTarget?.textures.length > 1 ? 'pre-pass' : 'beauty';
      return `caustic rays ${size}`;
    };

    const backend = renderer.backend;
    const beginRender = backend.beginRender.bind(backend);
    backend.beginRender = (context) => {
      context.profileLabel = label(context);
      // A timer holds the queries made while it is open: this pass's alone.
      const timer = timed && profile.recording ? backend.beginTimer() : null;
      open.push({ start: performance.now(), inside: 0 });
      beginRender(context);
      if (timer) {
        const name = context.profileLabel;
        backend.endTimer(timer).then((time) => {
          if (time) (profile.gpu[name] ??= []).push(time.delta);
        });
      }
    };

    const finishRender = backend.finishRender.bind(backend);
    backend.finishRender = (context) => {
      finishRender(context);
      const { start, inside } = open.pop();
      const whole = performance.now() - start;
      if (open.length > 0) open.at(-1).inside += whole;
      if (profile.recording) (profile.passCpu[context.profileLabel] ??= []).push(whole - inside);
    };

    const nameOf = (object) => {
      // A pass gives the scene its own name while it draws, so the walk stops below it.
      for (let at = object; at && !at.isScene; at = at.parent) if (at.name) return at.name;
      return object.type;
    };
    const update = renderer.info.update.bind(renderer.info);
    renderer.info.update = (object, count, instanceCount) => {
      const pass = renderer._currentRenderContext?.profileLabel ?? 'unknown';
      const entry = (((profile.frame[pass] ??= {})[nameOf(object)] ??= { draws: 0, triangles: 0 }));
      entry.draws++;
      if (object.isMesh || object.isSprite) entry.triangles += (instanceCount * count) / 3;
      update(object, count, instanceCount);
    };

    // The animation loop is set later, so it is wrapped where the renderer keeps it.
    const animation = renderer._animation;
    let loop = animation.getAnimationLoop();
    let previous;
    const timedLoop = (time, frame) => {
      const start = performance.now();
      profile.frame = {};
      loop?.(time, frame);
      if (Object.keys(profile.frame).length > 0) profile.last = profile.frame;
      if (profile.recording) {
        profile.cpu.push(performance.now() - start);
        if (previous !== undefined) profile.intervals.push(start - previous);
        previous = start;
      }
    };
    const setLoop = animation.setAnimationLoop.bind(animation);
    animation.setAnimationLoop = (callback) => {
      loop = callback;
      setLoop(callback && timedLoop);
    };
  };
}

const median = (values) => [...values].sort((a, b) => a - b)[values.length >> 1];
const share = (values, at) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) * at)];

const cacheDir = await mkdtemp(resolve(root, 'node_modules/.vite-profile-'));
process.on('exit', () => rmSync(cacheDir, { recursive: true, force: true }));
const server = await createServer({
  root,
  logLevel: 'warn',
  cacheDir,
  optimizeDeps: { force: true },
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null, forwardConsole: false },
  plugins: [
    {
      name: 'hand-over-the-renderer',
      enforce: 'pre',
      transform(code, id) {
        if (!id.endsWith('/src/scene/stage.ts')) return null;
        if (!code.includes(HOOK_LINE)) throw new Error(`profile: stage.ts no longer has \`${HOOK_LINE}\``);
        return code.replace(HOOK_LINE, `${HOOK_LINE} (window as any).__onRenderer?.(renderer);`);
      },
    },
  ],
});
let browser;
let failed = false;
try {
  await server.listen();
  browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: [
      '--enable-unsafe-webgpu',
      // Timestamps to the nanosecond, not rounded to 100 µs.
      '--enable-dawn-features=allow_unsafe_apis',
      '--disable-dawn-features=timestamp_quantization',
      ...(timing ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : []),
    ],
    defaultViewport: { width, height },
  });
  const page = await browser.newPage();
  page.on('console', (message) => {
    if (message.type() === 'warn' || message.type() === 'error') console.error(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => console.error(`page error: ${error}`));
  await page.evaluateOnNewDocument(installHooks, timing);
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?${query}`);
  await page.waitForFunction('window.__ready === true', { timeout: READY_TIMEOUT_MS });
  const stats = await page.evaluate('window.__stats');
  if (timing) {
    await new Promise((done) => setTimeout(done, WARM_UP_MS));
    const load = loadavg()[0];
    await page.evaluate('window.__profile.recording = true');
    await new Promise((done) => setTimeout(done, MEASURE_MS));
    await page.evaluate('window.__profile.recording = false');
    await new Promise((done) => setTimeout(done, 500));
    const { cpu, intervals, gpu, passCpu } = await page.evaluate('window.__profile');
    const medians = (times) => Object.fromEntries(Object.entries(times).map(([name, values]) => [name, median(values)]));
    console.log(
      JSON.stringify({
        query,
        size: `${width}x${height}`,
        backend: stats.backend,
        frames: cpu.length,
        frameMs: { median: median(intervals), p90: share(intervals, 0.9) },
        cpuMs: { median: median(cpu), p90: share(cpu, 0.9) },
        passCpuMs: medians(passCpu),
        gpuMs: medians(gpu),
        load: [load, loadavg()[0]],
      }),
    );
  } else {
    const passes = await page.evaluate('window.__profile.last');
    console.log(`${query}: ${stats.backend}, ${stats.drawCalls} draws, ${stats.triangles} triangles`);
    for (const [pass, objects] of Object.entries(passes)) {
      const all = Object.values(objects);
      const draws = all.reduce((sum, one) => sum + one.draws, 0);
      const triangles = all.reduce((sum, one) => sum + one.triangles, 0);
      console.log(`| ${pass} | ${draws} | ${Math.round(triangles)} | ${Object.entries(objects)
        .sort(([, a], [, b]) => b.triangles - a.triangles)
        .filter(([, one]) => one.triangles >= 1000)
        .map(([name, one]) => `${name} ${Math.round(one.triangles)}`)
        .join(', ')} |`);
    }
  }
} catch (error) {
  console.error(error);
  failed = true;
} finally {
  await Promise.race([Promise.allSettled([browser?.close(), server.close()]), new Promise((done) => setTimeout(done, 10_000))]);
  browser?.process()?.kill('SIGKILL');
}
process.exit(failed ? 1 : 0);
