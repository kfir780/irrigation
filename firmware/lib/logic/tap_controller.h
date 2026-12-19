#pragma once

#include <cstddef>
#include <cstdint>

#include "contract_constants.h"
#include "time_source.h"

// What a command did, so the caller knows whether to publish state or a
// rejection (like CommandResult in apps/simulator/src/device.ts).
struct CommandResult {
  enum class Outcome : uint8_t { Changed, Unchanged, Rejected };

  Outcome outcome;
  RejectionReason reason;  // Only meaningful when outcome is Rejected.

  static constexpr CommandResult changed() { return {Outcome::Changed, RejectionReason::UnknownTap}; }
  static constexpr CommandResult unchanged() { return {Outcome::Unchanged, RejectionReason::UnknownTap}; }
  static constexpr CommandResult rejected(RejectionReason why) { return {Outcome::Rejected, why}; }
};

// Zone taps 1 to 6 (DESIGN.md §2). The main tap is not one of them: it is
// derived (mainOpen()), never commanded, so tap id 7 is UNKNOWN_TAP.
// packages/contract/src/firmware-sync.test.ts checks that the backend seeds
// exactly taps 1 to ZONE_TAP_COUNT; keep this a plain literal.
constexpr int32_t ZONE_TAP_COUNT = 6;

// The ESP32's tap behaviour (DESIGN.md §3, §4), mirroring SimulatedDevice in
// apps/simulator/src/device.ts. Pure: time comes from the injected 64-bit
// TimeSource, never millis(). It starts no timers: call tick() from loop().
class TapController {
 public:
  // `active` is the stored flag; a device that never received one is inactive.
  // Tests can lower maxDurationSec, like firmware with a different limit.
  explicit TapController(const TimeSource& time, uint32_t maxDurationSec = COMMAND_MAX_DURATION_SEC,
                         bool active = false)
      : time_(time), maxDurationSec_(maxDurationSec), active_(active) {}

 private:
  static constexpr size_t TAPS = static_cast<size_t>(ZONE_TAP_COUNT);
  static constexpr int64_t US_PER_SEC = 1000 * 1000;

  static constexpr bool isZoneTap(int32_t tapId) { return tapId >= 1 && tapId <= ZONE_TAP_COUNT; }
  static constexpr size_t indexOf(int32_t tapId) { return static_cast<size_t>(tapId - 1); }

  void closeAll() {
    for (size_t i = 0; i < TAPS; ++i) {
      open_[i] = false;
    }
  }

 public:
  // Sets the tap's remaining time to durationSec, also if it is already open
  // (replace). Rejections, checked in this order: unknown tap, duration,
  // inactive (DESIGN.md §4).
  CommandResult open(int32_t tapId, uint32_t durationSec) {
    if (!isZoneTap(tapId)) {
      return CommandResult::rejected(RejectionReason::UnknownTap);
    }
    if (durationSec > maxDurationSec_) {
      return CommandResult::rejected(RejectionReason::DurationTooLong);
    }
    if (!active_) {
      return CommandResult::rejected(RejectionReason::SystemInactive);
    }
    const size_t i = indexOf(tapId);
    open_[i] = true;
    closesAtUs_[i] = time_.nowUs() + static_cast<int64_t>(durationSec) * US_PER_SEC;
    return CommandResult::changed();
  }

  // Idempotent, and never rejected for being inactive.
  CommandResult close(int32_t tapId) {
    if (!isZoneTap(tapId)) {
      return CommandResult::rejected(RejectionReason::UnknownTap);
    }
    const size_t i = indexOf(tapId);
    if (!open_[i]) {
      return CommandResult::unchanged();
    }
    open_[i] = false;
    return CommandResult::changed();
  }

  // Going inactive closes every tap at once. The same mode again (a retained
  // message) changes nothing.
  CommandResult setActive(bool active) {
    if (active == active_) {
      return CommandResult::unchanged();
    }
    active_ = active;
    if (!active) {
      closeAll();
    }
    return CommandResult::changed();
  }

  // Closes the taps whose time is up. Returns whether any closed.
  bool tick() {
    const int64_t now = time_.nowUs();
    bool changed = false;
    for (size_t i = 0; i < TAPS; ++i) {
      if (open_[i] && closesAtUs_[i] <= now) {
        open_[i] = false;
        changed = true;
      }
    }
    return changed;
  }

  bool active() const { return active_; }

  bool isOpen(int32_t tapId) const { return isZoneTap(tapId) && open_[indexOf(tapId)]; }

  // Rounded up, so the backend never thinks a tap closes earlier than it does
  // (DESIGN.md §4). 0 for a closed tap, and for an open one whose time is up
  // but that tick() has not closed yet.
  uint32_t remainingSec(int32_t tapId) const {
    if (!isOpen(tapId)) {
      return 0;
    }
    const int64_t leftUs = closesAtUs_[indexOf(tapId)] - time_.nowUs();
    if (leftUs <= 0) {
      return 0;
    }
    return static_cast<uint32_t>((leftUs + US_PER_SEC - 1) / US_PER_SEC);
  }

  bool anyOpen() const {
    for (size_t i = 0; i < TAPS; ++i) {
      if (open_[i]) {
        return true;
      }
    }
    return false;
  }

  // Setup mode (DESIGN.md §3): closes every tap, whatever the mode. Returns
  // whether one was open, so the change can be logged.
  bool closeAllTaps() {
    const bool wasOpen = anyOpen();
    closeAll();
    return wasOpen;
  }

  // Derived, never commanded: open while the system is active and any zone
  // tap is open (DESIGN.md §2).
  bool mainOpen() const { return active_ && anyOpen(); }

 private:
  const TimeSource& time_;
  const uint32_t maxDurationSec_;
  bool active_;
  bool open_[TAPS] = {};
  int64_t closesAtUs_[TAPS] = {};
};
