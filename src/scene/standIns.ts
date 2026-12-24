// Simple shapes that hold the place of the gravel, decor, plants and fish until the real models arrive.
import {
  color,
  float,
  mix,
  mx_noise_float,
  mx_worley_noise_float,
  positionGeometry,
  positionWorld,
  smoothstep,
  transformNormalToView,
  vec3,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { Sway } from '../flora/sway';
import { groundHeight, type Placement } from '../sim/layout';
import { createRng } from '../sim/rng';
import type { TankDims } from '../sim/tank';

/** Gravel grid cells per metre. */
const GRAVEL_SEGMENTS = 100;
/** Pebbles per metre across the gravel. */
const PEBBLE_FREQUENCY = 120;
const PLANT_BLADES = 10;
const BLADE_SEGMENTS = 8;
const PLANT_SEED = 3;

/** Decor is sunk this share of its height into the gravel, so no base floats on a slope. */
const SINK_SHARE = 0.08;

/** Height of a piece of decor's base: a little under the gravel surface at its place. */
function baseHeight(p: Placement, d: TankDims): number {
  return groundHeight(p.x, p.z, d) - p.height * SINK_SHARE;
}

function createGravel(d: TankDims): THREE.Mesh {
  const geometry = new THREE.PlaneGeometry(
    d.width,
    d.depth,
    Math.ceil(d.width * GRAVEL_SEGMENTS),
    Math.ceil(d.depth * GRAVEL_SEGMENTS),
  );
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) position.setY(i, groundHeight(position.getX(i), position.getZ(i), d));
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.85 });
  const xz = positionWorld.xz;
  const tone = mx_noise_float(xz.mul(PEBBLE_FREQUENCY * 0.7)).add(0.5).saturate();
  const slate = smoothstep(0.2, 0.45, mx_noise_float(xz.mul(PEBBLE_FREQUENCY * 0.45).add(17.3)));
  // Worley noise is the distance to the nearest pebble centre, so the gaps between pebbles go dark.
  const gap = smoothstep(0.35, 0.8, mx_worley_noise_float(xz.mul(PEBBLE_FREQUENCY)));
  const pebble = mix(mix(color(0xb59a72), color(0xf6e6c8), tone), color(0x6b7880), slate);
  material.colorNode = pebble.mul(mix(float(1), float(0.4), gap));

  const gravel = new THREE.Mesh(geometry, material);
  gravel.receiveShadow = true;
  return gravel;
}

function solid(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createVolcano({ radius: r, height: h }: Placement): THREE.Object3D[] {
  // Profile from the foot up to the crater rim and down into the crater, as [radius, height] fractions.
  const profile = [
    [1, 0], [0.82, 0.12], [0.62, 0.34], [0.46, 0.58], [0.34, 0.8], [0.27, 0.98], [0.22, 1], [0.15, 0.9], [0, 0.87],
  ].map(([pr, ph]) => new THREE.Vector2(pr * r, ph * h));
  const geometry = new THREE.LatheGeometry(profile, 48);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const angle = Math.atan2(position.getX(i), position.getZ(i));
    // Ridges and gullies, never wider than the profile.
    const ridge = 0.86 + 0.08 * Math.sin(angle * 7 + position.getY(i) * 30) + 0.06 * Math.sin(angle * 13);
    // A broken crater rim, never higher than the profile.
    const rim = position.getY(i) > h * 0.85 ? 0.95 + 0.05 * Math.sin(angle * 5) * Math.sin(angle * 11) : 1;
    position.setXYZ(i, position.getX(i) * ridge, position.getY(i) * rim, position.getZ(i) * ridge);
  }
  geometry.computeVertexNormals();

  const rock = new THREE.MeshStandardNodeMaterial({ roughness: 0.9, side: THREE.DoubleSide });
  const grain = mx_noise_float(positionGeometry.mul(vec3(32, 18, 32))).add(0.5).saturate();
  const moss = smoothstep(0.1, 0.4, mx_noise_float(positionGeometry.mul(18))).mul(smoothstep(h * 0.7, 0, positionGeometry.y));
  // Scorched dark toward the crater, with a dim lava glow along its rim.
  const scorched = smoothstep(h * 0.75, h * 0.95, positionGeometry.y);
  const stone = mix(mix(color(0x2c201a), color(0x806656), grain), color(0x3d5a24), moss);
  rock.colorNode = mix(stone, color(0x160a06), scorched);
  rock.emissiveNode = color(0xff4a00).mul(smoothstep(h * 0.86, h * 0.98, positionGeometry.y).mul(grain.add(0.6)));

  const lava = new THREE.MeshStandardNodeMaterial({ color: 0x2a0c04, roughness: 0.8 });
  lava.emissiveNode = color(0xff4400).mul(3);
  const glow = new THREE.Mesh(new THREE.CircleGeometry(r * 0.17, 24), lava);
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = h * 0.91;

  return [solid(geometry, rock), glow];
}

