// The angelfish's surface and swim motion. The motion is all in the vertex stage, in model units: the fish is
// 1 long, head toward +x, +y up, its left side toward -z.
import {
  attribute,
  cos,
  float,
  Fn,
  fwidth,
  materialAO,
  materialColor,
  max,
  mix,
  normalLocal,
  normalView,
  positionGeometry,
  positionPrevious,
  positionViewDirection,
  positionWorld,
  renderGroup,
  reflectVector,
  saturation,
  sin,
  smoothstep,
  texture,
  TWO_PI,
  uniform,
  uv,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { DEFAULT_FILL } from '../scene/lamp';
import { vividness } from '../scene/vividness';
import type { WaterTint } from '../water/waterTint';
import type { Species } from './species';

/**
 * Per-instance attributes of one frame: `fishPose` is (x, y, z, yaw) and `fishShape` (pitch, swim phase, bend,
 * scale). The same two with `Previous` appended hold the frame drawn before, for motion vectors.
 */
export const FISH_INSTANCE_ATTRIBUTES = ['fishPose', 'fishShape', 'fishPosePrevious', 'fishShapePrevious'] as const;

/** This much of the body behind the nose holds still, as a share of the length. */
const STILL_HEAD = 0.3;
/** Where the turning bend pivots, along x. */
const BEND_PIVOT = 0.1;
/** Curvature of the body in the tightest turn: sideways shift per squared unit of distance from the pivot. */
const BEND_CURVE = 0.32;
/** The head leans into a turn this much less than the tail. */
const BEND_HEAD_SHARE = 0.35;
/** Radians of roll into the tightest turn. */
const BANK = 0.09;
/** The swim phase comes wrapped at this. The shader may multiply it only by whole tenths, which this leaves unbroken. */
export const SWIM_PHASE_PERIOD = 20 * Math.PI;
/** Ripple along the dorsal, anal and tail fins: sweep at the very edge, waves along the body. */
const FIN_RIPPLE = 0.011;
const FIN_RIPPLE_WAVES = 2.3;
/** Pectoral strokes per tail beat, and how far the tip swings out and fans forward. */
const PECTORAL_BEATS = 1.8;
const PECTORAL_SWING = 0.028;
const PECTORAL_FAN = 0.014;
/** Share of the swing that holds the fin away from the flank, so the inward stroke does not sink into it. */
const PECTORAL_STAND_OFF = 0.35;
/** Length of a pectoral along x, for the slope its swing gives the surface. */
const PECTORAL_SPAN = 0.1;
/** How far a pectoral's modelled ridges are flattened toward a plain sheet. */
const PECTORAL_FLATNESS = 0.6;
/** The soft rays drawn across a pectoral's fan, and how opaque it is: at the fleshy root, along a ray and between. */
const PECTORAL_RAY_COUNT = 7;
/** Rays per pixel at which they begin to fade, and at which they are gone. */
const PECTORAL_RAYS_SHARP = 0.12;
const PECTORAL_RAYS_GONE = 0.35;
/** How much of a ray the whole faded fan shows: more than a ray's mean, or the small fin would all but vanish. */
const PECTORAL_RAY_MEAN = 0.55;
const PECTORAL_ROOT_OPACITY = 0.95;
const PECTORAL_RAY_OPACITY = 0.66;
const PECTORAL_MEMBRANE_OPACITY = 0.16;
/** Brightness of the tank's bounce light on the fish, as a share of its colour, per unit of environment intensity. */
const TANK_BOUNCE = 0.45;
/**
 * How far the bounce light takes on the water's colour, in clear and in murky water. Clear water is so blue that
 * more would turn the orange skin olive.
 */
const BOUNCE_TINT_CLEAR = 0.04;
const BOUNCE_TINT_MURKY = 0.75;
/** At this environment intensity and below there is no bounce light or catch-light, so no fish glows at night. */
const NIGHT_FILL = 0.25;
/** How strongly a light behind the fish catches its outline, as a share of what shines through a thin fin. */
const BACK_RIM = 0.7;
/**
 * Thin parts look up their shadow this far from where they are, up and back toward the sun and the lamp. A fin
 * would otherwise shade its own viewer-facing side from the light that shines through it.
 */
export const THIN_SHADOW_OFFSET = vec3(0, 0.006, -0.008);
/** Brightness of the catch-light in the eye, per unit of environment intensity. */
const CATCH_LIGHT = 1.35;

type Masks = THREE.Node<'vec4'>;

/** `v` turned by `angle` about the x, y or z axis, as three.js rotations turn. */
const aboutX = (v: THREE.Node<'vec3'>, angle: THREE.Node<'float'>) => {
  const c = cos(angle), s = sin(angle);
  return vec3(v.x, v.y.mul(c).sub(v.z.mul(s)), v.y.mul(s).add(v.z.mul(c)));
};
const aboutY = (v: THREE.Node<'vec3'>, angle: THREE.Node<'float'>) => {
  const c = cos(angle), s = sin(angle);
  return vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
};
const aboutZ = (v: THREE.Node<'vec3'>, angle: THREE.Node<'float'>) => {
  const c = cos(angle), s = sin(angle);
  return vec3(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)), v.z);
};

