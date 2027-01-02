import type { BootId } from '@irrigation/contract';
import type { FastifyBaseLogger } from 'fastify';
import type { Clock } from '../clock.js';
import type { ClockSync } from '../clock-sync.js';
import type { DeviceListener } from '../device/gateway.js';
import type { DeviceMirror } from '../device/mirror.js';
import type { EventRepository, NewEvent } from '../repositories/events.js';

/**
 * How long an `offline` waits before it is saved. When Mosquitto stops, it first sends the
 * ESP32's Last Will, and only then do we lose Mosquitto: that is not a lost ESP32.
 */
export const OFFLINE_HOLD_MS = 5_000;

/**
 * How long the ESP32 may take to be heard after we connect to Mosquitto. If Mosquitto was away,
 * the ESP32 may wait 30 s before its next attempt to connect.
 */
export const SEARCH_TIMEOUT_MS = 90_000;

/** Why the ESP32 counts as offline. */
export const OFFLINE_REASONS = {
  /** Mosquitto sent its Last Will. */
  connectionLost: 'CONNECTION_LOST',
  /** It stopped reporting, or did not answer a `cmd/report`. */
  silent: 'SILENT',
  /** Not heard in time after we connected to Mosquitto. */
  notFound: 'NOT_FOUND',
} as const;
type OfflineReason = (typeof OFFLINE_REASONS)[keyof typeof OFFLINE_REASONS];

/** On `online`: it came back while we were not watching, so the exact time is not known. */
export const NOT_WATCHED = 'NOT_WATCHED';

/**
 * - `none`: Mosquitto is not connected or the clock is not synced, so we cannot know.
 * - `searching`: just started to watch, and the ESP32 was not heard yet.
 */
type Watch = 'none' | 'searching' | 'online' | 'offline';

/** The ESP32 went offline less than OFFLINE_HOLD_MS ago. */
interface Drop {
  readonly noticedAt: Date;
  readonly reason: OfflineReason;
  readonly timer: NodeJS.Timeout;
  /** Undefined while it is still offline. */
  back: { readonly at: Date; readonly bootId: BootId | undefined } | undefined;
}

/**
 * Writes to the history when the ESP32 goes offline, comes back and restarts (DESIGN.md §4,
 * Connection history). It must never save a disconnect that did not happen, so it only watches
 * while Mosquitto is connected.
 */
export class ConnectionLog implements DeviceListener {
  private watch: Watch = 'none';
  private brokerIsConnected = false;
  /** A fresh state arrived since we started to search, or since the ESP32 went offline. */
  private heard = false;
  private searchTimer: NodeJS.Timeout | undefined;
  /** Not saved yet, oldest first. Only the last one can still be offline. */
  private drops: Drop[] = [];
  /** The last boot in the history. Undefined until it is read, or if there is none. */
  private bootId: BootId | undefined;

  constructor(
    private readonly events: EventRepository,
    private readonly mirror: DeviceMirror,
    private readonly clockSync: ClockSync,
    private readonly clock: Clock,
    private readonly log: FastifyBaseLogger,
  ) {}

  private save(event: Pick<NewEvent, 'type' | 'reason' | 'bootId'>, at: Date): void {
    this.events.add({ ...event, source: 'device' }, at);
    this.log.info({ ...event, at }, 'device connection event saved');
  }

  /** One continuous offline period has one `offline`, also across a backend restart. */
  private saveOffline(reason: OfflineReason, at: Date): void {
    if (this.events.findLastConnection()?.type === 'offline') return;
    this.save({ type: 'offline', reason }, at);
  }

  /** Only ends an offline period: that it is simply online is nothing new. */
  private saveOnline(at: Date, bootId: BootId | undefined, reason?: typeof NOT_WATCHED): void {
    if (this.events.findLastConnection()?.type !== 'offline') return;
    this.save({ type: 'online', bootId, reason }, at);
  }

  /** An error in a timer (e.g. disk full) would stop the whole backend. */
  private later(action: () => void, ms: number): NodeJS.Timeout {
    return setTimeout(() => {
      try {
        action();
      } catch (error) {
        this.log.error({ err: error }, 'saving a device connection event failed');
      }
    }, ms);
  }

  private settle(drop: Drop): void {
    this.drops = this.drops.filter((other) => other !== drop);
    this.saveOffline(drop.reason, drop.noticedAt);
    if (drop.back) this.saveOnline(drop.back.at, drop.back.bootId);
  }

  private startSearch(): void {
    if (!this.brokerIsConnected || !this.clockSync.isSynced()) return;
    this.stop();
    this.watch = 'searching';
    this.searchTimer = this.later(() => {
      this.watch = 'offline';
      this.saveOffline(OFFLINE_REASONS.notFound, this.clock.now());
    }, SEARCH_TIMEOUT_MS);
  }

  private wentOffline(): void {
    this.watch = 'offline';
    this.heard = false;
    const drop: Drop = {
      noticedAt: this.clock.now(),
      reason: this.mirror.isSilent() ? OFFLINE_REASONS.silent : OFFLINE_REASONS.connectionLost,
      timer: this.later(() => {
        this.settle(drop);
      }, OFFLINE_HOLD_MS),
      back: undefined,
    };
    this.drops.push(drop);
  }

  private cameOnline(): void {
    const searching = this.watch === 'searching';
    clearTimeout(this.searchTimer);
    this.watch = 'online';
    const at = this.clock.now();
    const drop = this.drops.at(-1);
    // A fast reconnect is also a drop: it is still saved when its wait is over.
    if (drop && !drop.back) drop.back = { at, bootId: this.bootId };
    else this.saveOnline(at, this.bootId, searching ? NOT_WATCHED : undefined);
  }

  /** The clock can be trusted from now on, so events get the right time. */
  clockSynced(): void {
    this.startSearch();
  }

  brokerConnected(): void {
    this.brokerIsConnected = true;
    this.startSearch();
  }

  brokerLost(): void {
    this.brokerIsConnected = false;
    this.stop();
  }

  stateReported(): void {
    const { boot } = this.mirror.snapshot();
    if (this.watch === 'none' || !boot) return;
    this.heard = true;
    this.bootId ??= this.events.findLastRestart()?.bootId ?? undefined;
    if (this.bootId === boot.bootId) return;
    this.save({ type: 'restarted', bootId: boot.bootId, reason: boot.resetReason }, boot.at);
    this.bootId = boot.bootId;
  }

  stateChanged(): void {
    if (this.watch === 'none') return;
    const { online } = this.mirror.snapshot();
    if (this.watch === 'online') {
      if (!online) this.wentOffline();
      return;
    }
    if (online && this.heard) this.cameOnline();
  }

  /** Forgets what is not saved yet: without Mosquitto we cannot know if it was real. */
  stop(): void {
    this.watch = 'none';
    this.heard = false;
    clearTimeout(this.searchTimer);
    for (const { timer } of this.drops) clearTimeout(timer);
    this.drops = [];
  }
}
