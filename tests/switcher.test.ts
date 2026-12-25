import { describe, expect, it, test } from 'vitest';
import { createSwitcher } from '../src/scene/switcher';
import type { TankSize } from '../src/sim/settings';

test('rapid size changes end on the last one and dispose the rest', async () => {
  const live = new Set<number>();
  const build = async (size: TankSize) => { live.add(size); return { size, dispose: () => { live.delete(size); } }; };
  const s = createSwitcher(build, async () => {});
  await Promise.all([s.request(60), s.request(95), s.request(130)]);
  expect(s.current()).toMatchObject({ size: 130 }); expect([...live]).toEqual([130]);
});

/** A switcher whose builds finish only when the test says so, and everything it did in order. */
function manual() {
  const log: string[] = [];
  const builds: { size: TankSize; succeed(): void; fail(): void }[] = [];
  const build = (size: TankSize) =>
    new Promise<{ size: TankSize; dispose(): void }>((resolve, reject) => {
      log.push(`build ${size}`);
      builds.push({
        size,
        succeed: () => resolve({ size, dispose: () => log.push(`dispose ${size}`) }),
        fail: () => reject(new Error(`no ${size}`)),
      });
    });
  const switcher = createSwitcher(build, async (to) => {
    log.push(`fade ${to}`);
  });
  /** Lets the switcher run on until it waits for a build again, or is done. */
  const settle = () => new Promise((done) => setTimeout(done));
  /** Finishes the newest build. */
  const finish = async (how: 'succeed' | 'fail') => {
    await settle();
    builds.at(-1)![how]();
    await settle();
  };
  /** A switcher already showing `size`, with an empty log. */
  const show = async (size: TankSize) => {
    const shown = switcher.request(size);
    await finish('succeed');
    await shown;
    log.length = 0;
  };
  return { switcher, log, finish, settle, show };
}

test('a build that loses the race is disposed and never shown', async () => {
  const { switcher, log, finish, settle, show } = manual();
  await show(130);
  const first = switcher.request(60);
  await settle();
  const second = switcher.request(95);
  await finish('succeed'); // 60, no longer wanted
  expect(switcher.current()).toMatchObject({ size: 130 });
  await finish('succeed');
  await Promise.all([first, second]);
  expect(switcher.current()).toMatchObject({ size: 95 });
  expect(log).toEqual(['fade 0', 'build 60', 'dispose 60', 'build 95', 'dispose 130', 'fade 1']);
});

test('asking for the current size again does nothing', async () => {
  const { switcher, log, show } = manual();
  await show(95);
  await switcher.request(95);
  expect(log).toEqual([]);
});

test('going back to the current size during a build keeps the tank that is shown', async () => {
  const { switcher, log, finish, settle, show } = manual();
  await show(130);
  const away = switcher.request(60);
  await settle();
  const back = switcher.request(130);
  await finish('succeed');
  await Promise.all([away, back]);
  expect(switcher.current()).toMatchObject({ size: 130 });
  expect(log).toEqual(['fade 0', 'build 60', 'dispose 60', 'fade 1']);
});

test('a failing build keeps the working tank, fades back in and rejects; asking again retries', async () => {
  const { switcher, log, finish, show } = manual();
  await show(130);
  const failed = expect(switcher.request(60)).rejects.toThrow('no 60');
  await finish('fail');
  await failed;
  expect(switcher.current()).toMatchObject({ size: 130 });
  expect(log).toEqual(['fade 0', 'build 60', 'fade 1']);

  const retried = switcher.request(60);
  await finish('succeed');
  await retried;
  expect(switcher.current()).toMatchObject({ size: 60 });
});

test('a failing build that is no longer wanted does not stop the newer one', async () => {
  const { switcher, finish, settle, show } = manual();
  await show(130);
  const first = switcher.request(60);
  await settle();
  const second = switcher.request(95);
  await finish('fail');
  await finish('succeed');
  await Promise.all([first, second]);
  expect(switcher.current()).toMatchObject({ size: 95 });
});

test('a failing first build leaves no tank and rejects', async () => {
  const { switcher, finish } = manual();
  const failed = expect(switcher.request(130)).rejects.toThrow('no 130');
  await finish('fail');
  await failed;
  expect(switcher.current()).toBeNull();
});

test('a size asked for during the fade in is built as well', async () => {
  const built: TankSize[] = [];
  let again: Promise<void> | undefined;
  const switcher = createSwitcher(
    async (size: TankSize) => {
      built.push(size);
      return { dispose() {} };
    },
    async (to) => {
      if (to === 1) again ??= switcher.request(60);
    },
  );
  await switcher.request(130);
  await again;
  expect(built).toEqual([130, 60]);
});

