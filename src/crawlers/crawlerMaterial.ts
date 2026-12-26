// The snail's and the bat star's surfaces and movements. The movement is all in the vertex stage, in model units
// (see `tools/blender/snail.py` and `batstar.py`), and is then turned and placed as the simulation has the animal.
import {
  atan,
  attribute,
  cos,
  float,
  floor,
  Fn,
  int,
  materialAO,
  materialColor,
  max,
  mix,
  mod,
  normalLocal,
  positionGeometry,
  positionPrevious,
  positionWorld,
  renderGroup,
  saturation,
  sin,
  smoothstep,
  step,
  TWO_PI,
  uniform,
  uniformArray,
  vec3,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { letLightThrough, tankBounce, THIN_SHADOW_OFFSET, writesMotion } from '../fish/fishMaterial';
import type { WaterTint } from '../water/waterTint';

/** The foot's wave: waves along the body's length, and the sweep of its margin outward, along and up. */
const FOOT_WAVES = 3.2;
const FOOT_OUT = 0.016;
const FOOT_ALONG = 0.01;
const FOOT_UP = 0.014;
/** The feelers' sway, radians at the tip, sideways and up, and the share of their length left when drawn in. */
const FEELER_SWAY = 0.38;
const FEELER_NOD = 0.3;
const FEELER_DRAWN = 0.1;
/** The share of the soft body's size left, along, up and across, when it has drawn into the shell. */
const DRAWN_SIZE = [0.3, 0.35, 0.42] as const;
/** Distance from the star's middle, of 1 across, beyond which an arm curls, and the tip's angle fully curled. */
const CURL_FROM = 0.17;
const CURL_ANGLE = 1.35;
/** Radians from an arm's middle line where its curl begins to fade, so that the web between two arms stays whole. */
const CURL_FADE_FROM = Math.PI / 11;
/**
 * The snail's soft body against the shell: darker and more see-through, with the light behind it coming through,
 * so that it does not fade into the bright window.
 */
const BODY_SHADE = 0.62;
const BODY_THINNESS = 0.45;
/**
 * The star's red patches against the rest: how much of their redness gives way to blue-grey, at least and at
 * most, in broad uneven patches this many times across the star.
 */
const PATCH_FADE = [0.1, 0.6] as const;
const PATCH_CLOUDS = 4.5;
const BETWEEN_PATCHES = [0.1, 0.16, 0.2] as const;
/**
 * The animals sit at the back of the tank, where the water has taken most of the colour, and face away from
 * most of the light: their own colours are livened and the tank's bounce on them raised, so that they are found.
 */
const SATURATION = 1.25;
const BRIGHTNESS = 1.25;
const BOUNCE_GAIN = 2.4;
/** How far the star's underside is held off the glass, in its own units, so that the two do not flicker. */
const STAR_LIFT = 0.004;

/** The part of a crawler's pose that goes to the shader, this frame's or the last one's. */
function poseUniforms(name: string, size: number) {
  const vec4Uniform = (what: string) => uniform(new THREE.Vector4(0, 0, 0, 1)).setName(`${name}${what}`).setGroup(renderGroup);
  return {
    /** The place of the sole, and how far the snail has drawn in. */
    place: vec4Uniform('Place'),
    turn: vec4Uniform('Turn'),
    /** Of the snail: foot phase, foot wave, feel phase and feelers. */
    motion: vec4Uniform('Motion'),
    /** Of the star: how far each arm is curled. */
    curl: uniformArray([0, 0, 0, 0, 0], 'float').setName(`${name}Curl`).setGroup(renderGroup),
    size,
  };
}
export type Pose = ReturnType<typeof poseUniforms>;
export type Poses = { now: Pose; before: Pose };
export const createPoses = (name: string, size: number): Poses => ({
  now: poseUniforms(name, size),
  before: poseUniforms(`${name}Before`, size),
});

const turned = (v: THREE.Node<'vec3'>, q: THREE.Node<'vec4'>) => v.add(q.xyz.cross(q.xyz.cross(v).add(v.mul(q.w))).mul(2));
const aboutY = (v: THREE.Node<'vec3'>, angle: THREE.Node<'float'>) => {
  const c = cos(angle), s = sin(angle);
  return vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
};
const aboutZ = (v: THREE.Node<'vec3'>, angle: THREE.Node<'float'>) => {
  const c = cos(angle), s = sin(angle);
  return vec3(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)), v.z);
};

