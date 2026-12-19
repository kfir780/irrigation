#pragma once

#include <cstdint>

// Mirror of packages/contract (DESIGN.md §4): the firmware cannot import it.
// packages/contract/src/firmware-sync.test.ts reads this file and fails if a
// value differs from packages/contract/src/constants.ts, or if the rejection
// reason names differ from rejectionReasonSchema. So:
//   - write every number as a plain literal (no expressions), one per line;
//   - use the contract's exact constant name.

// Largest durationSec in an open. DESIGN.md §3: at least the larger of the
// manual and schedule max; kept equal, so raising either fails CI until the
// firmware follows.
constexpr uint32_t COMMAND_MAX_DURATION_SEC = 10800;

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
