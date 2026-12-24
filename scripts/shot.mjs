// Screenshot tool: node scripts/shot.mjs <out.png> "<query>" [--size WxH]
// Serves the game with Vite, renders it in headless Chrome Beta (its own temporary profile),
// prints window.__stats and exits 1 on any console warning or error.
import { rmSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

const CHROME = '/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta';
const DEFAULT_SIZE = '1920x1080';
const READY_TIMEOUT_MS = 60_000;
const CLOSE_TIMEOUT_MS = 10_000;

const args = process.argv.slice(2);
const sizeAt = args.indexOf('--size');
const size = sizeAt < 0 ? DEFAULT_SIZE : args.splice(sizeAt, 2)[1];
const sizeMatch = /^([1-9]\d*)x([1-9]\d*)$/.exec(size ?? '');
const [out, query = ''] = args;
if (!out || !sizeMatch) {
  console.error('usage: node scripts/shot.mjs <out.png> "<query>" [--size WxH]');
  process.exit(2);
}

const problems = [];
// Rejection value of `pageFailed` below; the failure itself is already in `problems` by then.
const PAGE_FAILED = Symbol('page failed');

let server;
let browser;
try {
  // A failed run must not leave an older picture behind to be mistaken for this one.
  await rm(out, { force: true });
  await mkdir(dirname(resolve(out)), { recursive: true });

  const root = fileURLToPath(new URL('..', import.meta.url));
  const cacheDir = await mkdtemp(resolve(root, 'node_modules/.vite-shot-'));
  // On `exit`, not in `finally`: on SIGTERM Vite, and on Ctrl-C Puppeteer, end the process without waiting for it.
  process.on('exit', () => rmSync(cacheDir, { recursive: true, force: true }));
  server = await createServer({
    root,
    logLevel: 'warn',
    // Without HMR the page never reloads, so dependencies left over from an earlier run would load beside
    // new ones, giving two copies of three.js. So each run optimises them again, in a folder of its own that
    // no dev server or other run shares.
    cacheDir,
    optimizeDeps: { force: true },
    // The page's console is read through Puppeteer, so Vite must not wrap and forward it.
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null, forwardConsole: false },
  });
  await server.listen();
  const { port } = server.httpServer.address();

  browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--enable-unsafe-webgpu'],
    defaultViewport: { width: Number(sizeMatch[1]), height: Number(sizeMatch[2]) },
  });
  const page = await browser.newPage();
  page.on('console', (message) => {
    const type = message.type();
    if (type === 'warn' || type === 'error' || type === 'assert') {
      problems.push(`console ${type}: ${message.text()} ${message.location().url ?? ''}`.trim());
    }
  });
  // Uncaught errors and crashes count whenever they happen. Before `__ready` they also end the wait at once.
  const pageFailed = new Promise((_, reject) => {
    const fail = (problem) => {
      problems.push(problem);
      reject(PAGE_FAILED);
    };
    page.on('pageerror', (error) => fail(`page error: ${error?.stack ?? error}`));
    page.on('error', (error) => fail(`page crashed: ${error.message}`));
  });
  pageFailed.catch(() => {});

  await page.goto(`http://127.0.0.1:${port}/?${query.replace(/^\?/, '')}`);
  await Promise.race([page.waitForFunction('window.__ready === true', { timeout: READY_TIMEOUT_MS }), pageFailed]);
  await page.screenshot({ path: out });
  // This round trip also delivers any error events the page raised during the screenshot.
  console.log(JSON.stringify(await page.evaluate('window.__stats')));
} catch (error) {
  if (error !== PAGE_FAILED) problems.push(`shot failed: ${error.stack ?? error}`);
} finally {
  // Now and then a close never settles although Chrome is gone, so shutting down gets a deadline.
  const closed = Promise.allSettled([browser?.close(), server?.close()]);
  await Promise.race([closed, new Promise((done) => setTimeout(done, CLOSE_TIMEOUT_MS))]);
  browser?.process()?.kill('SIGKILL');
}

if (problems.length > 0) console.error(problems.join('\n'));
process.exit(problems.length > 0 ? 1 : 0);