function createTiki({ radius: r, height: h }: Placement, wood: THREE.Material, dark: THREE.Material): THREE.Object3D[] {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const block = (material: THREE.Material, width: number, height: number, depth: number, y: number, z: number) => {
    const mesh = solid(box, material, 0, y * h, z * r);
    mesh.scale.set(width * r, height * h, depth * r);
    return mesh;
  };
  const eye = (x: number) => {
    const mesh = block(dark, 0.32, 0.09, 0.1, 0.63, 0.46);
    mesh.position.x = x * r;
    return mesh;
  };
  return [
    block(wood, 1.1, 0.94, 0.9, 0.47, 0),
    block(wood, 1.3, 0.1, 1.05, 0.95, 0),
    block(wood, 1.2, 0.08, 0.35, 0.72, 0.45), // brow
    block(wood, 0.26, 0.28, 0.35, 0.54, 0.52), // nose
    block(dark, 0.7, 0.11, 0.1, 0.28, 0.46), // mouth
    eye(-0.3),
    eye(0.3),
  ];
}

function createChest({ radius: r, height: h }: Placement, wood: THREE.Material): THREE.Object3D[] {
  const width = r * 1.5;
  const depth = r * 0.95;
  const base = h * 0.4;
  const brass = new THREE.MeshStandardNodeMaterial({ color: 0xf5b83a, roughness: 0.35, metalness: 0.3 });

  // Half a cylinder lying along x, domed upward, hinged on its back edge and held open.
  const lidGeometry = new THREE.CylinderGeometry(depth / 2, depth / 2, width, 24, 1, false, 0, Math.PI);
  lidGeometry.rotateZ(Math.PI / 2);
  lidGeometry.scale(1, 0.7, 1);
  lidGeometry.translate(0, 0, depth / 2);
  const lid = solid(lidGeometry, wood, 0, base, -depth / 2);
  lid.rotation.x = -0.55;

  const bandGeometry = new THREE.BoxGeometry(r * 0.12, base * 1.04, depth * 1.04);
  return [
    solid(new THREE.BoxGeometry(width, base, depth), wood, 0, base / 2, 0),
    lid,
    solid(new THREE.BoxGeometry(width * 0.86, h * 0.08, depth * 0.8), brass, 0, base, 0), // treasure
    solid(bandGeometry, brass, -width * 0.32, base / 2, 0),
    solid(bandGeometry, brass, width * 0.32, base / 2, 0),
  ];
}

function createHut({ radius: r, height: h }: Placement, wood: THREE.Material): THREE.Object3D[] {
  const thatch = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, side: THREE.DoubleSide });
  const straw = mx_noise_float(positionGeometry.mul(vec3(160, 22, 160))).add(0.5).saturate();
  thatch.colorNode = mix(color(0x7a5c30), color(0xd2b678), straw);

  const floorTop = h * 0.12;
  const postHeight = h * 0.46;
  const roofHeight = h - floorTop - postHeight;
  const postGeometry = new THREE.CylinderGeometry(r * 0.05, r * 0.06, postHeight, 8);
  const posts = [-1, 1].flatMap((x) =>
    [-1, 1].map((z) => solid(postGeometry, wood, x * r * 0.45, floorTop + postHeight / 2, z * r * 0.45)),
  );
  return [
    solid(new THREE.CylinderGeometry(r * 0.75, r * 0.78, floorTop, 24), wood, 0, floorTop / 2, 0),
    ...posts,
    solid(new THREE.ConeGeometry(r, roofHeight, 32, 1, true), thatch, 0, h - roofHeight / 2, 0),
  ];
}

