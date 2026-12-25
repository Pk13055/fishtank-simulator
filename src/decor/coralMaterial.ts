// The living surface of the reef. The scans are bleached skeletons, so the colour is made here: from the baked
// "paint" map (the scan's own shading and how open each point is, see `tools/blender/corals.py`), a palette per
// piece and a mask of the growing tips.
import {
  attribute,
  color,
  float,
  fwidth,
  mix,
  mx_noise_float,
  mx_worley_noise_float,
  normalWorld,
  positionGeometry,
  positionWorld,
  renderGroup,
  saturation,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { addedLightLevel, letLightThrough, tankBounce, THIN_SHADOW_OFFSET } from '../fish/fishMaterial';
import type { Sway } from '../flora/sway';
import type { ReefModel } from '../sim/layout';
import { vividness } from '../scene/vividness';
import type { WaterTint } from '../water/waterTint';

/** A living colouring: in the hollows, on the flesh, at the growing tips, and what glows faintly in the evening. */
type Palette = { valley: number; flesh: number; tip: number; glow: number };

/** The colourings a piece's `tint` chooses between: muted browns, greens and creams lead. */
export const CORAL_PALETTES: Record<ReefModel | 'rubble', readonly Palette[]> = {
  brain: [
    { valley: 0x7c8c5c, flesh: 0x9c885c, tip: 0xc4b080, glow: 0x2c9c46 },
    { valley: 0x747e50, flesh: 0x8d6c44, tip: 0xb49868, glow: 0x3aa050 },
  ],
  star: [
    { valley: 0x6f8c5a, flesh: 0x8f6a46, tip: 0xbc9a70, glow: 0x35b060 },
    { valley: 0x848a58, flesh: 0x84583a, tip: 0xb08a62, glow: 0x6a9030 },
  ],
  bush: [
    { valley: 0x6e4a3c, flesh: 0xb08a6c, tip: 0xf2dce6, glow: 0x8a5a90 },
    { valley: 0x6a3048, flesh: 0xb4667c, tip: 0xf4ccd4, glow: 0xa04870 },
  ],
  staghorn: [
    { valley: 0x4a3822, flesh: 0x97784a, tip: 0xc4b0e4, glow: 0x6a58b0 },
    { valley: 0x3c4428, flesh: 0x7e8048, tip: 0xeee4bc, glow: 0x58a048 },
  ],
  table: [{ valley: 0x4c3414, flesh: 0xac8236, tip: 0xead08c, glow: 0x9a8420 }],
  cauliflower: [
    { valley: 0x4e2844, flesh: 0x94587e, tip: 0xdcaccc, glow: 0x7a3c88 },
    { valley: 0x44482a, flesh: 0x8a8448, tip: 0xd4cc94, glow: 0x5c9c3c },
  ],
  finger: [
    { valley: 0x6a4a1c, flesh: 0xb48a38, tip: 0xf0dc9c, glow: 0xc87820 },
    { valley: 0x40305c, flesh: 0x705c98, tip: 0xccb8e6, glow: 0x6858c0 },
  ],
  leaf: [
    { valley: 0x33481c, flesh: 0x66843a, tip: 0xbccc70, glow: 0x3cb040 },
    { valley: 0x55240f, flesh: 0x9c5228, tip: 0xdc9c62, glow: 0xc86018 },
  ],
  lobe: [
    { valley: 0x55501e, flesh: 0x9a8c40, tip: 0xc0b468, glow: 0x80a028 },
    { valley: 0x4c3a2c, flesh: 0x8c6c50, tip: 0xb89878, glow: 0x608840 },
  ],
  rubble: [
    { valley: 0x6e6654, flesh: 0xa89e88, tip: 0x94687c, glow: 0x000000 },
    { valley: 0x7a765c, flesh: 0xb4ac92, tip: 0x8c9460, glow: 0x000000 },
  ],
  fan: [
    { valley: 0x5c0c0a, flesh: 0xa81e16, tip: 0xd4502c, glow: 0xc02810 },
    { valley: 0x6c200c, flesh: 0xbc4814, tip: 0xe88c34, glow: 0xd05808 },
  ],
  clam: [{ valley: 0x5e4e36, flesh: 0xc0a888, tip: 0x7c7040, glow: 0x000000 }],
};

/** Per-instance colours, each a vec3, in the order of `Palette`. */
export const CORAL_INSTANCE_ATTRIBUTES = ['coralValley', 'coralFlesh', 'coralTip', 'coralGlow'] as const;

/**
 * How far each soft model sways, as a share of a leaf's reach: the fan moves most, stony corals not at all.
 * A swaying model's geometry carries the sway's vertex attributes, which `reef.ts` adds.
 */
export const SWAY_REACH: Partial<Record<ReefModel | 'rubble', number>> = { fan: 0.22, leaf: 0.12 };
export const MANTLE_SWAY_REACH = 0.04;
/** Brightness of the evening fluorescence, as a share of its colour. */
const GLOW = 0.55;
/** Grains of mottling and of polyps per unit of the model, which reaches 1 from its axis. */
const MOTTLE_FREQUENCY = 3.5;
const POLYP_FREQUENCY = 38;
/** Polyp grains per pixel at which their dots begin to fade, and at which they are gone into their mean. */
const POLYPS_SHARP = 0.25;
const POLYPS_GONE = 0.7;
const POLYP_MEAN = 1.06;
/** Grains per metre of the growth on the mounds' rock: the crusts, and the freckles in them. */
const CRUST_FREQUENCY = 34;
const FRECKLE_FREQUENCY = 260;

export type CoralContext = {
  water: WaterTint;
  sway: Sway;
};

/** 0 by day, up to 1 in a lamp-lit evening: when the lamp's blue makes living coral glow. */
const eveningGlow = () => {
  const dusk = uniform(0)
    .setGroup(renderGroup)
    .onRenderUpdate(({ scene }) => 1 - ((scene!.userData.daylight as number | undefined) ?? 1));
  return addedLightLevel().mul(dusk);
};

/** What every part of the reef shares: the tank's bounce light, thin parts lit from behind, and the sway. */
function living(
  material: THREE.MeshSSSNodeMaterial,
  colour: THREE.Node<'vec3'>,
  occlusion: THREE.Node<'float'>,
  glow: THREE.Node<'vec3'>,
  thin: THREE.Node<'float'>,
  sways: boolean,
  ctx: CoralContext,
): void {
  const rich = saturation(colour, vividness).max(0);
  material.colorNode = rich;
  material.aoNode = occlusion;
  material.emissiveNode = tankBounce(rich, ctx.water).mul(occlusion).add(glow.mul(eveningGlow()).mul(GLOW));
  letLightThrough(material, rich, thin);
  material.receivedShadowPositionNode = positionWorld.add(THIN_SHADOW_OFFSET.mul(thin));
  if (sways) material.positionNode = ctx.sway.position();
}

/** The material of one coral model, from its loaded material; its textures are shared with the model. */
export function createCoralMaterial(
  source: THREE.MeshStandardMaterial,
  model: ReefModel | 'rubble',
  ctx: CoralContext,
): THREE.MeshSSSNodeMaterial {
  const masks = attribute('color', 'vec4');
  const [valley, flesh, tip, glow] = CORAL_INSTANCE_ATTRIBUTES.map((name) => attribute(name, 'vec3'));
  const paint = texture(source.map!);
  // The scan's own fine shading, held close: its hollows are already darkened once by the occlusion.
  const shade = paint.r.mul(2).clamp(0.75, 1.35);
  const open = paint.g;

  const material = new THREE.MeshSSSNodeMaterial({ roughness: 0.62, side: source.side });
  material.normalMap = source.normalMap;
  material.normalScale.copy(source.normalScale);
  // The fan is a card cut out of its texture; its far mips thin out, so the cut is low.
  if (model === 'fan') {
    material.opacityNode = paint.a;
    material.alphaTest = 0.3;
    material.side = THREE.DoubleSide;
  }

  const at = positionGeometry;
  const mottle = mx_noise_float(at.mul(MOTTLE_FREQUENCY).add(flesh!.mul(40)));
  const grains = at.mul(POLYP_FREQUENCY);
  // Pale dots over the flesh; finer than the pixels they would only be noise.
  const dots = smoothstep(0.1, 0.55, mx_worley_noise_float(grains)).oneMinus().mul(0.35).add(0.92);
  const polyps = mix(dots, float(POLYP_MEAN), smoothstep(POLYPS_SHARP, POLYPS_GONE, fwidth(grains).length()));
  const body = mix(valley!, flesh!, smoothstep(0.45, 0.95, open.add(mottle.mul(0.12))));
  // On rubble and the clam's shell the third colour is a crust in patches, not a growing tip.
  const crusted = model === 'rubble' || model === 'clam';
  const tipped = crusted ? smoothstep(0.02, 0.35, mottle) : masks.r.pow(1.3).mul(open.mul(0.5).add(0.5));
  const colour = mix(body, tip!, tipped)
    .mul(mottle.mul(0.3).add(1))
    .mul(polyps)
    .mul(shade);

  living(material, colour, paint.b.mul(0.6).add(0.4), glow!.mul(open), masks.g.mul(0.7), model in SWAY_REACH, ctx);
  return material;
}

/**
 * The dead rock the mounds are built on: grey-brown stone crusted with pink and purple coralline algae, olive
 * turf on what faces up and a little ochre, laid out over the world so that no two rocks match.
 */
export function createRockMaterial(source: THREE.MeshStandardMaterial, ctx: CoralContext): THREE.MeshStandardNodeMaterial {
  const paint = texture(source.map!);
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.78, side: source.side });
  material.normalMap = source.normalMap;
  material.normalScale.copy(source.normalScale);

  const crust = positionWorld.mul(CRUST_FREQUENCY);
  const warp = mx_noise_float(crust.mul(2.3));
  const patch = (offset: number, from: number) =>
    smoothstep(from, from + 0.12, mx_noise_float(crust.add(offset)).add(warp.mul(0.25)));
  const stone = mix(color(0x57503f), color(0x8c8270), mx_noise_float(crust.mul(0.7)).add(0.5).saturate());
  const coralline = mix(color(0x664454), color(0x99747a), mx_noise_float(crust.mul(1.9).add(3.1)).add(0.5).saturate());
  const crusted = mix(stone, coralline, patch(11.7, 0.1));
  const turf = mix(crusted, color(0x545a34), patch(29.3, 0.05).mul(smoothstep(0.1, 0.7, normalWorld.y)));
  const spotted = mix(turf, color(0x84683e), patch(47.9, 0.34));
  const freckles = mx_worley_noise_float(positionWorld.mul(FRECKLE_FREQUENCY)).mul(0.5).add(0.72);
  const colour = saturation(spotted.mul(freckles).mul(paint.r.mul(2).clamp(0.7, 1.4)), vividness).max(0);

  const occlusion = paint.g.mul(paint.b).mul(0.6).add(0.4);
  material.colorNode = colour;
  material.aoNode = occlusion;
  material.emissiveNode = tankBounce(colour, ctx.water).mul(occlusion);
  return material;
}