type Moved = { position: THREE.Node<'vec3'>; normal: THREE.Node<'vec3'> };
/** A vertex and its normal as the animal holds itself, in model units. */
type Shape = (pose: Pose) => Moved;

const placed = (shape: Moved, pose: Pose): Moved => ({
  position: turned(shape.position.mul(pose.size), pose.turn).add(pose.place.xyz),
  normal: turned(shape.normal, pose.turn),
});

/** `positionNode` for a crawler, which also moves the normal and, for motion vectors, `positionPrevious`. */
function crawlerPosition(poses: Poses, shape: Shape): THREE.Node<'vec3'> {
  return Fn((_inputs: unknown, builder: THREE.NodeBuilder) => {
    const now = placed(shape(poses.now), poses.now);
    normalLocal.assign(now.normal);
    if (writesMotion(builder)) positionPrevious.assign(placed(shape(poses.before), poses.before).position);
    return now.position;
  })() as THREE.Node<'vec3'>;
}

/** What the model's script measured of its shape: see `tools/blender/snail.py`. */
export type SnailShape = { feelerRoot: [number, number, number]; tuckAnchor: [number, number, number]; shellRim: number };

/**
 * The snail's shape. Masks (the `color` attribute): R = the sole's share of the foot wave, B = feeler, 0 at
 * its root to 1 at its tip, A = the soft body, which draws into the shell. The shell has none of them.
 */
function snailShape({ feelerRoot, tuckAnchor, shellRim }: SnailShape): Shape {
  const masks = attribute('color', 'vec4');
  return ({ place, motion }) => {
    const footPhase = motion.x, footWave = motion.y, feelPhase = motion.z, feelers = motion.w;
    const tuck = place.w;
    const sole = masks.r, feeler = masks.b, soft = masks.a;
    const at = positionGeometry;
    const modelled = attribute('normal', 'vec3');

    // The two feelers sway a little out of step, bending more toward their tips, and shorten as they draw in.
    const side = at.z.sign();
    const onFeeler = smoothstep(0, 0.1, feeler);
    const root = vec3(feelerRoot[0], feelerRoot[1], side.mul(feelerRoot[2]));
    const sway = sin(feelPhase.add(side.mul(1.9))).mul(FEELER_SWAY).mul(feeler);
    const nod = sin(feelPhase.mul(1.37).add(side.mul(0.6))).mul(FEELER_NOD).mul(feeler);
    const out = aboutY(aboutZ(at.sub(root).mul(mix(float(FEELER_DRAWN), float(1), feelers)), nod), sway).add(root);
    let position: THREE.Node<'vec3'> = mix(at, out, onFeeler);
    // The angles grow along a feeler, so its line turns by twice as much as a point on it does.
    let normal: THREE.Node<'vec3'> = mix(modelled, aboutY(aboutZ(modelled, nod.mul(2)), sway.mul(2)), onFeeler);

    // A wave runs forward through the foot: its margin spreads, gathers and ripples.
    const along = TWO_PI.mul(position.x.mul(FOOT_WAVES).add(footPhase));
    const margin = sole.mul(footWave);
    const overSole = smoothstep(0, 0.04, at.y);
    position = position.add(vec3(
      margin.mul(cos(along)).mul(FOOT_ALONG),
      margin.mul(overSole).mul(sin(along).add(1)).mul(FOOT_UP / 2),
      margin.mul(side).mul(sin(along)).mul(FOOT_OUT),
    ));
    // How the wave's three sweeps change along the body, which tips the surface.
    const waveNumber = FOOT_WAVES * Math.PI * 2;
    const stretch = margin.mul(sin(along)).mul(-FOOT_ALONG * waveNumber).add(1);
    const rise = margin.mul(overSole).mul(cos(along)).mul((FOOT_UP / 2) * waveNumber);
    const flare = margin.mul(side).mul(cos(along)).mul(FOOT_OUT * waveNumber);
    normal = vec3(
      normal.x.sub(rise.mul(normal.y)).sub(flare.mul(normal.z)),
      normal.y.mul(stretch),
      normal.z.mul(stretch),
    );

    // Drawing in, the head goes first.
    const drawn = tuck.mul(1.6).sub(float(0.5).sub(at.x).mul(0.6)).saturate().mul(soft);
    const size = mix(vec3(1), vec3(...DRAWN_SIZE), drawn);
    const anchor = vec3(...tuckAnchor);
    position = mix(position, position.sub(anchor).mul(vec3(...DRAWN_SIZE)).add(anchor), drawn);
    // And the shell comes down onto its rim.
    position = position.sub(vec3(0, tuck.mul(shellRim), 0));
    return { position, normal: normal.div(size).normalize() };
  };
}