/**
 * The vertex and its normal in one frame's pose: a travelling wave that grows toward the tail, a curve into
 * turns, fin flutter, then bank, pitch, yaw and place. `masks` is the model's `color` attribute.
 */
function swim(wave: Species['wave'], masks: Masks, pose: THREE.Node<'vec4'>, shape: THREE.Node<'vec4'>) {
  const pitch = shape.x, bend = shape.z, scale = shape.w;
  const phase = shape.y;
  const finEdge = masks.r, pectoral = masks.b;
  const at = positionGeometry;
  const fromNose = float(0.5).sub(at.x);

  // Travelling wave; every term comes with its slope along x, to turn the normal with it.
  const reach = max(fromNose.sub(STILL_HEAD), 0).div(1 - STILL_HEAD);
  const waveNumber = TWO_PI.mul(wave.waves);
  const along = fromNose.mul(waveNumber).sub(phase);
  const amplitude = reach.mul(reach).mul(wave.amplitude);
  let sideways: THREE.Node<'float'> = amplitude.mul(sin(along));
  let slope: THREE.Node<'float'> = reach
    .mul(2 / (1 - STILL_HEAD))
    .mul(sin(along))
    .add(reach.mul(reach).mul(cos(along)).mul(waveNumber))
    .mul(-wave.amplitude);

  // Into a turn: head and tail toward the inside, which is -z for a turn to the left (`bend` > 0).
  const behind = max(float(BEND_PIVOT).sub(at.x), 0);
  const ahead = max(at.x.sub(BEND_PIVOT), 0);
  sideways = sideways.sub(bend.mul(BEND_CURVE).mul(behind.mul(behind).add(ahead.mul(ahead).mul(BEND_HEAD_SHARE))));
  slope = slope.sub(bend.mul(BEND_CURVE).mul(ahead.mul(2 * BEND_HEAD_SHARE).sub(behind.mul(2))));

  const ripple = finEdge.mul(finEdge).mul(pectoral.oneMinus()).mul(FIN_RIPPLE);
  const rippleNumber = TWO_PI.mul(FIN_RIPPLE_WAVES);
  const rippleAt = fromNose.mul(rippleNumber).sub(phase.mul(1.3)).add(at.y.mul(5));
  sideways = sideways.add(ripple.mul(sin(rippleAt)));
  slope = slope.sub(ripple.mul(rippleNumber).mul(cos(rippleAt)));

  // The pectorals scull: the tip swings in and out, the wave running from the root out and across the rays.
  const side = at.z.sign();
  const stroke = phase.mul(PECTORAL_BEATS).add(side.mul(1.3)).sub(finEdge.mul(2.2)).add(uv().x.mul(1.6));
  const lever = pectoral.mul(finEdge).mul(finEdge.add(1)).mul(0.5);
  const swing = side.mul(PECTORAL_SWING).mul(sin(stroke).add(PECTORAL_STAND_OFF));
  sideways = sideways.add(lever.mul(swing));
  slope = slope.sub(pectoral.mul(swing).div(PECTORAL_SPAN));

  const bent = vec3(at.x.add(lever.mul(PECTORAL_FAN).mul(cos(stroke))), at.y, at.z.add(sideways));
  // The pectorals' normals are eased toward a flat sheet, which softens the ridges between the rays.
  const modelled = attribute('normal', 'vec3');
  const normal = mix(modelled, vec3(0, 0, modelled.z.sign()), pectoral.mul(PECTORAL_FLATNESS));
  const bentNormal = vec3(normal.x.sub(slope.mul(normal.z)), normal.y, normal.z).normalize();

  const roll = bend.mul(-BANK);
  const turned = (v: THREE.Node<'vec3'>) => aboutY(aboutZ(aboutX(v, roll), pitch), pose.w);
  return { position: turned(bent).mul(scale).add(pose.xyz), normal: turned(bentNormal) };
}

