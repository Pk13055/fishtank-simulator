// The treetops outside the window, painted once as a lens focused far nearer would see them: overlapping soft
// discs that build masses of light and shade, with round glints of sky between the leaves.
import * as THREE from 'three/webgpu';
import { createRng } from '../sim/rng';
import { HALF_WIDTH } from '../sim/windowGeometry';

/**
 * The part of the wall the picture covers, in metres from the middle of the window: somewhat more than its
 * opening is wide, from below its foot to above the tallest crown.
 */
export const TREELINE_LEFT = -HALF_WIDTH - 0.1;
export const TREELINE_WIDTH = 2 * (HALF_WIDTH + 0.1);
export const TREELINE_BOTTOM = -0.34;
export const TREELINE_HEIGHT = 0.42;
const COLUMNS = 768;
const ROWS = 224;
const SEED = 5;

/**
 * A row of trees: the height of the hedge they stand in, how many crowns rise out of it and how far, and how many
 * discs of which radius make them.
 */
type Row = { hedge: number; crowns: number; rise: number; discs: number; radius: readonly [number, number] };
const FAR: Row = { hedge: -0.16, crowns: 7, rise: 0.15, discs: 420, radius: [0.024, 0.05] };
const NEAR: Row = { hedge: -0.225, crowns: 5, rise: 0.14, discs: 380, radius: [0.02, 0.045] };
/** How strongly one disc covers what is behind it, and the share of its radius that is its soft rim. */
const DISC_COVER = 0.55;
const DISC_RIM = 0.8;
/** The round glints of sky among the near leaves: how many, their radius and their strength at most. */
const GLINTS = 30;
const GLINT_RADIUS = [0.01, 0.024] as const;
const GLINT_STRENGTH = 0.45;

/**
 * Red: how much the far row covers. Green: the near row. Blue: how light the near leaves are, 0 to 1. Alpha:
 * the glints.
 */
export function createTreeline(): THREE.DataTexture {
  const random = createRng(SEED);
  const between = ([from, to]: readonly [number, number]) => from + (to - from) * random();
  const far = new Float32Array(COLUMNS * ROWS);
  const near = new Float32Array(COLUMNS * ROWS);
  const light = new Float32Array(COLUMNS * ROWS).fill(0.3);
  const glints = new Float32Array(COLUMNS * ROWS);

  /** Calls `paint` for each texel of a soft disc with how much of it the disc covers, 0 to 1. */
  const disc = (x: number, y: number, radius: number, rim: number, paint: (texel: number, cover: number) => void) => {
    const column = (at: number) => ((at - TREELINE_LEFT) / TREELINE_WIDTH) * COLUMNS;
    const row = (at: number) => ((at - TREELINE_BOTTOM) / TREELINE_HEIGHT) * ROWS;
    for (let j = Math.max(0, Math.floor(row(y - radius))); j < Math.min(ROWS, row(y + radius)); j++) {
      for (let i = Math.max(0, Math.floor(column(x - radius))); i < Math.min(COLUMNS, column(x + radius)); i++) {
        const dx = TREELINE_LEFT + ((i + 0.5) / COLUMNS) * TREELINE_WIDTH - x;
        const dy = TREELINE_BOTTOM + ((j + 0.5) / ROWS) * TREELINE_HEIGHT - y;
        const cover = 1 - THREE.MathUtils.smoothstep(Math.hypot(dx, dy), radius * (1 - rim), radius);
        if (cover > 0) paint(j * COLUMNS + i, cover);
      }
    }
  };

  /** Paints a row of trees into `cover`, and returns the height of its outline at x. */
  const paintRow = (row: Row, cover: Float32Array, shade: Float32Array | null) => {
    const crowns = Array.from({ length: row.crowns }, (_, i) => ({
      x: TREELINE_LEFT + ((i + 0.2 + 0.6 * random()) / row.crowns) * TREELINE_WIDTH,
      rise: row.rise * (0.35 + 0.65 * random()),
      half: 0.06 + 0.08 * random(),
    }));
    const outline = (x: number) =>
      row.hedge + Math.max(0, ...crowns.map((c) => c.rise * Math.sqrt(Math.max(0, 1 - ((x - c.x) / c.half) ** 2))));
    // A solid foot, so that no leaf stands free of the rest.
    // The outline depends on the column alone: once for each, and not for every texel.
    const tops = Float64Array.from({ length: COLUMNS }, (_, i) => outline(TREELINE_LEFT + ((i + 0.5) / COLUMNS) * TREELINE_WIDTH));
    for (let j = 0; j < ROWS; j++) {
      const y = TREELINE_BOTTOM + ((j + 0.5) / ROWS) * TREELINE_HEIGHT;
      for (let i = 0; i < COLUMNS; i++) {
        cover[j * COLUMNS + i] = 1 - THREE.MathUtils.smoothstep(y, tops[i]! - 0.08, tops[i]! - 0.015);
      }
    }
    for (let n = 0; n < row.discs; n++) {
      const x = TREELINE_LEFT + random() * TREELINE_WIDTH;
      const radius = between(row.radius);
      const top = outline(x) - radius * 0.5;
      const depth = random();
      const y = top - depth * Math.max(0, top - TREELINE_BOTTOM);
      // Leaves near the top of a crown catch the sky; deep ones are mostly in shade.
      const lightness = Math.min(1, Math.max(0, 1 - depth * 1.3 + (random() - 0.5) * 0.9));
      disc(x, y, radius, DISC_RIM, (texel, part) => {
        const alpha = part * DISC_COVER;
        cover[texel] = cover[texel]! + alpha * (1 - cover[texel]!);
        if (shade) shade[texel] = shade[texel]! + (lightness - shade[texel]!) * alpha;
      });
    }
    return outline;
  };

  paintRow(FAR, far, null);
  const outline = paintRow(NEAR, near, light);
  for (let n = 0; n < GLINTS; n++) {
    const x = TREELINE_LEFT + random() * TREELINE_WIDTH;
    const radius = between(GLINT_RADIUS);
    // Mostly just under the crowns, where the sky shows through.
    const y = outline(x) - radius - 0.09 * random() ** 2;
    const strength = GLINT_STRENGTH * (0.3 + 0.7 * random());
    disc(x, y, radius, 0.45, (texel, part) => {
      glints[texel] = Math.min(1, glints[texel]! + part * strength);
    });
  }

  const data = new Uint8Array(COLUMNS * ROWS * 4);
  for (let texel = 0; texel < COLUMNS * ROWS; texel++) {
    data[texel * 4] = Math.round(far[texel]! * 255);
    data[texel * 4 + 1] = Math.round(near[texel]! * 255);
    data[texel * 4 + 2] = Math.round(light[texel]! * 255);
    data[texel * 4 + 3] = Math.round(glints[texel]! * 255);
  }
  const treeline = new THREE.DataTexture(data, COLUMNS, ROWS);
  treeline.magFilter = THREE.LinearFilter;
  treeline.minFilter = THREE.LinearFilter;
  treeline.needsUpdate = true;
  return treeline;
}
