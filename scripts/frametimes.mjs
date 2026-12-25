// Frame times with the dynamic scale, as a player gets them: a built page under vsync in Chrome. Run it on a quiet
// machine.
//
//   node scripts/frametimes.mjs [--seconds 40] [--sizes 1920x1080,2560x1440,1512x945@2,3440x1440]
//                               [--modes quality,performance] [--query sun=0.25] [--root <checkout>] [--headed]
//
// Headless Chrome draws at 60 Hz whatever the monitor; `--headed` opens a window on it, whose size is then the
// screen's. `--root` measures another checkout. Prints one row per run: the screen's rate as read, the scale at the
// end, frame interval mean, p90 and p99 (all after the first 10 s), the share of late frames and the scale changes;
// and after the rows, each run's scale over time, as seconds:scale at the start and at every change, and the share
// of late frames in each half minute.
import { rmSync } from 'node:fs';
import { loadavg } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { build, preview } from 'vite';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta';
const SETTLE_MS = 10_000;

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at < 0 ? fallback : args.splice(at, 2)[1];
};
const headed = args.includes('--headed');
const seconds = Number(option('--seconds', '40'));
const sizes = option('--sizes', '1920x1080,2560x1440,1512x945@2,3440x1440').split(',');
const modes = option('--modes', 'quality,performance').split(',');
const query = option('--query', 'sun=0.25');
const root = resolve(option('--root', fileURLToPath(new URL('..', import.meta.url))));

const outDir = 'dist-frametimes';
process.on('exit', () => rmSync(resolve(root, outDir), { recursive: true, force: true }));
await build({ root, logLevel: 'error', build: { outDir } });
const server = await preview({ root, logLevel: 'error', build: { outDir }, preview: { host: '127.0.0.1', port: 0 } });
const url = `http://127.0.0.1:${server.httpServer.address().port}/`;

let failed = false;
const histories = [];
console.log('| Size | Mode | Screen Hz | Scale | Mean ms | p90 | p99 | Late | Changes | Load |');
console.log('|---|---|---|---|---|---|---|---|---|---|');
try {
  for (const size of sizes) {
    const [, width, height, ratio = '1'] = /^(\d+)x(\d+)(?:@([\d.]+))?$/.exec(size);
    for (const mode of modes) {
      const browser = await puppeteer.launch({
        executablePath: CHROME,
        headless: !headed,
        // The whole run is one call into the page, which puppeteer would else give up on after three minutes.
        protocolTimeout: (seconds + 120) * 1000,
        args: ['--enable-unsafe-webgpu', ...(headed ? [`--window-size=${width},${Number(height) + 140}`] : [])],
        defaultViewport: headed ? null : { width: Number(width), height: Number(height), deviceScaleFactor: Number(ratio) },
      });
      try {
        const page = await browser.newPage();
        page.on('console', (message) => {
          if (message.type() === 'warn' || message.type() === 'error') console.error(`console: ${message.text()}`);
        });
        page.on('pageerror', (error) => console.error(`page error: ${error}`));
        await page.goto(`${url}?${query}&mode=${mode}`);
        await page.waitForFunction('window.__ready === true', { timeout: 180_000 });
        const run = await page.evaluate(
          (ms) =>
            new Promise((done) => {
              const times = [];
              const start = performance.now();
              let previous, scale = window.__stats.scale;
              const scales = [`0:${scale}`];
              const tick = (now) => {
                if (window.__stats.scale !== scale) scales.push(`${((now - start) / 1000).toFixed(0)}:${window.__stats.scale}`);
                scale = window.__stats.scale;
                if (previous !== undefined) times.push([now - start, now - previous]);
                previous = now;
                if (now - start < ms) requestAnimationFrame(tick);
                else done({ times, scales, scale, refresh: window.__stats.refresh, canvas: document.querySelector('canvas').width });
              };
              requestAnimationFrame(tick);
            }),
          seconds * 1000,
        );
        const settled = run.times.filter(([at]) => at >= Math.min(SETTLE_MS, seconds * 500)).map(([, took]) => took).sort((a, b) => a - b);
        const at = (share) => settled[Math.floor((settled.length - 1) * share)];
        const mean = settled.reduce((sum, one) => sum + one, 0) / settled.length;
        const target = 1000 / (mode === 'quality' ? Math.min(60, run.refresh) : run.refresh);
        const late = settled.filter((one) => one > target * 1.25).length / settled.length;
        const halves = [];
        for (let from = 0; from < seconds * 1000; from += 30_000) {
          const part = run.times.filter(([at]) => at >= from && at < from + 30_000);
          if (part.length > 0) halves.push(Math.round((100 * part.filter(([, took]) => took > target * 1.25).length) / part.length));
        }
        histories.push(`${size} ${mode}: ${run.scales.join(' ')}\n  late % by half minute: ${halves.join(' ')}`);
        console.log(
          `| ${size} (${run.canvas} px wide) | ${mode} | ${run.refresh} | ${run.scale} | ${mean.toFixed(2)} | ${at(0.9).toFixed(1)} | ${at(0.99).toFixed(1)} | ${(100 * late).toFixed(1)}% | ${run.scales.length - 1} | ${loadavg()[0].toFixed(1)} |`,
        );
      } finally {
        await browser.close();
      }
    }
  }
} catch (error) {
  console.error(error);
  failed = true;
} finally {
  console.log(`\n${histories.join('\n')}`);
  server.httpServer.close();
}
process.exit(failed ? 1 : 0);
