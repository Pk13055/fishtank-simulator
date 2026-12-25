// What long weeks under water leave on stone and wood: a dark wet surface, algae where the lamp falls and
// a film of pale silt on what faces up.
import { color, mix, mx_noise_float, normalWorldGeometry, positionWorld, smoothstep } from 'three/tsl';
import type { Node } from 'three/webgpu';

/** Factor on a scanned dry surface's colour once it is soaked. */
const WET_ALBEDO = 0.82;
/** Patches per metre of the algae and of the silt, and grains per metre in both. */
const ALGAE_PATCHES = 38;
const SILT_PATCHES = 60;
const GRAIN = 420;

/**
 * `surface` colour, weathered. `algae` and `silt` are how much of each there is, 0 to 1. Both settle on faces
 * turned up, algae also a little down the sides, in patches that stay where they are in the tank.
 */
export function weathered(surface: Node<'vec3'>, { algae, silt }: { algae: number; silt: number }): Node<'vec3'> {
  const up = normalWorldGeometry.y;
  const grain = mx_noise_float(positionWorld.mul(GRAIN)).mul(0.5).add(0.5);
  const algaeCover = smoothstep(0.02, 0.4, mx_noise_float(positionWorld.mul(ALGAE_PATCHES)).add(grain.sub(0.5).mul(0.5)))
    .mul(smoothstep(-0.25, 0.7, up))
    .mul(algae);
  const siltCover = smoothstep(-0.2, 0.45, mx_noise_float(positionWorld.mul(SILT_PATCHES).add(31.7)))
    .mul(smoothstep(0.55, 0.95, up))
    .mul(silt);
  const growth = mix(color(0x233012), color(0x5a6426), grain);
  const dust = mix(color(0x6f6a5a), color(0xa8a494), grain);
  return mix(mix(surface.mul(WET_ALBEDO), growth, algaeCover), dust, siltCover);
}
