import { describe, expect, test } from 'vitest';
import { bedHeight } from '../src/sim/bed';
import { createCrawlers, type Crawlers } from '../src/sim/crawlers';
import { isInStone } from '../src/sim/footprint';
import { layoutDecor, layoutReef, layoutRocks, reefObstacles } from '../src/sim/layout';
import { createRng } from '../src/sim/rng';
import { tankDims, viewHalfWidthAt, viewTopAt, NARROWEST_ASPECT, WIDEST_ASPECT } from '../src/sim/tank';
import { isHidden, PANES, sightBlockers } from '../src/sim/paneGlass';
import { rotate } from '../src/sim/turn';

const d = tankDims(130);
const decor = layoutDecor(130);
const reef = reefObstacles(layoutReef(130), layoutRocks(130), d);
const DT = 1 / 60;

const make = (seed = 3, startFalling = false) => createCrawlers(d, decor, reef, createRng(seed), { startFalling });

/** Runs `seconds` of the simulation, calling `see` after every step with the time. */
function run(crawlers: Crawlers, seconds: number, see: (time: number) => void): void {
  for (let i = 1; i <= Math.round(seconds / DT); i++) {
    crawlers.step(DT);
    see(i * DT);
  }
}

/** How far a point is inside the tank from the nearest pane it may not pass. */
const insideBy = (p: { x: number; z: number }) => Math.min(d.width / 2 - Math.abs(p.x), p.z + d.depth / 2, d.depth / 2 - p.z);

test('both live in the smaller tanks too', () => {
  for (const size of [60, 95] as const) {
    const small = tankDims(size);
    const pieces = reefObstacles(layoutReef(size), layoutRocks(size), small);
    const crawlers = createCrawlers(small, layoutDecor(size), pieces, createRng(3), { startFalling: true });
    run(crawlers, 400, () => {});
    expect(Number.isFinite(crawlers.snail.x + crawlers.snail.qw + crawlers.star.x)).toBe(true);
  }
});

