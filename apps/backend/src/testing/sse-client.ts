import {
  SSE_EVENTS,
  sseCommandRejectedSchema,
  sseStateSchema,
  type SseCommandRejected,
  type SseState,
} from '@irrigation/contract';

/** Reads GET /events over real HTTP and keeps every event, like the web app would. */
export class SseClient {
  readonly states: SseState[] = [];
  readonly rejections: SseCommandRejected[] = [];

  private constructor(private readonly abort: AbortController) {}

  static async open(url: string): Promise<SseClient> {
    const abort = new AbortController();
    const response = await fetch(url, { signal: abort.signal });
    if (!response.ok || !response.body) {
      throw new Error(`GET ${url} answered ${String(response.status)}`);
    }
    const client = new SseClient(abort);
    void client.read(response.body);
    return client;
  }

  private handle(block: string): void {
    let event: string | undefined;
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event: ')) event = line.slice('event: '.length);
      if (line.startsWith('data: ')) data += line.slice('data: '.length);
    }
    if (event === SSE_EVENTS.state) this.states.push(sseStateSchema.parse(JSON.parse(data)));
    if (event === SSE_EVENTS.commandRejected) {
      this.rejections.push(sseCommandRejectedSchema.parse(JSON.parse(data)));
    }
  }

  private async read(body: ReadableStream<Uint8Array>): Promise<void> {
    let buffer = '';
    try {
      for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
        buffer += chunk;
        for (let end = buffer.indexOf('\n\n'); end !== -1; end = buffer.indexOf('\n\n')) {
          this.handle(buffer.slice(0, end));
          buffer = buffer.slice(end + 2);
        }
      }
    } catch (error) {
      // The stream breaks when the backend stops; the tests then see no new events.
      if (!this.abort.signal.aborted && !(error instanceof TypeError)) throw error;
    }
  }

  /** The newest state. Every stream starts with one, so it exists once the first arrived. */
  get latest(): SseState | undefined {
    return this.states.at(-1);
  }

  close(): void {
    this.abort.abort();
  }
}
