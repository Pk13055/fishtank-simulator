// The camera of the tank: it shows the part of its view that the window's shape takes (`pictureWindow`). The part
// is not centred on the camera's axis, so that a change of shape neither tilts nor moves the camera.
import * as THREE from 'three/webgpu';
import { FOV_DEG, pictureWindow } from '../sim/tank';

export class FramedCamera extends THREE.PerspectiveCamera {
  constructor() {
    super(FOV_DEG, 16 / 9, 0.05, 10);
  }

  /** From `aspect` alone, not `fov`; a view offset moves it as three.js has it. */
  override updateProjectionMatrix(): void {
    const frame = pictureWindow(this.aspect);
    let left = this.near * frame.left;
    let top = this.near * frame.top;
    let width = this.near * (frame.right - frame.left);
    let height = this.near * (frame.top - frame.bottom);
    const view = this.view;
    if (view?.enabled) {
      left += (view.offsetX * width) / view.fullWidth;
      top -= (view.offsetY * height) / view.fullHeight;
      width *= view.width / view.fullWidth;
      height *= view.height / view.fullHeight;
    }
    this.projectionMatrix.makePerspective(left, left + width, top, top - height, this.near, this.far, this.coordinateSystem, this.reversedDepth);
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
  }
}
