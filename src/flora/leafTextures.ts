// The leaves' colour, outline and relief, painted in code into one atlas, so that no photograph is needed.
// Every column of the atlas is one leaf, root at v = 0: its alpha is the outline, with tears and lobes.
import * as THREE from 'three/webgpu';
import type { PlantSpecies } from '../sim/layout';
import { createRng } from '../sim/rng';

const WIDTH = 1024;
const HEIGHT = 1024;
/** The alpha below which a leaf is cut away. */
export const LEAF_ALPHA_TEST = 0.5;
/** Each further mip level has its alpha raised by this share, or fine leaflets would thin away in the distance. */
const MIP_ALPHA_GAIN = 0.22;
/** Slope of the relief in the normal map per unit of painted height per texel. */
const RELIEF = 1.6;
const SEED = 11;

/** Columns of the atlas, in texels: the first column of each species, the width of one and how many there are. */
const COLUMNS: Record<PlantSpecies, { first: number; width: number; count: number }> = {
  eelgrass: { first: 0, width: 64, count: 4 },
  feather: { first: 256, width: 192, count: 2 },
  red: { first: 640, width: 192, count: 2 },
};

/** The stretch of u that variant `variant` (any whole number) of a species covers, half a texel inside its column. */
export function leafColumn(species: PlantSpecies, variant: number): { left: number; right: number } {
  const { first, width, count } = COLUMNS[species];
  const at = first + (variant % count) * width;
  return { left: (at + 0.5) / WIDTH, right: (at + width - 0.5) / WIDTH };
}

type Rgb = readonly [number, number, number];
/** One texel: sRGB colour, whether it is leaf, and height for the relief. */
type Texel = { r: number; g: number; b: number; inside: boolean; height: number };

const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

function blend(texel: Texel, colour: Rgb, share: number): void {
  texel.r += (colour[0] - texel.r) * share;
  texel.g += (colour[1] - texel.g) * share;
  texel.b += (colour[2] - texel.b) * share;
}

/** Smooth noise, 0 to 1, over the plane. */
function createNoise(random: () => number): (x: number, y: number) => number {
  const lattice = Float32Array.from({ length: 4096 }, () => random());
  const at = (x: number, y: number) => lattice[((x * 73) ^ (y * 179) ^ (x >> 3)) & 4095]!;
  return (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = smooth(0, 1, x - ix), fy = smooth(0, 1, y - iy);
    const low = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * fx;
    const high = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * fx;
    return low + (high - low) * fy;
  };
}

type Noise = ReturnType<typeof createNoise>;
/** Paints the texel at `x`, -1 to 1 across the leaf, and `t`, 0 at its root to 1 at its tip. */
type Painter = (texel: Texel, x: number, t: number, variant: number, noise: Noise) => void;

/** A strap with fine parallel veins, pale at the root, browning and grown over toward an old tip. */
const eelgrass: Painter = (texel, x, t, variant, noise) => {
  const seed = variant * 37;
  const blotch = noise(x * 2 + seed, t * 26);
  blend(texel, [70, 108, 30], 1);
  blend(texel, [128, 156, 48], noise(x * 1.5 + seed, t * 7));
  blend(texel, [52, 84, 30], smooth(0.45, 0.8, noise(x + seed + 9, t * 4)) * 0.7);
  // The sheath at the foot is pale, going on fawn.
  blend(texel, [176, 160, 108], 1 - smooth(0.02, 0.2, t));
  const vein = Math.pow(Math.abs(Math.cos(x * Math.PI * 2.5)), 24);
  const midrib = Math.exp(-x * x * 90);
  blend(texel, [168, 186, 96], (vein * 0.45 + midrib * 0.5) * (0.5 + noise(x * 3, t * 40 + seed)));
  // Fine cross walls between the veins.
  blend(texel, [46, 70, 22], smooth(0.62, 0.85, noise(x * 9 + seed, t * 260)) * 0.35);
  // Old tips and edges go brown; small growths speckle the upper leaf.
  const old = smooth(1.05 - 0.14 * variant, 1.2 - 0.1 * variant, t + (blotch - 0.5) * 0.5 + x * x * 0.08);
  blend(texel, [132, 96, 40], old);
  blend(texel, [74, 46, 24], old * smooth(0.55, 0.8, noise(x * 5, t * 90 + seed)));
  blend(texel, [70, 48, 22], smooth(0.8, 0.95, noise(x * 3 + seed, t * 34)) * 0.6);
  blend(texel, [184, 178, 140], smooth(0.8, 0.92, noise(x * 8 + seed, t * 190)) * smooth(0.45, 0.9, t));
  texel.height = midrib * 1.4 + vein * 0.6 + noise(x * 6, t * 120) * 0.4;

  const ragged = variant === 2;
  const tip = ragged
    ? t < 0.93 + 0.06 * noise(x * 4 + seed, 3) - 0.05 * smooth(0, 1, x)
    : t < 0.95 || x * x + ((t - 0.95) / 0.05) ** 2 < 0.81;
  // Nibbled notches along the edge of some blades.
  const edge = 0.86 - (variant % 2 === 1 ? 0.6 * smooth(0.72, 0.9, noise(seed, t * 22)) * (x > 0 ? 1 : 0) : 0);
  texel.inside = tip && Math.abs(x) < edge;
};

