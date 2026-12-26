// The controls: a glass bubble in the top right corner that grows into a panel. They lie over the page beside
// the canvas, whose pointer events they never see, so the mouse on them does not stir the water.
import './controls.css';
import { DAY_SECONDS, EVENING_SECONDS } from '../sim/dayCycle';
import { DEFAULT_SETTINGS, type Settings } from '../sim/settings';
import { createLensFilter } from './glassLens';

export type PictureMode = 'ultra' | 'quality' | 'performance';

/** What the panel shows and changes besides the settings. The rows for the optional ones show only when given. */
export type TankControls = {
  /** Where the day is as drawn, in seconds after sunrise; any number of whole days may be added. */
  sunSeconds(): number;
  /** As `?sun=`: the seconds after sunrise the sun is held at, or null while the day runs. */
  sunPin: number | null;
  /** Puts the day at `seconds` after sunrise, to run on from there or to stay. */
  setDay(seconds: number, running: boolean): void;
  /** The lamp's strength now, 0 to 1: it goes by the time of day, unless set by hand. */
  lampLevel(): number;
  /** With true, the lamp stays as set until the day's curve comes to meet it; with false, it goes by the day. */
  setLampByHand(taken: boolean): void;
  vividness: number;
  setVividness(value: number): void;
  /** What comes first, resolution or the screen's rate; with `setMode`, the Picture switch. */
  mode?(): PictureMode;
  /** May answer, once the picture has changed, with the mode in force where that is not the one asked for. */
  setMode?(mode: PictureMode): void | Promise<PictureMode | void>;
  /** The share, 0 to 1, of what the chosen picture needs that has arrived, or null when nothing is on its way. */
  loading?(): number | null;
  /** The screen's refresh rate as measured, Hz. */
  refresh?(): number;
  /** The share of the frame that the scene is rendered at. */
  scale?(): number;
  /** For its size in real pixels. */
  canvas?: HTMLCanvasElement;
  /** What the picture is drawn with. */
  graphics?: 'WebGPU' | 'WebGL 2';
};

const DEFAULT_MODE: PictureMode = 'quality';
/** The parts of the Picture switch, in their order. */
const MODES: Record<PictureMode, { name: string; line: string }> = {
  ultra: { name: 'Ultra', line: 'Everything at its best, however long a frame takes.' },
  quality: { name: 'Quality', line: 'Sharpness first. Softens only to keep 60 frames a second.' },
  performance: { name: 'Performance', line: 'Motion first. Softens as needed to keep up with your screen.' },
};
const CYCLE_SECONDS = DAY_SECONDS + EVENING_SECONDS;
/** One press of an arrow key on the time slider, s. */
const TIME_STEP = 15;
/** A longer gap than this between frames is a hidden tab, not a frame rate, ms. */
const HIDDEN_MS = 1000;
/** How often the frame rate and the running time of day are written anew, while the panel is open. */
const READOUT_MS = 500;
/** How long the mouse rests before the closed bubble fades. */
const IDLE_MS = 4000;
/** How long the panel takes to shrink back into the bubble; `controls.css` has the same. */
const CLOSE_MS = 320;

/** The time of day in plain words, for seconds after sunrise. */
export function timeWords(seconds: number): string {
  const s = ((seconds % CYCLE_SECONDS) + CYCLE_SECONDS) % CYCLE_SECONDS;
  if (s < 45 || s >= CYCLE_SECONDS - 40) return 'Sunrise';
  if (s < 255) return 'Morning';
  if (s < 345) return 'Noon';
  if (s < 540) return 'Afternoon';
  if (s < 640) return 'Sunset';
  return 'Night';
}

const percent = (value: number) => `${Math.round(value * 100)}%`;

const SVG = 'http://www.w3.org/2000/svg';
/** A 24-unit line drawing made of `paths`, hidden from screen readers. */
function icon(className: string, ...paths: string[]): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

/** The marks under the time slider: where each lies in the day, and its drawing. */
const MARKS: readonly { seconds: number; paths: string[] }[] = [
  { seconds: 0, paths: ['M3 19h18', 'M7 19a5 5 0 0 1 10 0', 'M12 10V4', 'M9 7l3-3 3 3'] },
  {
    seconds: DAY_SECONDS / 2,
    paths: ['M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8', 'M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2'],
  },
  { seconds: DAY_SECONDS, paths: ['M3 19h18', 'M7 19a5 5 0 0 1 10 0', 'M12 4v6', 'M9 7l3 3 3-3'] },
  { seconds: DAY_SECONDS + EVENING_SECONDS / 2, paths: ['M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z'] },
];

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

