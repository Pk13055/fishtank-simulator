// Screenshot tool: node scripts/shot.mjs <out.png> "<query>"
// Serves the game with Vite, renders it in headless Chrome Beta (its own temporary profile),
// prints window.__stats and exits 1 on any console warning or error.
import { mkdir, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

const CHROME = '/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta';
const WIDTH = 1920;
const HEIGHT = 1080;
const READY_TIMEOUT_MS = 60_000;

const [out, query = ''] = process.argv.slice(2);
if (!out) {
  console.error('usage: node scripts/shot.mjs <out.png> "<query>"');
  process.exit(2);
}

const problems = [];

let server;
let browser;
try {
  // A failed run must not leave an older picture behind to be mistaken for this one.
  await rm(out, { force: true });
  await mkdir(dirname(resolve(out)), { recursive: true });

  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    logLevel: 'warn',
    // The page's console is read through Puppeteer, so Vite must not wrap and forward it.
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null, forwardConsole: false },
  });
  await server.listen();
  const { port } = server.httpServer.address();

  browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--enable-unsafe-webgpu'],
    defaultViewport: { width: WIDTH, height: HEIGHT },
  });
  const page = await browser.newPage();
  page.on('console', (message) => {
    const type = message.type();
    if (type === 'warn' || type === 'error' || type === 'assert') {
      problems.push(`console ${type}: ${message.text()} ${message.location().url ?? ''}`.trim());
    }
  });
  // An uncaught error means the page will never be ready, so stop waiting at once.
  const uncaught = new Promise((_, reject) => page.on('pageerror', reject));
  uncaught.catch(() => {});
  page.on('error', (error) => problems.push(`page crashed: ${error.message}`));

  await page.goto(`http://127.0.0.1:${port}/?${query.replace(/^\?/, '')}`);
  await Promise.race([page.waitForFunction('window.__ready === true', { timeout: READY_TIMEOUT_MS }), uncaught]);
  await page.screenshot({ path: out });
  console.log(JSON.stringify(await page.evaluate('window.__stats')));
} catch (error) {
  problems.push(`shot failed: ${error.stack ?? error}`);
} finally {
  try {
    await browser?.close();
  } finally {
    await server?.close();
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
}
