// The fishes' surfaces and swim motion. The motion is all in the vertex stage, in model units: from nose to tail
// tip a fish is 1 long, head toward +x, +y up, its left side toward -z.
import {
  attribute,
  cameraFar,
  cameraNear,
  cos,
  float,
  Fn,
  fwidth,
  materialAO,
  materialColor,
  max,
  min,
  mix,
  normalLocal,
  normalView,
  positionGeometry,
  positionPrevious,
  positionView,
  positionViewDirection,
  positionWorld,
  renderGroup,
  reflectVector,
  saturation,
  sin,
  smoothstep,
  step,
  texture,
  TWO_PI,
  uniform,
  uv,
  vec3,
  vec4,
  viewZToPerspectiveDepth,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { DEFAULT_FILL } from '../scene/lamp';
import { vividness } from '../scene/vividness';
import type { WaterTint } from '../water/waterTint';
import type { Species } from './species';

/**
 * Per-instance attributes of one frame: `fishPose` is (x, y, z, yaw), `fishShape` (pitch, swim phase, bend,
 * scale) and `fishFin` (tail beat strength, pectoral phase, pectoral stroke, braking). The same three with
 * `Previous` appended hold the frame drawn before, for motion vectors.
 */
export const FISH_INSTANCE_ATTRIBUTES = [
  'fishPose',
  'fishShape',
  'fishFin',
  'fishPosePrevious',
  'fishShapePrevious',
  'fishFinPrevious',
] as const;

/** This much of the body behind the nose holds still, as a share of the length. */
const STILL_HEAD = 0.3;
/** Where the turning bend pivots, along x. */
const BEND_PIVOT = 0.1;
/** Curvature of the body in the tightest turn: sideways shift per squared unit of distance from the pivot. */
const BEND_CURVE = 0.32;
/** The head leans into a turn this much less than the tail. */
const BEND_HEAD_SHARE = 0.35;
/** Radians of roll into the tightest turn, for a species that names none. */
const BANK = 0.09;
/** The swim phase comes wrapped at this. The shader may multiply it only by whole tenths, which this leaves unbroken. */
export const SWIM_PHASE_PERIOD = 20 * Math.PI;
/** Ripple along the dorsal, anal and tail fins: sweep at the very edge, waves along the body. */
const FIN_RIPPLE = 0.011;
const FIN_RIPPLE_WAVES = 2.3;
/** How far a pectoral's tip swings out and fans forward, for a species that names neither. */
const PECTORAL_SWING = 0.028;
const PECTORAL_FAN = 0.014;
/** Radians of the stroke by which a pectoral's rim lags its root. */
const PECTORAL_WAVE = 2.2;
/** Share of the swing that holds the fin away from the flank, so the inward stroke does not sink into it. */
const PECTORAL_STAND_OFF = 0.35;
/** How much farther a braking fin is held out and forward, as shares of its swing and fan. */
const BRAKE_FLARE = 0.8;
const BRAKE_REACH = 1.5;
/** The widest stroke the simulation asks for, against the usual one. */
const WIDEST_STROKE = 1.55;
/** Length of a pectoral along x, for the slope its swing gives the surface. */
const PECTORAL_SPAN = 0.1;
/**
 * For long separate fins: how much of its flare a fish shows in a turn, as a multiple of how hard it turns; the
 * height of the fans' roots; and how far forward and out from the body the fins in the middle plane stand in a
 * flare, against how far the fans open.
 */
const FLARE_IN_TURNS = 2.5;
const FAN_ROOT_HEIGHT = -0.06;
const SPINES_FORWARD = 0.8;
const SPINES_OUT = 0.3;
/** As `FIN_HOLD`, for a membrane among rays: about a ray's thickness, so that it never paints over one. */
const RAY_HOLD = 0.012;
/** How far a pectoral's modelled ridges are flattened toward a plain sheet. */
const PECTORAL_FLATNESS = 0.6;
/** Rays per pixel at which they begin to fade, and at which they are gone. */
const PECTORAL_RAYS_SHARP = 0.12;
const PECTORAL_RAYS_GONE = 0.35;
/** How much of a ray the whole faded fan shows: more than a ray's mean, or the small fin would all but vanish. */
const PECTORAL_RAY_MEAN = 0.55;
const PECTORAL_ROOT_OPACITY = 0.95;
/** Width of the fade along a median fin's edges. */
const EDGE_FADE_PIXELS = 1.3;
/** How the pelvic fins of a part named `_pelvic` give way to the water: sweep at the tip, in body lengths. */
const PELVIC_SWAY = 0.022;
/**
 * The long streamer: how far behind the body its tip follows the wave (radians), its own slow sweep at the tip,
 * how many radians of that sweep lie along it, and how much it swings out of a turn instead of curving with the
 * body.
 */
const STREAMER_LAG = 2.4;
const STREAMER_SWAY = 0.05;
const STREAMER_SWAY_PHASE = 2.6;
const STREAMER_TRAIL = 0.12;
/** The streamer's span along x, for the slope its lag and sway give the surface. */
const STREAMER_SPAN = 0.8;
/** How far a pelvic fin runs along x and y from its base to its tip, for the slopes its sway gives the surface. */
const PELVIC_RUN = [-0.12, -0.18] as const;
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
/** How much nearer a median fin's depth is taken to be than it is, in body lengths. */
const FIN_HOLD = 0.04;

type Masks = THREE.Node<'vec4'>;

/**
 * The farthest, in body lengths, that the swim can carry a vertex from where the model has it: the travelling
 * wave, the curve into a turn, the streamer's sway and trail, and the small strokes of the fins. `rearmost` is the
 * model's least x.
 */
export const swimReach = (wave: Species['wave'], rearmost: number) => {
  const plume = wave.plume ? Math.max(wave.plume.fan * WIDEST_STROKE + wave.plume.flare * 2, wave.plume.quill) : 0;
  const swing = wave.swing ?? PECTORAL_SWING, fan = wave.fan ?? PECTORAL_FAN;
  return (
    plume +
    wave.amplitude +
    BEND_CURVE * (wave.curve ?? 1) * (BEND_PIVOT - rearmost) ** 2 +
    FIN_RIPPLE * ((wave.finRipple ?? 1) - 1) +
    (wave.rudder ?? 0) * Math.max(1, (0.5 - rearmost - STILL_HEAD) / (1 - STILL_HEAD)) ** 2 +
    STREAMER_SWAY + STREAMER_TRAIL + PELVIC_SWAY * 1.8 + FIN_RIPPLE +
    swing * (WIDEST_STROKE * (1 + PECTORAL_STAND_OFF) + BRAKE_FLARE) +
    fan * (WIDEST_STROKE + BRAKE_REACH)
  );
};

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

/** What a vertex belongs to, which decides how it moves: the fish itself, a pelvic fin or the streamer. */
type Part = 'body' | 'pelvic' | 'streamer';

/**
 * The ripple of long separate fins, running from root to tip and across a fan: the shift of a vertex, the
 * direction of that shift and the gradient of its length over the surface, which turns the normal exactly. A
 * pectoral fan (`pectoral` 1) moves across its own plane and opens forward in a turn or a stop; every other fin,
 * in the middle plane, moves sideways.
 */
function plumeRipple(
  plume: NonNullable<Species['wave']['plume']>,
  out: THREE.Node<'float'>,
  pectoral: THREE.Node<'float'>,
  fins: THREE.Node<'vec4'>,
  bend: THREE.Node<'float'>,
) {
  const at = positionGeometry;
  const side = at.z.sign();
  const fanNormal = vec3(Math.sin(plume.sweep), 0, side.mul(Math.cos(plume.sweep)));
  const along = mix(vec3(0, 0, 1), fanNormal, pectoral);
  // The slope of `out` over the surface, in the fin's plane, which `along` is square to.
  const slope = attribute('uv1', 'vec2');
  const outSlope = vec3(slope.x, slope.y, slope.x.mul(along.x).div(along.z).negate());
  // The wave runs across a fan from its top ray to its bottom one, and along the crown of spines.
  const across = mix(vec3(1, 0, 0), vec3(0, 1, 0), pectoral);
  const phase = fins.y.add(side.mul(pectoral).mul(1.3)).sub(out.mul(plume.lag)).add(at.dot(across).mul(plume.across));
  const sweep = mix(float(plume.quill), fins.z.mul(plume.fan), pectoral);
  const flare = fins.w.add(bend.abs().mul(FLARE_IN_TURNS)).min(1).mul(plume.flare);
  const flareOut = flare.mul(pectoral);
  const reach = out.mul(out);
  // Besides opening forward, a flaring fan spreads its rays up and down from its root, and the spines and other
  // fins in the middle plane stand forward and out from the body. Both move a fin within its own plane, which
  // leaves its normal as it is.
  const spread = mix(
    vec3(SPINES_FORWARD, at.y.sign().mul(SPINES_OUT), 0),
    vec3(0, at.y.sub(FAN_ROOT_HEIGHT), 0),
    pectoral,
  );
  const offset = along.mul(reach.mul(sin(phase).mul(sweep).add(flareOut))).add(spread.mul(reach.mul(flare)));
  const perOut = out.mul(2).mul(sin(phase).mul(sweep).add(flareOut)).sub(reach.mul(cos(phase)).mul(sweep).mul(plume.lag));
  const gradient = outSlope.mul(perOut).add(across.mul(reach.mul(cos(phase)).mul(sweep).mul(plume.across)));
  return { offset, along, gradient };
}

/**
 * The vertex and its normal in one frame's pose: a travelling wave that grows toward the tail, a curve into
 * turns, fin flutter and the pectorals' stroke, then bank, pitch, yaw and place. `masks` is the model's `color`
 * attribute.
 */
function swim(
  wave: Species['wave'],
  part: Part,
  masks: Masks,
  pose: THREE.Node<'vec4'>,
  shape: THREE.Node<'vec4'>,
  fins: THREE.Node<'vec4'>,
) {
  const pitch = shape.x, bend = shape.z, scale = shape.w;
  const phase = shape.y;
  const finEdge = masks.r, pectoral = masks.b;
  const at = positionGeometry;
  // On the streamer, u runs from its root to its tip, which reaches behind the tail.
  const trailing = part === 'streamer' ? uv().x : float(0);
  const fromNose = part === 'streamer' ? float(0.5).sub(at.x).min(1) : float(0.5).sub(at.x);

  // Travelling wave; every term comes with its slope along x, to turn the normal with it.
  const reach = max(fromNose.sub(STILL_HEAD), 0).div(1 - STILL_HEAD);
  const waveNumber = TWO_PI.mul(wave.waves);
  let along = fromNose.mul(waveNumber).sub(phase);
  if (part === 'streamer') along = along.sub(trailing.mul(STREAMER_LAG));
  const amplitude = reach.mul(reach).mul(wave.amplitude);
  let sideways: THREE.Node<'float'> = amplitude.mul(sin(along));
  let slope: THREE.Node<'float'> = reach
    .mul(2 / (1 - STILL_HEAD))
    .mul(sin(along))
    .add(reach.mul(reach).mul(cos(along)).mul(waveNumber))
    .mul(-wave.amplitude);
  // Behind the tail the streamer's wave no longer changes with x, but its lag still does. `waveRuns` is 1 where
  // the wave does run along x.
  const waveRuns = part === 'streamer' ? step(float(0.5).sub(at.x), 1) : float(1);
  if (part === 'streamer') {
    slope = slope.mul(waveRuns).add(amplitude.mul(cos(along)).mul(STREAMER_LAG / STREAMER_SPAN));
  }
  /** The slope of the sideways shift along y; only the pelvics have one worth turning the normal by. */
  let rise: THREE.Node<'float'> | null = null;
  if (wave.glide > 0) {
    // Holds its tail nearly still while it glides or rows: `fins.x` is how hard the simulation has it beating.
    const beating = float(1).sub(fins.x.oneMinus().mul(wave.glide));
    sideways = sideways.mul(beating);
    slope = slope.mul(beating);
  }

  // Into a turn: head and tail toward the inside, which is -z for a turn to the left (`bend` > 0).
  const behind = max(float(BEND_PIVOT).sub(at.x), 0);
  const ahead = max(at.x.sub(BEND_PIVOT), 0);
  const curve = BEND_CURVE * (wave.curve ?? 1);
  sideways = sideways.sub(bend.mul(curve).mul(behind.mul(behind).add(ahead.mul(ahead).mul(BEND_HEAD_SHARE))));
  slope = slope.sub(bend.mul(curve).mul(ahead.mul(2 * BEND_HEAD_SHARE).sub(behind.mul(2))));
  if (wave.rudder) {
    // A stiff body steers with its tail alone, swung into the turn the way a supple body curves into it.
    sideways = sideways.sub(bend.mul(wave.rudder).mul(reach.mul(reach)));
    slope = slope.add(bend.mul(wave.rudder).mul(reach).mul(2 / (1 - STILL_HEAD)));
  }

  if (part === 'streamer') {
    const swaying = trailing.mul(STREAMER_SWAY_PHASE).sub(phase.mul(0.4));
    const reachBack = trailing.mul(trailing);
    sideways = sideways.add(reachBack.mul(sin(swaying).mul(STREAMER_SWAY).add(bend.mul(STREAMER_TRAIL))));
    slope = slope.sub(
      trailing
        .mul(2)
        .mul(sin(swaying).mul(STREAMER_SWAY).add(bend.mul(STREAMER_TRAIL)))
        .add(reachBack.mul(cos(swaying)).mul(STREAMER_SWAY * STREAMER_SWAY_PHASE))
        .div(STREAMER_SPAN),
    );
  } else if (part === 'pelvic') {
    // The two give way a little out of step; their red mask runs from the base to the tip.
    const flank = at.z.sign();
    const drift = sin(phase.mul(0.6).add(flank.mul(1.3))).add(flank.mul(bend).mul(0.8));
    sideways = sideways.add(finEdge.mul(finEdge).mul(drift).mul(PELVIC_SWAY));
    // The red mask grows along the fin, so its slope along each axis is that axis of the run over its square.
    const [runX, runY] = PELVIC_RUN;
    const perMask = finEdge.mul(2 * PELVIC_SWAY).mul(drift).div(runX * runX + runY * runY);
    slope = slope.add(perMask.mul(runX));
    rise = perMask.mul(runY);
  }

  const { plume } = wave;
  const ripple = finEdge.mul(finEdge).mul(pectoral.oneMinus()).mul(plume ? 0 : FIN_RIPPLE * (wave.finRipple ?? 1));
  const rippleNumber = TWO_PI.mul(FIN_RIPPLE_WAVES);
  const rippleAt = fromNose.mul(rippleNumber).sub(phase.mul(1.3)).add(at.y.mul(5));
  sideways = sideways.add(ripple.mul(sin(rippleAt)));
  slope = slope.sub(ripple.mul(rippleNumber).mul(cos(rippleAt)).mul(waveRuns));

  // The pectorals scull: the tip swings in and out, the wave running from the root out and across the rays.
  const side = at.z.sign();
  const stroke = fins.y.add(side.mul(1.3)).sub(finEdge.mul(PECTORAL_WAVE)).add(uv().x.mul(1.6));
  const width = fins.z, braking = fins.w;
  const lever = pectoral.mul(finEdge).mul(finEdge.add(1)).mul(0.5).mul(wave.plume ? 0 : 1);
  const flank = wave.swing ?? PECTORAL_SWING, fan = wave.fan ?? PECTORAL_FAN;
  const swing = side.mul(flank).mul(sin(stroke).add(PECTORAL_STAND_OFF).mul(width).add(braking.mul(BRAKE_FLARE)));
  sideways = sideways.add(lever.mul(swing));
  // The mask runs from the root back to the rim, so it falls by one for each `PECTORAL_SPAN` of x. Along x the
  // lever changes, and so does the swing, with the wave that runs out along the fin. The stroke's run across the
  // rays is left out: what it is along y the model does not say.
  const leverSlope = pectoral.mul(finEdge.add(0.5)).div(PECTORAL_SPAN).negate().mul(plume ? 0 : 1);
  const swingSlope = side.mul(flank).mul(cos(stroke)).mul(width).mul(PECTORAL_WAVE / PECTORAL_SPAN);
  slope = slope.add(leverSlope.mul(swing)).add(lever.mul(swingSlope));

  const forward = cos(stroke).mul(width).add(braking.mul(BRAKE_REACH));
  let bent: THREE.Node<'vec3'> = vec3(at.x.add(lever.mul(fan).mul(forward)), at.y, at.z.add(sideways));
  // The pectorals' normals are eased toward a flat sheet, which softens the ridges between the rays. Long separate
  // fins stand well out from the flank, and keep their own.
  const modelled = attribute('normal', 'vec3');
  const normal = mix(modelled, vec3(0, 0, modelled.z.sign()), pectoral.mul(plume ? 0 : PECTORAL_FLATNESS));
  const tiltedY = rise ? normal.y.sub(rise.mul(normal.z)) : normal.y;
  let bentNormal: THREE.Node<'vec3'> = vec3(normal.x.sub(slope.mul(normal.z)), tiltedY, normal.z).normalize();
  if (plume) {
    const ripples = plumeRipple(plume, finEdge, pectoral, fins, bend);
    bent = bent.add(ripples.offset);
    bentNormal = bentNormal.sub(ripples.gradient.mul(ripples.along.dot(bentNormal))).normalize();
  }

  const roll = bend.mul(-(wave.bank ?? BANK));
  const turned = (v: THREE.Node<'vec3'>) => aboutY(aboutZ(aboutX(v, roll), pitch), pose.w);
  return { position: turned(bent).mul(scale).add(pose.xyz), normal: turned(bentNormal) };
}

/** Whether the pass being built writes motion vectors. Missing from `@types/three`. */
export const writesMotion = (builder: THREE.NodeBuilder) =>
  (builder as THREE.NodeBuilder & { needsPreviousData(): boolean }).needsPreviousData();

/** `positionNode` for a fish part, which also moves the normal and, for motion vectors, `positionPrevious`. */
function swimPosition(species: Species, masks: Masks, part: Part = 'body'): THREE.Node<'vec3'> {
  const [pose, shape, fins, posePrevious, shapePrevious, finsPrevious] = FISH_INSTANCE_ATTRIBUTES.map((name) =>
    attribute(name, 'vec4'),
  );
  return Fn((_inputs: unknown, builder: THREE.NodeBuilder) => {
    const now = swim(species.wave, part, masks, pose!, shape!, fins!);
    normalLocal.assign(now.normal);
    // Only a pass with a velocity output reads it, as with three's own instancing.
    if (writesMotion(builder)) {
      positionPrevious.assign(swim(species.wave, part, masks, posePrevious!, shapePrevious!, finsPrevious!).position);
    }
    return now.position;
  })() as THREE.Node<'vec3'>;
}

/**
 * The living colours the preserved specimen has lost, as its species gives them. What is bluish in it, such as
 * the angelfish's lines and dark fin edges, is told from the rest by how much blue it holds.
 */
function livingColour(scan: THREE.Node<'vec3'>, look: Species['skin']): THREE.Node<'vec3'> {
  const bluish = smoothstep(0.45, 0.85, scan.b.div(max(scan.r, 0.01)));
  const skin = saturation(scan, look.saturation).mul(vec3(...look.tint));
  const lines = scan.mul(vec3(...look.bluishTint));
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
    clearcoat: species.skin.clearcoat ?? 0.55,
    clearcoatRoughness: 0.18,
    iridescence: species.skin.iridescence,
    iridescenceIOR: 1.33,
  });
  material.normalScale.copy(source.normalScale);
  material.iridescenceThicknessMaximum = 420;
  const colour = livingColour(materialColor.rgb, species.skin);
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
 * Tests a median fin's depth as if it were a little nearer than it is, without moving it on the screen. It grows out
 * of the body, and is tested against a depth drawn with the temporal resolve's jitter, which it is not: without this,
 * the pixels of the body's outline reject the fin and let the background through, as a row of bright dots over pale
 * gravel.
 */
