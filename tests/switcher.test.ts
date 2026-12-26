import { describe, expect, it, test } from 'vitest';
import { createSwitcher } from '../src/scene/switcher';

/** Stands for what a tank is built as. */
type Key = 'a' | 'b' | 'c';

test('rapid changes end on the last one and dispose the rest', async () => {
  const live = new Set<Key>();
  const build = async (key: Key) => { live.add(key); return { key, dispose: () => { live.delete(key); } }; };
  const s = createSwitcher(build, async () => {});
  await Promise.all([s.request('b'), s.request('c'), s.request('a')]);
  expect(s.current()).toMatchObject({ key: 'a' }); expect([...live]).toEqual(['a']);
});

/** A switcher whose builds finish only when the test says so, and everything it did in order. */
function manual() {
  const log: string[] = [];
  const builds: { key: Key; succeed(): void; fail(): void }[] = [];
  const build = (key: Key) =>
    new Promise<{ key: Key; dispose(): void }>((resolve, reject) => {
      log.push(`build ${key}`);
      builds.push({
        key,
        succeed: () => resolve({ key, dispose: () => log.push(`dispose ${key}`) }),
        fail: () => reject(new Error(`no ${key}`)),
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
  /** A switcher already showing `key`, with an empty log. */
  const show = async (key: Key) => {
    const shown = switcher.request(key);
    await finish('succeed');
    await shown;
    log.length = 0;
  };
  return { switcher, log, finish, settle, show };
}

test('a build that loses the race is disposed and never shown', async () => {
  const { switcher, log, finish, settle, show } = manual();
  await show('a');
  const first = switcher.request('b');
  await settle();
  const second = switcher.request('c');
  await finish('succeed'); // b, no longer wanted
  expect(switcher.current()).toMatchObject({ key: 'a' });
  await finish('succeed');
  await Promise.all([first, second]);
  expect(switcher.current()).toMatchObject({ key: 'c' });
  expect(log).toEqual(['fade 0', 'build b', 'dispose b', 'build c', 'dispose a', 'fade 1']);
});

test('asking for the current tank again does nothing', async () => {
  const { switcher, log, show } = manual();
  await show('c');
  await switcher.request('c');
  expect(log).toEqual([]);
});

test('going back to the current tank during a build keeps the tank that is shown', async () => {
  const { switcher, log, finish, settle, show } = manual();
  await show('a');
  const away = switcher.request('b');
  await settle();
  const back = switcher.request('a');
  await finish('succeed');
  await Promise.all([away, back]);
  expect(switcher.current()).toMatchObject({ key: 'a' });
  expect(log).toEqual(['fade 0', 'build b', 'dispose b', 'fade 1']);
});

test('a failing build keeps the working tank, fades back in and rejects; asking again retries', async () => {
  const { switcher, log, finish, show } = manual();
  await show('a');
  const failed = expect(switcher.request('b')).rejects.toThrow('no b');
  await finish('fail');
  await failed;
  expect(switcher.current()).toMatchObject({ key: 'a' });
  expect(log).toEqual(['fade 0', 'build b', 'fade 1']);

  const retried = switcher.request('b');
  await finish('succeed');
  await retried;
  expect(switcher.current()).toMatchObject({ key: 'b' });
});

test('a failing build that is no longer wanted does not stop the newer one', async () => {
  const { switcher, finish, settle, show } = manual();
  await show('a');
  const first = switcher.request('b');
  await settle();
  const second = switcher.request('c');
  await finish('fail');
  await finish('succeed');
  await Promise.all([first, second]);
  expect(switcher.current()).toMatchObject({ key: 'c' });
});

test('a failing first build leaves no tank and rejects', async () => {
  const { switcher, finish } = manual();
  const failed = expect(switcher.request('a')).rejects.toThrow('no a');
  await finish('fail');
  await failed;
  expect(switcher.current()).toBeNull();
});

test('a tank asked for during the fade in is built as well', async () => {
  const built: Key[] = [];
  let again: Promise<void> | undefined;
  const switcher = createSwitcher(
    async (key: Key) => {
      built.push(key);
      return { dispose() {} };
    },
    async (to) => {
      if (to === 1) again ??= switcher.request('b');
    },
  );
  await switcher.request('a');
  await again;
  expect(built).toEqual(['a', 'b']);
});

test('a build that failed can be asked for again during the fade in that follows it', async () => {
  const built: Key[] = [];
  let failing = false;
  let again: Promise<void> | undefined;
  const switcher = createSwitcher(
    async (key: Key) => {
      built.push(key);
      if (failing) {
        failing = false;
        throw new Error('no tank');
      }
      return { dispose() {} };
    },
    async (to) => {
      if (to === 1 && built.length === 2) again = switcher.request('b');
    },
  );
  await switcher.request('a');
  failing = true;
  await switcher.request('b').catch(() => {});
  await again;
  expect(built).toEqual(['a', 'b', 'b']);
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