describe('the snail', () => {
  test('falls within the first 90 seconds, then every 2 to 5 minutes, and comes back to the glass every time', () => {
    for (const seed of [1, 3, 11]) {
      const crawlers = make(seed);
      const falls: number[] = [];
      const returns: number[] = [];
      let last = crawlers.snail.mode;
      run(crawlers, 1800, (time) => {
        const mode = crawlers.snail.mode;
        if (mode === 'slip' && last !== 'slip') falls.push(time);
        if (mode === 'crawl' && last === 'mount') returns.push(time);
        last = mode;
      });
      expect(falls[0]).toBeLessThan(90);
      expect(falls.length).toBeGreaterThanOrEqual(5);
      for (let i = 1; i < falls.length; i++) {
        expect(falls[i]! - falls[i - 1]!).toBeGreaterThanOrEqual(120);
        expect(falls[i]! - falls[i - 1]!).toBeLessThanOrEqual(330);
        expect(returns[i - 1]).toBeGreaterThan(falls[i - 1]!);
        expect(returns[i - 1]).toBeLessThan(falls[i]!);
      }
    }
  });

  test('crawls slowly on the back or side glass, high and low, never on the front', () => {
    const crawlers = make();
    const { snail, previous } = crawlers;
    let fastest = 0;
    let travelled = 0;
    run(crawlers, 600, () => {
      if (snail.mode !== 'crawl') return;
      const step = Math.hypot(snail.x - previous.snail.x, snail.y - previous.snail.y, snail.z - previous.snail.z);
      fastest = Math.max(fastest, step / DT);
      travelled += step;
      const pane = PANES[snail.pane!];
      // The sole lies on the pane.
      const off = (snail.x - pane.x(d, 0)) * pane.nx + (snail.z - pane.z(d, 0)) * pane.nz;
      expect(Math.abs(off)).toBeLessThan(1e-6);
    });
    expect(fastest).toBeLessThan(0.0016);
    expect(travelled).toBeGreaterThan(0.15);
  });

  test('stays in the picture at every shape of window, and out from behind the decor on the glass', () => {
    for (const seed of [3, 5]) {
      const crawlers = make(seed);
      const { snail } = crawlers;
      const blockers = sightBlockers(d, decor, reef);
      let hidden = 0;
      let onGlass = 0;
      run(crawlers, 900, (time) => {
        if (Math.round(time / DT) % 60) return;
        expect(Math.abs(snail.x)).toBeLessThanOrEqual(viewHalfWidthAt(d, snail.z, NARROWEST_ASPECT));
        expect(snail.y).toBeLessThan(viewTopAt(d, snail.z, WIDEST_ASPECT));
        if (snail.mode !== 'crawl') return;
        onGlass++;
        if (isHidden(d, blockers, snail.x, snail.y, snail.z, 0)) hidden++;
      });
      expect(hidden / onGlass).toBeLessThan(0.02);
    }
  });

  test('is in view all the way down, where it lands, and mostly while it rights itself and goes back', () => {
    const blockers = sightBlockers(d, decor, reef);
    for (const seed of [1, 3, 11]) {
      const crawlers = make(seed);
      const { snail, centre } = crawlers;
      const seen = { falling: 0, fallingSeen: 0, after: 0, afterSeen: 0 };
      let falls = 0;
      let last = snail.mode;
      run(crawlers, 1800, (time) => {
        if (snail.mode === 'slip' && last !== 'slip') falls++;
        last = snail.mode;
        if (snail.mode === 'crawl' || Math.round(time / DT) % 6) return;
        // The top of its shell, and inside the picture at every shape of window.
        const visible = !isHidden(d, blockers, centre.x, centre.y + 0.006, centre.z, 0)
          && Math.abs(centre.x) <= viewHalfWidthAt(d, centre.z, NARROWEST_ASPECT)
          && centre.y < viewTopAt(d, centre.z, WIDEST_ASPECT);
        if (snail.mode === 'slip' || snail.mode === 'fall' || snail.mode === 'rest') {
          seen.falling++;
          if (visible) seen.fallingSeen++;
        } else {
          seen.after++;
          if (visible) seen.afterSeen++;
        }
      });
      expect(falls).toBeGreaterThanOrEqual(5);
      expect(seen.fallingSeen / seen.falling).toBeGreaterThan(0.95);
      expect(seen.afterSeen / seen.after).toBeGreaterThan(0.8);
    }
  });

  test('falls slowly, turning, lands on the gravel or decor, and never passes through glass, gravel or stone', () => {
    const crawlers = make(3, true);
    const { snail, previous } = crawlers;
    const top = snail.y;
    let sinking = 0;
    let bounced = false;
    let turned = 0;
    let rested = false;
    run(crawlers, 40, () => {
      if (snail.mode === 'fall') {
        sinking = Math.max(sinking, (previous.snail.y - snail.y) / DT);
        if (snail.y > previous.snail.y + 1e-4) bounced = true;
        turned += 2 * Math.acos(Math.min(1, Math.abs(
          snail.qx * previous.snail.qx + snail.qy * previous.snail.qy + snail.qz * previous.snail.qz + snail.qw * previous.snail.qw,
        )));
        expect(snail.tuck).toBeGreaterThan(0.5);
      }
      if (snail.mode === 'rest') rested = true;
      if (snail.mode === 'fall' || snail.mode === 'rest') {
        expect(insideBy(crawlers.centre)).toBeGreaterThan(0);
        expect(crawlers.centre.y).toBeGreaterThan(bedHeight(crawlers.centre.x, crawlers.centre.z, d, decor));
        for (const p of decor) {
          if (p.id !== 'plant' && p.id !== 'coral') expect(isInStone(p, d, crawlers.centre.x, crawlers.centre.y, crawlers.centre.z)).toBe(false);
        }
      }
    });
    expect(top).toBeGreaterThan(0.2);
    expect(sinking).toBeGreaterThan(0.06);
    expect(sinking).toBeLessThan(0.105);
    expect(bounced).toBe(true);
    expect(turned).toBeGreaterThan(1.5);
    expect(rested).toBe(true);
  });

  test('rights itself before it crawls, upright on the gravel', () => {
    const crawlers = make(3, true);
    const { snail } = crawlers;
    const seen: string[] = [];
    run(crawlers, 60, () => {
      if (seen.at(-1) !== snail.mode) {
        seen.push(snail.mode);
        if (snail.mode === 'walk') {
          expect(rotate(snail, 0, 1, 0).y).toBeGreaterThan(0.85);
          expect(snail.tuck).toBe(0);
        }
      }
    });
    expect(seen.slice(0, 6)).toEqual(['slip', 'fall', 'rest', 'emerge', 'right', 'walk']);
  });

  test('moves without jumps, position and turn, through a whole fall and climb', () => {
    const crawlers = make(3, true);
    const { snail, previous } = crawlers;
    run(crawlers, 240, () => {
      const step = Math.hypot(snail.x - previous.snail.x, snail.y - previous.snail.y, snail.z - previous.snail.z);
      expect(step).toBeLessThan(0.004);
      const dot = snail.qx * previous.snail.qx + snail.qy * previous.snail.qy + snail.qz * previous.snail.qz + snail.qw * previous.snail.qw;
      expect(2 * Math.acos(Math.min(1, Math.abs(dot)))).toBeLessThan(0.12);
      expect(Math.hypot(snail.qx, snail.qy, snail.qz, snail.qw)).toBeCloseTo(1, 6);
    });
  });

  test('leaves a trail on the glass that is gone after a minute or so', () => {
    const crawlers = make();
    run(crawlers, 20, () => {});
    expect(crawlers.trail.filter((mark) => mark.strength > 0).length).toBeGreaterThan(2);
    for (const mark of crawlers.trail) if (mark.strength > 0) expect(mark.age).toBeLessThan(90);
  });

  test('is the same every time for the same seed', () => {
    const a = make(7), b = make(7);
    run(a, 200, () => {});
    run(b, 200, () => {});
    expect(a.snail).toEqual(b.snail);
    expect(a.star).toEqual(b.star);
  });
});

