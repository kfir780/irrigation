import {
  closeSourceSchema,
  DEVICE_SILENCE_TIMEOUT_SEC,
  rejectionReasonSchema,
  resetReasonSchema,
  SHORT_DROP_MAX_SEC,
  SKIP_REASONS,
  skipReasonSchema,
  tapSourceSchema,
  type HistoryItem,
  type HistoryOffline,
  type HistoryRejected,
  type HistoryRestarted,
  type HistoryRun,
  type HistorySkipped,
  type TapId,
} from '@irrigation/contract';
import type { Event } from '../repositories/events.js';

/** What the saved events say (DESIGN.md §5, History), before it is divided into days. */
export interface HistoryItems {
  readonly items: readonly HistoryItem[];
  /** When each short drop was noticed. */
  readonly shortDrops: readonly string[];
}

/** An offline period. `online` is undefined while it lasts. */
interface Outage {
  readonly offline: Event;
  readonly online: Event | undefined;
}

/** A drop is noticed at most this long after the restart that caused it. */
const RESTART_TO_DROP_MS = DEVICE_SILENCE_TIMEOUT_SEC * 1000;

const ms = (at: string) => Date.parse(at);

/**
 * The runs of every tap. Which event closes which is taken from the order in which they were
 * saved: after a power cut the clock can be behind, and a close then seems to come before its
 * open. Its time is then not known.
 */
function findRuns(events: readonly Event[]): HistoryRun[] {
  const runs: HistoryRun[] = [];
  const open = new Map<TapId, HistoryRun>();
  for (const { id, tapId, type, source, at } of events) {
    if (tapId === null) continue;
    const run = open.get(tapId);
    if (type === 'opened') {
      if (run) {
        run.extendedAt.push(at);
        continue;
      }
      const openedBy = tapSourceSchema.parse(source);
      const started: HistoryRun = {
        kind: 'run',
        id,
        at,
        tapId,
        openedBy,
        extendedAt: [],
        closedAt: null,
        closedBy: null,
      };
      runs.push(started);
      open.set(tapId, started);
    }
    if (type === 'closed' && run) {
      run.closedBy = closeSourceSchema.parse(source);
      run.closedAt = at >= run.at ? at : null;
      open.delete(tapId);
    }
  }
  return runs;
}

function findOutages(events: readonly Event[]): Outage[] {
  const outages: Outage[] = [];
  let offline: Event | undefined;
  for (const event of events) {
    if (event.type === 'offline') offline = event;
    if (event.type === 'online' && offline) {
      outages.push({ offline, online: event });
      offline = undefined;
    }
  }
  return offline ? [...outages, { offline, online: undefined }] : outages;
}

/** Still offline, or offline for long enough to be shown by itself. */
function isLong({ offline, online }: Outage): boolean {
  return !online || ms(online.at) - ms(offline.at) >= SHORT_DROP_MAX_SEC * 1000;
}

/**
 * The drops that are only counted. A short drop caused by a restart is not one of them: the
 * restart is shown, and the Wi-Fi is not to blame. Each restart explains one drop.
 */
function findShortDrops(outages: readonly Outage[], events: readonly Event[]): string[] {
  const restarts = new Map(
    events.flatMap((event) =>
      event.type === 'restarted' && event.bootId !== null ? [[event.bootId, event.at]] : [],
    ),
  );
  const causedByRestart = ({ offline, online }: Outage): boolean => {
    const bootId = online?.bootId;
    const restartedAt = bootId ? restarts.get(bootId) : undefined;
    if (!online || !bootId || restartedAt === undefined) return false;
    if (ms(restartedAt) < ms(offline.at) - RESTART_TO_DROP_MS) return false;
    if (ms(restartedAt) > ms(online.at)) return false;
    restarts.delete(bootId);
    return true;
  };
  return outages
    .filter((outage) => !causedByRestart(outage) && !isLong(outage))
    .map(({ offline }) => offline.at);
}

function toOffline({ offline: { id, at }, online }: Outage): HistoryOffline {
  // ConnectionLog gives a reason only when the time is not exact (NOT_WATCHED).
  return { kind: 'offline', id, at, until: online?.at ?? null, untilExact: !online?.reason };
}

function toRestarted({ id, at, reason }: Event): HistoryRestarted {
  return { kind: 'restarted', id, at, reason: resetReasonSchema.parse(reason) };
}

function toRejected({ id, at, source, reason }: Event, tapId: TapId): HistoryRejected {
  return {
    kind: 'rejected',
    id,
    at,
    tapId,
    requestedBy: tapSourceSchema.parse(source),
    reason: rejectionReasonSchema.parse(reason),
  };
}

export function toSkipped(event: Event, tapId: TapId): HistorySkipped {
  const { id, scheduledAt, source, reason } = event;
  // After a restart of the ESP32, the saved reason is its resetReason.
  const why = source === 'boot' ? SKIP_REASONS.RESTARTED : skipReasonSchema.parse(reason);
  return { kind: 'skipped', id, at: scheduledAt, tapId, reason: why };
}

/**
 * Everything but the skipped runs. `events` are in the order they were saved (by id), with no
 * gaps, so that every start is found together with its end.
 */
export function buildItems(events: readonly Event[]): HistoryItems {
  const outages = findOutages(events);
  return {
    items: [
      ...findRuns(events),
      ...outages.filter(isLong).map(toOffline),
      ...events.filter(({ type }) => type === 'restarted').map(toRestarted),
      ...events.flatMap((event) =>
        event.type === 'rejected' && event.tapId !== null ? [toRejected(event, event.tapId)] : [],
      ),
    ],
    shortDrops: findShortDrops(outages, events),
  };
}