/** A named slider from 0 to `max`, with its value in words beside the name. */
function slider(id: string, label: string, max: number, step: number, words: (value: number) => string) {
  const element = make('div', 'fc-row');
  const name = make('label', 'fc-name', label);
  name.htmlFor = id;
  const shown = make('span', 'fc-value');
  shown.setAttribute('aria-hidden', 'true');
  const input = make('input', 'fc-slider');
  input.id = id;
  input.type = 'range';
  input.min = '0';
  input.max = String(max);
  input.step = String(step);
  element.append(name, shown, input);
  /**
   * Writes `value` beside the name, to screen readers and into the track's filled part. Only what has changed is
   * written, so that a screen reader on the running time of day does not speak twice a second.
   */
  const written = (value: number) => {
    const text = words(value);
    if (shown.textContent !== text) {
      shown.textContent = text;
      input.setAttribute('aria-valuetext', text);
    }
    input.style.setProperty('--fill', String(value / max));
  };
  return {
    element,
    input,
    show(value: number) {
      if (input.value !== String(value)) input.value = String(value);
      written(value);
    },
    onInput(set: (value: number) => void) {
      input.addEventListener('input', () => {
        const value = Number(input.value);
        written(value);
        set(value);
      });
    },
  };
}

/** Adds the bubble to the page. With `open`, the panel and its details are open from the start. */
export function createControls(
  initial: Settings,
  onChange: (settings: Settings) => void,
  controls: TankControls,
  { open: startOpen = false }: { open?: boolean } = {},
): { dispose(): void } {
  const settings = { ...initial };
  const defaultVividness = controls.vividness;
  let vividness = controls.vividness;
  let running = controls.sunPin === null;
  const listening = new AbortController();
  const options = { signal: listening.signal };

  const root = make('div', 'fc');
  const glass = make('div', 'fc-glass');
  glass.setAttribute('data-state', 'closed');

  const toggle = make('button', 'fc-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'fc-panel');
  toggle.setAttribute('aria-label', 'Tank controls');
  toggle.append(
    icon('fc-glyph fc-glyph-sliders', 'M4 8h9M18 8h2', 'M4 16h2M11 16h9', 'M15.5 5.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5', 'M8.5 13.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5'),
    icon('fc-glyph fc-glyph-close', 'M7 7l10 10M17 7L7 17'),
  );

  const panel = make('div', 'fc-panel');
  panel.id = 'fc-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Tank controls');
  panel.setAttribute('inert', '');

  const time = slider('fc-time', 'Time of day', CYCLE_SECONDS - TIME_STEP, TIME_STEP, timeWords);
  time.input.className = 'fc-slider fc-sky';
  const marks = make('div', 'fc-marks');
  marks.setAttribute('aria-hidden', 'true');
  for (const { seconds, paths } of MARKS) {
    const mark = icon('fc-mark', ...paths);
    mark.style.setProperty('--at', String(seconds / (CYCLE_SECONDS - TIME_STEP)));
    marks.append(mark);
  }
  time.element.append(marks);

  const runRow = make('label', 'fc-switch-row');
  const run = make('input', 'fc-switch');
  run.type = 'checkbox';
  run.setAttribute('role', 'switch');
  runRow.append(make('span', 'fc-name', 'Let the day pass'), run);

  const lamp = slider('fc-lamp', 'Lamp', 1, 0.01, percent);
  const clarity = slider('fc-clarity', 'Water clarity', 1, 0.01, percent);
  const colour = slider('fc-colour', 'Colour', 1, 0.01, percent);

  // To the slider's step; the cycle's last half step is its start again.
  const showTime = () => time.show((Math.round(controls.sunSeconds() / TIME_STEP) * TIME_STEP) % CYCLE_SECONDS);
  // To the lamp's step, as it fades.
  const showLamp = () => lamp.show(Math.round(controls.lampLevel() * 100) / 100);
  const setDay = (seconds: number) => {
    controls.setDay(seconds, running);
    time.show(seconds);
    showLamp();
  };
  // The slider moves the day, whether it is running or not, and the lamp goes with it.
  time.onInput((seconds) => {
    controls.setLampByHand(false);
    setDay(seconds);
  });
  // Switched either way, the day carries on from, or stops at, where it is.
  run.addEventListener('change', () => {
    running = run.checked;
    controls.setDay(controls.sunSeconds() % CYCLE_SECONDS, running);
    showTime();
    showLamp();
  });
  lamp.onInput((value) => {
    settings.lamp = value;
    controls.setLampByHand(true);
    onChange({ ...settings });
  });
  clarity.onInput((value) => {
    settings.clarity = value;
    onChange({ ...settings });
  });
  colour.onInput((value) => {
    vividness = value;
    controls.setVividness(value);
  });

  const picture = controls.mode && controls.setMode ? createPictureSwitch(controls.mode(), controls.setMode) : null;

  const reset = make('button', 'fc-reset', 'Reset to defaults');
  reset.type = 'button';
  reset.addEventListener('click', () => {
    settings.lamp = DEFAULT_SETTINGS.lamp;
    settings.clarity = DEFAULT_SETTINGS.clarity;
    onChange({ ...settings });
    vividness = defaultVividness;
    controls.setVividness(vividness);
    running = true;
    controls.setLampByHand(false);
    controls.setDay(controls.sunSeconds() % CYCLE_SECONDS, running);
    picture?.set(DEFAULT_MODE);
    showValues();
  });

  function showValues(): void {
    run.checked = running;
    showTime();
    showLamp();
    clarity.show(settings.clarity);
    colour.show(vividness);
  }

  const details = make('details', 'fc-details');
  const figures = make('dl', 'fc-figures');
  /** A line under Details, giving back the place for its value. */
  const figure = (label: string) => {
    const value = make('dd', '', '–');
    figures.append(make('dt', '', label), value);
    return value;
  };
  const rate = figure('Frame rate');
  const screenRate = controls.refresh ? figure('Screen') : null;
  const sceneScale = controls.scale ? figure('Scale') : null;
  const pixels = controls.canvas ? figure('Real pixels') : null;
  if (controls.graphics) figure('Graphics').textContent = controls.graphics;
  details.append(make('summary', '', 'Details'), figures);
  details.open = startOpen;

  const body = make('div', 'fc-body');
  const divider = () => make('hr');
  body.append(time.element, runRow, divider(), lamp.element, clarity.element, colour.element, divider());
  if (picture) body.append(picture.element);
  body.append(reset, details);
  panel.append(make('h2', 'fc-title', 'Tank'), body);
  glass.append(toggle, panel);
  root.append(glass);
  const lens = createLensFilter();
  if (lens) {
    root.append(lens);
    glass.setAttribute('data-lens', '');
  }

  /** Writes the figures that hold for the moment; neither reads nor forces layout. */
  function showFigures(): void {
    // The stage may have left a picture it could not hold.
    if (picture && controls.mode) picture.show(controls.mode(), controls.loading?.() ?? null);
    if (screenRate) screenRate.textContent = `${controls.refresh!()} Hz`;
    if (sceneScale) sceneScale.textContent = controls.scale!().toFixed(2);
    if (pixels) pixels.textContent = `${controls.canvas!.width} × ${controls.canvas!.height}`;
  }

  // Frames are counted only while the panel is open.
  let frame = 0;
  let frames = 0;
  let since: number | undefined;
  let last = 0;
  function count(now: number): void {
    if (since === undefined || now - last > HIDDEN_MS) {
      since = now;
      frames = 0;
    }
    last = now;
    if (now - since >= READOUT_MS) {
      rate.textContent = `${Math.round((frames * 1000) / (now - since))} fps`;
      showFigures();
      showTime();
      showLamp();
      frames = 0;
      since = now;
    }
    frames++;
    frame = requestAnimationFrame(count);
  }

  let isOpen = false;
  let closing: ReturnType<typeof setTimeout> | undefined;
  /** The panel's own height, which the glass grows to; set from the observer so that it follows the window. */
  const fit = () => glass.style.setProperty('--open-height', `${panel.offsetHeight}px`);
  const sized = new ResizeObserver(fit);
  sized.observe(panel);

  function open(): void {
    isOpen = true;
    clearTimeout(closing);
    showValues();
    showFigures();
    since = undefined;
    frames = 0;
    frame = requestAnimationFrame(count);
    fit();
    panel.removeAttribute('inert');
    glass.setAttribute('data-state', 'open');
    toggle.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-label', 'Close tank controls');
    wake();
  }

  /** With `refocus`, the focus goes back to the bubble if it was in the panel, or on nothing. */
  function close(refocus: boolean): void {
    isOpen = false;
    cancelAnimationFrame(frame);
    const focused = document.activeElement;
    // A click on a blank part of the panel leaves the focus on the page's body.
    if (refocus && (root.contains(focused) || focused === document.body)) toggle.focus({ preventScroll: true });
    panel.setAttribute('inert', '');
    glass.setAttribute('data-state', 'closing');
    // The lens fits the bubble alone, so it comes back once the glass is one again.
    closing = setTimeout(() => glass.setAttribute('data-state', 'closed'), CLOSE_MS);
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Tank controls');
    wake();
  }

  toggle.addEventListener('click', () => {
    if (isOpen) return close(true);
    open();
    time.input.focus({ preventScroll: true });
  });
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || !isOpen) return;
      event.preventDefault();
      close(true);
    },
    options,
  );
  // On the way down to its target, before the canvas hears it: a click on the water that closes the panel is
  // used up by that, and neither splashes nor startles the fish.
  document.addEventListener(
    'pointerdown',
    (event) => {
      // A finger does not hover: its touch is all there is to wake the bubble.
      wake();
      const target = event.target as Element;
      if (!isOpen || glass.contains(target)) return;
      if (target.tagName === 'CANVAS') event.stopPropagation();
      close(false);
    },
    { ...options, capture: true },
  );

  // The bubble fades while the mouse rests. One timer at a time, whatever the number of mouse moves.
  let movedAt = 0;
  let idle: ReturnType<typeof setTimeout> | undefined;
  function rest(): void {
    const left = movedAt + IDLE_MS - Date.now();
    if (left > 0) {
      idle = setTimeout(rest, left);
      return;
    }
    idle = undefined;
    glass.setAttribute('data-idle', '');
  }
  function wake(): void {
    movedAt = Date.now();
    if (idle !== undefined) return;
    glass.removeAttribute('data-idle');
    idle = setTimeout(rest, IDLE_MS);
  }
  document.addEventListener('pointermove', wake, options);

  showValues();
  // First in the page, so that the first Tab reaches it, before the credit's links.
  document.body.prepend(root);
  if (startOpen) open();
  else wake();

  return {
    dispose() {
      listening.abort();
      cancelAnimationFrame(frame);
      clearTimeout(idle);
      clearTimeout(closing);
      sized.disconnect();
      root.remove();
    },
  };
}

