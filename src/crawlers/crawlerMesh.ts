// The snail and the bat star as drawn: one mesh for each part of their models, posed each frame from the
// simulation, and their marks on the glass.
import * as THREE from 'three/webgpu';
import { LIGHT_PART } from '../fish/fishMesh';
import { bakedGeometry } from '../renderer/modelParts';
import { SNAIL_LENGTH, STAR_ACROSS, TRAIL_MARKS, type Crawlers, type SnailState, type StarState } from '../sim/crawlers';
import { PANES, type PaneId } from '../sim/paneGlass';
import { tankScale, type TankDims } from '../sim/tank';
import { rotate } from '../sim/turn';
import { LAYER_FULL_DETAIL, LAYER_LIGHT_DETAIL } from '../water/mirrors';
import type { WaterTint } from '../water/waterTint';
import { createPoses, createSnailShell, createSnailSkin, createStarSkin, type Poses, type SnailShape } from './crawlerMaterial';
import { cleanStreak, contactShades, SHADE_LIFT, STREAK_LIFT } from './glassMarks';

export type CrawlerModels = { snail: THREE.Group; batstar: THREE.Group };

export type CrawlerMesh = {
  object: THREE.Group;
  /** Poses both a fraction `alpha` of the way from the step before. */
  write(crawlers: Crawlers, alpha: number): void;
  /** Frees the geometries and materials. The models, and their textures, stay as they were. */
  dispose(): void;
};

/** How far the light from above throws each contact shade down a pane, metres in the 130 cm tank. */
const SNAIL_SHADE_DROP = 0.0035;
const STAR_SHADE_DROP = 0.001;

/** The models' `color` attribute holds shader masks, which GLTFLoader would otherwise paint on. */
export function keepMasksOffColour(model: THREE.Group): THREE.Group {
  model.traverse((object) => {
    if (object instanceof THREE.Mesh) (object.material as THREE.MeshStandardMaterial).vertexColors = false;
  });
  return model;
}

function partsOf(model: THREE.Group): THREE.Mesh[] {
  model.updateMatrixWorld(true);
  const parts: THREE.Mesh[] = [];
  model.traverse((part) => {
    if (part instanceof THREE.Mesh) parts.push(part);
  });
  return parts;
}

/** The extra `name` the model's script gave the mesh, which a model without it fails to build with. */
function extra<T>(parts: THREE.Mesh[], name: string): T {
  const value = parts.map((part) => part.userData[name] as T | undefined).find((one) => one !== undefined);
  if (value === undefined) throw new Error(`the model has no mesh with ${name}`);
  return value;
}

