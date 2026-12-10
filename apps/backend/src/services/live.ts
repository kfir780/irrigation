import {
  SSE_EVENTS,
  tapSourceSchema,
  type SseCommandRejected,
  type SseState,
  type SseTapState,
} from '@irrigation/contract';
import type { ClockJumps } from '../clock-jumps.js';
import type { ClockSync } from '../clock-sync.js';
import type { DeviceListener, RejectedCommand } from '../device/gateway.js';
import type { DeviceMirror, MirroredTap } from '../device/mirror.js';
import type { EventRepository } from '../repositories/events.js';
import type { SystemRepository } from '../repositories/system.js';
import type { TapRepository } from '../repositories/taps.js';

export type LiveEvent =
  | { readonly event: typeof SSE_EVENTS.state; readonly data: SseState }
  | { readonly event: typeof SSE_EVENTS.commandRejected; readonly data: SseCommandRejected };

export type LiveSubscriber = (event: LiveEvent) => void;

/** Tells every connected browser what the device reports (DESIGN.md §5, SSE). */
export class LiveUpdates implements DeviceListener {
  private readonly subscribers = new Set<LiveSubscriber>();

  constructor(
    private readonly taps: TapRepository,
    private readonly system: SystemRepository,
    private readonly events: EventRepository,
    private readonly mirror: DeviceMirror,
    private readonly clockSync: ClockSync,
    private readonly clockJumps: ClockJumps,
  ) {}

  private describeTap({ tapId, open, endsAt }: MirroredTap, name: string): SseTapState {
    if (!open) return { tapId, name, open };
    const source = tapSourceSchema.safeParse(this.events.findLastOpened(tapId)?.source).data;
    return { tapId, name, open, source, endsAt: endsAt?.toISOString() };
  }

  /** Only taps the device has reported: before that, we do not know if they are open. */
  private currentState(): LiveEvent {
    this.clockJumps.check();
    const { online, active, taps } = this.mirror.snapshot();
    const names = new Map(this.taps.list().map(({ id, name }) => [id, name]));
    return {
      event: SSE_EVENTS.state,
      data: {
        online,
        active: active ?? this.system.isActive(),
        clockSynced: this.clockSync.isSynced(),
        taps: taps.map((tap) =>
          this.describeTap(tap, names.get(tap.tapId) ?? `Tap ${String(tap.tapId)}`),
        ),
      },
    };
  }

  private send(event: LiveEvent): void {
    for (const subscriber of this.subscribers) subscriber(event);
  }

  /** Sends the current state at once, then every update. Returns the function that stops it. */
  subscribe(subscriber: LiveSubscriber): () => void {
    subscriber(this.currentState());
    this.subscribers.add(subscriber);
    return () => {
      this.subscribers.delete(subscriber);
    };
  }

  stateChanged(): void {
    if (this.subscribers.size > 0) this.send(this.currentState());
  }

  commandRejected({ commandId, tapId, reason }: RejectedCommand): void {
    this.send({ event: SSE_EVENTS.commandRejected, data: { commandId, tapId, reason } });
  }
}