describe('the bat star', () => {
  test('keeps to the glass, creeps about a centimetre a minute, never falls and curls its arms', () => {
    for (const seed of [1, 3]) {
      const crawlers = make(seed);
      const { star, previous } = crawlers;
      const blockers = sightBlockers(d, decor, reef);
      let travelled = 0;
      let curled = 0;
      let turned = 0;
      run(crawlers, 900, (time) => {
        const step = Math.hypot(star.x - previous.star.x, star.y - previous.star.y, star.z - previous.star.z);
        expect(step / DT).toBeLessThan(0.0004);
        travelled += step;
        turned += Math.abs(star.angle - previous.star.angle);
        curled = Math.max(curled, ...star.curl);
        if (Math.round(time / DT) % 60) return;
        const pane = PANES[star.pane];
        expect(Math.abs((star.x - pane.x(d, 0)) * pane.nx + (star.z - pane.z(d, 0)) * pane.nz)).toBeLessThan(1e-6);
        expect(Math.abs(star.x)).toBeLessThanOrEqual(viewHalfWidthAt(d, star.z, NARROWEST_ASPECT));
        expect(star.y).toBeGreaterThan(bedHeight(star.x, star.z, d, decor) + 0.03);
        expect(star.y).toBeLessThan(viewTopAt(d, star.z, WIDEST_ASPECT));
        expect(isHidden(d, blockers, star.x, star.y, star.z, 0)).toBe(false);
      });
      expect(travelled).toBeGreaterThan(0.04);
      expect(travelled).toBeLessThan(0.2);
      expect(turned).toBeGreaterThan(0.3);
      expect(curled).toBeGreaterThan(0.5);
    }
  });
});
