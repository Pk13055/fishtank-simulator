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
    let normal: THREE.Node<'vec3'> = mix(modelled, aboutY(aboutZ(modelled, nod), sway), onFeeler);

    // A wave runs forward through the foot: its margin spreads, gathers and ripples.
    const along = TWO_PI.mul(position.x.mul(FOOT_WAVES).add(footPhase));
    const margin = sole.mul(footWave);
    const overSole = smoothstep(0, 0.04, at.y);
    position = position.add(vec3(
      margin.mul(cos(along)).mul(FOOT_ALONG),
      margin.mul(overSole).mul(sin(along).add(1)).mul(FOOT_UP / 2),
      margin.mul(side).mul(sin(along)).mul(FOOT_OUT),
    ));
    const slope = margin.mul(overSole).mul(cos(along)).mul((FOOT_UP / 2) * FOOT_WAVES * Math.PI * 2);
    normal = vec3(normal.x.sub(slope.mul(normal.y)), normal.y, normal.z);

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
 * The star's shape: each arm curls its tip up off the glass by itself. `armAngle` is the direction of the first
 * arm, about +y from +x.
 */
function starShape(armAngle: number): Shape {
  return ({ curl }) => {
    const at = positionGeometry;
    const modelled = attribute('normal', 'vec3');
    const radius = max(at.xz.length(), 1e-4);
    const out = at.xz.div(radius);
    const fifth = (Math.PI * 2) / 5;
    const arm = int(mod(floor(atan(at.z.negate(), at.x).sub(armAngle).div(fifth).add(0.5)), 5));
    const angle = (curl.element(arm) as unknown as THREE.Node<'float'>)
      .mul(CURL_ANGLE)
      .mul(smoothstep(CURL_FROM, 0.5, radius));
    const c = cos(angle), s = sin(angle);
    const beyond = max(radius.sub(CURL_FROM), 0);
    const reach = radius.sub(beyond).add(beyond.mul(c)).sub(at.y.mul(s));
    const height = beyond.mul(s).add(at.y.mul(c)).add(STAR_LIFT);
    const radialNormal = modelled.x.mul(out.x).add(modelled.z.mul(out.y));
    const turnedRadial = radialNormal.mul(c).sub(modelled.y.mul(s));
    const change = turnedRadial.sub(radialNormal);
    return {
      position: vec3(out.x.mul(reach), height, out.y.mul(reach)),
      normal: vec3(
        modelled.x.add(out.x.mul(change)),
        radialNormal.mul(s).add(modelled.y.mul(c)),
        modelled.z.add(out.y.mul(change)),
      ),
    };
  };
}

const livened = () => saturation(materialColor.rgb, SATURATION).max(0).mul(BRIGHTNESS);

/** Wet, soft skin that the light behind shines through where it is thin (the green mask). */
function softSkin(source: THREE.MeshStandardMaterial, water: WaterTint, roughness: number, clearcoat: number) {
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
  const colour = livened();
  material.colorNode = colour;
  material.emissiveNode = tankBounce(colour, water).mul(materialAO).mul(BOUNCE_GAIN);
  letLightThrough(material, colour, masks.g);
  material.receivedShadowPositionNode = positionWorld.add(THIN_SHADOW_OFFSET.mul(masks.g));
  return material;
}

export function createSnailSkin(source: THREE.MeshStandardMaterial, poses: Poses, shape: SnailShape, water: WaterTint) {
  const material = softSkin(source, water, 0.35, 0.7);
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
  const material = softSkin(source, water, 0.5, 0.35);
  material.positionNode = crawlerPosition(poses, starShape(armAngle));
  return material;
}
