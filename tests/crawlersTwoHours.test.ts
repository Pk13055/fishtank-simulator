// Two hours of the snail's life at several seeds: slow, so it runs only when asked for:
// `npm run test:long`, or `LONG=1 npx vitest run tests/crawlersTwoHours.test.ts`.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { describe, expect, test } from 'vitest';
import { bedHeight } from '../src/sim/bed';
import { createCrawlers, SNAIL_LENGTH, STAR_ACROSS } from '../src/sim/crawlers';
import { isInStone } from '../src/sim/footprint';
import { layoutDecor, layoutReef, layoutRocks, reefObstacles } from '../src/sim/layout';
import { createSight, isHidden } from '../src/sim/paneGlass';
import { createRng } from '../src/sim/rng';
import { TANK } from '../src/sim/tank';
import { rotate } from '../src/sim/turn';
import { windowOnPane } from '../src/sim/windowGeometry';

const d = TANK;
const decor = layoutDecor();
const reef = reefObstacles(layoutReef(), layoutRocks(), d);
const sight = createSight(d, decor, reef);
const window = windowOnPane(d);
const props = decor.filter((p) => p.id !== 'plant' && p.id !== 'coral');
const DT = 1 / 60;

/** The shell's vertices as built, in the model's units, and how far they come down as it draws in. */
async function shellVertices(): Promise<{ points: number[][]; drop: number }> {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const document = await io.read('public/assets/snail.glb');
  const points: number[][] = [];
  let drop = 0;
  for (const node of document.getRoot().listNodes()) {
    drop = (node.getExtras().shellRim as number | undefined) ?? drop;
    if (node.getName() !== 'snail_shell') continue;
    const m = node.getWorldMatrix();
    const position = node.getMesh()!.listPrimitives()[0]!.getAttribute('POSITION')!;
    for (let i = 0; i < position.getCount(); i++) {
      const [x, y, z] = position.getElement(i, [0, 0, 0]);
      points.push([0, 1, 2].map((r) => m[r]! * x! + m[r + 4]! * y! + m[r + 8]! * z! + m[r + 12]!));
    }
  }
  return { points, drop };
}

