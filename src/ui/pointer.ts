// The mouse over the picture, and the scripted one of `?stir=demo`.

export type Pointer = {
  /** Place on the canvas: x from -1 at its left to 1 at its right, y from -1 at its bottom to 1 at its top. */
  x: number;
  y: number;
  inside: boolean;
  /** Counts presses of the main button. */
  clicks: number;
};

/** Follows the mouse over `canvas` until `dispose` is called. Touch and pen are ignored. */
export function trackPointer(canvas: HTMLCanvasElement): Pointer & { dispose(): void } {
  const listening = new AbortController();
  const options = { signal: listening.signal };
  const pointer = {
    x: 0,
    y: 0,
    inside: false,
    clicks: 0,
    dispose: () => listening.abort(),
  };
  const move = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = 1 - ((event.clientY - rect.top) / rect.height) * 2;
    pointer.inside = Math.abs(pointer.x) <= 1 && Math.abs(pointer.y) <= 1;
  };
  canvas.addEventListener('pointermove', move, options);
  canvas.addEventListener(
    'pointerdown',
    (event) => {
      if (event.pointerType !== 'mouse' || event.button !== 0) return;
      move(event);
      pointer.clicks++;
    },
    options,
  );
  canvas.addEventListener('pointerleave', () => (pointer.inside = false), options);
  // Switching to another window leaves no pointer event behind.
  window.addEventListener('blur', () => (pointer.inside = false), options);
  return pointer;
}

/** When the demo's sweep starts and ends, and when it clicks, in simulation seconds. */
const SWEEP_FROM = 3;
const SWEEP_TO = 4.5;
const CLICK_AT = 5;
/** Where it clicks. */
const CLICK_X = -0.15;
const CLICK_Y = 0.1;

const demo: Pointer = { x: 0, y: 0, inside: false, clicks: 0 };

/** The demo pointer at `time`: one sweep from left to right, low through the middle, then one click. */
export function demoPointer(time: number): Pointer {
  const share = Math.min(1, Math.max(0, (time - SWEEP_FROM) / (SWEEP_TO - SWEEP_FROM)));
  const eased = share * share * (3 - 2 * share);
  const sweeping = time >= SWEEP_FROM && time <= SWEEP_TO;
  demo.clicks = time >= CLICK_AT ? 1 : 0;
  demo.inside = sweeping || time >= CLICK_AT;
  if (time >= CLICK_AT) {
    demo.x = CLICK_X;
    demo.y = CLICK_Y;
  } else {
    demo.x = -0.7 + 1.4 * eased;
    demo.y = 0.15 - 0.35 * Math.sin(Math.PI * share);
  }
  return demo;
}
