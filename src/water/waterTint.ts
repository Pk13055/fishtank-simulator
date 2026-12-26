import { cameraPosition, exp, max, mix, output, positionWorld, renderGroup, uniform, vec3, vec4 } from 'three/tsl';
import { Vector3, type Node } from 'three/webgpu';
import { vividness } from '../scene/vividness';
import type { Settings } from '../sim/settings';
import type { TankDims } from '../sim/tank';

/** Extinction per metre of water, per colour channel (linear). */
const SIGMA_CLEAR = new Vector3(1.1, 0.34, 0.23);
const SIGMA_MURKY = new Vector3(2.0, 1.4, 2.4);
/** Linear colour that a very long path through water fades to, before the lamp scales it. */
const SCATTER_CLEAR = new Vector3(0.028, 0.112, 0.162);
const SCATTER_MURKY = new Vector3(0.1, 0.17, 0.11);
/** Share of each linear colour in how light it looks (Rec. 709). */
const LUMINANCE = new Vector3(0.2126, 0.7152, 0.0722);
/** From this clarity up the water counts as clear for what is seen through it: the backing and the window. */
export const CLEAR_VIEW_CLARITY = 0.75;
/** Factor on the scatter colour with the lamp off and at full strength. */
const SCATTER_LAMP_OFF = 0.45;
const SCATTER_LAMP_FULL = 1.9;
/** Factor on the scatter colour in the dark of the evening; at full daylight it is 1. */
const SCATTER_EVENING = 0.25;
/** Factor on the scatter colour at full sun: a slightly deeper blue, against which the beams stand out. */
const SCATTER_SUNLIT = 0.9;

export type WaterTint = {
  fogNode: Node;
  /** The colour the water fades to, which follows clarity, lamp and daylight. */
  colourNode: Node<'vec3'>;
  clarityNode: Node<'float'>;
  update(s: Settings): void;
  /** Sets how light it is outside the tank and how strongly the sun shines in, both 0 to 1. */
  setDaylight(daylight: number, sunStrength: number): void;
};

/**
 * Tints everything by the distance it is seen through water: assign `fogNode` to `scene.fogNode`.
 * Only the part of the view ray behind the front pane counts (`waterPath` in `sim/tank.ts`). The ray starts
 * at whichever camera is rendering, so a mirror camera gets its longer path without extra work.
 */
export function createWaterTint(d: TankDims): WaterTint {
  const frontZ = d.depth / 2;
  // In the render group, as three's own fog is: per-object uniforms are not re-uploaded for an unchanged
  // object whose material has no node property, which would leave it with the old tint.
  const sigma = uniform(new Vector3()).setName('waterSigma').setGroup(renderGroup);
  const scatter = uniform(new Vector3()).setName('waterScatter').setGroup(renderGroup);
  const clarity = uniform(1).setName('waterClarity').setGroup(renderGroup);

  const behindPane = max(positionWorld.z.negate().add(frontZ), 0);
  // The floor on the divisor only matters for a point level with the camera, where nothing is in water.
  const path = positionWorld.distance(cameraPosition).mul(behindPane).div(max(cameraPosition.z.sub(positionWorld.z), 1e-4));
  const transmittance = exp(vec3(sigma).mul(path).negate());

  const lampLit = new Vector3();
  let daylightScale = 1;
  const applyScatter = () => {
    scatter.value.copy(lampLit).multiplyScalar(daylightScale);
    const grey = scatter.value.dot(LUMINANCE);
    scatter.value.set(
      grey + (scatter.value.x - grey) * vividness.value,
      grey + (scatter.value.y - grey) * vividness.value,
      grey + (scatter.value.z - grey) * vividness.value,
    );
  };

  return {
    fogNode: vec4(mix(vec3(scatter), output.rgb, transmittance), output.a),
    colourNode: vec3(scatter),
    clarityNode: clarity,
    update(s) {
      clarity.value = s.clarity;
      sigma.value.lerpVectors(SIGMA_MURKY, SIGMA_CLEAR, s.clarity);
      const lampScale = SCATTER_LAMP_OFF + (SCATTER_LAMP_FULL - SCATTER_LAMP_OFF) * s.lamp;
      lampLit.lerpVectors(SCATTER_MURKY, SCATTER_CLEAR, s.clarity).multiplyScalar(lampScale);
      applyScatter();
    },
    setDaylight(daylight, sunStrength) {
      daylightScale =
        (SCATTER_EVENING + (1 - SCATTER_EVENING) * daylight) * (1 + (SCATTER_SUNLIT - 1) * sunStrength);
      applyScatter();
    },
  };
}