/** The giant clam's soft mantle: brown and olive mottled flesh with small blue spots along its two rims. */
export function createMantleMaterial(ctx: CoralContext): THREE.MeshSSSNodeMaterial {
  const masks = attribute('color', 'vec4');
  const along = masks.r, across = masks.g;
  const material = new THREE.MeshSSSNodeMaterial({ roughness: 0.85, side: THREE.DoubleSide });
  // Stretched across, where the sheet is narrower than it is long.
  const skin = vec2(along.mul(34), across.mul(12));
  const warp = mx_noise_float(skin.mul(0.45));
  const patches = mx_noise_float(skin.mul(0.4).add(7.1)).add(0.5).saturate();
  const lines = smoothstep(0.55, 0.9, mx_noise_float(vec2(along.mul(70), across.mul(7))).abs().oneMinus());
  // 0 along the middle of the gape, 1 at the outer edge of either lip.
  const out = across.mul(2).sub(1).abs();
  const flesh = mix(color(0x2e2410), color(0x66592a), smoothstep(0.3, 0.75, patches)).mul(lines.mul(-0.35).add(1));
  // Small spots in a row near each rim.
  const spots = smoothstep(0.18, 0.34, mx_worley_noise_float(vec2(along.mul(46), across.mul(16)).add(warp)))
    .oneMinus()
    .mul(smoothstep(0.06, 0.14, out.sub(0.72).abs()).oneMinus());
  // The siphon's dark mouth in the middle.
  const mouth = smoothstep(0.7, 1.2, vec2(along.sub(0.66).div(0.09), across.sub(0.5).div(0.09)).length());
  const colour = mix(flesh, color(0x3aa6c8), spots).mul(mouth.mul(0.9).add(0.1));
  const occlusion = smoothstep(0, 0.6, out).mul(0.35).add(0.65);
  living(material, colour, occlusion, vec3(0.02, 0.3, 0.25).mul(spots), float(0.12), true, ctx);
  return material;
}
