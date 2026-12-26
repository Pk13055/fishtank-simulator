import { color, mix, positionLocal, smoothstep } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { createCrawlerMesh, type CrawlerModels } from '../crawlers/crawlerMesh';
import { createAirStones } from '../decor/airStone';
import { createGlass } from '../decor/glass';
import { createReef } from '../decor/reef';
import { createGravel, readGravelModel } from '../decor/gravel';
import { createProps, readPropModels, type PropModels } from '../decor/props';
import { createPelletMesh } from '../food/pelletMesh';
import { createFishMesh } from '../fish/fishMesh';
import { rosterOf, SPECIES, type SpeciesName } from '../fish/species';
import type { LeafTextures } from '../flora/leafTextures';
import { createPlants } from '../flora/plants';
import { createSway } from '../flora/sway';
import type { Quality } from '../renderer/quality';
import { createCrawlers } from '../sim/crawlers';
import { sunNow, type DayClock, type LampSwitch } from '../sim/dayClock';
import { sunAt, type SunState } from '../sim/dayCycle';
import { createFood, foodBed } from '../sim/food';
import { createFishSim } from '../sim/fishMotion';
import { bubbleSources, fishObstacles, layoutDecor, layoutReef, layoutRocks, layoutRubble, pointsOfInterest, reefObstacles } from '../sim/layout';
import { createLean } from '../sim/lean';
import type { Sight } from '../sim/cursor';
import { createRng } from '../sim/rng';
import { sightAt } from '../sim/sight';
import type { Settings } from '../sim/settings';
import { createStir, stirPoint } from '../sim/stir';
import { cameraDriftX, cameraFrame, TANK, type TankDims } from '../sim/tank';
import { beamSpans, windowOnPane } from '../sim/windowGeometry';
import { LAYER_UNRESOLVED } from '../renderer/unresolvedPass';
import type { Pointer } from '../ui/pointer';
import { createBubbles } from '../water/bubbles';
import { createCaustics } from '../water/caustics';
import { createLeanNodes } from '../water/lean';
import { createMirrors, LAYER_DIRECT, LAYER_LIGHT_DETAIL } from '../water/mirrors';
import { createRipples } from '../water/ripples';
import { createShafts, lampShaftGain, LAYER_SHAFTS, type Shafts } from '../water/shafts';
import { createSpecks } from '../water/specks';
import { createWaterTint } from '../water/waterTint';
import { FramedCamera } from './framedCamera';
import { DEFAULT_FILL, fillLight, LAMP_COLOUR } from './lamp';
import { createSun } from './sun';
import { createBackWindow } from './window';

/**
 * Height of the lamp above the framed height. The water reaches higher, but the lamp's light on the scene is
 * tuned for this distance.
 */
const LAMP_ABOVE_SURFACE = 1.2;
/** Share of the lamp's cone over which its light fades out. */
const LAMP_PENUMBRA = 0.25;
/** Light arriving at the tank floor, straight below the lamp, with the lamp off and at full strength. */
const LAMP_FLOOR_LIGHT_OFF = 0.5;
const LAMP_FLOOR_LIGHT_FULL = 9;
/**
 * Shares of the lamp's light by the time of day: at full sun, as eyes adjust to it, so that the sun's patch and
 * beams read, and without sun, so that the evening is dim.
 */
const LAMP_SHARE_SUNLIT = 0.3;
const LAMP_SHARE_UNLIT = 0.4;
/**
 * Factors on the lamp's shafts, per colour, without sun: against the dark window and water they would otherwise
 * be the brightest thing in the upper picture, and grey-white.
 */
const UNLIT_SHAFTS = new THREE.Vector3(0.5, 0.65, 0.72);
const FULL_SHAFTS = new THREE.Vector3(1, 1, 1);
/** Factor on the environment's fill at full sun: light bounced about the sunlit tank, which keeps the near sides readable. */
const SUNLIT_FILL_GAIN = 1.1;
/** Light the full sun adds to the bubbles and specks, as a share of the lamp's at its default strength. */
const SUN_ON_BILLBOARDS = 0.6;
/** Share of the sun's shafts left at the floor, so that they do not grey the decor or haze the gravel. */
const SUN_SHAFTS_AT_FLOOR = 0.04;
/** Seed of the fish's wandering. */
const FISH_SEED = 1;
/** Seed of how the food falls. */
const FOOD_SEED = 17;
/**
 * Seed of the snail's and the star's wandering, picked for a good first quarter of an hour: the snail starts high by
 * the window, is mostly in sight, and its first falls and its righting are seen.
 */