/** A feathery *Caulerpa* frond: a stalk with two close rows of small pointed leaflets that sweep up. */
const feather: Painter = (texel, x, t, variant, noise) => {
  const seed = 101 + variant * 53;
  const side = x < 0 ? 0 : 1;
  const out = Math.abs(x);
  // Leaflets rise from the stalk, curving further up as they go; the two rows are not opposite each other.
  const spacing = 0.026;
  const along = (t - out * (0.035 + 0.03 * out)) / spacing + side * 0.5 * variant;
  const index = Math.floor(along);
  const length = Math.min(1, 0.45 + t * 4) * (1 - smooth(0.8, 1.02, t) * 0.75) * (0.72 + 0.24 * noise(index * 7 + seed, side * 9));
  const reach = out / length;
  const thick = 0.47 * Math.sqrt(Math.max(0, 1 - reach * reach)) * (0.8 + 0.2 * smooth(0, 0.3, reach));
  const fromSpine = Math.abs(along - index - 0.5);
  const stalk = 0.075 * (1.25 - t * 0.7);
  const inStalk = out < stalk && t < 0.97;
  texel.inside = inStalk || (reach < 1 && fromSpine < thick && index >= 2 && t > 0.03);

  blend(texel, [54, 106, 34], 1);
  blend(texel, [104, 152, 44], noise(index * 3 + seed, out * 3));
  blend(texel, [176, 208, 74], smooth(0.55, 1.1, reach * 0.6 + t * 0.55));
  blend(texel, [34, 78, 24], smooth(0.5, 0.85, noise(x * 3 + seed, t * 9)) * 0.75);
  blend(texel, [150, 168, 80], Math.exp(-((fromSpine / 0.09) ** 2)) * 0.5);
  if (inStalk) blend(texel, [118, 126, 44], 0.85);
  blend(texel, [116, 92, 40], smooth(0.8, 0.95, noise(index * 1.7 + seed, side * 3 + out)) * 0.8);
  blend(texel, [30, 56, 18], smooth(0.7, 0.92, noise(x * 30, t * 150 + seed)) * 0.4);
  texel.height = inStalk ? 3 * Math.sqrt(1 - (out / stalk) ** 2) : 2 * Math.max(0, 1 - (fromSpine / 0.47) ** 2);
};

/** A thin red blade on a short stalk, forked and lobed, with a wavy margin and faint branching veins. */
const red: Painter = (texel, x, t, variant, noise) => {
  const seed = 211 + variant * 71;
  const lobes = 0.11 * Math.sin(t * 19 + seed + (x > 0 ? 2 : 0)) + 0.14 * (noise(seed + (x > 0 ? 40 : 0), t * 14) - 0.5);
  const round = Math.sqrt(Math.max(0, 1 - smooth(0.7, 1, t) ** 2));
  const half = (0.12 + 0.8 * smooth(0.04, 0.55, t)) * round * (1 + lobes) + 0.02 * noise(x * 20, t * 80);
  // A fork: a notch from the tip downward, a little off the middle and not straight.
  const forkAt = (variant === 0 ? 0.12 : -0.2) + 0.12 * (noise(seed, t * 6) - 0.5);
  const gap = smooth(variant === 0 ? 0.52 : 0.66, 1, t) * 0.4;
  const hole = noise(x * 6 + seed, t * 16) > 0.89 && t > 0.45;
  texel.inside = Math.abs(x) < half && Math.abs(x - forkAt) > gap && !hole;

  const margin = smooth(0.45, 1, Math.abs(x) / Math.max(half, 0.1));
  blend(texel, variant === 0 ? [132, 40, 48] : [124, 62, 40], 1);
  blend(texel, variant === 0 ? [170, 62, 66] : [158, 88, 46], noise(x * 2 + seed, t * 6));
  blend(texel, [92, 28, 36], smooth(0.4, 0.95, noise(x * 3 + seed, t * 8)) * 0.6);
  blend(texel, [226, 104, 84], margin * smooth(0.35, 1, t) * 0.75);
  // Veins fan out from the stalk.
  const fan = (x / (t * 0.9 + 0.12) + 0.25 * noise(x * 3, t * 9 + seed)) * 2.6;
  const vein = Math.pow(Math.abs(Math.cos(fan * Math.PI)), 18) * (1 - smooth(0.35, 0.95, t));
  const midrib = Math.exp(-((x / (0.07 * (1.1 - t))) ** 2)) * (1 - smooth(0.4, 0.75, t));
  blend(texel, [206, 100, 92], Math.min(1, vein * 0.45 + midrib * 0.8));
  blend(texel, [88, 58, 30], smooth(0.72, 0.9, noise(x * 7 + seed, t * 24)) * smooth(0.5, 1, t));
  blend(texel, [236, 170, 150], smooth(0.82, 0.93, noise(x * 24 + seed, t * 90)) * 0.6);
  blend(texel, [96, 40, 30], 1 - smooth(0.02, 0.16, t));
  texel.height = midrib * 2 + vein * 0.9 + noise(x * 9 + seed, t * 40) * 1.6;
};