test('the wanted size is the last asked for, and that shown again as soon as a build has failed', async () => {
  const wanted: (TankSize | undefined)[] = [];
  let failing = false;
  const switcher = createSwitcher<TankSize, { dispose(): void }>(
    async () => {
      if (failing) throw new Error('no tank');
      return { dispose() {} };
    },
    async (to) => {
      if (to === 1) wanted.push(switcher.wanted());
    },
  );
  await switcher.request(130);
  failing = true;
  const failed = switcher.request(60);
  expect(switcher.wanted()).toBe(60);
  await expect(failed).rejects.toThrow('no tank');
  // Already at the fade in, so that asking for the failed size then asks anew.
  expect(wanted).toEqual([130, 130]);
});

describe('the picture is told which tank is shown, before it fades in', () => {
  /** A switcher of tanks named by their keys, with builds that wait, and a log of `use` and the fades. */
  function watched() {
    const log: string[] = [];
    const builds: { key: string; succeed(): void; fail(): void }[] = [];
    const switcher = createSwitcher(
      (key: string) =>
        new Promise<{ key: string; dispose(): void }>((resolve, reject) => {
          builds.push({ key, succeed: () => resolve({ key, dispose() {} }), fail: () => reject(new Error(key)) });
        }),
      async (to) => {
        log.push(`fade ${to}`);
      },
      (tank) => log.push(`use ${tank.key}`),
    );
    const settle = () => new Promise((done) => setTimeout(done));
    const finish = async (how: 'succeed' | 'fail') => {
      await settle();
      builds.at(-1)![how]();
      await settle();
    };
    const show = async (key: string) => {
      const shown = switcher.request(key);
      await finish('succeed');
      await shown;
      log.length = 0;
    };
    return { switcher, log, finish, show };
  }

  it('the new one after a build', async () => {
    const { switcher, log, finish, show } = watched();
    await show('quality');
    void switcher.request('ultra');
    await finish('succeed');
    expect(log).toEqual(['fade 0', 'use ultra', 'fade 1']);
  });

  it('the one that stayed when the choice was taken back during the build', async () => {
    const { switcher, log, finish, show } = watched();
    await show('quality');
    void switcher.request('ultra');
    await new Promise((done) => setTimeout(done));
    void switcher.request('quality');
    await finish('succeed');
    expect(log).toEqual(['fade 0', 'use quality', 'fade 1']);
  });

  it('the one that stayed when the build failed', async () => {
    const { switcher, log, finish, show } = watched();
    await show('quality');
    const request = switcher.request('ultra');
    request.catch(() => {});
    await finish('fail');
    expect(log).toEqual(['fade 0', 'use quality', 'fade 1']);
  });
});

describe('what a tank needs is fetched before the picture goes', () => {
  function fetching() {
    const log: string[] = [];
    const fetches: { key: string; signal: AbortSignal; arrive(): void }[] = [];
    const switcher = createSwitcher(
      async (key: string, ready: { dispose(): void } | undefined) => {
        log.push(`build ${key}${ready ? ' with its own' : ''}`);
        return { dispose() {} };
      },
      async (to) => {
        log.push(`fade ${to}`);
      },
      () => {},
      (key, signal) =>
        key !== 'ultra'
          ? Promise.resolve(undefined)
          : // Like a download that may never end: only its arrival or the signal settles it.
            new Promise<{ dispose(): void }>((resolve) => {
              const made = { dispose: () => log.push('freed') };
              signal.addEventListener('abort', () => resolve(made));
              fetches.push({ key, signal, arrive: () => resolve(made) });
            }),
    );
    const settle = () => new Promise((done) => setTimeout(done));
    const show = async (key: string) => {
      await switcher.request(key);
      log.length = 0;
    };
    return { switcher, log, fetches, settle, show };
  }

  it('the tank shown stays until it has arrived', async () => {
    const { switcher, log, fetches, settle, show } = fetching();
    await show('quality');
    const request = switcher.request('ultra');
    await settle();
    expect(log).toEqual([]);
    fetches[0]!.arrive();
    await request;
    expect(log).toEqual(['fade 0', 'build ultra with its own', 'fade 1']);
  });

  it('ends at once, without a fade, when another is asked for, and frees what had come', async () => {
    const { switcher, log, fetches, settle, show } = fetching();
    await show('quality');
    const request = switcher.request('ultra');
    await settle();
    void switcher.request('quality');
    expect(fetches[0]!.signal.aborted).toBe(true);
    await request;
    expect(log).toEqual(['freed']);
  });

  it('starts over when the choice is taken back and made again', async () => {
    const { switcher, log, fetches, settle, show } = fetching();
    await show('quality');
    const request = switcher.request('ultra');
    await settle();
    void switcher.request('quality');
    void switcher.request('ultra');
    await settle();
    expect(fetches).toHaveLength(2);
    fetches[1]!.arrive();
    await request;
    expect(log).toEqual(['freed', 'fade 0', 'build ultra with its own', 'fade 1']);
  });

  it('asking again for what is being fetched does not interrupt it', async () => {
    const { switcher, fetches, settle, show } = fetching();
    await show('quality');
    void switcher.request('ultra');
    await settle();
    void switcher.request('ultra');
    expect(fetches[0]!.signal.aborted).toBe(false);
  });
});