/** Whether the pass being built writes motion vectors. Missing from `@types/three`. */
const writesMotion = (builder: THREE.NodeBuilder) =>
  (builder as THREE.NodeBuilder & { needsPreviousData(): boolean }).needsPreviousData();

/** `positionNode` for a fish part, which also moves the normal and, for motion vectors, `positionPrevious`. */
function swimPosition(species: Species, masks: Masks): THREE.Node<'vec3'> {
  const [pose, shape, posePrevious, shapePrevious] = FISH_INSTANCE_ATTRIBUTES.map((name) => attribute(name, 'vec4'));
  return Fn((_inputs: unknown, builder: THREE.NodeBuilder) => {
    const now = swim(species.wave, masks, pose!, shape!);
    normalLocal.assign(now.normal);
    // Only a pass with a velocity output reads it, as with three's own instancing.
    if (writesMotion(builder)) {
      positionPrevious.assign(swim(species.wave, masks, posePrevious!, shapePrevious!).position);
    }
    return now.position;
  })() as THREE.Node<'vec3'>;
}

/**
 * The living colours the preserved specimen has lost: a richer orange-yellow skin and blue-white lines. The
 * lines and the dark fin edges are told from the skin by how much blue they hold.
 */
function livingColour(scan: THREE.Node<'vec3'>): THREE.Node<'vec3'> {
  const bluish = smoothstep(0.45, 0.85, scan.b.div(max(scan.r, 0.01)));
  // Orange-gold: with more green than this the skin turns lemon yellow in strong light.
  const skin = saturation(scan, 1.3).mul(vec3(1.22, 0.97, 0.7));
  const lines = scan.mul(vec3(0.62, 0.98, 1.6));
  return saturation(mix(skin, lines, bluish).max(0), vividness).max(0);
}

/**
 * The scene's environment intensity, which follows the lamp and changes through the day, faded out toward night:
 * for light that is added to the fish and not traced from a lamp. In the render group, as the water tint is, so
 * that a change reaches every material.
 */
export const addedLightLevel = () =>
  uniform(1)
    .setGroup(renderGroup)
    .onRenderUpdate(
      ({ scene }) =>
        scene!.environmentIntensity * THREE.MathUtils.smoothstep(scene!.environmentIntensity, NIGHT_FILL, DEFAULT_FILL),
    );

/**
 * The light that a tank throws back from its gravel, glass and water onto everything in it, which the one lamp
 * above leaves out: without it the flanks, the side the viewer sees, are far darker than in a real tank. It has
 * come through the water, so it takes on some of the water's colour.
 */
export function tankBounce(colour: THREE.Node<'vec3'>, water: WaterTint): THREE.Node<'vec3'> {
  const scatter = water.colourNode;
  const hue = scatter.div(max(max(scatter.r, scatter.g), max(scatter.b, 1e-4)));
  const tint = mix(float(BOUNCE_TINT_MURKY), float(BOUNCE_TINT_CLEAR), water.clarityNode);
  return colour.mul(mix(vec3(1), hue, tint)).mul(addedLightLevel()).mul(TANK_BOUNCE);
}

/** Wet, slightly iridescent skin that lets light through where it is thin (the green mask) and along its outline. */
function createSkin(source: THREE.MeshStandardMaterial, species: Species, water: WaterTint): THREE.MeshSSSNodeMaterial {
  const masks = attribute('color', 'vec4');
  const material = new THREE.MeshSSSNodeMaterial({
    map: source.map,
    normalMap: source.normalMap,
    aoMap: source.aoMap,
    roughness: source.roughness,
    side: source.side,
    clearcoat: 0.55,
    clearcoatRoughness: 0.18,
    iridescence: 0.2,
    iridescenceIOR: 1.33,
  });
  material.normalScale.copy(source.normalScale);
  material.iridescenceThicknessMaximum = 420;
  const colour = livingColour(materialColor.rgb);
  material.colorNode = colour;
  material.emissiveNode = tankBounce(colour, water).mul(materialAO);
  // Seen edge on, the outline is thin enough for a light behind the fish to catch it.
  const rim = normalView.dot(positionViewDirection).saturate().oneMinus().pow(3).mul(BACK_RIM);
  letLightThrough(material, colour, masks.g);
  // The median fins, thin toward their edges (the red mask), are as much in their own shadow as the thin parts.
  material.receivedShadowPositionNode = positionWorld.add(THIN_SHADOW_OFFSET.mul(max(masks.g, masks.r)));
  // The rim is added after: the body keeps its true shadows.
  material.thicknessColorNode = colour.mul(max(masks.g, rim));
  material.positionNode = swimPosition(species, masks);
  return material;
}

