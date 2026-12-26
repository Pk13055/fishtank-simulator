// What moves but writes no motion vectors (blended things: bubbles, specks, the fish's pectoral fins) would be
// smeared by the temporal resolve. It is drawn here instead, over the resolved picture and hidden by the depth
// of the opaque scene.
import { uv } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { LAYER_UNRESOLVED_FULL_DETAIL } from '../water/mirrors';

/** Layer of everything drawn after the temporal resolve. Lights reach it only if they are on the layer too. */
export const LAYER_UNRESOLVED = 3;

/** A scene pass that starts from `color` and `depth`, instead of from a cleared target. */
class UnresolvedPass extends THREE.PassNode {
  private readonly seedMaterial = new THREE.NodeMaterial();
  private readonly seed = new THREE.QuadMesh(this.seedMaterial);
  private readonly inputs: readonly THREE.Node[];
  private readonly jittered = new THREE.Matrix4();
  private readonly layers = new THREE.Layers();
  private readonly drawingBuffer = new THREE.Vector2();

  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, color: THREE.Node<'vec4'>, depth: THREE.TextureNode) {
    super(THREE.PassNode.COLOR, scene, camera);
    this.inputs = [color, depth];
    this.layers.set(LAYER_UNRESOLVED);
    this.layers.enable(LAYER_UNRESOLVED_FULL_DETAIL);
    this.setLayers(this.layers);
    this.autoClear = false;
    this.seedMaterial.fragmentNode = color;
    this.seedMaterial.depthNode = depth.sample(uv()).r;
    // Writes the depth whatever is in the target.
    this.seedMaterial.depthFunc = THREE.AlwaysDepth;
  }

  override setup(builder: THREE.NodeBuilder) {
    // Built first, so that they are rendered before this pass is.
    for (const input of this.inputs) input.build(builder);
    return super.setup(builder);
  }

  override updateBefore(frame: THREE.NodeFrame): undefined {
    const renderer = frame.renderer!;
    const camera = this.camera as THREE.PerspectiveCamera;
    const scene = this.scene as THREE.Scene;
    const size = renderer.getDrawingBufferSize(this.drawingBuffer);
    this.setSize(size.width, size.height);

    const target = renderer.getRenderTarget();
    renderer.setRenderTarget(this.renderTarget);
    this.seed.render(renderer);
    renderer.setRenderTarget(target);

    // Drawn without the resolve's jitter, which nothing would average out here.
    this.jittered.copy(camera.projectionMatrix);
    camera.updateProjectionMatrix();
    // A background colour would clear the seeded picture.
    const background = scene.background;
    scene.background = null;
    super.updateBefore(frame);
    scene.background = background;
    camera.projectionMatrix.copy(this.jittered);
    camera.projectionMatrixInverse.copy(this.jittered).invert();
  }

  /** As a `PassNode`'s, with only this pass's layer and also the seeding quad. */
  override async compileAsync(renderer: THREE.Renderer): Promise<void> {
    const camera = this.camera;
    const mask = camera.layers.mask;
    camera.layers.mask = this.layers.mask;
    // The scene is projected before the first await, so the mask may be restored at once.
    const compiled = super.compileAsync(renderer);
    camera.layers.mask = mask;
    await compiled;
  }

  override dispose(): void {
    this.seedMaterial.dispose();
    super.dispose();
  }
}

export function unresolvedPass(
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  color: THREE.Node<'vec4'>,
  depth: THREE.TextureNode,
): THREE.PassNode {
  return new UnresolvedPass(scene, camera, color, depth);
}
