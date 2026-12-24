// The stir's lean as the shaders see it, for this frame and the one before, and the offset it gives a thing
// near it. One per tank, shared by everything that leans, so mirrors and motion vectors all agree.
import { exp, renderGroup, uniform, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { LeanState } from '../sim/lean';
import { tankDims, type TankDims } from '../sim/tank';

/** Metres from the middle of the stir at which the lean has fallen to 1/e, in the 130 cm tank. */
const LEAN_REACH = 0.14;
/** Share of the distance toward or away from the viewer that counts: the cursor seems to be on what it covers. */
const DEPTH_WEIGHT = 0.5;

export type Lean = {
  /** Draws the lean a share `alpha` of the way from the step `before` to the step `now`. */
  update(before: LeanState, now: LeanState, alpha: number): void;
  /**
   * How far a thing at world `at` leans, in metres, this frame and the frame before. `metres` is how far it
   * goes at the strongest stir, right at the middle of it, in the 130 cm tank.
   */
  now(at: THREE.Node<'vec3'>, metres: number): THREE.Node<'vec3'>;
  previous(at: THREE.Node<'vec3'>, metres: number): THREE.Node<'vec3'>;
};

export function createLeanNodes(d: TankDims): Lean {
  const scale = d.width / tankDims(130).width;
  const createFrame = (name: string) => ({
    // In the render group, so that they also reach objects that have not otherwise changed.
    centre: uniform(new THREE.Vector3()).setName(`${name}Centre`).setGroup(renderGroup),
    offset: uniform(new THREE.Vector3()).setName(`${name}Offset`).setGroup(renderGroup),
  });
  type Frame = ReturnType<typeof createFrame>;
  const current = createFrame('lean');
  const last = createFrame('leanPrevious');
  let drawn = false;

  const at = (frame: Frame, point: THREE.Node<'vec3'>, metres: number) => {
    const away = point.sub(frame.centre).mul(vec3(1, 1, DEPTH_WEIGHT)).div(LEAN_REACH * scale);
    return frame.offset.mul(exp(away.dot(away).negate()).mul(metres * scale));
  };
  const mix = (a: number, b: number, share: number) => a + (b - a) * share;
  const set = (frame: Frame, a: LeanState, b: LeanState, share: number) => {
    frame.centre.value.set(mix(a.x, b.x, share), mix(a.y, b.y, share), mix(a.z, b.z, share));
    frame.offset.value.set(mix(a.offsetX, b.offsetX, share), mix(a.offsetY, b.offsetY, share), mix(a.offsetZ, b.offsetZ, share));
  };

  return {
    update(before, now, alpha) {
      if (drawn) {
        last.centre.value.copy(current.centre.value);
        last.offset.value.copy(current.offset.value);
      }
      set(current, before, now, alpha);
      if (!drawn) set(last, before, now, alpha);
      drawn = true;
    },
    now: (point, metres) => at(current, point, metres),
    previous: (point, metres) => at(last, point, metres),
  };
}
