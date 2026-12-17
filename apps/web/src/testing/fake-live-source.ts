import { SSE_EVENTS, type SseState } from '@irrigation/contract';
import type { LiveSource } from '../live/live-connection.ts';

/** Stands in for an EventSource: the test decides what arrives, and when it fails. */
export class FakeLiveSource extends EventTarget implements LiveSource {
  closed = false;

  close(): void {
    this.closed = true;
  }

  /** `data` as the raw text of the event. */
  receive(event: string, data: string): void {
    this.dispatchEvent(new MessageEvent(event, { data }));
  }

  receiveState(state: SseState): void {
    this.receive(SSE_EVENTS.state, JSON.stringify(state));
  }

  fail(): void {
    this.dispatchEvent(new Event('error'));
  }
}

/** Every stream that was opened, in order. */
export class FakeLiveSources {
  readonly all: FakeLiveSource[] = [];

  readonly open = (): FakeLiveSource => {
    const source = new FakeLiveSource();
    this.all.push(source);
    return source;
  };

  get latest(): FakeLiveSource {
    const source = this.all.at(-1);
    if (!source) throw new Error('No stream was opened yet');
    return source;
  }
}