const CRAWLER_SEED = 5;

/**
 * The loaded models, by name: loaded once, and every tank is built from them.
 *
 * Ownership: a tank owns its geometries and materials, and disposes them with itself; a loaded model owns its
 * textures and source buffers, which live as long as the page, as do the painted leaf textures. So nothing in a
 * tank may share a geometry or a material with a loaded model: it takes a copy (attributes and index too), and
 * only the textures are shared.
 */
export type Models = PropModels & CrawlerModels & {
  fish: Record<SpeciesName, THREE.Group>;
  reef: THREE.Group;
  leaves: LeafTextures;
  gravel: THREE.Group;
};

/** What goes on in a tank, apart from how it is drawn. */
export type TankLife = {
  fish: ReturnType<typeof createFishSim>;
  /** What there is for the fish to eat. */
  food: ReturnType<typeof createFood>;
  crawlers: ReturnType<typeof createCrawlers>;
  stir: ReturnType<typeof createStir>;
  lean: ReturnType<typeof createLean>;
  /** Steps simulated, and the clicks the pointer had counted. */
  stepped: number;
  stepSeconds: number;
  clicks: number;
};

export type TankScene = {
  /** For a tank that takes this one's place. */
  life: TankLife;
  /** Inside size of the water, metres. */
  dims: TankDims;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  keyLight: THREE.SpotLight;
  /** The mirror panes, each of which renders the scene again when it is drawn or compiled. */
  mirrors: readonly THREE.Object3D[];
  /** The light shafts, which a pass of their own draws, or null at a tier without them. */
  shafts: Shafts | null;
  /**
   * Advances the simulation by one fixed step, to `time` seconds of the game, with the pointer as it is now, or null
   * for none. The pointer is seen from where the camera is at `time`, whatever has been drawn.
   */
  step(dt: number, pointer: Pointer | null, time: number): void;
  /** Poses the frame: `alpha` is the fraction of a step since the last one, `time` the seconds to draw. */
  update(alpha: number, time: number): void;
  /** Applies clarity and lamp strength. */
  applySettings(s: Settings): void;
  dispose(): void;
};

/** Soft blue-green fill and reflections, brighter from above, with nothing recognisable in it. */
function createEnvironment(renderer: THREE.WebGPURenderer): THREE.RenderTarget {
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide });
  const up = positionLocal.normalize().y;
  material.colorNode = mix(
    mix(color(0x3a362c), color(0x5b8290), smoothstep(-0.8, 0.1, up)),
    color(0xdcebee),
    smoothstep(0.1, 0.95, up),
  );
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), material);
  const source = new THREE.Scene();
  source.add(dome);

  const generator = new THREE.PMREMGenerator(renderer);
  const target = generator.fromScene(source);
  generator.dispose();
  dome.geometry.dispose();
  material.dispose();
  return target;
}

