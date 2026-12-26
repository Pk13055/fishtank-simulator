// Turns in space as unit quaternions, for the crawlers, which stand on any face of the tank and tumble. A
// model's +x is its front and +y its back, away from what it stands on. Nothing here allocates.

export type Turn = { qx: number; qy: number; qz: number; qw: number };
type Point = { x: number; y: number; z: number };

/** The turn that takes +x to the unit `f` and +y to the unit `u`, which are at right angles. */
export function faceTurn(out: Turn, fx: number, fy: number, fz: number, ux: number, uy: number, uz: number): Turn {
  const sx = fy * uz - fz * uy, sy = fz * ux - fx * uz, sz = fx * uy - fy * ux;
  // The rotation matrix with columns f, u and f × u.
  const trace = fx + uy + sz;
  if (trace > 0) {
    const s = 2 * Math.sqrt(trace + 1);
    out.qw = s / 4;
    out.qx = (uz - sy) / s;
    out.qy = (sx - fz) / s;
    out.qz = (fy - ux) / s;
  } else if (fx > uy && fx > sz) {
    const s = 2 * Math.sqrt(1 + fx - uy - sz);
    out.qw = (uz - sy) / s;
    out.qx = s / 4;
    out.qy = (ux + fy) / s;
    out.qz = (sx + fz) / s;
  } else if (uy > sz) {
    const s = 2 * Math.sqrt(1 + uy - fx - sz);
    out.qw = (sx - fz) / s;
    out.qx = (ux + fy) / s;
    out.qy = s / 4;
    out.qz = (sy + uz) / s;
  } else {
    const s = 2 * Math.sqrt(1 + sz - fx - uy);
    out.qw = (fy - ux) / s;
    out.qx = (sx + fz) / s;
    out.qy = (sy + uz) / s;
    out.qz = s / 4;
  }
  return out;
}

/** The vector (`x`, `y`, `z`) turned by `q`. */
export function rotate(q: Turn, x: number, y: number, z: number, out: Point = { x: 0, y: 0, z: 0 }): Point {
  const tx = 2 * (q.qy * z - q.qz * y), ty = 2 * (q.qz * x - q.qx * z), tz = 2 * (q.qx * y - q.qy * x);
  out.x = x + q.qw * tx + q.qy * tz - q.qz * ty;
  out.y = y + q.qw * ty + q.qz * tx - q.qx * tz;
  out.z = z + q.qw * tz + q.qx * ty - q.qy * tx;
  return out;
}

/** Turns `q` further by `angle` about the unit axis (`x`, `y`, `z`) of the world. */
export function turnAbout(q: Turn, x: number, y: number, z: number, angle: number): void {
  const s = Math.sin(angle / 2), w = Math.cos(angle / 2);
  const ax = x * s, ay = y * s, az = z * s;
  const { qx, qy, qz, qw } = q;
  q.qx = w * qx + ax * qw + ay * qz - az * qy;
  q.qy = w * qy - ax * qz + ay * qw + az * qx;
  q.qz = w * qz + ax * qy - ay * qx + az * qw;
  q.qw = w * qw - ax * qx - ay * qy - az * qz;
  const length = Math.hypot(q.qx, q.qy, q.qz, q.qw);
  q.qx /= length;
  q.qy /= length;
  q.qz /= length;
  q.qw /= length;
}

/** Sets `out` a share `t` of the way from `a` to `b`, the short way round. `out` may be `a`. */
export function mixTurns(out: Turn, a: Turn, b: Turn, t: number): void {
  const sign = a.qx * b.qx + a.qy * b.qy + a.qz * b.qz + a.qw * b.qw < 0 ? -1 : 1;
  const x = a.qx + (sign * b.qx - a.qx) * t;
  const y = a.qy + (sign * b.qy - a.qy) * t;
  const z = a.qz + (sign * b.qz - a.qz) * t;
  const w = a.qw + (sign * b.qw - a.qw) * t;
  const length = Math.hypot(x, y, z, w);
  out.qx = x / length;
  out.qy = y / length;
  out.qz = z / length;
  out.qw = w / length;
}