function holdOverBody(
  material: THREE.NodeMaterial,
  species: Species,
  share: THREE.Node<'float'> = float(FIN_HOLD),
): void {
  material.depthNode = viewZToPerspectiveDepth(positionView.z.add(share.mul(species.spec.length)), cameraNear, cameraFar);
}

/**
 * The pectorals, and with `median` the median fins of a fish with see-through ones: a clear membrane on soft rays.
 * They are blended, so they write no depth and no motion vectors.
 */
function createClearFin(
  source: THREE.MeshStandardMaterial,
  species: Species,
  water: WaterTint,
  median: boolean,
): THREE.MeshSSSNodeMaterial {
  const masks = attribute('color', 'vec4');
  const material = new THREE.MeshSSSNodeMaterial({
    roughness: 0.6,
    side: source.side,
    transparent: true,
    depthWrite: false,
    // Each fin is a single sheet, so drawing its back and then its front would only draw it twice.
    forceSinglePass: true,
  });
  // The red mask runs from the root to the rim, and u runs across the fan.
  const outward = masks.r;
  const look = (median && species.medianFin) || species.pectoral;
  if (!look) throw new Error(`no look for the fin ${source.name}`);
  const across = uv().x.mul(look.rays);
  // Rays only a few pixels apart would break into dashes, so they fade to the fan's mean as they close up.
  const fine = smoothstep(PECTORAL_RAYS_SHARP, PECTORAL_RAYS_GONE, fwidth(across));
  const ray = mix(cos(across.sub(0.5).mul(TWO_PI)).mul(0.5).add(0.5).pow(3), float(PECTORAL_RAY_MEAN), fine);
  const root = smoothstep(0.03, look.rootEnd, outward).oneMinus();
  // A blurred copy of the painted fin, which leaves out its hard stripes. The root takes the colour of the flank
  // it grows from: the angelfish's orange, the coralfish's black.
  const painted = texture(source.map!).bias(float(3)).rgb;
  const tinted = mix(painted, vec3(...look.root), root.mul(look.rootShare));
  const colour = livingColour(tinted, species.skin).mul(mix(float(0.9), float(1.3), ray));
  material.colorNode = colour;
  material.emissiveNode = tankBounce(colour, water);
  // The membrane clears toward the rim; the rays stay, and end softly.
  const membrane = mix(float(2.5 * look.membraneOpacity), float(look.membraneOpacity), smoothstep(0.1, 0.8, outward));
  const fan = mix(membrane, float(look.rayOpacity), ray).mul(smoothstep(0.88, 1, outward).mul(0.7).oneMinus());
  let opacity: THREE.Node<'float'> = mix(fan, float(look.rootOpacity ?? PECTORAL_ROOT_OPACITY), root);
  if (look.rootSoftness > 0) {
    // No straight cut where the fin leaves the flank, nor along its outer rays near there.
    const fromSide = min(uv().x, uv().x.oneMinus()).add(outward);
    opacity = opacity.mul(smoothstep(0, look.rootSoftness, outward)).mul(smoothstep(0, look.rootSoftness, fromSide));
  }
  if (median) {
    // Drawn after the temporal resolve, so nothing else smooths its edges: each fades over about a pixel. Alpha is
    // the distance to the nearer side edge; the rim is where the red mask reaches 1.
    const overPixel = (distance: THREE.Node<'float'>) =>
      smoothstep(0, fwidth(distance).mul(EDGE_FADE_PIXELS).max(1e-5), distance);
    opacity = opacity.mul(overPixel(masks.a)).mul(overPixel(outward.oneMinus()));
  }
  material.opacityNode = opacity;
  if (median) holdOverBody(material, species);
  letLightThrough(material, colour, masks.g);
  material.positionNode = swimPosition(species, masks);
  return material;
}