/** One clump of ribbon leaves that fits a cylinder of radius 1 and height 1; each placement scales it. */
function createBladeGeometry(): THREE.BufferGeometry {
  const random = createRng(PLANT_SEED);
  const positions: number[] = [];
  const indices: number[] = [];
  for (let blade = 0; blade < PLANT_BLADES; blade++) {
    const angle = (blade / PLANT_BLADES) * Math.PI * 2 + random();
    const root = 0.08 + 0.22 * random();
    const lean = 0.1 + 0.3 * random();
    const height = 0.55 + 0.45 * random();
    const halfWidth = 0.14 + 0.08 * random();
    const facing = (random() - 0.5) * 2.4;
    const first = positions.length / 3;
    for (let segment = 0; segment <= BLADE_SEGMENTS; segment++) {
      const t = segment / BLADE_SEGMENTS;
      const out = root + lean * t * t;
      const half = halfWidth * (1 - 0.85 * t * t * t);
      for (const side of [-1, 1]) {
        positions.push(
          Math.sin(angle) * out + side * half * Math.cos(facing),
          height * t,
          Math.cos(angle) * out + side * half * Math.sin(facing),
        );
      }
      if (segment < BLADE_SEGMENTS) {
        const a = first + segment * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function createPlants(plants: readonly Placement[], d: TankDims, sway: Sway): THREE.InstancedMesh {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.6, side: THREE.DoubleSide });
  material.colorNode = mix(color(0x022403), color(0x256a04), positionGeometry.y);
  // The clump is 1 tall, so the untouched y says how far up a leaf a vertex is. The normal below does not
  // depend on the geometry, so bending the leaves leaves it right.
  material.positionNode = sway.position(positionGeometry.y);
  // Thin leaves let light through, so both faces are lit alike, as if tilted toward the lamp.
  material.normalNode = transformNormalToView(vec3(0, 0.8, 0.6)).normalize();

  const mesh = new THREE.InstancedMesh(createBladeGeometry(), material, plants.length);
  const placer = new THREE.Object3D();
  plants.forEach((p, i) => {
    placer.position.set(p.x, baseHeight(p, d), p.z);
    placer.rotation.y = p.rotY;
    placer.scale.set(p.radius, p.height, p.radius);
    placer.updateMatrix();
    mesh.setMatrixAt(i, placer.matrix);
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** The gravel, and a shape standing on it at every placement. */
export function createDecorStandIns(placements: readonly Placement[], d: TankDims, sway: Sway): THREE.Group {
  // Both sides, for the inside of the open chest lid.
  const wood = new THREE.MeshStandardNodeMaterial({ roughness: 0.75, side: THREE.DoubleSide });
  const grain = mx_noise_float(positionWorld.mul(vec3(30, 220, 30))).add(0.5).saturate();
  wood.colorNode = mix(color(0x6b3c1c), color(0xd29450), grain);
  const darkWood = new THREE.MeshStandardNodeMaterial({ color: 0x1c0f07, roughness: 0.9 });

  const group = new THREE.Group();
  group.add(createGravel(d));
  for (const p of placements) {
    let parts: THREE.Object3D[];
    if (p.id === 'volcano') parts = createVolcano(p);
    else if (p.id === 'tiki') parts = createTiki(p, wood, darkWood);
    else if (p.id === 'chest') parts = createChest(p, wood);
    else if (p.id === 'hut') parts = createHut(p, wood);
    else continue; // Plants are instanced together below.
    const piece = new THREE.Group();
    piece.position.set(p.x, baseHeight(p, d), p.z);
    piece.rotation.y = p.rotY;
    piece.add(...parts);
    group.add(piece);
  }
  group.add(createPlants(placements.filter((p) => p.id === 'plant'), d, sway));
  return group;
}

/** An ellipsoid fish with a tail, `length` metres long, facing +x. */
function createFish(length: number, deep: number, skin: THREE.Material, tailSkin: THREE.Material): THREE.Group {
  const body = solid(new THREE.SphereGeometry(1, 32, 16), skin);
  body.scale.set(length * 0.4, (length * deep) / 2, length * 0.09);
  const tailGeometry = new THREE.ConeGeometry(length * 0.16, length * 0.24, 16);
  tailGeometry.rotateZ(-Math.PI / 2);
  tailGeometry.scale(1, 1, 0.12);
  const fish = new THREE.Group();
  fish.add(body, solid(tailGeometry, tailSkin, -length * 0.46, 0, 0));
  return fish;
}

/** The two stand-in fish: a yellow and blue one about 12 cm long, and a smaller orange one. */
export function createFishStandIns(d: TankDims): THREE.Group {
  const heroSkin = new THREE.MeshStandardNodeMaterial({ roughness: 0.35 });
  // On the unit sphere of the body, `positionGeometry.x` runs from -1 at the tail to 1 at the nose.
  heroSkin.colorNode = mix(color(0x1b3fa8), color(0xf5c518), smoothstep(-0.45, -0.25, positionGeometry.x));
  const heroTail = new THREE.MeshStandardNodeMaterial({ color: 0x1b3fa8, roughness: 0.35 });
  const hero = createFish(0.12, 0.55, heroSkin, heroTail);
  hero.position.set(d.width * 0.27, d.height * 0.68, 0);
  hero.rotation.y = -0.2;

  const secondSkin = new THREE.MeshStandardNodeMaterial({ roughness: 0.35 });
  const stripe = smoothstep(0.36, 0.42, positionGeometry.x).mul(smoothstep(0.62, 0.56, positionGeometry.x));
  secondSkin.colorNode = mix(color(0xee8a1c), color(0xf2f2ee), stripe);
  const secondTail = new THREE.MeshStandardNodeMaterial({ color: 0xee8a1c, roughness: 0.35 });
  const second = createFish(0.09, 0.4, secondSkin, secondTail);
  second.position.set(-d.width * 0.075, d.height * 0.5, d.depth * 0.15);
  second.rotation.y = -0.35;

  const group = new THREE.Group();
  group.add(hero, second);
  return group;
}
