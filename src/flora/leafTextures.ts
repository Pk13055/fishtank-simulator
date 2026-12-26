// The leaves' colour, outline and relief, painted in code into one atlas, so that no photograph is needed.
// Every column of the atlas is one leaf, root at v = 0: its alpha is the outline, with tears and branches.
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

/** A strap with fine parallel veins, from a dull brown sheath, browning and grown over toward an old tip. */
const eelgrass: Painter = (texel, x, t, variant, noise) => {
  const seed = variant * 37;
  const blotch = noise(x * 2 + seed, t * 26);
  blend(texel, [70, 108, 30], 1);
  blend(texel, [128, 156, 48], noise(x * 1.5 + seed, t * 7));
  blend(texel, [52, 84, 30], smooth(0.45, 0.8, noise(x + seed + 9, t * 4)) * 0.7);
  // The sheath at the foot is a dull brown, unevenly high from blade to blade.
  blend(texel, [78, 66, 36], 1 - smooth(0.04, 0.16 + 0.06 * variant, t + 0.1 * (noise(x + seed, 5) - 0.5)));
  const vein = Math.pow(Math.abs(Math.cos(x * Math.PI * 2.5)), 24);
  const midrib = Math.exp(-x * x * 90);
  blend(texel, [168, 186, 96], (vein * 0.45 + midrib * 0.5) * (0.5 + noise(x * 3, t * 40 + seed)));
  // Fine cross walls between the veins.
  blend(texel, [46, 70, 22], smooth(0.62, 0.85, noise(x * 9 + seed, t * 260)) * 0.35);
  // Old tips and edges go brown; small growths speckle the upper leaf.
  const old = smooth(1.12 - 0.1 * variant, 1.3 - 0.08 * variant, t + (blotch - 0.5) * 0.5 + x * x * 0.08);
  blend(texel, [132, 96, 40], old);
  blend(texel, [74, 46, 24], old * smooth(0.55, 0.8, noise(x * 5, t * 90 + seed)));
  blend(texel, [70, 48, 22], smooth(0.84, 0.97, noise(x * 3 + seed, t * 34)) * 0.4);
  blend(texel, [184, 178, 140], smooth(0.8, 0.92, noise(x * 8 + seed, t * 190)) * smooth(0.45, 0.9, t));
  texel.height = midrib * 1.4 + vein * 0.6 + noise(x * 6, t * 120) * 0.4;

  // The blade draws in to a rounded point; one variant has lost its tip.
  const point = Math.sqrt(Math.max(0, 1 - Math.max(0, (t - 0.82) / 0.18) ** 2));
  const tip = variant === 2 ? t < 0.91 + 0.05 * noise(x * 4 + seed, 3) - 0.04 * smooth(0, 1, x) : true;
  // Nibbled notches along the edge of some blades.
  const edge = 0.86 - (variant % 2 === 1 ? 0.6 * smooth(0.72, 0.9, noise(seed, t * 22)) * (x > 0 ? 1 : 0) : 0);
  texel.inside = tip && Math.abs(x) < edge * (variant === 2 ? 1 : point);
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

/** A piece of a red alga's branch, in units of the spray's length: from and to, and its radius at each end. */
type Branch = { x0: number; y0: number; x1: number; y1: number; r0: number; r1: number };

/** Half the width of a red alga's spray, as a share of its length. */
const SPRAY_HALF_WIDTH = 0.4;

/** A spray of forking branches from a short stalk, as *Gracilaria* grows. */
function growSpray(random: () => number): Branch[] {
  const branches: Branch[] = [];
  const between = (low: number, high: number) => low + (high - low) * random();
  /** Grows from (x, y) at `angle` from upright, then forks `forks` more times. */
  const grow = (x: number, y: number, angle: number, radius: number, forks: number) => {
    const length = between(0.1, 0.2);
    // In two halves, so that a branch is not dead straight.
    for (let half = 0; half < 2; half++) {
      angle += between(-0.25, 0.25);
      const x1 = x + (Math.sin(angle) * length) / 2;
      const y1 = y + (Math.cos(angle) * length) / 2;
      // A branch ends where it would leave the spray's rounded outline, a little unevenly.
      if (Math.hypot(x1 / (SPRAY_HALF_WIDTH * 0.92), (y1 - 0.45) / 0.53) > between(0.85, 1)) return;
      branches.push({ x0: x, y0: y, x1, y1, r0: radius, r1: radius * 0.9 });
      x = x1;
      y = y1;
      radius *= 0.9;
    }
    if (forks === 0) return;
    const spread = between(0.3, 0.6);
    grow(x, y, angle - spread, radius, forks - 1);
    // Now and then one side of a fork stays short.
    grow(x, y, angle + spread, radius, random() < 0.25 ? 0 : forks - 1);
  };
  for (const lean of [-0.6, 0.05, 0.65]) grow(0, 0.02, lean + between(-0.15, 0.15), 0.027, 4);
  return branches;
}

/** How deep inside a branch each texel of a red column lies: 0 outside, up to 1 on a branch's midline. */
function drawSpray(branches: readonly Branch[], width: number): Float32Array {
  const field = new Float32Array(width * HEIGHT);
  const columnOf = (x: number) => ((x / SPRAY_HALF_WIDTH + 1) / 2) * width;
  for (const { x0, y0, x1, y1, r0, r1 } of branches) {
    const reach = Math.max(r0, r1);
    const dx = x1 - x0, dy = y1 - y0, squared = dx * dx + dy * dy || 1;
    const lastRow = Math.min(HEIGHT - 1, Math.ceil((Math.max(y0, y1) + reach) * HEIGHT));
    const lastColumn = Math.min(width - 1, Math.ceil(columnOf(Math.max(x0, x1) + reach)));
    for (let row = Math.max(0, Math.floor((Math.min(y0, y1) - reach) * HEIGHT)); row <= lastRow; row++) {
      for (let column = Math.max(0, Math.floor(columnOf(Math.min(x0, x1) - reach))); column <= lastColumn; column++) {
        const x = (((column + 0.5) / width) * 2 - 1) * SPRAY_HALF_WIDTH, y = (row + 0.5) / HEIGHT;
        const along = THREE.MathUtils.clamp(((x - x0) * dx + (y - y0) * dy) / squared, 0, 1);
        const depth = 1 - Math.hypot(x - x0 - dx * along, y - y0 - dy * along) / (r0 + (r1 - r0) * along);
        const at = row * width + column;
        if (depth > field[at]!) field[at] = depth;
      }
    }
  }
  return field;
}

/** A finely branched red alga: wine at the foot, going to a dusty rose or rust at the tips. */
function paintRed(): Painter {
  const width = COLUMNS.red.width;
  const sprays = Array.from({ length: COLUMNS.red.count }, (_, variant) => drawSpray(growSpray(createRng(SEED + 1 + variant)), width));
  return (texel, x, t, variant, noise) => {
    const seed = 211 + variant * 71;
    const depth = sprays[variant]![Math.floor(t * HEIGHT) * width + Math.floor(((x + 1) / 2) * width)]!;
    texel.inside = depth > 0;
    blend(texel, variant === 0 ? [142, 56, 66] : [144, 74, 50], 1);
    blend(texel, variant === 0 ? [188, 106, 94] : [182, 122, 76], smooth(0.35, 1, t + 0.3 * (noise(x * 3 + seed, t * 8) - 0.5)));
    blend(texel, [96, 36, 46], smooth(0.45, 0.9, noise(x * 4 + seed, t * 13)) * 0.5);
    blend(texel, [76, 30, 34], 1 - smooth(0.05, 0.45, t));
    // A round branch: its rim is darker than its midline.
    blend(texel, [66, 24, 32], (1 - smooth(0, 0.6, depth)) * 0.45);
    // A few small knots, gathered in patches.
    const patch = smooth(0.65, 0.82, noise(x * 1.5 + seed + 7, t * 6));
    blend(texel, [182, 128, 104], smooth(0.9, 0.97, noise(x * 11 + seed, t * 41)) * patch * 0.5);
    texel.height = Math.sqrt(Math.max(0, depth)) * 2.5;
  };
}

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

export type LeafTextures = { colour: THREE.DataTexture; normal: THREE.DataTexture };

/** The colour and normal atlases. Painting them takes a while, so the page does it once, as it loads a model. */
export function createLeafTextures(): LeafTextures {
  const noise = createNoise(createRng(SEED));
  const colour = new Uint8Array(WIDTH * HEIGHT * 4);
  const heights = new Float32Array(WIDTH * HEIGHT);
  const texel: Texel = { r: 0, g: 0, b: 0, inside: false, height: 0 };
  const painters: Record<PlantSpecies, Painter> = { eelgrass, feather, red: paintRed() };
  for (const [species, { first, width, count }] of Object.entries(COLUMNS)) {
    const paint = painters[species as PlantSpecies];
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