/**
 * The star's shape: each arm curls its tip up off the glass by itself, fading out toward the next arm so that
 * the web between them does not tear. `armAngle` is the direction of the first arm, about +y from +x.
 */
function starShape(armAngle: number): Shape {
  return ({ curl }) => {
    const at = positionGeometry;
    const modelled = attribute('normal', 'vec3');
    const radius = max(at.xz.length(), 1e-4);
    const out = at.xz.div(radius);
    const fifth = (Math.PI * 2) / 5;
    // The angle from the first arm, about +y, in fifths of a turn.
    const turns = atan(at.z.negate(), at.x).sub(armAngle).div(fifth);
    const nearest = floor(turns.add(0.5));
    const arm = int(mod(nearest, 5));
    const fromArm = turns.sub(nearest).mul(fifth);
    const full = (curl.element(arm) as unknown as THREE.Node<'float'>).mul(CURL_ANGLE);

    // The curl's angle, its growth outward, and toward the web: each a smoothstep and its slope.
    const along = radius.sub(CURL_FROM).div(0.5 - CURL_FROM).saturate();
    const aside = fromArm.abs().sub(CURL_FADE_FROM).div(fifth / 2 - CURL_FADE_FROM).saturate();
    const grown = smoothstep(0, 1, along);
    const kept = smoothstep(0, 1, aside).oneMinus();
    const angle = full.mul(grown).mul(kept);
    const perRadius = full.mul(kept).mul(along.mul(along.oneMinus()).mul(6 / (0.5 - CURL_FROM)));
    // By the angle about +y from +x toward +z, which runs against `fromArm`.
    const perTurn = full.mul(grown).mul(aside.mul(aside.oneMinus()).mul(6 / (fifth / 2 - CURL_FADE_FROM))).mul(fromArm.sign());

    const c = cos(angle), s = sin(angle);
    const beyond = max(radius.sub(CURL_FROM), 0);
    const reach = radius.sub(beyond).add(beyond.mul(c)).sub(at.y.mul(s));
    const height = beyond.mul(s).add(at.y.mul(c)).add(STAR_LIFT);

    // The surface's three directions as bent, each as (outward, up, around): along the radius, up and around.
    const lever = beyond.mul(s).add(at.y.mul(c)).negate();
    const lift = beyond.mul(c).sub(at.y.mul(s));
    const inner = step(radius, float(CURL_FROM));
    const outwardRun = vec3(mix(c, float(1), inner).add(lever.mul(perRadius)), s.add(lift.mul(perRadius)), 0);
    const upRun = vec3(s.negate(), c, 0);
    const aroundRun = vec3(lever.mul(perTurn).div(radius), lift.mul(perTurn).div(radius), reach.div(radius));
    // Around is (-out.z, out.x): the model's normal in those directions, carried through the bend.
    const radial = modelled.x.mul(out.x).add(modelled.z.mul(out.y));
    const round = modelled.z.mul(out.x).sub(modelled.x.mul(out.y));
    const bent = upRun.cross(aroundRun).mul(radial)
      .add(aroundRun.cross(outwardRun).mul(modelled.y))
      .add(outwardRun.cross(upRun).mul(round));

    return {
      position: vec3(out.x.mul(reach), height, out.y.mul(reach)),
      normal: vec3(
        out.x.mul(bent.x).sub(out.y.mul(bent.z)),
        bent.y,
        out.y.mul(bent.x).add(out.x.mul(bent.z)),
      ).normalize(),
    };
  };
}

