import * as THREE from 'three/webgpu';

/** Builds and initialises the renderer (AGENTS.md section 3). `forceWebGL` selects the WebGL 2 backend. */
export async function createRenderer(
  canvas: HTMLCanvasElement,
  opts: { forceWebGL: boolean },
): Promise<{ renderer: THREE.WebGPURenderer; isWebGPU: boolean }> {
  const renderer = new THREE.WebGPURenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    forceWebGL: opts.forceWebGL,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  // Neutral keeps the water's blue and the fish's colours, which AgX greys.
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;

  await renderer.init();
  const isWebGPU = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;

  return { renderer, isWebGPU };
}
