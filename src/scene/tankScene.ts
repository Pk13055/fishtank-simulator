import { color, mix, positionLocal, smoothstep } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { createGlass } from '../decor/glass';
import type { Quality } from '../renderer/quality';
import { layoutDecor } from '../sim/layout';
import type { Settings } from '../sim/settings';
import { cameraFrame, tankDims } from '../sim/tank';
import { createWaterTint } from '../water/waterTint';
import { createDecorStandIns, createFishStandIns } from './standIns';

/** The camera drifts this far to each side and back once per period. */
const DRIFT_METRES = 0.01;
const DRIFT_PERIOD_SECONDS = 48;
/** Height of the lamp above the water surface. */
const LAMP_ABOVE_SURFACE = 1.2;
/** Share of the lamp's cone over which its light fades out. */
const LAMP_PENUMBRA = 0.25;
/** Light arriving at the tank floor, straight below the lamp, with the lamp off and at full strength. */
const LAMP_FLOOR_LIGHT_OFF = 0.5;
const LAMP_FLOOR_LIGHT_FULL = 11;
/** Brightness of the backing and of the environment fill, with the lamp off and at full strength. */
const BACKING_LAMP_OFF = 0.35;
const BACKING_LAMP_FULL = 1.28;
const FILL_LAMP_OFF = 0.4;
const FILL_LAMP_FULL = 1.7;

export type TankScene = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  keyLight: THREE.SpotLight;
  /** Advances the simulation by one fixed step. */
  step(dt: number): void;
  /** Poses the frame: `alpha` is the fraction of a step since the last one, `time` the seconds to draw. */
  update(alpha: number, time: number): void;
  /** Applies clarity and lamp strength. The size is fixed: a new size needs a new tank scene. */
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

/** One tank of the given size: camera, lamp, water and contents. The renderer must be initialised. */
export function createTankScene(ctx: {
  renderer: THREE.WebGPURenderer;
  quality: Quality;
  settings: Settings;
}): TankScene {
  const d = tankDims(ctx.settings.size);
  const frame = cameraFrame(d);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b3a52);

  const camera = new THREE.PerspectiveCamera(frame.fovDeg, 16 / 9, 0.05, 10);
  camera.position.set(0, frame.y, frame.z);
  camera.lookAt(0, frame.targetY, 0);

  // The cone just covers the corners of the water surface.
  const coneAngle = Math.atan(Math.hypot(d.width / 2, d.depth / 2) / LAMP_ABOVE_SURFACE);
  const keyLight = new THREE.SpotLight(0xfff2d8, 1, 0, coneAngle, LAMP_PENUMBRA);
  const lampHeight = d.height + LAMP_ABOVE_SURFACE;
  keyLight.position.set(0, lampHeight, 0);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.setScalar(ctx.quality.shadowMap);
  keyLight.shadow.camera.near = LAMP_ABOVE_SURFACE - 0.05;
  keyLight.shadow.camera.far = lampHeight + 0.05;
  // Without it the volcano and thatch, lit at a grazing angle, shade themselves in stripes.
  keyLight.shadow.normalBias = 0.003;

  const environment = createEnvironment(ctx.renderer);
  scene.environment = environment.texture;

  const waterTint = createWaterTint(d);
  scene.fogNode = waterTint.fogNode;

  const glass = createGlass(d);
  const contents = new THREE.Group();
  contents.add(glass.group, createDecorStandIns(layoutDecor(ctx.settings.size), d), createFishStandIns(d), keyLight);
  contents.traverse((object) => {
    object.updateMatrix();
    object.matrixAutoUpdate = false;
  });
  scene.add(contents);

  const tank: TankScene = {
    scene,
    camera,
    keyLight,
    step() {
      // Nothing is simulated yet: the stand-ins hold still.
    },
    update(_alpha, time) {
      camera.position.x = DRIFT_METRES * Math.sin((Math.PI * 2 * time) / DRIFT_PERIOD_SECONDS);
      camera.lookAt(0, frame.targetY, 0);
    },
    applySettings(s) {
      waterTint.update(s);
      const floorLight = THREE.MathUtils.lerp(LAMP_FLOOR_LIGHT_OFF, LAMP_FLOOR_LIGHT_FULL, s.lamp);
      // Inverse-square falloff, so every tank size gets the same light on its floor.
      keyLight.intensity = floorLight * lampHeight * lampHeight;
      glass.lampLight.value = THREE.MathUtils.lerp(BACKING_LAMP_OFF, BACKING_LAMP_FULL, s.lamp);
      scene.environmentIntensity = THREE.MathUtils.lerp(FILL_LAMP_OFF, FILL_LAMP_FULL, s.lamp);
    },
    dispose() {
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      contents.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        geometries.add(object.geometry);
        materials.add(object.material as THREE.Material);
        if (object instanceof THREE.InstancedMesh) object.dispose();
      });
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      keyLight.dispose(); // also frees the shadow map
      environment.dispose();
      scene.environment = null;
      scene.fogNode = null;
      scene.clear();
    },
  };
  tank.applySettings(ctx.settings);
  return tank;
}
