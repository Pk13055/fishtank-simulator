// The post pipeline (AGENTS.md section 8): a pre-pass of depth, normals and motion, ambient occlusion fed into
// the beauty pass, the temporal resolve, then over the resolved picture the light shafts (from a smaller pass
// of their own) and the things that move without motion vectors, and a very gentle bloom.
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { gaussianBlur } from 'three/addons/tsl/display/GaussianBlurNode.js';
import {
  abs,
  builtinAOContext,
  builtinShadowContext,
  float,
  mix,
  mrt,
  normalView,
  packNormalToRGB,
  pass,
  positionWorld,
  sample,
  screenUV,
  smoothstep,
  texture,
  unpackRGBToNormal,
  uv,
  vec3,
  vec4,
  velocity,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { TankScene } from '../scene/tankScene';
import { tankScale } from '../sim/tank';
import { LAYER_BED, LAYER_LIGHT_DETAIL, LAYER_MIRRORED } from '../water/mirrors';
import { LAYER_SHAFTS } from '../water/shafts';
import type { Quality } from './quality';
import { litFlag, litOcclusion } from './litOcclusion';
import { steadyTaau } from './steadyTaau';
import { LAYER_UNRESOLVED, unresolvedPass } from './unresolvedPass';

/** Ambient occlusion: how far (metres) it looks, how deep an occluder may be, and its strength. */
const AO_RADIUS = 0.07;
const AO_THICKNESS = 0.05;
const AO_SCALE = 2.2;
/**
 * How much of the occlusion also dims the lamp's own light, 0 to 1: the lamp is most of the light, so without
 * it nothing looks to touch the gravel.
 */
const AO_ON_LAMP = 0.65;
/** Distance from a side pane over which the occlusion fades in, in the 130 cm tank; other tanks scale it. */
const AO_CLEAR_OF_PANES = AO_RADIUS * 2;
/** Bloom, very gentle: only the sun, its brightest sky and glints reach the threshold (linear light). */
const BLOOM_STRENGTH = 0.07;
const BLOOM_RADIUS = 0.3;
const BLOOM_THRESHOLD = 2.2;
/** Motion shown by `?view=velocity`: this factor on the motion in clip units, around grey for none. */
const VELOCITY_VIEW_GAIN = 100;

/** How long (ms) shaders are started one after another before the page is let draw. */
const COMPILE_SLICE_MS = 40;

/** Lets the page paint and handle events, in a hidden tab too, whose timers are held back. */
function yieldToPage(): Promise<void> {
  return new Promise((done) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      done();
    };
    channel.port2.postMessage(null);
  });
}

/** The private members of `GaussianBlurNode` changed here; three.js is pinned, and a test watches for a change. */
type Blur = { setSize(width: number, height: number): void; _invSize: { value: THREE.Vector2 } };

/**
 * Keeps `blur`'s taps as far apart on screen whatever the scale of what it blurs: `spread.value` texels per texel
 * at full scale. A `directionNode` would do it too, but costs the merged taps even at full scale.
 */
function spreadTaps(blur: object, spread: { value: number }): void {
  const node = blur as Blur;
  const setSize = node.setSize.bind(node);
  node.setSize = (width, height) => {
    setSize(width, height);
    node._invSize.value.multiplyScalar(spread.value);
  };
}

/**
 * What the pre-pass writes: beside each normal, whether occlusion is wanted there. One node for every pipeline:
 * the renderer keeps what it learnt of each for good.
 */
const PRE_PASS_OUTPUTS = /*@__PURE__*/ mrt({ output: vec4(packNormalToRGB(normalView), litFlag), velocity });

/** A buffer that `?view=` shows in place of the picture. */
export type View = 'velocity' | 'ao' | 'normal' | 'shafts';

/** Resolves `?view=`; anything unknown shows the picture. */
export function parseView(param: string | null): View | null {
  return param === 'velocity' || param === 'ao' || param === 'normal' || param === 'shafts' ? param : null;
}

