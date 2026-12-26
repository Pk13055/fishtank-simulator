// The blur of the light shafts, whose buffer's size follows the scene's scale: it has to stay as wide on screen,
// and still take out the march's dither. Its taps read between two texels to take both at once, so they cannot
// just be moved apart or together: at a step of 0.8 texels a third of the dither came through, as fine stripes in
// the beams. Instead its width in texels follows the scale, and the taps are worked out anew.
import { uniform } from 'three/tsl';
import * as THREE from 'three/webgpu';

/** One weight for the texel itself, and one for each pair of taps, `offset` texels to either side. */
export type BlurTaps = { centre: number; taps: { offset: number; weight: number }[] };

/**
 * The taps of three.js's gaussian blur of `radius`, for a buffer at `spread` of its full size, 0.5 to 1. At 1 they
 * are its own.
 */
export function blurTaps(radius: number, spread: number): BlurTaps {
  const count = 3 + 2 * radius;
  const sigma = (count / 3) * spread;
  const weights = Array.from({ length: count }, (_, i) => Math.exp((-0.5 * i * i) / (sigma * sigma)));
  const sum = weights.reduce((all, one, i) => all + (i ? 2 * one : one), 0);
  const taps: BlurTaps['taps'] = [];
  for (let i = 1; i < count; i += 2) {
    const weight = weights[i]! + weights[i + 1]!;
    taps.push({ offset: i + weights[i + 1]! / weight, weight: weight / sum });
  }
  return { centre: weights[0]! / sum, taps };
}

/** The private members of `GaussianBlurNode` changed here; three.js is pinned, and a test watches for a change. */
type Blur = {
  sigma: number;
  _getCoefficients(count: number): THREE.Node<'float'>[];
  _getTaps(): { offset: THREE.Node<'float'>; weight: THREE.Node<'float'> }[];
};

/**
 * Lets the returned function set the scale of what `blur` blurs. Call before the blur is first built; setting the
 * scale compiles nothing.
 */
export function spreadBlur(blur: object): (spread: number) => void {
  const node = blur as Blur;
  const full = blurTaps(node.sigma, 1);
  const centre = uniform(full.centre);
  const taps = full.taps.map(({ offset, weight }) => ({ offset: uniform(offset), weight: uniform(weight) }));
  node._getCoefficients = () => [centre];
  node._getTaps = () => taps;
  return (spread) => {
    const next = blurTaps(node.sigma, spread);
    centre.value = next.centre;
    next.taps.forEach(({ offset, weight }, i) => {
      taps[i]!.offset.value = offset;
      taps[i]!.weight.value = weight;
    });
  };
}
