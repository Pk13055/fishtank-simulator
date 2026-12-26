// The mouse or a finger over the picture, and the scripted one of `?stir=demo`.

export type Pointer = {
  /** Place on the canvas: x from -1 at its left to 1 at its right, y from -1 at its bottom to 1 at its top. */
  x: number;
  y: number;
  inside: boolean;
  /** Counts clicks and taps, and where the last one was: a finger that has tapped is no longer there. */
  clicks: number;
  clickX: number;
  clickY: number;
};

/** A finger that lifts within this many CSS pixels and milliseconds of landing has tapped. */
const TAP_PIXELS = 10;
const TAP_MS = 500;

/**
 * Follows the mouse, or one finger or pen, over `canvas` until `dispose` is called. The mouse clicks as it is
 * pressed. A finger is there while it touches, and clicks when it is lifted without having been dragged.
 */
export function trackPointer(canvas: HTMLCanvasElement): Pointer & { dispose(): void } {
  const listening = new AbortController();
  const options = { signal: listening.signal };
  const pointer = {
    x: 0,
    y: 0,
    inside: false,
    clicks: 0,
    clickX: 0,
    clickY: 0,
    dispose: () => listening.abort(),
  };
  /** The finger down on the water, or null; where and when it landed, and whether it may still be a tap. */
  let finger: number | null = null;
  let landedX = 0, landedY = 0, landedAt = 0, tapping = false;
  const isMouse = (event: PointerEvent) => event.pointerType === 'mouse';

  const place = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = 1 - ((event.clientY - rect.top) / rect.height) * 2;
    pointer.inside = Math.abs(pointer.x) <= 1 && Math.abs(pointer.y) <= 1;
  };
  const click = () => {
    pointer.clickX = pointer.x;
    pointer.clickY = pointer.y;
    pointer.clicks++;
  };
  const lift = () => {
    finger = null;
    pointer.inside = false;
  };

  canvas.addEventListener(
    'pointermove',
    (event) => {
      if (!isMouse(event)) {
        if (event.pointerId !== finger) return;
        if (Math.hypot(event.clientX - landedX, event.clientY - landedY) > TAP_PIXELS) tapping = false;
      }
      place(event);
    },
    options,
  );
  canvas.addEventListener(
    'pointerdown',
    (event) => {
      if (isMouse(event)) {
        if (event.button !== 0) return;
        place(event);
        click();
        return;
      }
      if (finger !== null) return;
      finger = event.pointerId;
      landedX = event.clientX;
      landedY = event.clientY;
      landedAt = event.timeStamp;
      tapping = true;
      place(event);
    },
    options,
  );
  canvas.addEventListener(
    'pointerup',
    (event) => {
      if (isMouse(event) || event.pointerId !== finger) return;
      if (tapping && event.timeStamp - landedAt <= TAP_MS) {
        place(event);
        if (pointer.inside) click();
      }
      lift();
    },
    options,
  );
  canvas.addEventListener('pointercancel', (event) => event.pointerId === finger && lift(), options);
  canvas.addEventListener('pointerleave', (event) => isMouse(event) && (pointer.inside = false), options);
  // Switching to another window leaves no pointer event behind.
  window.addEventListener('blur', lift, options);
  return pointer;
}

/** When the demo's sweep starts and ends, and when it clicks, in simulation seconds. */
const SWEEP_FROM = 3;
const SWEEP_TO = 4.5;
const CLICK_AT = 5;
/** Where it clicks. */
const CLICK_X = -0.15;
const CLICK_Y = 0.1;

const demo: Pointer = { x: 0, y: 0, inside: false, clicks: 0, clickX: CLICK_X, clickY: CLICK_Y };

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