export type Pipeline = {
  render(): void;
  /**
   * Renders the scene at `scale` of the frame's width and height from the next frame on; the picture stays the
   * frame's size. Makes targets anew when the scale changes, and compiles nothing.
   */
  setScale(scale: number): void;
  /**
   * Compiles the shaders of the scene passes and mirrors, many at a time, and reports the share of the batches
   * finished, 0 to 1. The full-screen passes compile in the first `render`.
   */
  compile(onProgress: (share: number) => void): Promise<void>;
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
  prePass.setMRT(PRE_PASS_OUTPUTS);
  const velocityTexture = prePass.getTexture('velocity');
  velocityTexture.type = THREE.HalfFloatType;
  velocityTexture.format = THREE.RGFormat;
  const normals = prePass.getTextureNode();
  const depth = prePass.getTextureNode('depth');
  const motion = prePass.getTextureNode('velocity');

  const beautyPass = pass(scene, camera);
  beautyPass.name = 'Beauty';
  const disposables: { dispose(): void }[] = [prePass, beautyPass];

  // While a pass compiles, three.js updates every node its materials depend on, so a material that reads another
  // pass renders that pass there and then, building shaders one at a time and some that no frame uses. These two
  // lists swap such reads for plain reads of the same textures, which compile to the same code, and back.
  const standIn: (() => void)[] = [];
  const restore: (() => void)[] = [];

  let occlusion: THREE.Node<'float'> | null = null;
  let ambient: ReturnType<typeof litOcclusion> | null = null;
  if (quality.aoScale > 0) {
    const normalAt = sample((at) => unpackRGBToNormal(normals.sample(at).rgb));
    const gtao = litOcclusion(depth, normalAt, camera, normals);
    ambient = gtao;
    gtao.samples.value = quality.aoSamples;
    gtao.radius.value = AO_RADIUS;
    gtao.thickness.value = AO_THICKNESS;
    gtao.scale.value = AO_SCALE;
    gtao.useTemporalFiltering = true; // the temporal resolve averages its noise
    occlusion = gtao.getTextureNode().sample(screenUV).r;
    // The side panes are mirrors, which shade nothing: without this a dark line runs along the foot of each.
    const clearOfPanes = smoothstep(0, AO_CLEAR_OF_PANES * tankScale(tank.dims), float(tank.dims.width / 2).sub(abs(positionWorld.x)));
    const occlusionContext = (read: THREE.Node<'float'>) => {
      const shade = mix(float(1), read, clearOfPanes);
      return builtinAOContext(shade, builtinShadowContext(mix(float(1), shade, AO_ON_LAMP), tank.keyLight));
    };
    const context = occlusionContext(occlusion);
    const plainContext = occlusionContext(texture(gtao.getTextureNode().value).sample(screenUV).r);
    const useContext = (one: typeof context) => {
      beautyPass.contextNode = one;
      beautyPass.needsUpdate = true; // the pass keeps the context it was last given
    };
    useContext(context);
    standIn.push(() => useContext(plainContext));
    restore.push(() => useContext(context));
    disposables.push(gtao);
  }

  let beams: THREE.Node<'vec3'> | null = null;
  const shaftLayers = new THREE.Layers();
  shaftLayers.set(LAYER_SHAFTS);
  let volumePass: THREE.PassNode | null = null;
  /** The share of a texel between the taps of the shafts' blur, per texel at full scale. */
  const shaftSpread = { value: 1 };
  if (shafts) {
    const useDepth = (one: THREE.Node) => {
      shafts.material.depthNode = one;
      shafts.material.needsUpdate = true; // it may have been built with another
    };
    const sceneDepth = depth.sample(screenUV);
    const plainDepth = texture(prePass.getTexture('depth')).sample(screenUV);
    useDepth(sceneDepth);
    standIn.push(() => useDepth(plainDepth));
    restore.push(() => useDepth(sceneDepth));
    volumePass = pass(scene, camera, { depthBuffer: false });
    volumePass.name = 'Shafts';
    volumePass.setLayers(shaftLayers);
    const blurred = gaussianBlur(volumePass.getTextureNode(), null, quality.shaftBlur);
    spreadTaps(blurred, shaftSpread);
    beams = blurred.rgb;
    disposables.push(volumePass, blurred);
  }

  const beauty = beautyPass.getTextureNode();
  // It upscales the scene too, and at full scale it only anti-aliases.
  const resolve = steadyTaau(beauty, depth, motion, camera);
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

  /** What a mirror camera sees. */
  const mirrored = new THREE.Layers();
  mirrored.enable(LAYER_MIRRORED);
  mirrored.enable(LAYER_UNRESOLVED);
  mirrored.enable(LAYER_LIGHT_DETAIL);
  mirrored.enable(LAYER_BED);
  /** Starts a compile with the camera seeing `layers`. It projects the scene before it first waits. */
  const compileWithLayers = (layers: THREE.Layers, compile: () => Promise<void>) => {
    const mask = camera.layers.mask;
    camera.layers.mask = layers.mask;
    const compiled = compile();
    camera.layers.mask = mask;
    return compiled;
  };

  /**
   * The first frame draws what each camera would cull too: a mirror sees some things only once the camera has
   * drifted, and three.js would make their pipelines then, in view.
   */
  let drawn = false;
  const renderFirst = () => {
    const culled: THREE.Object3D[] = [];
    scene.traverse((object) => {
      if (!object.frustumCulled) return;
      culled.push(object);
      object.frustumCulled = false;
    });
    pipeline.render();
    for (const object of culled) object.frustumCulled = true;
  };

  let scale = 0;
  const frameSize = new THREE.Vector2();
  function setScale(next: number): void {
    if (next === scale) return;
    scale = next;
    renderer.getDrawingBufferSize(frameSize);
    for (const scenePass of [prePass, beautyPass]) {
      scenePass.setResolutionScale(next);
      // Now, not as it draws: the resolve's jitter for the frame is measured in this target's pixels.
      scenePass.setSize(frameSize.width, frameSize.height);
    }
    if (ambient) ambient.resolutionScale = quality.aoScale * next;
    // The shafts and their blur follow, as they are much of what a frame costs.
    volumePass?.setResolutionScale(quality.shaftScale * next);
    shaftSpread.value = next;
  }
  setScale(quality.sceneScale.max);

  return {
    setScale,
    render() {
      if (drawn) return pipeline.render();
      drawn = true;
      renderFirst();
    },
    async compile(onProgress) {
      // Compiling a pass draws the mirrors and shadow maps it needs, with shaders of their own, which would
      // then be built one at a time. So the mirror panes sit this out, and a plain view of all that the mirrors
      // see builds their shaders here instead.
      const plain = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType });
      const compiling: Promise<unknown>[] = [];
      try {
        for (const swap of standIn) swap();
        for (const mirror of tank.mirrors) mirror.visible = false;
        // Mesh by mesh, so that the progress moves: three.js reports none of its own for a whole pass.
        const meshes: THREE.Object3D[] = [];
        scene.traverseVisible((object) => {
          if (tank.mirrors.length > 0 && object instanceof THREE.Mesh && object.layers.test(mirrored)) meshes.push(object);
        });
        const total = meshes.length + (volumePass ? 4 : 3);
        let finished = 0;
        const counted = (batch: Promise<unknown>) => {
          const done = batch.then(() => onProgress(++finished / total));
          compiling.push(done);
          return done;
        };
        // Each call projects the scene before it first waits, so the render target and the panes may be put back
        // at once. The plain view goes first: with all batches at once the whole takes longer.
        const seen: Promise<unknown>[] = [];
        let sliceStart = performance.now();
        for (const mesh of meshes) {
          renderer.setRenderTarget(plain);
          seen.push(counted(compileWithLayers(mirrored, () => renderer.compileAsync(mesh, camera, scene))));
          renderer.setRenderTarget(null);
          if (performance.now() - sliceStart < COMPILE_SLICE_MS) continue;
          await yieldToPage();
          sliceStart = performance.now();
        }
        await Promise.all(seen);
        const passes = [prePass.compileAsync(renderer), beautyPass.compileAsync(renderer), unresolved.compileAsync(renderer)];
        if (volumePass) passes.push(compileWithLayers(shaftLayers, () => volumePass.compileAsync(renderer)));
        for (const mirror of tank.mirrors) mirror.visible = true;
        await Promise.all(passes.map(counted));
      } finally {
        // After a failure, the other batches are let finish first, so that nothing is disposed under them.
        await Promise.allSettled(compiling);
        renderer.setRenderTarget(null);
        for (const mirror of tank.mirrors) mirror.visible = true;
        for (const swap of restore) swap();
        plain.dispose();
      }
    },
    dispose() {
      for (const item of disposables) item.dispose();
      if (shafts) shafts.material.depthNode = null;
    },
  };
}
