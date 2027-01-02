/** Days of the week. The index is the day number: the week starts on Sunday (0). */
export const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;
export type Day = (typeof DAYS)[number];

/** Schedule days and start times are local time in this zone, wherever the code runs. */
export const SCHEDULE_TIMEZONE = 'Asia/Jerusalem';

/** Local wall-clock `HH:mm`, 00:00 to 23:59. Groups: hours, minutes. */
export const START_TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Tap names are trimmed and 1 to this many characters (DESIGN.md §5). */
export const TAP_NAME_MAX_LENGTH = 50;

export const SECONDS_PER_MINUTE = 60;
export const MINUTES_PER_DAY = 24 * 60;
export const MINUTES_PER_WEEK = DAYS.length * MINUTES_PER_DAY; // 10,080

/** Manual open limit. There is no open without a limit (DESIGN.md §2). */
export const MANUAL_MAX_DURATION_SEC = 3 * 60 * 60;

/** Schedule durations are whole minutes, from 1 minute up to this max (DESIGN.md §2). */
export const SCHEDULE_MIN_DURATION_SEC = SECONDS_PER_MINUTE;
export const SCHEDULE_MAX_DURATION_SEC = 3 * 60 * 60;

/**
 * Largest durationSec the backend ever sends in an open (`irrigation/cmd/tap`).
 * The firmware's own limit must be at least this value, and must be updated
 * whenever either max above is raised (DESIGN.md §3).
 */
export const COMMAND_MAX_DURATION_SEC = Math.max(
  MANUAL_MAX_DURATION_SEC,
  SCHEDULE_MAX_DURATION_SEC,
);

/** While any tap is open, the ESP32 publishes its state at least this often (DESIGN.md §3). */
export const STATE_REPORT_INTERVAL_SEC = 30;

/** While all taps are closed, the ESP32 publishes its state at least this often: its heartbeat. */
export const STATE_HEARTBEAT_INTERVAL_SEC = 60;

/** The backend marks the ESP32 offline if no fresh state answers a `cmd/report` this soon (DESIGN.md §4). */
export const REPORT_TIMEOUT_SEC = 10;

/** The backend marks the ESP32 offline after this long without a fresh state: 3 missed heartbeats. */
export const DEVICE_SILENCE_TIMEOUT_SEC = 3 * STATE_HEARTBEAT_INTERVAL_SEC + 10;

/** The backend sends a `ping` event on every SSE stream this often (DESIGN.md §5). */
export const SSE_PING_INTERVAL_SEC = 30;

/**
 * The web app reconnects after this long without any SSE event: 2 missed pings plus a margin.
 * Counted from the last event of any kind, not only pings.
 */
export const SSE_SILENCE_TIMEOUT_SEC = 2 * SSE_PING_INTERVAL_SEC + 15;

/** GET /history returns at most this many days at a time (DESIGN.md §5). */
export const HISTORY_PAGE_DAYS = 7;

/** The history only counts offline periods shorter than this, and shows longer ones by themselves. */
export const SHORT_DROP_MAX_SEC = 5 * SECONDS_PER_MINUTE;

export interface TopicSpec {
  readonly topic: string;
  readonly qos: 0 | 1 | 2;
  readonly retain: boolean;
}

/**
 * MQTT topics with their QoS and retain flag (DESIGN.md §4).
 * Publish through these specs so the retain flag cannot be set wrong:
 * commands and events are never retained; current or desired truth is.
 *
 * The broker on the Pi allows each user only its own topics, listed by name in
 * docker/mosquitto/start.sh (ACL). Add or rename a topic there too, or the broker drops its
 * messages without telling anyone; apps/backend/src/device/broker-acl.test.ts checks this.
 */
export const TOPICS = {
  cmdTap: { topic: 'irrigation/cmd/tap', qos: 1, retain: false },
  cmdActive: { topic: 'irrigation/cmd/active', qos: 1, retain: true },
  cmdReport: { topic: 'irrigation/cmd/report', qos: 1, retain: false },
  state: { topic: 'irrigation/state', qos: 1, retain: true },
  status: { topic: 'irrigation/status', qos: 1, retain: true },
  eventRejected: { topic: 'irrigation/event/rejected', qos: 1, retain: false },
} as const satisfies Record<string, TopicSpec>;
