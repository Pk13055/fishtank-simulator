// The picture mode remembered from one visit to the next, and what a lost graphics device does to it: the switch to
// Ultra is when memory runs out, and the next visit must not ask for the same again.
import type { ScaleMode } from '../renderer/dynamicScale';

const KEY = 'fishtank.mode';

export type ModeMemory = {
  remembered(): string | null;
  remember(mode: ScaleMode): void;
  /** After the device is lost in `mode`: a remembered or current Ultra gives way to Quality, for good. */
  deviceLost(mode: ScaleMode): void;
};

/** `storage` may refuse to keep anything, which costs no more than the memory of the mode. */
export function createModeMemory(storage: Pick<Storage, 'getItem' | 'setItem'>): ModeMemory {
  let lost = false;
  const remembered = () => {
    try {
      return storage.getItem(KEY);
    } catch {
      return null;
    }
  };
  const keep = (mode: ScaleMode) => {
    try {
      storage.setItem(KEY, mode);
    } catch {
      // Refused: the mode holds until the page is closed.
    }
  };
  return {
    remembered,
    remember(mode) {
      if (!lost) keep(mode);
    },
    deviceLost(mode) {
      lost = true;
      if (mode === 'ultra' || remembered() === 'ultra') keep('quality');
    },
  };
}

/** `href` without `?mode=ultra`, or null if it does not ask for it. */
export function withoutUltra(href: string): string | null {
  const url = new URL(href);
  if (url.searchParams.get('mode') !== 'ultra') return null;
  url.searchParams.delete('mode');
  return url.toString();
}

/**
 * Takes over `renderer.onDeviceLost`, which three.js calls when the GPU gives the device up: says so for good and
 * sees to it that a reload does not ask for Ultra. The returned function takes what must stop then, and stops it at
 * once if the device is already lost: the page watches before there is a stage.
 */
export function watchDeviceLoss<Info>(
  renderer: { onDeviceLost(info: Info): void },
  page: {
    message: { fix(text: string): void };
    memory: ModeMemory;
    mode(): ScaleMode;
    href(): string;
    /** Changes the address without loading it. */
    replace(href: string): void;
  },
): (stop: () => void) => void {
  let lost = false;
  let stop: (() => void) | null = null;
  const three = renderer.onDeviceLost.bind(renderer);
  renderer.onDeviceLost = (info) => {
    three(info);
    page.message.fix('The graphics device stopped. Reload to carry on.');
    page.memory.deviceLost(page.mode());
    lost = true;
    stop?.();
    const next = withoutUltra(page.href());
    if (next) page.replace(next);
  };
  return (next) => {
    stop = next;
    if (lost) stop();
  };
}
