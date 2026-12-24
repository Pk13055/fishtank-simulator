// The light pattern the rippled surface throws into the tank, made once per frame in the lamp's own
// projection, so that it works as `keyLight.map` for everything the lamp lights.
//
// The area-ratio method (refract a grid over the water, compare each triangle's landed area with its area
// under flat water) is ported from https://github.com/jeantimex/webgpu-water, after Evan Wallace's WebGL Water:
//
// MIT License
//
// Copyright (c) 2026 Su
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.
import {
  abs,
  cos,
  dFdx,
  dFdy,
  float,
  Fn,
  int,
  Loop,
  max,
  min,
  positionGeometry,
  refract,
  sign,
  sin,
  texture,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { CAUSTICS_GRID, CAUSTICS_RESOLUTION } from '../renderer/quality';
import { groundHeight } from '../sim/layout';
import { createRng } from '../sim/rng';
import type { Settings } from '../sim/settings';
import type { TankDims } from '../sim/tank';
import type { Ripples } from './ripples';

const WATER_INDEX = 1.333;
/**
 * The grid reaches this many times the tank's width and depth, so that lamp rays which pass through the
 * water close to a side still find a pattern. Beyond the glass the ripples are mirrored, as the panes would.
 */
const GRID_REACH = 1.4;
/**
 * The sparse drops of the ripple simulation throw rings, not a net. A breeze of small crossing waves, too low
 * to see in the surface, is added to it for the pattern: [wavelength in metres, heading in radians].
 */
const BREEZE = [
  [0.112, 0.35],
  [0.081, 1.42],
  [0.095, 2.55],
  [0.065, 3.58],
  [0.129, 4.47],
  [0.073, 5.51],
] as const;
/** Sharpness of each breeze wave at its crest (1/m), and how fast the waves travel (m/s). */
const BREEZE_CURVATURE = 2.8;
const BREEZE_SPEED = 0.045;
/** Slow meander of the breeze's crests, so that they are not straight: metres, and waves per metre. */
const MEANDER = 0.018;
const MEANDER_PER_METRE = 21;
/** The simulation's slopes count for this much: at full strength each fresh drop throws a hard bright ring. */
const DROP_SLOPE = 0.6;
const BREEZE_SEED = 23;
/** Water depth (metres) the figures above are chosen for; other tanks scale them to keep the look. */
const REFERENCE_DEPTH = 0.71;
/** Cap on the brightness of one triangle: at a fold its area goes to nothing. */
const MAX_GATHER = 12;
/** Mip level and samples per side used to average the pattern over the floor: together about one texel each. */
const MEAN_LEVEL = 5;
const MEAN_SAMPLES = 24;

export type Caustics = {
  /** Factor on the lamp's light (grey, mean 1 over the floor), laid out as `SpotLight.map` expects. */
  texture: THREE.Texture;
  /**
   * Remakes the pattern from the current ripples, at `time` seconds. Call once per frame, before any
   * scene render.
   */
  update(s: Settings, time: number): void;
  dispose(): void;
};

export function createCaustics(
  renderer: THREE.WebGPURenderer,
  ripples: Ripples,
  keyLight: THREE.SpotLight,
  d: TankDims,
): Caustics {
  const size = CAUSTICS_RESOLUTION;
  // Light gathered per texel, before normalising. Mipmapped, to average it.
  const gathered = new THREE.RenderTarget(size, size, {
    type: THREE.HalfFloatType,
    format: THREE.RedFormat,
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const mean = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, format: THREE.RedFormat, depthBuffer: false });
  const pattern = new THREE.RenderTarget(size, size, { type: THREE.HalfFloatType, depthBuffer: false });

  // The lamp's view, matching the one `SpotLight.map` and the shadow are projected with.
  const lampView = new THREE.PerspectiveCamera(THREE.MathUtils.radToDeg(keyLight.angle) * 2, 1, 0.1, 10);
  lampView.position.copy(keyLight.position);
  lampView.lookAt(keyLight.target.position);
  lampView.updateMatrixWorld();

  const floorHeight = meanGroundHeight(d);
  const lamp = vec3(keyLight.position.x, keyLight.position.y, keyLight.position.z);
  const half = vec2(d.width / 2, d.depth / 2);

  // Every vertex of the grid is one lamp ray, taken through the surface down to the mean gravel height.
  const at = positionGeometry.xz;
  // Past a pane the surface is its own mirror image, and so is the slope across that pane.
  const beyond = max(abs(at).sub(half), 0);
  const inside = at.sub(sign(at).mul(beyond).mul(2));
  const mirrorSign = vec2(beyond.x.greaterThan(0).select(-1, 1), beyond.y.greaterThan(0).select(-1, 1));
  const height = texture(ripples.heightTexture, inside.div(vec2(d.width, d.depth)).add(0.5)).r;
  const normal = ripples.normalAt(inside);
  const time = uniform(0).setName('causticsTime');
  const breeze = createBreezeSlope(d.height - floorHeight, time);
  const slope = normal.xz.div(normal.y).mul(mirrorSign).mul(-DROP_SLOPE).add(breeze(at));
  const rippled = vec3(slope.x.negate(), 1, slope.y.negate()).normalize();

  const land = (surfaceHeight: THREE.Node<'float'>, surfaceNormal: THREE.Node<'vec3'>) => {
    const point = vec3(at.x, surfaceHeight, at.y);
    const ray = refract(point.sub(lamp).normalize(), surfaceNormal, float(1 / WATER_INDEX));
    return point.add(ray.mul(float(floorHeight).sub(surfaceHeight).div(ray.y)));
  };
  const landed = land(height.add(d.height), rippled);
  const flat = varying(land(float(d.height), vec3(0, 1, 0)).xz);
  const curved = varying(landed.xz);
  const area = (p: THREE.Node<'vec2'>) => {
    const alongX = dFdx(p);
    const alongY = dFdy(p);
    return abs(alongX.x.mul(alongY.y).sub(alongX.y.mul(alongY.x)));
  };

  const rayMaterial = new THREE.NodeMaterial();
  rayMaterial.positionNode = landed;
  rayMaterial.fragmentNode = vec4(min(area(flat).div(max(area(curved), 1e-12)), MAX_GATHER), 0, 0, 1);
  // Where the sheet folds over itself the light of both layers adds up.
  // Plain one-plus-one: three's additive blending reads an alpha, which a one-channel target does not have.
  rayMaterial.blending = THREE.CustomBlending;
  rayMaterial.blendSrc = THREE.OneFactor;
  rayMaterial.blendDst = THREE.OneFactor;
  rayMaterial.side = THREE.DoubleSide;
  rayMaterial.depthTest = false;
  rayMaterial.depthWrite = false;

  const reachX = d.width * GRID_REACH;
  const reachZ = d.depth * GRID_REACH;
  const grid = new THREE.PlaneGeometry(reachX, reachZ, CAUSTICS_GRID, CAUSTICS_GRID).rotateX(-Math.PI / 2);
  const rays = new THREE.Mesh(grid, rayMaterial);
  rays.frustumCulled = false;
  const rayScene = new THREE.Scene();
  rayScene.add(rays);

  // The floor's rectangle in the lamp's view, as the middle and half size in texture coordinates.
  const corner = new THREE.Vector3(d.width / 2, floorHeight, d.depth / 2).project(lampView);
  const floorHalf = vec2(Math.abs(corner.x) / 2, Math.abs(corner.y) / 2);

  const meanMaterial = new THREE.NodeMaterial();
  const average = Fn(() => {
    const sum = float(0).toVar();
    Loop(MEAN_SAMPLES * MEAN_SAMPLES, ({ i }) => {
      const across = vec2(float(i.mod(MEAN_SAMPLES)), float(i.div(MEAN_SAMPLES))).add(0.5).div(MEAN_SAMPLES);
      const point = across.mul(2).sub(1).mul(floorHalf).add(0.5);
      sum.addAssign(texture(gathered.texture, point).level(int(MEAN_LEVEL)).r);
    });
    return sum.div(MEAN_SAMPLES * MEAN_SAMPLES);
  });
  meanMaterial.fragmentNode = vec4(average(), 0, 0, 1);
  meanMaterial.blending = THREE.NoBlending;

  const contrast = uniform(1).setName('causticsContrast');
  // `SpotLight.map` is read upside down compared with how the lamp's view draws, hence the flip in v.
  const flipped = vec2(uv().x, uv().y.oneMinus());
  const tap = (x: number, y: number) => texture(gathered.texture, flipped.add(vec2(x / size, y / size))).level(int(0)).r;
  // A little blur rounds the triangle edges and calms lines thinner than a texel.
  const soft = tap(0, 0).mul(0.4).add(tap(1, 1).add(tap(-1, 1)).add(tap(1, -1)).add(tap(-1, -1)).mul(0.15));
  const relative = soft.div(max(texture(mean.texture, vec2(0.5)).r, 1e-3));
  const light = relative.sub(1).mul(contrast).add(1);
  const patternMaterial = new THREE.NodeMaterial();
  patternMaterial.fragmentNode = vec4(vec3(light), 1);
  patternMaterial.blending = THREE.NoBlending;

  const quad = new THREE.QuadMesh(meanMaterial);

  return {
    texture: pattern.texture,
    update(s, seconds) {
      contrast.value = s.clarity;
      time.value = seconds;
      const previousTarget = renderer.getRenderTarget();
      renderer.setRenderTarget(gathered);
      renderer.render(rayScene, lampView);
      renderer.setRenderTarget(mean);
      quad.material = meanMaterial;
      quad.render(renderer);
      renderer.setRenderTarget(pattern);
      quad.material = patternMaterial;
      quad.render(renderer);
      renderer.setRenderTarget(previousTarget);
    },
    dispose() {
      gathered.dispose();
      mean.dispose();
      pattern.dispose();
      grid.dispose();
      rayMaterial.dispose();
      meanMaterial.dispose();
      patternMaterial.dispose();
    },
  };
}

/** Slope (dh/dx, dh/dz) of the breeze waves at a place on the surface, for a water `depth` in metres. */
function createBreezeSlope(depth: number, time: THREE.Node<'float'>) {
  const scale = depth / REFERENCE_DEPTH;
  const random = createRng(BREEZE_SEED);
  const phases = BREEZE.map(() => random() * Math.PI * 2);
  return (at: THREE.Node<'vec2'>): THREE.Node<'vec2'> => {
    const p = at.div(scale);
    const meander = vec2(
      sin(p.y.mul(MEANDER_PER_METRE).add(time.mul(0.31))),
      sin(p.x.mul(MEANDER_PER_METRE * 0.83).sub(time.mul(0.27))),
    );
    const bent = p.add(meander.mul(MEANDER));
    let slope: THREE.Node<'vec2'> = vec2(0);
    BREEZE.forEach(([wavelength, heading], i) => {
      const k = (Math.PI * 2) / wavelength;
      const direction = vec2(Math.cos(heading), Math.sin(heading));
      const phase = bent.dot(direction).mul(k).sub(time.mul(k * BREEZE_SPEED)).add(phases[i]!);
      // A wave of height A sin has slope A k cos and curvature A k²; the curvature is what focuses.
      slope = slope.add(direction.mul(cos(phase).mul(BREEZE_CURVATURE / k)));
    });
    return slope;
  };
}

/** Average height of the gravel surface over the floor, where the pattern is worked out. */
function meanGroundHeight(d: TankDims): number {
  const samples = 16;
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    for (let j = 0; j < samples; j++) {
      sum += groundHeight(((i + 0.5) / samples - 0.5) * d.width, ((j + 0.5) / samples - 0.5) * d.depth, d);
    }
  }
  return sum / (samples * samples);
}