/** The Picture switch, with a line on what the chosen part does. */
function createPictureSwitch(initial: PictureMode, setMode: NonNullable<TankControls['setMode']>) {
  const element = make('fieldset', 'fc-picture');
  const parts = make('div', 'fc-segments');
  const line = make('p', 'fc-line');
  line.id = 'fc-picture-line';
  const radios = (Object.keys(MODES) as PictureMode[]).map((mode) => {
    const part = make('label');
    const radio = make('input');
    radio.type = 'radio';
    radio.name = 'fc-picture';
    radio.value = mode;
    radio.setAttribute('aria-describedby', line.id);
    radio.addEventListener('change', () => set(mode));
    part.append(radio, make('span', '', MODES[mode].name));
    parts.append(part);
    return { mode, radio };
  });
  const show = (chosen: PictureMode, loading: number | null = null) => {
    for (const { mode, radio } of radios) radio.checked = mode === chosen;
    parts.setAttribute('data-chosen', chosen);
    const text = loading === null ? MODES[chosen].line : `Loading Ultra textures… ${percent(loading)}`;
    // Written only when it has changed, so that a screen reader does not speak twice a second.
    if (line.textContent !== text) line.textContent = text;
  };
  /** Counts the choices, so that an answer to an earlier one does not undo a later one. */
  let chosen = 0;
  function set(mode: PictureMode): void {
    const choice = ++chosen;
    const answer = setMode(mode);
    show(mode);
    void answer?.then((inForce) => {
      if (inForce && choice === chosen) show(inForce);
    });
  }
  element.append(make('legend', 'fc-name', 'Picture'), parts, line);
  show(initial);
  return { element, set, show };
}
