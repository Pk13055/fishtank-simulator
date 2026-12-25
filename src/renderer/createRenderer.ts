import * as THREE from 'three/webgpu';

/** The part of `navigator.gpu` that is asked about. */
type Gpu = { requestAdapter(): Promise<unknown> };

/**
 * Whether WebGPU gives an adapter. Asked before the renderer is built: left to find out for itself, three.js falls
 * back to WebGL 2 with a warning.
 */
export async function hasWebGPU(gpu: Gpu | undefined): Promise<boolean> {
  try {
    return !!(await gpu?.requestAdapter());
  } catch {
    return false;
  }
}

/** Builds and initialises the renderer (AGENTS.md section 3). `forceWebGL` selects the WebGL 2 backend. */
export async function createRenderer(
  canvas: HTMLCanvasElement,
  opts: { forceWebGL: boolean },
): Promise<{ renderer: THREE.WebGPURenderer; isWebGPU: boolean }> {
  const forceWebGL = opts.forceWebGL || !(await hasWebGPU((navigator as { gpu?: Gpu }).gpu));
  const renderer = new THREE.WebGPURenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    forceWebGL,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  // Neutral keeps the water's blue and the fish's colours, which AgX greys.
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;

  await renderer.init();
  const isWebGPU = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;

  return { renderer, isWebGPU };
}
