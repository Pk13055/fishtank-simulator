// The line the viewer looks along through the pointer, worked out from the simulation's own time. The camera drifts,
// and the live camera stands wherever the last drawn frame left it, which a step must not depend on.
import type { Sight } from './cursor';
import { cameraDriftX, cameraFrame, pictureWindow, type TankDims } from './tank';

// Worked out anew only for another tank or another shape of window, so that a step makes nothing to collect.
let framedTank: TankDims | undefined;
let camera: ReturnType<typeof cameraFrame>;
let shape = NaN;
let picture: ReturnType<typeof pictureWindow>;

/**
 * Sets `target` to the view ray through (`x`, `y`) of the picture, both from -1 to 1 as `Pointer` has them, in a
 * window of `aspect` at `time` seconds.
 */
export function sightAt(d: TankDims, time: number, aspect: number, x: number, y: number, target: Sight): Sight {
  if (d !== framedTank) camera = cameraFrame((framedTank = d));
  if (aspect !== shape) picture = pictureWindow((shape = aspect));
  const cameraX = cameraDriftX(time);
  // The camera looks from (cameraX, y, z) at (0, targetY, 0): forward, right and up are its axes.
  const fy = camera.targetY - camera.y;
  const long = Math.hypot(cameraX, fy, camera.z);
  const forwardX = -cameraX / long, forwardY = fy / long, forwardZ = -camera.z / long;
  const flat = Math.hypot(forwardX, forwardZ);
  const rightX = -forwardZ / flat, rightZ = forwardX / flat;
  const upX = -rightZ * forwardY, upY = rightZ * forwardX - rightX * forwardZ, upZ = rightX * forwardY;
  // Where the point lies on the picture one metre ahead.
  const across = picture.left + ((x + 1) / 2) * (picture.right - picture.left);
  const up = picture.bottom + ((y + 1) / 2) * (picture.top - picture.bottom);
  target.origin.x = cameraX;
  target.origin.y = camera.y;
  target.origin.z = camera.z;
  target.direction.x = forwardX + rightX * across + upX * up;
  target.direction.y = forwardY + upY * up;
  target.direction.z = forwardZ + rightZ * across + upZ * up;
  return target;
}
