import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DAY_SECONDS, EVENING_SECONDS } from '../src/sim/dayCycle';
import { DEFAULT_SETTINGS } from '../src/sim/settings';
import { createControls, timeWords, type PictureMode, type TankControls } from '../src/ui/controls';
import { FakeDocument, type FakeElement } from './fakeDom';

let page: FakeDocument;

beforeEach(() => {
  vi.useFakeTimers();
  page = new FakeDocument();
  vi.stubGlobal('document', page);
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const byId = (id: string) => page.find((element) => element.id === id)!;
const byClass = (name: string) => page.find((element) => element.className.split(' ').includes(name))!;
const radio = (mode: PictureMode) => page.find((element) => element.type === 'radio' && element.value === mode)!;
const slide = (input: FakeElement, value: number) => {
  input.value = String(value);
  input.fire('input');
};
const flip = (input: FakeElement, checked: boolean) => {
  input.checked = checked;
  input.fire('change');
};
const escape = () => page.activeElement.fire('keydown', { key: 'Escape' });

/** The controls over a stand-in tank that records what they ask of it; `extra` gives the optional ones. */
function setUp(extra: Partial<TankControls> = {}, { open = false, settings = { ...DEFAULT_SETTINGS } } = {}) {
  const onChange = vi.fn();
  const setSunPin = vi.fn();
  const setVividness = vi.fn();
  const tank: TankControls = { sunSeconds: () => 1000, sunPin: null, setSunPin, vividness: 0.87, setVividness, ...extra };
  const controls = createControls(settings, onChange, tank, { open });
  return { controls, onChange, setSunPin, setVividness };
}

const expectOpen = (open: boolean) => {
  expect(byClass('fc-toggle').getAttribute('aria-expanded')).toBe(String(open));
  expect(byId('fc-panel').hasAttribute('inert')).toBe(!open);
};

describe('time of day in words', () => {
  it('names each part of the day, and wraps whole days', () => {
    const cycle = DAY_SECONDS + EVENING_SECONDS;
    expect([0, 150, DAY_SECONDS / 2, 450, DAY_SECONDS, DAY_SECONDS + EVENING_SECONDS / 2, cycle - 1].map(timeWords)).toEqual([
      'Sunrise', 'Morning', 'Noon', 'Afternoon', 'Sunset', 'Night', 'Sunrise',
    ]);
    expect(timeWords(cycle * 3 + 300)).toBe('Noon');
  });
});

describe('the bubble', () => {
  it('starts closed, with the panel out of reach', () => {
    setUp();
    expectOpen(false);
    expect(byId('fc-panel').getAttribute('role')).toBe('dialog');
    expect(byClass('fc-toggle').getAttribute('aria-label')).toBe('Tank controls');
  });

  it('opens on a click and takes the focus; Escape closes and gives it back', () => {
    setUp();
    byClass('fc-toggle').fire('click');
    expectOpen(true);
    expect(page.activeElement).toBe(byId('fc-time'));
    escape();
    expectOpen(false);
    expect(page.activeElement).toBe(byClass('fc-toggle'));
  });

  it('closes on its close button', () => {
    setUp();
    byClass('fc-toggle').fire('click');
    byClass('fc-toggle').fire('click');
    expectOpen(false);
    expect(page.activeElement).toBe(byClass('fc-toggle'));
  });

  it('closes on a press outside and not on one inside', () => {
    setUp();
    byClass('fc-toggle').fire('click');
    byId('fc-lamp').fire('pointerdown');
    expectOpen(true);
    page.body.fire('pointerdown');
    expectOpen(false);
  });

  it('uses up the click on the water that closes it, and no other', () => {
    setUp();
    const canvas = page.createElement('canvas');
    const link = page.createElement('a');
    page.body.append(canvas, link);
    const splash = vi.fn();
    const followed = vi.fn();
    canvas.addEventListener('pointerdown', splash);
    link.addEventListener('pointerdown', followed);

    byClass('fc-toggle').fire('click');
    canvas.fire('pointerdown');
    expectOpen(false);
    expect(splash).not.toHaveBeenCalled();
    canvas.fire('pointerdown');
    expect(splash).toHaveBeenCalledOnce();

    byClass('fc-toggle').fire('click');
    link.fire('pointerdown');
    expectOpen(false);
    expect(followed).toHaveBeenCalledOnce();
  });

  it('takes the focus back on Escape after a click on a blank part of the panel', () => {
    setUp();
    byClass('fc-toggle').fire('click');
    page.activeElement = page.body;
    escape();
    expect(page.activeElement).toBe(byClass('fc-toggle'));
  });

  it('stays open when reopened while it is still closing', () => {
    setUp();
    const glass = byClass('fc-glass');
    byClass('fc-toggle').fire('click');
    byClass('fc-toggle').fire('click');
    expect(glass.getAttribute('data-state')).toBe('closing');
    vi.advanceTimersByTime(100);
    byClass('fc-toggle').fire('click');
    vi.advanceTimersByTime(1000);
    expect(glass.getAttribute('data-state')).toBe('open');
    expectOpen(true);
  });

  it('starts open with its details when asked, without taking the focus', () => {
    setUp({}, { open: true });
    expectOpen(true);
    expect(byClass('fc-details').open).toBe(true);
    expect(page.activeElement).toBe(page.body);
  });

  it('comes to rest when the mouse does, and wakes when it moves', () => {
    setUp();
    const glass = byClass('fc-glass');
    vi.advanceTimersByTime(3000);
    page.body.fire('pointermove');
    vi.advanceTimersByTime(3000);
    expect(glass.hasAttribute('data-idle')).toBe(false);
    vi.advanceTimersByTime(1500);
    expect(glass.hasAttribute('data-idle')).toBe(true);
    page.body.fire('pointermove');
    expect(glass.hasAttribute('data-idle')).toBe(false);
  });

  it('leaves nothing behind when disposed of', () => {
    const { controls } = setUp();
    controls.dispose();
    expect(page.body.children).toHaveLength(0);
    page.body.fire('pointermove');
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the readouts', () => {
  /** Runs the panel's frame loop by hand, over a sun that stands where `sun.at` says. */
  function setUpFrames() {
    const sun = { at: 150 };
    let frame: (now: number) => void = () => {};
    vi.stubGlobal('requestAnimationFrame', (callback: (now: number) => void) => ((frame = callback), 1));
    setUp({ sunSeconds: () => sun.at }, { open: true });
    return { sun, tick: (now: number) => frame(now) };
  }

  it('leaves a hidden tab out of the frame rate', () => {
    const { tick } = setUpFrames();
    for (let now = 0; now <= 200; now += 20) tick(now);
    for (let now = 60_000; now <= 60_500; now += 20) tick(now);
    expect(byClass('fc-figures').textContent).toBe('Frame rate50 fps');
  });

  it('writes the running time of day only when what it shows changes', () => {
    const { sun, tick } = setUpFrames();
    const time = byId('fc-time');
    const written = vi.spyOn(time, 'setAttribute');
    sun.at = 154;
    for (let now = 0; now <= 2000; now += 100) tick(now);
    expect(time.value).toBe('150');
    expect(written).not.toHaveBeenCalled();
    sun.at = 300;
    for (let now = 2100; now <= 3000; now += 100) tick(now);
    expect(time.value).toBe('300');
    expect(written).toHaveBeenCalledExactlyOnceWith('aria-valuetext', 'Noon');
  });
});

describe('the options', () => {
  it('hands each change on at once', () => {
    const { onChange, setVividness } = setUp();
    slide(byId('fc-lamp'), 0.2);
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, lamp: 0.2 });
    slide(byId('fc-clarity'), 0.4);
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, lamp: 0.2, clarity: 0.4 });
    slide(byId('fc-colour'), 0.5);
    expect(setVividness).toHaveBeenLastCalledWith(0.5);
    expect(byId('fc-colour').getAttribute('aria-valuetext')).toBe('50%');
  });

  it('holds the sun where the slider is put, or where it is when the day is stopped', () => {
    const { setSunPin } = setUp();
    const run = byClass('fc-switch');
    expect(run.checked).toBe(true);
    slide(byId('fc-time'), 300);
    expect(setSunPin).toHaveBeenLastCalledWith(300);
    expect(run.checked).toBe(false);
    expect(byId('fc-time').getAttribute('aria-valuetext')).toBe('Noon');
    flip(run, true);
    expect(setSunPin).toHaveBeenLastCalledWith(null);
    flip(run, false);
    // The stand-in's sun is at 1000 s, a day and 220 s.
    expect(setSunPin).toHaveBeenLastCalledWith(1000 - DAY_SECONDS - EVENING_SECONDS);
  });

  it('brings back the defaults on reset, whatever the page opened with', () => {
    const setMode = vi.fn();
    const { onChange, setSunPin, setVividness } = setUp(
      { sunPin: 300, mode: () => 'performance', setMode },
      { settings: { clarity: 0.1, lamp: 1 } },
    );
    slide(byId('fc-colour'), 0.1);
    page.find((element) => element.className === 'fc-reset')!.fire('click');
    expect(onChange).toHaveBeenLastCalledWith(DEFAULT_SETTINGS);
    expect(setVividness).toHaveBeenLastCalledWith(0.87);
    expect(setSunPin).toHaveBeenLastCalledWith(null);
    expect(setMode).toHaveBeenLastCalledWith('quality');
    expect(byId('fc-lamp').value).toBe(String(DEFAULT_SETTINGS.lamp));
    expect(byId('fc-clarity').value).toBe(String(DEFAULT_SETTINGS.clarity));
    expect(radio('quality').checked).toBe(true);
    expect(byClass('fc-switch').checked).toBe(true);
  });

  it('offers Ultra first, then Quality and Performance', () => {
    setUp({ mode: () => 'ultra', setMode: vi.fn() }, { open: true });
    const radios = page.body.all().filter((element) => element.type === 'radio').map((element) => element.value);
    expect(radios).toEqual(['ultra', 'quality', 'performance']);
    expect(radio('ultra').checked).toBe(true);
    expect(byClass('fc-line').textContent).toBe('Everything at its best, however long a frame takes.');
    expect(byClass('fc-segments').getAttribute('data-chosen')).toBe('ultra');
  });

  it('shows the mode that is in force when the one chosen could not be had', async () => {
    const setMode = vi.fn(async () => 'quality' as const);
    setUp({ mode: () => 'quality', setMode }, { open: true });
    flip(radio('ultra'), true);
    expect(byClass('fc-segments').getAttribute('data-chosen')).toBe('ultra');
    await vi.runAllTimersAsync();
    expect(radio('quality').checked).toBe(true);
    expect(byClass('fc-segments').getAttribute('data-chosen')).toBe('quality');
  });

  it('shows the mode in force when the picture changes on its own', () => {
    let mode: PictureMode = 'ultra';
    setUp({ mode: () => mode, setMode: vi.fn() }, { open: true });
    mode = 'quality';
    byClass('fc-toggle').fire('click');
    byClass('fc-toggle').fire('click');
    expect(byClass('fc-segments').getAttribute('data-chosen')).toBe('quality');
  });

  it('says under the switch how far what Ultra needs has come, and the mode again after', () => {
    let share: number | null = 0.4;
    setUp({ mode: () => 'ultra', setMode: vi.fn(), loading: () => share }, { open: true });
    expect(byClass('fc-line').textContent).toBe('Loading Ultra textures… 40%');
    share = null;
    byClass('fc-toggle').fire('click');
    byClass('fc-toggle').fire('click');
    expect(byClass('fc-line').textContent).toMatch(/^Everything at its best/);
  });

  it('shows the Picture switch and its figures only when they are given', () => {
    const bare = setUp({}, { open: true });
    expect(radio('quality')).toBeUndefined();
    expect(byClass('fc-figures').textContent).toBe('Frame rate–');
    bare.controls.dispose();

    const setMode = vi.fn();
    setUp(
      {
        mode: () => 'quality',
        setMode,
        refresh: () => 120,
        scale: () => 0.8,
        canvas: { width: 3024, height: 1890 } as HTMLCanvasElement,
        graphics: 'WebGL 2',
      },
      { open: true },
    );
    expect(byClass('fc-figures').textContent).toBe(
      'Frame rate–Screen120 HzScale0.80Real pixels3024 × 1890GraphicsWebGL 2',
    );
    expect(radio('quality').checked).toBe(true);
    radio('performance').fire('change');
    expect(setMode).toHaveBeenLastCalledWith('performance');
    expect(byClass('fc-line').textContent).toMatch(/^Motion first/);
  });
});