/** The tank: camera, lamp, water and contents. The renderer must be initialised. */
export function createTankScene(ctx: {
  renderer: THREE.WebGPURenderer;
  quality: Quality;
  settings: Settings;
  /** The caller's, read every frame: where the day is. */
  clock: DayClock;
  /** The caller's: what the lamp is at, of the strength the settings give it. */
  lampSwitch: LampSwitch;
  /** Whether the snail loses its grip at once (`?snail=fall`). */
  snailFalls: boolean;
  /** The caller's, as `Models` says. */
  models: Models;
  /** The life of another tank scene, to carry on with: the fish, the snail and the star, and the stir. */
  life?: TankLife;
}): TankScene {
  const d = TANK;
  const frame = cameraFrame(d);

  const scene = new THREE.Scene();
  const camera = new FramedCamera();
  camera.position.set(0, frame.y, frame.z);
  camera.lookAt(0, frame.targetY, 0);

  // The cone just covers the corners of the tank at the framed height.
  const coneAngle = Math.atan(Math.hypot(d.width / 2, d.depth / 2) / LAMP_ABOVE_SURFACE);
  const keyLight = new THREE.SpotLight(LAMP_COLOUR, 1, 0, coneAngle, LAMP_PENUMBRA);
  const lampHeight = d.framedHeight + LAMP_ABOVE_SURFACE;
  keyLight.position.set(0, lampHeight, 0);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.setScalar(ctx.quality.shadowMap);
  keyLight.shadow.camera.near = LAMP_ABOVE_SURFACE - 0.05;
  keyLight.shadow.camera.far = lampHeight + 0.05;
  // Without it the volcano and the ruin, lit at a grazing angle, shade themselves in stripes.
  keyLight.shadow.normalBias = 0.003;
  // Rendered once per frame and shared with the mirror cameras, which would otherwise each render it again.
  // `update` asks for it, so anything that renders without calling `tank.update` gets the previous shadow.
  keyLight.shadow.autoUpdate = false;
  // A layer of its own keeps three from copying the layers of whichever camera asks for the shadow.
  keyLight.shadow.camera.layers.enable(LAYER_DIRECT);

  const waterTint = createWaterTint(d);
  // The models' parts are looked up before anything is allocated on the GPU, so that a model that lacks one
  // fails the build with nothing to free.
  const roster = rosterOf(SPECIES);
  const fish = roster.schools.map(({ name, first }) =>
    createFishMesh(ctx.models.fish[name], SPECIES[name], SPECIES[name].count, waterTint, first));
  const fishObjects = fish.map(({ object }) => object);
  const gravelParts = readGravelModel(ctx.models.gravel);
  const propParts = readPropModels(ctx.models);

  const leanNodes = createLeanNodes();
  const sway = createSway(d, leanNodes);
  const decor = layoutDecor();
  const reefPieces = layoutReef();
  const reefRocks = layoutRocks();
  const reef = createReef(ctx.models, reefPieces, d, {
    water: waterTint,
    sway,
    rocks: reefRocks,
    ruins: decor.filter((p) => p.id === 'ruin'),
    patches: layoutRubble(),
  });
  const reefSolids = reefObstacles(reefPieces, reefRocks, d);
  const obstacles = [...fishObstacles(decor), ...reefSolids];

  const environment = createEnvironment(ctx.renderer);
  scene.environment = environment.texture;
  scene.fogNode = waterTint.fogNode;
  // What no mesh covers adds nothing to the shafts.
  scene.background = new THREE.Color(0);

  const sources = bubbleSources();
  // As old as the bubbles of the life it carries on, so that it rings where and when they surface.
  const ripples = createRipples(
    ctx.renderer, d, ctx.quality.ripple, sources, ctx.life ? ctx.life.stepped * ctx.life.stepSeconds : 0,
  );
  const mirrors = createMirrors(d, camera, ctx.quality);
  const backWindow = createBackWindow(ctx.renderer, d, waterTint);
  const glass = createGlass(d, waterTint, backWindow.materials, ctx.quality.sideMirrors);
  const contents = new THREE.Group();
  const crawlerMesh = createCrawlerMesh(ctx.models, d, waterTint);
  const plants = createPlants(decor, d, ctx.models.leaves, waterTint, sway);
  const props = createProps(d, decor, propParts);
  contents.add(glass, createGravel(d, decor, gravelParts, ctx.quality.pebbles), props.object, reef.object, keyLight);

  const createLife = (food = createFood(d, createRng(FOOD_SEED), foodBed(d, decor, reefRocks))): TankLife => ({
    food,
    fish: createFishSim(roster.specs, d, obstacles, createRng(FISH_SEED), pointsOfInterest(), food),
    crawlers: createCrawlers(d, decor, reefSolids, createRng(CRAWLER_SEED), { startFalling: ctx.snailFalls }),
    stir: createStir(),
    lean: createLean(),
    stepped: 0,
    stepSeconds: 0,
    clicks: 0,
  });
  const life = ctx.life ?? createLife();
  const { food, fish: fishSim, crawlers, stir, lean } = life;

  const pellets = createPelletMesh();
  const bubbles = createBubbles(d, sources, leanNodes, props.lavaGlow);
  const specks = createSpecks(d, sources, leanNodes);
  // The volcano and the chest have no stone of their own.
  contents.add(createAirStones(d, decor, sources.filter((source) => source.rhythm === 'lazy')));
  // Scratch for finding the point under the pointer.
  const under = new THREE.Vector3();
  /** The view ray through the pointer, which the water is stirred along and the fish see. */
  const sight: Sight = { origin: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 0 } };
  /** The same for the last click, and the point it was on. */
  const clicked: Sight = { origin: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 0 } };
  const over = new THREE.Vector3();
  // The time of the last frame drawn, for the motion of the plants since then.
  let drawnTime: number | undefined;

  for (const root of [contents, plants.object, ...fishObjects, crawlerMesh.object, pellets.object, ...mirrors.objects]) {
    root.traverse((object) => {
      object.updateMatrix();
      object.matrixAutoUpdate = false;
    });
  }
  scene.add(contents, plants.object, ...fishObjects, crawlerMesh.object, pellets.object, bubbles.object, specks.object, ...mirrors.objects);

  // The lamp's light: patterned by the ripples, and seen as shafts in the water.
  const caustics = createCaustics(ctx.renderer, ripples, keyLight, d, ctx.quality.caustics);
  keyLight.map = caustics.texture;
  keyLight.layers.enable(LAYER_SHAFTS);
  // The sun is aimed anew each frame, so it stays out of the static objects above.
  const sun = createSun(ctx.renderer, d, ctx.quality);
  scene.add(sun.light, sun.light.target);
  const lampGain = new THREE.Vector3();
  const pane = windowOnPane(d);
  const shafts = createShafts(d, ctx.quality.shaftSteps, [
    { light: keyLight, gain: lampGain, beamsFrom: lampHeight },
    {
      light: sun.light,
      gain: sun.shaftGain,
      atFloor: SUN_SHAFTS_AT_FLOOR,
      panes: { rays: sun.rays, from: sun.light.position, spans: beamSpans(pane), footY: (pane.cross + pane.top) / 2, barsAt: sun.barsAt },
    },
  ], ripples);
  if (ctx.quality.shaftSteps > 0) scene.add(shafts.mesh); // it stays where it was built
  // Blended things write no motion vectors, so the pipeline draws them after its temporal resolve.
  const unresolved = [bubbles.object, specks.object, ...props.blended];
  for (const object of unresolved) object.layers.set(LAYER_UNRESOLVED);
  for (const light of [keyLight, sun.light]) {
    light.layers.enable(LAYER_UNRESOLVED);
    light.shadow.camera.layers.enable(LAYER_LIGHT_DETAIL);
  }
  let settings = ctx.settings;

  /** The settings as drawn: the player's, with the lamp as it goes by the day. */
  const lit: Settings = { ...ctx.settings };
  /** The sun's seconds after sunrise in the last frame. */
  let sunSeconds = 0;
  // The bubbles are drawn at the tank's own age (`life.stepped`), not at the game's time: the ripples, which are
  // stepped with it, ring where and when they surface.

  // Everything that follows the time of day.
  const sunState: SunState = { azimuth: 0, elevation: 0, strength: 0, warmth: 0, daylight: 0 };
  /** Sets the light that depends on both the settings and the time of day. */
  const applyDaylight = () => {
    const lampShare = THREE.MathUtils.lerp(LAMP_SHARE_UNLIT, LAMP_SHARE_SUNLIT, sunState.strength);
    const fillGain = THREE.MathUtils.lerp(1, SUNLIT_FILL_GAIN, sunState.strength);
    const floorLight = THREE.MathUtils.lerp(LAMP_FLOOR_LIGHT_OFF, LAMP_FLOOR_LIGHT_FULL, lit.lamp);
    // Inverse-square falloff: undone here, so that the figures are the light that arrives on the floor.
    keyLight.intensity = floorLight * lampShare * lampHeight * lampHeight;
    lampGain.copy(UNLIT_SHAFTS).lerp(FULL_SHAFTS, sunState.strength).multiplyScalar(lampShaftGain(d, lampHeight, lit.lamp));
    scene.environmentIntensity = fillLight(lit.lamp, sunState.daylight) * fillGain;
    scene.userData.daylight = sunState.daylight;
    scene.userData.billboardLight =
      (fillLight(lit.lamp) / DEFAULT_FILL) * lampShare +
      SUN_ON_BILLBOARDS * sunState.strength;
    waterTint.setDaylight(sunState.daylight, sunState.strength);
    props.setDaylight(sunState.daylight);
  };
  /** Gives the water the lamp as it is now. */
  const setLamp = () => {
    const level = ctx.lampSwitch.level(settings.lamp, sunSeconds);
    if (level === lit.lamp) return;
    lit.lamp = level;
    waterTint.update(lit);
  };
  const setTimeOfDay = (time: number) => {
    sunSeconds = sunNow(ctx.clock, time);
    setLamp();
    sunAt(sunSeconds, sunState);
    sun.update(sunState);
    backWindow.update(sunState, time);
    applyDaylight();
  };

  const tank: TankScene = {
    life,
    dims: d,
    scene,
    camera,
    keyLight,
    mirrors: mirrors.objects,
    shafts: ctx.quality.shaftSteps > 0 ? shafts : null,
    step(dt, pointer, time) {
      // The window's shape is an input, as the pointer is; the stage keeps the camera's to it.
      const seen = pointer?.inside ? sightAt(d, time, camera.aspect, pointer.x, pointer.y, sight) : null;
      if (pointer && pointer.clicks > life.clicks) {
        // Onto the surface over the point clicked. By now a finger that has tapped is gone.
        sightAt(d, time, camera.aspect, pointer.clickX, pointer.clickY, clicked);
        stirPoint(d, clicked.origin, clicked.direction, over);
        food.drop(over.x, over.z);
      }
      life.clicks = pointer?.clicks ?? life.clicks;
      stir.step(dt, seen ? stirPoint(d, seen.origin, seen.direction, under) : null, life.clicks);
      lean.step(dt, stir.state, stir.previous);
      ripples.stir(stir.state);
      ripples.step(dt);
      food.step(dt);
      fishSim.step(dt, seen, life.clicks);
      crawlers.step(dt);
      life.stepped++;
      life.stepSeconds = dt;
    },
    update(alpha, time) {
      for (const school of fish) school.write(fishSim.fish, fishSim.previous, alpha);
      crawlerMesh.write(crawlers, alpha);
      pellets.write(food, alpha);
      camera.position.x = cameraDriftX(time);
      camera.lookAt(0, frame.targetY, 0);
      keyLight.shadow.needsUpdate = true;
      setTimeOfDay(time);
      caustics.update(lit, time);
      props.update(time);
      shafts.update(time);
      const age = (life.stepped + alpha) * life.stepSeconds;
      bubbles.update(age);
      specks.update(age);
      sway.update(time, drawnTime ?? time);
      leanNodes.update(lean.previous, lean.state, alpha);
      drawnTime = time;
    },
    applySettings(s) {
      settings = s;
      lit.clarity = s.clarity;
      sun.setClarity(s.clarity);
      waterTint.update(lit);
      setLamp();
      specks.applySettings(lit);
      applyDaylight();
    },
    dispose() {
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      // First, and taken out, so that the sweep below does not free them again.
      reef.dispose();
      reef.object.removeFromParent();
      contents.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        geometries.add(object.geometry);
        materials.add(object.material as THREE.Material);
        if (object instanceof THREE.InstancedMesh) object.dispose();
      });
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      for (const school of fish) school.dispose();
      crawlerMesh.dispose();
      pellets.dispose();
      plants.dispose();
      mirrors.dispose();
      shafts.dispose();
      sun.dispose();
      backWindow.dispose();
      caustics.dispose();
      ripples.dispose();
      bubbles.dispose();
      specks.dispose();
      keyLight.dispose(); // also frees the shadow map
      environment.dispose();
      scene.environment = null;
      scene.fogNode = null;
      scene.clear();
    },
  };
  tank.applySettings(ctx.settings);
  setTimeOfDay(0);
  return tank;
}