/**
 * A sheer median fin with its rays, colours and clearness painted in its texture. Like the pectorals it is
 * blended, so it writes no depth and no motion vectors.
 */
function createVeil(source: THREE.MeshStandardMaterial, species: Species, water: WaterTint): THREE.MeshSSSNodeMaterial {
  const masks = attribute('color', 'vec4');
  const material = new THREE.MeshSSSNodeMaterial({
    roughness: source.roughness,
    side: source.side,
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
  });
  const painted = texture(source.map!);
  const colour = livingColour(painted.rgb, species.skin);
  material.colorNode = colour;
  material.opacityNode = painted.a;
  holdOverBody(material, species);
  material.emissiveNode = tankBounce(colour, water);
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

/** A thin, opaque fin of its own, black pelvic or white streamer, lit through from behind like the other fins. */
function createLoneFin(
  source: THREE.MeshStandardMaterial,
  species: Species,
  water: WaterTint,
  part: Part,
): THREE.MeshSSSNodeMaterial {
  const masks = attribute('color', 'vec4');
  const material = new THREE.MeshSSSNodeMaterial({ map: source.map, roughness: source.roughness, side: source.side });
  const colour = livingColour(materialColor.rgb, species.skin);
  material.colorNode = colour;
  material.emissiveNode = tankBounce(colour, water);
  letLightThrough(material, colour, masks.g);
  material.receivedShadowPositionNode = positionWorld.add(THIN_SHADOW_OFFSET.mul(masks.g));
  material.positionNode = swimPosition(species, masks, part);
  return material;
}

/**
 * A painted membrane, as dense as its texture's alpha says, of a fin with rays of its own. Blended, so it writes
 * no depth and no motion vectors; its free edge, where the vertex alpha runs to 0, fades over about a pixel.
 */
function createWeb(source: THREE.MeshStandardMaterial, species: Species, water: WaterTint): THREE.MeshSSSNodeMaterial {
  const masks = attribute('color', 'vec4');
  const material = new THREE.MeshSSSNodeMaterial({
    roughness: source.roughness,
    side: source.side,
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
  });
  const painted = texture(source.map!);
  const colour = livingColour(painted.rgb, species.skin);
  material.colorNode = colour;
  material.emissiveNode = tankBounce(colour, water);
  material.opacityNode = painted.a.mul(smoothstep(0, fwidth(masks.a).mul(EDGE_FADE_PIXELS).max(1e-5), masks.a));
  // The soft fins' tiles are the upper half of the atlas as three.js reads it (`TILES` in the fish's script). They
  // grow out of the body with no rays of their own to keep clear of, so they are held in full.
  holdOverBody(material, species, mix(float(RAY_HOLD), float(FIN_HOLD), step(uv().y, 0.5)));
  letLightThrough(material, colour, masks.g);
  material.positionNode = swimPosition(species, masks);
  return material;
}

/** The node material that stands in for one of the model's loaded materials, told by the end of its name. */
export function createFishMaterial(
  source: THREE.MeshStandardMaterial,
  species: Species,
  water: WaterTint,
): THREE.MeshPhysicalNodeMaterial {
  const kind = source.name.slice(source.name.lastIndexOf('_') + 1);
  switch (kind) {
    case 'skin':
      return createSkin(source, species, water);
    case 'eye':
      return createEye(source, species, water);
    case 'fin':
      return createClearFin(source, species, water, source.name.endsWith('_median_fin'));
    case 'veil':
      return createVeil(source, species, water);
    case 'pelvic':
    case 'streamer':
      return createLoneFin(source, species, water, kind);
    case 'ray':
      return createLoneFin(source, species, water, 'body');
    case 'web':
      return createWeb(source, species, water);
    default:
      throw new Error(`no fish material for ${source.name}`);
  }
}