/** `models` are the loaded scenes, which are left unchanged: see the ownership rule on `Models`. */
export function createCrawlerMesh(models: CrawlerModels, d: TankDims, water: WaterTint): CrawlerMesh {
  const scale = tankScale(d);
  const length = SNAIL_LENGTH * scale;
  const across = STAR_ACROSS * scale;
  const snailParts = partsOf(models.snail);
  const starParts = partsOf(models.batstar);
  const shape: SnailShape = {
    feelerRoot: extra(snailParts, 'feelerRoot'),
    tuckAnchor: extra(snailParts, 'tuckAnchor'),
    shellRim: extra(snailParts, 'shellRim'),
  };
  const armAngle = extra<number>(starParts, 'armAngle');

  const object = new THREE.Group();
  object.name = 'crawlers';
  const geometries: THREE.BufferGeometry[] = [];
  const materials = new Map<THREE.Material, THREE.Material>();
  const snailPoses = createPoses('snail', length);
  const starPoses = createPoses('star', across);
  // Without end until the first `write`, so that compiling ahead, which skips what is culled, prepares them.
  const endless = () => new THREE.Sphere(new THREE.Vector3(), Infinity);
  const spheres = { snail: endless(), star: endless() };

  function addParts(parts: THREE.Mesh[], sphere: THREE.Sphere, build: (source: THREE.MeshStandardMaterial) => THREE.Material): void {
    for (const part of parts) {
      const source = part.material as THREE.MeshStandardMaterial;
      let material = materials.get(source);
      if (!material) materials.set(source, (material = build(source)));
      const geometry = bakedGeometry(part);
      geometry.boundingSphere = sphere;
      geometries.push(geometry);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = part.name;
      // The light versions are drawn in mirrors and shadows.
      const light = part.name.endsWith(LIGHT_PART);
      mesh.layers.set(light ? LAYER_LIGHT_DETAIL : LAYER_FULL_DETAIL);
      mesh.castShadow = light;
      mesh.receiveShadow = true;
      object.add(mesh);
    }
  }
  addParts(snailParts, spheres.snail, (source) =>
    (source.name.endsWith('_shell') ? createSnailShell : createSnailSkin)(source, snailPoses, shape, water));
  addParts(starParts, spheres.star, (source) => createStarSkin(source, starPoses, armAngle, water));

  // The snail's shade and the star's.
  const shades = contactShades(2);
  const streak = cleanStreak(TRAIL_MARKS);
  object.add(shades.object, streak.object);

  const forward = { x: 0, y: 0, z: 0 };

  /** The shade of an animal on `pane`, under (`x`, `y`, `z`), turned as its front lies on the pane. */
  function shade(
    index: number, pane: PaneId, x: number, y: number, z: number,
    front: { x: number; y: number; z: number }, alongHalf: number, acrossHalf: number, strength: number, arms: number,
    drop: number,
  ): void {
    const { ux, uz, nx, nz, x: paneX, z: paneZ } = PANES[pane];
    // How far off the pane it is: the shade fades as it comes away.
    const off = (x - paneX(d, 0)) * nx + (z - paneZ(d, 0)) * nz;
    const inPlane = front.x * ux + front.z * uz;
    const flat = Math.hypot(inPlane, front.y) || 1;
    const along = inPlane / flat, up = front.y / flat;
    shades.set(
      index,
      x - nx * (off - SHADE_LIFT), y - drop * scale, z - nz * (off - SHADE_LIFT),
      ux * along, up, uz * along, alongHalf,
      -ux * up, along, -uz * up, acrossHalf,
      strength * Math.max(0, 1 - Math.max(0, off) / (0.012 * scale)), arms,
    );
  }

  /** The pane the snail was last on, under which its shade fades as it peels off. */
  let snailPane: PaneId = 'back';

  const poseSnail = (poses: Poses['now'], a: SnailState, b: SnailState, alpha: number) => {
    const mix = (from: number, to: number) => from + (to - from) * alpha;
    poses.place.value.set(mix(a.x, b.x), mix(a.y, b.y), mix(a.z, b.z), mix(a.tuck, b.tuck));
    mixTurn(poses.turn.value, a, b, alpha);
    // The phases are wrapped here, where it is exact: the shader's 32-bit floats lose a large one's fraction.
    const foot = mix(a.footPhase, b.footPhase), feel = mix(a.feelPhase, b.feelPhase);
    poses.motion.value.set(foot % 1, mix(a.footWave, b.footWave), feel % (200 * Math.PI), mix(a.feelers, b.feelers));
  };
  const poseStar = (poses: Poses['now'], a: StarState, b: StarState, alpha: number) => {
    poses.place.value.set(a.x + (b.x - a.x) * alpha, a.y + (b.y - a.y) * alpha, a.z + (b.z - a.z) * alpha, 0);
    mixTurn(poses.turn.value, a, b, alpha);
    const curl = poses.curl.array as number[];
    for (let arm = 0; arm < 5; arm++) curl[arm] = a.curl[arm]! + (b.curl[arm]! - a.curl[arm]!) * alpha;
  };

  let written = false;

  /** Keeps this frame's pose as the last one's. */
  const keep = ({ now, before }: Poses) => {
    before.place.value.copy(now.place.value);
    before.turn.value.copy(now.turn.value);
    before.motion.value.copy(now.motion.value);
    const from = now.curl.array as number[];
    const to = before.curl.array as number[];
    for (let arm = 0; arm < 5; arm++) to[arm] = from[arm]!;
  };

  return {
    object,
    write(crawlers, alpha) {
      const { snail, star, previous } = crawlers;
      if (written) {
        keep(snailPoses);
        keep(starPoses);
      }
      poseSnail(snailPoses.now, previous.snail, snail, alpha);
      poseStar(starPoses.now, previous.star, star, alpha);
      // The wrapped phases must not jump back between the two frames.
      if (written) {
        const now = snailPoses.now.motion.value, before = snailPoses.before.motion.value;
        before.x += Math.round(now.x - before.x);
      } else {
        written = true;
        keep(snailPoses);
        keep(starPoses);
      }

      const place = snailPoses.now.place.value;
      spheres.snail.center.set(place.x, place.y, place.z);
      spheres.snail.radius = length * 1.2;
      const starPlace = starPoses.now.place.value;
      spheres.star.center.set(starPlace.x, starPlace.y, starPlace.z);
      spheres.star.radius = across;

      if (snail.pane) snailPane = snail.pane;
      rotate(snail, 1, 0, 0, forward);
      shade(0, snailPane, place.x, place.y, place.z, forward, length * 0.62, length * 0.45,
        snail.pane ? snail.contact : 0, 0, SNAIL_SHADE_DROP);
      // The star's first arm lies `armAngle` from its front, toward its -z.
      rotate(star, Math.cos(armAngle), 0, -Math.sin(armAngle), forward);
      // The star hugs the glass, so its shade is close and faint.
      shade(1, star.pane, starPlace.x, starPlace.y, starPlace.z, forward, across * 0.53, across * 0.53, 0.55, 5,
        STAR_SHADE_DROP);

      const { trail } = crawlers;
      for (let i = 0; i < trail.length; i++) {
        const mark = trail[i]!;
        const { ux, uz, nx, nz } = PANES[mark.pane];
        const half = length * 0.2;
        streak.set(
          i, mark.x + nx * STREAK_LIFT, mark.y, mark.z + nz * STREAK_LIFT,
          ux, 0, uz, half, 0, 1, 0, half, mark.strength, 0,
        );
      }
    },
    dispose() {
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials.values()) material.dispose();
      shades.dispose();
      streak.dispose();
    },
  };
}

/** Sets `out` a share `t` of the way from turn `a` to turn `b`. */
function mixTurn(out: THREE.Vector4, a: SnailState | StarState, b: SnailState | StarState, t: number): void {
  const sign = a.qx * b.qx + a.qy * b.qy + a.qz * b.qz + a.qw * b.qw < 0 ? -1 : 1;
  out.set(
    a.qx + (sign * b.qx - a.qx) * t,
    a.qy + (sign * b.qy - a.qy) * t,
    a.qz + (sign * b.qz - a.qz) * t,
    a.qw + (sign * b.qw - a.qw) * t,
  ).normalize();
}
