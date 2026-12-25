// The lens at the rim of the closed bubble: an SVG filter for `backdrop-filter` that bends what lies behind the
// rim toward the middle. `controls.css` names it.

/** The closed bubble's width and height, px; `controls.css` has the same. */
const SIZE = 48;
/** The share of the radius that is flat, without a bend. */
const FLAT = 0.45;
/** Twice the furthest the backdrop is bent, px. */
const BEND = 22;

const SVG = 'http://www.w3.org/2000/svg';

/** The displacement map: red and green say how far to the side and down each pixel is taken from. */
function lensMap(): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext('2d');
  if (!context) return null;
  const image = context.createImageData(SIZE, SIZE);
  const radius = SIZE / 2;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = x + 0.5 - radius;
      const dy = y + 0.5 - radius;
      const distance = Math.hypot(dx, dy);
      const edge = Math.min(1, Math.max(0, (distance / radius - FLAT) / (1 - FLAT)));
      const bend = (edge * edge * 127) / distance;
      image.data.set([128 - dx * bend, 128 - dy * bend, 128, 255], (y * SIZE + x) * 4);
    }
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

/**
 * The filter, or null where `backdrop-filter` cannot use one. Only Chromium draws an SVG filter there; Safari and
 * Firefox accept the `url()` and draw nothing, so the engine has to be asked and not `CSS.supports`.
 */
export function createLensFilter(): SVGSVGElement | null {
  const brands = (navigator as { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands;
  if (!brands?.some(({ brand }) => brand === 'Chromium')) return null;
  const map = lensMap();
  if (!map) return null;

  const set = (element: Element, attributes: Record<string, string | number>) => {
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
    return element;
  };
  const box = { x: 0, y: 0, width: SIZE, height: SIZE };
  const svg = set(document.createElementNS(SVG, 'svg'), { class: 'fc-defs', 'aria-hidden': 'true' }) as SVGSVGElement;
  const filter = set(document.createElementNS(SVG, 'filter'), {
    id: 'fc-lens',
    filterUnits: 'userSpaceOnUse',
    // The map's middle grey means no bend only if it is not turned to linear light first.
    'color-interpolation-filters': 'sRGB',
    ...box,
  });
  filter.append(
    set(document.createElementNS(SVG, 'feImage'), { href: map, result: 'map', ...box }),
    set(document.createElementNS(SVG, 'feDisplacementMap'), {
      in: 'SourceGraphic',
      in2: 'map',
      scale: BEND,
      xChannelSelector: 'R',
      yChannelSelector: 'G',
    }),
  );
  svg.append(filter);
  return svg;
}