const livened = () => saturation(materialColor.rgb, SATURATION).max(0).mul(BRIGHTNESS);

/** Wet, soft skin that the light behind shines through where it is thin (the green mask). */
function softSkin(
  source: THREE.MeshStandardMaterial,
  water: WaterTint,
  roughness: number,
  clearcoat: number,
  colour: THREE.Node<'vec3'>,
  thinness: THREE.Node<'float'>,
) {
  const masks = attribute('color', 'vec4');
  const material = new THREE.MeshSSSNodeMaterial({
    map: source.map,
    normalMap: source.normalMap,
    aoMap: source.aoMap,
    roughness,
    clearcoat,
    clearcoatRoughness: 0.2,
  });
  material.normalScale.copy(source.normalScale);
  material.colorNode = colour;
  material.emissiveNode = tankBounce(colour, water).mul(materialAO).mul(BOUNCE_GAIN);
  letLightThrough(material, colour, thinness);
  material.receivedShadowPositionNode = positionWorld.add(THIN_SHADOW_OFFSET.mul(masks.g));
  return material;
}

export function createSnailSkin(source: THREE.MeshStandardMaterial, poses: Poses, shape: SnailShape, water: WaterTint) {
  const thinness = attribute('color', 'vec4').g;
  const material = softSkin(source, water, 0.35, 0.7, livened().mul(BODY_SHADE), max(thinness, BODY_THINNESS));
  material.positionNode = crawlerPosition(poses, snailShape(shape));
  return material;
}

export function createSnailShell(source: THREE.MeshStandardMaterial, poses: Poses, shape: SnailShape, water: WaterTint) {
  const material = new THREE.MeshPhysicalNodeMaterial({
    map: source.map,
    normalMap: source.normalMap,
    aoMap: source.aoMap,
    roughness: 0.4,
    clearcoat: 0.6,
    clearcoatRoughness: 0.12,
  });
  material.normalScale.copy(source.normalScale);
  const colour = livened();
  material.colorNode = colour;
  material.emissiveNode = tankBounce(colour, water).mul(materialAO).mul(BOUNCE_GAIN);
  material.positionNode = crawlerPosition(poses, snailShape(shape));
  return material;
}

export function createStarSkin(source: THREE.MeshStandardMaterial, poses: Poses, armAngle: number, water: WaterTint) {
  const colour = livened();
  // The scan's red patches, broken up: here strong, there giving way to the blue-grey round them.
  const at = positionGeometry.xz.mul(PATCH_CLOUDS * Math.PI * 2);
  const cloud = sin(at.x.add(sin(at.y.mul(0.7)).mul(2))).mul(sin(at.y.add(sin(at.x.mul(0.6)).mul(2)))).mul(0.5).add(0.5);
  const redness = smoothstep(0.02, 0.25, colour.r.sub(max(colour.g, colour.b)));
  const muted = mix(colour, vec3(...BETWEEN_PATCHES), redness.mul(mix(float(PATCH_FADE[0]), float(PATCH_FADE[1]), cloud)));
  const material = softSkin(source, water, 0.5, 0.35, muted, attribute('color', 'vec4').g);
  material.positionNode = crawlerPosition(poses, starShape(armAngle));
  return material;
}
