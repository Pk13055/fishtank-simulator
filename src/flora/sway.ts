// How plants move: a slow sway of their own, and a lean with the water the cursor stirs. Roots stay put.
import { Fn, positionLocal, positionPrevious, renderGroup, sin, uniform, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { tankDims, type TankDims } from '../sim/tank';
import type { Lean } from '../water/lean';

/** Metres a leaf tip of the 130 cm tank sways by itself, and how far the stir takes it at most. */
const IDLE_REACH = 0.009;
const STIR_REACH = 0.06;
/** Radians per second of the idle sway along x and along z: unlike, so it does not go round in a circle. */
const IDLE_RATE_X = 0.7;
const IDLE_RATE_Z = 0.53;

export type Sway = {
  /**
   * The vertex position of a swaying thing, for a material's `positionNode`; it also sets `positionPrevious`.
   * `share` is how far up it a vertex is, 0 at the root to 1 at the tip. The object must sit at the world
   * origin (instances may be anywhere).
   */
  position(share: THREE.Node<'float'>): THREE.Node<'vec3'>;
  /** Draws the sway as at `time` seconds; `previousTime` is the time of the frame before, for motion vectors. */
  update(time: number, previousTime: number): void;
};

export function createSway(d: TankDims, lean: Lean): Sway {
  const scale = d.height / tankDims(130).height;
  // The phases are wrapped here in full precision: the shader's 32-bit floats would lose it after hours.
  const phasesNow = uniform(new THREE.Vector2()).setName('swayPhases').setGroup(renderGroup);
  const phasesBefore = uniform(new THREE.Vector2()).setName('swayPreviousPhases').setGroup(renderGroup);
  const setPhases = (phases: THREE.Vector2, time: number) =>
    phases.set((time * IDLE_RATE_X) % (Math.PI * 2), (time * IDLE_RATE_Z) % (Math.PI * 2));

  return {
    position(share) {
      // A leaf bends more the further up it is.
      const bend = share.mul(share);
      const bent = (phases: THREE.Node<'vec2'>, stirred: THREE.Node<'vec3'>) => {
        const at = positionLocal;
        const idle = vec3(
          sin(phases.x.add(at.x.mul(7)).add(at.z.mul(11))),
          0,
          sin(phases.y.add(at.x.mul(9)).sub(at.z.mul(5))),
        ).mul(IDLE_REACH * scale);
        return at.add(idle.add(stirred).mul(bend));
      };
      return Fn(() => {
        positionPrevious.assign(bent(phasesBefore, lean.previous(positionLocal, STIR_REACH)));
        return bent(phasesNow, lean.now(positionLocal, STIR_REACH));
      })();
    },
    update(time, previousTime) {
      setPhases(phasesNow.value, time);
      setPhases(phasesBefore.value, previousTime);
    },
  };
}
