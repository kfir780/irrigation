import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AppUpdater,
  BUSY_RETRY_MS,
  CHECK_TIMEOUT_MS,
  findBuild,
  RELOADED_FOR_KEY,
} from './app-updater.ts';

const OLD = '/assets/index-old.js';
const NEW = '/assets/index-new.js';
const page = (build: string) =>
  `<!doctype html><html><head><script type="module" crossorigin src="${build}"></script></head></html>`;

const fetchFn = vi.fn<typeof fetch>();
const isBusy = vi.fn<() => boolean>();
const reload = vi.fn<() => void>();
const noCommands = () => false;

let warn: ReturnType<typeof vi.spyOn>;
/** As after opening the app: `running` is the build it started with. */
const updater = (running = OLD) =>
  new AppUpdater(fetchFn, { build: running, isBusy, reload }, sessionStorage);

/** The server has this build: its page, and its script. */
function serve(build: string): void {
  fetchFn.mockImplementation((path) => {
    if (path === '/') return Promise.resolve(new Response(page(build)));
    if (path === build) return Promise.resolve(new Response('// script'));
    return Promise.resolve(new Response('{}', { status: 404 }));
  });
}
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  fetchFn.mockReset();
  isBusy.mockReset().mockReturnValue(false);
  reload.mockReset();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('finds the build of a page by its script', () => {
  const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');
  expect(findBuild(parse(page(NEW)))).toBe(NEW);
  expect(findBuild(parse('<p>Bad gateway</p>'))).toBeUndefined();
});

it('reloads once the server answered with another build, asking past the cache', async () => {
  serve(NEW);
  updater().watch(noCommands);
  expect(reload).not.toHaveBeenCalled();
  await settle();
  expect(fetchFn.mock.calls.map(([path]) => path)).toEqual(['/', NEW]);
  expect(fetchFn.mock.calls[0]?.[1]).toMatchObject({ cache: 'no-store' });
  expect(reload).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('stays if the build is the same', async () => {
  serve(OLD);
  updater().watch(noCommands);
  await settle();
  expect(reload).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it('reloads only once for a build, even if the old one is still running afterwards', async () => {
  serve(NEW);
  updater().watch(noCommands);
  await settle();
  // The page started again, but the phone somehow loaded the old build.
  updater().watch(noCommands);
  await settle();
  expect(reload).toHaveBeenCalledOnce();
  serve('/assets/index-newer.js');
  updater().watch(noCommands);
  await settle();
  expect(reload).toHaveBeenCalledTimes(2);
});

describe('stays on the current screen', () => {
  it.each<[string, () => Promise<Response>]>([
    ['the server cannot be reached', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the server answers with an error', () => Promise.resolve(new Response('', { status: 502 }))],
    ['another page answers', () => Promise.resolve(new Response('<p>Sign in</p>'))],
  ])('if %s', async (_name, answer) => {
    fetchFn.mockImplementation(answer);
    updater().watch(noCommands);
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(RELOADED_FOR_KEY)).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });

  it('if the script of the new build cannot be loaded', async () => {
    fetchFn.mockImplementation((path) =>
      path === '/'
        ? Promise.resolve(new Response(page(NEW)))
        : Promise.reject(new TypeError('Failed to fetch')),
    );
    updater().watch(noCommands);
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(RELOADED_FOR_KEY)).toBeNull();
  });

  it('if the server does not answer in time', async () => {
    fetchFn.mockImplementation(
      (_path, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('aborted'));
          });
        }),
    );
    updater().watch(noCommands);
    await settle(CHECK_TIMEOUT_MS);
    expect(warn).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
  });

  it('if the connection is lost during the check', async () => {
    serve(NEW);
    const stop = updater().watch(noCommands);
    stop();
    await settle(CHECK_TIMEOUT_MS);
    expect(reload).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('while the user is busy', () => {
  it('waits, and then asks the server again before it reloads', async () => {
    serve(NEW);
    isBusy.mockReturnValue(true);
    updater().watch(noCommands);
    await settle(BUSY_RETRY_MS * 3);
    expect(fetchFn).not.toHaveBeenCalled();
    isBusy.mockReturnValue(false);
    await settle(BUSY_RETRY_MS);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('waits for a command that was sent during the check', async () => {
    serve(NEW);
    const hasCommands = vi.fn(() => true).mockReturnValueOnce(false);
    updater().watch(hasCommands);
    await settle(BUSY_RETRY_MS * 2);
    expect(reload).not.toHaveBeenCalled();
    fetchFn.mockRejectedValue(new TypeError('Failed to fetch')); // The server is gone meanwhile.
    hasCommands.mockReturnValue(false);
    await settle(BUSY_RETRY_MS);
    expect(reload).not.toHaveBeenCalled();
  });
});