const PAINTERS: Record<PlantSpecies, Painter> = { eelgrass, feather, red };

/** The mip chain of an RGBA image, each level a box filter of the one above. */
function mipChain(base: Uint8Array, alphaGain: number): { data: Uint8Array; width: number; height: number }[] {
  const levels = [{ data: base, width: WIDTH, height: HEIGHT }];
  let above = base, width = WIDTH, height = HEIGHT;
  while (width > 1 || height > 1) {
    const w = Math.max(1, width >> 1), h = Math.max(1, height >> 1);
    const plain = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        for (let c = 0; c < 4; c++) {
          const x1 = Math.min(width - 1, 2 * x + 1), y1 = Math.min(height - 1, 2 * y + 1);
          plain[(y * w + x) * 4 + c] =
            (above[(2 * y * width + 2 * x) * 4 + c]! + above[(2 * y * width + x1) * 4 + c]! +
              above[(y1 * width + 2 * x) * 4 + c]! + above[(y1 * width + x1) * 4 + c]!) / 4;
        }
      }
    }
    const data = plain.slice();
    const gain = 1 + alphaGain * levels.length;
    for (let i = 3; i < data.length; i += 4) data[i] = Math.min(255, plain[i]! * gain);
    levels.push({ data, width: w, height: h });
    above = plain;
    width = w;
    height = h;
  }
  return levels;
}

function atlasTexture(data: Uint8Array, alphaGain: number): THREE.DataTexture {
  const map = new THREE.DataTexture(data, WIDTH, HEIGHT);
  // three.js types the levels of a data texture as compressed ones, but takes the same `{ data, width, height }`.
  map.mipmaps = mipChain(data, alphaGain) as THREE.DataTexture['mipmaps'];
  map.generateMipmaps = false;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

/** The colour and normal atlases. The caller disposes of both. */
export function createLeafTextures(): { colour: THREE.DataTexture; normal: THREE.DataTexture } {
  const noise = createNoise(createRng(SEED));
  const colour = new Uint8Array(WIDTH * HEIGHT * 4);
  const heights = new Float32Array(WIDTH * HEIGHT);
  const texel: Texel = { r: 0, g: 0, b: 0, inside: false, height: 0 };
  for (const [species, { first, width, count }] of Object.entries(COLUMNS)) {
    const paint = PAINTERS[species as PlantSpecies];
    for (let variant = 0; variant < count; variant++) {
      for (let row = 0; row < HEIGHT; row++) {
        for (let column = 0; column < width; column++) {
          const at = row * WIDTH + first + variant * width + column;
          paint(texel, ((column + 0.5) / width) * 2 - 1, (row + 0.5) / HEIGHT, variant, noise);
          // Cut texels keep the leaf's colour, so that no dark fringe is filtered into the outline.
          colour.set([texel.r, texel.g, texel.b, texel.inside ? 255 : 0], at * 4);
          heights[at] = texel.height;
        }
      }
    }
  }
  const normal = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const at = y * WIDTH + x;
      const dx = (heights[y * WIDTH + Math.min(WIDTH - 1, x + 1)]! - heights[y * WIDTH + Math.max(0, x - 1)]!) * RELIEF / 2;
      const dy = (heights[Math.min(HEIGHT - 1, y + 1) * WIDTH + x]! - heights[Math.max(0, y - 1) * WIDTH + x]!) * RELIEF / 2;
      const scale = 127 / Math.hypot(dx, dy, 1);
      normal.set([128 - dx * scale, 128 - dy * scale, 128 + scale, 255], at * 4);
    }
  }
  const map = atlasTexture(colour, MIP_ALPHA_GAIN);
  map.colorSpace = THREE.SRGBColorSpace;
  return { colour: map, normal: atlasTexture(normal, 0) };
}
