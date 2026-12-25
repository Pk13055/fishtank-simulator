// What the window lets through of the sunlight, as `SpotLight.map` for the sun: each ray of the light is followed
// to the back pane, where it is inside the glass or not. So the beams begin at the glass, and the patch they
// lay on the gravel has the window's bars, from wherever the sun stands.
import { float, mix, smoothstep, uniform, uv, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { SUN_MAP_RESOLUTION } from '../renderer/quality';
import { tankScale, type TankDims } from '../sim/tank';
import { windowOnPane } from '../sim/windowGeometry';

/** Width of the soft edges on the pane, in clear and in murky water: metres, for the 130 cm tank. */
const SOFTNESS_CLEAR = 0.01;
const SOFTNESS_MURKY = 0.08;
/**
 * The sun is no point: its bars' shadows are this much wider than the bars, and so can still be seen. Some light
 * spills round a bar: the share that is left right behind it. Never 0, so that the shafts can divide it out again.
 */
const BAR_SPREAD = 2;
const BEHIND_BAR = 0.12;

export type SunMap = {
  texture: THREE.Texture;
  /** The share of light the bars let through to the point of the back pane that the node `at` gives. */
  barsAt(at: THREE.Node<'vec2'>): THREE.Node<'float'>;
  /** Softens the edges for a water clarity, given as how clear it is, 0 to 1. */
  setClearness(clearness: number): void;
  /**
   * Redraws the map for a light at `from` that shines along the unit vector `rays` with a cone of half angle
   * `angle`. Does nothing if neither has changed.
   */
  draw(renderer: THREE.WebGPURenderer, from: THREE.Vector3, rays: THREE.Vector3, angle: number): void;
  dispose(): void;
};

export function createSunMap(d: TankDims): SunMap {
  const scale = tankScale(d);
  const glass = windowOnPane(d);
  const target = new THREE.RenderTarget(SUN_MAP_RESOLUTION, SUN_MAP_RESOLUTION, { depthBuffer: false });

  const origin = uniform(new THREE.Vector3()).setName('sunMapOrigin');
  const forward = uniform(new THREE.Vector3()).setName('sunMapForward');
  const right = uniform(new THREE.Vector3()).setName('sunMapRight');
  const up = uniform(new THREE.Vector3()).setName('sunMapUp');
  const spread = uniform(0).setName('sunMapSpread');
  const soft = uniform(SOFTNESS_CLEAR * scale).setName('sunMapSoftness');

  // The ray of this texel, as the light's own view sees it, followed to the back pane.
  const across = uv().x.mul(2).sub(1).mul(spread);
  const down = uv().y.mul(2).sub(1).mul(spread);
  const ray = forward.add(right.mul(across)).add(up.mul(down));
  const at = origin.add(ray.mul(float(-d.depth / 2).sub(origin.z).div(ray.z)));

  /** 0 to 1 going inward from an edge of the glass, `distance` inside it: none of the fade spills outside. */
  const inward = (distance: THREE.Node<'float'>) => smoothstep(0, soft.mul(2), distance);
  const clearOfBar = (distance: THREE.Node<'float'>, halfWidth: number) =>
    mix(float(BEHIND_BAR), float(1), smoothstep(soft.negate(), soft, distance.abs().sub(halfWidth * BAR_SPREAD)));
  const barsAt = (point: THREE.Node<'vec2'>) => {
    let clear = clearOfBar(point.y.sub(glass.cross), glass.crossHalfWidth);
    for (const x of glass.uprights) clear = clear.mul(clearOfBar(point.x.sub(x), glass.barHalfWidth));
    return clear;
  };
  const through = inward(at.x.sub(glass.left))
    .mul(inward(float(glass.right).sub(at.x)))
    .mul(inward(at.y.sub(glass.bottom)))
    .mul(inward(float(glass.top).sub(at.y)))
    .mul(barsAt(at.xy));

  const material = new THREE.NodeMaterial();
  material.fragmentNode = vec4(vec3(through), 1);
  material.blending = THREE.NoBlending;
  const quad = new THREE.QuadMesh(material);

  const worldUp = new THREE.Vector3(0, 1, 0);
  let drawn = false;

  return {
    texture: target.texture,
    barsAt,
    setClearness(clearness) {
      const next = THREE.MathUtils.lerp(SOFTNESS_MURKY, SOFTNESS_CLEAR, clearness) * scale;
      if (next !== soft.value) drawn = false;
      soft.value = next;
    },
    draw(renderer, from, rays, angle) {
      const tan = Math.tan(angle);
      if (drawn && forward.value.equals(rays) && origin.value.equals(from) && spread.value === tan) return;
      drawn = true;
      origin.value.copy(from);
      forward.value.copy(rays);
      right.value.crossVectors(rays, worldUp).normalize();
      up.value.crossVectors(right.value, rays);
      spread.value = tan;
      const previousTarget = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      quad.render(renderer);
      renderer.setRenderTarget(previousTarget);
    },
    dispose() {
      target.dispose();
      material.dispose();
    },
  };
}