/**
 * Adds the light that shines through from behind, brightest looking toward its source. Kept low enough that the
 * sun behind the tank, several times as strong as the lamp, makes the fins glow without burning out.
 */
export function letLightThrough(material: THREE.MeshSSSNodeMaterial, colour: THREE.Node<'vec3'>, thinness: THREE.Node<'float'>): void {
  material.thicknessColorNode = colour.mul(thinness);
  material.thicknessDistortionNode = float(0.3);
  material.thicknessAmbientNode = float(0.2);
  material.thicknessAttenuationNode = float(0.18);
  material.thicknessPowerNode = float(3);
  material.thicknessScaleNode = float(1.5);
}

/**
 * The pectorals: a clear membrane on a few soft rays. They are blended, so they write no depth and no motion
 * vectors.
 */
function createPectoral(source: THREE.MeshStandardMaterial, species: Species, water: WaterTint): THREE.MeshSSSNodeMaterial {
  const masks = attribute('color', 'vec4');
  const material = new THREE.MeshSSSNodeMaterial({ roughness: 0.6, side: source.side, transparent: true, depthWrite: false });
  // On a pectoral the red mask runs from the root to the rim, and u runs across the fan.
  const outward = masks.r;
  const across = uv().x.mul(PECTORAL_RAY_COUNT);
  // Rays only a few pixels apart would break into dashes, so they fade to the fan's mean as they close up.
  const fine = smoothstep(PECTORAL_RAYS_SHARP, PECTORAL_RAYS_GONE, fwidth(across));
  const ray = mix(cos(across.sub(0.5).mul(TWO_PI)).mul(0.5).add(0.5).pow(3), float(PECTORAL_RAY_MEAN), fine);
  const root = smoothstep(0.03, 0.4, outward).oneMinus();
  // A blurred copy of the painted fin, which leaves out its hard stripes. The root takes the flank's orange.
  const painted = texture(source.map!).bias(float(3)).rgb;
  const colour = livingColour(mix(painted, vec3(0.5, 0.24, 0.035), root.mul(0.7))).mul(mix(float(0.9), float(1.3), ray));
  material.colorNode = colour;
  material.emissiveNode = tankBounce(colour, water);
  // The membrane clears toward the rim; the rays stay, and end softly.
  const membrane = mix(float(2.5 * PECTORAL_MEMBRANE_OPACITY), float(PECTORAL_MEMBRANE_OPACITY), smoothstep(0.1, 0.8, outward));
  const fan = mix(membrane, float(PECTORAL_RAY_OPACITY), ray).mul(smoothstep(0.88, 1, outward).mul(0.7).oneMinus());
  material.opacityNode = mix(fan, float(PECTORAL_ROOT_OPACITY), root);
  letLightThrough(material, colour, masks.g);
  material.positionNode = swimPosition(species, masks);
  return material;
}

function createEye(source: THREE.MeshStandardMaterial, species: Species, water: WaterTint): THREE.MeshPhysicalNodeMaterial {
  const material = new THREE.MeshPhysicalNodeMaterial({
    map: source.map,
    roughness: source.roughness,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    // The cornea (the coat) does the reflecting; a second, rougher reflection would grey the pupil.
    specularIntensity: 0,
  });
  // A small catch-light, from the bright room in front of the glass, is what makes an eye look alive.
  const glint = reflectVector.dot(vec3(-0.25, 0.55, 0.8).normalize()).max(0).pow(220);
  material.emissiveNode = tankBounce(materialColor.rgb, water).add(glint.mul(addedLightLevel()).mul(CATCH_LIGHT));
  material.positionNode = swimPosition(species, vec4(0));
  return material;
}

/** The node material that stands in for one of the model's loaded materials. */
export function createFishMaterial(
  source: THREE.MeshStandardMaterial,
  species: Species,
  water: WaterTint,
): THREE.MeshPhysicalNodeMaterial {
  if (source.name === 'angelfish_eye') return createEye(source, species, water);
  return source.name === 'angelfish_fin' ? createPectoral(source, species, water) : createSkin(source, species, water);
}