describe.runIf(process.env.LONG)('two hours of the snail', () => {
  /** What is asked of the seeds taken together: one alone strays further. */
  const all: { seenFalls: number; meanGap: number; side: number; hidden: number }[] = [];

  // 5 is the game's own seed.
  test.each([1, 3, 5, 7, 11, 23, 42])('seed %i', async (seed) => {
    const shell = await shellVertices();
    const crawlers = createCrawlers(d, decor, reef, createRng(seed));
    const { snail, previous, centre } = crawlers;
    const falls: number[] = [];
    const seenShares: number[] = [];
    let samples = 0, seen = 0;
    let returns = 0;
    let left = Infinity, right = -Infinity;
    let side = 0, inWindow = 0, crawling = 0, hidden = 0;
    let deepestAt = '';
    /** Times the shell's outline was looked at off the glass, and of those, times a point of it was in stone. */
    let outlines = 0, outlinesInStone = 0;
    let nearestStar = Infinity;
    let deepest = 0, throughGlass = 0, inStone = 0;
    let longestAt = '';
    let longestStep = 0, stepSeconds = 0, worstStep = 0;
    let last = snail.mode;
    for (let i = 1; i <= 7200 * 60; i++) {
      const before = performance.now();
      crawlers.step(DT);
      const took = performance.now() - before;
      stepSeconds += took;
      worstStep = Math.max(worstStep, took);
      const mode = snail.mode;
      if (mode === 'slip' && last !== 'slip') falls.push(i * DT);
      if (mode === 'crawl' && last === 'mount') returns++;
      if (last === 'rest' && mode !== 'rest') {
        seenShares.push(seen / samples);
        samples = seen = 0;
      }
      const stepped = Math.hypot(snail.x - previous.snail.x, snail.y - previous.snail.y, snail.z - previous.snail.z);
      if (stepped > longestStep) {
        longestStep = stepped;
        longestAt = `${last}>${mode} ${(i * DT).toFixed(1)}`;
      }
      // The tumble: slipping and falling, not lying where it lands.
      if ((mode === 'slip' || mode === 'fall') && i % 6 === 0) {
        samples++;
        if (!isHidden(sight, centre.x, centre.y + 0.006, centre.z, 0) && Math.abs(centre.x) <= sight.halfWidthAt(centre.z) &&
          centre.y < sight.topAt(centre.z)) seen++;
      }
      if (mode === 'crawl') {
        if (i % 60 === 0) {
          crawling++;
          if (isHidden(sight, snail.x, snail.y, snail.z, 0)) hidden++;
        }
        if (snail.pane === 'back') {
          left = Math.min(left, snail.x);
          right = Math.max(right, snail.x);
          if (snail.x > window.left && snail.x < window.right && snail.y > window.bottom) inWindow++;
        } else side++;
      } else if (i % 30 === 0) {
        for (const p of props) if (isInStone(p, d, centre.x, centre.y, centre.z)) inStone++;
        let touching = false;
        for (const [x, y, z] of shell.points) {
          const at = rotate(snail, x! * SNAIL_LENGTH, (y! - snail.tuck * shell.drop) * SNAIL_LENGTH, z! * SNAIL_LENGTH);
          const px = snail.x + at.x, py = snail.y + at.y, pz = snail.z + at.z;
          const under = bedHeight(px, pz, d, decor) - py;
          if (under > deepest) {
            deepest = under;
            deepestAt = `${mode} ${(i * DT).toFixed(1)} tuck ${snail.tuck.toFixed(2)}`;
          }
          throughGlass = Math.max(throughGlass, Math.abs(px) - d.width / 2, -d.depth / 2 - pz);
          touching ||= props.some((p) => isInStone(p, d, px, py, pz));
        }
        outlines++;
        if (touching) outlinesInStone++;
      }
      const { star } = crawlers;
      if (snail.pane === star.pane) nearestStar = Math.min(nearestStar, Math.hypot(snail.x - star.x, snail.y - star.y, snail.z - star.z));
      last = mode;
    }
    const gaps = falls.slice(1).map((t, i) => t - falls[i]!);
    const seenFalls = seenShares.filter((share) => share >= 0.6).length / seenShares.length;
    const figures = {
      seed, hidden: hidden / crawling, falls: falls.length, returns, first: falls[0], meanGap: gaps.reduce((a, b) => a + b, 0) / gaps.length,
      longestGap: Math.max(...gaps), seenFalls, left, right, side: side / 60, window: inWindow / 60,
      deepest, deepestAt, throughGlass, inStone, outlinesInStone: outlinesInStone / outlines, nearestStar, longestStep, longestAt, meanStepMs: stepSeconds / (7200 * 60), worstStepMs: worstStep,
    };
    console.log(JSON.stringify(figures, (_, v) => (typeof v === 'number' ? +v.toFixed(4) : v)));
    all.push(figures);
    expect(falls[0]).toBeLessThan(90);
    expect(figures.meanGap).toBeGreaterThan(170);
    expect(figures.meanGap).toBeLessThan(290);
    expect(figures.longestGap).toBeLessThanOrEqual(450);
    expect(returns).toBeGreaterThanOrEqual(falls.length - 1);
    expect(seenFalls).toBeGreaterThan(0.4);
    expect(seenFalls).toBeLessThan(0.95);
    expect(right - left).toBeGreaterThan(0.6);
    expect(figures.window).toBeGreaterThan(10);
    // Parts of the shell may be a millimetre into the gravel's stones or the glass, no more.
    expect(deepest).toBeLessThan(0.0012);
    expect(throughGlass).toBeLessThan(0.0012);
    // The shell's middle never is in a prop's stone; its edge may dip in as it lands or walks close by, which by
    // seed was so for up to a tenth of the looks.
    expect(inStone).toBe(0);
    expect(figures.outlinesInStone).toBeLessThan(0.15);
    // Clear of the star: nearer than this and the two would overlap.
    expect(nearestStar).toBeGreaterThan((SNAIL_LENGTH + STAR_ACROSS) / 2);
    expect(longestStep).toBeLessThan(0.004);
    // The snail's and star's share of the millisecond a step of the simulation may take.
    expect(figures.meanStepMs).toBeLessThan(1);
  });

  test('over all the seeds, about two falls in three are seen and they come every 3 to 4 minutes', () => {
    const mean = (of: (figures: (typeof all)[number]) => number) => all.reduce((sum, one) => sum + of(one), 0) / all.length;
    expect(all.length).toBe(7);
    expect(mean((one) => one.seenFalls)).toBeGreaterThan(0.6);
    expect(mean((one) => one.seenFalls)).toBeLessThan(0.85);
    expect(mean((one) => one.meanGap)).toBeGreaterThan(180);
    expect(mean((one) => one.meanGap)).toBeLessThan(245);
    // The share of its time on the glass behind decor, as it climbs up and as it crosses. It was 0.35 to 0.62 by
    // seed when this was set: much of the back glass low down is behind the volcano and the plants.
    expect(mean((one) => one.hidden)).toBeLessThan(0.6);
    // The side panes are a walk out of its way, so not every two hours takes it there: at 24 seeds it was about
    // two in three, so that of seven it can well be three.
    expect(all.filter((one) => one.side > 10).length).toBeGreaterThanOrEqual(3);
  });
});
