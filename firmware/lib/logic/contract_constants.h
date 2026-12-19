#pragma once

#include <cstdint>

// Mirror of packages/contract (DESIGN.md §4): the firmware cannot import it.
// packages/contract/src/firmware-sync.test.ts reads this file and fails if a
// value differs from packages/contract/src/constants.ts, if a topic differs
// from TOPICS, or if the rejection reason names differ from
// rejectionReasonSchema. So:
//   - write every number as a plain literal (no expressions), one per line;
//   - use the contract's exact constant name;
//   - name each topic TOPIC_ plus its TOPICS key in upper snake case
//     (cmdTap -> TOPIC_CMD_TAP), written as {"topic", qos, retain} on one line.

// Largest durationSec in an open. DESIGN.md §3: at least the larger of the
// manual and schedule max; kept equal, so raising either fails CI until the
// firmware follows.
constexpr uint32_t COMMAND_MAX_DURATION_SEC = 10800;

// While any tap is open, state is published at least this often; while all
// are closed, at least every heartbeat interval. Both counted from the last
// state published (DESIGN.md §3).
constexpr uint32_t STATE_REPORT_INTERVAL_SEC = 30;
constexpr uint32_t STATE_HEARTBEAT_INTERVAL_SEC = 60;

// MQTT topics with their QoS and retain flag (DESIGN.md §4). Publish through
// these, so the retain flag cannot be set wrong: commands and events are never
// retained; current or desired truth is.
struct TopicSpec {
  const char* topic;
  uint8_t qos;
  bool retain;
};

constexpr TopicSpec TOPIC_CMD_TAP = {"irrigation/cmd/tap", 1, false};
constexpr TopicSpec TOPIC_CMD_ACTIVE = {"irrigation/cmd/active", 1, true};
constexpr TopicSpec TOPIC_CMD_REPORT = {"irrigation/cmd/report", 1, false};
constexpr TopicSpec TOPIC_STATE = {"irrigation/state", 1, true};
constexpr TopicSpec TOPIC_STATUS = {"irrigation/status", 1, true};
constexpr TopicSpec TOPIC_EVENT_REJECTED = {"irrigation/event/rejected", 1, false};

// Why an open or close was rejected (irrigation/event/rejected).
enum class RejectionReason : uint8_t { UnknownTap, DurationTooLong, SystemInactive };

inline const char* rejectionReasonName(RejectionReason reason) {
  switch (reason) {
    case RejectionReason::UnknownTap:
      return "UNKNOWN_TAP";
    case RejectionReason::DurationTooLong:
      return "DURATION_TOO_LONG";
    case RejectionReason::SystemInactive:
      return "SYSTEM_INACTIVE";
  }
  return "UNKNOWN_TAP";  // Not reached: every value is handled above.
}
