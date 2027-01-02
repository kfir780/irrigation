/** While the user is busy, look again this often. */
export const BUSY_RETRY_MS = 5_000;
/** After this long without an answer, stay on the current build. */
export const CHECK_TIMEOUT_MS = 10_000;
/** The build we last reloaded for. Kept over a reload, but not after the app is closed. */
export const RELOADED_FOR_KEY = 'reloaded-for-build';

/** The page that the app runs in. */
export interface UpdatablePage {
  /** The build that is running. */
  readonly build: string | undefined;
  /** True while a reload would disturb the user, e.g. an open form. */
  readonly isBusy: () => boolean;
  readonly reload: () => void;
}

/** The build a page belongs to: the path of its script, which has a hash of its content. */
export function findBuild(page: Document): string | undefined {
  return page.querySelector('script[type="module"][src]')?.getAttribute('src') ?? undefined;
}

/**
 * Brings the newest build to an app that stays open for days (DESIGN.md §5, Web app client).
 *
 * It reloads only right after the server answered with another build, and only once for that
 * build. If anything goes wrong it stays on the current screen: a reload without a server would
 * leave the user on the browser's error page.
 */
export class AppUpdater {
  constructor(
    private readonly fetchFn: typeof fetch,
    private readonly page: UpdatablePage,
    private readonly storage: Pick<Storage, 'getItem' | 'setItem'>,
  ) {}

  private async load(path: string, signal: AbortSignal, cache?: RequestCache): Promise<string> {
    const response = await this.fetchFn(path, { signal, ...(cache && { cache }) });
    if (!response.ok) throw new Error(`${path} answered ${String(response.status)}`);
    return response.text();
  }

  /** The build on the server, if it is another one that we did not reload for yet. */
  private async findNewBuild(signal: AbortSignal): Promise<string | undefined> {
    const html = await this.load('/', signal, 'no-store');
    const build = findBuild(new DOMParser().parseFromString(html, 'text/html'));
    if (build === undefined) throw new Error('The page on the server has no script');
    if (build === this.page.build || build === this.storage.getItem(RELOADED_FOR_KEY)) {
      return undefined;
    }
    // Its script too, so that the new page does not start without it.
    await this.load(build, signal);
    return build;
  }

  /** Checks once, or later if the user is busy. Returns the function that stops it. */
  watch(hasCommands: () => boolean): () => void {
    let stopped = false;
    let request: AbortController | undefined;
    const isBusy = () => hasCommands() || this.page.isBusy();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const check = async (): Promise<void> => {
      if (isBusy()) {
        tryLater();
        return;
      }
      const current = new AbortController();
      request = current;
      timer = setTimeout(() => {
        current.abort(new Error('No answer'));
      }, CHECK_TIMEOUT_MS);
      try {
        const build = await this.findNewBuild(current.signal);
        if (stopped) return;
        clearTimeout(timer);
        if (build === undefined) return;
        if (isBusy()) {
          tryLater(); // Asks the server again: a reload must come right after its answer.
          return;
        }
        this.storage.setItem(RELOADED_FOR_KEY, build);
        this.page.reload();
      } catch (error) {
        if (stopped) return;
        clearTimeout(timer);
        console.warn('Could not check for a new version', error);
      }
    };
    const tryLater = (): void => {
      timer = setTimeout(() => void check(), BUSY_RETRY_MS);
    };

    void check();
    return () => {
      stopped = true;
      clearTimeout(timer);
      request?.abort();
    };
  }
}
