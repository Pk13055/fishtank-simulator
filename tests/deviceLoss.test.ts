import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMessage } from '../src/ui/message';
import { createModeMemory, watchDeviceLoss, withoutUltra } from '../src/ui/modeMemory';
import { FakeDocument } from './fakeDom';

afterEach(() => vi.unstubAllGlobals());

function store(initial: Record<string, string> = {}) {
  const kept = new Map(Object.entries(initial));
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
}

describe('the remembered mode', () => {
  it('is kept and read back, and a browser that refuses costs only the memory', () => {
    const memory = createModeMemory(store());
    memory.remember('ultra');
    expect(memory.remembered()).toBe('ultra');
    const refusing = createModeMemory({
      getItem: () => { throw new Error('no'); },
      setItem: () => { throw new Error('no'); },
    });
    refusing.remember('ultra');
    expect(refusing.remembered()).toBeNull();
  });

  it('takes ?mode=ultra out of an address, so that a reload does not ask for it again', () => {
    expect(withoutUltra('http://host/?debug&mode=ultra&sun=0.5')).toBe('http://host/?debug=&sun=0.5');
    expect(withoutUltra('http://host/?mode=performance')).toBeNull();
    expect(withoutUltra('http://host/')).toBeNull();
  });
});

describe('a lost graphics device', () => {
  function setUp(mode: 'ultra' | 'quality' | 'performance', remembered: string) {
    const page = new FakeDocument();
    vi.stubGlobal('document', page);
    const message = createMessage();
    const memory = createModeMemory(store({ 'fishtank.mode': remembered }));
    const three = vi.fn();
    const renderer = { onDeviceLost: three as (info: object) => void };
    const stop = vi.fn();
    const replace = vi.fn();
    watchDeviceLoss(renderer, { message, memory, mode: () => mode, stop, href: () => 'http://host/?mode=ultra', replace });
    const said = () => page.body.textContent;
    return { message, memory, renderer, three, stop, replace, said };
  }

  it('says so for good, stops the stage and still lets three.js know', () => {
    const { message, renderer, three, stop, said } = setUp('quality', 'quality');
    renderer.onDeviceLost({ message: 'gone' });
    expect(three).toHaveBeenCalledWith({ message: 'gone' });
    expect(stop).toHaveBeenCalled();
    expect(said()).toContain('Reload');
    message.hide();
    message.show('Preparing the tank… 90%', true);
    message.hide();
    expect(said()).toContain('Reload');
    expect(said()).not.toContain('Preparing');
  });

  it.each([
    ['ultra', 'quality'],
    ['quality', 'ultra'], // lost while leaving Ultra
    ['ultra', 'ultra'],
  ] as const)('in %s with %s remembered, the next visit opens in quality, whatever is remembered after', (mode, was) => {
    const { memory, renderer, replace } = setUp(mode, was);
    renderer.onDeviceLost({});
    expect(memory.remembered()).toBe('quality');
    memory.remember('ultra');
    expect(memory.remembered()).toBe('quality');
    expect(replace).toHaveBeenCalledWith('http://host/');
  });

  it('leaves a remembered performance mode alone', () => {
    const { memory, renderer } = setUp('performance', 'performance');
    renderer.onDeviceLost({});
    expect(memory.remembered()).toBe('performance');
  });
});
