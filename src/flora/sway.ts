// How plants move: a slow sway of their own, and a lean with the water the cursor stirs. Roots stay put.
import { attribute, dot, float, Fn, max, normalLocal, positionLocal, positionPrevious, renderGroup, sin, uniform, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { tankScale, type TankDims } from '../sim/tank';
import type { Lean } from '../water/lean';

/** Metres a leaf of reach 1 in the 130 cm tank sways by itself at its tip, and how far the stir takes it at most. */
export const IDLE_REACH = 0.012;
export const STIR_REACH = 0.06;
/** Radians per second of the idle sway along x and along z: unlike, so it does not go round in a circle. */
const IDLE_RATE_X = 0.7;
const IDLE_RATE_Z = 0.53;
/** Radians by which a tip's idle sway runs behind its root's. */
const TIP_LAG = 1.7;
/** Metres a swaying leaf keeps off the glass. */
const GLASS_GAP = 0.003;

/**
 * The vertex attributes of a swaying leaf. `leafBend` is (the direction toward the tip divided by the leaf's
 * length, the share of the way from root to tip); `leafMotion` is (reach, a factor on how far it goes, which
 * grows with length; the leaf's own phase in radians; and the share of the stir it takes, less by stone).
 */
export const LEAF_BEND = 'leafBend';
export const LEAF_MOTION = 'leafMotion';

export type Sway = {
  /**
   * The vertex position of swaying leaves, for a material's `positionNode`; it also bends `normalLocal` and sets
   * `positionPrevious`. The geometry carries the attributes above, and its object sits at the world origin.
   */
  position(): THREE.Node<'vec3'>;
  /** Draws the sway as at `time` seconds; `previousTime` is the time of the frame before, for motion vectors. */
  update(time: number, previousTime: number): void;
};

export function createSway(d: TankDims, lean: Lean): Sway {
  const scale = tankScale(d);
  // The phases are wrapped here in full precision: the shader's 32-bit floats would lose it after hours.
  const phasesNow = uniform(new THREE.Vector2()).setName('swayPhases').setGroup(renderGroup);
  const phasesBefore = uniform(new THREE.Vector2()).setName('swayPreviousPhases').setGroup(renderGroup);
  const setPhases = (phases: THREE.Vector2, time: number) =>
    phases.set((time * IDLE_RATE_X) % (Math.PI * 2), (time * IDLE_RATE_Z) % (Math.PI * 2));
  const halfWidth = d.width / 2 - GLASS_GAP;
  const halfDepth = d.depth / 2 - GLASS_GAP;

  return {
    position() {
      const leafBend = attribute(LEAF_BEND, 'vec4');
      const motion = attribute(LEAF_MOTION, 'vec3');
      const gradient = leafBend.xyz, share = leafBend.w, reach = motion.x;
      // A leaf bends more the further up it is.
      const bend = share.mul(share);
      /** How far the tip would be carried sideways, in one frame. */
      const tipOffset = (phases: THREE.Node<'vec2'>, stirred: THREE.Node<'vec3'>) => {
        const at = positionLocal;
        const own = motion.y.sub(share.mul(TIP_LAG));
        const idle = vec3(
          sin(phases.x.add(at.x.mul(7)).add(at.z.mul(11)).add(own)),
          0,
          sin(phases.y.add(at.x.mul(9)).sub(at.z.mul(5)).add(own.mul(1.3))),
        ).mul(IDLE_REACH * scale);
        return idle.add(vec3(stirred.x, stirred.y.mul(0.3), stirred.z).mul(motion.z)).mul(reach);
      };
      const moved = (offset: THREE.Node<'vec3'>) => {
        const shift = offset.mul(bend);
        // A leaf does not stretch: what it goes sideways it comes down by.
        const drop = shift.x.mul(shift.x).add(shift.z.mul(shift.z)).mul(gradient.length()).mul(0.5);
        const at = positionLocal.add(shift).sub(vec3(0, drop, 0));
        return vec3(at.x.clamp(-halfWidth, halfWidth), at.y, at.z.clamp(-halfDepth, halfDepth));
      };
      return Fn(() => {
        const before = tipOffset(phasesBefore, lean.previous(positionLocal, STIR_REACH));
        const now = tipOffset(phasesNow, lean.now(positionLocal, STIR_REACH)).toVar();
        positionPrevious.assign(moved(before));
        // The bend shears the surface along the leaf, and its normal turns against the shear.
        const slope = now.mul(share.mul(2));
        const stretch = max(float(1).add(dot(gradient, slope)), 0.3);
        const turned = normalLocal.sub(gradient.mul(dot(slope, normalLocal).div(stretch))).normalize();
        const position = moved(now).toVar();
        normalLocal.assign(turned);
        return position;
      })();
    },
    update(time, previousTime) {
      setPhases(phasesNow.value, time);
      setPhases(phasesBefore.value, previousTime);
    },
  };
}
