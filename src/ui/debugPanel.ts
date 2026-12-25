// The `?debug` panel: the settings and the light, changed live. It lies over the page beside the canvas, whose
// pointer events it never sees, so the mouse on it does not stir the water.
import { DAY_SECONDS, EVENING_SECONDS } from '../sim/dayCycle';
import type { ScaleMode } from '../renderer/dynamicScale';
import type { Settings, TankSize } from '../sim/settings';

const SIZES: readonly TankSize[] = [60, 95, 130];
/** How often the frame rate and the running time of day are written anew. */
const READOUT_MS = 500;

/** What the panel shows and changes besides the settings. */
export type PanelControls = {
  /** The tank size last asked for, which goes back to that of the tank shown when a change of size fails. */
  size(): TankSize;
  /** The share of the frame that the scene is rendered at. */
  scale(): number;
  mode(): ScaleMode;
  setMode(mode: ScaleMode): void;
  /** The screen's refresh rate as measured, Hz. */
  refresh(): number;
  /** For its size in real pixels. */
  canvas: HTMLCanvasElement;
  /** Where the day is as drawn, in seconds after sunrise; any number of whole days may be added. */
  sunSeconds(): number;
  /** As `?sun=`: the seconds after sunrise the sun is held at, or null while the day runs. */
  sunPin: number | null;
  setSunPin(seconds: number | null): void;
  vividness: number;
  setVividness(value: number): void;
};

/** A labelled row with `control` in it and, after it, a place for its value. */
function row(label: string, control: HTMLElement): { element: HTMLElement; value: HTMLElement } {
  const element = document.createElement('label');
  element.style.cssText = 'display: grid; grid-template-columns: 7em 9em 5.5em; align-items: center; gap: 6px;';
  const name = document.createElement('span');
  name.textContent = label;
  const value = document.createElement('span');
  element.append(name, control, value);
  return { element, value };
}

function slider(max: number, step: number, value: number): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'range';
  input.min = '0';
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  input.style.cssText = 'width: 100%; margin: 0;';
  return input;
}

/** The time of day as the readout names it: the share of the day that `?sun=` takes, or the evening. */
function timeOfDay(seconds: number): string {
  return seconds < DAY_SECONDS ? `day ${(seconds / DAY_SECONDS).toFixed(2)}` : 'evening';
}

export function createDebugPanel(
  initial: Settings,
  onChange: (s: Settings) => void,
  controls: PanelControls,
): { dispose(): void } {
  let { clarity, lamp } = initial;
  const emit = (size: TankSize) => onChange({ size, clarity, lamp });

  const panel = document.createElement('div');
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', 'Settings');
  panel.style.cssText =
    'position: fixed; top: 8px; right: 8px; display: grid; gap: 4px; padding: 8px 10px; border-radius: 6px;' +
    'background: rgba(5, 7, 8, 0.7); color: #d7e6ea; font: 12px/1.5 system-ui, sans-serif; color-scheme: dark;';

  const sizes = document.createElement('div');
  sizes.style.cssText = 'display: flex; gap: 4px;';
  const buttons = SIZES.map((size) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${size} cm`;
    button.style.cssText = 'flex: 1; font: inherit; cursor: pointer;';
    button.addEventListener('click', () => {
      emit(size);
      showSize();
    });
    sizes.append(button);
    return { size, button };
  });
  const showSize = () => {
    for (const { size, button } of buttons) {
      const pressed = size === controls.size();
      button.setAttribute('aria-pressed', String(pressed));
      button.style.fontWeight = pressed ? '700' : '400';
    }
  };
  panel.append(sizes);

  /** A slider from 0 to `max` that shows its value and hands it to `set`. */
  const dial = (label: string, max: number, value: number, set: (value: number) => void) => {
    const input = slider(max, 0.01, value);
    const { element, value: shown } = row(label, input);
    shown.textContent = value.toFixed(2);
    input.addEventListener('input', () => {
      shown.textContent = input.valueAsNumber.toFixed(2);
      set(input.valueAsNumber);
    });
    panel.append(element);
  };
  dial('Clarity', 1, clarity, (value) => {
    clarity = value;
    emit(controls.size());
  });
  dial('Lamp', 1, lamp, (value) => {
    lamp = value;
    emit(controls.size());
  });
  dial('Vividness', 1, controls.vividness, (value) => controls.setVividness(value));

  const cycle = DAY_SECONDS + EVENING_SECONDS;
  let pin = controls.sunPin;
  const time = slider(cycle - 1, 1, 0);
  const timeRow = row('Time', time);
  const run = document.createElement('input');
  run.type = 'checkbox';
  run.checked = pin === null;
  const runRow = row('Run the day', run);
  run.style.justifySelf = 'start';
  const showTime = () => {
    const seconds = (pin ?? controls.sunSeconds()) % cycle;
    time.value = String(Math.round(seconds));
    timeRow.value.textContent = timeOfDay(seconds);
  };
  const setPin = (seconds: number | null) => {
    pin = seconds;
    run.checked = pin === null;
    controls.setSunPin(pin);
    showTime();
  };
  time.addEventListener('input', () => setPin(time.valueAsNumber));
  // Unticked, the day stops where it is.
  run.addEventListener('change', () => setPin(run.checked ? null : controls.sunSeconds() % cycle));
  panel.append(timeRow.element, runRow.element);

  const mode = document.createElement('select');
  for (const [value, text] of [['quality', 'Quality'], ['performance', 'Performance']] as const) {
    mode.add(new Option(text, value));
  }
  mode.value = controls.mode();
  mode.addEventListener('change', () => controls.setMode(mode.value as ScaleMode));
  panel.append(row('Mode', mode).element);

  const rate = document.createElement('div');
  rate.textContent = '– fps';
  const pixels = document.createElement('div');
  panel.append(rate, pixels);

  let frames = 0;
  let since: number | undefined;
  let frame = requestAnimationFrame(function count(now) {
    since ??= now;
    if (now - since >= READOUT_MS) {
      const scale = controls.scale();
      const { width, height } = controls.canvas;
      rate.textContent = `${Math.round((frames * 1000) / (now - since))} fps · screen ${controls.refresh()} Hz · scale ${scale.toFixed(2)}`;
      pixels.textContent = `${width}×${height} px, scene ${Math.floor(width * scale)}×${Math.floor(height * scale)}`;
      frames = 0;
      since = now;
      showSize();
      showTime();
    }
    frames++;
    frame = requestAnimationFrame(count);
  });

  showSize();
  showTime();
  document.body.append(panel);

  return {
    dispose() {
      cancelAnimationFrame(frame);
      panel.remove();
    },
  };
}
