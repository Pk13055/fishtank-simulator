// The post pipeline (AGENTS.md section 8): a pre-pass of depth, normals and motion, ambient occlusion fed into
// the beauty pass, the light shafts added from a smaller pass of their own, the temporal resolve, the things
// that move without motion vectors drawn over it, and a gentle bloom.
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { gaussianBlur } from 'three/addons/tsl/display/GaussianBlurNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { taau } from 'three/addons/tsl/display/TAAUNode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import {
  builtinAOContext,
  float,
  mrt,
  normalView,
  packNormalToRGB,
  pass,
  sample,
  screenUV,
  unpackRGBToNormal,
  uv,
  vec3,
  vec4,
  velocity,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { TankScene } from '../scene/tankScene';
import { LAYER_SHAFTS } from '../water/shafts';
import type { Quality } from './quality';
import { unresolvedPass } from './unresolvedPass';

/** Ambient occlusion: how far (metres) it looks, how deep an occluder may be, and its strength. */
const AO_RADIUS = 0.07;
const AO_THICKNESS = 0.05;
const AO_SCALE = 2.2;
/** Bloom: only the window, the sun and the brightest glints reach the threshold (linear light). */
const BLOOM_STRENGTH = 0.12;
const BLOOM_RADIUS = 0.35;
const BLOOM_THRESHOLD = 1.6;
/** Motion shown by `?view=velocity`: this factor on the motion in clip units, around grey for none. */
const VELOCITY_VIEW_GAIN = 100;

/** A buffer that `?view=` shows in place of the picture. */
export type View = 'velocity' | 'ao' | 'normal' | 'shafts';

/** Resolves `?view=`; anything unknown shows the picture. */
export function parseView(param: string | null): View | null {
  return param === 'velocity' || param === 'ao' || param === 'normal' || param === 'shafts' ? param : null;
}

export type Pipeline = {
  render(): void;
  /** Compiles the shaders of the scene passes. The full-screen passes compile in the first `render`. */
  compile(): Promise<void>;
  dispose(): void;
};

export function createPipeline(
  renderer: THREE.WebGPURenderer,
  tank: TankScene,
  quality: Quality,
  view: View | null = null,
): Pipeline {
  const { scene, camera, shafts } = tank;

  const prePass = pass(scene, camera, { type: THREE.UnsignedByteType });
  prePass.name = 'Pre-pass';
  prePass.transparent = false;
  prePass.setMRT(mrt({ output: packNormalToRGB(normalView), velocity }));
  prePass.setResolutionScale(quality.sceneScale);
  const velocityTexture = prePass.getTexture('velocity');
  velocityTexture.type = THREE.HalfFloatType;
  velocityTexture.format = THREE.RGFormat;
  const normals = prePass.getTextureNode();
  const depth = prePass.getTextureNode('depth');
  const motion = prePass.getTextureNode('velocity');

  const beautyPass = pass(scene, camera);
  beautyPass.name = 'Beauty';
  beautyPass.setResolutionScale(quality.sceneScale);
  const disposables: { dispose(): void }[] = [prePass, beautyPass];

  let occlusion: THREE.Node<'float'> | null = null;
  if (quality.aoScale > 0) {
    const normalAt = sample((at) => unpackRGBToNormal(normals.sample(at).rgb));
    const gtao = ao(depth, normalAt, camera);
    gtao.resolutionScale = quality.aoScale;
    gtao.samples.value = quality.aoSamples;
    gtao.radius.value = AO_RADIUS;
    gtao.thickness.value = AO_THICKNESS;
    gtao.scale.value = AO_SCALE;
    gtao.useTemporalFiltering = true; // the temporal resolve averages its noise
    occlusion = gtao.getTextureNode().sample(screenUV).r;
    beautyPass.contextNode = builtinAOContext(occlusion);
    disposables.push(gtao);
  }

  let beams: THREE.Node<'vec3'> | null = null;
  const shaftLayers = new THREE.Layers();
  shaftLayers.set(LAYER_SHAFTS);
  let volumePass: THREE.PassNode | null = null;
  if (shafts) {
    shafts.material.depthNode = depth.sample(screenUV);
    shafts.material.needsUpdate = true; // it may have been built for another pipeline
    volumePass = pass(scene, camera, { depthBuffer: false });
    volumePass.name = 'Shafts';
    volumePass.setLayers(shaftLayers);
    volumePass.setResolutionScale(quality.shaftScale);
    const blurred = gaussianBlur(volumePass.getTextureNode(), null, quality.shaftBlur);
    beams = blurred.rgb;
    disposables.push(volumePass, blurred);
  }

  const beauty = beautyPass.getTextureNode();
  const resolve = quality.taau ? taau(beauty, depth, motion, camera) : traa(beauty, depth, motion, camera);
  // The beams are added after the resolve: blurred, and dithered alike in every frame, they have nothing for it
  // to smooth, and adding them before would take one more full-screen copy.
  const resolved = resolve as THREE.Node<'vec4'>;
  const unresolved = unresolvedPass(scene, camera, beams ? resolved.add(vec4(beams, 0)) : resolved, depth);
  disposables.push(resolve, unresolved);

  let picture: THREE.Node<'vec4'> = unresolved.getTextureNode();
  if (quality.bloomScale > 0) {
    const glow = bloom(picture, BLOOM_STRENGTH, BLOOM_RADIUS, BLOOM_THRESHOLD);
    glow.setResolutionScale(quality.bloomScale);
    picture = picture.add(glow);
    disposables.push(glow);
  }

  const pipeline = new THREE.RenderPipeline(renderer, picture);
  disposables.push(pipeline);
  if (view) {
    const buffers: Record<View, () => THREE.Node<'vec3'>> = {
      velocity: () => vec3(motion.sample(uv()).xy.mul(VELOCITY_VIEW_GAIN).add(0.5), 0.5),
      ao: () => vec3(occlusion ?? float(1)),
      normal: () => normals.sample(uv()).rgb,
      shafts: () => beams ?? vec3(0),
    };
    pipeline.outputNode = vec4(buffers[view](), 1);
    // Buffers are shown as they are, but the shafts are light and keep the picture's tone curve.
    pipeline.outputColorTransform = view === 'shafts';
  }

  return {
    render() {
      pipeline.render();
    },
    async compile() {
      await prePass.compileAsync(renderer);
      await beautyPass.compileAsync(renderer);
      if (volumePass) {
        const mask = camera.layers.mask;
        camera.layers.mask = shaftLayers.mask;
        // The scene is projected before the first await, so the mask may be restored at once.
        const compiled = volumePass.compileAsync(renderer);
        camera.layers.mask = mask;
        await compiled;
      }
      await unresolved.compileAsync(renderer);
    },
    dispose() {
      for (const item of disposables) item.dispose();
      if (shafts) shafts.material.depthNode = null;
    },
  };
}
