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
      { settings: { size: 130, clarity: 0.1, lamp: 1 } },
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
      },
      { open: true },
    );
    expect(byClass('fc-figures').textContent).toBe('Frame rate–Screen120 HzScale0.80Real pixels3024 × 1890');
    expect(radio('quality').checked).toBe(true);
    radio('performance').fire('change');
    expect(setMode).toHaveBeenLastCalledWith('performance');
    expect(byClass('fc-line').textContent).toMatch(/Smoothest/);
  });
});
