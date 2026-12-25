// The stage's decisions about one tank taking another's place, apart from the GPU so that they can be tested.
import type { ScaleMode } from '../renderer/dynamicScale';
import type { Quality } from '../renderer/quality';

/**
 * The life for a new tank of `size` to carry on with: the shown one's of that size. None for a frozen picture,
 * which is run up from the start and would else be run twice.
 */
export function lifeToCarry<Life>(
  shown: { size: number; tank: { life?: Life } } | null,
  size: number,
  frozen: boolean,
): Life | undefined {
  return frozen || shown?.size !== size ? undefined : shown.tank.life;
}

/** The scale held: `?scale=`, or else for a frozen picture the full scale of the tier it is drawn with. */
export function pinnedScale(scalePin: number | null, frozen: boolean, quality: Quality): number | null {
  return scalePin ?? (frozen ? quality.sceneScale.max : null);
}

/**
 * Watches the GPU over the first frame of a canvas that has grown in Ultra, whose targets are made anew then, and
 * calls `failed` if it could not hold them.
 */
export function createGrowthWatch(
  watch: () => () => Promise<void>,
  failed: (error: unknown) => void,
): {
  /** Call with the canvas's pixel count whenever it has been sized. */
  sized(pixels: number, ultra: boolean): void;
  /** Draws a frame, watched if the canvas has grown since the last. Allocates nothing otherwise. */
  draw(render: () => void): void;
} {
  let last = Infinity;
  let grown = false;
  return {
    sized(pixels, ultra) {
      // Until a frame is drawn, it stays grown however often it is sized the same.
      grown = ultra && (grown || pixels > last);
      last = pixels;
    },
    draw(render) {
      if (!grown) return render();
      grown = false;
      const end = watch();
      render();
      end().catch(failed);
    },
  };
}

/** The mode in force once a tank built for `ultra` or not is shown, `chosen` being what the player last chose. */
export function modeOfShown(ultra: boolean, chosen: ScaleMode): ScaleMode {
  if (ultra) return 'ultra';
  return chosen === 'ultra' ? 'quality' : chosen;
}

/** Leaves Ultra for Quality, and calls `left` only if Quality is what came of it. */
export async function leaveForQuality(setQuality: () => Promise<ScaleMode>, left: () => void): Promise<void> {
  if ((await setQuality()) === 'quality') left();
}
