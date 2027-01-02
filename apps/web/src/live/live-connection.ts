import {
  SSE_EVENTS,
  SSE_PING_INTERVAL_SEC,
  SSE_SILENCE_TIMEOUT_SEC,
  sseCommandRejectedSchema,
  sseStateSchema,
} from '@irrigation/contract';
import type { LiveAction } from './live-reducer.ts';

/** The part of EventSource that we use. */
export interface LiveSource {
  addEventListener(type: string, listener: (event: Event) => void): void;
  close(): void;
}

export const RETRY_DELAY_MS = 3_000;
const SILENCE_TIMEOUT_MS = SSE_SILENCE_TIMEOUT_SEC * 1000;
const PING_INTERVAL_MS = SSE_PING_INTERVAL_SEC * 1000;

/**
 * Keeps one GET /events stream open and reports what arrives on it (DESIGN.md §5, SSE).
 *
 * It reconnects by itself instead of leaving that to EventSource, which gives up after an HTTP
 * error (e.g. while the backend restarts) and never notices a connection that died silently.
 */
export class LiveConnection {
  private source: LiveSource | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastEventAt = 0;
  private dispatch: (action: LiveAction) => void = () => undefined;

  constructor(
    private readonly openSource: () => LiveSource,
    /** Milliseconds. Unlike a timer, it also counts the time that the phone was asleep. */
    private readonly now: () => number = Date.now,
  ) {}

  private setTimer(callback: () => void, delayMs: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(callback, delayMs);
  }

  private closeSource(): void {
    clearTimeout(this.timer);
    this.source?.close();
    this.source = undefined;
  }

  private readonly retryLater = (): void => {
    this.closeSource();
    this.dispatch({ type: 'connection-lost' });
    this.setTimer(this.open, RETRY_DELAY_MS);
  };

  private expectNextEvent(): void {
    this.lastEventAt = this.now();
    this.setTimer(this.retryLater, SILENCE_TIMEOUT_MS);
  }

  private receive(name: string, event: Event): void {
    try {
      const data: unknown = event instanceof MessageEvent ? JSON.parse(String(event.data)) : null;
      if (name === SSE_EVENTS.state) {
        this.dispatch({ type: 'state', state: sseStateSchema.parse(data) });
      } else if (name === SSE_EVENTS.commandRejected) {
        const rejection = sseCommandRejectedSchema.parse(data);
        this.dispatch({ type: 'command-rejected', rejection });
      } else if (name === SSE_EVENTS.historyChanged) {
        this.dispatch({ type: 'history-changed' });
      }
    } catch (error) {
      console.error(`Ignored a ${name} event that does not match the contract`, error);
    }
  }

  private readonly open = (): void => {
    const source = this.openSource();
    this.source = source;
    this.expectNextEvent();
    for (const name of Object.values(SSE_EVENTS)) {
      source.addEventListener(name, (event) => {
        if (source !== this.source) return; // From a stream that we already closed.
        this.expectNextEvent();
        this.receive(name, event);
      });
    }
    source.addEventListener('error', () => {
      if (source === this.source) this.retryLater();
    });
  };

  private readonly reconnectNow = (): void => {
    this.closeSource();
    this.dispatch({ type: 'connection-lost' });
    this.open();
  };

  /** Phones freeze hidden pages, timers included. If a ping was missed, do not wait for the timer. */
  private readonly onVisibilityChange = (): void => {
    if (document.visibilityState !== 'visible') return;
    if (!this.source || this.now() - this.lastEventAt > PING_INTERVAL_MS) this.reconnectNow();
  };

  /** Connects and stays connected. Returns the function that stops it. */
  start(dispatch: (action: LiveAction) => void): () => void {
    this.dispatch = dispatch;
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('online', this.reconnectNow);
    this.open();
    return () => {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      window.removeEventListener('online', this.reconnectNow);
      this.closeSource();
    };
  }
}
