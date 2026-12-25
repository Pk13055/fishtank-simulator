/**
 * The window on the wall behind the tank, and where it is seen on the back pane. Its drawing, the sunlight it
 * lets in and the sun's beams all take their shape from here.
 */
import { cameraFrame, tankScale, WATER_INDEX, type TankDims } from './tank';

/** From the back pane to the wall. Lengths on the wall are for the 130 cm tank; other tanks scale them. */
export const WALL_DISTANCE = 1;
/**
 * The window: its middle, sideways from the tank's and above the floor, and half the size of its opening. Twice
 * as wide as tall, in the upper half of the view behind the tank, wide enough for the sun to sweep across.
 */
export const WINDOW_X = -0.06;
export const WINDOW_HEIGHT = 0.63;
export const HALF_WIDTH = 0.62;
export const HALF_HEIGHT = 0.3;
/** Three tall panes between two upright bars, with a thinner cross-bar low down, at this height from the middle. */
export const BAR_HALF_WIDTH = 0.02;
export const BAR_X = HALF_WIDTH / 3;
export const CROSS_BAR_HALF_WIDTH = 0.014;
export const CROSS_BAR_HEIGHT = -0.12;

/** How much of a pane's width, at each side, its beam leaves dark. */
const BEAM_INSET = 0.17;

/** The window's glass as seen on the back pane: metres from the middle of the tank and above its floor. */
export type WindowOnPane = {
  left: number;
  right: number;
  bottom: number;
  top: number;
  /** x of the two upright bars, left to right. */
  uprights: readonly [number, number];
  barHalfWidth: number;
  /** Height of the cross-bar. */
  cross: number;
  crossHalfWidth: number;
};

export function windowOnPane(d: TankDims): WindowOnPane {
  const scale = tankScale(d);
  const camera = cameraFrame(d);
  // How much smaller a thing on the wall looks at the pane, the view ray being bent on its way out.
  const shrink = 1 + (WATER_INDEX * WALL_DISTANCE * scale) / (camera.z + d.depth / 2);
  const x = (onWall: number) => ((WINDOW_X + onWall) * scale) / shrink;
  const y = (onWall: number) => camera.y + ((WINDOW_HEIGHT + onWall) * scale - camera.y) / shrink;
  return {
    left: x(-HALF_WIDTH),
    right: x(HALF_WIDTH),
    bottom: y(-HALF_HEIGHT),
    top: y(HALF_HEIGHT),
    uprights: [x(-BAR_X), x(BAR_X)],
    barHalfWidth: (BAR_HALF_WIDTH * scale) / shrink,
    cross: y(CROSS_BAR_HEIGHT),
    crossHalfWidth: (CROSS_BAR_HALF_WIDTH * scale) / shrink,
  };
}

/** The span of x on the back pane that each pane's beam fills: one beam per pane, with dark at the bars. */
export function beamSpans(glass: WindowOnPane): [number, number][] {
  const edges = [glass.left, ...glass.uprights, glass.right];
  return [0, 1, 2].map((pane) => {
    const from = edges[pane]!;
    const to = edges[pane + 1]!;
    return [from + (to - from) * BEAM_INSET, to - (to - from) * BEAM_INSET];
  });
}
